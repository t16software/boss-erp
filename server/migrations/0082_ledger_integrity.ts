/**
 * Migration 0082 — Ledger integrity.
 *
 * credit_notes.applied_voucher / debit_notes.applied_voucher
 *   The receipt (RCPT-…) / vendor payment (PAY-…) the note was deducted from when its invoice
 *   was marked Paid. Such a note is already used: it can't also be refunded in cash.
 *
 * ledger_entries (tenant_id, coa_code) → coa_accounts (tenant_id, code)
 *   An account with postings can't be deleted; renumbering an account carries its postings.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE credit_notes ADD COLUMN IF NOT EXISTS applied_voucher VARCHAR(60);
    ALTER TABLE debit_notes  ADD COLUMN IF NOT EXISTS applied_voucher VARCHAR(60);
  `)
  const { rows: [fk] } = await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'fk_ledger_coa_account'`)
  if (!fk) {
    await client.query(`
      ALTER TABLE ledger_entries ADD CONSTRAINT fk_ledger_coa_account
        FOREIGN KEY (tenant_id, coa_code) REFERENCES coa_accounts (tenant_id, code)
        ON UPDATE CASCADE ON DELETE RESTRICT NOT VALID`)
    await client.query(`ALTER TABLE ledger_entries VALIDATE CONSTRAINT fk_ledger_coa_account`)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS fk_ledger_coa_account;
    ALTER TABLE credit_notes DROP COLUMN IF EXISTS applied_voucher;
    ALTER TABLE debit_notes  DROP COLUMN IF EXISTS applied_voucher;
  `)
}
