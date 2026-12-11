/**
 * Bootstrap: grant a staff role to an existing user (by id). Runs through the domain layer so the
 * change is audited. Usage: pnpm --filter @mera/api grant-staff <user-uuid> <role>
 */
import { createDb } from '@mera/db';
import { ensureUser, grantStaffRole, systemActor } from '@mera/domain';

const [userId, role = 'super_admin'] = process.argv.slice(2);
if (!userId) throw new Error('usage: grant-staff <user-uuid> [role]');
const sql = createDb({ max: 1 });
try {
  await ensureUser(sql, { userId }, 'bootstrap');
  await grantStaffRole(sql, systemActor('bootstrap'), userId, role);
  console.log(`granted ${role} to ${userId}`);
} finally {
  await sql.end();
}
