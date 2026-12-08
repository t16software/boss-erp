import type { PoolClient } from 'pg'

export const up = async (client: PoolClient) => {
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS enable_org_type_selection BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_extensions_menu      BOOLEAN NOT NULL DEFAULT TRUE
  `)
}

export const down = async (client: PoolClient) => {
  await client.query(`
    ALTER TABLE system_config
      DROP COLUMN IF EXISTS enable_org_type_selection,
      DROP COLUMN IF EXISTS show_extensions_menu
  `)
}
