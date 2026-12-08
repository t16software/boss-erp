import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS org_types (
      id              SERIAL PRIMARY KEY,
      name            VARCHAR(100) NOT NULL,
      description     TEXT         NOT NULL DEFAULT '',
      icon            VARCHAR(50)  NOT NULL DEFAULT 'Building2',
      default_modules TEXT[]       NOT NULL DEFAULT '{}',
      is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
      sort_order      INTEGER      NOT NULL DEFAULT 0,
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS org_types')
}
