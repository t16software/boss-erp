/**
 * Tenant database provisioning — one PostgreSQL database per tenant.
 * See server/db.ts for the layout.
 */
import { masterPool, poolForTenant, closeTenantPool, tenantDbName, PLATFORM_TENANT_ID } from '../db.js'
import { migrateUp } from './migrations.js'

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`

export async function tenantDatabaseExists(tenantId: number): Promise<boolean> {
  const { rows } = await masterPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [tenantDbName(tenantId)])
  return rows.length > 0
}

/**
 * Copy the tenant's row from master into its own DB so tenant-scoped tables can
 * keep their `tenant_id REFERENCES tenants(id)` foreign keys. Master stays the
 * source of truth; plan_id is cleared because plans live in master.
 */
export async function syncTenantRow(tenantId: number): Promise<void> {
  if (tenantId === PLATFORM_TENANT_ID) return
  const { rows } = await masterPool.query('SELECT * FROM tenants WHERE id = $1', [tenantId])
  if (!rows[0]) throw new Error(`Tenant ${tenantId} not found in master DB`)
  const row = { ...rows[0], plan_id: null }
  const updates = Object.keys(row)
    .filter(k => k !== 'id' && /^[a-z][a-z0-9_]*$/.test(k))
    .map(k => `${k} = EXCLUDED.${k}`)
    .join(', ')
  await poolForTenant(tenantId).query(
    `INSERT INTO tenants SELECT * FROM json_populate_record(NULL::tenants, $1::json)
     ON CONFLICT (id) DO UPDATE SET ${updates}`,
    [JSON.stringify(row)]
  )
}

/**
 * Create the tenant's database if needed, apply all migrations to it and sync
 * its tenant row. Safe to call repeatedly.
 */
export async function ensureTenantDatabase(
  tenantId: number,
  log: (msg: string) => void = () => {}
): Promise<{ created: boolean }> {
  if (tenantId === PLATFORM_TENANT_ID) return { created: false }
  const name = tenantDbName(tenantId)
  let created = false
  if (!(await tenantDatabaseExists(tenantId))) {
    for (let attempt = 1; ; attempt++) {
      try {
        await masterPool.query(`CREATE DATABASE ${quoteIdent(name)}`)
        created = true
        log(`Created database ${name}`)
        break
      } catch (err) {
        const code = (err as { code?: string }).code
        // Created at the same moment by another server / the migrate job — use it
        if (code === '42P04') break
        // Another database is being created from the template right now (two sign-ups at once) — retry
        if (code === '55006' && attempt < 5) { await new Promise(r => setTimeout(r, 400 * attempt)); continue }
        throw err
      }
    }
  }
  const client = await poolForTenant(tenantId).connect()
  try {
    await migrateUp(client, log)
  } finally {
    client.release()
  }
  await syncTenantRow(tenantId)
  // Every organisation has a settings row (Business Control saves update it); all columns have defaults
  await poolForTenant(tenantId).query('INSERT INTO system_config (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [tenantId])
  return { created }
}

/** Permanently drop a tenant's database. Only used to undo a failed signup. */
export async function dropTenantDatabase(tenantId: number): Promise<void> {
  if (tenantId === PLATFORM_TENANT_ID) throw new Error('Refusing to drop the master database')
  await closeTenantPool(tenantId)
  await masterPool.query(`DROP DATABASE IF EXISTS ${quoteIdent(tenantDbName(tenantId))} WITH (FORCE)`)
}

/** All non-platform tenant ids registered in master. */
export async function listTenantIds(): Promise<number[]> {
  const { rows } = await masterPool.query<{ id: number }>(
    'SELECT id FROM tenants WHERE id <> $1 ORDER BY id',
    [PLATFORM_TENANT_ID]
  )
  return rows.map(r => r.id)
}
