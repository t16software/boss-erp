/**
 * Migration 0021 — add tax_mode to sales_invoices and proforma_invoices
 * Supports: 'exclusive' (default, tax added on top), 'inclusive' (price includes tax), 'exempt' (no tax)
 */
import type { Client } from 'pg'

export async function up(client: Client): Promise<void> {
  await client.query(`
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
    ALTER TABLE proforma_invoices
      ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
  `)
}

export async function down(client: Client): Promise<void> {
  await client.query(`
    ALTER TABLE sales_invoices      DROP COLUMN IF EXISTS tax_mode;
    ALTER TABLE proforma_invoices   DROP COLUMN IF EXISTS tax_mode;
  `)
}
