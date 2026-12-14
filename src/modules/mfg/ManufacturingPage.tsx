/**
 * Manufacturing / MRP (extension, module key "mrp") — /api/mfg
 *   Overview            work in progress, output this month, plan alerts, work-centre load
 *   Work Orders         plan → release → issue materials → job cards → complete (stock + accounts)
 *   Bills of Materials  components, by-products, routing, cost roll-up, versions
 *   Planning (MRP)      what to make and what to buy, from customer orders and reorder levels
 *   Work Centres        machines, lines and labour with cost per hour
 */
import { useState } from 'react'
import type { MfgTab } from '../../contexts/ShellContext'
import Overview from './Overview'
import WorkOrders from './WorkOrders'
import Boms from './Boms'
import Planning from './Planning'
import WorkCentres from './WorkCentres'


type Props = { canWrite: boolean; activeTab?: MfgTab; onTabChange?: (t: MfgTab) => void; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function ManufacturingPage({ canWrite, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<MfgTab>('overview')
  const tab = activeTab ?? ownTab
  const setTab = (t: MfgTab) => { setOwnTab(t); onTabChange?.(t) }
  const [openWo, setOpenWo] = useState<number | null>(null)
  const goOrder = (id: number) => { setOpenWo(id); setTab('orders') }
  return (
    <div className="coa-page">
      {tab === 'overview' && <Overview onOpenOrder={goOrder} onGo={setTab} onError={onError}/>}
      {tab === 'orders' && <WorkOrders canWrite={canWrite} openId={openWo} setOpenId={setOpenWo} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'boms' && <Boms canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'planning' && <Planning canWrite={canWrite} onOpenOrders={() => setTab('orders')} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'centres' && <WorkCentres canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
