import { Router } from 'express'
import type { PoolClient } from 'pg'
import { crudRouter } from '../lib/crud.js'
import { authenticate } from '../middleware/auth.js'
import pool from '../db.js'
import { toCamel } from '../lib/transform.js'

// ── Default COA seed data ────────────────────────────────────────────────
// [code, name, type, account_group, normal_balance, parent_code | null]
const DEFAULT_COA: Array<[string, string, string, string, string, string | null]> = [
  // Assets
  ['1000', 'Cash & Cash Equivalents',  'Asset',     'Cash & Bank',      'Debit',  null],
  ['1001', 'Cash in Hand',             'Asset',     'Cash & Bank',      'Debit',  '1000'],
  ['1002', 'Bank Account – Current',   'Asset',     'Cash & Bank',      'Debit',  '1000'],
  ['1003', 'Bank Account – Savings',   'Asset',     'Cash & Bank',      'Debit',  '1000'],
  ['1100', 'Accounts Receivable',      'Asset',     'Receivables',      'Debit',  null],
  ['1101', 'Trade Debtors',            'Asset',     'Receivables',      'Debit',  '1100'],
  ['1200', 'Inventory',                'Asset',     'Inventory',        'Debit',  null],
  ['1201', 'Stock in Hand',            'Asset',     'Inventory',        'Debit',  '1200'],
  ['1202', 'Goods in Transit',         'Asset',     'Inventory',        'Debit',  '1200'],
  ['1300', 'Other Current Assets',     'Asset',     'Other Current',    'Debit',  null],
  ['1301', 'Prepaid Expenses',         'Asset',     'Other Current',    'Debit',  '1300'],
  ['1302', 'Advance to Suppliers',     'Asset',     'Other Current',    'Debit',  '1300'],
  ['1303', 'Input GST (CGST)',         'Asset',     'Other Current',    'Debit',  '1300'],
  ['1304', 'Input GST (SGST/UTGST)',   'Asset',     'Other Current',    'Debit',  '1300'],
  ['1305', 'Input GST (IGST)',         'Asset',     'Other Current',    'Debit',  '1300'],
  ['1306', 'TDS Receivable',           'Asset',     'Other Current',    'Debit',  '1300'],
  ['1400', 'Fixed Assets',             'Asset',     'Fixed Assets',     'Debit',  null],
  ['1401', 'Office Equipment',         'Asset',     'Fixed Assets',     'Debit',  '1400'],
  ['1402', 'Furniture & Fixtures',     'Asset',     'Fixed Assets',     'Debit',  '1400'],
  ['1403', 'Plant & Machinery',        'Asset',     'Fixed Assets',     'Debit',  '1400'],
  ['1404', 'Accumulated Depreciation', 'Asset',     'Fixed Assets',     'Credit', '1400'],
  // Liabilities
  ['2000', 'Current Liabilities',      'Liability', 'Payables',         'Credit', null],
  ['2001', 'Accounts Payable',         'Liability', 'Payables',         'Credit', '2000'],
  ['2002', 'Output GST (CGST)',        'Liability', 'Tax Liabilities',  'Credit', '2000'],
  ['2003', 'Output GST (SGST/UTGST)',  'Liability', 'Tax Liabilities',  'Credit', '2000'],
  ['2004', 'Output GST (IGST)',        'Liability', 'Tax Liabilities',  'Credit', '2000'],
  ['2005', 'TDS Payable',              'Liability', 'Tax Liabilities',  'Credit', '2000'],
  ['2006', 'Salary Payable',           'Liability', 'Payables',         'Credit', '2000'],
  ['2007', 'Short-term Loans',         'Liability', 'Bank',             'Credit', '2000'],
  ['2100', 'Long-term Liabilities',    'Liability', 'Loans',            'Credit', null],
  ['2101', 'Long-term Loans',          'Liability', 'Loans',            'Credit', '2100'],
  ['2102', 'Bank Overdraft',           'Liability', 'Bank',             'Credit', '2100'],
  // Equity
  ['3000', "Owner's Equity",           'Equity',    'Capital',          'Credit', null],
  ['3001', 'Capital Account',          'Equity',    'Capital',          'Credit', '3000'],
  ['3002', 'Retained Earnings',        'Equity',    'Capital',          'Credit', '3000'],
  ['3003', 'Current Year Profit/Loss', 'Equity',    'Capital',          'Credit', '3000'],
  // Income
  ['4000', 'Revenue',                  'Income',    'Direct Income',    'Credit', null],
  ['4001', 'Sales Revenue',            'Income',    'Direct Income',    'Credit', '4000'],
  ['4002', 'Service Income',           'Income',    'Direct Income',    'Credit', '4000'],
  ['4003', 'Other Income',             'Income',    'Other Income',     'Credit', '4000'],
  ['4004', 'Interest Income',          'Income',    'Other Income',     'Credit', '4000'],
  ['4005', 'Discount Received',        'Income',    'Other Income',     'Credit', '4000'],
  // Expenses
  ['5000', 'Cost of Goods Sold',       'Expense',   'Direct Expense',   'Debit',  null],
  ['5001', 'Purchases / COGS',         'Expense',   'Direct Expense',   'Debit',  '5000'],
  ['5002', 'Freight Inward',           'Expense',   'Direct Expense',   'Debit',  '5000'],
  ['5100', 'Operating Expenses',       'Expense',   'Operating',        'Debit',  null],
  ['5101', 'Salary & Wages',           'Expense',   'Operating',        'Debit',  '5100'],
  ['5102', 'Rent',                     'Expense',   'Operating',        'Debit',  '5100'],
  ['5103', 'Utilities',                'Expense',   'Operating',        'Debit',  '5100'],
  ['5104', 'Office Expenses',          'Expense',   'Operating',        'Debit',  '5100'],
  ['5105', 'Telephone & Internet',     'Expense',   'Operating',        'Debit',  '5100'],
  ['5106', 'Travel & Conveyance',      'Expense',   'Operating',        'Debit',  '5100'],
  ['5107', 'Printing & Stationery',    'Expense',   'Operating',        'Debit',  '5100'],
  ['5108', 'Repairs & Maintenance',    'Expense',   'Operating',        'Debit',  '5100'],
  ['5109', 'Insurance',                'Expense',   'Operating',        'Debit',  '5100'],
  ['5110', 'Depreciation',             'Expense',   'Non-Cash',         'Debit',  '5100'],
  ['5111', 'Bank Charges',             'Expense',   'Finance',          'Debit',  '5100'],
  ['5112', 'Professional Fees',        'Expense',   'Operating',        'Debit',  '5100'],
  ['5113', 'Marketing & Advertising',  'Expense',   'Operating',        'Debit',  '5100'],
  ['5114', 'Discount Allowed',         'Expense',   'Operating',        'Debit',  '5100'],
  ['5115', 'Miscellaneous Expenses',   'Expense',   'Operating',        'Debit',  '5100'],
]

