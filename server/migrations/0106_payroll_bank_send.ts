/**
 * Payroll → Pay Runs → Bank File → "Send to bank": when the salary file went to the bank, to whom and by whom
 * (the last banker's address is offered again next month).
 */
import type { PoolClient } from 'pg'

export async function up(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE pay_runs ADD COLUMN IF NOT EXISTS bank_sent_at   TIMESTAMPTZ;
    ALTER TABLE pay_runs ADD COLUMN IF NOT EXISTS bank_sent_to   TEXT NOT NULL DEFAULT '';
    ALTER TABLE pay_runs ADD COLUMN IF NOT EXISTS bank_sent_by   VARCHAR(120) NOT NULL DEFAULT '';
    ALTER TABLE pay_runs ADD COLUMN IF NOT EXISTS bank_account_id INT;
  `)
}

export async function down(client: PoolClient): Promise<void> {
  await client.query(`
    ALTER TABLE pay_runs DROP COLUMN IF EXISTS bank_sent_at;
    ALTER TABLE pay_runs DROP COLUMN IF EXISTS bank_sent_to;
    ALTER TABLE pay_runs DROP COLUMN IF EXISTS bank_sent_by;
    ALTER TABLE pay_runs DROP COLUMN IF EXISTS bank_account_id;
  `)
}
