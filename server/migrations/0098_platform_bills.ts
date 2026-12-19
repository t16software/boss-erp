/**
 * Migration 0098 — Platform bills (Business Control → Billing & Plan, lib/billing.ts).
 *
 * Every organisation on a paid plan gets one bill a month (period_key 'YYYY-MM' — one per month), paid
 * manually (bank transfer / UPI) and marked paid by the Super Admin with the payment reference.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS period_key VARCHAR(7);
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS plan_name  VARCHAR(120) NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS reference  VARCHAR(80)  NOT NULL DEFAULT '';
    ALTER TABLE tenant_billing_invoices ADD COLUMN IF NOT EXISTS marked_by  VARCHAR(160) NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_inv_month ON tenant_billing_invoices (tenant_id, period_key) WHERE period_key IS NOT NULL;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP INDEX IF EXISTS uq_billing_inv_month;
    ALTER TABLE tenant_billing_invoices DROP COLUMN IF EXISTS marked_by, DROP COLUMN IF EXISTS reference,
      DROP COLUMN IF EXISTS plan_name, DROP COLUMN IF EXISTS period_key;
  `)
}
