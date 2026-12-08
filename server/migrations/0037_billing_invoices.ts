import type { PoolClient } from 'pg'

export const up = async (client: PoolClient) => {
  await client.query(`
    CREATE TABLE IF NOT EXISTS tenant_billing_invoices (
      id          SERIAL PRIMARY KEY,
      tenant_id   INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      invoice_no  VARCHAR(40) NOT NULL,
      period      VARCHAR(20) NOT NULL,
      due_date    DATE NOT NULL,
      amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
      currency    VARCHAR(10) NOT NULL DEFAULT 'INR',
      status      VARCHAR(20) NOT NULL DEFAULT 'Due' CHECK (status IN ('Due','Paid','Cancelled')),
      paid_at     TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_billing_inv_tenant ON tenant_billing_invoices(tenant_id)
  `)
}

export const down = async (client: PoolClient) => {
  await client.query(`DROP TABLE IF EXISTS tenant_billing_invoices`)
}
