import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Users, UserCheck, Clock, FileText } from 'lucide-react'
import type { Employee, Department, LeaveRequest, EmployeeStatus } from '../../types'
import { localToday } from '../../services/dates'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_EMPLOYEES: Employee[] = [
  { id: 1, name: 'Ravi Kumar',      department: 'Engineering',  designation: 'Senior Developer',   email: 'ravi@company.in',    phone: '9876543210', joinDate: '2022-03-15', status: 'Active',   tenantId: 1 },
  { id: 2, name: 'Priya Nair',      department: 'HR',           designation: 'HR Manager',          email: 'priya@company.in',   phone: '9123456789', joinDate: '2021-07-01', status: 'Active',   tenantId: 1 },
  { id: 3, name: 'Arjun Singh',     department: 'Finance',      designation: 'Finance Analyst',     email: 'arjun@company.in',   phone: '9988776655', joinDate: '2023-01-10', status: 'On Leave', tenantId: 1 },
  { id: 4, name: 'Meena Reddy',     department: 'Sales',        designation: 'Sales Executive',     email: 'meena@company.in',   phone: '9001234567', joinDate: '2022-11-20', status: 'Active',   tenantId: 1 },
  { id: 5, name: 'Suresh Patel',    department: 'Engineering',  designation: 'DevOps Engineer',     email: 'suresh@company.in',  phone: '9765432100', joinDate: '2020-06-05', status: 'Active',   tenantId: 1 },
]

const SEED_DEPARTMENTS: Department[] = [
  { id: 1, name: 'Engineering',  headId: 1, tenantId: 1 },
  { id: 2, name: 'HR',           headId: 2, tenantId: 1 },
  { id: 3, name: 'Finance',      tenantId: 1 },
  { id: 4, name: 'Sales',        headId: 4, tenantId: 1 },
]

const SEED_LEAVES: LeaveRequest[] = [
  { id: 1, employeeId: 3, employeeName: 'Arjun Singh',  type: 'Sick Leave',    from: '2026-04-20', to: '2026-04-22', days: 3, status: 'Approved', tenantId: 1 },
  { id: 2, employeeId: 4, employeeName: 'Meena Reddy',  type: 'Annual Leave',  from: '2026-05-01', to: '2026-05-05', days: 5, status: 'Pending',  tenantId: 1 },
  { id: 3, employeeId: 1, employeeName: 'Ravi Kumar',   type: 'Casual Leave',  from: '2026-04-28', to: '2026-04-28', days: 1, status: 'Pending',  tenantId: 1 },
  { id: 4, employeeId: 5, employeeName: 'Suresh Patel', type: 'Annual Leave',  from: '2026-06-10', to: '2026-06-14', days: 5, status: 'Rejected', tenantId: 1 },
]

const EMP_STATUSES: EmployeeStatus[] = ['Active', 'On Leave', 'Resigned', 'Terminated']
const LEAVE_TYPES = ['Annual Leave', 'Sick Leave', 'Casual Leave', 'Maternity Leave', 'Paternity Leave']

const STATUS_COLORS: Record<EmployeeStatus, string> = {
  Active: '#22c55e', 'On Leave': '#f59e0b', Resigned: '#64748b', Terminated: '#ef4444',
}
const LEAVE_STATUS_COLORS: Record<string, string> = {
  Pending: '#f59e0b', Approved: '#22c55e', Rejected: '#ef4444',
}

type Tab = 'employees' | 'departments' | 'leaves'
let _id = 200
const nextId = () => ++_id

const blankEmployee = (tenantId: number): Omit<Employee, 'id'> => ({
  name: '', department: '', designation: '', email: '', phone: '', joinDate: localToday(), status: 'Active', tenantId,
})
const blankDept = (tenantId: number): Omit<Department, 'id'> => ({ name: '', tenantId })
const blankLeave = (tenantId: number): Omit<LeaveRequest, 'id'> => ({
  employeeId: 0, employeeName: '', type: 'Annual Leave', from: '', to: '', days: 1, status: 'Pending', tenantId,
})

