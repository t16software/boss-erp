import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, PieChart, TrendingUp, TrendingDown, AlertTriangle } from 'lucide-react'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { BudgetEntry, BudgetPeriod } from '../../types'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_ENTRIES: BudgetEntry[] = [
  { id: 1, department: 'Engineering',  category: 'Salaries',       period: 'FY2026', budgeted: 2400000, actual: 2250000, tenantId: 1 },
  { id: 2, department: 'Engineering',  category: 'Software / SaaS', period: 'FY2026', budgeted: 180000,  actual: 195000,  tenantId: 1 },
  { id: 3, department: 'Marketing',    category: 'Advertising',     period: 'FY2026', budgeted: 600000,  actual: 720000,  tenantId: 1 },
  { id: 4, department: 'Marketing',    category: 'Events',          period: 'FY2026', budgeted: 150000,  actual: 90000,   tenantId: 1 },
  { id: 5, department: 'Operations',   category: 'Logistics',       period: 'FY2026', budgeted: 350000,  actual: 340000,  tenantId: 1 },
  { id: 6, department: 'Operations',   category: 'Office Rent',     period: 'FY2026', budgeted: 480000,  actual: 480000,  tenantId: 1 },
  { id: 7, department: 'HR',           category: 'Recruitment',     period: 'FY2026', budgeted: 120000,  actual: 145000,  tenantId: 1 },
  { id: 8, department: 'HR',           category: 'Training',        period: 'FY2026', budgeted: 60000,   actual: 42000,   tenantId: 1 },
]

const PERIODS: BudgetPeriod[] = ['FY2025', 'FY2026', 'FY2027', 'Q1-2026', 'Q2-2026', 'Q3-2026', 'Q4-2026']
const DEPARTMENTS = ['Engineering', 'Marketing', 'Operations', 'HR', 'Finance', 'Sales', 'Admin']

type Tab = 'entries' | 'summary'
let _id = 900
const nextId = () => ++_id

const blank = (tenantId: number): Omit<BudgetEntry, 'id'> => ({
  department: '', category: '', period: 'FY2026', budgeted: 0, actual: 0, tenantId,
})

