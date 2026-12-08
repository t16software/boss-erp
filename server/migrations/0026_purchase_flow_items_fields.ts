/**
 * Migration 0026 — Purchase Flow: add items JSONB, requester, department, gst_type
 * to purchase_requests, purchase_quotations, purchase_flow_orders, grns,
 * purchase_invoices, and debit_notes. Also add subtotal/total_tax/grand_total
 * to grns and debit_notes.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- purchase_requests: items JSONB + gst_type + subtotal + total_tax + grand_total
    ALTER TABLE purchase_requests
      ADD COLUMN IF NOT EXISTS items       JSONB         NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS gst_type    VARCHAR(20)   NOT NULL DEFAULT 'cgst_sgst',
      ADD COLUMN IF NOT EXISTS subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS grand_total NUMERIC(18,2) NOT NULL DEFAULT 0;

    -- purchase_quotations: items JSONB + requester + department + gst_type
    ALTER TABLE purchase_quotations
      ADD COLUMN IF NOT EXISTS items      JSONB       NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS requester  VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS department VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS gst_type   VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    -- purchase_flow_orders: items JSONB + requester + department + gst_type
    ALTER TABLE purchase_flow_orders
      ADD COLUMN IF NOT EXISTS items      JSONB       NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS requester  VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS department VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS gst_type   VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    -- grns: items JSONB + requester + department + subtotal + total_tax + grand_total
    ALTER TABLE grns
      ADD COLUMN IF NOT EXISTS items       JSONB         NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS requester   VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS department  VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS grand_total NUMERIC(18,2) NOT NULL DEFAULT 0;

    -- purchase_invoices: items JSONB + requester + department + gst_type
    ALTER TABLE purchase_invoices
      ADD COLUMN IF NOT EXISTS items      JSONB       NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS requester  VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS department VARCHAR(80) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS gst_type   VARCHAR(20) NOT NULL DEFAULT 'cgst_sgst';

    -- debit_notes: items JSONB + requester + department + subtotal + total_tax + grand_total + gst_type
    ALTER TABLE debit_notes
      ADD COLUMN IF NOT EXISTS items       JSONB         NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS requester   VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS department  VARCHAR(80)   NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS subtotal    NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_tax   NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS grand_total NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS gst_type    VARCHAR(20)   NOT NULL DEFAULT 'cgst_sgst';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE purchase_requests   DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS gst_type, DROP COLUMN IF EXISTS subtotal, DROP COLUMN IF EXISTS total_tax, DROP COLUMN IF EXISTS grand_total;
    ALTER TABLE purchase_quotations DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS requester, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE purchase_flow_orders DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS requester, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE grns                DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS requester, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS subtotal, DROP COLUMN IF EXISTS total_tax, DROP COLUMN IF EXISTS grand_total;
    ALTER TABLE purchase_invoices   DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS requester, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS gst_type;
    ALTER TABLE debit_notes         DROP COLUMN IF EXISTS items, DROP COLUMN IF EXISTS requester, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS subtotal, DROP COLUMN IF EXISTS total_tax, DROP COLUMN IF EXISTS grand_total, DROP COLUMN IF EXISTS gst_type;
  `)
}
