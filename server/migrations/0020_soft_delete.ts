import { type PoolClient } from 'pg'

export async function up(client: PoolClient) {
  await client.query(`
    ALTER TABLE proposals          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
    ALTER TABLE packing_lists      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
    ALTER TABLE delivery_vouchers  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
    ALTER TABLE sales_invoices     ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
    ALTER TABLE credit_notes       ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
  `)
}

export async function down(client: PoolClient) {
  await client.query(`
    ALTER TABLE proposals          DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE packing_lists      DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE delivery_vouchers  DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE sales_invoices     DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE credit_notes       DROP COLUMN IF EXISTS deleted_at;
  `)
}
