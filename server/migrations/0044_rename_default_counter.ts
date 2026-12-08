import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  // Rename any existing "Counter 1" default counter to "Main Counter" in all tenants
  await client.query(`
    UPDATE pos_config
    SET counters = (
      SELECT jsonb_agg(
        CASE
          WHEN elem->>'name' = 'Counter 1' THEN elem || '{"name":"Main Counter"}'::jsonb
          ELSE elem
        END
      )
      FROM jsonb_array_elements(counters) AS elem
    )
    WHERE counters IS NOT NULL
      AND counters @> '[{"name":"Counter 1"}]'
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    UPDATE pos_config
    SET counters = (
      SELECT jsonb_agg(
        CASE
          WHEN elem->>'name' = 'Main Counter' THEN elem || '{"name":"Counter 1"}'::jsonb
          ELSE elem
        END
      )
      FROM jsonb_array_elements(counters) AS elem
    )
    WHERE counters IS NOT NULL
      AND counters @> '[{"name":"Main Counter"}]'
  `)
}
