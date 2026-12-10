/**
 * Migration 0065 — saved letters (Quick Access → Create Letter)
 *
 * Every letter, memo or certificate written on the letterhead can be saved, listed and
 * reopened later. The listed fields are columns; the full letter is kept in `data`.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS letters (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      ref_no          VARCHAR(60)  NOT NULL,
      format          VARCHAR(20)  NOT NULL DEFAULT 'plain',
      letter_date     DATE,
      to_name         VARCHAR(200) NOT NULL DEFAULT '',
      subject         VARCHAR(300) NOT NULL DEFAULT '',
      template_id     VARCHAR(60)  NOT NULL DEFAULT '',
      data            JSONB        NOT NULL DEFAULT '{}',
      created_by_id   INT,
      created_by      VARCHAR(120) NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, ref_no)
    );
    CREATE INDEX IF NOT EXISTS idx_letters_tenant_date ON letters(tenant_id, letter_date DESC, id DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS letters')
}
