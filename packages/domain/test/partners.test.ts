import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPartnerSender,
  authenticatePartnerKey,
  createItem,
  createPartner,
  ensureUser,
  importRecallCsv,
  issuePartnerKey,
  matchRecall,
  receiveRecallEmail,
  RECALL_EMAIL_TEMPLATE,
  recallFromEmail,
  revokePartnerKey,
  reviewSubmission,
  setPartnerBrands,
  submitPartnerRecall,
  updatePartner,
  withdrawPartnerRecall,
  type Actor,
  type NormalizedRecall,
} from '../src/index.js';

let db: TestDb;
let user: Actor;
let staff: Actor;
const cat: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
  const u = newUserId();
  await ensureUser(db.sql, { userId: u, email: `${u}@example.test` }, 't');
  user = { type: 'user', id: u, traceId: 't' };
  const s = newUserId();
  await ensureUser(db.sql, { userId: s, email: `${s}@example.test` }, 't');
  staff = { type: 'staff', id: s, traceId: 't' };
}, 60_000);
afterAll(async () => db?.drop());

const addItem = (brand: string, name: string, upc: string) =>
  createItem(db.sql, user, {
    category_id: cat['food.packaged'],
    product: { brand, name, identifiers: [{ type: 'UPC', value: upc }] },
    values: {},
  });

/** What the worker does with the queued task: match the recall to items and alert. */
async function runQueuedMatches() {
  const tasks = await db.sql<{ id: string; recall_id: string }[]>`
    select id, payload ->> 'recallId' as recall_id from public.worker_task
     where kind = 'match.recall' and status = 'pending' and run_after <= now()`;
  for (const t of tasks) {
    await matchRecall(db.sql, t.recall_id);
    await db.sql`update public.worker_task set status = 'done' where id = ${t.id}`;
  }
  return tasks.length;
}

const alertsFor = (userId: string) =>
  db.sql<{ subject: string | null; event_type: string }[]>`
    select n.rendered ->> 'subject' as subject, e.event_type
      from public.notification n join public.notification_event e on e.id = n.event_id
     where n.user_id = ${userId} and n.channel = 'inapp' order by n.queued_at`;

async function verifiedMaker(name: string, brands: string[], reviewFirst = 0) {
  const org = await createPartner(db.sql, staff, { name, require_review_first_n: reviewFirst });
  await setPartnerBrands(db.sql, staff, org.id, brands, []);
  await updatePartner(db.sql, staff, org.id, { status: 'verified' });
  return org;
}

const recall = (
  ref: string,
  brand: string,
  upc: string,
  extra: Partial<NormalizedRecall> = {},
): NormalizedRecall => ({
  sourceReference: ref,
  title: `${brand} recall ${ref}`,
  countries: ['US'],
  severity: 'class_i',
  publishedAt: new Date().toISOString().slice(0, 10),
  products: [{ brand, name: 'Honey Oat Granola', identifiers: [{ type: 'UPC', value: upc }] }],
  ...extra,
});

