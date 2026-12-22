import type { Sql } from '@mera/db';
import { createHash } from 'node:crypto';
import { type Actor, systemActor, withTx } from './context.js';
import { DomainError } from './errors.js';
import { emitEvent } from './notifications.js';
import { daysBetween } from './time.js';

interface DueReminder {
  id: string;
  household_id: string;
  item_id: string;
  date_type: string;
  target_date: string;
  offset_days: number;
  today: string;
  is_test: boolean;
  label: string;
}

const DATE_TYPE_WORDS: Record<string, string> = {
  expiry: 'expire',
  best_before: 'are best before',
  opened_shelf_life: 'should be used up',
  warranty_end: 'warranty ends',
  service_due: 'are due for service',
};

function when(today: string, target: string): string {
  const d = daysBetween(today, target);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  return `already (${target})`;
}

/**
 * The expiry job: send every reminder that is due by its household's local date. Several items
 * sharing a target date become one grouped message per channel. If the worker was off and several
 * reminders of one item are due at once, only the nearest is sent. Test households use their
 * moved clock (test harness).
 */
export async function runExpiry(
  sql: Sql,
  opts: { householdId?: string; actor?: Actor } = {},
): Promise<{ reminders: number; events: number }> {
  const actor = opts.actor ?? systemActor();
  const due = await sql<DueReminder[]>`
    with hh as (
      select h.id, h.is_test,
             ((now() + case when h.is_test then h.clock_offset_seconds * interval '1 second' else interval '0' end)
               at time zone h.time_zone)::date as today
        from public.household h
       where h.deleted_at is null and (${opts.householdId ?? null}::uuid is null or h.id = ${opts.householdId ?? null}))
    select e.id, e.household_id, e.item_id, e.date_type, to_char(e.target_date, 'YYYY-MM-DD') as target_date,
           e.offset_days, to_char(hh.today, 'YYYY-MM-DD') as today, hh.is_test,
           trim(coalesce(p.brand || ' ', '') || p.name) as label
      from public.expiry_reminder e
      join hh on hh.id = e.household_id
      join public.user_item i on i.household_id = e.household_id and i.id = e.item_id
      join public.catalog_product p on p.id = i.catalog_product_id
     where e.status in ('pending', 'snoozed')
       and (e.remind_on <= current_date + 1 or hh.is_test)
       and coalesce(e.snoozed_until, e.remind_on) <= hh.today
       and i.deleted_at is null and i.status = 'active'
     order by e.household_id, e.target_date, e.offset_days
     limit 20000`;
  if (!due.length) return { reminders: 0, events: 0 };

  // household → target date → date type → one reminder per item (the nearest offset)
  const groups = new Map<string, DueReminder[]>();
  for (const r of due) {
    const key = `${r.household_id}|${r.target_date}|${r.date_type}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let events = 0;
  for (const rows of groups.values()) {
    const first = rows[0]!;
    const perItem = new Map<string, DueReminder>();
    for (const r of rows) {
      const cur = perItem.get(r.item_id);
      if (!cur || r.offset_days < cur.offset_days) perItem.set(r.item_id, r);
    }
    const items = [...perItem.values()];
    const hash = createHash('sha256')
      .update(
        rows
          .map((r) => r.id)
          .sort()
          .join(','),
      )
      .digest('hex')
      .slice(0, 16);
    await withTx(sql, actor, async (tx) => {
      const eventId = await emitEvent(tx, {
        type: 'expiry.reminder',
        dedupeKey: `expiry:${first.household_id}:${first.target_date}:${first.date_type}:${hash}`,
        householdId: first.household_id,
        isTest: first.is_test,
        traceId: actor.traceId,
        payload: {
          count: items.length,
          when: when(first.today, first.target_date),
          what: DATE_TYPE_WORDS[first.date_type] ?? 'expire',
          item_list: items.map((i) => i.label).join(', '),
          date_type: first.date_type,
          target_date: first.target_date,
          item_ids: items.map((i) => i.item_id),
        },
      });
      await tx`update public.expiry_reminder set status = 'sent', notification_event_id = ${eventId}, updated_at = now()
                where id in ${tx(rows.map((r) => r.id))}`;
      if (eventId) events++;
    });
  }
  return { reminders: due.length, events };
}

/** Test harness: move a test household's clock forward (or back to now with 0). */
export async function setHouseholdClock(
  sql: Sql,
  actor: Actor,
  householdId: string,
  offsetDays: number,
): Promise<void> {
  if (!Number.isFinite(offsetDays) || Math.abs(offsetDays) > 3650)
    throw new DomainError('validation_failed', 'Offset must be within 10 years');
  await withTx(sql, actor, async (tx) => {
    const [h] = await tx<
      { is_test: boolean }[]
    >`select is_test from public.household where id = ${householdId}`;
    if (!h) throw new DomainError('not_found', 'Household not found');
    if (!h.is_test) throw new DomainError('forbidden', 'Only test households can move their clock');
    await tx`update public.household set clock_offset_seconds = ${Math.round(offsetDays * 86400)} where id = ${householdId}`;
  });
}
