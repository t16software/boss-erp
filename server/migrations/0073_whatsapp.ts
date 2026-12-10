/**
 * Migration 0073 — WhatsApp Business extension (module key "whatsapp"), Meta WhatsApp Cloud API
 *
 *   wa_settings        the organisation's connected number (secrets encrypted), notification rules
 *   wa_templates       message templates, created here and submitted to Meta for approval
 *   wa_contacts        WhatsApp contacts (one per number), linked to a customer / lead; opt-out
 *   wa_messages        every message in and out (inbox, documents, notifications, campaigns) + status
 *   wa_campaigns       broadcasts of an approved template to a list, and their recipients
 *   wa_doc_state       last status seen per document — automatic notifications fire on changes
 *   wa_webhook_keys    (master DB) public webhook token → organisation
 *
 * The AI Chatbot now answers WhatsApp through this connection, so its own WhatsApp columns go.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS wa_settings (
      tenant_id           INT           PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      phone_number_id     VARCHAR(40)   NOT NULL DEFAULT '',
      waba_id             VARCHAR(40)   NOT NULL DEFAULT '',
      app_id              VARCHAR(40)   NOT NULL DEFAULT '',
      secrets             TEXT          NOT NULL DEFAULT '',
      verify_token        VARCHAR(80)   NOT NULL DEFAULT '',
      display_phone       VARCHAR(40)   NOT NULL DEFAULT '',
      verified_name       VARCHAR(160)  NOT NULL DEFAULT '',
      quality             VARCHAR(20)   NOT NULL DEFAULT '',
      status              VARCHAR(12)   NOT NULL DEFAULT 'New' CHECK (status IN ('New','Connected','Error')),
      last_error          TEXT          NOT NULL DEFAULT '',
      country_code        VARCHAR(4)    NOT NULL DEFAULT '91',
      bot_on              BOOLEAN       NOT NULL DEFAULT TRUE,
      notify              JSONB         NOT NULL DEFAULT '{}',
      notify_since        TIMESTAMPTZ,
      connected_at        TIMESTAMPTZ,
      updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS wa_templates (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name                VARCHAR(512)  NOT NULL,
      language            VARCHAR(10)   NOT NULL DEFAULT 'en',
      category            VARCHAR(16)   NOT NULL DEFAULT 'UTILITY' CHECK (category IN ('UTILITY','MARKETING','AUTHENTICATION')),
      header_type         VARCHAR(10)   NOT NULL DEFAULT 'NONE' CHECK (header_type IN ('NONE','TEXT','DOCUMENT')),
      header_text         VARCHAR(60)   NOT NULL DEFAULT '',
      body                TEXT          NOT NULL,
      footer              VARCHAR(60)   NOT NULL DEFAULT '',
      examples            JSONB         NOT NULL DEFAULT '[]',
      purpose             VARCHAR(20)   NOT NULL DEFAULT 'custom',
      status              VARCHAR(12)   NOT NULL DEFAULT 'DRAFT',
      meta_id             VARCHAR(40)   NOT NULL DEFAULT '',
      rejected_reason     TEXT          NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, name, language)
    );

    CREATE TABLE IF NOT EXISTS wa_contacts (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      wa_id               VARCHAR(20)   NOT NULL,
      name                VARCHAR(160)  NOT NULL DEFAULT '',
      profile_name        VARCHAR(160)  NOT NULL DEFAULT '',
      customer_id         INT,
      lead_id             INT,
      opted_out           BOOLEAN       NOT NULL DEFAULT FALSE,
      status              VARCHAR(8)    NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Bot','Closed')),
      assigned_to         VARCHAR(120)  NOT NULL DEFAULT '',
      unread              INT           NOT NULL DEFAULT 0,
      last_inbound_at     TIMESTAMPTZ,
      last_message_at     TIMESTAMPTZ,
      last_text           VARCHAR(300)  NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, wa_id)
    );
    CREATE INDEX IF NOT EXISTS idx_wa_contacts_last ON wa_contacts(tenant_id, last_message_at DESC NULLS LAST);

    CREATE TABLE IF NOT EXISTS wa_messages (
      id                  BIGSERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL,
      contact_id          INT           NOT NULL REFERENCES wa_contacts(id) ON DELETE CASCADE,
      direction           VARCHAR(3)    NOT NULL CHECK (direction IN ('in','out')),
      type                VARCHAR(12)   NOT NULL DEFAULT 'text',
      body                TEXT          NOT NULL DEFAULT '',
      template_name       VARCHAR(512)  NOT NULL DEFAULT '',
      file_name           VARCHAR(200)  NOT NULL DEFAULT '',
      wa_message_id       VARCHAR(160),
      status              VARCHAR(10)   NOT NULL DEFAULT 'sent',
      error               TEXT          NOT NULL DEFAULT '',
      source              VARCHAR(12)   NOT NULL DEFAULT 'inbox',
      author              VARCHAR(120)  NOT NULL DEFAULT '',
      ref                 VARCHAR(60)   NOT NULL DEFAULT '',
      campaign_id         INT,
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      status_at           TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_wa_msg_contact ON wa_messages(contact_id, id);
    CREATE INDEX IF NOT EXISTS idx_wa_msg_tenant ON wa_messages(tenant_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_msg_id ON wa_messages(wa_message_id) WHERE wa_message_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS wa_campaigns (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name                VARCHAR(120)  NOT NULL,
      template_id         INT           REFERENCES wa_templates(id) ON DELETE SET NULL,
      template_name       VARCHAR(512)  NOT NULL DEFAULT '',
      variables           JSONB         NOT NULL DEFAULT '[]',
      audience            JSONB         NOT NULL DEFAULT '{}',
      status              VARCHAR(10)   NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Scheduled','Sending','Sent','Cancelled','Failed')),
      scheduled_at        TIMESTAMPTZ,
      total               INT           NOT NULL DEFAULT 0,
      sent                INT           NOT NULL DEFAULT 0,
      delivered           INT           NOT NULL DEFAULT 0,
      read                INT           NOT NULL DEFAULT 0,
      failed              INT           NOT NULL DEFAULT 0,
      created_by          VARCHAR(120)  NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      finished_at         TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS wa_campaign_recipients (
      id                  BIGSERIAL PRIMARY KEY,
      campaign_id         INT           NOT NULL REFERENCES wa_campaigns(id) ON DELETE CASCADE,
      wa_id               VARCHAR(20)   NOT NULL,
      name                VARCHAR(160)  NOT NULL DEFAULT '',
      vars                JSONB         NOT NULL DEFAULT '[]',
      message_id          BIGINT,
      status              VARCHAR(10)   NOT NULL DEFAULT 'pending',
      error               TEXT          NOT NULL DEFAULT '',
      UNIQUE (campaign_id, wa_id)
    );

    CREATE TABLE IF NOT EXISTS wa_doc_state (
      tenant_id           INT           NOT NULL,
      doc_type            VARCHAR(16)   NOT NULL,
      doc_id              INT           NOT NULL,
      status              VARCHAR(20)   NOT NULL,
      reminders           INT           NOT NULL DEFAULT 0,
      last_reminder_at    TIMESTAMPTZ,
      PRIMARY KEY (tenant_id, doc_type, doc_id)
    );

    ALTER TABLE ai_bot_settings DROP COLUMN IF EXISTS whatsapp_on, DROP COLUMN IF EXISTS whatsapp;
  `)

  const { rows: [db] } = await client.query('SELECT current_database() AS name')
  if (db.name === MASTER_DB_NAME) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS wa_webhook_keys (
        token       VARCHAR(48)  PRIMARY KEY,
        tenant_id   INT          NOT NULL UNIQUE,
        created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      );
      DELETE FROM ai_public_keys WHERE kind = 'whatsapp';
    `)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(`DROP TABLE IF EXISTS wa_doc_state, wa_campaign_recipients, wa_campaigns, wa_messages, wa_contacts, wa_templates, wa_settings`)
  await client.query(`ALTER TABLE ai_bot_settings ADD COLUMN IF NOT EXISTS whatsapp_on BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS whatsapp TEXT NOT NULL DEFAULT ''`)
  await client.query('DROP TABLE IF EXISTS wa_webhook_keys')
}
