/**
 * Migration 0096 — Activity log (Business Control → Activity log).
 *
 * activity_logs (0019) held the history the screens wrote for a record. It now also holds what the server
 * records for every change a signed-in user makes (source = 'server'): who (user id, name, email — from the
 * sign-in, never from the request), what (area, action, record), when and from where (IP). Actions that are
 * not about one record (bulk delete, import, settings) have no doc_id.
 *
 * login_events: every sign-in, sign-out and failed sign-in, with the device (browser) and IP.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE activity_logs ALTER COLUMN doc_id DROP NOT NULL;
    ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS user_id   INT;
    ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS user_name VARCHAR(160) NOT NULL DEFAULT '';
    ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS source    VARCHAR(10)  NOT NULL DEFAULT 'app';
    ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS area      VARCHAR(120) NOT NULL DEFAULT '';
    ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS ip        VARCHAR(64)  NOT NULL DEFAULT '';
    CREATE INDEX IF NOT EXISTS idx_activity_logs_feed ON activity_logs(tenant_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs(tenant_id, user_email);

    CREATE TABLE IF NOT EXISTS login_events (
      id          SERIAL       PRIMARY KEY,
      tenant_id   INT          NOT NULL,
      user_id     INT,
      email       VARCHAR(160) NOT NULL DEFAULT '',
      name        VARCHAR(160) NOT NULL DEFAULT '',
      event       VARCHAR(20)  NOT NULL CHECK (event IN ('sign_in', 'sign_out', 'failed')),
      detail      VARCHAR(200) NOT NULL DEFAULT '',
      ip          VARCHAR(64)  NOT NULL DEFAULT '',
      user_agent  TEXT         NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_login_events_feed ON login_events(tenant_id, created_at DESC, id DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS login_events;
    DROP INDEX IF EXISTS idx_activity_logs_user;
    DROP INDEX IF EXISTS idx_activity_logs_feed;
    ALTER TABLE activity_logs DROP COLUMN IF EXISTS ip, DROP COLUMN IF EXISTS area, DROP COLUMN IF EXISTS source,
      DROP COLUMN IF EXISTS user_name, DROP COLUMN IF EXISTS user_id;
    DELETE FROM activity_logs WHERE doc_id IS NULL;
    ALTER TABLE activity_logs ALTER COLUMN doc_id SET NOT NULL;
  `)
}
