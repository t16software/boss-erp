/**
 * Migration 0074 — record the opening stock of existing products as stock movements.
 *
 * Until now a product created with a starting quantity (Products form, CSV import, demo seeder)
 * set its stock without a movement, so the stock register / valuation didn't add up to the
 * product's stock. For every stocked product whose stock differs from its movements, add the
 * missing difference as one movement dated the day the product was created:
 *   more stock than movements → "Opening Stock"      less → "Adjustment Out" (reconciliation)
 * Stock quantities themselves are not changed. New products get the movement when created.
 */
import type pg from 'pg'

const IN_TYPES = ['Purchase Receipt', 'Adjustment In', 'Opening Stock', 'Transfer In', 'Sales Return', 'Production In']
const OUT_TYPES = ['Sales Delivery', 'Adjustment Out', 'Transfer Out', 'Purchase Return', 'Production Out']

export async function up(client: pg.PoolClient) {
  const { rows: [has] } = await client.query(`SELECT to_regclass('public.stock_movements') AS m, to_regclass('public.products') AS p`)
  if (!has.m || !has.p) return
  await client.query(`
    INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, notes)
    SELECT p.tenant_id, LEFT('OPEN-' || p.code, 40), p.created_at::date,
           CASE WHEN p.stock_qty - COALESCE(m.net, 0) > 0 THEN 'Opening Stock' ELSE 'Adjustment Out' END,
           p.id, p.code, p.name, COALESCE(p.unit, 'Nos'), ABS(p.stock_qty - COALESCE(m.net, 0)), p.purchase_price,
           ROUND(ABS(p.stock_qty - COALESCE(m.net, 0)) * p.purchase_price, 2), 'Opening stock',
           'Recorded by migration 0074 — stock entered on the product before stock movements were kept for it'
      FROM products p
      LEFT JOIN (SELECT product_id, SUM(CASE WHEN type = ANY($1) THEN qty WHEN type = ANY($2) THEN -qty ELSE 0 END) AS net
                   FROM stock_movements GROUP BY product_id) m ON m.product_id = p.id
     WHERE p.type <> 'Service' AND ABS(p.stock_qty - COALESCE(m.net, 0)) > 0.0005
       AND NOT EXISTS (SELECT 1 FROM stock_movements x WHERE x.tenant_id = p.tenant_id AND x.mov_no = LEFT('OPEN-' || p.code, 40))
  `, [IN_TYPES, OUT_TYPES])
}

export async function down(client: pg.PoolClient) {
  await client.query(`DELETE FROM stock_movements WHERE notes LIKE 'Recorded by migration 0074%'`)
}
