/**
 * Manufacturing / MRP (extension, module key "mrp") — /api/mfg
 *   Overview            work in progress, output this month, plan alerts, work-centre load
 *   Work Orders         plan → release → issue materials → job cards → complete (stock + accounts)
 *   Bills of Materials  components, by-products, routing, cost roll-up, versions
 *   Planning (MRP)      what to make and what to buy, from customer orders and reorder levels
 *   Work Centres        machines, lines and labour with cost per hour
 */
import { useState, type ReactNode } from 'react'
import { Factory, ClipboardList, Layers, CalendarClock, Cog } from 'lucide-react'
import type { MfgTab } from '../../contexts/ShellContext'
import Overview from './Overview'
import WorkOrders from './WorkOrders'
import Boms from './Boms'
import Planning from './Planning'
import WorkCentres from './WorkCentres'

const SECTIONS: { tab: MfgTab; label: string; icon: ReactNode }[] = [
  { tab: 'overview', label: 'Overview', icon: <Factory size={13}/> }, { tab: 'orders', label: 'Work Orders', icon: <ClipboardList size={13}/> },
  { tab: 'boms', label: 'Bills of Materials', icon: <Layers size={13}/> }, { tab: 'planning', label: 'Planning (MRP)', icon: <CalendarClock size={13}/> },
  { tab: 'centres', label: 'Work Centres', icon: <Cog size={13}/> },
]

type Props = { canWrite: boolean; activeTab?: MfgTab; onTabChange?: (t: MfgTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function ManufacturingPage({ canWrite, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<MfgTab>('overview')
  const tab = activeTab ?? ownTab
  const setTab = (t: MfgTab) => { setOwnTab(t); onTabChange?.(t) }
  const [openWo, setOpenWo] = useState<number | null>(null)
  const goOrder = (id: number) => { setOpenWo(id); setTab('orders') }
  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => { setTab(s.tab); if (s.tab !== 'orders') setOpenWo(null) }} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{s.icon} {s.label}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview onOpenOrder={goOrder} onGo={setTab} onError={onError}/>}
      {tab === 'orders' && <WorkOrders canWrite={canWrite} openId={openWo} setOpenId={setOpenWo} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'boms' && <Boms canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'planning' && <Planning canWrite={canWrite} onOpenOrders={() => setTab('orders')} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'centres' && <WorkCentres canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
