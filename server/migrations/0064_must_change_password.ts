/**
 * Migration 0064 — must_change_password on app_users (master and tenant databases)
 *
 * Set when a user is given a generated password (signup, admin password reset). Their
 * session is restricted to the password change until they choose their own.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE')
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE app_users DROP COLUMN IF EXISTS must_change_password')
}
