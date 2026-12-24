import type { Sql, TxSql } from '@mera/db';
import { mediaKeys, type MediaStore, type StoredPhoto } from '@mera/media';
import { getSetting } from './config.js';
import type { Actor } from './context.js';
import { DomainError } from './errors.js';
import { memberHouseholds } from './items.js';
import { userCan } from './product-lookup.js';

/**
 * Private photos on items: product photos, and receipts people keep. A photo is visible to the
 * item's household (owner decision 2026-12-24), never to other users or staff tools, and only
 * through short-lived signed links made by the API. Viewers can look but not add or remove. Files live in a MediaStore.
 */

export interface MediaSettings {
  max_photos_per_item: number;
  max_image_kb: number;
  max_side_px: number;
  thumb_px: number;
  url_minutes: number;
  keep_receipt_default: boolean;
}

export async function loadMediaSettings(sql: Sql | TxSql): Promise<MediaSettings> {
  return {
    max_photos_per_item: 12,
    max_image_kb: 8000,
    max_side_px: 2000,
    thumb_px: 480,
    url_minutes: 60,
    keep_receipt_default: true,
    ...(await getSetting<Partial<MediaSettings>>(sql, 'media', {})),
  };
}

export type PhotoKind = 'product' | 'receipt' | 'review';

export interface ItemPhoto {
  id: string;
  media_id: string;
  kind: PhotoKind;
  created_at: string;
}

function requireUser(actor: Actor): string {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  return actor.id;
}

/**
 * The item, if it is in one of the user's households and not removed. `change`: the user must be
 * allowed to change the household's items (viewers only look).
 */
async function householdItem(
  sql: Sql | TxSql,
  userId: string,
  itemId: string,
  change = false,
): Promise<{ household_id: string }> {
  const households = await memberHouseholds(sql, userId);
  if (!households.length) throw new DomainError('not_found', 'Item not found');
  const [item] = await sql<{ household_id: string }[]>`
    select household_id from public.user_item
     where id = ${itemId} and household_id in ${sql(households.map((h) => h.id))} and deleted_at is null`;
  if (!item) throw new DomainError('not_found', 'Item not found');
  if (change && households.find((h) => h.id === item.household_id)?.role === 'viewer')
    throw new DomainError('forbidden', 'Viewers cannot change items');
  return item;
}

