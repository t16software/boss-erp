import { useState, useMemo, useEffect, useRef } from 'react'
import { Plus, Search, Download, Upload, ChevronLeft, ChevronRight, Pencil, X, BookOpen, FilePlus } from 'lucide-react'
import type { CoaAccount, CoaAccountType, CoaNormalBalance } from '../../types'
import * as CoaService from '../../services/coa.service'
import { api } from '../../services/api'
import { csvRow } from '../../services/csv'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { failed, type SyncResult } from '../../services/syncResult'
import { tallyGroup, type AccountingStyle } from '../../services/accountingStyle'

const COA_TYPES: CoaAccountType[] = ['Asset', 'Liability', 'Equity', 'Income', 'Expense']


const TYPE_GROUPS: Record<CoaAccountType, string[]> = {
  Asset:     ['Cash & Bank', 'Receivables', 'Inventory', 'Other Current', 'Fixed Assets'],
  Liability: ['Payables', 'Tax Liabilities', 'Bank', 'Loans'],
  Equity:    ['Capital'],
  Income:    ['Direct Income', 'Other Income'],
  Expense:   ['Direct Expense', 'Operating', 'Non-Cash', 'Finance'],
}

const TYPE_COLOR: Record<CoaAccountType, string> = {
  Asset:     '#0ea5e9',
  Liability: '#f43f5e',
  Equity:    '#8b5cf6',
  Income:    '#22c55e',
  Expense:   '#f97316',
}

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

const EMPTY_FORM: Omit<CoaAccount, 'id' | 'active' | 'tenantId'> = {
  code: '', name: '', type: 'Asset', group: 'Cash & Bank',
  normalBalance: 'Debit', openingBalance: 0, description: '',
}

type Props = {
  accounts: CoaAccount[]
  onUpdate: (accounts: CoaAccount[]) => void | Promise<SyncResult>
  accountingStyle?: AccountingStyle
  /** Show accounts the server has already saved (install defaults / import) — no sync back */
  onReplace?: (accounts: CoaAccount[]) => void
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess?: (msg: string) => void
  onModuleChange?: (mod: string, tab?: string) => void
  /** Accounting Vouchers extension installed — adds its tab to the Accounts strip */
  showVouchers?: boolean
}

