import {
  activePushTokens,
  claimDueNotifications,
  getSetting,
  invalidatePushToken,
  markNotificationFailed,
  markNotificationSent,
  type DueNotification,
} from '@mera/domain';
import type { WorkerDeps } from './tasks.js';

export interface Mailer {
  send(msg: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string | null;
  }): Promise<string>;
}

export interface DeliveryDeps extends WorkerDeps {
  /** Real email when SMTP_URL is set; otherwise email goes to the outbox shown in the console. */
  mailer: Mailer | null;
  expoAccessToken?: string;
  expoBaseUrl?: string;
}

const EXPO = 'https://exp.host/--/api/v2/push';

async function sendEmail(deps: DeliveryDeps, n: DueNotification): Promise<void> {
  if (!n.email) return markNotificationFailed(deps.sql, n, 'no email address', true);
  const from = await getSetting<string>(deps.sql, 'notify.email.from', 'Mera <alerts@mera.test>');
  if (!deps.mailer) return markNotificationSent(deps.sql, n, `outbox:${n.id}`);
  try {
    const id = await deps.mailer.send({
      from,
      to: n.email,
      subject: n.rendered.subject ?? 'Mera',
      text: n.rendered.body ?? '',
      html: n.rendered.body_html,
    });
    await markNotificationSent(deps.sql, n, `smtp:${id}`);
  } catch (e) {
    const permanent = /\b5\d\d\b/.test(String(e)) && !/\b(421|450|451|452)\b/.test(String(e));
    await markNotificationFailed(deps.sql, n, `email: ${String(e)}`, permanent);
  }
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

async function expoPost<T>(deps: DeliveryDeps, path: string, body: unknown): Promise<T> {
  const res = await deps.fetch(`${deps.expoBaseUrl ?? EXPO}${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(deps.expoAccessToken ? { authorization: `Bearer ${deps.expoAccessToken}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Expo push HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

async function sendPush(deps: DeliveryDeps, n: DueNotification): Promise<void> {
  const tokens = await activePushTokens(deps.sql, n.user_id);
  if (!tokens.length) return markNotificationFailed(deps.sql, n, 'no registered device', true);
  const messages = tokens.map((to) => ({
    to,
    title: n.rendered.subject ?? 'Mera',
    body: n.rendered.body ?? '',
    data: { ...(n.rendered.data ?? {}), notification_id: n.id, event_type: n.event_type },
    sound: 'default',
    priority: n.priority <= 3 ? 'high' : 'default',
    channelId: n.event_type.startsWith('recall') ? 'recalls' : 'reminders',
  }));
  let tickets: ExpoTicket[];
  try {
    tickets = (await expoPost<{ data: ExpoTicket[] }>(deps, '/send', messages)).data;
  } catch (e) {
    return markNotificationFailed(deps.sql, n, String(e));
  }
  const ok = tickets.map((t, i) => ({ t, token: tokens[i]! })).filter((x) => x.t.status === 'ok' && x.t.id);
  for (const [i, t] of tickets.entries())
    if (t.details?.error === 'DeviceNotRegistered') await invalidatePushToken(deps.sql, tokens[i]!);
  if (ok.length) return markNotificationSent(deps.sql, n, `expo:${ok.map((x) => x.t.id).join(',')}`);
  const errors = tickets.map((t) => t.details?.error ?? t.message ?? 'error');
  await markNotificationFailed(
    deps.sql,
    n,
    `push: ${errors.join('; ')}`,
    errors.every((e) => e === 'DeviceNotRegistered'),
  );
}

/** Send queued push and email (and retries) until none are due. Returns how many were handled. */
export async function drainDeliveries(deps: DeliveryDeps, max = 500): Promise<number> {
  let total = 0;
  while (total < max) {
    const batch = await claimDueNotifications(deps.sql, 50);
    if (!batch.length) break;
    for (const n of batch) {
      try {
        if (n.channel === 'email') await sendEmail(deps, n);
        else if (n.channel === 'push') await sendPush(deps, n);
        else await markNotificationFailed(deps.sql, n, `${n.channel} is not available yet`, true);
      } catch (e) {
        deps.log('error', 'delivery failed', { id: n.id, channel: n.channel, error: String(e) });
        await markNotificationFailed(deps.sql, n, String(e)).catch(() => undefined);
      }
      total++;
    }
  }
  return total;
}

/**
 * Expo push receipts: a ticket only says Expo accepted the message; the receipt (a few minutes
 * later) says whether Apple or Google delivered it. Delivered → delivered; an error → failed and,
 * for an unregistered device, the token is retired.
 */
export async function checkPushReceipts(
  deps: DeliveryDeps,
): Promise<{ checked: number; delivered: number; failed: number }> {
  const rows = await deps.sql<{ user_id: string; id: string; provider_ref: string }[]>`
    select user_id, id, provider_ref from public.notification
     where channel = 'push' and status = 'sent' and provider_ref like 'expo:%'
       and sent_at < now() - interval '1 minute' and sent_at > now() - interval '1 day'
     order by sent_at limit 300`;
  if (!rows.length) return { checked: 0, delivered: 0, failed: 0 };
  const ids = rows.flatMap((r) => r.provider_ref.slice(5).split(','));
  const receipts =
    (await expoPost<{ data: Record<string, ExpoTicket> }>(deps, '/getReceipts', { ids })).data ?? {};
  let delivered = 0;
  let failed = 0;
  for (const r of rows) {
    const mine = r.provider_ref
      .slice(5)
      .split(',')
      .map((id) => receipts[id])
      .filter((x): x is ExpoTicket => !!x);
    if (!mine.length) continue; // not ready yet
    if (mine.some((x) => x.status === 'ok')) {
      delivered++;
      await deps.sql`update public.notification set status = 'delivered', delivered_at = now() where user_id = ${r.user_id} and id = ${r.id}`;
    } else {
      failed++;
      const errors = mine.map((x) => x.details?.error ?? x.message ?? 'error');
      await deps.sql`update public.notification set status = 'failed', error = ${`push receipt: ${errors.join('; ')}`} where user_id = ${r.user_id} and id = ${r.id}`;
      if (errors.includes('DeviceNotRegistered')) {
        // Which token it was is not in the receipt; retire the user's tokens that Expo rejects next send.
        deps.log('warn', 'push device not registered', { notification: r.id });
      }
    }
  }
  return { checked: rows.length, delivered, failed };
}
