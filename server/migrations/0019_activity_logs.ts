/**
 * Migration 0019 — Activity Logs (audit trail for sales documents)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS activity_logs (
      id          SERIAL       PRIMARY KEY,
      tenant_id   INT          NOT NULL,
      doc_type    VARCHAR(40)  NOT NULL,
      doc_id      INT          NOT NULL,
      doc_no      VARCHAR(60)  NOT NULL DEFAULT '',
      action      VARCHAR(60)  NOT NULL,
      notes       TEXT         NOT NULL DEFAULT '',
      user_email  VARCHAR(160) NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_activity_logs_doc    ON activity_logs(doc_type, doc_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_tenant ON activity_logs(tenant_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`DROP TABLE IF EXISTS activity_logs;`)
}
