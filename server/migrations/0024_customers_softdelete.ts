import { type PoolClient } from 'pg'

export async function up(client: PoolClient) {
  await client.query(`
    ALTER TABLE customers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;
  `)
}

export async function down(client: PoolClient) {
  await client.query(`
    ALTER TABLE customers DROP COLUMN IF EXISTS deleted_at;
  `)
}
