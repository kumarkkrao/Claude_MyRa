/**
 * Test accounts for a developer's or tester's PC: one of each kind of user, all with the same
 * password, so the sign-in screens can be tried as different people. Refused anywhere but a local
 * PC (APP_ENV development, no Supabase project). Safe to run again: it never changes a password
 * someone has already set (use "Forgot password?" to reset one).
 *
 * Usage: pnpm --filter @mera/api seed-test-accounts [--json]
 */
import { createDb } from '@mera/db';
import {
  DomainError,
  createPartner,
  ensureUser,
  grantStaffRole,
  localSignUp,
  setPartnerBrands,
  systemActor,
} from '@mera/domain';

export const TEST_PASSWORD = 'Mera-test-1';
const ORG = { name: 'MERA Test Manufacturer', slug: 'mera-test-maker', brands: ['Pepsi', 'Crunchwell'] };

const ACCOUNTS = [
  { kind: 'End user (app)', email: 'me@example.test', name: 'Kumar Test', where: 'app' },
  { kind: 'End user 2 (app)', email: 'shopper2@example.test', name: 'Alex Shopper', where: 'app' },
  {
    kind: 'MERA Admin (console)',
    email: 'mera.admin@example.test',
    name: 'Mira Admin',
    where: 'console',
    role: 'config_admin',
  },
  {
    kind: 'MERA Super Admin (console)',
    email: 'admin@example.test',
    name: 'Sam Super',
    where: 'console',
    role: 'super_admin',
  },
  {
    kind: 'Manufacturer (console)',
    email: 'maker@example.test',
    name: 'Pat Maker',
    where: 'console',
    maker: true,
  },
] as const;

if ((process.env.APP_ENV ?? 'development') !== 'development' || process.env.SUPABASE_URL)
  throw new Error('Test accounts are only for a local PC (APP_ENV=development, no SUPABASE_URL).');

const sql = createDb({ max: 1 });
const actor = systemActor('seed-test-accounts');
const out: { kind: string; email: string; password: string; where: string; status: string }[] = [];
try {
  let [org] = await sql<{ id: string }[]>`select id from public.partner_org where slug = ${ORG.slug}`;
  if (!org) {
    org = await createPartner(sql, actor, { name: ORG.name, slug: ORG.slug });
    await sql`update public.partner_org set status = 'verified', verified_at = now() where id = ${org.id}`;
  }
  await setPartnerBrands(sql, actor, org.id, [...ORG.brands], []);

  for (const a of ACCOUNTS) {
    let status = 'ready';
    try {
      const u = await localSignUp(sql, { email: a.email, password: TEST_PASSWORD, display_name: a.name });
      await ensureUser(sql, { userId: u.id, email: a.email }, 'seed-test-accounts');
      await sql`update public.app_user set display_name = coalesce(display_name, ${a.name}) where id = ${u.id}`;
    } catch (e) {
      if (!(e instanceof DomainError && e.code === 'conflict')) throw e;
      status = 'already had a password (kept)';
    }
    const [u] = await sql<
      { id: string }[]
    >`select id from public.local_auth_user where lower(email) = ${a.email}`;
    await ensureUser(sql, { userId: u!.id, email: a.email }, 'seed-test-accounts');
    if ('role' in a) {
      const [has] = await sql`select 1 from public.staff_role where user_id = ${u!.id} and role = ${a.role}`;
      if (!has) await grantStaffRole(sql, actor, u!.id, a.role);
    }
    if ('maker' in a) {
      await sql`
        insert into public.partner_member (org_id, email, role)
        select ${org.id}, ${a.email}, 'admin'
         where not exists (select 1 from public.partner_member
                            where org_id = ${org.id} and lower(email) = ${a.email} and removed_at is null)`;
    }
    const password = status === 'ready' ? TEST_PASSWORD : `${TEST_PASSWORD} unless you changed it`;
    out.push({ kind: a.kind, email: a.email, password, where: a.where, status });
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(out));
  else console.table(out);
} finally {
  await sql.end();
}
