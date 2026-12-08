/**
 * Migration 0059 — CRM pipeline upgrade
 *
 * - crm_deals:       priority (colour on the board), description, lost reason and the
 *                    customer created / linked when the deal is won.
 * - crm_activities:  deal_id, so notes, calls and meetings can be logged on a deal.
 * - crm_deal_history: every stage move (who, when, from → to) for the deal timeline.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE crm_deals
      ADD COLUMN IF NOT EXISTS priority    VARCHAR(10)  NOT NULL DEFAULT 'Medium',
      ADD COLUMN IF NOT EXISTS description TEXT         NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS lost_reason VARCHAR(200) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS customer_id INT          REFERENCES customers(id) ON DELETE SET NULL;
    DO $$ BEGIN
      ALTER TABLE crm_deals ADD CONSTRAINT crm_deals_priority_check CHECK (priority IN ('Low', 'Medium', 'High', 'Hot'));
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    ALTER TABLE crm_activities
      ADD COLUMN IF NOT EXISTS deal_id INT REFERENCES crm_deals(id) ON DELETE CASCADE;
    CREATE INDEX IF NOT EXISTS idx_crm_activities_deal ON crm_activities (deal_id);

    CREATE TABLE IF NOT EXISTS crm_deal_history (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      deal_id     INT          NOT NULL REFERENCES crm_deals(id) ON DELETE CASCADE,
      from_stage  VARCHAR(20),
      to_stage    VARCHAR(20)  NOT NULL,
      changed_by  VARCHAR(120) NOT NULL DEFAULT '',
      changed_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_crm_deal_history_deal ON crm_deal_history (deal_id, changed_at);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS crm_deal_history;
    DROP INDEX IF EXISTS idx_crm_activities_deal;
    ALTER TABLE crm_activities DROP COLUMN IF EXISTS deal_id;
    ALTER TABLE crm_deals DROP CONSTRAINT IF EXISTS crm_deals_priority_check;
    ALTER TABLE crm_deals
      DROP COLUMN IF EXISTS priority, DROP COLUMN IF EXISTS description,
      DROP COLUMN IF EXISTS lost_reason, DROP COLUMN IF EXISTS customer_id;
  `)
}
