/**
 * Migration 0072 — AI Chatbot extension (module key "chatbot"), powered by Claude
 *
 *   ai_bot_settings     one row per organisation: bot name, greeting, instructions, widget look,
 *                       what the bot may use and do, WhatsApp Cloud API details (secrets encrypted)
 *   ai_knowledge        FAQs, notes and web pages / documents the bot answers from
 *   ai_chunks           searchable pieces of the knowledge (Postgres full-text search)
 *   ai_conversations    website, WhatsApp and in-app assistant chats
 *   ai_messages         the messages of a conversation (bot, visitor, staff)
 *   ai_usage            messages and tokens per month (usage cap)
 *   ai_public_keys      (master DB) widget / WhatsApp token → organisation
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ai_bot_settings (
      tenant_id           INT           PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      bot_name            VARCHAR(60)   NOT NULL DEFAULT 'Assistant',
      greeting            VARCHAR(500)  NOT NULL DEFAULT 'Hi! How can I help you today?',
      instructions        TEXT          NOT NULL DEFAULT '',
      colour              VARCHAR(9)    NOT NULL DEFAULT '#2563eb',
      website_on          BOOLEAN       NOT NULL DEFAULT TRUE,
      allowed_domains     TEXT          NOT NULL DEFAULT '',
      use_products        BOOLEAN       NOT NULL DEFAULT TRUE,
      show_stock          BOOLEAN       NOT NULL DEFAULT FALSE,
      use_travel          BOOLEAN       NOT NULL DEFAULT TRUE,
      capture_leads       BOOLEAN       NOT NULL DEFAULT TRUE,
      take_bookings       BOOLEAN       NOT NULL DEFAULT TRUE,
      handoff_email       VARCHAR(160)  NOT NULL DEFAULT '',
      assistant_on        BOOLEAN       NOT NULL DEFAULT TRUE,
      whatsapp_on         BOOLEAN       NOT NULL DEFAULT FALSE,
      whatsapp            TEXT          NOT NULL DEFAULT '',
      updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ai_knowledge (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      kind                VARCHAR(6)    NOT NULL CHECK (kind IN ('faq','note','page','file')),
      title               VARCHAR(300)  NOT NULL DEFAULT '',
      content             TEXT          NOT NULL DEFAULT '',
      url                 VARCHAR(1000) NOT NULL DEFAULT '',
      active              BOOLEAN       NOT NULL DEFAULT TRUE,
      status              VARCHAR(10)   NOT NULL DEFAULT 'Ready' CHECK (status IN ('Ready','Error')),
      error               TEXT          NOT NULL DEFAULT '',
      chars               INT           NOT NULL DEFAULT 0,
      fetched_at          TIMESTAMPTZ,
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_knowledge_tenant ON ai_knowledge(tenant_id, kind);

    CREATE TABLE IF NOT EXISTS ai_chunks (
      id                  BIGSERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL,
      knowledge_id        INT           NOT NULL REFERENCES ai_knowledge(id) ON DELETE CASCADE,
      idx                 INT           NOT NULL DEFAULT 0,
      content             TEXT          NOT NULL,
      tsv                 TSVECTOR      GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
    );
    CREATE INDEX IF NOT EXISTS idx_ai_chunks_tsv ON ai_chunks USING GIN (tsv);
    CREATE INDEX IF NOT EXISTS idx_ai_chunks_k ON ai_chunks(knowledge_id);

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channel             VARCHAR(10)   NOT NULL CHECK (channel IN ('website','whatsapp','assistant')),
      visitor_key         VARCHAR(80)   NOT NULL DEFAULT '',
      user_id             INT,
      name                VARCHAR(120)  NOT NULL DEFAULT '',
      email               VARCHAR(160)  NOT NULL DEFAULT '',
      phone               VARCHAR(40)   NOT NULL DEFAULT '',
      lead_id             INT,
      status              VARCHAR(8)    NOT NULL DEFAULT 'Bot' CHECK (status IN ('Bot','Human','Closed')),
      page                VARCHAR(500)  NOT NULL DEFAULT '',
      summary             VARCHAR(300)  NOT NULL DEFAULT '',
      unread              INT           NOT NULL DEFAULT 0,
      last_message_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_conv_tenant ON ai_conversations(tenant_id, channel, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_visitor ON ai_conversations(tenant_id, visitor_key);

    CREATE TABLE IF NOT EXISTS ai_messages (
      id                  BIGSERIAL PRIMARY KEY,
      conversation_id     INT           NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      role                VARCHAR(9)    NOT NULL CHECK (role IN ('user','assistant','staff','system')),
      content             TEXT          NOT NULL,
      author              VARCHAR(120)  NOT NULL DEFAULT '',
      external_id         VARCHAR(120),
      tokens_in           INT           NOT NULL DEFAULT 0,
      tokens_out          INT           NOT NULL DEFAULT 0,
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages(conversation_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_msg_ext ON ai_messages(external_id) WHERE external_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS ai_usage (
      tenant_id           INT           NOT NULL,
      month               CHAR(7)       NOT NULL,
      messages            INT           NOT NULL DEFAULT 0,
      tokens_in           BIGINT        NOT NULL DEFAULT 0,
      tokens_out          BIGINT        NOT NULL DEFAULT 0,
      PRIMARY KEY (tenant_id, month)
    );
  `)

  const { rows: [db] } = await client.query('SELECT current_database() AS name')
  if (db.name === MASTER_DB_NAME) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ai_public_keys (
        token       VARCHAR(48)  PRIMARY KEY,
        tenant_id   INT          NOT NULL,
        kind        VARCHAR(10)  NOT NULL CHECK (kind IN ('widget','whatsapp')),
        created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, kind)
      );
    `)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS ai_usage, ai_messages, ai_conversations, ai_chunks, ai_knowledge, ai_bot_settings')
  await client.query('DROP TABLE IF EXISTS ai_public_keys')
}
