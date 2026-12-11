/**
 * Payroll (extension, module key "payroll"; needs HRMS) — /api/payroll
 *   Pay Runs        monthly run: draft → finalise (posts to accounts) → mark paid; payslips, bank file, send
 *   PF / ESI / PT / TDS   statutory figures and files for a month
 *   Settings        PF, ESI, Professional Tax (by state) and TDS rules
 */
import { useState, type ReactNode } from 'react'
import { Banknote, Landmark, Settings2 } from 'lucide-react'
import type { PayTab } from '../../contexts/ShellContext'
import PayRuns from './PayRuns'
import Statutory from './Statutory'
import PayrollSettings from './PayrollSettings'

const SECTIONS: { tab: PayTab; label: string; icon: ReactNode }[] = [
  { tab: 'runs', label: 'Pay Runs', icon: <Banknote size={13}/> }, { tab: 'statutory', label: 'PF / ESI / PT / TDS', icon: <Landmark size={13}/> }, { tab: 'settings', label: 'Payroll Settings', icon: <Settings2 size={13}/> },
]

type Props = { canWrite: boolean; activeTab?: PayTab; onTabChange?: (t: PayTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function PayrollPage({ canWrite, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<PayTab>('runs')
  const tab = activeTab ?? ownTab
  const setTab = (t: PayTab) => { setOwnTab(t); onTabChange?.(t) }
  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => setTab(s.tab)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{s.icon} {s.label}</button>
        ))}
      </div>
      {tab === 'runs' && <PayRuns canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'statutory' && <Statutory onError={onError}/>}
      {tab === 'settings' && <PayrollSettings canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
