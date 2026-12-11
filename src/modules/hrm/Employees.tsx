/** HRMS → Employees: list, and the employee window (details · salary · documents · leave balance) */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Upload, Download, FileText, Link2 } from 'lucide-react'
import { api, downloadFile } from '../../services/api'
import { Badge, CodeCell, INR, Modal, Pagination, PAGE_SIZE, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import type { Balance, Employee, LeaveType, Salary } from './hrTypes'
import { num } from './hrTypes'

type Dept = { id: number; code: string; name: string; active: boolean }
type LinkUser = { id: number; name: string; email: string; role: string; employeeId: number | null }
type Doc = { id: number; name: string; docType: string; mime: string; size: number; uploadedBy: string; createdAt: string }

const STATES = ['Andhra Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Odisha', 'Punjab', 'Rajasthan', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Puducherry', 'Other']
const today = () => new Date().toISOString().slice(0, 10)
const blank = {
  empCode: '', name: '', email: '', phone: '', gender: '', dob: '', doj: today(), exitDate: '', status: 'Active', departmentId: '', designation: '', employmentType: 'Full-time',
  branchCode: '', workState: '', managerId: '', userId: '', pan: '', aadhaarLast4: '', uan: '', esiNo: '', bankName: '', accountHolder: '', accountNo: '', ifsc: '',
  taxRegime: 'new', declaredDeductions: '', pfApplicable: true, esiApplicable: true, ptApplicable: true, address: '', emergencyContact: '', notes: '',
  salary: { basic: '', hra: '', conveyance: '', special: '', otherAllowance: '' },
}
type Form = typeof blank
const fromEmployee = (e: Employee): Form => ({
  ...blank, empCode: e.empCode, name: e.name, email: e.email, phone: e.phone, gender: e.gender, dob: e.dob?.slice(0, 10) ?? '', doj: e.doj.slice(0, 10), exitDate: e.exitDate?.slice(0, 10) ?? '',
  status: e.status, departmentId: e.departmentId ? String(e.departmentId) : '', designation: e.designation, employmentType: e.employmentType, branchCode: e.branchCode, workState: e.workState,
  managerId: e.managerId ? String(e.managerId) : '', userId: e.userId ? String(e.userId) : '', pan: e.pan, aadhaarLast4: e.aadhaarLast4, uan: e.uan, esiNo: e.esiNo,
  bankName: e.bankName, accountHolder: e.accountHolder, accountNo: e.accountNo, ifsc: e.ifsc, taxRegime: e.taxRegime, declaredDeductions: num(e.declaredDeductions) ? String(num(e.declaredDeductions)) : '',
  pfApplicable: e.pfApplicable, esiApplicable: e.esiApplicable, ptApplicable: e.ptApplicable, address: e.address, emergencyContact: e.emergencyContact, notes: e.notes,
})

type Props = { employees: Employee[]; loading: boolean; canWrite: boolean; reload: () => Promise<unknown>; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function Employees({ employees, loading, canWrite, reload, onSuccess, onError }: Props) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('Current')
  const [dept, setDept] = useState('')
  const [page, setPage] = useState(1)
  const [depts, setDepts] = useState<Dept[]>([])
  const [users, setUsers] = useState<LinkUser[]>([])
  useEffect(() => {
    api.get<Dept[]>('/departments').then(setDepts).catch(() => {})
    api.get<LinkUser[]>('/hrm/linkable-users').then(setUsers).catch(() => {})
  }, [])
  useEffect(() => setPage(1), [search, status, dept])

  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees.filter(e => (status === 'All' || (status === 'Current' ? e.status !== 'Exited' : e.status === status))
      && (!dept || String(e.departmentId) === dept)
      && (!q || [e.empCode, e.name, e.email, e.phone, e.designation, e.departmentName].some(v => (v ?? '').toLowerCase().includes(q))))
  }, [employees, search, status, dept])
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))

  const [open, setOpen] = useState<{ emp: Employee | null } | null>(null)
  const [del, setDel] = useState<Employee | null>(null)
  const remove = async (e: Employee) => {
    try { await api.delete(`/hrm/employees/${e.id}`); await reload(); onSuccess(`${e.name} removed`) } catch (err) { onError(errMsg(err, 'Could not delete')) } finally { setDel(null) }
  }

  return (<>
    <div className="coa-toolbar">
      <div className="coa-search-wrap" style={{ flex: '1 1 200px', minWidth: 160 }}>
        <Search size={14} className="coa-search-icon"/>
        <input className="coa-search" placeholder="Search name, code, phone, designation…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <select className="coa-filter-select" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="Current">Current staff</option><option>Active</option><option>On Notice</option><option>Exited</option><option value="All">Everyone</option>
      </select>
      <select className="coa-filter-select" value={dept} onChange={e => setDept(e.target.value)}>
        <option value="">All departments</option>{depts.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setOpen({ emp: null })}><Plus size={14}/> Add Employee</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Employee</th><th>Role</th><th>Joined</th><th style={{ textAlign: 'right' }}>Monthly Gross</th><th style={{ textAlign: 'center' }}>Self-service</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : employees.length ? 'No employees match.' : 'No employees yet — add your first employee with their salary.'}</td></tr>}
          {list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(e => (
            <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => setOpen({ emp: e })}>
              <td><CodeCell code={e.empCode} name={e.name}/></td>
              <td style={{ fontSize: '0.8rem' }}>{e.designation || '—'}<div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{e.departmentName ?? ''}{e.departmentName && e.employmentType !== 'Full-time' ? ' · ' : ''}{e.employmentType !== 'Full-time' ? e.employmentType : ''}</div></td>
              <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(e.doj)}</td>
              <td style={{ textAlign: 'right', fontWeight: 600 }}>{num(e.monthlyGross) ? INR(e.monthlyGross) : <span style={{ color: '#b45309', fontWeight: 500, fontSize: '0.76rem' }}>No salary set</span>}</td>
              <td style={{ textAlign: 'center', fontSize: '0.74rem', color: e.userEmail ? '#047857' : '#94a3b8' }}>{e.userEmail ? <span title={e.userEmail}><Link2 size={12} style={{ verticalAlign: -2 }}/> Linked</span> : '—'}</td>
              <td style={{ textAlign: 'center' }}><Badge s={e.status}/></td>
              <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={ev => ev.stopPropagation()}>
                <button className="coa-btn-edit" title="Open" onClick={() => setOpen({ emp: e })}><Pencil size={13}/></button>
                {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDel(e)}><Trash2 size={13}/></button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination page={page} total={totalPages} count={list.length} noun="employee" onPage={setPage}/>

    {open && <EmployeeWindow emp={open.emp} employees={employees} depts={depts} users={users} canWrite={canWrite} onClose={() => setOpen(null)}
      onSaved={async (msg, keepOpen) => { await reload(); api.get<LinkUser[]>('/hrm/linkable-users').then(setUsers).catch(() => {}); onSuccess(msg); if (!keepOpen) setOpen(null) }}
      onSuccess={onSuccess} onError={onError}/>}
    {del && (
      <Modal title="Delete Employee" width={420} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void remove(del)}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{del.name}</strong> and their attendance, leave and documents? Someone who has been paid can't be deleted — set them to <b>Exited</b> instead.</p></Modal>
    )}
  </>)
}

