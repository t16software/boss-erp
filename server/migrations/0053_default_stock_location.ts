/**
 * Migration 0053 — every organisation gets a default "Main Store" stock location.
 * Stock adjustments require a location; organisations that never set up Warehouse had none.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    INSERT INTO stock_locations (tenant_id, code, name, type)
    SELECT t.id, 'MAIN', 'Main Store', 'Store'
      FROM tenants t
     WHERE NOT EXISTS (SELECT 1 FROM stock_locations l WHERE l.tenant_id = t.id)
    ON CONFLICT DO NOTHING
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DELETE FROM stock_locations l
     WHERE l.code = 'MAIN' AND l.name = 'Main Store'
       AND NOT EXISTS (SELECT 1 FROM stock_adjustments a WHERE a.location_id = l.id)
  `)
}
