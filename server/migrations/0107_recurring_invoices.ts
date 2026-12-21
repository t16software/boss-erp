/**
 * Migration 0107 — recurring sales invoices that actually repeat (server/lib/recurringInvoices.ts).
 *
 *   recurring_mode       'draft' = the next invoice is saved as a draft to check · 'email' = posted and emailed to the customer
 *   recurring_next_date  when the next one is due (NULL = not recurring)
 *   recurring_count      how many have been made from it (the next date counts from the first invoice's date,
 *                        so 31 Jan → 28 Feb → 31 Mar, never drifting)
 *   recurring_paused     paused by the user
 *   recurring_parent_id  on a made invoice: the invoice it repeats
 *   recurring_last_error why the last one could not be posted / emailed
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_mode       VARCHAR(10) NOT NULL DEFAULT 'draft';
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_next_date  DATE;
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_count      INT NOT NULL DEFAULT 0;
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_paused     BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_parent_id  INT;
    ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS recurring_last_error TEXT NOT NULL DEFAULT '';
    -- One invoice per schedule per date, even with two servers running the job
    CREATE UNIQUE INDEX IF NOT EXISTS uq_sinv_recurring_made ON sales_invoices (recurring_parent_id, date)
      WHERE recurring_parent_id IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS ix_sinv_recurring_due ON sales_invoices (tenant_id, recurring_next_date)
      WHERE recurring_next_date IS NOT NULL;
  `)
  // Invoices already marked recurring: their next date from the invoice date
  await client.query(`
    UPDATE sales_invoices SET recurring_next_date = (date + CASE recurring_frequency
        WHEN 'weekly' THEN INTERVAL '7 days' WHEN 'monthly' THEN INTERVAL '1 month'
        WHEN 'quarterly' THEN INTERVAL '3 months' WHEN 'yearly' THEN INTERVAL '1 year' END)::date
     WHERE recurring_frequency IN ('weekly','monthly','quarterly','yearly') AND recurring_next_date IS NULL AND deleted_at IS NULL`)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP INDEX IF EXISTS uq_sinv_recurring_made;
    DROP INDEX IF EXISTS ix_sinv_recurring_due;
    ALTER TABLE sales_invoices DROP COLUMN IF EXISTS recurring_mode, DROP COLUMN IF EXISTS recurring_next_date,
      DROP COLUMN IF EXISTS recurring_count, DROP COLUMN IF EXISTS recurring_paused,
      DROP COLUMN IF EXISTS recurring_parent_id, DROP COLUMN IF EXISTS recurring_last_error;
  `)
}
