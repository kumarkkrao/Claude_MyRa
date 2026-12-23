-- Private photos on items (product photos and saved receipts).
-- A file is stored once (media_file) and linked to items (user_item_photo); a saved receipt links to
-- every item added from it. Only the person who uploaded a photo can see it, through the API with
-- short-lived signed links. Files live in the media store (a local folder for now), never in the
-- database; EXIF data (including location) is stripped when the photo is saved.

create table public.media_file (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null references public.household (id),
  uploaded_by uuid not null references public.app_user (id),
  kind text not null check (kind in ('product', 'receipt')),
  storage_key text not null unique,
  content_type text not null default 'image/jpeg',
  bytes int not null,
  width int,
  height int,
  sha256 text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index media_file_owner_idx on public.media_file (uploaded_by, created_at desc);
alter table public.media_file enable row level security;
revoke all on public.media_file from anon, authenticated;

alter table public.user_item_photo
  alter column storage_path drop not null,
  add column media_id uuid references public.media_file (id),
  add column added_by uuid references public.app_user (id),
  add column sort_order int not null default 0,
  add column deleted_at timestamptz;
create index user_item_photo_item_idx on public.user_item_photo (household_id, item_id) where deleted_at is null;
revoke all on public.user_item_photo from anon, authenticated;

-- A receipt kept with its products.
alter table public.import_job add column media_id uuid references public.media_file (id);

insert into public.app_setting (key, value, description, is_public) values
  ('media', '{"max_photos_per_item": 12, "max_image_kb": 8000, "max_side_px": 2000, "thumb_px": 480, "url_minutes": 60, "keep_receipt_default": true}',
   'Item photos and saved receipts. max_photos_per_item counts product photos and receipts; max_side_px: photos are stored at most this size (JPEG, location data removed); url_minutes: how long a photo link works; keep_receipt_default: whether "Keep the receipt with the products" starts on.', true)
on conflict (key) do nothing;

insert into public.entitlement (plan_id, feature_key, value)
select p.id, 'item.photos', 'true'::jsonb from public.plan p where p.key in ('free', 'premium')
on conflict (plan_id, feature_key) do nothing;
