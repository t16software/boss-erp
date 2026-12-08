/**
 * Migration 0023 — add gst_type to financial documents
 *
 * Adds gst_type column (cgst_sgst = intra-state split, igst = inter-state)
 * to: sales_invoices, proforma_invoices, credit_notes, purchase_orders
 */

export async function up(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    ALTER TABLE proforma_invoices
      ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    ALTER TABLE credit_notes
      ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    ALTER TABLE purchase_orders
      ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';
  `)
}

export async function down(db: { query: (sql: string) => Promise<unknown> }) {
  await db.query(`
    ALTER TABLE sales_invoices      DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE proforma_invoices   DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE credit_notes        DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE purchase_orders     DROP COLUMN IF EXISTS gst_type;
  `)
}
