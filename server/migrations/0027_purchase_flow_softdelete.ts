/**
 * Migration 0027 — Purchase Flow: add deleted_at column to all 6 purchase-flow
 * tables so crudRouter's softDelete=true feature works correctly.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE purchase_requests    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE purchase_quotations  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE purchase_flow_orders ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE grns                 ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE purchase_invoices    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
    ALTER TABLE debit_notes          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE purchase_requests    DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE purchase_quotations  DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE purchase_flow_orders DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE grns                 DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE purchase_invoices    DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE debit_notes          DROP COLUMN IF EXISTS deleted_at;
  `)
}
