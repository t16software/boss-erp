/**
 * Migration 0088 — "Angel" platform plan: no limit on anything.
 * Every count is -1 (unlimited — see server/middleware/planLimits.ts), storage and free extensions
 * are unlimited too, every module is included, custom reports and priority support. ₹600 a month.
 * Private (is_platform = FALSE): never shown to tenants (sign-up, Upgrade, Settings → Billing) — only
 * the Super Admin assigns it, when adding an organisation or from its Change plan.
 * Skips the insert if a plan named Angel already exists (an edited one is kept as it is).
 */
import type pg from 'pg'

const MODULES = [
  // Core / Finance / Sales / Procurement / Inventory / Administration / Communication
  'dashboard', 'coa', 'ledgers', 'documents', 'reports', 'accounting-vouchers', 'gst',
  'customers', 'sales', 'sales-flow', 'pos',
  'vendors', 'purchases', 'purchase-flow',
  'products', 'inventory', 'warehouse',
  'branch', 'users', 'roles', 'settings', 'extensions', 'notifications',
  // Extension modules
  'crm', 'hrm', 'payroll', 'recruitment', 'projects', 'budget', 'assets', 'maintenance',
  'mrp', 'helpdesk', 'surveys', 'vehicle', 'travel', 'ecommerce', 'whatsapp', 'chatbot',
]

export async function up(client: pg.PoolClient) {
  // Platform plans live in the master DB only — tenant DBs have no platform tenant
  const { rows: platform } = await client.query('SELECT 1 FROM tenants WHERE id = 1')
  if (platform.length === 0) return

  await client.query(
    `INSERT INTO plans
       (tenant_id, name, description, monthly_price, annual_price, currency,
        max_users, max_branches, max_warehouses, max_products, max_invoices, max_customers, max_vendors,
        document_storage_mb, free_extensions, report_level, support_level,
        included_modules, features, status, is_popular, is_platform)
     SELECT 1, 'Angel', 'No limits on anything — every module, unlimited users, branches and records.', 600, 5760, 'INR',
            -1, -1, -1, -1, -1, -1, -1,
            -1, -1, 'Custom', 'Priority',
            $1::text[], $2::text[], 'Active', FALSE, FALSE
     WHERE NOT EXISTS (SELECT 1 FROM plans WHERE tenant_id = 1 AND name = 'Angel')`,
    [MODULES, [
      'Unlimited users, branches & warehouses',
      'Unlimited products, customers & vendors',
      'Unlimited invoices',
      'Unlimited document storage',
      'Every module & extension included',
      'Custom reports',
      'Priority support',
    ]],
  )
}

export async function down(client: pg.PoolClient) {
  await client.query(`DELETE FROM plans WHERE tenant_id = 1 AND name = 'Angel'
                        AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.plan_id = plans.id)`)
}
