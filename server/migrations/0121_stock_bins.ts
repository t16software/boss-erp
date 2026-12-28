/**
 * Migration 0121 — every stock is in a bin (Warehouse: location → zone → aisle → rack → bin).
 *
 *   Every organisation has a main store: "Main Store" → Main Zone → Main Aisle → Main Rack → Main Bin (unlimited),
 *   made with the organisation (lib/tenant-db.ts) or here for those that exist. Another location that holds stock
 *   gets its own default bin the same way.
 *
 *   warehouse_bins.is_default   the location's default bin: where its stock is kept unless a bin is chosen
 *   products.bin_id             the product's home bin — where its stock goes in (the main bin unless chosen)
 *   stock_movements.bin_id      the bin the goods went into or came out of — never empty: a movement saved
 *                               without one is placed by trigger. Goods going in: the product's home bin (when it
 *                               is in that location), else the location's default bin. Goods going out: from where
 *                               they are — the home bin while it holds some, else the bin holding the most.
 *
 * Existing products go to the main bin; existing movements to the default bin of their location (the main one when
 * they name none) — so each product's stock is in at least one bin, and the bins add up to its stock.
 */
import type pg from 'pg'

const OUT = `('Sales Delivery','Adjustment Out','Transfer Out','Purchase Return','Production Out')`
/** The location a movement is in: where the goods left from, or went to */
const MOVEMENT_LOCATION = `CASE WHEN type IN ${OUT} THEN COALESCE(from_location_id, to_location_id) ELSE COALESCE(to_location_id, from_location_id) END`

