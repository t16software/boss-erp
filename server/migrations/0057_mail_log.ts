/**
 * Migration 0057 — mail_log: every document emailed from the app (invoice, quotation, PO, letter…),
 * who sent it, to whom, and whether the mail server accepted it.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS mail_log (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      doc_type    VARCHAR(40)  NOT NULL DEFAULT '',
      doc_no      VARCHAR(60)  NOT NULL DEFAULT '',
      to_addrs    TEXT         NOT NULL,
      cc_addrs    TEXT         NOT NULL DEFAULT '',
      subject     VARCHAR(200) NOT NULL,
      status      VARCHAR(10)  NOT NULL CHECK (status IN ('Sent', 'Failed')),
      error       TEXT         NOT NULL DEFAULT '',
      sent_by     INT,
      sent_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `)
  await client.query('CREATE INDEX IF NOT EXISTS idx_mail_log_doc ON mail_log (tenant_id, doc_type, doc_no)')
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS mail_log')
}
