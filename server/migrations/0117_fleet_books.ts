/**
 * Migration 0117 — fleet costs in the books. A fuel / repair / toll … expense and a service record with a cost now
 * post a voucher (lib/fleetBooks.ts): DR the expense, CR the cash or bank account it was paid from.
 * paid_from: that account; voucher_no: the voucher booking it (re-booked on edit, reversed on delete).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  for (const t of ['fleet_expenses', 'fleet_service_records']) {
    const { rows } = await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])
    if (!rows[0].t) continue
    await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS paid_from VARCHAR(20), ADD COLUMN IF NOT EXISTS voucher_no VARCHAR(40)`)
  }
}

export async function down(client: pg.PoolClient) {
  for (const t of ['fleet_expenses', 'fleet_service_records']) {
    const { rows } = await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])
    if (rows[0].t) await client.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS paid_from, DROP COLUMN IF EXISTS voucher_no`)
  }
}
