/**
 * Migration 0094 — users can have a custom role.
 *
 * app_users.role was limited to the five built-in roles (0001), so saving a user with a custom role
 * (Business Control → Roles) failed with "check constraint failed". Which roles are allowed is checked
 * by the app instead (routes/users.ts validRole: a built-in role or one of the organisation's custom roles).
 */
import type pg from 'pg'

/** The CHECK constraint(s) on app_users that limit role — found by what they check, not by name */
async function roleChecks(client: pg.PoolClient): Promise<string[]> {
  const { rows } = await client.query<{ conname: string }>(
    `SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = 'app_users' AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ILIKE '%role%'
        AND pg_get_constraintdef(c.oid) ILIKE '%Branch Accountant%'`)
  return rows.map(r => r.conname)
}

export async function up(client: pg.PoolClient) {
  for (const name of await roleChecks(client)) {
    await client.query(`ALTER TABLE app_users DROP CONSTRAINT "${name.replace(/"/g, '""')}"`)
  }
}

export async function down(client: pg.PoolClient) {
  if ((await roleChecks(client)).length) return
  // NOT VALID: users already on a custom role are kept; only new rows are held to the built-in roles
  await client.query(`ALTER TABLE app_users ADD CONSTRAINT app_users_role_check
    CHECK (role IN ('Super Admin','Admin','Finance Manager','Branch Accountant','Auditor')) NOT VALID`)
}
