import 'dotenv/config'
import { AsyncLocalStorage } from 'node:async_hooks'
import pg from 'pg'
import type { QueryResultRow } from 'pg'

const { Pool, types } = pg

// Parse PostgreSQL NUMERIC (OID 1700) as JS floats instead of strings
types.setTypeParser(1700, (val: string) => parseFloat(val))
// Return DATE (OID 1082) as the plain 'YYYY-MM-DD' string. The default parses it to a local-midnight
// Date, which JSON-serialises as the previous day in UTC (e.g. 2026-12-02 → "2026-12-01T18:30:00.000Z"
// in IST) — screens showed dates a day early and re-saving a document shifted its dates back a day.
types.setTypeParser(1082, (val: string) => val)

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is required')
}

/**
 * Database-per-tenant layout
 *
 *   master DB  (DATABASE_URL)          — control plane: tenants, plans, org_types,
 *                                        billing, upgrade logs, user_directory,
 *                                        plus the platform tenant's (id=1) own data
 *   tenant DB  (<master>_t_<tenantId>) — full ERP schema holding only that tenant's data
 *
 * After `authenticate` runs, every `pool.query()` / `pool.connect()` in the request
 * is routed to the caller's tenant DB via AsyncLocalStorage. Code that must read
 * platform tables uses `masterPool` explicitly.
 */
export const PLATFORM_TENANT_ID = 1

const ssl = process.env.DATABASE_SSL === 'true'
  ? { rejectUnauthorized: process.env.DATABASE_SSL_NO_VERIFY !== 'true' }
  : false

const masterUrl = new URL(process.env.DATABASE_URL)
export const MASTER_DB_NAME = decodeURIComponent(masterUrl.pathname.replace(/^\//, ''))
const TENANT_DB_PREFIX = process.env.TENANT_DB_PREFIX ?? `${MASTER_DB_NAME}_t_`

export const masterPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  // DATABASE_SSL=true       → enforce TLS with full cert verification
  // DATABASE_SSL_NO_VERIFY  → TLS on, cert verification off (only for dev/self-signed certs)
  ssl,
})

masterPool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', err)
})

function safeTenantId(tenantId: number): number {
  const id = Math.floor(Number(tenantId))
  if (!Number.isFinite(id) || id <= 0) throw new Error('Invalid tenantId')
  return id
}

export function tenantDbName(tenantId: number): string {
  return `${TENANT_DB_PREFIX}${safeTenantId(tenantId)}`
}

export function tenantDbUrl(tenantId: number): string {
  const url = new URL(process.env.DATABASE_URL!)
  url.pathname = `/${encodeURIComponent(tenantDbName(tenantId))}`
  return url.toString()
}

const tenantPools = new Map<number, pg.Pool>()

/** Pool for a tenant's own database (the platform tenant lives in the master DB). */
export function poolForTenant(tenantId: number): pg.Pool {
  const id = safeTenantId(tenantId)
  if (id === PLATFORM_TENANT_ID) return masterPool
  let p = tenantPools.get(id)
  if (!p) {
    p = new Pool({
      connectionString: tenantDbUrl(id),
      max: Number(process.env.TENANT_POOL_MAX ?? 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl,
    })
    p.on('error', (err) => console.error(`[DB tenant ${id}] Unexpected pool error:`, err))
    tenantPools.set(id, p)
  }
  return p
}

/** Close and forget a tenant pool (before dropping its database). */
export async function closeTenantPool(tenantId: number): Promise<void> {
  const id = safeTenantId(tenantId)
  const p = tenantPools.get(id)
  if (p) {
    tenantPools.delete(id)
    await p.end()
  }
}

// ── Request-scoped tenant context ─────────────────────────────────────────────
const tenantContext = new AsyncLocalStorage<{ tenantId: number }>()

/** Run `fn` with all `pool` calls routed to the given tenant's database. */
export function runWithTenant<T>(tenantId: number, fn: () => T): T {
  return tenantContext.run({ tenantId: safeTenantId(tenantId) }, fn)
}

export function currentTenantId(): number | undefined {
  return tenantContext.getStore()?.tenantId
}

/** Pool for the current request's tenant; master when there is no tenant context. */
export function currentPool(): pg.Pool {
  const id = currentTenantId()
  return id ? poolForTenant(id) : masterPool
}

/**
 * Tenant-aware pool. Behaves like a pg.Pool, but each call resolves to the
 * current tenant's database (see runWithTenant / authenticate middleware).
 */
export const pool = new Proxy(masterPool, {
  get(_target, prop) {
    const target = currentPool()
    const value = Reflect.get(target, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
}) as pg.Pool

/** Run a query with automatic tenant isolation via SET LOCAL */
export async function tenantQuery<T extends QueryResultRow = Record<string, unknown>>(
  tenantId: number,
  sql: string,
  params: unknown[] = []
): Promise<pg.QueryResult<T>> {
  const id = safeTenantId(tenantId)
  const client = await poolForTenant(id).connect()
  try {
    await client.query('BEGIN')
    // Use set_config() with a parameterized call — no string interpolation
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant', String(id)])
    const result = await client.query<T>(sql, params)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export default pool
