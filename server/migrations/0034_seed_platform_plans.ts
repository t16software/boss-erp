/**
 * Migration 0034 — Seed 4 platform subscription plans
 *
 * Plans (tenant_id = 1, is_platform = TRUE):
 *   Free     — ₹0/month
 *   Starter  — ₹300/month  (₹10 × 30 days)
 *   Growth   — ₹600/month  (₹20 × 30 days)
 *   Business — ₹1500/month (₹50 × 30 days)
 *
 * Skips insert if plans with the same name already exist for tenant 1.
 */
import type pg from 'pg'

const FREE_MODULES = [
  'dashboard','coa','ledgers','customers','vendors',
  'products','inventory','sales','purchases',
  'reports','users','settings','notifications',
]
const STARTER_MODULES  = [...FREE_MODULES, 'sales-flow','purchase-flow','documents']
const GROWTH_MODULES   = [...STARTER_MODULES, 'extensions','branch']
const BUSINESS_MODULES = [...GROWTH_MODULES, 'roles','pos','hrm','payroll','crm','budget','projects','helpdesk']

const PLANS = [
  {
    name:                'Free',
    description:         'Perfect for solo founders and micro businesses.',
    monthly_price:       0,
    annual_price:        0,
    currency:            'INR',
    max_users:           1,
    max_branches:        1,
    max_warehouses:      1,
    max_products:        30,
    max_invoices:        250,
    max_customers:       -1,
    max_vendors:         -1,
    document_storage_mb: 0,
    free_extensions:     0,
    report_level:        'Basic',
    support_level:       'Payable',
    included_modules:    FREE_MODULES,
    features: [
      '1 User · 1 Branch · 1 Warehouse',
      'Up to 30 products',
      'Up to 250 invoices',
      'Unlimited customers & vendors',
      'Accounts & Inventory included',
      'Basic reports',
      'Support: paid add-on',
    ],
    status:       'Active',
    is_popular:   false,
    is_platform:  true,
  },
  {
    name:                'Starter',
    description:         'Great for small teams ready to grow.',
    monthly_price:       300,
    annual_price:        2880,          // 300 × 12 × 0.80
    currency:            'INR',
    max_users:           3,
    max_branches:        2,
    max_warehouses:      3,
    max_products:        50,
    max_invoices:        1000,
    max_customers:       -1,
    max_vendors:         -1,
    document_storage_mb: 100,
    free_extensions:     0,
    report_level:        'Advanced',
    support_level:       'Payable',
    included_modules:    STARTER_MODULES,
    features: [
      '3 Users · 2 Branches · 3 Warehouses',
      'Up to 50 products · 1,000 invoices',
      '100 MB document storage',
      'Unlimited customers & vendors',
      'Accounts & Inventory included',
      'Advanced reports',
      'Direct Sale & Purchase flow',
      'Support: paid add-on',
    ],
    status:       'Active',
    is_popular:   false,
    is_platform:  true,
  },
  {
    name:                'Growth',
    description:         'Ideal for scaling businesses with more users.',
    monthly_price:       600,
    annual_price:        5760,          // 600 × 12 × 0.80
    currency:            'INR',
    max_users:           6,
    max_branches:        2,
    max_warehouses:      3,
    max_products:        50,
    max_invoices:        -1,
    max_customers:       -1,
    max_vendors:         -1,
    document_storage_mb: 500,
    free_extensions:     1,
    report_level:        'Advanced',
    support_level:       'Free',
    included_modules:    GROWTH_MODULES,
    features: [
      '6 Users · 2 Branches · 3 Warehouses',
      'Up to 50 products · Unlimited invoices',
      '500 MB document storage',
      'Unlimited customers & vendors',
      'Accounts & Inventory included',
      'Advanced reports',
      'Direct Sale & Purchase flow',
      '1 Extension free',
      'Free support',
    ],
    status:       'Active',
    is_popular:   true,
    is_platform:  true,
  },
  {
    name:                'Business',
    description:         'Full-featured ERP for established enterprises.',
    monthly_price:       1500,
    annual_price:        14400,         // 1500 × 12 × 0.80
    currency:            'INR',
    max_users:           100,
    max_branches:        -1,
    max_warehouses:      10,
    max_products:        -1,
    max_invoices:        -1,
    max_customers:       -1,
    max_vendors:         -1,
    document_storage_mb: 1024,
    free_extensions:     2,
    report_level:        'Advanced',
    support_level:       'Free',
    included_modules:    BUSINESS_MODULES,
    features: [
      '100 Users · Unlimited branches · 10 Warehouses',
      'Unlimited products & invoices',
      '1 GB document storage',
      'Unlimited customers & vendors',
      'Full ERP — all modules unlocked',
      'Advanced reports',
      'Direct Sale & Purchase flow',
      '2 Extensions free',
      'Free priority support',
    ],
    status:       'Active',
    is_popular:   false,
    is_platform:  true,
  },
]

export async function up(client: pg.PoolClient) {
  // Platform plans live in the master DB only — tenant DBs have no platform tenant
  const { rows: platform } = await client.query('SELECT 1 FROM tenants WHERE id = 1')
  if (platform.length === 0) return

  for (const p of PLANS) {
    // Skip if a platform plan with this name already exists
    const { rows } = await client.query(
      `SELECT id FROM plans WHERE tenant_id = 1 AND is_platform = TRUE AND name = $1`,
      [p.name]
    )
    if (rows.length > 0) continue

    await client.query(
      `INSERT INTO plans
         (tenant_id, name, description,
          monthly_price, annual_price, currency,
          max_users, max_branches, max_warehouses,
          max_products, max_invoices, max_customers, max_vendors,
          document_storage_mb, free_extensions, report_level, support_level,
          included_modules, features, status, is_popular, is_platform)
       VALUES
         (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [
        p.name, p.description,
        p.monthly_price, p.annual_price, p.currency,
        p.max_users, p.max_branches, p.max_warehouses,
        p.max_products, p.max_invoices, p.max_customers, p.max_vendors,
        p.document_storage_mb, p.free_extensions, p.report_level, p.support_level,
        p.included_modules, p.features,
        p.status, p.is_popular, p.is_platform,
      ]
    )
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(
    `DELETE FROM plans WHERE tenant_id = 1 AND is_platform = TRUE AND name = ANY($1)`,
    [PLANS.map(p => p.name)]
  )
}
