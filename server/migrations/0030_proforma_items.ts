/**
 * Migration 0030 — Add items JSONB column to proforma_invoices
 *
 * The front-end ProformaTab sends an `items` array in the payload.
 * Without this column the INSERT fails with an internal server error.
 */

export async function up(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE proforma_invoices
      ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;
  `)
}

export async function down(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE proforma_invoices
      DROP COLUMN IF EXISTS items;
  `)
}
