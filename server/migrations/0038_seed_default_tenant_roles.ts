/**
 * Migration 0038 — Seed default tenant roles for all existing tenants
 * Finance Manager, Branch Accountant, Auditor are tenant-scoped operational roles.
 * They are idempotent (ON CONFLICT DO NOTHING).
 */
import type pg from 'pg'

const DEFAULT_ROLES: Array<{ name: string; description: string; permissions: string[] }> = [
  {
    name: 'Finance Manager',
    description: 'COA, ledger and document access',
    permissions: [
      'coa:read', 'coa:write',
      'ledger:read', 'ledger:write',
      'documents:read',
      'purchase:read', 'purchase:write',
      'sales:read', 'sales:write',
      'pf:read', 'pf:write',
      'sf:read', 'sf:write',
      'customer:read',
      'vendor:read',
      'product:read',
      'inventory:read', 'inventory:write',
      'reports:read',
      'pos:read', 'pos:write',
      'crm:read', 'crm:write',
      'assets:read',
      'budget:read',
      'payroll:read',
      'support:read', 'support:write',
    ],
  },
  {
    name: 'Branch Accountant',
    description: 'Ledger posting and COA read',
    permissions: [
      'coa:read',
      'ledger:read', 'ledger:write',
      'documents:read',
      'purchase:read',
      'sales:read',
      'pf:read', 'pf:write',
      'sf:read', 'sf:write',
      'customer:read',
      'vendor:read',
      'product:read',
      'inventory:read',
      'reports:read',
      'pos:read', 'pos:write',
      'assets:read',
      'budget:read',
      'support:read', 'support:write',
    ],
  },
  {
    name: 'Auditor',
    description: 'Read-only across COA and ledgers',
    permissions: [
      'coa:read',
      'ledger:read',
      'documents:read',
      'purchase:read',
      'sales:read',
      'pf:read',
      'sf:read',
      'customer:read',
      'vendor:read',
      'product:read',
      'inventory:read',
      'reports:read',
      'pos:read',
      'assets:read',
      'budget:read',
      'payroll:read',
      'support:read',
    ],
  },
]

export async function up(client: pg.PoolClient) {
  const { rows: tenants } = await client.query<{ id: number }>('SELECT id FROM tenants')
  for (const tenant of tenants) {
    for (const role of DEFAULT_ROLES) {
      await client.query(
        `INSERT INTO roles (tenant_id, name, description, permissions, is_custom)
         VALUES ($1, $2, $3, $4, FALSE)
         ON CONFLICT (tenant_id, name) DO NOTHING`,
        [tenant.id, role.name, role.description, role.permissions]
      )
    }
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(
    `DELETE FROM roles WHERE name IN ('Finance Manager', 'Branch Accountant', 'Auditor') AND is_custom = FALSE`
  )
}