export async function up(client: pg.PoolClient) {
  const has = async (t: string) => !!(await client.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t
  if (!(await has('warehouse_bins')) || !(await has('stock_movements')) || !(await has('products'))) return
  await client.query(`
    ALTER TABLE warehouse_bins  ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE products        ADD COLUMN IF NOT EXISTS bin_id INT REFERENCES warehouse_bins(id) ON DELETE SET NULL;
    ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS bin_id INT REFERENCES warehouse_bins(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_stock_mov_product_bin ON stock_movements (tenant_id, product_id, bin_id);

    -- The location a bin is in
    CREATE OR REPLACE FUNCTION boss_bin_location(p_bin INT) RETURNS INT LANGUAGE sql STABLE AS $fn$
      SELECT z.location_id FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id
        JOIN warehouse_aisles a ON a.id = r.aisle_id JOIN warehouse_zones z ON z.id = a.zone_id WHERE b.id = p_bin
    $fn$;

    -- The default bin of a location (the organisation's main store when none is named) — made when it has none
    CREATE OR REPLACE FUNCTION boss_default_bin(p_tenant INT, p_location INT) RETURNS INT LANGUAGE plpgsql AS $fn$
    DECLARE v_loc INT; v_zone INT; v_aisle INT; v_rack INT; v_bin INT;
    BEGIN
      PERFORM pg_advisory_xact_lock(73019, p_tenant);
      v_loc := p_location;
      IF v_loc IS NULL THEN
        SELECT id INTO v_loc FROM stock_locations WHERE tenant_id = p_tenant AND code = 'MAIN' ORDER BY id LIMIT 1;
        IF v_loc IS NULL THEN
          SELECT id INTO v_loc FROM stock_locations WHERE tenant_id = p_tenant AND status = 'Active' ORDER BY id LIMIT 1;
        END IF;
        IF v_loc IS NULL THEN
          INSERT INTO stock_locations (tenant_id, code, name, type, address, status)
            VALUES (p_tenant, 'MAIN', 'Main Store', 'Store', '', 'Active') RETURNING id INTO v_loc;
        END IF;
      END IF;
      SELECT b.id INTO v_bin FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id
        JOIN warehouse_aisles a ON a.id = r.aisle_id JOIN warehouse_zones z ON z.id = a.zone_id
       WHERE b.tenant_id = p_tenant AND z.location_id = v_loc AND b.is_default ORDER BY b.id LIMIT 1;
      IF v_bin IS NOT NULL THEN RETURN v_bin; END IF;
      INSERT INTO warehouse_zones (tenant_id, location_id, code, name, zone_type, description, status)
        VALUES (p_tenant, v_loc, 'MAIN', 'Main Zone', 'Standard', 'Stock is kept here unless a bin is chosen', 'Active') RETURNING id INTO v_zone;
      INSERT INTO warehouse_aisles (tenant_id, zone_id, code, name, aisle_type, status)
        VALUES (p_tenant, v_zone, 'MAIN', 'Main Aisle', 'Walking', 'Active') RETURNING id INTO v_aisle;
      INSERT INTO warehouse_racks (tenant_id, aisle_id, code, name, levels, status)
        VALUES (p_tenant, v_aisle, 'MAIN', 'Main Rack', 1, 'Active') RETURNING id INTO v_rack;
      INSERT INTO warehouse_bins (tenant_id, rack_id, code, name, capacity, status, is_default)
        VALUES (p_tenant, v_rack, 'MAIN', 'Main Bin', 0, 'Active', TRUE) RETURNING id INTO v_bin;
      RETURN v_bin;
    END $fn$;

    -- A movement saved without a bin is placed: going in → the home bin, going out → from where the goods are
    CREATE OR REPLACE FUNCTION boss_stock_movement_bin() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE v_out BOOLEAN; v_loc INT; v_home INT; v_bin INT;
    BEGIN
      IF NEW.bin_id IS NOT NULL OR NEW.product_id IS NULL THEN RETURN NEW; END IF;
      v_out := NEW.type IN ${OUT};
      v_loc := CASE WHEN v_out THEN COALESCE(NEW.from_location_id, NEW.to_location_id) ELSE COALESCE(NEW.to_location_id, NEW.from_location_id) END;
      SELECT bin_id INTO v_home FROM products WHERE id = NEW.product_id;
      IF v_home IS NOT NULL AND v_loc IS NOT NULL AND boss_bin_location(v_home) IS DISTINCT FROM v_loc THEN v_home := NULL; END IF;
      IF v_out THEN
        SELECT m.bin_id INTO v_bin FROM stock_movements m
         WHERE m.tenant_id = NEW.tenant_id AND m.product_id = NEW.product_id AND m.bin_id IS NOT NULL
           AND (v_loc IS NULL OR m.bin_id IN (
                 SELECT b.id FROM warehouse_bins b JOIN warehouse_racks r ON r.id = b.rack_id
                   JOIN warehouse_aisles a ON a.id = r.aisle_id JOIN warehouse_zones z ON z.id = a.zone_id
                  WHERE z.location_id = v_loc))
         GROUP BY m.bin_id
        HAVING SUM(CASE WHEN m.type IN ${OUT} THEN -m.qty ELSE m.qty END) > 0
         ORDER BY (m.bin_id = v_home) DESC, SUM(CASE WHEN m.type IN ${OUT} THEN -m.qty ELSE m.qty END) DESC, m.bin_id
         LIMIT 1;
      END IF;
      NEW.bin_id := COALESCE(v_bin, v_home, boss_default_bin(NEW.tenant_id, v_loc));
      RETURN NEW;
    END $fn$;
    DROP TRIGGER IF EXISTS trg_stock_movements_bin ON stock_movements;
    CREATE TRIGGER trg_stock_movements_bin BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION boss_stock_movement_bin();

    -- Every product (goods) has a home bin: the main bin unless one is chosen
    CREATE OR REPLACE FUNCTION boss_product_bin() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.bin_id IS NULL AND COALESCE(NEW.type, '') <> 'Service' THEN NEW.bin_id := boss_default_bin(NEW.tenant_id, NULL); END IF;
      RETURN NEW;
    END $fn$;
    DROP TRIGGER IF EXISTS trg_products_bin ON products;
    CREATE TRIGGER trg_products_bin BEFORE INSERT OR UPDATE OF bin_id, type ON products FOR EACH ROW EXECUTE FUNCTION boss_product_bin();
  `)

  // Existing organisations: their main store, products in its bin, movements in the bin of their location
  const { rows: tenants } = await client.query(
    `SELECT tenant_id FROM products UNION SELECT tenant_id FROM stock_movements UNION SELECT tenant_id FROM stock_locations`)
  for (const { tenant_id: t } of tenants) {
    const { rows: [m] } = await client.query('SELECT boss_default_bin($1, NULL) AS bin', [t])
    await client.query(`UPDATE products SET bin_id = $2 WHERE tenant_id = $1 AND bin_id IS NULL AND COALESCE(type, '') <> 'Service'`, [t, m.bin])
    const { rows: locs } = await client.query(
      `SELECT DISTINCT ${MOVEMENT_LOCATION} AS loc FROM stock_movements WHERE tenant_id = $1 AND bin_id IS NULL AND product_id IS NOT NULL`, [t])
    for (const { loc } of locs) {
      const { rows: [b] } = loc ? await client.query('SELECT boss_default_bin($1, $2) AS bin', [t, loc]) : { rows: [{ bin: m.bin }] }
      await client.query(
        `UPDATE stock_movements SET bin_id = $2 WHERE tenant_id = $1 AND bin_id IS NULL AND product_id IS NOT NULL AND ${MOVEMENT_LOCATION} IS NOT DISTINCT FROM $3::int`,
        [t, b.bin, loc ?? null])
    }
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TRIGGER IF EXISTS trg_stock_movements_bin ON stock_movements;
    DROP TRIGGER IF EXISTS trg_products_bin ON products;
    DROP FUNCTION IF EXISTS boss_stock_movement_bin();
    DROP FUNCTION IF EXISTS boss_product_bin();
    DROP FUNCTION IF EXISTS boss_default_bin(INT, INT);
    DROP FUNCTION IF EXISTS boss_bin_location(INT);
    ALTER TABLE stock_movements DROP COLUMN IF EXISTS bin_id;
    ALTER TABLE products DROP COLUMN IF EXISTS bin_id;
    ALTER TABLE warehouse_bins DROP COLUMN IF EXISTS is_default;
  `)
}
