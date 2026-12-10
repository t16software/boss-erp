/**
 * E-Commerce Integration (extension, module key "ecommerce") — /api/ecommerce
 *   Channels        connect Shopify, WooCommerce, Amazon, Flipkart; test, webhooks, sync settings
 *   Online Orders   orders from the stores → sales invoices; cancellations, refunds → credit notes
 *   Product Links   store listings ↔ ERP products by SKU; stock and price sent to the stores
 *   Sync Log        recent sync runs, webhooks and errors
 * Sections come from the sidebar in Workspace mode (tab strip hidden there), like other modules.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Store, ShoppingCart, Link2, ScrollText, CheckCircle2, XCircle } from 'lucide-react'
import { api } from '../../services/api'
import { Pagination, PAGE_SIZE, errMsg, fmtDateTime } from '../travel/travelUi'
import Channels from './Channels'
import OnlineOrders from './OnlineOrders'
import ProductLinks from './ProductLinks'
import type { Channel, LogRow } from './ecomTypes'

export type EcomTab = 'channels' | 'orders' | 'links' | 'log'
const SECTIONS: { tab: EcomTab; label: string; icon: ReactNode }[] = [
  { tab: 'channels', label: 'Channels', icon: <Store size={13}/> }, { tab: 'orders', label: 'Online Orders', icon: <ShoppingCart size={13}/> },
  { tab: 'links', label: 'Product Links', icon: <Link2 size={13}/> }, { tab: 'log', label: 'Sync Log', icon: <ScrollText size={13}/> },
]

type Props = {
  canWrite: boolean; canAdmin: boolean; activeTab?: EcomTab; onTabChange?: (t: EcomTab) => void
  onSuccess: (m: string) => void; onError: (m: string) => void
}

export default function EcommercePage({ canWrite, canAdmin, activeTab, onTabChange, onSuccess, onError }: Props) {
  const [ownTab, setOwnTab] = useState<EcomTab>('channels')
  const tab = activeTab ?? ownTab
  const setTab = (t: EcomTab) => { setOwnTab(t); onTabChange?.(t) }
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [channelId, setChannelId] = useState<number | null>(null)

  const reload = () => api.get<Channel[]>('/ecommerce/channels').then(setChannels).catch(e => onError(errMsg(e, 'Could not load channels'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload() }, [])
  // One channel → pick it for the other sections
  useEffect(() => { if (channels.length === 1 && channelId == null) setChannelId(channels[0].id) }, [channels, channelId])
  const attention = channels.reduce((s, c) => s + c.attention, 0)

  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {SECTIONS.map(s => (
          <button key={s.tab} className={`coa-tab-btn${tab === s.tab ? ' active' : ''}`} onClick={() => setTab(s.tab)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {s.icon} {s.label}
            {s.tab === 'channels' && channels.length > 0 && <span className="tab-count-badge tab-count-blue">{channels.length}</span>}
            {s.tab === 'orders' && attention > 0 && <span className="tab-count-badge tab-count-amber">{attention}</span>}
          </button>
        ))}
      </div>
      {tab === 'channels' && <Channels channels={channels} loading={loading} canAdmin={canAdmin} canWrite={canWrite} reload={reload} onSuccess={onSuccess} onError={onError}
        openOrders={id => { setChannelId(id); setTab('orders') }}/>}
      {tab === 'orders' && <OnlineOrders channels={channels} channelId={channelId} setChannelId={setChannelId} canWrite={canWrite} onSuccess={onSuccess} onError={onError} onChanged={() => void reload()}/>}
      {tab === 'links' && <ProductLinks channels={channels} channelId={channelId} setChannelId={setChannelId} canWrite={canWrite} onSuccess={onSuccess} onError={onError} onChanged={() => void reload()}/>}
      {tab === 'log' && <SyncLog channels={channels} channelId={channelId} setChannelId={setChannelId} onError={onError}/>}
    </div>
  )
}

function SyncLog({ channels, channelId, setChannelId, onError }: { channels: Channel[]; channelId: number | null; setChannelId: (id: number | null) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<LogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [page, setPage] = useState(1)
  useEffect(() => {
    setLoading(true)
    api.get<LogRow[]>(`/ecommerce/log${channelId ? `?channelId=${channelId}` : ''}`).then(setRows).catch(e => onError(errMsg(e, 'Could not load the log'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId])
  useEffect(() => setPage(1), [onlyErrors, channelId])
  const list = rows.filter(r => !onlyErrors || !r.ok)
  return (<>
    <div className="coa-toolbar">
      <select className="coa-filter-select" value={channelId ?? ''} onChange={e => setChannelId(Number(e.target.value) || null)}>
        <option value="">All Channels</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <label className="trv-check" style={{ margin: 0 }}><input type="checkbox" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)}/> Errors only</label>
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>When</th><th>Channel</th><th>Type</th><th>Message</th></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={4} className="coa-empty-row">{loading ? 'Loading…' : 'Nothing logged yet.'}</td></tr>}
          {list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(r => (
            <tr key={r.id}>
              <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</td>
              <td style={{ fontSize: '0.8rem' }}>{r.channelName ?? '—'}</td>
              <td style={{ fontSize: '0.78rem', textTransform: 'capitalize' }}>{r.ok ? <CheckCircle2 size={12} style={{ color: '#16a34a', verticalAlign: -2 }}/> : <XCircle size={12} style={{ color: '#dc2626', verticalAlign: -2 }}/>} {r.kind}</td>
              <td style={{ fontSize: '0.8rem', color: r.ok ? '#334155' : '#b91c1c' }}>{r.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination page={page} total={Math.max(1, Math.ceil(list.length / PAGE_SIZE))} count={list.length} noun="log record" onPage={setPage}/>
  </>)
}
