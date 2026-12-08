/**
 * Migration 0060 — CRM lead capture
 *
 * - crm_lead_channels: the ways a company collects leads (Facebook / Instagram lead ads,
 *   Google Ads lead forms, LinkedIn / TikTok via Zapier or Make, website form, any webhook).
 *   Each has a secret token in its public URL, an owner to assign and an optional auto follow-up.
 * - crm_lead_events:   capture log — every submission and what happened to it.
 * - crm_leads:         where a lead came from (channel, campaign, ad, UTM tags), the message they
 *                      sent, and how many times the same person submitted.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS crm_lead_channels (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name          VARCHAR(120) NOT NULL,
      kind          VARCHAR(20)  NOT NULL CHECK (kind IN ('meta', 'google', 'linkedin', 'tiktok', 'website', 'webhook')),
      token         VARCHAR(64)  NOT NULL UNIQUE,
      active        BOOLEAN      NOT NULL DEFAULT TRUE,
      assign_to     VARCHAR(120) NOT NULL DEFAULT '',
      auto_task     BOOLEAN      NOT NULL DEFAULT TRUE,
      config        JSONB        NOT NULL DEFAULT '{}'::jsonb,
      lead_count    INT          NOT NULL DEFAULT 0,
      last_lead_at  TIMESTAMPTZ,
      created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_crm_lead_channels_tenant ON crm_lead_channels (tenant_id);

    ALTER TABLE crm_leads
      ADD COLUMN IF NOT EXISTS channel_id        INT          REFERENCES crm_lead_channels(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS campaign          VARCHAR(160) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS ad_name           VARCHAR(160) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS utm               JSONB        NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS message           TEXT         NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS external_id       VARCHAR(120) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS submissions       INT          NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS last_submitted_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_crm_leads_email ON crm_leads (tenant_id, LOWER(email)) WHERE email <> '';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_external ON crm_leads (tenant_id, external_id) WHERE external_id <> '';

    CREATE TABLE IF NOT EXISTS crm_lead_events (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channel_id  INT          REFERENCES crm_lead_channels(id) ON DELETE SET NULL,
      source      VARCHAR(40)  NOT NULL DEFAULT '',
      status      VARCHAR(12)  NOT NULL CHECK (status IN ('created', 'duplicate', 'test', 'rejected', 'error')),
      message     VARCHAR(400) NOT NULL DEFAULT '',
      lead_id     INT          REFERENCES crm_leads(id) ON DELETE SET NULL,
      payload     JSONB        NOT NULL DEFAULT '{}'::jsonb,
      received_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_crm_lead_events_tenant ON crm_lead_events (tenant_id, received_at DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS crm_lead_events;
    DROP INDEX IF EXISTS uq_crm_leads_external;
    DROP INDEX IF EXISTS idx_crm_leads_email;
    ALTER TABLE crm_leads
      DROP COLUMN IF EXISTS channel_id, DROP COLUMN IF EXISTS campaign, DROP COLUMN IF EXISTS ad_name,
      DROP COLUMN IF EXISTS utm, DROP COLUMN IF EXISTS message, DROP COLUMN IF EXISTS external_id,
      DROP COLUMN IF EXISTS submissions, DROP COLUMN IF EXISTS last_submitted_at;
    DROP TABLE IF EXISTS crm_lead_channels;
  `)
}
