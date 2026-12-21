/**
 * Migration 0104 — Bank reconciliation (Accounts → Bank Reconciliation): the date each bank-account posting cleared
 * the bank (its "bank date"), and where it was matched from (by hand, or a line of an imported bank statement).
 * A posting without a row here has not cleared yet. Removed with its ledger line.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS bank_clearances (
      ledger_entry_id INTEGER PRIMARY KEY REFERENCES ledger_entries(id) ON DELETE CASCADE,
      tenant_id       INTEGER NOT NULL,
      cleared_on      DATE NOT NULL,
      source          VARCHAR(12) NOT NULL DEFAULT 'manual',   -- 'manual' | 'statement'
      statement_ref   VARCHAR(120) NOT NULL DEFAULT '',
      cleared_by      VARCHAR(160) NOT NULL DEFAULT '',
      cleared_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS bank_clearances_tenant ON bank_clearances (tenant_id, cleared_on);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS bank_clearances')
}
