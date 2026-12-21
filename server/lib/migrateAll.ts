/**
 * Apply every pending migration — master DB first, then every organisation DB (created if missing). Used by the
 * migrate.ts command and by the API server as it starts (index.ts), so new code never meets a database that is behind.
 * One organisation's failure doesn't stop the others; the failures are reported together at the end.
 */
import { masterPool, tenantDbName, MASTER_DB_NAME } from '../db.js'
import { migrateUp } from './migrations.js'
import { ensureTenantDatabase, listTenantIds } from './tenant-db.js'

export async function migrateAll(log: (msg: string) => void = console.log): Promise<{ applied: number }> {
  let applied = 0
  log(`\n[master] ${MASTER_DB_NAME}`)
  const client = await masterPool.connect()
  try {
    const done = await migrateUp(client, log)
    applied += done.length
    if (done.length === 0) log('  ✓ up to date')
  } finally {
    client.release()
  }

  const failed: { id: number; error: string }[] = []
  const ids = await listTenantIds()
  for (const id of ids) {
    try {
      // Creates the DB if missing, migrates it and syncs the tenant row
      const lines: string[] = []
      await ensureTenantDatabase(id, msg => { lines.push(msg) })
      if (lines.length) { log(`\n[tenant ${id}] ${tenantDbName(id)}`); lines.forEach(l => log(l)); applied += lines.length }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      log(`\n[tenant ${id}] ${tenantDbName(id)}\n  ✗ ${error}`)
      failed.push({ id, error })
    }
  }
  if (failed.length) {
    throw new Error(`${failed.length} of ${ids.length} organisation database(s) failed: ` +
      failed.map(f => `tenant ${f.id} (${f.error})`).join('; '))
  }
  log(`\nDatabases up to date — master + ${ids.length} organisation database(s).\n`)
  return { applied }
}
