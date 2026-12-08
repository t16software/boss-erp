/**
 * Migration 0012 — Warehouse hierarchy: zones, aisles, racks, bins
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS warehouse_zones (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      location_id  INT NOT NULL REFERENCES stock_locations(id) ON DELETE CASCADE,
      code         TEXT NOT NULL,
      name         TEXT NOT NULL,
      zone_type    TEXT NOT NULL DEFAULT 'Standard',
      description  TEXT NOT NULL DEFAULT '',
      status       TEXT NOT NULL DEFAULT 'Active',
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_wh_zones_tenant   ON warehouse_zones(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_wh_zones_location ON warehouse_zones(location_id);

    CREATE TABLE IF NOT EXISTS warehouse_aisles (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      zone_id     INT NOT NULL REFERENCES warehouse_zones(id) ON DELETE CASCADE,
      code        TEXT NOT NULL,
      name        TEXT NOT NULL,
      aisle_type  TEXT NOT NULL DEFAULT 'Walking',
      status      TEXT NOT NULL DEFAULT 'Active',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_wh_aisles_tenant ON warehouse_aisles(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_wh_aisles_zone   ON warehouse_aisles(zone_id);

    CREATE TABLE IF NOT EXISTS warehouse_racks (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      aisle_id    INT NOT NULL REFERENCES warehouse_aisles(id) ON DELETE CASCADE,
      code        TEXT NOT NULL,
      name        TEXT NOT NULL,
      levels      INT NOT NULL DEFAULT 1,
      status      TEXT NOT NULL DEFAULT 'Active',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_wh_racks_tenant ON warehouse_racks(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_wh_racks_aisle  ON warehouse_racks(aisle_id);

    CREATE TABLE IF NOT EXISTS warehouse_bins (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      rack_id     INT NOT NULL REFERENCES warehouse_racks(id) ON DELETE CASCADE,
      code        TEXT NOT NULL,
      name        TEXT NOT NULL,
      capacity    INT NOT NULL DEFAULT 0,
      status      TEXT NOT NULL DEFAULT 'Active',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_wh_bins_tenant ON warehouse_bins(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_wh_bins_rack   ON warehouse_bins(rack_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS warehouse_bins;
    DROP TABLE IF EXISTS warehouse_racks;
    DROP TABLE IF EXISTS warehouse_aisles;
    DROP TABLE IF EXISTS warehouse_zones;
  `)
}
