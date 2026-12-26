/**
 * Delete all business data of one organisation — Tenant Management → Controls, Super Admin only, for
 * organisations used for testing. Everything the business entered is deleted; its profile, settings and
 * set-up stay, so it can start again on the same sign-ins and configuration.
 *
 * WIPE lists the tables deleted (child tables without tenant_id go with their parent: ON DELETE CASCADE).
 * KEEP lists the ones left alone. A table in neither is left alone too, and `unclassified` names it, so a
 * new table is never deleted by accident — add it to one of the lists.
 * Deletes run in one transaction, children before parents (from the foreign keys), so it all goes or nothing.
 */
import { poolForTenant } from '../db.js'
import { removeFile } from './fileStore.js'

export const WIPE: { label: string; tables: string[] }[] = [
  { label: 'Customers, vendors and their groups', tables: ['customers', 'customer_groups', 'vendors', 'vendor_groups'] },
  { label: 'Products, categories and stock', tables: ['products', 'product_categories', 'stock_movements', 'stock_adjustments'] },
  { label: 'Sales documents', tables: ['proposals', 'proforma_invoices', 'packing_lists', 'delivery_vouchers', 'sales_invoices', 'credit_notes', 'sales_orders'] },
  { label: 'Purchase documents', tables: ['purchase_requests', 'purchase_quotations', 'purchase_flow_orders', 'grns', 'purchase_invoices', 'debit_notes', 'purchase_orders'] },
  { label: 'POS bills and cash sessions', tables: ['pos_orders', 'pos_cash_sessions'] },
  { label: 'Vouchers, expenses, ledger entries and bank reconciliation', tables: ['vouchers', 'ledger_entries', 'bank_clearances'] },
  { label: 'GST returns and 2B data', tables: ['gst_filings', 'gst_2b'] },
  { label: 'Letters, documents and folders', tables: ['letters', 'documents', 'doc_folders', 'document_verifications'] },
  { label: 'CRM leads, contacts and deals', tables: ['crm_leads', 'crm_contacts', 'crm_deals', 'crm_activities', 'crm_deal_history', 'crm_lead_events'] },
  { label: 'Employees, attendance, leave and payroll', tables: ['employees', 'employee_documents', 'employee_salaries', 'attendance', 'leave_requests', 'leave_adjustments', 'pay_runs', 'payslips'] },
  { label: 'Assets', tables: ['assets', 'asset_categories', 'asset_depreciation', 'asset_dep_runs', 'asset_maintenance', 'asset_transfers'] },
  { label: 'Manufacturing (BOMs, work orders, work centres)', tables: ['boms', 'work_orders', 'work_centres'] },
  { label: 'Fleet vehicles, drivers and trips', tables: ['fleet_vehicles', 'fleet_drivers', 'fleet_trips', 'fleet_expenses', 'fleet_alerts', 'fleet_locations', 'fleet_service_schedules', 'fleet_service_records'] },
  { label: 'Travel bookings, routes and packages', tables: ['travel_bookings', 'travel_bus_routes', 'travel_bus_trips', 'travel_seat_bookings', 'travel_packages', 'travel_package_bookings', 'travel_tariffs', 'travel_coupons'] },
  { label: 'Online store orders and product links', tables: ['ecom_orders', 'ecom_product_links', 'ecom_sync_log'] },
  { label: 'WhatsApp contacts, chats and campaigns', tables: ['wa_contacts', 'wa_messages', 'wa_campaigns', 'wa_doc_state'] },
  { label: 'AI assistant chats', tables: ['ai_conversations'] },
  { label: 'Activity logs, internal notes and notifications', tables: ['activity_logs', 'record_notes', 'notifications'] },
]

/** What stays — shown on the screen */
export const KEPT_LABELS = [
  'Business profile, logo, branding and sign-in address',
  'All settings: general, GST, number series, templates, email, POS, HR and module settings',
  'Users, roles and branches',
  'Chart of accounts and bank accounts',
  'Warehouse locations and layout; departments, leave types and holidays',
  'Integrations: online store channels, WhatsApp, AI assistant, extensions, tracking keys, lead channels',
  'Plan, billing, support tickets, sign-in history and the sent-mail log',
]
export const KEEP = [
  'tenants', 'system_config', 'feature_flags', 'pos_config', 'hr_settings', 'fleet_settings', 'wa_settings', 'ai_bot_settings',
  'locale_translations', 'extension_configs', 'extension_installs', 'app_users', 'roles', 'branches', 'departments',
  'coa_accounts', 'bank_accounts', 'stock_locations', 'warehouse_zones', 'warehouse_aisles', 'warehouse_racks', 'warehouse_bins',
  'leave_types', 'hr_holidays', 'ecom_channels', 'ecom_webhook_keys', 'wa_templates', 'wa_webhook_keys', 'ai_public_keys',
  'ai_knowledge', 'ai_chunks', 'ai_usage', 'fleet_track_keys', 'fleet_geofences', 'crm_lead_channels',
  // platform / account records
  'plans', 'plan_upgrade_logs', 'tenant_billing_invoices', 'user_directory', 'support_tickets', 'login_events', 'mail_log',
  'error_logs', 'gstin_lookup_log', 'data_wipes',
]
const WIPE_TABLES = WIPE.flatMap(g => g.tables)