describe('manufacturer posting', () => {
  it('an API key works once verified, only for approved brands, and stops when revoked', async () => {
    const org = await createPartner(db.sql, staff, { name: 'Crunchwell Foods' });
    expect(org.slug).toBe('crunchwell-foods');
    await expect(issuePartnerKey(db.sql, staff, org.id, { env: 'production' })).rejects.toThrow(/Verify/);
    await setPartnerBrands(db.sql, staff, org.id, ['Crunchwell'], []);
    await updatePartner(db.sql, staff, org.id, { status: 'verified', require_review_first_n: 0 });
    const key = await issuePartnerKey(db.sql, staff, org.id, { env: 'production' });
    expect(key.api_key).toMatch(/^mera_pk_pk[0-9a-f]{16}_[0-9a-f]{64}$/);
    // Stored only as a hash.
    const [stored] = await db.sql<
      { secret_hash: string }[]
    >`select secret_hash from public.partner_credential where id = ${key.id}`;
    expect(key.api_key).not.toContain(stored!.secret_hash);

    const who = await authenticatePartnerKey(db.sql, key.api_key);
    expect(who).toMatchObject({ orgId: org.id, env: 'production' });
    expect(await authenticatePartnerKey(db.sql, key.api_key.slice(0, -1) + '0')).toBeNull();

    // The owner's test: an item, then the maker's recall for it, then an alert straight away.
    const upc = '036000291452';
    await addItem('Crunchwell', 'Honey Oat Granola', upc);
    const posted = await submitPartnerRecall(db.sql, {
      orgId: org.id,
      env: 'production',
      channel: 'api',
      payload: recall('CW-1', 'Crunchwell', upc),
      credentialId: who!.credentialId,
    });
    expect(posted).toMatchObject({ status: 'published', outcome: 'new' });
    expect(await runQueuedMatches()).toBe(1);
    const alerts = await alertsFor(user.id!);
    expect(alerts.length).toBeGreaterThan(0);
    const [src] = await db.sql<{ trust_level: string; processing_mode: string }[]>`
      select s.trust_level, s.processing_mode from public.recall r join public.recall_source s on s.id = r.source_id
       where r.id = ${posted.recall_id}`;
    expect(src).toEqual({ trust_level: 'verified_manufacturer', processing_mode: 'immediate' });

    // Another company's brand: refused, and kept with the reason.
    const other = await submitPartnerRecall(db.sql, {
      orgId: org.id,
      env: 'production',
      channel: 'api',
      payload: recall('CW-2', 'Zestwell', '036000291469'),
    });
    expect(other).toMatchObject({
      status: 'rejected',
      errors: { brands: ['Zestwell'], approved_brands: ['Crunchwell'] },
    });

    await revokePartnerKey(db.sql, staff, org.id, key.id);
    expect(await authenticatePartnerKey(db.sql, key.api_key)).toBeNull();
  });

  it('holds a new maker’s first recalls for review', async () => {
    const org = await verifiedMaker('Northvale Snacks', ['Northvale'], 1);
    const first = await submitPartnerRecall(db.sql, {
      orgId: org.id,
      env: 'production',
      channel: 'api',
      payload: recall('NV-1', 'Northvale', '036000291476'),
    });
    expect(first).toMatchObject({ status: 'held_for_review', recall_id: null });
    const approved = await reviewSubmission(db.sql, staff, first.submission_id, 'publish');
    expect(approved.status).toBe('published');
    const second = await submitPartnerRecall(db.sql, {
      orgId: org.id,
      env: 'production',
      channel: 'api',
      payload: recall('NV-2', 'Northvale', '036000291483'),
    });
    expect(second.status).toBe('published');
    const gone = await withdrawPartnerRecall(db.sql, { orgId: org.id, env: 'production', reference: 'NV-2' });
    expect(gone).toMatchObject({ status: 'published', outcome: 'updated' });
    const [r] = await db.sql<
      { status: string }[]
    >`select status from public.recall where id = ${second.recall_id}`;
    expect(r!.status).toBe('withdrawn');
  });

  it('accepts email only from an approved address that passed DKIM or SPF', async () => {
    const org = await verifiedMaker('Brightbrook Dairy', ['Brightbrook']);
    await addPartnerSender(db.sql, staff, org.id, 'Recalls@Brightbrook.example');
    const upc = '036000291490';
    await addItem('Brightbrook', 'Whole Milk Yogurt', upc);
    const body = `Recall number: BB-7
Title: Brightbrook yogurt recalled
Hazard: Listeria
Severity: Class I

Product
Brand: BRIGHTBROOK
Name: whole milk yogurt 32oz
UPC: ${upc}
Lots: L100-L120
Best before: 2027-01-01 to 2027-02-15`;
    const mail = { from: 'Recalls Team <recalls@brightbrook.example>', subject: 'Recall', text: body };
    expect(await receiveRecallEmail(db.sql, { ...mail, from: 'someone@else.example', dkim: 'pass' })).toEqual(
      {
        status: 'ignored',
        reason: 'unknown_sender',
      },
    );
    expect(await receiveRecallEmail(db.sql, { ...mail, dkim: 'fail', spf: 'none' })).toEqual({
      status: 'ignored',
      reason: 'not_authenticated',
    });
    const ok = await receiveRecallEmail(db.sql, { ...mail, dkim: 'pass' });
    expect(ok).toMatchObject({ status: 'published' });
    const [p] = await db.sql<{ brand: string; name: string; lots: number }[]>`
      select brand, product_name as name, (select count(*)::int from public.recall_lot_spec l where l.recall_product_id = p.id) as lots from public.recall_product p where recall_id = ${(ok as { recall_id: string }).recall_id}`;
    expect(p).toMatchObject({ brand: 'Brightbrook', name: 'Whole Milk Yogurt 32 oz' });
    expect(p!.lots).toBe(1);

    const broken = await receiveRecallEmail(db.sql, {
      ...mail,
      dkim: 'pass',
      text: 'Title: x\nBrand: Brightbrook',
    });
    expect(broken).toMatchObject({ status: 'rejected' });
    expect(JSON.stringify((broken as { errors: unknown }).errors)).toContain('Recall number is missing');
  });

  it('reads the email template it gives manufacturers', () => {
    const { recall: r, errors } = recallFromEmail(RECALL_EMAIL_TEMPLATE);
    expect(errors).toEqual([]);
    expect(r!.products).toHaveLength(2);
    expect(r).toMatchObject({ sourceReference: 'ABC-2026-001', severity: 'class_i', countries: ['US'] });
    expect(r!.products[0]!.dateSpecs).toEqual([
      { dateType: 'best_before', from: '2027-01-01', to: '2027-03-31', rawText: '2027-01-01 to 2027-03-31' },
    ]);
    expect(r!.products[1]!.lotSpecs?.[0]).toMatchObject({ kind: 'all' });
  });

  it('staff import recalls from CSV: a dry run first, rows of one recall grouped', async () => {
    const upc = '036000291506';
    await addItem('Kelvo', 'Stand Mixer', upc);
    const csv = `Recall number,Title,Severity,Brand,Name,UPC,Lots
KV-1,Kelvo mixers recalled,High,Kelvo,Stand Mixer,${upc},
KV-1,Kelvo mixers recalled,High,Kelvo,Hand Mixer,036000291513,A1-A9
KV-2,,Low,Kelvo,Toaster,,`;
    const dry = await importRecallCsv(db.sql, staff, { csv });
    expect(dry).toMatchObject({ dry_run: true, rows: 3 });
    expect(dry.recalls).toEqual([
      expect.objectContaining({ reference: 'KV-1', products: 2, outcome: 'would_save' }),
    ]);
    expect(dry.errors).toEqual([{ line: 4, message: 'Title is missing' }]);
    await expect(importRecallCsv(db.sql, staff, { csv, dry_run: false })).rejects.toThrow(/Fix the rows/);
    const good = csv.split('\n').slice(0, 3).join('\n');
    const real = await importRecallCsv(db.sql, staff, { csv: good, dry_run: false });
    expect(real.recalls[0]).toMatchObject({ reference: 'KV-1', outcome: 'new' });
    expect(await runQueuedMatches()).toBeGreaterThan(0);
    const [n] = await db.sql<{ n: number }[]>`
      select count(*)::int as n from public.recall_match m join public.recall r on r.id = m.recall_id
       where r.source_reference = 'KV-1' and m.match_level <> 'not_affected'`;
    expect(n!.n).toBe(1);
  });
});
