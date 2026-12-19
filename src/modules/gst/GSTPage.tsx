/**
 * GST — returns worked out on the server from the books (server/lib/gst.ts, routes/gst.ts).
 *   Overview      tax, credit and cash at a glance; filing calendar; what to fix before filing
 *   GSTR-1        outward supplies by return section, portal JSON / Excel
 *   GSTR-3B       summary return with tax paid through credit in the legal order
 *   Purchases     purchase register and the match with GSTR-2B
 *   ITC ledger    credit month by month through the financial year
 *   HSN & rates   product HSN codes and GST rates
 *   E-way bill    consignment details from an invoice, JSON for the portal
 *   Rate slabs / Settings
 * The period (month / quarter / year / custom) is shared by the tabs. Tabs are chosen in the side menu.
 */
import { useEffect, useState } from 'react'
import { CalendarClock, FileCheck2, FileText, Hash, ReceiptText, Settings2, Tags, Truck, Wallet, type LucideIcon } from 'lucide-react'
import type { SystemConfig, GstRate } from '../../types'
import type { Product } from '../../types/trade'
import { useShellMaybe, type GstTab } from '../../contexts/ShellContext'
import { api } from '../../services/api'
import GstRateSlabs from './GstRateSlabs'
import GstOverview from './GstOverview'
import Gstr1View from './Gstr1View'
import Gstr3bView from './Gstr3bView'
import PurchasesView from './PurchasesView'
import ItcLedgerView from './ItcLedgerView'
import HsnRatesView from './HsnRatesView'
import EwayBillView from './EwayBillView'
import GstSettingsView from './GstSettingsView'
import { DEFAULT_GST_SETTINGS, defaultPeriod, type Inactive, type Period } from './gstShared'
import { NotRegistered } from './gstUi'
import { gstinStatus } from '../../services/gstin'

/** Tabs that need GST to be set up (registered, GSTIN, GST on) */
const RETURN_TABS: GstTab[] = ['overview', 'gstr1', 'gstr3b', 'gstr2', 'itc', 'ewb']
import { usePageAccess } from '../../services/rolePermissions'
import './GST.css'

export type { GstTab }

type Props = {
  activeTab: GstTab
  onTabChange: (tab: GstTab) => void
  sysConfig: SystemConfig
  onConfigChange: (c: SystemConfig) => void
  canWrite: boolean
  products?: Product[]
  onProductsUpdate?: (arr: Product[]) => void
  tenantId?: number
}

// Fallback slabs when no custom rates are configured
export const DEFAULT_GST_SLABS: GstRate[] = [
  { id: 'slab-0',  label: 'Exempt',   rate: 0,  isDefault: false },
  { id: 'slab-5',  label: 'Essential', rate: 5,  isDefault: false },
  { id: 'slab-12', label: 'Standard',  rate: 12, isDefault: false },
  { id: 'slab-18', label: 'Standard',  rate: 18, isDefault: true  },
  { id: 'slab-28', label: 'Luxury',    rate: 28, isDefault: false },
]

const TABS: Record<GstTab, { title: string; text: string; Icon: LucideIcon }> = {
  overview: { title: 'GST overview', text: 'Tax on sales, input tax credit and cash to pay — with the filing calendar and what to fix first.', Icon: CalendarClock },
  gstr1:    { title: 'GSTR-1', text: 'Sales of the period by return section, ready to download for the GST portal.', Icon: FileText },
  gstr3b:   { title: 'GSTR-3B', text: 'The monthly summary: tax payable, credit used in the legal order, and cash to pay.', Icon: FileCheck2 },
  gstr2:    { title: 'Purchases & GSTR-2B', text: 'Input tax credit from purchases, matched with what suppliers reported in GSTR-2B.', Icon: ReceiptText },
  itc:      { title: 'ITC ledger', text: 'Credit brought forward, earned, used and carried forward, month by month.', Icon: Wallet },
  hsn:      { title: 'HSN codes & rates', text: 'The HSN / SAC code and GST rate of every product, as the returns use them.', Icon: Hash },
  ewb:      { title: 'E-way bill', text: 'Consignment details from an invoice, checked and saved for the e-way bill portal.', Icon: Truck },
  slabs:    { title: 'Rate slabs', text: 'GST rates offered when creating products.', Icon: Tags },
  settings: { title: 'GST settings', text: 'GST on invoices, and how you file.', Icon: Settings2 },
}

