/**
 * One-time move from the shared database to database-per-tenant.
 *
 * Usage:
 *   npx tsx server/split-tenants.ts                 ← copy each tenant's rows into its own DB
 *   npx tsx server/split-tenants.ts --purge-master  ← afterwards: delete the copied tenant rows from master
 *
 * Copying is non-destructive: master is left untouched, and tenants whose DB
 * already holds users are skipped. Row ids are preserved. Platform tables
 * (tenants, plans, org_types, billing, upgrade logs, user_directory) stay in master.
 */
import 'dotenv/config'
import type { PoolClient } from 'pg'
import { masterPool, poolForTenant, tenantDbName, PLATFORM_TENANT_ID } from './db.js'
import { migrateUp } from './lib/migrations.js'
import { ensureTenantDatabase, listTenantIds, tenantDatabaseExists } from './lib/tenant-db.js'

const PLATFORM_TABLES = new Set([
  '_migrations', 'tenants', 'plans', 'org_types',
  'plan_upgrade_logs', 'tenant_billing_invoices', 'user_directory',
])

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`

interface TablePlan {
  table: string
  columns: string[]
  hasIdentityAlways: boolean
  /** WHERE clause selecting one tenant's rows ($1 = tenant id) */
  where: string
  /** true for child tables filtered through their parent (must be purged before parents) */
  viaParent: boolean
}

async function buildPlan(): Promise<TablePlan[]> {
  const { rows: cols } = await masterPool.query<{
    table_name: string; column_name: string; is_generated: string; identity_generation: string | null
  }>(`
    SELECT c.table_name, c.column_name, c.is_generated, c.identity_generation
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.ordinal_position`)

  const tables = new Map<string, { columns: string[]; hasTenant: boolean; identityAlways: boolean }>()
  for (const c of cols) {
    const t = tables.get(c.table_name) ?? { columns: [], hasTenant: false, identityAlways: false }
    if (c.is_generated !== 'ALWAYS') t.columns.push(c.column_name)
    if (c.column_name === 'tenant_id') t.hasTenant = true
    if (c.identity_generation === 'ALWAYS') t.identityAlways = true
    tables.set(c.table_name, t)
  }

  // Single-column foreign keys, used to scope child tables that have no tenant_id
  const { rows: fks } = await masterPool.query<{ child: string; col: string; parent: string; parent_col: string }>(`
    SELECT tc.relname AS child, a.attname AS col, pc.relname AS parent, pa.attname AS parent_col
    FROM pg_constraint c
    JOIN pg_class tc ON tc.oid = c.conrelid
    JOIN pg_class pc ON pc.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = tc.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a  ON a.attrelid  = c.conrelid  AND a.attnum  = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
    ORDER BY tc.relname, c.conname`)

  const plan: TablePlan[] = []
  for (const [table, info] of tables) {
    if (PLATFORM_TABLES.has(table)) continue
    if (info.hasTenant) {
      plan.push({ table, columns: info.columns, hasIdentityAlways: info.identityAlways, where: 'tenant_id = $1', viaParent: false })
      continue
    }
    const fk = fks.find(f => f.child === table && tables.get(f.parent)?.hasTenant && !PLATFORM_TABLES.has(f.parent))
    if (!fk) {
      console.warn(`  ! skipping ${table}: no tenant_id and no parent with tenant_id`)
      continue
    }
    plan.push({
      table, columns: info.columns, hasIdentityAlways: info.identityAlways, viaParent: true,
      where: `${q(fk.col)} IN (SELECT ${q(fk.parent_col)} FROM ${q(fk.parent)} WHERE tenant_id = $1)`,
    })
  }
  return plan
}

async function resetSequences(client: PoolClient) {
  const { rows } = await client.query<{ table_name: string; column_name: string }>(`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND (column_default LIKE 'nextval(%' OR is_identity = 'YES')`)
  for (const { table_name, column_name } of rows) {
    await client.query(
      `SELECT setval(pg_get_serial_sequence($1, $2), GREATEST(COALESCE(MAX(${q(column_name)}), 0), 1), MAX(${q(column_name)}) IS NOT NULL)
       FROM ${q(table_name)}`,
      [q(table_name), column_name]
    )
  }
}

async function copyTenant(tenantId: number, plan: TablePlan[]) {
  const client = await poolForTenant(tenantId).connect()
  try {
    const { rows: existing } = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM app_users')
    if (existing[0].n > 0) {
      console.log(`  already has ${existing[0].n} user(s) — skipping copy`)
      return
    }

    await client.query('BEGIN')
    // Load rows in any order: FK triggers are skipped while copying (requires superuser)
    await client.query('SET LOCAL session_replication_role = replica')
    // ensureTenantDatabase seeds an all-defaults settings row; the copied one replaces it
    await client.query('DELETE FROM system_config WHERE tenant_id = $1', [tenantId])
    let total = 0
    for (const t of plan) {
      const { rows } = await masterPool.query<{ n: number; data: string }>(
        `SELECT COUNT(*)::int AS n, COALESCE(json_agg(x), '[]')::text AS data
         FROM (SELECT * FROM ${q(t.table)} WHERE ${t.where}) x`,
        [tenantId]
      )
      if (rows[0].n === 0) continue
      const colList = t.columns.map(q).join(', ')
      const { rowCount } = await client.query(
        `INSERT INTO ${q(t.table)} (${colList}) ${t.hasIdentityAlways ? 'OVERRIDING SYSTEM VALUE' : ''}
         SELECT ${colList} FROM json_populate_recordset(NULL::${q(t.table)}, $1::json)`,
        [rows[0].data]
      )
      if (rowCount !== rows[0].n) throw new Error(`${t.table}: copied ${rowCount} of ${rows[0].n} rows`)
      console.log(`  ${t.table.padEnd(28)} ${rows[0].n}`)
      total += rows[0].n
    }
    await resetSequences(client)
    await client.query('COMMIT')
    console.log(`  ✓ ${total} rows copied into ${tenantDbName(tenantId)}`)
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** Remove non-platform tenants' rows from master once they live in their own DBs. */
async function purgeMaster(tenantIds: number[], plan: TablePlan[]) {
  // Only purge tenants whose own DB has been verified to contain their users
  const ready: number[] = []
  for (const id of tenantIds) {
    if (!(await tenantDatabaseExists(id))) { console.log(`  tenant ${id}: no DB — not purging`); continue }
    const { rows } = await poolForTenant(id).query<{ n: number }>('SELECT COUNT(*)::int AS n FROM app_users')
    if (rows[0].n === 0) { console.log(`  tenant ${id}: DB has no users — not purging`); continue }
    ready.push(id)
  }
  if (ready.length === 0) return

  const client = await masterPool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL session_replication_role = replica')
    // Children first: their filter reads the parent rows
    const ordered = [...plan.filter(t => t.viaParent), ...plan.filter(t => !t.viaParent)]
    for (const id of ready) {
      if (id === PLATFORM_TENANT_ID) continue
      let total = 0
      for (const t of ordered) {
        const { rowCount } = await client.query(`DELETE FROM ${q(t.table)} WHERE ${t.where}`, [id])
        total += rowCount ?? 0
      }
      console.log(`  tenant ${id}: removed ${total} rows from master`)
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

async function main() {
  const purge = process.argv.includes('--purge-master')

  const master = await masterPool.connect()
  try {
    await migrateUp(master, console.log)
  } finally {
    master.release()
  }

  const plan = await buildPlan()
  const tenantIds = await listTenantIds()

  if (purge) {
    console.log('\nPurging copied tenant data from master…')
    await purgeMaster(tenantIds, plan)
    return
  }

  for (const id of tenantIds) {
    console.log(`\n[tenant ${id}] ${tenantDbName(id)}`)
    await ensureTenantDatabase(id, console.log)
    await copyTenant(id, plan)
  }
  console.log('\nDone. Master data was left in place; run with --purge-master to remove the copies.\n')
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('\n[SPLIT ERROR]', err.message)
    process.exit(1)
  })