// ── Employee window ─────────────────────────────────────────────────────────────
function EmployeeWindow({ emp, employees, depts, users, canWrite, onClose, onSaved, onSuccess, onError }: {
  emp: Employee | null; employees: Employee[]; depts: Dept[]; users: LinkUser[]; canWrite: boolean
  onClose: () => void; onSaved: (msg: string, keepOpen?: boolean) => Promise<void>; onSuccess: (m: string) => void; onError: (m: string) => void
}) {
  const [section, setSection] = useState<'details' | 'salary' | 'documents' | 'leave'>('details')
  const [form, setForm] = useState<Form>(emp ? fromEmployee(emp) : { ...blank, salary: { ...blank.salary } })
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }))
  const ro = !canWrite

  const save = async () => {
    if (!form.name.trim()) { onError('Employee name is required'); return }
    if (!emp && !(Number(form.salary.basic) > 0)) { onError('Enter the monthly Basic salary (you can change it later under Salary)'); return }
    setSaving(true)
    try {
      const body = { ...form, departmentId: form.departmentId || null, managerId: form.managerId || null, userId: form.userId || null, declaredDeductions: Number(form.declaredDeductions) || 0,
        dob: form.dob || null, exitDate: form.exitDate || null, salary: emp ? undefined : form.salary }
      const saved = emp ? await api.put<Employee>(`/hrm/employees/${emp.id}`, body) : await api.post<Employee>('/hrm/employees', body)
      await onSaved(emp ? `${saved.name} updated` : `${saved.name} added as ${saved.empCode}`)
    } catch (e) { onError(errMsg(e, 'Could not save')) } finally { setSaving(false) }
  }

  const gross = ['basic', 'hra', 'conveyance', 'special', 'otherAllowance'].reduce((s, k) => s + (Number((form.salary as Record<string, string>)[k]) || 0), 0)
  const sections = emp ? [{ key: 'details' as const, label: 'Details' }, { key: 'salary' as const, label: 'Salary' }, { key: 'documents' as const, label: 'Documents' }, { key: 'leave' as const, label: 'Leave balance' }] : []

  return (
    <Modal title={emp ? `${emp.name} · ${emp.empCode}` : 'Add Employee'} width={860} expandable onClose={() => !saving && onClose()} footer={section === 'details' ? <>
      <button className="coa-btn-outline" onClick={onClose} disabled={saving}>{canWrite ? 'Cancel' : 'Close'}</button>
      {canWrite && <button className="coa-btn-primary" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : emp ? 'Save Changes' : 'Add Employee'}</button>}
    </> : <button className="coa-btn-outline" onClick={onClose}>Close</button>}>
      {emp && <div style={{ marginBottom: 12 }}><Segmented value={section} options={sections} onChange={setSection}/></div>}

      {section === 'details' && (<fieldset disabled={ro} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="hr-sec">Personal</div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label>Full Name <span className="req">*</span><input value={form.name} onChange={e => set('name', e.target.value)}/></label>
          <label>Email<input type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="for payslips"/></label>
          <label>Mobile<input value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="+91 …"/></label>
          <label>Gender<select value={form.gender} onChange={e => set('gender', e.target.value)}><option value="">—</option><option>Female</option><option>Male</option><option>Other</option></select></label>
          <label>Date of Birth<input type="date" value={form.dob} onChange={e => set('dob', e.target.value)}/></label>
          <label>Emergency Contact<input value={form.emergencyContact} onChange={e => set('emergencyContact', e.target.value)} placeholder="Name · phone"/></label>
          <label className="coa-form-full">Address<input value={form.address} onChange={e => set('address', e.target.value)}/></label>
        </div>
        <div className="hr-sec">Job</div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          {!emp && <label>Employee Code<input value={form.empCode} onChange={e => set('empCode', e.target.value)} placeholder="auto (EMP-0001)"/></label>}
          <label>Designation<input value={form.designation} onChange={e => set('designation', e.target.value)}/></label>
          <label>Department<select value={form.departmentId} onChange={e => set('departmentId', e.target.value)}><option value="">—</option>{depts.filter(d => d.active || String(d.id) === form.departmentId).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Employment Type<select value={form.employmentType} onChange={e => set('employmentType', e.target.value)}>{['Full-time', 'Part-time', 'Contract', 'Intern'].map(t => <option key={t}>{t}</option>)}</select></label>
          <label>Reports To<select value={form.managerId} onChange={e => set('managerId', e.target.value)}><option value="">—</option>{employees.filter(x => x.id !== emp?.id && x.status !== 'Exited').map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Date of Joining <span className="req">*</span><input type="date" value={form.doj} onChange={e => set('doj', e.target.value)}/></label>
          <label>Status<select value={form.status} onChange={e => set('status', e.target.value)}><option>Active</option><option>On Notice</option><option>Exited</option></select></label>
          {form.status !== 'Active' && <label>{form.status === 'Exited' ? 'Exit Date' : 'Last Working Day'}<input type="date" value={form.exitDate} min={form.doj} onChange={e => set('exitDate', e.target.value)}/></label>}
          <label>Work State (for PT)<select value={form.workState} onChange={e => set('workState', e.target.value)}><option value="">—</option>{STATES.map(s => <option key={s}>{s}</option>)}</select></label>
          <label>Self-service Login<select value={form.userId} onChange={e => set('userId', e.target.value)}><option value="">Not linked</option>{users.filter(u => !u.employeeId || u.employeeId === emp?.id).map(u => <option key={u.id} value={u.id}>{u.name} · {u.email}</option>)}</select></label>
        </div>
        <div className="hr-sec">Statutory & Bank</div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <label>PAN<input value={form.pan} maxLength={10} onChange={e => set('pan', e.target.value.toUpperCase())} placeholder="ABCDE1234F"/></label>
          <label>Aadhaar (last 4 digits)<input value={form.aadhaarLast4} maxLength={4} inputMode="numeric" onChange={e => set('aadhaarLast4', e.target.value.replace(/\D/g, ''))}/></label>
          <label>UAN (PF)<input value={form.uan} maxLength={12} inputMode="numeric" onChange={e => set('uan', e.target.value.replace(/\D/g, ''))}/></label>
          <label>ESI IP Number<input value={form.esiNo} maxLength={17} onChange={e => set('esiNo', e.target.value)}/></label>
          <label>Bank Name<input value={form.bankName} onChange={e => set('bankName', e.target.value)}/></label>
          <label>Account Number<input value={form.accountNo} inputMode="numeric" onChange={e => set('accountNo', e.target.value.replace(/\s/g, ''))}/></label>
          <label>IFSC<input value={form.ifsc} maxLength={11} onChange={e => set('ifsc', e.target.value.toUpperCase())} placeholder="SBIN0001234"/></label>
          <label>Account Holder<input value={form.accountHolder} onChange={e => set('accountHolder', e.target.value)} placeholder={form.name || 'as in the bank'}/></label>
          <label>Tax Regime<select value={form.taxRegime} onChange={e => set('taxRegime', e.target.value)}><option value="new">New regime (default)</option><option value="old">Old regime</option></select></label>
          {form.taxRegime === 'old' && <label>Declared Deductions (₹ / year)<input type="number" min={0} value={form.declaredDeductions} onChange={e => set('declaredDeductions', e.target.value)} placeholder="80C, 80D, HRA exemption…"/></label>}
          <div className="coa-form-full" style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <label className="trv-check"><input type="checkbox" checked={form.pfApplicable} onChange={e => set('pfApplicable', e.target.checked)}/> PF applies</label>
            <label className="trv-check"><input type="checkbox" checked={form.esiApplicable} onChange={e => set('esiApplicable', e.target.checked)}/> ESI applies (when gross is within the limit)</label>
            <label className="trv-check"><input type="checkbox" checked={form.ptApplicable} onChange={e => set('ptApplicable', e.target.checked)}/> Professional Tax applies</label>
          </div>
        </div>
        {!emp && (<>
          <div className="hr-sec">Monthly Salary</div>
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(5,1fr)' }}>
            {([['basic', 'Basic *'], ['hra', 'HRA'], ['conveyance', 'Conveyance'], ['special', 'Special Allowance'], ['otherAllowance', 'Other Allowance']] as const).map(([k, l]) => (
              <label key={k}>{l}<input type="number" min={0} value={form.salary[k]} onChange={e => setForm(f => ({ ...f, salary: { ...f.salary, [k]: e.target.value } }))}/></label>
            ))}
          </div>
          {gross > 0 && <p className="trv-help" style={{ marginTop: 8 }}>Monthly gross <b>{INR(gross)}</b> · yearly {INR(gross * 12)}. PF, ESI, PT and TDS are worked out on each payslip.</p>}
        </>)}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12, fontSize: '0.78rem', color: '#475569' }}>Notes<textarea rows={2} value={form.notes} onChange={e => set('notes', e.target.value)}/></label>
      </fieldset>)}

      {section === 'salary' && emp && <SalaryHistory emp={emp} canWrite={canWrite} onSaved={msg => onSaved(msg, true)} onError={onError}/>}
      {section === 'documents' && emp && <Documents emp={emp} canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {section === 'leave' && emp && <LeaveBalance emp={emp} canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </Modal>
  )
}