export default function BudgetPage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab,     setTab]     = useState<Tab>('entries')
  const [entries, setEntries] = useState<BudgetEntry[]>(SEED_ENTRIES)
  const [search,  setSearch]  = useState('')
  const [modal,   setModal]   = useState<{ open: boolean; item: Omit<BudgetEntry, 'id'> & { id?: number } } | null>(null)
  const fe = useFieldErrors(modal?.item)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const totalBudgeted = entries.reduce((s, e) => s + e.budgeted, 0)
  const totalActual   = entries.reduce((s, e) => s + e.actual,   0)
  const variance      = totalBudgeted - totalActual
  const overBudget    = [...new Set(entries.filter(e => e.actual > e.budgeted).map(e => e.department))].length

  function save(item: NonNullable<typeof modal>['item']) {
    if (!fe.validate({
      department: !item.department.trim() && 'Department is required.',
      category: !item.category.trim() && 'Category is required.',
    })) return
    if (item.id) {
      setEntries(p => p.map(e => e.id === item.id ? { ...item, id: item.id! } : e))
      onSuccess('Entry updated.')
    } else {
      setEntries(p => [...p, { ...item, id: nextId() }])
      onSuccess('Budget entry created.')
    }
    setModal(null)
  }

  function confirmDelete() {
    if (deleteConfirm === null) return
    setEntries(p => p.filter(e => e.id !== deleteConfirm))
    onSuccess('Entry deleted.')
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filtered = entries.filter(e => !q || e.department.toLowerCase().includes(q) || e.category.toLowerCase().includes(q))

  // summary: group by department
  const deptSummary = DEPARTMENTS.flatMap(dept => {
    const rows = entries.filter(e => e.department === dept)
    if (rows.length === 0) return []
    const b = rows.reduce((s, r) => s + r.budgeted, 0)
    const a = rows.reduce((s, r) => s + r.actual, 0)
    return [{ dept, budgeted: b, actual: a, variance: b - a }]
  })

  const fmt = (n: number) => '' + (n / 100000).toFixed(1) + 'L'

  const { paged, pager } = usePagedRows(filtered, 'budget line')

  return (
    <div className="module-card budget-shell">
      <div className="budget-kpi-row">
        <div className="budget-kpi"><div className="budget-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><PieChart size={16}/></div><div><div className="budget-kpi-val">{fmt(totalBudgeted)}</div><div className="budget-kpi-lbl">Total Budgeted</div></div></div>
        <div className="budget-kpi"><div className="budget-kpi-icon" style={{ background: '#f0fdf4', color: '#22c55e' }}><TrendingUp size={16}/></div><div><div className="budget-kpi-val">{fmt(totalActual)}</div><div className="budget-kpi-lbl">Total Actual</div></div></div>
        <div className="budget-kpi"><div className="budget-kpi-icon" style={{ background: variance >= 0 ? '#f0fdf4' : '#fee2e2', color: variance >= 0 ? '#22c55e' : '#ef4444' }}><TrendingDown size={16}/></div><div><div className="budget-kpi-val">{fmt(Math.abs(variance))}</div><div className="budget-kpi-lbl">Variance {variance >= 0 ? '(Under)' : '(Over)'}</div></div></div>
        <div className="budget-kpi"><div className="budget-kpi-icon" style={{ background: '#fef9c3', color: '#ca8a04' }}><AlertTriangle size={16}/></div><div><div className="budget-kpi-val">{overBudget}</div><div className="budget-kpi-lbl">Over-budget Depts</div></div></div>
      </div>

      <div className="budget-toolbar">
        <div className="budget-tabs">
          {([['entries', '📋 Budget Entries'], ['summary', '📊 Summary']] as const).map(([k, l]) => (
            <button key={k} className={`budget-tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k as Tab)}>{l}</button>
          ))}
        </div>
        <div className="budget-toolbar-right">
          <div className="budget-search">
            <Search size={13} className="budget-si"/>
            <input maxLength={100} className="budget-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="budget-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && tab === 'entries' && (
            <button className="budget-add-btn" onClick={() => setModal({ open: true, item: blank(tenantId) })}>
              <Plus size={14}/> Add Entry
            </button>
          )}
        </div>
      </div>

      {tab === 'entries' && (
        <>
        <div className="budget-table-wrap">
          <table className="budget-table">
            <thead><tr><th>Department</th><th>Category</th><th>Period</th><th>Budgeted</th><th>Actual</th><th>Variance</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {paged.map(e => {
                const v = e.budgeted - e.actual
                return (
                  <tr key={e.id}>
                    <td>{e.department}</td>
                    <td>{e.category}</td>
                    <td>{e.period}</td>
                    <td>{fmt(e.budgeted)}</td>
                    <td>{fmt(e.actual)}</td>
                    <td style={{ color: v >= 0 ? '#22c55e' : '#ef4444', fontWeight: 600 }}>{v >= 0 ? '+' : ''}{fmt(v)}</td>
                    {canWrite && (
                      <td className="budget-row-actions">
                        <button className="budget-icon-btn" onClick={() => setModal({ open: true, item: { ...e } })}><Pencil size={12}/></button>
                        <button className="budget-icon-btn danger" onClick={() => setDeleteConfirm(e.id)}><Trash2 size={12}/></button>
                      </td>
                    )}
                  </tr>
                )
              })}
              {filtered.length === 0 && <tr><td colSpan={7} className="budget-empty">No budget entries found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pager}
        </>
      )}

      {tab === 'summary' && (
        <div className="budget-table-wrap">
          <table className="budget-table">
            <thead><tr><th>Department</th><th>Budgeted</th><th>Actual</th><th>Variance</th><th>Utilisation %</th></tr></thead>
            <tbody>
              {deptSummary.map(d => {
                const util = d.budgeted > 0 ? Math.round((d.actual / d.budgeted) * 100) : 0
                return (
                  <tr key={d.dept}>
                    <td><strong>{d.dept}</strong></td>
                    <td>{fmt(d.budgeted)}</td>
                    <td>{fmt(d.actual)}</td>
                    <td style={{ color: d.variance >= 0 ? '#22c55e' : '#ef4444', fontWeight: 600 }}>{d.variance >= 0 ? '+' : ''}{fmt(d.variance)}</td>
                    <td><span className="budget-badge" style={{ background: util > 100 ? '#fee2e2' : util > 90 ? '#fef9c3' : '#f0fdf4', color: util > 100 ? '#ef4444' : util > 90 ? '#ca8a04' : '#16a34a' }}>{util}%</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal?.open && (
        <div className="budget-overlay" onClick={e => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="budget-modal">
            <div className="budget-modal-hd"><span>{modal.item.id ? 'Edit Budget Entry' : 'New Budget Entry'}</span><button className="coa-modal-close" onClick={() => setModal(null)}><X size={15}/></button></div>
            <div className="budget-modal-body">
              <div className="budget-form-grid">
                <label>Department <span className="req">*</span>
                  <select className={fe.cls('department', 'budget-input')} value={modal.item.department} onChange={e => setModal(p => p && { ...p, item: { ...p.item, department: e.target.value } })}>
                    <option value="">Select…</option>
                    {DEPARTMENTS.map(d => <option key={d}>{d}</option>)}
                  </select>
                <FieldError msg={fe.errors.department}/></label>
                <label>Category <span className="req">*</span><input maxLength={255} className={fe.cls('category', 'budget-input')} value={modal.item.category} onChange={e => setModal(p => p && { ...p, item: { ...p.item, category: e.target.value } })} /><FieldError msg={fe.errors.category}/></label>
                <label>Period
                  <select className="budget-input" value={modal.item.period} onChange={e => setModal(p => p && { ...p, item: { ...p.item, period: e.target.value as BudgetPeriod } })}>
                    {PERIODS.map(p => <option key={p}>{p}</option>)}
                  </select>
                </label>
                <label>Budgeted<input className="budget-input" type="number" min={0} value={modal.item.budgeted} onChange={e => setModal(p => p && { ...p, item: { ...p.item, budgeted: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Actual<input className="budget-input" type="number" min={0} value={modal.item.actual} onChange={e => setModal(p => p && { ...p, item: { ...p.item, actual: parseFloat(e.target.value) || 0 } })} /></label>
              </div>
            </div>
            <div className="budget-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => save(modal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm !== null && (
        <div className="budget-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="budget-modal budget-modal-sm">
            <div className="budget-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="budget-modal-body"><p style={{ color: '#475569', margin: 0 }}>Delete this budget entry?</p></div>
            <div className="budget-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="budget-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