export default function HrmPage({ canWrite, tenantId, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('employees')
  const [employees, setEmployees] = useState<Employee[]>(SEED_EMPLOYEES)
  const [departments, setDepartments] = useState<Department[]>(SEED_DEPARTMENTS)
  const [leaves, setLeaves] = useState<LeaveRequest[]>(SEED_LEAVES)
  const [search, setSearch] = useState('')

  const [empModal,    setEmpModal]    = useState<{ open: boolean; item: Omit<Employee,    'id'> & { id?: number } } | null>(null)
  const [deptModal,   setDeptModal]   = useState<{ open: boolean; item: Omit<Department,  'id'> & { id?: number } } | null>(null)
  const [leaveModal,  setLeaveModal]  = useState<{ open: boolean; item: Omit<LeaveRequest,'id'> & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const totalEmployees = employees.length
  const activeToday    = employees.filter(e => e.status === 'Active').length
  const onLeave        = employees.filter(e => e.status === 'On Leave').length
  const openRequests   = leaves.filter(l => l.status === 'Pending').length

  function saveEmployee(item: NonNullable<typeof empModal>['item']) {
    if (!item.name.trim()) { onError('Name is required.'); return }
    if (item.id) {
      setEmployees(p => p.map(e => e.id === item.id ? { ...item, id: item.id! } : e))
      onSuccess('Employee updated.')
    } else {
      setEmployees(p => [...p, { ...item, id: nextId() }])
      onSuccess('Employee added.')
    }
    setEmpModal(null)
  }

  function saveDept(item: NonNullable<typeof deptModal>['item']) {
    if (!item.name.trim()) { onError('Department name is required.'); return }
    if (item.id) {
      setDepartments(p => p.map(d => d.id === item.id ? { ...item, id: item.id! } : d))
      onSuccess('Department updated.')
    } else {
      setDepartments(p => [...p, { ...item, id: nextId() }])
      onSuccess('Department created.')
    }
    setDeptModal(null)
  }

  function saveLeave(item: NonNullable<typeof leaveModal>['item']) {
    if (!item.employeeName.trim()) { onError('Employee name is required.'); return }
    if (item.id) {
      setLeaves(p => p.map(l => l.id === item.id ? { ...item, id: item.id! } : l))
      onSuccess('Leave request updated.')
    } else {
      setLeaves(p => [...p, { ...item, id: nextId() }])
      onSuccess('Leave request submitted.')
    }
    setLeaveModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'employees')   { setEmployees(p => p.filter(e => e.id !== id));   onSuccess('Employee removed.') }
    if (type === 'departments') { setDepartments(p => p.filter(d => d.id !== id)); onSuccess('Department deleted.') }
    if (type === 'leaves')      { setLeaves(p => p.filter(l => l.id !== id));      onSuccess('Leave request deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredEmps   = employees.filter(e => !q || e.name.toLowerCase().includes(q) || e.department.toLowerCase().includes(q))
  const filteredDepts  = departments.filter(d => !q || d.name.toLowerCase().includes(q))
  const filteredLeaves = leaves.filter(l => !q || l.employeeName.toLowerCase().includes(q) || l.type.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'employees',   label: '👥 Employees' },
    { key: 'departments', label: '🏢 Departments' },
    { key: 'leaves',      label: '📅 Leave Requests' },
  ]

  return (
    <div className="module-card hrm-shell">
      <div className="hrm-kpi-row">
        <div className="hrm-kpi"><div className="hrm-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Users size={16}/></div><div><div className="hrm-kpi-val">{totalEmployees}</div><div className="hrm-kpi-lbl">Total Employees</div></div></div>
        <div className="hrm-kpi"><div className="hrm-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><UserCheck size={16}/></div><div><div className="hrm-kpi-val">{activeToday}</div><div className="hrm-kpi-lbl">Active Today</div></div></div>
        <div className="hrm-kpi"><div className="hrm-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><Clock size={16}/></div><div><div className="hrm-kpi-val">{onLeave}</div><div className="hrm-kpi-lbl">On Leave</div></div></div>
        <div className="hrm-kpi"><div className="hrm-kpi-icon" style={{ background: '#fce7f3', color: '#ec4899' }}><FileText size={16}/></div><div><div className="hrm-kpi-val">{openRequests}</div><div className="hrm-kpi-lbl">Open Requests</div></div></div>
      </div>

      <div className="hrm-toolbar">
        <div className="hrm-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`hrm-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="hrm-toolbar-right">
          <div className="hrm-search">
            <Search size={13} className="hrm-si"/>
            <input className="hrm-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="hrm-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="hrm-add-btn" onClick={() => {
              if (tab === 'employees')   setEmpModal({ open: true, item: blankEmployee(tenantId) })
              if (tab === 'departments') setDeptModal({ open: true, item: blankDept(tenantId) })
              if (tab === 'leaves')      setLeaveModal({ open: true, item: blankLeave(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'employees' ? 'Employee' : tab === 'departments' ? 'Department' : 'Leave Request'}
            </button>
          )}
        </div>
      </div>

      {tab === 'employees' && (
        <div className="hrm-table-wrap">
          <table className="hrm-table">
            <thead><tr><th>Name</th><th>Department</th><th>Designation</th><th>Email</th><th>Phone</th><th>Join Date</th><th>Status</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredEmps.map(e => (
                <tr key={e.id}>
                  <td><strong>{e.name}</strong></td>
                  <td>{e.department}</td>
                  <td>{e.designation}</td>
                  <td>{e.email}</td>
                  <td>{e.phone}</td>
                  <td>{e.joinDate}</td>
                  <td><span className="hrm-badge" style={{ background: STATUS_COLORS[e.status] + '20', color: STATUS_COLORS[e.status] }}>{e.status}</span></td>
                  {canWrite && (
                    <td className="hrm-row-actions">
                      <button className="hrm-icon-btn" onClick={() => setEmpModal({ open: true, item: { ...e } })}><Pencil size={12}/></button>
                      <button className="hrm-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'employees', id: e.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredEmps.length === 0 && <tr><td colSpan={8} className="hrm-empty">No employees found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'departments' && (
        <div className="hrm-table-wrap">
          <table className="hrm-table">
            <thead><tr><th>Department</th><th>Head Employee ID</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredDepts.map(d => (
                <tr key={d.id}>
                  <td><strong>{d.name}</strong></td>
                  <td>{d.headId ?? '—'}</td>
                  {canWrite && (
                    <td className="hrm-row-actions">
                      <button className="hrm-icon-btn" onClick={() => setDeptModal({ open: true, item: { ...d } })}><Pencil size={12}/></button>
                      <button className="hrm-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'departments', id: d.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredDepts.length === 0 && <tr><td colSpan={3} className="hrm-empty">No departments found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'leaves' && (
        <div className="hrm-table-wrap">
          <table className="hrm-table">
            <thead><tr><th>Employee</th><th>Type</th><th>From</th><th>To</th><th>Days</th><th>Status</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredLeaves.map(l => (
                <tr key={l.id}>
                  <td><strong>{l.employeeName}</strong></td>
                  <td>{l.type}</td>
                  <td>{l.from}</td>
                  <td>{l.to}</td>
                  <td>{l.days}</td>
                  <td><span className="hrm-badge" style={{ background: LEAVE_STATUS_COLORS[l.status] + '20', color: LEAVE_STATUS_COLORS[l.status] }}>{l.status}</span></td>
                  {canWrite && (
                    <td className="hrm-row-actions">
                      {l.status === 'Pending' && (
                        <>
                          <button className="hrm-icon-btn" style={{ color: '#22c55e', borderColor: '#bbf7d0' }} onClick={() => { setLeaves(p => p.map(x => x.id === l.id ? { ...x, status: 'Approved' } : x)); onSuccess('Leave approved.') }}>✓</button>
                          <button className="hrm-icon-btn" style={{ color: '#ef4444', borderColor: '#fecaca' }} onClick={() => { setLeaves(p => p.map(x => x.id === l.id ? { ...x, status: 'Rejected' } : x)); onSuccess('Leave rejected.') }}>✕</button>
                        </>
                      )}
                      <button className="hrm-icon-btn" onClick={() => setLeaveModal({ open: true, item: { ...l } })}><Pencil size={12}/></button>
                      <button className="hrm-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'leaves', id: l.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredLeaves.length === 0 && <tr><td colSpan={7} className="hrm-empty">No leave requests found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {empModal?.open && (
        <div className="hrm-overlay" onClick={e => { if (e.target === e.currentTarget) setEmpModal(null) }}>
          <div className="hrm-modal">
            <div className="hrm-modal-hd"><span>{empModal.item.id ? 'Edit Employee' : 'New Employee'}</span><button className="coa-modal-close" onClick={() => setEmpModal(null)}><X size={15}/></button></div>
            <div className="hrm-modal-body">
              <div className="hrm-form-grid">
                <label>Name *<input className="hrm-input" value={empModal.item.name} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /></label>
                <label>Department<input className="hrm-input" value={empModal.item.department} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, department: e.target.value } })} /></label>
                <label>Designation<input className="hrm-input" value={empModal.item.designation} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, designation: e.target.value } })} /></label>
                <label>Email<input className="hrm-input" type="email" value={empModal.item.email} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, email: e.target.value } })} /></label>
                <label>Phone<input className="hrm-input" value={empModal.item.phone} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, phone: e.target.value } })} /></label>
                <label>Join Date<input className="hrm-input" type="date" value={empModal.item.joinDate} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, joinDate: e.target.value } })} /></label>
                <label>Status
                  <select className="hrm-input" value={empModal.item.status} onChange={e => setEmpModal(p => p && { ...p, item: { ...p.item, status: e.target.value as EmployeeStatus } })}>
                    {EMP_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            </div>
            <div className="hrm-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setEmpModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveEmployee(empModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deptModal?.open && (
        <div className="hrm-overlay" onClick={e => { if (e.target === e.currentTarget) setDeptModal(null) }}>
          <div className="hrm-modal hrm-modal-sm">
            <div className="hrm-modal-hd"><span>{deptModal.item.id ? 'Edit Department' : 'New Department'}</span><button className="coa-modal-close" onClick={() => setDeptModal(null)}><X size={15}/></button></div>
            <div className="hrm-modal-body">
              <div className="hrm-form-grid">
                <label className="hrm-form-full">Department Name *<input className="hrm-input" value={deptModal.item.name} onChange={e => setDeptModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /></label>
                <label className="hrm-form-full">Head Employee ID<input className="hrm-input" type="number" value={deptModal.item.headId ?? ''} onChange={e => setDeptModal(p => p && { ...p, item: { ...p.item, headId: parseInt(e.target.value) || undefined } })} /></label>
              </div>
            </div>
            <div className="hrm-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeptModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveDept(deptModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {leaveModal?.open && (
        <div className="hrm-overlay" onClick={e => { if (e.target === e.currentTarget) setLeaveModal(null) }}>
          <div className="hrm-modal">
            <div className="hrm-modal-hd"><span>{leaveModal.item.id ? 'Edit Leave' : 'New Leave Request'}</span><button className="coa-modal-close" onClick={() => setLeaveModal(null)}><X size={15}/></button></div>
            <div className="hrm-modal-body">
              <div className="hrm-form-grid">
                <label className="hrm-form-full">Employee Name *<input className="hrm-input" value={leaveModal.item.employeeName} onChange={e => setLeaveModal(p => p && { ...p, item: { ...p.item, employeeName: e.target.value } })} /></label>
                <label>Leave Type
                  <select className="hrm-input" value={leaveModal.item.type} onChange={e => setLeaveModal(p => p && { ...p, item: { ...p.item, type: e.target.value } })}>
                    {LEAVE_TYPES.map(t => <option key={t}>{t}</option>)}
                  </select>
                </label>
                <label>Days<input className="hrm-input" type="number" min={1} value={leaveModal.item.days} onChange={e => setLeaveModal(p => p && { ...p, item: { ...p.item, days: parseInt(e.target.value) || 1 } })} /></label>
                <label>From<input className="hrm-input" type="date" value={leaveModal.item.from} onChange={e => setLeaveModal(p => p && { ...p, item: { ...p.item, from: e.target.value } })} /></label>
                <label>To<input className="hrm-input" type="date" value={leaveModal.item.to} onChange={e => setLeaveModal(p => p && { ...p, item: { ...p.item, to: e.target.value } })} /></label>
              </div>
            </div>
            <div className="hrm-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setLeaveModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveLeave(leaveModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="hrm-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="hrm-modal hrm-modal-sm">
            <div className="hrm-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="hrm-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this record?</p></div>
            <div className="hrm-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="hrm-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
