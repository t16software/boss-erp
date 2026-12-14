/**
 * Payroll (extension, module key "payroll"; needs HRMS) — /api/payroll
 *   Pay Runs        monthly run: draft → finalise (posts to accounts) → mark paid; payslips, bank file, send
 *   PF / ESI / PT / TDS   statutory figures and files for a month
 *   Settings        PF, ESI, Professional Tax (by state) and TDS rules
 */
import type { PayTab } from '../../contexts/ShellContext'
import PayRuns from './PayRuns'
import Statutory from './Statutory'
import PayrollSettings from './PayrollSettings'


type Props = { canWrite: boolean; activeTab?: PayTab; onTabChange?: (t: PayTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function PayrollPage({ canWrite, activeTab, onSuccess, onError }: Props) {
  const tab = activeTab ?? 'runs'
  return (
    <div className="coa-page">
      {tab === 'runs' && <PayRuns canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'statutory' && <Statutory onError={onError}/>}
      {tab === 'settings' && <PayrollSettings canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
