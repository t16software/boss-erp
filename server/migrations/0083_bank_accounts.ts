/**
 * Migration 0083 — the organisation's bank accounts (Settings → Finance → Bank Accounts).
 * Any number of accounts; the one marked default is printed on invoices and quotations
 * (it replaces the single "Bank details" text of the Brand Kit, which stays as the fallback
 * while no account is saved). An account may be linked to its ledger account (coa_code).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT          NOT NULL,
      label         VARCHAR(60)  NOT NULL DEFAULT '',
      bank_name     VARCHAR(120) NOT NULL,
      branch_name   VARCHAR(120) NOT NULL DEFAULT '',
      account_name  VARCHAR(120) NOT NULL DEFAULT '',
      account_no    VARCHAR(34)  NOT NULL,
      ifsc          VARCHAR(11)  NOT NULL DEFAULT '',
      account_type  VARCHAR(20)  NOT NULL DEFAULT 'Current',
      upi_id        VARCHAR(100) NOT NULL DEFAULT '',
      swift_code    VARCHAR(11)  NOT NULL DEFAULT '',
      coa_code      VARCHAR(20)  NOT NULL DEFAULT '',
      is_default    BOOLEAN      NOT NULL DEFAULT FALSE,
      status        VARCHAR(10)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
      created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      deleted_at    TIMESTAMP
    );
    -- One default per organisation, and an account number only once
    CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_accounts_default ON bank_accounts (tenant_id) WHERE is_default AND deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_accounts_number ON bank_accounts (tenant_id, account_no) WHERE deleted_at IS NULL;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS bank_accounts')
}
