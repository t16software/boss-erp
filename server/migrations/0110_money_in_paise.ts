/**
 * Migration 0110 — Money in paise (2 decimals) everywhere:
 *   - document lines (the JSON `items` of sales, purchase and other documents): unit price, amount, discount,
 *     GST and total rounded to 2 decimals — e.g. a quotation line total 14398.6432 → 14398.64
 *   - manufacturing costs: work_orders.unit_cost and work_order_materials.unit_cost were kept to 4 decimals;
 *     now 2 like every other amount (values rounded)
 * Quantities, weights and rates in % are left as they are. Rows already in paise are not touched.
 */
import type pg from 'pg'

const KEYS = ['unitPrice', 'unit_price', 'amount', 'discountAmount', 'discount_amount', 'taxAmount', 'tax_amount', 'total', 'price', 'rate', 'unitCost', 'unit_cost']

export async function up(client: pg.PoolClient) {
  // Every table with a JSON list of lines called `items`
  const { rows: tables } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'items' AND data_type = 'jsonb'`)
  for (const { table_name: t } of tables) {
    await client.query(`
      UPDATE ${t} SET items = (
        SELECT COALESCE(jsonb_agg(
          CASE WHEN jsonb_typeof(item) = 'object' THEN (
            SELECT jsonb_object_agg(k, CASE WHEN k = ANY($1::text[]) AND jsonb_typeof(v) = 'number'
                                            THEN to_jsonb(ROUND((v #>> '{}')::numeric, 2)) ELSE v END)
              FROM jsonb_each(item) AS e(k, v))
          ELSE item END ORDER BY ord), '[]'::jsonb)
        FROM jsonb_array_elements(items) WITH ORDINALITY AS a(item, ord))
      WHERE jsonb_typeof(items) = 'array' AND items::text ~ '"(${KEYS.join('|')})": ?-?[0-9]+\\.[0-9]{3,}'`, [KEYS])
  }
  // Manufacturing costs in paise
  for (const t of ['work_orders', 'work_order_materials']) {
    const { rows } = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'unit_cost'`, [t])
    if (rows.length) await client.query(`ALTER TABLE ${t} ALTER COLUMN unit_cost TYPE NUMERIC(18,2) USING ROUND(unit_cost, 2)`)
  }
}

export async function down(client: pg.PoolClient) {
  // Rounded values can't be restored; the cost columns go back to 4 decimals
  for (const t of ['work_orders', 'work_order_materials']) {
    const { rows } = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'unit_cost'`, [t])
    if (rows.length) await client.query(`ALTER TABLE ${t} ALTER COLUMN unit_cost TYPE NUMERIC(18,4)`)
  }
}
