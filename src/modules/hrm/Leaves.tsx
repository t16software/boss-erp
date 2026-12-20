/** HRMS → Leave: requests to approve / reject / cancel, and leave entered by HR */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Check, X, Ban } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, type FieldErrorMap } from '../shared/fieldErrors'
import { Badge, CodeCell, Modal, Pagination, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import type { Balance, Employee, Leave, LeaveType } from './hrTypes'
import { usePageSize } from '../shared/tableUtils'
import SearchSelect from '../shared/SearchSelect'

type Props = { employees: Employee[]; canWrite: boolean; onChanged?: () => void; onSuccess: (m: string) => void; onError: (m: string) => void }
type Filter = 'Pending' | 'Approved' | 'all'

export default function Leaves({ employees, canWrite, onChanged, onSuccess, onError }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Leave[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('Pending')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const load = () => api.get<Leave[]>('/hrm/leaves').then(setRows).catch(e => onError(errMsg(e, 'Could not load leave'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])
  useEffect(() => setPage(1), [filter, search])

  const counts = useMemo(() => ({ Pending: rows.filter(r => r.status === 'Pending').length, Approved: rows.filter(r => r.status === 'Approved').length, all: rows.length }), [rows])
  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(r => (filter === 'all' || r.status === filter) && (!q || r.employeeName.toLowerCase().includes(q) || r.empCode.toLowerCase().includes(q) || r.typeName.toLowerCase().includes(q)))
  }, [rows, filter, search])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))

  const [decide, setDecide] = useState<{ leave: Leave; action: 'approve' | 'reject' | 'cancel' } | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async () => {
    if (!decide) return
    setBusy(true)
    try {
      await api.post(`/hrm/leaves/${decide.leave.id}/decision`, { action: decide.action, note })
      await load(); onChanged?.()
      onSuccess(`${decide.leave.employeeName}'s leave ${decide.action === 'approve' ? 'approved' : decide.action === 'reject' ? 'rejected' : 'cancelled'}`)
      setDecide(null); setNote('')
    } catch (e) { onError(errMsg(e, 'Could not update')) } finally { setBusy(false) }
  }
  const [add, setAdd] = useState(false)

  return (<>
    <div className="coa-toolbar">
      <Segmented value={filter} onChange={setFilter} options={[{ key: 'Pending', label: 'To approve', count: counts.Pending }, { key: 'Approved', label: 'Approved', count: counts.Approved }, { key: 'all', label: 'All' }]}/>
      <div className="coa-search-wrap" style={{ flex: '1 1 160px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Search employee or leave type…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setAdd(true)}><Plus size={14}/> Add Leave</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Employee</th><th>Leave</th><th>Dates</th><th style={{ textAlign: 'right' }}>Days</th><th>Reason</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : filter === 'Pending' ? 'Nothing waiting for approval.' : 'No leave records.'}</td></tr>}
          {list.slice((page - 1) * pageSize, page * pageSize).map(l => (
            <tr key={l.id}>
              <td><CodeCell code={l.empCode} name={l.employeeName}/></td>
              <td style={{ fontSize: '0.82rem' }}>{l.typeName}{!l.paid && <div style={{ fontSize: '0.7rem', color: '#be185d' }}>Unpaid</div>}</td>
              <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(l.fromDate)}{l.toDate !== l.fromDate ? ` – ${fmtDate(l.toDate)}` : ''}{l.halfDay ? ' (half day)' : ''}</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{l.days}</td>
              <td style={{ fontSize: '0.78rem', color: '#64748b', maxWidth: 220 }}>{l.reason || '—'}{l.decisionNote && <div style={{ fontStyle: 'italic' }}>“{l.decisionNote}” — {l.decidedBy}</div>}</td>
              <td style={{ textAlign: 'center' }}><Badge s={l.status}/></td>
              {canWrite && (
                <td className="coa-actions" style={{ justifyContent: 'center' }}>
                  {l.status === 'Pending' && <>
                    <button className="coa-btn-edit" style={{ color: '#047857' }} title="Approve" onClick={() => setDecide({ leave: l, action: 'approve' })}><Check size={14}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Reject" onClick={() => setDecide({ leave: l, action: 'reject' })}><X size={14}/></button>
                  </>}
                  {l.status === 'Approved' && <button className="coa-btn-edit" title="Cancel leave" onClick={() => setDecide({ leave: l, action: 'cancel' })}><Ban size={13}/></button>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun="request" onPage={setPage}/>

    {decide && (
      <Modal title={`${decide.action === 'approve' ? 'Approve' : decide.action === 'reject' ? 'Reject' : 'Cancel'} Leave`} width={460} onClose={() => !busy && setDecide(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDecide(null)} disabled={busy}>Back</button>
        <button className={decide.action === 'approve' ? 'coa-btn-primary' : 'coa-btn-danger'} disabled={busy} onClick={() => void act()}>{busy ? 'Saving…' : decide.action === 'approve' ? 'Approve' : decide.action === 'reject' ? 'Reject' : 'Cancel Leave'}</button>
      </>}>
        <p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}><b>{decide.leave.employeeName}</b> · {decide.leave.typeName} · {decide.leave.days} day(s), {fmtDate(decide.leave.fromDate)}{decide.leave.toDate !== decide.leave.fromDate ? ` – ${fmtDate(decide.leave.toDate)}` : ''}</p>
        {decide.action === 'approve' && <p className="trv-help">The days are marked as {decide.leave.paid ? 'paid leave' : 'unpaid leave (deducted from salary)'} in attendance.</p>}
        {decide.action === 'cancel' && <p className="trv-help">The days go back to normal attendance and the balance is restored.</p>}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem', color: '#475569', marginTop: 8 }}>Note to the employee (optional)<input maxLength={200} value={note} onChange={e => setNote(e.target.value)} className="coa-search" style={{ paddingLeft: 10 }}/></label>
      </Modal>
    )}
    {add && <AddLeave employees={employees} onClose={() => setAdd(false)} onSaved={async msg => { setAdd(false); await load(); onChanged?.(); onSuccess(msg) }} onError={onError}/>}
  </>)
}

/** HR enters leave for an employee (optionally approving it straight away). Also used by self-service. */
export function LeaveForm({ types, balances, value, onChange, showEmployee, employees, errors = {} }: {
  types: LeaveType[]; balances: Balance[] | null; value: LeaveFormValue; onChange: (v: LeaveFormValue) => void; showEmployee?: boolean; employees?: Employee[]; errors?: FieldErrorMap
}) {
  const cls = (k: string) => errors[k] ? 'input-error' : undefined
  const bal = balances?.find(b => b.leaveTypeId === Number(value.leaveTypeId))
  return (<>
    <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
      {showEmployee && <label className="coa-form-full">Employee <span className="req">*</span><SearchSelect className={cls('employeeId')} value={value.employeeId} placeholder="Search employee…" ariaLabel="Employee"
        onChange={v => onChange({ ...value, employeeId: String(v) })} options={(employees ?? []).filter(e => e.status !== 'Exited').map(e => ({ value: e.id, label: e.name, hint: e.empCode }))}/><FieldError msg={errors.employeeId}/></label>}
      <label className="coa-form-full">Leave Type <span className="req">*</span><select className={cls('leaveTypeId')} value={value.leaveTypeId} onChange={e => onChange({ ...value, leaveTypeId: e.target.value })}>{types.filter(t => t.active).map(t => <option key={t.id} value={t.id}>{t.name}{t.paid ? '' : ' (unpaid)'}</option>)}</select><FieldError msg={errors.leaveTypeId}/></label>
      <label>From <span className="req">*</span><input className={cls('fromDate')} type="date" value={value.fromDate} onChange={e => onChange({ ...value, fromDate: e.target.value, toDate: value.toDate < e.target.value ? e.target.value : value.toDate })}/><FieldError msg={errors.fromDate}/></label>
      <label>To <span className="req">*</span><input className={cls('toDate')} type="date" value={value.toDate} min={value.fromDate} disabled={value.halfDay} onChange={e => onChange({ ...value, toDate: e.target.value })}/><FieldError msg={errors.toDate}/></label>
      <label className="trv-check coa-form-full"><input type="checkbox" checked={value.halfDay} onChange={e => onChange({ ...value, halfDay: e.target.checked, toDate: e.target.checked ? value.fromDate : value.toDate })}/> Half day</label>
      <label className="coa-form-full">Reason<input maxLength={1000} value={value.reason} onChange={e => onChange({ ...value, reason: e.target.value })}/></label>
    </div>
    {bal && <p className="trv-help" style={{ marginTop: 8 }}>{bal.paid ? <>Balance: <b>{bal.available}</b> day(s) available{bal.pending ? ` (${bal.pending} pending)` : ''}.</> : 'Unpaid leave is deducted from salary.'} Weekly offs and holidays inside the dates are not counted.</p>}
  </>)
}
export type LeaveFormValue = { employeeId: string; leaveTypeId: string; fromDate: string; toDate: string; halfDay: boolean; reason: string }
/** Field checks for LeaveForm — pass to useFieldErrors().validate */
export const leaveChecks = (v: LeaveFormValue, needEmployee: boolean) => ({
  employeeId:  needEmployee && !v.employeeId && 'Choose the employee.',
  leaveTypeId: !v.leaveTypeId && 'Choose a leave type.',
  fromDate:    !v.fromDate && 'From date is required.',
  toDate:      !v.halfDay && (!v.toDate ? 'To date is required.' : v.toDate < v.fromDate && 'To date cannot be before From date.'),
})

function AddLeave({ employees, onClose, onSaved, onError }: { employees: Employee[]; onClose: () => void; onSaved: (m: string) => Promise<void>; onError: (m: string) => void }) {
  const [types, setTypes] = useState<LeaveType[]>([])
  const today = new Date().toISOString().slice(0, 10)
  const [v, setV] = useState<LeaveFormValue>({ employeeId: '', leaveTypeId: '', fromDate: today, toDate: today, halfDay: false, reason: '' })
  const [balances, setBalances] = useState<Balance[] | null>(null)
  const [approve, setApprove] = useState(true)
  const fe = useFieldErrors(v)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<LeaveType[]>('/hrm/leave-types').then(t => { setTypes(t); setV(x => ({ ...x, leaveTypeId: x.leaveTypeId || String(t.find(y => y.active)?.id ?? '') })) }).catch(() => {}) }, [])
  useEffect(() => { if (v.employeeId) api.get<{ balances: Balance[] }>(`/hrm/employees/${v.employeeId}/balances`).then(r => setBalances(r.balances)).catch(() => setBalances(null)); else setBalances(null) }, [v.employeeId])
  const save = async () => {
    if (!fe.validate(leaveChecks(v, true))) return
    setBusy(true)
    try { await api.post('/hrm/leaves', { ...v, employeeId: Number(v.employeeId), leaveTypeId: Number(v.leaveTypeId), approve }); await onSaved(approve ? 'Leave added and approved' : 'Leave request added') }
    catch (e) { onError(errMsg(e, 'Could not add the leave')) } finally { setBusy(false) }
  }
  return (
    <Modal title="Add Leave" width={560} onClose={() => !busy && onClose()} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : approve ? 'Add & Approve' : 'Add Request'}</button>
    </>}>
      <LeaveForm types={types} balances={balances} value={v} onChange={setV} showEmployee employees={employees} errors={fe.errors}/>
      <label className="trv-check" style={{ marginTop: 10 }}><input type="checkbox" checked={approve} onChange={e => setApprove(e.target.checked)}/> Approve now (marks attendance)</label>
    </Modal>
  )
}
