/**
 * Migration 0086 — discount policy (Business Control → Discounts): on/off and maximum % for sales
 * documents and for the POS (lib/discountPolicy.ts). The POS switch so far lived in POS Config
 * (pos_config.allow_cash_discount); its current value becomes the policy's POS on/off.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`ALTER TABLE system_config ADD COLUMN IF NOT EXISTS discount_policy JSONB NOT NULL DEFAULT '{}'::jsonb`)
  await client.query(`
    UPDATE system_config s SET discount_policy = s.discount_policy || jsonb_build_object('posEnabled', p.allow_cash_discount)
      FROM pos_config p
     WHERE p.tenant_id = s.tenant_id AND NOT (s.discount_policy ? 'posEnabled')`)
}

export async function down(client: pg.PoolClient) {
  await client.query('ALTER TABLE system_config DROP COLUMN IF EXISTS discount_policy')
}
