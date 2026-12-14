/**
 * HRMS (extension, module key "hrm") — /api/hrm
 *   Employees    employee master, salary structure history, documents, leave balances, self-service link
 *   Attendance   monthly register (click a day to change it, or mark a day for many people at once)
 *   Leave        requests to approve / reject, and leave entered by HR
 *   HR Settings  weekly offs, leave year, leave types, holiday calendar
 * Sections come from the sidebar in Workspace mode (tab strip hidden there), like other modules.
 */
import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import { errMsg } from '../travel/travelUi'
import type { HrTab } from '../../contexts/ShellContext'
import type { Employee } from './hrTypes'
import Employees from './Employees'
import Attendance from './Attendance'
import Leaves from './Leaves'
import HrSettings from './HrSettings'


type Props = { canWrite: boolean; activeTab?: HrTab; onTabChange?: (t: HrTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function HrmPage({ canWrite, activeTab, onSuccess, onError }: Props) {
  const tab = activeTab ?? 'employees'
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)

  const reload = () => api.get<Employee[]>('/hrm/employees').then(setEmployees).catch(e => onError(errMsg(e, 'Could not load employees'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload() }, [])

  return (
    <div className="coa-page">
      {tab === 'employees' && <Employees employees={employees} loading={loading} canWrite={canWrite} reload={reload} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'attendance' && <Attendance canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'leave' && <Leaves employees={employees} canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'settings' && <HrSettings canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