function SalaryHistory({ emp, canWrite, onSaved, onError }: { emp: Employee; canWrite: boolean; onSaved: (m: string) => Promise<void>; onError: (m: string) => void }) {
  const [rows, setRows] = useState<Salary[]>([])
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const load = () => api.get<{ salaries: Salary[] }>(`/hrm/employees/${emp.id}`).then(r => setRows(r.salaries)).catch(e => onError(errMsg(e, 'Could not load salaries')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [emp.id])
  const total = (s: Record<string, unknown>) => ['basic', 'hra', 'conveyance', 'special', 'otherAllowance'].reduce((a, k) => a + num(s[k]), 0)
  const save = async () => {
    if (!form) return
    try { await api.post(`/hrm/employees/${emp.id}/salaries`, { ...form }); setForm(null); await load(); await onSaved('Salary saved') } catch (e) { onError(errMsg(e, 'Could not save the salary')) }
  }
  const remove = async (s: Salary) => { try { await api.delete(`/hrm/salaries/${s.id}`); await load(); await onSaved('Salary removed') } catch (e) { onError(errMsg(e, 'Could not remove')) } }
  const latest = rows[0]
  return (<>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
      <p className="trv-help">Each change starts from a date; payroll uses the structure in force on the last day of the month.</p>
      {canWrite && !form && <button className="coa-btn-primary" onClick={() => setForm({ effectiveFrom: new Date().toISOString().slice(0, 8) + '01', basic: latest?.basic ?? '', hra: latest?.hra ?? '', conveyance: latest?.conveyance ?? '', special: latest?.special ?? '', otherAllowance: latest?.otherAllowance ?? '', notes: '' })}><Plus size={14}/> Revise Salary</button>}
    </div>
    {form && (
      <div className="hr-box">
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(6,1fr)' }}>
          <label>Effective From<input type="date" value={form.effectiveFrom} onChange={e => setForm({ ...form, effectiveFrom: e.target.value })}/></label>
          {([['basic', 'Basic'], ['hra', 'HRA'], ['conveyance', 'Conveyance'], ['special', 'Special'], ['otherAllowance', 'Other']] as const).map(([k, l]) => (
            <label key={k}>{l}<input type="number" min={0} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })}/></label>
          ))}
          <label className="coa-form-full">Note<input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="e.g. Annual increment 10%"/></label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
          <span className="trv-help">Monthly gross <b>{INR(total(form))}</b>{latest ? ` (was ${INR(total(latest))})` : ''}</span>
          <span style={{ display: 'flex', gap: 8 }}><button className="coa-btn-outline" onClick={() => setForm(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void save()}>Save Salary</button></span>
        </div>
      </div>
    )}
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>From</th><th style={{ textAlign: 'right' }}>Basic</th><th style={{ textAlign: 'right' }}>HRA</th><th style={{ textAlign: 'right' }}>Conveyance</th><th style={{ textAlign: 'right' }}>Special</th><th style={{ textAlign: 'right' }}>Other</th><th style={{ textAlign: 'right' }}>Gross</th>{canWrite && <th/>}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={8} className="coa-empty-row">No salary yet — add one so this employee is paid.</td></tr>}
          {rows.map(s => (
            <tr key={s.id}><td>{fmtDate(s.effectiveFrom)}{s.notes && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{s.notes}</div>}</td>
              {(['basic', 'hra', 'conveyance', 'special', 'otherAllowance'] as const).map(k => <td key={k} style={{ textAlign: 'right' }}>{num(s[k]) ? INR(s[k]) : '—'}</td>)}
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{INR(total(s))}</td>
              {canWrite && <td><button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Remove" onClick={() => void remove(s)}><Trash2 size={13}/></button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>)
}

function Documents({ emp, canWrite, onSuccess, onError }: { emp: Employee; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [type, setType] = useState('ID Proof')
  const [busy, setBusy] = useState(false)
  const load = () => api.get<Doc[]>(`/hrm/employees/${emp.id}/documents`).then(setDocs).catch(e => onError(errMsg(e, 'Could not load documents')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [emp.id])
  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { onError('Files can be up to 5 MB'); return }
    setBusy(true)
    try {
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(new Error('Could not read the file')); r.readAsDataURL(file) })
      await api.post(`/hrm/employees/${emp.id}/documents`, { name: file.name, mime: file.type, docType: type, data })
      await load(); onSuccess(`${file.name} uploaded`)
    } catch (e) { onError(errMsg(e, 'Upload failed')) } finally { setBusy(false) }
  }
  const remove = async (d: Doc) => { try { await api.delete(`/hrm/documents/${d.id}`); await load() } catch (e) { onError(errMsg(e, 'Could not delete')) } }
  return (<>
    {canWrite && (
      <div className="coa-toolbar">
        <select className="coa-filter-select" value={type} onChange={e => setType(e.target.value)}>{['ID Proof', 'Address Proof', 'Offer Letter', 'Appointment Letter', 'Education', 'Experience', 'Bank Proof', 'Other'].map(t => <option key={t}>{t}</option>)}</select>
        <label className="coa-btn-primary" style={{ cursor: busy ? 'wait' : 'pointer' }}>
          <Upload size={14}/> {busy ? 'Uploading…' : 'Upload File'}
          <input type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" disabled={busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }}/>
        </label>
        <span className="trv-help">PDF, image or Word · up to 5 MB</span>
      </div>
    )}
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Document</th><th>Type</th><th>Added</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
        <tbody>
          {docs.length === 0 && <tr><td colSpan={4} className="coa-empty-row">No documents yet.</td></tr>}
          {docs.map(d => (
            <tr key={d.id}><td><FileText size={13} style={{ verticalAlign: -2, color: '#64748b' }}/> {d.name} <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>· {Math.max(1, Math.round(d.size / 1024))} KB</span></td>
              <td style={{ fontSize: '0.8rem' }}>{d.docType}</td><td style={{ fontSize: '0.78rem', color: '#64748b' }}>{fmtDate(d.createdAt)} · {d.uploadedBy}</td>
              <td className="coa-actions" style={{ justifyContent: 'center' }}>
                <button className="coa-btn-edit" title="Download" onClick={() => void downloadFile(`/hrm/documents/${d.id}/file`, d.name).catch(e => onError(errMsg(e, 'Download failed')))}><Download size={13}/></button>
                {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => void remove(d)}><Trash2 size={13}/></button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>)
}

function LeaveBalance({ emp, canWrite, onSuccess, onError }: { emp: Employee; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [data, setData] = useState<{ year: number; balances: Balance[] } | null>(null)
  const [year, setYear] = useState<number | null>(null)
  const [types, setTypes] = useState<LeaveType[]>([])
  const [adj, setAdj] = useState<{ leaveTypeId: string; days: string; note: string } | null>(null)
  const load = (y?: number | null) => api.get<{ year: number; balances: Balance[] }>(`/hrm/employees/${emp.id}/balances${y ? `?year=${y}` : ''}`).then(d => { setData(d); setYear(d.year) }).catch(e => onError(errMsg(e, 'Could not load balances')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); api.get<LeaveType[]>('/hrm/leave-types').then(t => setTypes(t.filter(x => x.active && x.paid))).catch(() => {}) }, [emp.id])
  const saveAdj = async () => {
    if (!adj || !data) return
    try { await api.post(`/hrm/employees/${emp.id}/leave-adjustments`, { leaveTypeId: Number(adj.leaveTypeId), days: Number(adj.days), year: data.year, note: adj.note }); setAdj(null); await load(year); onSuccess('Balance adjusted') }
    catch (e) { onError(errMsg(e, 'Could not adjust')) }
  }
  if (!data) return <p className="trv-help">Loading…</p>
  return (<>
    <div className="coa-toolbar">
      <select className="coa-filter-select" value={year ?? data.year} onChange={e => void load(Number(e.target.value))}>
        {[data.year + 1, data.year, data.year - 1, data.year - 2].map(y => <option key={y} value={y}>Leave year {y}-{String(y + 1).slice(-2)}</option>)}
      </select>
      {canWrite && !adj && <button className="coa-btn-outline" onClick={() => setAdj({ leaveTypeId: String(types[0]?.id ?? ''), days: '', note: 'Opening balance' })}><Plus size={14}/> Opening / Adjust</button>}
    </div>
    {adj && (
      <div className="hr-box">
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr 2fr' }}>
          <label>Leave Type<select value={adj.leaveTypeId} onChange={e => setAdj({ ...adj, leaveTypeId: e.target.value })}>{types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>Days (+ add / − remove)<input type="number" step={0.5} value={adj.days} onChange={e => setAdj({ ...adj, days: e.target.value })}/></label>
          <label>Note<input value={adj.note} onChange={e => setAdj({ ...adj, note: e.target.value })}/></label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}><button className="coa-btn-outline" onClick={() => setAdj(null)}>Cancel</button><button className="coa-btn-primary" onClick={() => void saveAdj()}>Save</button></div>
      </div>
    )}
    <div className="hr-bal-grid">
      {data.balances.map(b => (
        <div key={b.leaveTypeId} className="hr-bal">
          <div className="hr-bal-top"><b>{b.name}</b><span>{b.code}</span></div>
          {b.paid ? (<>
            <div className="hr-bal-num">{b.available}<small> days left</small></div>
            <div className="hr-bal-sub">Quota {b.quota}{b.carried ? ` + ${b.carried} carried` : ''}{b.adjusted ? ` ${b.adjusted > 0 ? '+' : '−'} ${Math.abs(b.adjusted)} adjusted` : ''} · used {b.used}{b.pending ? ` · ${b.pending} pending` : ''}</div>
          </>) : (<><div className="hr-bal-num">{b.used}<small> days taken</small></div><div className="hr-bal-sub">Unpaid — deducted from salary</div></>)}
        </div>
      ))}
    </div>
  </>)
}
