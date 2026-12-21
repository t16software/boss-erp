/**
 * Migration 0103 — an organisation reports paying its platform bill ("I've paid": UPI / bank reference, date,
 * optional screenshot) → status 'Submitted' until the platform's Super Admin confirms (Paid) or rejects it
 * (back to Due, with the reason shown to the organisation). Master DB only.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

async function isMaster(client: pg.PoolClient) {
  const { rows: [r] } = await client.query('SELECT current_database() AS db')
  return r.db === MASTER_DB_NAME
}

export async function up(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query(`
    ALTER TABLE tenant_billing_invoices DROP CONSTRAINT IF EXISTS tenant_billing_invoices_status_check;
    ALTER TABLE tenant_billing_invoices ADD CONSTRAINT tenant_billing_invoices_status_check
      CHECK (status IN ('Due', 'Submitted', 'Paid', 'Cancelled'));
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_method  VARCHAR(20)  NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_ref     VARCHAR(60)  NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_date    DATE;
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_amount  NUMERIC(12,2);
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_note    VARCHAR(500) NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claim_proof   TEXT         NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claimed_by    VARCHAR(160) NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS claimed_at    TIMESTAMPTZ;
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS reject_reason VARCHAR(300) NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query(`
    UPDATE tenant_billing_invoices SET status = 'Due' WHERE status = 'Submitted';
    ALTER TABLE tenant_billing_invoices DROP CONSTRAINT IF EXISTS tenant_billing_invoices_status_check;
    ALTER TABLE tenant_billing_invoices ADD CONSTRAINT tenant_billing_invoices_status_check CHECK (status IN ('Due', 'Paid', 'Cancelled'));
    ALTER TABLE tenant_billing_invoices DROP COLUMN IF EXISTS claim_method, DROP COLUMN IF EXISTS claim_ref, DROP COLUMN IF EXISTS claim_date,
      DROP COLUMN IF EXISTS claim_amount, DROP COLUMN IF EXISTS claim_note, DROP COLUMN IF EXISTS claim_proof,
      DROP COLUMN IF EXISTS claimed_by, DROP COLUMN IF EXISTS claimed_at, DROP COLUMN IF EXISTS reject_reason;
  `)
}
