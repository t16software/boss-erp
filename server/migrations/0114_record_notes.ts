/**
 * Migration 0114 — internal notes on any record (customers, vendors, products, vouchers, letters, CRM,
 * employees, assets …), the same team-only note invoices have (migration 0100). One table for all of
 * them, keyed by the record's kind and id; never printed, emailed or sent (routes/recordNotes.ts).
 * Sales and purchase documents keep their own internal_notes column.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS record_notes (
      id             SERIAL PRIMARY KEY,
      tenant_id      INT          NOT NULL,
      entity         VARCHAR(40)  NOT NULL,
      entity_id      INT          NOT NULL,
      body           TEXT         NOT NULL DEFAULT '',
      updated_by_id  INT,
      updated_by     VARCHAR(120) NOT NULL DEFAULT '',
      updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, entity, entity_id)
    );
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS record_notes')
}
