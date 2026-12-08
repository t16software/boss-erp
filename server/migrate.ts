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

  for (const id of await listTenantIds()) {
    console.log(`\n[tenant ${id}] ${tenantDbName(id)}`)
    // Creates the DB if missing, migrates it and syncs the tenant row
    await ensureTenantDatabase(id, log)
  }
  console.log('\nMigration complete.\n')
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

;(isRollback ? runDown() : runUp())
  .then(() => process.exit(0))
  .catch(err => {
    console.error('\n[MIGRATION ERROR]', err.message)
    process.exit(1)
  })