export default function CoaPage({ accounts, onUpdate, onReplace, canWrite, tenantId, onError, onSuccess, accountingStyle = 'boss' }: Props) {
  // Finance & Tax → Accounting style: Tally shows Ledgers under Tally's groups (display only)
  const tally = accountingStyle === 'tally'
  const [pageSize, setPageSize] = usePageSize()
  const [installing, setInstalling] = useState(false)
  const [search, setSearch]         = useState('')
  const [typeFilter, setTypeFilter] = useState<CoaAccountType | 'All'>('All')
  const [statusFilter, setStatus]   = useState<'All' | 'Active' | 'Inactive'>('All')
  const [showForm, setShowForm]     = useState(false)
  const [form, setForm]             = useState<Omit<CoaAccount, 'id' | 'active' | 'tenantId'>>(EMPTY_FORM)
  const fe = useFieldErrors(form)
  const [editId, setEditId]         = useState<number | null>(null)
  const [sortCol, setSortCol]       = useState<'code' | 'name' | 'type' | 'group'>('code')
  const [sortAsc, setSortAsc]       = useState(true)
  const [page, setPage]             = useState(1)
  const [showImport, setShowImport] = useState(false)
  const fileRef                     = useRef<HTMLInputElement>(null)

  useEffect(() => { setPage(1) }, [search, typeFilter, statusFilter, sortCol, sortAsc])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return accounts
      .filter(a =>
        (typeFilter === 'All' || a.type === typeFilter) &&
        (statusFilter === 'All' || (statusFilter === 'Active' ? a.active : !a.active)) &&
        (q === '' || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.group.toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const av = a[sortCol].toString().toLowerCase()
        const bv = b[sortCol].toString().toLowerCase()
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av)
      })
  }, [accounts, search, typeFilter, statusFilter, sortCol, sortAsc])

  const sort = (col: typeof sortCol) => {
    if (sortCol === col) setSortAsc(p => !p)
    else { setSortCol(col); setSortAsc(true) }
  }
  const sortIcon = (col: typeof sortCol) => sortCol === col ? (sortAsc ? ' ?' : ' ?') : ''

  // A new account starts with the next code of its type (1xxx assets … 5xxx expenses); it follows the type picked
  // until the code is typed over
  const TYPE_DIGIT: Record<string, string> = { Asset: '1', Liability: '2', Equity: '3', Income: '4', Expense: '5' }
  const nextAccountCode = (t: string) => {
    const d = TYPE_DIGIT[t] ?? '9'
    const nums = accounts.map(a => String(a.code)).filter(c => /^\d{4}$/.test(c) && c[0] === d).map(Number)
    return String(nums.length ? Math.max(...nums) + 1 : Number(`${d}001`))
  }
  const [codeAuto, setCodeAuto] = useState(true)
  const openAdd = () => { setEditId(null); setForm({ ...EMPTY_FORM, code: nextAccountCode(EMPTY_FORM.type) }); setCodeAuto(true); fe.reset(); setShowForm(true) }
  const openEdit = (a: CoaAccount) => {
    setEditId(a.id)
    setForm({ code: a.code, name: a.name, type: a.type, group: a.group, normalBalance: a.normalBalance, openingBalance: a.openingBalance, description: a.description ?? '', parentCode: a.parentCode })
    fe.reset()
    setShowForm(true)
  }

  const handleSubmit = async () => {
    if (!fe.validate({
      code:  !form.code.trim() && 'Account code is required.',
      name:  !form.name.trim() && 'Account name is required.',
      group: !form.group && 'Account group is required.',
    })) return
    const fail = (error: string) => {
      if (/already exists/i.test(error)) fe.setErrors({ code: error })
      else onError(error)
    }
    if (editId !== null) {
      const result = CoaService.updateCoa(accounts, editId, form)
      if (!result.ok) { fail(result.error); return }
      const res = await onUpdate(result.data)
      if (failed(res)) { if (/code/i.test(res)) fe.setErrors({ code: res }); return }   // form stays open
      onSuccess?.(`Account "${form.code} – ${form.name}" updated`)
    } else {
      const result = CoaService.addCoa(accounts, form, tenantId)
      if (!result.ok) { fail(result.error); return }
      const res = await onUpdate(result.data)
      if (failed(res)) { if (/code/i.test(res)) fe.setErrors({ code: res }); return }   // form stays open
      onSuccess?.(`Account "${form.code} – ${form.name}" added`)
    }
    setShowForm(false); setForm(EMPTY_FORM); setEditId(null)
  }

  const handleToggle = (id: number) => onUpdate(CoaService.toggleCoaStatus(accounts, id))

  const downloadTemplate = () => {
    const csv = [
      'Code,Name,Type,Group,Normal Balance,Opening Balance,Parent Code,Description',
      '1001,Cash in Hand,Asset,Cash & Bank,Debit,0,,Petty cash',
      '2001,Accounts Payable,Liability,Payables,Credit,0,,',
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'coa_import_template.csv'; link.click()
    URL.revokeObjectURL(url)
  }

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const text = ev.target?.result as string
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
      if (lines.length < 2) { onError('CSV file has no data rows'); return }
      let maxId = accounts.reduce((m, a) => Math.max(m, a.id), 0)
      const imported: CoaAccount[] = []
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.replace(/^"|"$/g, '').trim())
        const [code, name, rawType, rawGroup, rawNB, rawBal, parentCode, description] = cols
        if (!code || !name) continue
        const type: CoaAccountType = COA_TYPES.includes(rawType as CoaAccountType) ? rawType as CoaAccountType : 'Asset'
        const grps = TYPE_GROUPS[type]
        const group = grps.includes(rawGroup) ? rawGroup : grps[0]
        const normalBalance: CoaNormalBalance = rawNB === 'Credit' ? 'Credit' : 'Debit'
        imported.push({
          id: ++maxId, tenantId, code, name, type, group, normalBalance,
          openingBalance: Number(rawBal) || 0,
          parentCode: parentCode || undefined,
          description: description || undefined,
          active: true,
        })
      }
      if (imported.length === 0) { onError('No valid rows found — check code and name columns'); return }
      // Each row is saved on the server (headings before their sub-accounts); then the saved list is shown
      const ordered = [...imported].sort((a, b) => Number(!!a.parentCode) - Number(!!b.parentCode))
      let saved = 0
      const failed: string[] = []
      for (const { id: _id, ...row } of ordered) {
        if (accounts.some(a => a.code === row.code)) { failed.push(`${row.code}: already exists`); continue }
        try { await api.post('/coa', row); saved++ }
        catch (err) { failed.push(`${row.code}: ${err instanceof Error ? err.message : 'not saved'}`) }
      }
      try { onReplace?.(await api.get<CoaAccount[]>('/coa')) } catch { /* the list refreshes on the next visit */ }
      if (saved) onSuccess?.(`Imported ${saved} account${saved !== 1 ? 's' : ''}`)
      if (failed.length) onError(`${failed.length} row${failed.length !== 1 ? 's' : ''} not imported — ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`)
      setShowImport(false)
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const exportCsv = () => {
    const header = 'Code,Name,Type,Group,Normal Balance,Opening Balance,Status'
    const rows = accounts.map(a =>
      csvRow([a.code, a.name, a.type, a.group, a.normalBalance, a.openingBalance, a.active ? 'Active' : 'Inactive'])
    )
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'chart_of_accounts.csv'; link.click()
    URL.revokeObjectURL(url)
  }

  const handleInstallDefaults = async () => {
    setInstalling(true)
    try {
      const installed = await api.post<CoaAccount[]>('/coa/install-defaults', {})
      // Already saved by the server — show them as they are (syncing would post them a second time)
      if (onReplace) onReplace(installed)
      else onUpdate(installed)
      onSuccess?.(`Installed ${installed.length} default accounts`)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setInstalling(false)
    }
  }

  const groupOptions = form.type ? TYPE_GROUPS[form.type] : []

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  // ── Empty state — no COA accounts yet ──────────────────────────────────
  if (accounts.length === 0) {
    return (
      <div className="coa-page">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 1rem', gap: '1.5rem', textAlign: 'center' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <BookOpen size={28} style={{ color: '#94a3b8' }}/>
          </div>
          <div>
            <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.1rem', color: '#1e293b', fontWeight: 600 }}>No Chart of Accounts yet</h3>
            <p style={{ margin: 0, fontSize: '0.88rem', color: '#6b7280', maxWidth: 420 }}>
              Your account has no COA records. Install the standard set of accounts (recommended for most businesses)
              or add your own accounts manually.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && (
              <button
                className="coa-btn-primary"
                style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '0.6rem 1.4rem', fontSize: '0.9rem' }}
                onClick={handleInstallDefaults}
                disabled={installing}
              >
                <BookOpen size={16}/>
                {installing ? 'Installing…' : 'Install Default Accounts'}
              </button>
            )}
            {canWrite && (
              <button
                className="coa-btn-secondary"
                style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '0.6rem 1.4rem', fontSize: '0.9rem' }}
                onClick={openAdd}
              >
                <FilePlus size={16}/>
                Add Manually
              </button>
            )}
          </div>
          <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8' }}>
            Default set includes 68 accounts across Assets, Liabilities, Equity, Income &amp; Expenses — including GST accounts.
          </p>
        </div>
        {/* Add form modal (for Add Manually path) */}
        {showForm && canWrite && (
          <div className="coa-modal-overlay">
            <div className="coa-modal">
              <div className="coa-modal-header">
                <h4 className="coa-form-title">New Account</h4>
                <button className="coa-modal-close" onClick={() => { setShowForm(false); setEditId(null) }}><X size={15}/></button>
              </div>
              <div className="coa-modal-body">
                <div className="coa-form-grid">
                  <label>Code <span className="req">*</span><input maxLength={20} className={fe.cls('code')} value={form.code} onChange={e => { setCodeAuto(false); setForm(p => ({ ...p, code: e.target.value })) }} placeholder="e.g. 1001" /><FieldError msg={fe.errors.code}/></label>
                  <label>Account Name <span className="req">*</span><input maxLength={120} className={fe.cls('name')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Cash in Hand" /><FieldError msg={fe.errors.name}/></label>
                  <label>Type <span className="req">*</span>
                    <select value={form.type} onChange={e => { const t = e.target.value as CoaAccountType; setForm(p => ({ ...p, type: t, group: TYPE_GROUPS[t][0], normalBalance: (t === 'Asset' || t === 'Expense') ? 'Debit' : 'Credit', ...(editId === null && codeAuto ? { code: nextAccountCode(t) } : {}) })) }}>
                      {COA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </label>
                  <label>Group <span className="req">*</span>
                    <select className={fe.cls('group')} value={form.group} onChange={e => setForm(p => ({ ...p, group: e.target.value }))}>
                      {groupOptions.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                    <FieldError msg={fe.errors.group}/>
                  </label>
                  <label>Normal Balance<select value={form.normalBalance} onChange={e => setForm(p => ({ ...p, normalBalance: e.target.value as CoaNormalBalance }))}><option>Debit</option><option>Credit</option></select></label>
                  <label>Opening Balance (Rs)<input type="number" min="0" value={form.openingBalance} onChange={e => setForm(p => ({ ...p, openingBalance: Number(e.target.value) || 0 }))} /></label>
                </div>
              </div>
              <div className="coa-modal-footer">
                <button className="coa-btn-secondary" onClick={() => { setShowForm(false); setEditId(null) }}>Cancel</button>
                <button className="coa-btn-primary" onClick={handleSubmit}>Save Account</button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="coa-page">

      {/* Summary */}
      <div className="ldg-summary">
        <span className="ldg-summary-head">Summary</span>
        <span className="ldg-summary-sep"/>
        <span className="ldg-summary-stat">
          <strong style={{ color: '#1e293b' }}>{accounts.length}</strong>
          <span style={{ color: '#6b7280', fontWeight: 400 }}> {accounts.length !== 1 ? 'accounts' : 'account'}</span>
        </span>
        <span className="ldg-summary-sep"/>
        <span className="tab-count-badge tab-count-green">
          ✓ {accounts.filter(a => a.active).length} active
        </span>
        {accounts.filter(a => !a.active).length > 0 && (
          <span className="tab-count-badge tab-count-red">
            {accounts.filter(a => !a.active).length} inactive
          </span>
        )}
        <div className="ldg-summary-actions">
          <button className="coa-btn-outline" onClick={exportCsv}><Download size={14}/> Export CSV</button>
          {canWrite && <button className="coa-btn-outline" onClick={() => setShowImport(p => !p)}><Upload size={14}/> Import</button>}
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100}
            className="coa-search"
            placeholder="Search code, name or group..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select className="coa-filter-select" value={typeFilter} onChange={e => setTypeFilter(e.target.value as CoaAccountType | 'All')}>
          <option value="All">All Types</option>
          {COA_TYPES.map(t => <option key={t}>{t}</option>)}
        </select>
        <select className="coa-filter-select" value={statusFilter} onChange={e => setStatus(e.target.value as 'All' | 'Active' | 'Inactive')}>
          <option value="All">All Status</option>
          <option>Active</option>
          <option>Inactive</option>
        </select>
        {canWrite && <button className="coa-btn-primary" style={{ marginLeft: 'auto' }} onClick={openAdd}><Plus size={14}/> {tally ? 'Create Ledger' : 'Add Account'}</button>}
      </div>

      {/* Import panel */}
      {showImport && (
        <div className="coa-import-panel">
          <span className="coa-import-label-text">Step 1 — Download template:</span>
          <button className="coa-btn-outline coa-btn-sm" onClick={downloadTemplate}>
            <Download size={13}/> Template CSV
          </button>
          <span className="coa-import-sep">|</span>
          <span className="coa-import-label-text">Step 2 — Upload filled CSV:</span>
          <label className="coa-btn-outline coa-btn-sm coa-upload-label">
            <Upload size={13}/> Choose File
            <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={handleImportFile}/>
          </label>
          <button className="coa-import-close" onClick={() => setShowImport(false)} title="Close"><X size={14}/></button>
        </div>
      )}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th className="coa-th-sort" onClick={() => sort('code')}>Code{sortIcon('code')}</th>
              <th className="coa-th-sort" onClick={() => sort('name')}>{tally ? 'Ledger Name' : 'Account Name'}{sortIcon('name')}</th>
              <th className="coa-th-sort" onClick={() => sort('type')}>Type{sortIcon('type')}</th>
              <th className="coa-th-sort" onClick={() => sort('group')}>{tally ? 'Under (Group)' : 'Group'}{sortIcon('group')}</th>
              <th>Normal Bal.</th>
              <th className="coa-th-right">Opening Bal. (Rs)</th>
              <th>Status</th>
              {canWrite && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={canWrite ? 8 : 7} className="coa-empty-row">No accounts match the current filters.</td></tr>
            )}
            {paged.map(a => (
              <tr key={a.id} className={a.active ? '' : 'coa-row-inactive'}>
                <td className="coa-code">{a.code}</td>
                <td className="coa-name">
                  {a.parentCode && <span className="coa-indent">up </span>}
                  {a.name}
                  {a.description && <span className="coa-desc"> -- {a.description}</span>}
                </td>
                <td>
                  <span className="coa-type-badge" style={{ '--type-color': TYPE_COLOR[a.type] } as React.CSSProperties}>
                    {a.type}
                  </span>
                </td>
                <td><span className="coa-group-tag" title={tally ? `BOSS group: ${a.group}` : undefined}>{tally ? tallyGroup(a) : a.group}</span></td>
                <td>
                  <span className={`badge ${a.normalBalance === 'Debit' ? 'badge-info' : 'badge-warn'}`}>
                    {a.normalBalance}
                  </span>
                </td>
                <td className="coa-th-right coa-bal">
                  {a.openingBalance > 0 ? a.openingBalance.toLocaleString('en-IN') : '--'}
                </td>
                <td>
                  <span className={`badge ${a.active ? 'badge-ok' : 'badge-off'}`}>
                    {a.active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                {canWrite && (
                  <td className="coa-actions">
                    <button className="coa-icon-btn" onClick={() => openEdit(a)} title="Edit">
                      <Pencil size={13}/>
                    </button>
                    <button
                      className={`coa-toggle-switch${a.active ? ' on' : ''}`}
                      onClick={() => handleToggle(a.id)}
                      title={a.active ? 'Deactivate' : 'Activate'}
                    >
                      <span className="coa-toggle-thumb" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} account{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* Add / Edit form modal */}
      {showForm && canWrite && (
        <div className="coa-modal-overlay">
          <div className="coa-modal">
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{editId ? 'Edit Account' : 'New Account'}</h4>
              <button className="coa-modal-close" onClick={() => { setShowForm(false); setEditId(null) }}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid">
                <label>
                  Code <span className="req">*</span>
                  <input maxLength={20} className={fe.cls('code')} value={form.code} onChange={e => { setCodeAuto(false); setForm(p => ({ ...p, code: e.target.value })) }} placeholder="e.g. 1001" />
                  <FieldError msg={fe.errors.code}/>
                </label>
                <label>
                  Account Name <span className="req">*</span>
                  <input maxLength={120} className={fe.cls('name')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Cash in Hand" />
                  <FieldError msg={fe.errors.name}/>
                </label>
                {editId !== null ? (
                  /* Edit mode: Type & Group are read-only — change via Import only */
                  <>
                    <label>
                      Type
                      <div className="coa-form-readonly">
                        <span className="coa-type-badge" style={{ '--type-color': TYPE_COLOR[form.type] } as React.CSSProperties}>
                          {form.type}
                        </span>
                        <span className="coa-form-readonly-hint">Change via Import</span>
                      </div>
                    </label>
                    <label>
                      Group
                      <div className="coa-form-readonly">
                        <span className="coa-group-tag">{form.group}</span>
                        <span className="coa-form-readonly-hint">Change via Import</span>
                      </div>
                    </label>
                  </>
                ) : (
                  /* Add mode: Type & Group are selectable */
                  <>
                    <label>
                      Type <span className="req">*</span>
                      <select
                        value={form.type}
                        onChange={e => {
                          const t = e.target.value as CoaAccountType
                          setForm(p => ({ ...p, type: t, group: TYPE_GROUPS[t][0], normalBalance: (t === 'Asset' || t === 'Expense') ? 'Debit' : 'Credit', ...(editId === null && codeAuto ? { code: nextAccountCode(t) } : {}) }))
                        }}
                      >
                        {COA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </label>
                    <label>
                      Group <span className="req">*</span>
                      <select
                        className={fe.cls('group')}
                        value={form.group}
                        onChange={e => setForm(p => ({ ...p, group: e.target.value }))}
                      >
                        {groupOptions.map(g => <option key={g} value={g}>{g}</option>)}
                      </select>
                      <FieldError msg={fe.errors.group}/>
                    </label>
                  </>
                )}
                <label>
                  Normal Balance
                  <select value={form.normalBalance} onChange={e => setForm(p => ({ ...p, normalBalance: e.target.value as CoaNormalBalance }))}>
                    <option>Debit</option>
                    <option>Credit</option>
                  </select>
                </label>
                <label>
                  Opening Balance (Rs)
                  <input type="number" min="0" value={form.openingBalance} onChange={e => setForm(p => ({ ...p, openingBalance: Number(e.target.value) || 0 }))} />
                </label>
                <label>
                  Parent Account Code
                  <input maxLength={20} value={form.parentCode ?? ''} onChange={e => setForm(p => ({ ...p, parentCode: e.target.value || undefined }))} placeholder="Optional" />
                </label>
                <label className="coa-form-full">
                  Description
                  <input maxLength={2000} value={form.description ?? ''} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional notes" />
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => { setShowForm(false); setEditId(null) }}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSubmit}>{editId ? 'Update' : 'Save Account'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
