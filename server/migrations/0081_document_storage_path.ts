/**
 * Migration 0081 — Document files are kept on disk (server/lib/fileStore.ts), one folder tree
 * per organisation, instead of inside the database. `storage_path` is the file's path
 * relative to STORAGE_DIR; the BYTEA column added in 0080 is dropped (it never held data).
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS storage_path VARCHAR(400) NOT NULL DEFAULT '';
    ALTER TABLE documents DROP COLUMN IF EXISTS content;
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS content BYTEA;
    ALTER TABLE documents DROP COLUMN IF EXISTS storage_path;
  `)
}
