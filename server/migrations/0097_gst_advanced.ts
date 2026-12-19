/**
 * Migration 0097 — GST returns, reconciliation and filing tracker (GST module).
 *
 *   customers.state_code / vendors.state_code   place of supply of a party without a GSTIN (two-digit GST
 *                                               state code; a GSTIN's own first two digits win when present)
 *   purchase_invoices.supplier_inv_no / _date   the supplier's own bill number and date — what GSTR-2B lists,
 *                                               so purchases can be matched to it
 *   gst_filings                                 GSTR-1 / GSTR-3B (CMP-08 for composition dealers) marked as filed
 *                                               for a period (ARN, date)
 *   gst_2b                                      the GSTR-2B file uploaded for a period, to reconcile against
 *   system_config.gst_settings                  GST → Settings (business type, filing frequency, …) — these were
 *                                               sent with PUT /api/config, which never stored them
 *
 * A return period is the month it ends in ('YYYY-MM'): a quarterly (QRMP) return uses the quarter's last month.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE customers ADD COLUMN IF NOT EXISTS state_code VARCHAR(2);
    ALTER TABLE vendors   ADD COLUMN IF NOT EXISTS state_code VARCHAR(2);
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS supplier_inv_no   VARCHAR(40) NOT NULL DEFAULT '';
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS supplier_inv_date DATE;
    ALTER TABLE system_config ADD COLUMN IF NOT EXISTS gst_settings JSONB;

    CREATE TABLE IF NOT EXISTS gst_filings (
      id           SERIAL       PRIMARY KEY,
      tenant_id    INT          NOT NULL,
      return_type  VARCHAR(10)  NOT NULL CHECK (return_type IN ('GSTR1', 'GSTR3B', 'CMP08')),
      period       VARCHAR(7)   NOT NULL,
      arn          VARCHAR(40)  NOT NULL DEFAULT '',
      filed_on     DATE         NOT NULL,
      filed_by     VARCHAR(160) NOT NULL DEFAULT '',
      notes        TEXT         NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, return_type, period)
    );

    CREATE TABLE IF NOT EXISTS gst_2b (
      id           SERIAL       PRIMARY KEY,
      tenant_id    INT          NOT NULL,
      period       VARCHAR(7)   NOT NULL,
      data         JSONB        NOT NULL,
      uploaded_by  VARCHAR(160) NOT NULL DEFAULT '',
      uploaded_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, period)
    );
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS gst_2b;
    DROP TABLE IF EXISTS gst_filings;
    ALTER TABLE system_config DROP COLUMN IF EXISTS gst_settings;
    ALTER TABLE purchase_invoices DROP COLUMN IF EXISTS supplier_inv_date, DROP COLUMN IF EXISTS supplier_inv_no;
    ALTER TABLE vendors   DROP COLUMN IF EXISTS state_code;
    ALTER TABLE customers DROP COLUMN IF EXISTS state_code;
  `)
}
