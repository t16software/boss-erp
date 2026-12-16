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
branchScoped(masterPool, PLATFORM_TENANT_ID)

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
    branchScoped(p, id)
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
/**
 * branch         '' = every branch (admins, jobs); a code = only that branch's rows are
 *                visible / writable (row-level security, migration 0079)
 * branchDefault  branch stamped on new records that don't name one
 */
export type BranchScope = { branch: string; branchDefault: string }
const tenantContext = new AsyncLocalStorage<{ tenantId: number } & Partial<BranchScope>>()

/** Run `fn` with all `pool` calls routed to the given tenant's database (and branch scope). */
export function runWithTenant<T>(tenantId: number, fn: () => T, scope?: BranchScope): T {
  return tenantContext.run({ tenantId: safeTenantId(tenantId), ...scope }, fn)
}

/** The branch the current request is restricted to ('' = all branches) */
export function currentBranchScope(): string {
  return tenantContext.getStore()?.branch ?? ''
}

// ── Branch scope on every connection ──────────────────────────────────────────
// Each checked-out connection is primed with the request's branch scope before use.
// Superusers bypass row-level security, so a restricted request on a superuser
// connection switches to the non-superuser role erp_branch_scope.
type ScopedClient = pg.PoolClient & { __erpScope?: string }
let roleMode: Promise<'role' | 'direct'> | null = null

async function restrictedRoleMode(c: pg.PoolClient): Promise<'role' | 'direct'> {
  roleMode ??= c.query<{ su: boolean; has_role: boolean }>(
    `SELECT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS su,
            EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_branch_scope') AS has_role`)
    .then(({ rows: [r] }) => {
      if (!r.su) return 'direct'
      if (r.has_role) return 'role'
      throw new Error('Branch restriction is unavailable: run the database migrations (role erp_branch_scope is missing).')
    })
    .catch(err => { roleMode = null; throw err })
  return roleMode
}

/**
 * app.current_tenant is the pool's own organisation: the older per-tenant row policies (tenant_id =
 * app.current_tenant, on products, customers, ledger_entries, coa_accounts …) apply whenever a
 * branch-restricted request runs as erp_branch_scope — without it those users saw no rows and
 * could not save (e.g. installing the chart of accounts with a branch picked).
 */
async function primeBranchScope(c: ScopedClient, tenantId: number): Promise<void> {
  const ctx = tenantContext.getStore()
  // A request's branch only limits its own organisation's database — not the platform database it
  // reads plans / sign-in directory from, nor another organisation's (Super Admin tools)
  const own = ctx?.tenantId === tenantId
  const branch = own ? ctx?.branch ?? '' : ''
  const def = own ? ctx?.branchDefault ?? '' : ''
  const role = branch && await restrictedRoleMode(c) === 'role' ? 'erp_branch_scope' : 'none'
  const key = `${tenantId}|${branch}|${def}|${role}`
  if (c.__erpScope === key) return
  c.__erpScope = undefined   // unknown until the SET succeeds
  await c.query(
    `SELECT set_config('app.current_tenant', $1, false), set_config('app.branch', $2, false), set_config('app.branch_default', $3, false), set_config('role', $4, false)`,
    [String(tenantId), branch, def, role])
  c.__erpScope = key
}

/** Wrap a pool so every query / checkout runs with the current request's branch scope (fails closed). */
function branchScoped(p: pg.Pool, tenantId: number): void {
  const rawConnect = p.connect.bind(p) as () => Promise<pg.PoolClient>
  const connect = async (): Promise<pg.PoolClient> => {
    const c = await rawConnect()
    try { await primeBranchScope(c, tenantId) } catch (err) { c.release(err as Error); throw err }
    return c
  }
  const query = async (...args: unknown[]) => {
    const c = await connect()
    try {
      const res = await (c.query as (...a: unknown[]) => Promise<unknown>)(...args)
      c.release()
      return res
    } catch (err) {
      // SQL errors carry a code; anything else means the connection itself is suspect
      c.release((err as { code?: string }).code ? undefined : err as Error)
      throw err
    }
  }
  Object.assign(p, { connect, query })
}

/**
 * Run `fn` with branch restriction lifted on `client` for the current transaction — for
 * organisation-wide lookups such as the next document number (must be unique across branches).
 */
export async function withAllBranches<T>(client: Pick<pg.PoolClient, 'query'>, fn: () => Promise<T>): Promise<T> {
  const scope = currentBranchScope()
  if (!scope) return fn()
  await client.query(`SELECT set_config('app.branch', '', true)`)
  try { return await fn() } finally { await client.query(`SELECT set_config('app.branch', $1, true)`, [scope]) }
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
