/**
 * Migration 0108 — Emails go out as "BOSS Cloud", not "BOSS ERP": an organisation's email sender name
 * (Business Control → Email → From name, system_config.email_settings.fromName) saved as exactly "BOSS ERP"
 * is renamed. Any other name an organisation chose is left alone. (0101 renamed the platform organisation.)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    UPDATE system_config
       SET email_settings = jsonb_set(email_settings, '{fromName}', '"BOSS Cloud"')
     WHERE email_settings IS NOT NULL
       AND LOWER(TRIM(email_settings->>'fromName')) = 'boss erp'`)
}

export async function down(_client: pg.PoolClient) {
  // Not reversed: which organisations had "BOSS ERP" is not kept
}
