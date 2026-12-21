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
import { migrateDown } from './lib/migrations.js'
import { migrateAll } from './lib/migrateAll.js'
import { listTenantIds, tenantDatabaseExists } from './lib/tenant-db.js'

const log = (msg: string) => console.log(msg)

async function runUp() {
  await migrateAll(log)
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
