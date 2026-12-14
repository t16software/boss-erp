/**
 * Asset Management (extension, module key "assets") — /api/assets
 *   Overview       register value, depreciation this year, warranty / AMC / insurance / service alerts
 *   Register       fixed assets: purchase (posts to the ledger), transfer, service log, sale / write-off
 *   Depreciation   run depreciation for a period (DEP voucher), undo the latest run
 *   Maintenance    service and repair log across all assets
 *   Categories     default method, useful life, WDV rate and COA account per category
 */
import { useState, type ReactNode } from 'react'
import { LayoutDashboard, Landmark, TrendingDown, Wrench, Tags } from 'lucide-react'
import Overview from './Overview'
import Register from './Register'
import Depreciation from './Depreciation'
import MaintenanceLog from './MaintenanceLog'
import Categories from './Categories'

type Tab = 'overview' | 'register' | 'depreciation' | 'maintenance' | 'categories'
const SECTIONS: { tab: Tab; label: string; icon: ReactNode }[] = [
  { tab: 'overview', label: 'Overview', icon: <LayoutDashboard size={13}/> }, { tab: 'register', label: 'Asset Register', icon: <Landmark size={13}/> },
  { tab: 'depreciation', label: 'Depreciation', icon: <TrendingDown size={13}/> }, { tab: 'maintenance', label: 'Maintenance', icon: <Wrench size={13}/> },
  { tab: 'categories', label: 'Categories', icon: <Tags size={13}/> },
]

type Props = { canWrite: boolean; tenantId: number; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function AssetsPage({ canWrite, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('overview')
  const [openId, setOpenId] = useState<number | null>(null)
  const openAsset = (id: number) => { setOpenId(id); setTab('register') }
  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => { setTab(s.tab); setOpenId(null) }} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{s.icon} {s.label}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview onOpenAsset={openAsset} onGo={setTab} onError={onError}/>}
      {tab === 'register' && <Register canWrite={canWrite} openId={openId} setOpenId={setOpenId} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'depreciation' && <Depreciation canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
      {tab === 'maintenance' && <MaintenanceLog onOpenAsset={openAsset} onError={onError}/>}
      {tab === 'categories' && <Categories canWrite={canWrite} onSuccess={onSuccess} onError={onError}/>}
    </div>
  )
}
