/**
 * Migration 0112 — expense vouchers (topbar Quick Access → Record Expense)
 *
 * A simple expense (rent, tea, travel, courier…) is saved as a voucher of type "expense": the
 * vouchers row (EXP-0001, date, paid to, bill no, notes, amount) plus its two ledger lines —
 * Dr the expense account, Cr the cash / bank account it was paid from. It needs no extension,
 * so the type list on vouchers gains "expense".
 */
import type pg from 'pg'

const TYPES = ['payment', 'receipt', 'contra', 'journal', 'credit-note', 'debit-note', 'expense']

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE vouchers DROP CONSTRAINT IF EXISTS vouchers_type_check`)
  await client.query(`ALTER TABLE vouchers ADD CONSTRAINT vouchers_type_check CHECK (type IN (${TYPES.map(t => `'${t}'`).join(',')}))`)
}

export async function down(client: pg.PoolClient) {
  await client.query(`DELETE FROM vouchers WHERE type = 'expense'`)
  await client.query(`ALTER TABLE vouchers DROP CONSTRAINT IF EXISTS vouchers_type_check`)
  await client.query(`ALTER TABLE vouchers ADD CONSTRAINT vouchers_type_check CHECK (type IN (${TYPES.slice(0, -1).map(t => `'${t}'`).join(',')}))`)
}
