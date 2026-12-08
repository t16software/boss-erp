/**
 * Migration 0058 — CRM extension storage: leads, deals (pipeline), contacts and activities.
 * Before this the CRM screen only had built-in sample data.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS crm_leads (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name        VARCHAR(120) NOT NULL,
      company     VARCHAR(160) NOT NULL DEFAULT '',
      email       VARCHAR(200) NOT NULL DEFAULT '',
      phone       VARCHAR(30)  NOT NULL DEFAULT '',
      source      VARCHAR(40)  NOT NULL DEFAULT 'Other',
      status      VARCHAR(20)  NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'Qualified', 'Unqualified', 'Converted')),
      assigned_to VARCHAR(120) NOT NULL DEFAULT '',
      notes       TEXT         NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS crm_contacts (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name        VARCHAR(120) NOT NULL,
      company     VARCHAR(160) NOT NULL DEFAULT '',
      position    VARCHAR(120) NOT NULL DEFAULT '',
      email       VARCHAR(200) NOT NULL DEFAULT '',
      phone       VARCHAR(30)  NOT NULL DEFAULT '',
      source      VARCHAR(40)  NOT NULL DEFAULT 'Other',
      tags        JSONB        NOT NULL DEFAULT '[]'::jsonb,
      lead_id     INT          REFERENCES crm_leads(id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS crm_deals (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      title         VARCHAR(200)  NOT NULL,
      contact_name  VARCHAR(120)  NOT NULL DEFAULT '',
      company       VARCHAR(160)  NOT NULL DEFAULT '',
      value         NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
      stage         VARCHAR(20)   NOT NULL DEFAULT 'Prospecting' CHECK (stage IN ('Prospecting', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost')),
      probability   INT           NOT NULL DEFAULT 25 CHECK (probability BETWEEN 0 AND 100),
      expected_close_date DATE,
      assigned_to   VARCHAR(120)  NOT NULL DEFAULT '',
      lead_id       INT           REFERENCES crm_leads(id) ON DELETE SET NULL,
      closed_at     TIMESTAMPTZ,
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS crm_activities (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      type        VARCHAR(20)  NOT NULL DEFAULT 'Call' CHECK (type IN ('Call', 'Email', 'Meeting', 'Note', 'Task')),
      subject     VARCHAR(200) NOT NULL,
      description TEXT         NOT NULL DEFAULT '',
      related_to  VARCHAR(160) NOT NULL DEFAULT '',
      due_date    DATE,
      done        BOOLEAN      NOT NULL DEFAULT FALSE,
      created_by  VARCHAR(120) NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_crm_leads_tenant      ON crm_leads (tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_crm_contacts_tenant   ON crm_contacts (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_crm_deals_tenant      ON crm_deals (tenant_id, stage);
    CREATE INDEX IF NOT EXISTS idx_crm_activities_tenant ON crm_activities (tenant_id, done, due_date);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS crm_activities, crm_deals, crm_contacts, crm_leads')
}
