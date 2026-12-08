/**
 * Migration 0039 — Add localization settings columns to system_config
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE system_config
      ADD COLUMN IF NOT EXISTS locale_language         VARCHAR(20)  NOT NULL DEFAULT 'en-IN',
      ADD COLUMN IF NOT EXISTS locale_date_format      VARCHAR(20)  NOT NULL DEFAULT 'DD/MM/YYYY',
      ADD COLUMN IF NOT EXISTS locale_time_format      VARCHAR(20)  NOT NULL DEFAULT '12h (AM/PM)',
      ADD COLUMN IF NOT EXISTS locale_number_format    VARCHAR(40)  NOT NULL DEFAULT '1,00,000.00 (Indian)',
      ADD COLUMN IF NOT EXISTS locale_currency_pos     VARCHAR(30)  NOT NULL DEFAULT 'Before amount (₹100)',
      ADD COLUMN IF NOT EXISTS locale_week_start       VARCHAR(10)  NOT NULL DEFAULT 'Monday',
      ADD COLUMN IF NOT EXISTS locale_show_ampm        BOOLEAN      NOT NULL DEFAULT TRUE
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE system_config
      DROP COLUMN IF EXISTS locale_language,
      DROP COLUMN IF EXISTS locale_date_format,
      DROP COLUMN IF EXISTS locale_time_format,
      DROP COLUMN IF EXISTS locale_number_format,
      DROP COLUMN IF EXISTS locale_currency_pos,
      DROP COLUMN IF EXISTS locale_week_start,
      DROP COLUMN IF EXISTS locale_show_ampm
  `)
}
