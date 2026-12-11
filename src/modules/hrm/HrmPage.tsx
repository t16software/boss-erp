/**
 * HRMS (extension, module key "hrm") — /api/hrm
 *   Employees    employee master, salary structure history, documents, leave balances, self-service link
 *   Attendance   monthly register (click a day to change it, or mark a day for many people at once)
 *   Leave        requests to approve / reject, and leave entered by HR
 *   HR Settings  weekly offs, leave year, leave types, holiday calendar
 * Sections come from the sidebar in Workspace mode (tab strip hidden there), like other modules.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { UsersRound, CalendarCheck, Plane, Settings2 } from 'lucide-react'
import { api } from '../../services/api'
import { errMsg } from '../travel/travelUi'
import type { HrTab } from '../../contexts/ShellContext'
import type { Employee, Leave } from './hrTypes'
import Employees from './Employees'
import Attendance from './Attendance'
import Leaves from './Leaves'
import HrSettings from './HrSettings'

const SECTIONS: { tab: HrTab; label: string; icon: ReactNode }[] = [
  { tab: 'employees', label: 'Employees', icon: <UsersRound size={13}/> }, { tab: 'attendance', label: 'Attendance', icon: <CalendarCheck size={13}/> },
  { tab: 'leave', label: 'Leave', icon: <Plane size={13}/> }, { tab: 'settings', label: 'HR Settings', icon: <Settings2 size={13}/> },
]

type Props = { canWrite: boolean; activeTab?: HrTab; onTabChange?: (t: HrTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function HrmPage({ canWrite, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<HrTab>('employees')
  const tab = activeTab ?? ownTab
  const setTab = (t: HrTab) => { setOwnTab(t); onTabChange?.(t) }
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(0)

  const reload = () => api.get<Employee[]>('/hrm/employees').then(setEmployees).catch(e => onError(errMsg(e, 'Could not load employees'))).finally(() => setLoading(false))
  const reloadPending = () => api.get<Leave[]>('/hrm/leaves?status=Pending').then(l => setPending(l.length)).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload(); void reloadPending() }, [])
  const active = employees.filter(e => e.status !== 'Exited').length

  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => setTab(s.tab)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {s.icon} {s.label}
            {s.tab === 'employees' && active > 0 && <span className="tab-count-badge tab-count-blue">{active}</span>}
            {s.tab === 'leave' && pending > 0 && <span className="tab-count-badge tab-count-amber">{pending}</span>}
          </button>
        ))}
      </div>
      {tab === 'employees' && <Employees employees={employees} loading={loading} canWrite={canWrite} reload={reload} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'attendance' && <Attendance canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'leave' && <Leaves employees={employees} canWrite={canWrite} onChanged={() => void reloadPending()} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'settings' && <HrSettings canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
