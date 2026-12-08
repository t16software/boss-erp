import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- Allow walk-in POS sales in sales_invoices (no customer FK required)
    ALTER TABLE sales_invoices
      ALTER COLUMN customer_id DROP NOT NULL;

    -- Track which POS order originated an invoice
    ALTER TABLE sales_invoices
      ADD COLUMN IF NOT EXISTS pos_order_id INT REFERENCES pos_orders(id);

    -- Index for quick lookup
    CREATE INDEX IF NOT EXISTS sales_invoices_pos_order_id_idx
      ON sales_invoices(pos_order_id);
  `)
}
