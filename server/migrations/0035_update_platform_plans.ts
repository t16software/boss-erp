/**
 * Migration 0035 — Update existing platform plans with correct limits
 * Applies the spec values to pre-existing Free/Starter/Growth plans,
 * archives the old Enterprise plan, and marks Growth as the popular one.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  // Free plan
  await client.query(`
    UPDATE plans SET
      description         = 'Perfect for solo founders and micro businesses.',
      monthly_price       = 0,
      annual_price        = 0,
      max_users           = 1,
      max_branches        = 1,
      max_warehouses      = 1,
      max_products        = 30,
      max_invoices        = 250,
      max_customers       = -1,
      max_vendors         = -1,
      document_storage_mb = 0,
      free_extensions     = 0,
      report_level        = 'Basic',
      support_level       = 'Payable',
      included_modules    = ARRAY['dashboard','coa','ledgers','customers','vendors',
                                   'products','inventory','sales','purchases',
                                   'reports','users','settings','notifications'],
      features            = ARRAY[
        '1 User · 1 Branch · 1 Warehouse',
        'Up to 30 products',
        'Up to 250 invoices',
        'Unlimited customers & vendors',
        'Accounts & Inventory included',
        'Basic reports',
        'Support: paid add-on'
      ],
      status              = 'Active',
      is_popular          = FALSE
    WHERE tenant_id = 1 AND is_platform = TRUE AND name = 'Free'
  `)

  // Starter plan
  await client.query(`
    UPDATE plans SET
      description         = 'Great for small teams ready to grow.',
      monthly_price       = 300,
      annual_price        = 2880,
      max_users           = 3,
      max_branches        = 2,
      max_warehouses      = 3,
      max_products        = 50,
      max_invoices        = 1000,
      max_customers       = -1,
      max_vendors         = -1,
      document_storage_mb = 100,
      free_extensions     = 0,
      report_level        = 'Advanced',
      support_level       = 'Payable',
      included_modules    = ARRAY['dashboard','coa','ledgers','customers','vendors',
                                   'products','inventory','sales','purchases',
                                   'reports','users','settings','notifications',
                                   'sales-flow','purchase-flow','documents'],
      features            = ARRAY[
        '3 Users · 2 Branches · 3 Warehouses',
        'Up to 50 products · 1,000 invoices',
        '100 MB document storage',
        'Unlimited customers & vendors',
        'Accounts & Inventory included',
        'Advanced reports',
        'Direct Sale & Purchase flow',
        'Support: paid add-on'
      ],
      status              = 'Active',
      is_popular          = FALSE
    WHERE tenant_id = 1 AND is_platform = TRUE AND name = 'Starter'
  `)

  // Growth plan
  await client.query(`
    UPDATE plans SET
      description         = 'Ideal for scaling businesses with more users.',
      monthly_price       = 600,
      annual_price        = 5760,
      max_users           = 6,
      max_branches        = 2,
      max_warehouses      = 3,
      max_products        = 50,
      max_invoices        = -1,
      max_customers       = -1,
      max_vendors         = -1,
      document_storage_mb = 500,
      free_extensions     = 1,
      report_level        = 'Advanced',
      support_level       = 'Free',
      included_modules    = ARRAY['dashboard','coa','ledgers','customers','vendors',
                                   'products','inventory','sales','purchases',
                                   'reports','users','settings','notifications',
                                   'sales-flow','purchase-flow','documents',
                                   'extensions','branch'],
      features            = ARRAY[
        '6 Users · 2 Branches · 3 Warehouses',
        'Up to 50 products · Unlimited invoices',
        '500 MB document storage',
        'Unlimited customers & vendors',
        'Accounts & Inventory included',
        'Advanced reports',
        'Direct Sale & Purchase flow',
        '1 Extension free',
        'Free support'
      ],
      status              = 'Active',
      is_popular          = TRUE
    WHERE tenant_id = 1 AND is_platform = TRUE AND name = 'Growth'
  `)

  // Archive old Enterprise plan
  await client.query(`
    UPDATE plans SET status = 'Archived', is_popular = FALSE
    WHERE tenant_id = 1 AND is_platform = TRUE AND name = 'Enterprise'
  `)
}

export async function down(client: pg.PoolClient) {
  // Restore Enterprise to Active
  await client.query(`
    UPDATE plans SET status = 'Active'
    WHERE tenant_id = 1 AND is_platform = TRUE AND name = 'Enterprise'
  `)
}
