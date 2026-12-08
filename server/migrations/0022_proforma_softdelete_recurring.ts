/**
 * Migration 0022 — proforma soft-delete + recurring invoice columns
 *
 * Up:
 *   - Add deleted_at to proforma_invoices (soft-delete)
 *   - Add recurring_frequency + recurring_end_date to sales_invoices
 *
 * Down:
 *   - Remove the added columns
 */

export async function up(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE proforma_invoices
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;

    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS recurring_frequency VARCHAR(20) NOT NULL DEFAULT 'none',
      ADD COLUMN IF NOT EXISTS recurring_end_date   DATE;
  `)
}

export async function down(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE proforma_invoices   DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE sales_invoices      DROP COLUMN IF EXISTS recurring_frequency;
    ALTER TABLE sales_invoices      DROP COLUMN IF EXISTS recurring_end_date;
  `)
}