/** Save a processed photo file and its record (not linked to anything yet). */
export async function saveMediaFile(
  sql: Sql | TxSql,
  store: MediaStore,
  owner: { householdId: string; userId: string },
  kind: PhotoKind,
  photo: StoredPhoto,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.media_file (household_id, uploaded_by, kind, storage_key, bytes, width, height, sha256)
    values (${owner.householdId}, ${owner.userId}, ${kind}, ${'pending:' + crypto.randomUUID()},
            ${photo.full.length}, ${photo.width}, ${photo.height}, ${photo.sha256})
    returning id`;
  const keys = mediaKeys(owner.householdId, row!.id);
  await store.put(keys.full, photo.full);
  await store.put(keys.thumb, photo.thumb);
  await sql`update public.media_file set storage_key = ${keys.full} where id = ${row!.id}`;
  return row!.id;
}

/** Add a photo (or a receipt) to an item of one of the user's households. */
export async function addItemPhoto(
  sql: Sql,
  actor: Actor,
  store: MediaStore,
  itemId: string,
  kind: PhotoKind,
  photo: StoredPhoto,
): Promise<ItemPhoto> {
  const userId = requireUser(actor);
  const item = await householdItem(sql, userId, itemId, true);
  if (!(await userCan(sql, userId, 'item.photos')))
    throw new DomainError('entitlement_required', 'Your plan does not include photos', {
      feature: 'item.photos',
    });
  const settings = await loadMediaSettings(sql);
  const [count] = await sql<{ n: number }[]>`
    select count(*)::int as n from public.user_item_photo
     where item_id = ${itemId} and deleted_at is null and media_id is not null`;
  if ((count?.n ?? 0) >= settings.max_photos_per_item)
    throw new DomainError('limit_reached', `Up to ${settings.max_photos_per_item} photos per item`, {
      limit: settings.max_photos_per_item,
    });
  const mediaId = await saveMediaFile(sql, store, { householdId: item.household_id, userId }, kind, photo);
  return linkPhoto(sql, { householdId: item.household_id, itemId, userId, mediaId, kind });
}

/** Link a stored file to an item, after its other photos. */
export async function linkPhoto(
  sql: Sql | TxSql,
  p: { householdId: string; itemId: string; userId: string; mediaId: string; kind: PhotoKind },
): Promise<ItemPhoto> {
  const [row] = await sql<ItemPhoto[]>`
    insert into public.user_item_photo (household_id, item_id, kind, media_id, added_by, sort_order)
    values (${p.householdId}, ${p.itemId}, ${p.kind}, ${p.mediaId}, ${p.userId},
            (select coalesce(max(sort_order), 0) + 1 from public.user_item_photo
              where item_id = ${p.itemId} and deleted_at is null))
    returning id, media_id, kind, created_at`;
  return row!;
}

/**
 * The photos on an item, for anyone in its household (not found for anyone else): product photos
 * first, then receipts, oldest first.
 */
export async function listItemPhotos(sql: Sql, actor: Actor, itemId: string): Promise<ItemPhoto[]> {
  const userId = requireUser(actor);
  await householdItem(sql, userId, itemId);
  return sql<ItemPhoto[]>`
    select ph.id, ph.media_id, ph.kind, ph.created_at
      from public.user_item_photo ph join public.media_file m on m.id = ph.media_id
     where ph.item_id = ${itemId} and ph.deleted_at is null and m.deleted_at is null
     order by ph.kind = 'receipt', ph.sort_order, ph.created_at`;
}

/**
 * Remove a photo from an item. The file itself is deleted once nothing uses it any more (a kept
 * receipt can be on several items).
 */
export async function deleteItemPhoto(
  sql: Sql,
  actor: Actor,
  store: MediaStore,
  itemId: string,
  photoId: string,
): Promise<void> {
  const userId = requireUser(actor);
  await householdItem(sql, userId, itemId, true);
  const [ph] = await sql<{ media_id: string; household_id: string }[]>`
    update public.user_item_photo set deleted_at = now()
     where id = ${photoId} and item_id = ${itemId} and deleted_at is null
    returning media_id, household_id`;
  if (!ph) throw new DomainError('not_found', 'Photo not found');
  const [use] = await sql<{ n: number }[]>`
    select ((select count(*) from public.user_item_photo where media_id = ${ph.media_id} and deleted_at is null)
          + (select count(*) from public.import_job where media_id = ${ph.media_id} and status = 'ready'))::int as n`;
  if (!use?.n) await deleteMediaFile(sql, store, ph.media_id);
}

/** Delete a file from the store and mark its record deleted. */
export async function deleteMediaFile(sql: Sql | TxSql, store: MediaStore, mediaId: string): Promise<void> {
  const [m] = await sql<{ household_id: string }[]>`
    update public.media_file set deleted_at = now() where id = ${mediaId} and deleted_at is null
    returning household_id`;
  if (!m) return;
  const keys = mediaKeys(m.household_id, mediaId);
  await store.remove(keys.full);
  await store.remove(keys.thumb);
}

/** A photo file for a signed link (the API checks the signature before calling this). */
export async function readMediaFile(
  sql: Sql,
  store: MediaStore,
  mediaId: string,
  variant: 'full' | 'thumb',
): Promise<Buffer | null> {
  const [m] = await sql<{ household_id: string }[]>`
    select household_id from public.media_file where id = ${mediaId} and deleted_at is null`;
  if (!m) return null;
  return store.get(mediaKeys(m.household_id, mediaId)[variant]);
}
