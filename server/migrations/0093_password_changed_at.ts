/**
 * Migration 0093 — app_users.password_changed_at: stamped by a trigger whenever the password changes
 * (by the user, an admin reset or Tenant Management), so every session started before it is signed
 * out (middleware/auth.ts). Matters most for "Keep me signed in" sessions, which last 7 days.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ')
  await client.query(`
    CREATE OR REPLACE FUNCTION app_users_password_changed() RETURNS trigger AS $$
    BEGIN
      IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN NEW.password_changed_at := NOW(); END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`)
  await client.query('DROP TRIGGER IF EXISTS trg_app_users_password_changed ON app_users')
  await client.query(`CREATE TRIGGER trg_app_users_password_changed BEFORE UPDATE OF password_hash ON app_users
                      FOR EACH ROW EXECUTE FUNCTION app_users_password_changed()`)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TRIGGER IF EXISTS trg_app_users_password_changed ON app_users')
  await client.query('DROP FUNCTION IF EXISTS app_users_password_changed()')
  await client.query('ALTER TABLE app_users DROP COLUMN IF EXISTS password_changed_at')
}
