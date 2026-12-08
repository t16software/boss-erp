import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Users, DollarSign, TrendingUp, AlertCircle } from 'lucide-react'
import type { PayRun, Payslip, PayrollStatus } from '../../types'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_PAY_RUNS: PayRun[] = [
  { id: 1, month: 'January',  year: 2026, employees: 48, grossSalary: 4200000, deductions: 840000, netSalary: 3360000, status: 'Paid',       tenantId: 1 },
  { id: 2, month: 'February', year: 2026, employees: 48, grossSalary: 4200000, deductions: 840000, netSalary: 3360000, status: 'Paid',       tenantId: 1 },
  { id: 3, month: 'March',    year: 2026, employees: 50, grossSalary: 4350000, deductions: 870000, netSalary: 3480000, status: 'Paid',       tenantId: 1 },
  { id: 4, month: 'April',    year: 2026, employees: 50, grossSalary: 4350000, deductions: 870000, netSalary: 3480000, status: 'Processing', tenantId: 1 },
]

const SEED_PAYSLIPS: Payslip[] = [
  { id: 1, payRunId: 3, employeeName: 'Ravi Kumar',   department: 'Engineering', gross: 95000, tds: 9500, pf: 11400, esi: 1662, net: 72438, tenantId: 1 },
  { id: 2, payRunId: 3, employeeName: 'Priya Nair',   department: 'HR',          gross: 75000, tds: 6000, pf: 9000,  esi: 1312, net: 58688, tenantId: 1 },
  { id: 3, payRunId: 3, employeeName: 'Arjun Singh',  department: 'Finance',     gross: 80000, tds: 7200, pf: 9600,  esi: 1400, net: 61800, tenantId: 1 },
  { id: 4, payRunId: 3, employeeName: 'Meena Reddy',  department: 'Sales',       gross: 65000, tds: 4500, pf: 7800,  esi: 1137, net: 51563, tenantId: 1 },
  { id: 5, payRunId: 3, employeeName: 'Suresh Patel', department: 'Engineering', gross: 88000, tds: 8400, pf: 10560, esi: 1540, net: 67500, tenantId: 1 },
]

const PAYROLL_STATUSES: PayrollStatus[] = ['Draft', 'Processing', 'Paid', 'Held']
const STATUS_COLORS: Record<PayrollStatus, string> = {
  Draft: '#94a3b8', Processing: '#3b82f6', Paid: '#22c55e', Held: '#ef4444',
}

type Tab = 'runs' | 'payslips'
let _id = 600
const nextId = () => ++_id

const blankRun    = (tenantId: number): Omit<PayRun,    'id'> => ({ month: 'January', year: 2026, employees: 0, grossSalary: 0, deductions: 0, netSalary: 0, status: 'Draft', tenantId })
const blankSlip   = (tenantId: number): Omit<Payslip,   'id'> => ({ payRunId: 0, employeeName: '', department: '', gross: 0, tds: 0, pf: 0, esi: 0, net: 0, tenantId })

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']

function fmtCur(n: number) {
  if (n >= 100000) return '' + (n / 100000).toFixed(1) + 'L'
  if (n >= 1000)   return '' + (n / 1000).toFixed(1) + 'K'
  return '' + n.toLocaleString('en-IN')
}