export default function GSTPage({ activeTab, onTabChange, sysConfig, onConfigChange, canWrite, products = [], onProductsUpdate, tenantId = 0 }: Props) {
  const can = usePageAccess()
  const brandName = useShellMaybe()?.brandName ?? ''
  const settings = { ...DEFAULT_GST_SETTINGS, ...(sysConfig.gstSettings ?? {}) }
  const freq = settings.businessType === 'composition' ? 'quarterly' : settings.filingFrequency
  const [period, setPeriod] = useState<Period>(() => defaultPeriod(freq))
  // Filing frequency changed (GST → Settings): start from the matching period
  useEffect(() => { setPeriod(defaultPeriod(freq)) }, [freq])
  const tab = TABS[activeTab] ? activeTab : 'overview'
  // No GST to report: GST off, not registered, or no GSTIN — the return tabs say so instead of checking anything
  const notSetUp: Inactive | null = !sysConfig.gstEnabled ? { reason: 'off', registeredFrom: null }
    : settings.businessType === 'unregistered' ? { reason: 'unregistered', registeredFrom: null }
    : gstinStatus(sysConfig.gstin) === 'none' ? { reason: 'no-gstin', registeredFrom: null } : null
  const info = TABS[tab]
  const open = (t: GstTab, p?: Period) => { if (p) setPeriod(p); onTabChange(t) }

  return (
    <div className="coa-page gst-page">
      <header className="gst-head">
        <span className="gst-head-icon"><info.Icon size={18}/></span>
        <div>
          <h2>{info.title}</h2>
          <p>{info.text}</p>
        </div>
      </header>
      {notSetUp && RETURN_TABS.includes(tab) ? <NotRegistered info={notSetUp} onSettings={can('gst.setup', 'view') ? () => onTabChange('settings') : undefined}/> : <>
        {tab === 'overview' && <GstOverview period={period} onPeriod={setPeriod} canFile={can('gst.returns', 'edit')} onOpen={open}/>}
        {tab === 'gstr1'    && <Gstr1View period={period} onPeriod={setPeriod}/>}
        {tab === 'gstr3b'   && <Gstr3bView period={period} onPeriod={setPeriod}/>}
        {tab === 'gstr2'    && <PurchasesView period={period} onPeriod={setPeriod} freq={freq}/>}
        {tab === 'itc'      && <ItcLedgerView/>}
        {tab === 'ewb'      && <EwayBillView company={{ gstin: sysConfig.gstin ?? '', name: brandName }}/>}
      </>}
      {tab === 'hsn'      && <HsnRatesView products={products} onProductsUpdate={onProductsUpdate ?? (() => {})} tenantId={tenantId} canWrite={canWrite}
                               gstRates={sysConfig.gstRates ?? DEFAULT_GST_SLABS} hsnDigits={settings.turnoverAbove5Cr ? 6 : 4}/>}
      {tab === 'slabs'    && <GstRateSlabs
        rates={sysConfig.gstRates ?? DEFAULT_GST_SLABS}
        canWrite={canWrite}
        onSave={async (rates) => {
          const saved = await api.put<GstRate[]>('/config/gst-rates', { rates })
          onConfigChange({ ...sysConfig, gstRates: saved })
        }}
      />}
      {tab === 'settings' && <GstSettingsView sysConfig={sysConfig} onConfigChange={onConfigChange} canWrite={canWrite}/>}
    </div>
  )
}
