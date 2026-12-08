/**
 * Migration 0047 — Customers: multiple contact persons + auto_group column
 *
 * - contacts:   JSONB array of { name, designation, phone, email, isPrimary }.
 *               The legacy `contact` column is kept and mirrors the primary
 *               contact's name so existing screens/templates keep working.
 * - auto_group: the frontend has always sent `autoGroup` (assigned from purchase
 *               thresholds) but the column never existed, so those updates failed.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE customers
      ADD COLUMN IF NOT EXISTS contacts   JSONB       NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS auto_group VARCHAR(80) NOT NULL DEFAULT '';

    -- Seed the contacts list from the single legacy contact name
    UPDATE customers
       SET contacts = jsonb_build_array(jsonb_build_object(
             'name', contact, 'designation', '', 'phone', '', 'email', '', 'isPrimary', true))
     WHERE contact <> '' AND contacts = '[]'::jsonb;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE customers
      DROP COLUMN IF EXISTS contacts,
      DROP COLUMN IF EXISTS auto_group;
  `)
}