type Q = { query: (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> }

/** The organisation's tables that have tenant_id */
async function tenantTables(c: Q): Promise<Set<string>> {
  const { rows } = await c.query(
    `SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.column_name = 'tenant_id'`)
  return new Set(rows.map(r => String(r.t)))
}

/** Tables with tenant_id in neither list — left alone */
export async function unclassified(tenantId: number): Promise<string[]> {
  const all = await tenantTables(poolForTenant(tenantId) as unknown as Q)
  return [...all].filter(t => !WIPE_TABLES.includes(t) && !KEEP.includes(t)).sort()
}

/** How many records each group has now */
export async function wipePreview(tenantId: number): Promise<{ label: string; count: number }[]> {
  const db = poolForTenant(tenantId) as unknown as Q
  const present = await tenantTables(db)
  const out: { label: string; count: number }[] = []
  for (const g of WIPE) {
    const ts = g.tables.filter(t => present.has(t))
    if (!ts.length) { out.push({ label: g.label, count: 0 }); continue }
    const { rows } = await db.query(`SELECT ${ts.map(t => `(SELECT COUNT(*) FROM ${t} WHERE tenant_id = $1)`).join(' + ')} AS n`, [tenantId])
    out.push({ label: g.label, count: Number(rows[0]?.n ?? 0) })
  }
  return out
}

/**
 * Children before parents: a table goes once no other table still to be deleted refers to it.
 * Line tables without tenant_id (bom_operations, pos_order_items …) go with their owner (ON DELETE CASCADE), so what
 * they refer to counts as their owner's: boms → bom_operations → work_centres means boms before work_centres.
 */
async function deleteOrder(c: Q, tables: string[]): Promise<string[]> {
  const { rows: fks } = await c.query(
    `SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent, confdeltype::text AS del FROM pg_constraint
      WHERE contype = 'f' AND conrelid <> confrelid`)
  const inWipe = (t: unknown) => tables.includes(String(t))
  // the deleted tables a table goes with: itself, or the owners it cascades from (followed through line tables of line tables)
  const ownersOf = (t: string, seen = new Set<string>()): string[] => {
    if (inWipe(t)) return [t]
    if (seen.has(t)) return []
    seen.add(t)
    return fks.filter(f => f.child === t && f.del === 'c').flatMap(f => ownersOf(String(f.parent), seen))
  }
  const rows: { child: string; parent: string }[] = []
  for (const f of fks) {
    if (!inWipe(f.parent)) continue
    for (const owner of ownersOf(String(f.child))) if (owner !== f.parent) rows.push({ child: owner, parent: String(f.parent) })
  }
  const left = new Set(tables), order: string[] = []
  while (left.size) {
    const ready = [...left].filter(t => !rows.some(r => r.parent === t && left.has(r.child)))
    if (!ready.length) throw new Error(`Cannot order the delete: ${[...left].join(', ')}`)
    for (const t of ready) { order.push(t); left.delete(t) }
  }
  return order
}

/** Delete it all (one transaction); then the stored files of the deleted documents. dryRun: do it all, then roll back */
export async function wipeBusinessData(tenantId: number, { dryRun = false } = {}): Promise<{ groups: { label: string; count: number }[]; total: number }> {
  const client = await poolForTenant(tenantId).connect()
  const counts = new Map<string, number>()
  let files: string[] = []
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('app.branch', '', true)`)   // every branch
    const present = await tenantTables(client as unknown as Q)
    const tables = WIPE_TABLES.filter(t => present.has(t))
    if (present.has('documents')) {
      files = (await client.query(`SELECT storage_path FROM documents WHERE tenant_id = $1 AND storage_path <> ''`, [tenantId])).rows.map(r => String(r.storage_path))
    }
    for (const t of await deleteOrder(client as unknown as Q, tables)) {
      const r = await client.query(`DELETE FROM ${t} WHERE tenant_id = $1`, [tenantId])
      counts.set(t, r.rowCount ?? 0)
    }
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT')
    if (dryRun) files = []
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally { client.release() }
  for (const f of files) await removeFile(tenantId, f).catch(() => undefined)
  const groups = WIPE.map(g => ({ label: g.label, count: g.tables.reduce((s, t) => s + (counts.get(t) ?? 0), 0) }))
  return { groups, total: groups.reduce((s, g) => s + g.count, 0) }
}