export default function PayrollPage({ canWrite, tenantId, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('runs')
  const [payRuns, setPayRuns]   = useState<PayRun[]>(SEED_PAY_RUNS)
  const [payslips, setPayslips] = useState<Payslip[]>(SEED_PAYSLIPS)
  const [search, setSearch]     = useState('')

  const [runModal,  setRunModal]  = useState<{ open: boolean; item: Omit<PayRun,  'id'> & { id?: number } } | null>(null)
  const [slipModal, setSlipModal] = useState<{ open: boolean; item: Omit<Payslip, 'id'> & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const totalEmps    = payRuns[payRuns.length - 1]?.employees ?? 0
  const totalGross   = payRuns.reduce((s, r) => s + r.grossSalary, 0)
  const totalNet     = payRuns.reduce((s, r) => s + r.netSalary, 0)
  const pendingRuns  = payRuns.filter(r => r.status === 'Draft' || r.status === 'Processing').length

  function saveRun(item: NonNullable<typeof runModal>['item']) {
    if (!item.month.trim()) { onError('Month is required.'); return }
    if (item.id) {
      setPayRuns(p => p.map(r => r.id === item.id ? { ...item, id: item.id! } : r))
      onSuccess('Pay run updated.')
    } else {
      setPayRuns(p => [...p, { ...item, id: nextId() }])
      onSuccess('Pay run created.')
    }
    setRunModal(null)
  }

  function saveSlip(item: NonNullable<typeof slipModal>['item']) {
    if (!item.employeeName.trim()) { onError('Employee name is required.'); return }
    if (item.id) {
      setPayslips(p => p.map(s => s.id === item.id ? { ...item, id: item.id! } : s))
      onSuccess('Payslip updated.')
    } else {
      setPayslips(p => [...p, { ...item, id: nextId() }])
      onSuccess('Payslip created.')
    }
    setSlipModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'runs')     { setPayRuns(p => p.filter(r => r.id !== id));  onSuccess('Pay run deleted.') }
    if (type === 'payslips') { setPayslips(p => p.filter(s => s.id !== id)); onSuccess('Payslip deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredRuns   = payRuns.filter(r => !q || r.month.toLowerCase().includes(q) || String(r.year).includes(q))
  const filteredSlips  = payslips.filter(s => !q || s.employeeName.toLowerCase().includes(q) || s.department.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'runs',     label: '💳 Pay Runs' },
    { key: 'payslips', label: '📋 Payslips' },
  ]

  return (
    <div className="module-card payroll-shell">
      <div className="payroll-kpi-row">
        <div className="payroll-kpi"><div className="payroll-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Users size={16}/></div><div><div className="payroll-kpi-val">{totalEmps}</div><div className="payroll-kpi-lbl">Employees</div></div></div>
        <div className="payroll-kpi"><div className="payroll-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><DollarSign size={16}/></div><div><div className="payroll-kpi-val">{fmtCur(totalGross)}</div><div className="payroll-kpi-lbl">Total Gross</div></div></div>
        <div className="payroll-kpi"><div className="payroll-kpi-icon" style={{ background: '#f3e8ff', color: '#8b5cf6' }}><TrendingUp size={16}/></div><div><div className="payroll-kpi-val">{fmtCur(totalNet)}</div><div className="payroll-kpi-lbl">Total Net</div></div></div>
        <div className="payroll-kpi"><div className="payroll-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><AlertCircle size={16}/></div><div><div className="payroll-kpi-val">{pendingRuns}</div><div className="payroll-kpi-lbl">Pending Runs</div></div></div>
      </div>

      <div className="payroll-toolbar">
        <div className="payroll-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`payroll-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="payroll-toolbar-right">
          <div className="payroll-search">
            <Search size={13} className="payroll-si"/>
            <input className="payroll-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="payroll-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="payroll-add-btn" onClick={() => {
              if (tab === 'runs')     setRunModal({ open: true, item: blankRun(tenantId) })
              if (tab === 'payslips') setSlipModal({ open: true, item: blankSlip(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'runs' ? 'Pay Run' : 'Payslip'}
            </button>
          )}
        </div>
      </div>

      {tab === 'runs' && (
        <div className="payroll-table-wrap">
          <table className="payroll-table">
            <thead><tr><th>Month/Year</th><th>Employees</th><th>Gross</th><th>Deductions</th><th>Net</th><th>Status</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredRuns.map(r => (
                <tr key={r.id}>
                  <td><strong>{r.month} {r.year}</strong></td>
                  <td>{r.employees}</td>
                  <td>{fmtCur(r.grossSalary)}</td>
                  <td>{fmtCur(r.deductions)}</td>
                  <td><strong>{fmtCur(r.netSalary)}</strong></td>
                  <td><span className="payroll-badge" style={{ background: STATUS_COLORS[r.status] + '20', color: STATUS_COLORS[r.status] }}>{r.status}</span></td>
                  {canWrite && (
                    <td className="payroll-row-actions">
                      <button className="payroll-icon-btn" onClick={() => setRunModal({ open: true, item: { ...r } })}><Pencil size={12}/></button>
                      <button className="payroll-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'runs', id: r.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredRuns.length === 0 && <tr><td colSpan={7} className="payroll-empty">No pay runs found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'payslips' && (
        <div className="payroll-table-wrap">
          <table className="payroll-table">
            <thead><tr><th>Employee</th><th>Department</th><th>Gross</th><th>TDS</th><th>PF</th><th>ESI</th><th>Net</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredSlips.map(s => (
                <tr key={s.id}>
                  <td><strong>{s.employeeName}</strong></td>
                  <td>{s.department}</td>
                  <td>{fmtCur(s.gross)}</td>
                  <td>{fmtCur(s.tds)}</td>
                  <td>{fmtCur(s.pf)}</td>
                  <td>{fmtCur(s.esi)}</td>
                  <td><strong>{fmtCur(s.net)}</strong></td>
                  {canWrite && (
                    <td className="payroll-row-actions">
                      <button className="payroll-icon-btn" onClick={() => setSlipModal({ open: true, item: { ...s } })}><Pencil size={12}/></button>
                      <button className="payroll-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'payslips', id: s.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredSlips.length === 0 && <tr><td colSpan={8} className="payroll-empty">No payslips found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {runModal?.open && (
        <div className="payroll-overlay" onClick={e => { if (e.target === e.currentTarget) setRunModal(null) }}>
          <div className="payroll-modal">
            <div className="payroll-modal-hd"><span>{runModal.item.id ? 'Edit Pay Run' : 'New Pay Run'}</span><button className="coa-modal-close" onClick={() => setRunModal(null)}><X size={15}/></button></div>
            <div className="payroll-modal-body">
              <div className="payroll-form-grid">
                <label>Month
                  <select className="payroll-input" value={runModal.item.month} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, month: e.target.value } })}>
                    {MONTHS.map(m => <option key={m}>{m}</option>)}
                  </select>
                </label>
                <label>Year<input className="payroll-input" type="number" value={runModal.item.year} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, year: parseInt(e.target.value) || 2026 } })} /></label>
                <label>Employees<input className="payroll-input" type="number" min={0} value={runModal.item.employees} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, employees: parseInt(e.target.value) || 0 } })} /></label>
                <label>Gross Salary<input className="payroll-input" type="number" min={0} value={runModal.item.grossSalary} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, grossSalary: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Deductions<input className="payroll-input" type="number" min={0} value={runModal.item.deductions} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, deductions: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Net Salary<input className="payroll-input" type="number" min={0} value={runModal.item.netSalary} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, netSalary: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Status
                  <select className="payroll-input" value={runModal.item.status} onChange={e => setRunModal(p => p && { ...p, item: { ...p.item, status: e.target.value as PayrollStatus } })}>
                    {PAYROLL_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            </div>
            <div className="payroll-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setRunModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveRun(runModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {slipModal?.open && (
        <div className="payroll-overlay" onClick={e => { if (e.target === e.currentTarget) setSlipModal(null) }}>
          <div className="payroll-modal">
            <div className="payroll-modal-hd"><span>{slipModal.item.id ? 'Edit Payslip' : 'New Payslip'}</span><button className="coa-modal-close" onClick={() => setSlipModal(null)}><X size={15}/></button></div>
            <div className="payroll-modal-body">
              <div className="payroll-form-grid">
                <label>Employee Name *<input className="payroll-input" value={slipModal.item.employeeName} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, employeeName: e.target.value } })} /></label>
                <label>Department<input className="payroll-input" value={slipModal.item.department} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, department: e.target.value } })} /></label>
                <label>Pay Run ID<input className="payroll-input" type="number" value={slipModal.item.payRunId} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, payRunId: parseInt(e.target.value) || 0 } })} /></label>
                <label>Gross<input className="payroll-input" type="number" min={0} value={slipModal.item.gross} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, gross: parseFloat(e.target.value) || 0 } })} /></label>
                <label>TDS<input className="payroll-input" type="number" min={0} value={slipModal.item.tds} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, tds: parseFloat(e.target.value) || 0 } })} /></label>
                <label>PF<input className="payroll-input" type="number" min={0} value={slipModal.item.pf} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, pf: parseFloat(e.target.value) || 0 } })} /></label>
                <label>ESI<input className="payroll-input" type="number" min={0} value={slipModal.item.esi} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, esi: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Net<input className="payroll-input" type="number" min={0} value={slipModal.item.net} onChange={e => setSlipModal(p => p && { ...p, item: { ...p.item, net: parseFloat(e.target.value) || 0 } })} /></label>
              </div>
            </div>
            <div className="payroll-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setSlipModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveSlip(slipModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="payroll-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="payroll-modal payroll-modal-sm">
            <div className="payroll-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="payroll-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this record?</p></div>
            <div className="payroll-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="payroll-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
