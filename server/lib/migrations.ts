/**
 * Shared migration runner — used for the master DB and for every tenant DB.
 *
 * Each migration file in server/migrations/ must export:
 *   export const up   = async (client: PoolClient) => { ... }
 *   export const down = async (client: PoolClient) => { ... }
 */
import path from 'path'
import fs from 'fs'
import { fileURLToPath, pathToFileURL } from 'url'
import type { PoolClient } from 'pg'

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

/** "0001_core.ts" and "0001_core.js" are the same migration (tsx vs compiled build) */
const baseName = (f: string) => f.replace(/\.(ts|js)$/, '')

async function ensureMigrationsTable(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id          SERIAL PRIMARY KEY,
      filename    TEXT NOT NULL UNIQUE,
      batch       INT  NOT NULL,
      ran_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
}

function getMigrationFiles(): string[] {
  if (!fs.existsSync(MIGRATIONS_DIR)) return []
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter(f => (f.endsWith('.ts') && !f.endsWith('.d.ts')) || f.endsWith('.js'))
    .sort()
}

async function loadMigration(file: string) {
  return import(pathToFileURL(path.join(MIGRATIONS_DIR, file)).href)
}

/**
 * One runner per database at a time: two servers starting together (rolling deploy, replicas)
 * would otherwise both apply the same migration. Advisory locks are per database.
 */
const LOCK_SQL   = `SELECT pg_advisory_lock(hashtext('boss:migrations'))`
const UNLOCK_SQL = `SELECT pg_advisory_unlock(hashtext('boss:migrations'))`

/**
 * How long a migration may wait for a table lock. While the app is serving traffic, an ALTER
 * waiting behind a long query would make every new query on that table queue behind it —
 * better to fail fast (the deploy retries) than to stall the live site.
 */
const LOCK_TIMEOUT = /^\d+(ms|s|min)?$/.test(process.env.MIGRATION_LOCK_TIMEOUT ?? '') ? process.env.MIGRATION_LOCK_TIMEOUT! : '30s'

async function withMigrationLock<T>(client: PoolClient, fn: () => Promise<T>): Promise<T> {
  await client.query(LOCK_SQL)
  try { return await fn() } finally { await client.query(UNLOCK_SQL).catch(() => {}) }
}

/** Apply all pending migrations. Returns the filenames applied. */
export async function migrateUp(client: PoolClient, log: (msg: string) => void = () => {}): Promise<string[]> {
  return withMigrationLock(client, async () => {
    await ensureMigrationsTable(client)
    // Read what is applied only after taking the lock — another runner may have just finished
    const { rows } = await client.query<{ filename: string }>('SELECT filename FROM _migrations ORDER BY id')
    const applied = new Set(rows.map(r => baseName(r.filename)))
    const pending = getMigrationFiles().filter(f => !applied.has(baseName(f)))
    if (pending.length === 0) return []

    const { rows: b } = await client.query<{ max: number | null }>('SELECT MAX(batch) AS max FROM _migrations')
    const batch = (b[0].max ?? 0) + 1
    log(`Running batch ${batch} — ${pending.length} migration(s):`)

    for (const file of pending) {
      const mod = await loadMigration(file)
      if (typeof mod.up !== 'function') {
        throw new Error(`Migration ${file} must export an "up" function`)
      }
      const started = Date.now()
      await client.query('BEGIN')
      try {
        await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`)
        await mod.up(client)
        await client.query('INSERT INTO _migrations (filename, batch) VALUES ($1, $2)', [file, batch])
        await client.query('COMMIT')
        log(`  ✓ ${file} (${Date.now() - started} ms)`)
      } catch (err) {
        await client.query('ROLLBACK')
        log(`  ✗ ${file} — rolled back, nothing from this migration was applied`)
        throw err
      }
    }
    return pending
  })
}

/** Roll back the most recent batch. Returns the filenames rolled back. */
export async function migrateDown(client: PoolClient, log: (msg: string) => void = () => {}): Promise<string[]> {
  return withMigrationLock(client, () => rollbackLastBatch(client, log))
}

async function rollbackLastBatch(client: PoolClient, log: (msg: string) => void): Promise<string[]> {
  await ensureMigrationsTable(client)
  const { rows: b } = await client.query<{ max: number | null }>('SELECT MAX(batch) AS max FROM _migrations')
  const lastBatch = b[0].max ?? 0
  if (lastBatch === 0) return []

  const { rows } = await client.query<{ filename: string }>(
    'SELECT filename FROM _migrations WHERE batch = $1 ORDER BY id DESC',
    [lastBatch]
  )
  const files = getMigrationFiles()
  log(`Rolling back batch ${lastBatch} — ${rows.length} migration(s):`)

  for (const { filename } of rows) {
    const file = files.find(f => baseName(f) === baseName(filename)) ?? filename
    const mod = await loadMigration(file)
    if (typeof mod.down !== 'function') {
      throw new Error(`Migration ${filename} must export a "down" function`)
    }
    await client.query('BEGIN')
    try {
      await mod.down(client)
      await client.query('DELETE FROM _migrations WHERE filename = $1', [filename])
      await client.query('COMMIT')
      log(`  ✓ rolled back ${filename}`)
    } catch (err) {
      await client.query('ROLLBACK')
      log(`  ✗ ${filename}`)
      throw err
    }
  }
  return rows.map(r => r.filename)
}