/** Insert the standard chart of accounts for a tenant (skips codes that already exist). */
export async function installDefaultCoa(client: PoolClient, tenantId: number) {
  for (const [code, name, type, group, normalBalance, parentCode] of DEFAULT_COA) {
    await client.query(
      `INSERT INTO coa_accounts (tenant_id, code, name, type, account_group, normal_balance, parent_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id, code) DO NOTHING`,
      [tenantId, code, name, type, group, normalBalance, parentCode]
    )
  }
}

// ── Install defaults endpoint ─────────────────────────────────────────────
const extra = Router()
extra.post('/install-defaults', authenticate, async (req, res) => {
  const tenantId = req.user?.tenantId
  if (!tenantId) { res.status(400).json({ error: 'tenantId missing' }); return }

  // Only insert if the tenant has zero COA accounts
  const { rows: existing } = await pool.query(
    'SELECT COUNT(*)::int AS cnt FROM coa_accounts WHERE tenant_id = $1',
    [tenantId]
  )
  if (existing[0].cnt > 0) {
    res.status(409).json({ error: 'Chart of Accounts already has entries. Clear them first if you want to reinstall defaults.' })
    return
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await installDefaultCoa(client, tenantId)
    await client.query('COMMIT')
    const { rows } = await client.query(
      'SELECT * FROM coa_accounts WHERE tenant_id = $1 ORDER BY code',
      [tenantId]
    )
    res.status(201).json(rows.map(r => toCamel({ ...r, group: r.account_group })))
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
})

const crud = crudRouter({
  table: 'coa_accounts',
  orderBy: 'code',
  searchColumns: ['code','name'],
  columnMap: { account_group: 'group' },
})

// ── Guards: an account the books depend on keeps its identity ──────────────────
// Postings point at an account by code and are reported by its type, so once an account has
// entries its code and type are fixed and it can't be deleted (deactivate it instead).
// A heading with sub-accounts can't be deleted either. The database also enforces the first
// rule (FK ledger_entries → coa_accounts, migration 0082).
async function accountUsage(tenantId: number, id: unknown) {
  const { rows: [a] } = await pool.query('SELECT code, name, type FROM coa_accounts WHERE id = $1 AND tenant_id = $2', [id, tenantId])
  if (!a) return null
  const { rows: [u] } = await pool.query(
    `SELECT (SELECT COUNT(*) FROM ledger_entries WHERE tenant_id = $1 AND coa_code = $2)::int AS postings,
            (SELECT COUNT(*) FROM coa_accounts  WHERE tenant_id = $1 AND parent_code = $2)::int AS children`, [tenantId, a.code])
  return { ...a, postings: u.postings as number, children: u.children as number }
}

extra.put('/:id', authenticate, async (req, res, next) => {
  const a = await accountUsage(req.user!.tenantId, req.params.id)
  if (a?.postings) {
    const b = req.body as Record<string, unknown>
    if (b.code !== undefined && String(b.code).trim() !== a.code) {
      res.status(400).json({ error: `${a.code} · ${a.name} has ${a.postings} ledger posting(s) — its code can't be changed.` }); return
    }
    if (b.type !== undefined && String(b.type) !== a.type) {
      res.status(400).json({ error: `${a.code} · ${a.name} has ${a.postings} ledger posting(s) — it can't move from ${a.type} to ${String(b.type)}. Create a new account and move the balance with a journal entry.` }); return
    }
  }
  next()
})

extra.delete('/:id', authenticate, async (req, res, next) => {
  const a = await accountUsage(req.user!.tenantId, req.params.id)
  if (a?.postings) { res.status(400).json({ error: `${a.code} · ${a.name} has ${a.postings} ledger posting(s) and can't be deleted. Mark it Inactive instead.` }); return }
  if (a?.children) { res.status(400).json({ error: `${a.code} · ${a.name} has ${a.children} sub-account(s). Move or delete them first.` }); return }
  next()
})

// Mount extra before crud so /install-defaults is matched first
extra.use('/', crud)
export default extra
