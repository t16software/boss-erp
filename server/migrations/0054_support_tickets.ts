/**
 * Migration 0054 — Support Portal tickets (organisation ↔ BOSS Cloud support).
 * Used from the master DB only (routes/support.ts reads and writes via masterPool),
 * so the platform team sees every organisation's tickets in one place.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS support_tickets (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL,
      tenant_name VARCHAR(160) NOT NULL DEFAULT '',
      ticket_no   VARCHAR(30)  NOT NULL UNIQUE,
      subject     VARCHAR(200) NOT NULL,
      description TEXT         NOT NULL,
      category    VARCHAR(40)  NOT NULL DEFAULT 'Other',
      priority    VARCHAR(20)  NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low','Medium','High','Critical')),
      status      VARCHAR(20)  NOT NULL DEFAULT 'Open'   CHECK (status IN ('Open','In Progress','Resolved','Closed')),
      created_by  VARCHAR(160) NOT NULL,
      created_by_email VARCHAR(200) NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    )
  `)
  await client.query('CREATE INDEX IF NOT EXISTS support_tickets_tenant_idx ON support_tickets (tenant_id, updated_at DESC)')
  await client.query(`
    CREATE TABLE IF NOT EXISTS support_replies (
      id         SERIAL PRIMARY KEY,
      ticket_id  INT          NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      from_side  VARCHAR(10)  NOT NULL CHECK (from_side IN ('tenant','support')),
      author     VARCHAR(160) NOT NULL,
      message    TEXT         NOT NULL,
      created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `)
  await client.query('CREATE INDEX IF NOT EXISTS support_replies_ticket_idx ON support_replies (ticket_id, id)')
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS support_replies')
  await client.query('DROP TABLE IF EXISTS support_tickets')
}
