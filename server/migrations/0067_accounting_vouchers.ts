/**
 * Migration 0067 — Accounting Vouchers extension
 *
 * One row per voucher (payment, receipt, contra, journal, credit note, debit note) with its
 * status and audit trail. The debit / credit lines themselves live in ledger_entries under the
 * same voucher number, so the ledger and reports see them like any other entry. Cancelling
 * posts a reversing entry (REV-<voucher no>) instead of deleting anything.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS vouchers (
      id             SERIAL PRIMARY KEY,
      tenant_id      INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      voucher_no     VARCHAR(40)   NOT NULL,
      type           VARCHAR(20)   NOT NULL
                     CHECK (type IN ('payment','receipt','contra','journal','credit-note','debit-note')),
      date           DATE          NOT NULL,
      party_name     VARCHAR(160)  NOT NULL DEFAULT '',
      reference      VARCHAR(80)   NOT NULL DEFAULT '',
      narration      TEXT          NOT NULL DEFAULT '',
      amount         NUMERIC(18,2) NOT NULL DEFAULT 0,
      status         VARCHAR(12)   NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted','Cancelled')),
      reversal_no    VARCHAR(40),
      cancel_reason  TEXT,
      created_by_id  INT,
      created_by     VARCHAR(120)  NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      cancelled_by   VARCHAR(120),
      cancelled_at   TIMESTAMPTZ,
      UNIQUE (tenant_id, voucher_no)
    );
    CREATE INDEX IF NOT EXISTS idx_vouchers_tenant_date ON vouchers(tenant_id, date DESC, id DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS vouchers')
}
