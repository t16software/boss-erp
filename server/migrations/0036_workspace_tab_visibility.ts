import type { PoolClient } from 'pg'

export const up = async (client: PoolClient) => {
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS workspace_hide_tabs BOOLEAN NOT NULL DEFAULT FALSE
  `)
}

export const down = async (client: PoolClient) => {
  await client.query(`
    ALTER TABLE system_config
      DROP COLUMN IF EXISTS workspace_hide_tabs
  `)
}
