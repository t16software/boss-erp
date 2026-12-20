/**
 * Migration 0100 — Internal notes on sales and purchase documents: for the team only — never printed on the
 * PDF, never in emails / WhatsApp to customers or vendors (lib/internalNotes.ts). The existing "notes" stay
 * the customer-facing remarks printed on the document.
 */
import type pg from 'pg'

export const INTERNAL_NOTE_TABLES = [
  'proposals', 'proforma_invoices', 'packing_lists', 'delivery_vouchers', 'sales_invoices', 'credit_notes',
  'purchase_requests', 'purchase_quotations', 'purchase_flow_orders', 'grns', 'purchase_invoices', 'debit_notes',
]

export async function up(client: pg.PoolClient) {
  for (const t of INTERNAL_NOTE_TABLES) await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS internal_notes TEXT NOT NULL DEFAULT ''`)
}

export async function down(client: pg.PoolClient) {
  for (const t of INTERNAL_NOTE_TABLES) await client.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS internal_notes`)
}
