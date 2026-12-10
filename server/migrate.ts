/**
 * Migration runner — master DB first, then every tenant DB.
 * Usage:
 *   npx tsx server/migrate.ts            ← run all pending migrations
 *   npx tsx server/migrate.ts --rollback  ← rollback last batch
 *
 * Each migration file in server/migrations/ must export:
 *   export const up   = async (client: PoolClient) => { ... }
 *   export const down = async (client: PoolClient) => { ... }
 */

import 'dotenv/config'
import { masterPool, poolForTenant, tenantDbName, MASTER_DB_NAME } from './db.js'
import { migrateUp, migrateDown } from './lib/migrations.js'
import { ensureTenantDatabase, listTenantIds, tenantDatabaseExists } from './lib/tenant-db.js'

const log = (msg: string) => console.log(msg)

async function runUp() {
  console.log(`\n[master] ${MASTER_DB_NAME}`)
  const client = await masterPool.connect()
  try {
    const applied = await migrateUp(client, log)
    if (applied.length === 0) console.log('  ✓ up to date')
  } finally {
    client.release()
  }

  // One organisation's failure must not leave the others un-migrated: carry on, then report and
  // exit non-zero so the deploy stops (the failed migration was rolled back — that DB is unchanged)
  const failed: { id: number; error: string }[] = []
  const ids = await listTenantIds()
  for (const id of ids) {
    console.log(`\n[tenant ${id}] ${tenantDbName(id)}`)
    try {
      // Creates the DB if missing, migrates it and syncs the tenant row
      let any = false
      await ensureTenantDatabase(id, msg => { any = true; log(msg) })
      if (!any) console.log('  ✓ up to date')
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      console.error(`  ✗ ${error}`)
      failed.push({ id, error })
    }
  }
  if (failed.length) {
    throw new Error(`${failed.length} of ${ids.length} organisation database(s) failed: ` +
      failed.map(f => `tenant ${f.id} (${f.error})`).join('; '))
  }
  console.log(`\nMigration complete — master + ${ids.length} organisation database(s).\n`)
}

async function runDown() {
  // Tenants first so master (which holds the tenant registry) is rolled back last
  for (const id of await listTenantIds()) {
    if (!(await tenantDatabaseExists(id))) continue
    console.log(`\n[tenant ${id}] ${tenantDbName(id)}`)
    const client = await poolForTenant(id).connect()
    try {
      if ((await migrateDown(client, log)).length === 0) console.log('  nothing to rollback')
    } finally {
      client.release()
    }
  }

  console.log(`\n[master] ${MASTER_DB_NAME}`)
  const client = await masterPool.connect()
  try {
    if ((await migrateDown(client, log)).length === 0) console.log('  nothing to rollback')
  } finally {
    client.release()
  }
  console.log('\nRollback complete.\n')
}

const isRollback = process.argv.includes('--rollback')

// Rolling back drops tables / columns and the data in them — never by accident in production
if (isRollback && process.env.NODE_ENV === 'production' && process.env.MIGRATE_ROLLBACK_CONFIRM !== 'yes') {
  console.error('\n[MIGRATION] Refusing to roll back in production: it deletes data. Take a backup, then re-run with MIGRATE_ROLLBACK_CONFIRM=yes.\n')
  process.exit(1)
}

;(isRollback ? runDown() : runUp())
  .then(() => process.exit(0))
  .catch(err => {
    console.error('\n[MIGRATION ERROR]', err.message)
    process.exit(1)
  })
