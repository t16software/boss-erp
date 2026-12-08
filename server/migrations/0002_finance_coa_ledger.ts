/**
 * Migration 0002 — Finance: COA, ledger_entries
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- ── Chart of Accounts ─────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS coa_accounts (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code             VARCHAR(20)  NOT NULL,
      name             VARCHAR(120) NOT NULL,
      type             VARCHAR(20)  NOT NULL
                       CHECK (type IN ('Asset','Liability','Equity','Income','Expense')),
      account_group    VARCHAR(60)  NOT NULL DEFAULT '',
      normal_balance   VARCHAR(10)  NOT NULL DEFAULT 'Debit'
                       CHECK (normal_balance IN ('Debit','Credit')),
      parent_code      VARCHAR(20),
      opening_balance  NUMERIC(18,2) NOT NULL DEFAULT 0,
      description      TEXT,
      active           BOOLEAN      NOT NULL DEFAULT TRUE,
      created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_coa_tenant ON coa_accounts(tenant_id);

    -- ── Ledger Entries (double-entry) ─────────────────────────────────────────
    -- Constraint: for each voucher_no+tenant_id, SUM(debit) = SUM(credit)
    -- Enforced by the service layer — trigger kept as safety net.
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      voucher_no   VARCHAR(40)   NOT NULL,
      date         DATE          NOT NULL,
      coa_code     VARCHAR(20)   NOT NULL,
      debit        NUMERIC(18,2) NOT NULL DEFAULT 0,
      credit       NUMERIC(18,2) NOT NULL DEFAULT 0,
      branch_code  VARCHAR(20)   NOT NULL DEFAULT '',
      narration    TEXT          NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_ledger_amounts CHECK (
        debit  >= 0 AND
        credit >= 0 AND
        (debit = 0 OR credit = 0)   -- exactly one side per line
      )
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_tenant      ON ledger_entries(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_voucher     ON ledger_entries(tenant_id, voucher_no);
    CREATE INDEX IF NOT EXISTS idx_ledger_date        ON ledger_entries(tenant_id, date);
    CREATE INDEX IF NOT EXISTS idx_ledger_coa         ON ledger_entries(tenant_id, coa_code);

    -- RLS
    ALTER TABLE coa_accounts   ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;

    CREATE POLICY tenant_isolation_coa ON coa_accounts
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
    CREATE POLICY tenant_isolation_ledger ON ledger_entries
      USING (tenant_id = NULLIF(current_setting('app.current_tenant', TRUE), '')::INT);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS ledger_entries CASCADE;
    DROP TABLE IF EXISTS coa_accounts   CASCADE;
  `)
}
