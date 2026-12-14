/** E-Commerce → Channels: connect Shopify / WooCommerce / Amazon / Flipkart, test, webhooks, sync settings */
import { useState } from 'react'
import { Plus, Pencil, Trash2, PlugZap, RefreshCw, Webhook, Boxes, ShoppingBag, AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react'
import { api } from '../../services/api'
import { Badge, Modal, errMsg, fmtDateTime } from '../travel/travelUi'
import { PLATFORMS, type Channel, type Platform, type Settings } from './ecomTypes'
import { BRAND_ICONS, WOO_PURPLE } from './brandIcons'
import { multiBranch } from '../../services/branchScope'

const blankSettings: Settings = { autoInvoice: true, stockSync: true, stockBuffer: 0, customerMode: 'match', holdUnmapped: true, defaultTaxPct: 18, restockOnRefund: true, branchCode: '', importFrom: '' }

type Props = { channels: Channel[]; loading: boolean; canAdmin: boolean; canWrite: boolean; reload: () => Promise<void>; onSuccess: (m: string) => void; onError: (m: string) => void; openOrders: (channelId: number) => void }

/** WooCommerce's square mark: the purple speech bubble with "Woo" */
const WooMark = ({ size }: { size: number }) => (
  <svg viewBox="0 0 32 24" width={size} height={size * 0.75} role="img" aria-label="WooCommerce">
    <path d="M4 1h24a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H19l-6 4 1.2-4H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3z" fill={WOO_PURPLE}/>
    <text x="16" y="13.9" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontSize="10" fill="#fff" letterSpacing="-0.3">Woo</text>
  </svg>
)

/** The store's real logo in its brand colour on a white tile */
export const PlatformMark = ({ p, size = 30 }: { p: Platform; size?: number }) => {
  const icon = Math.round(size * 0.68)
  return (
    <span className="ec-mark" title={PLATFORMS[p].label} style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }}>
      {p === 'woocommerce' ? <WooMark size={Math.round(size * 0.82)}/> : (
        <svg viewBox={BRAND_ICONS[p].viewBox} width={icon} height={icon} role="img" aria-label={PLATFORMS[p].label} fill={BRAND_ICONS[p].hex}>
          <path d={BRAND_ICONS[p].path}/>
        </svg>
      )}
    </span>
  )
}

export default function Channels({ channels, loading, canAdmin, canWrite, reload, onSuccess, onError, openOrders }: Props) {
  const [form, setForm] = useState<{ id: number | null; platform: Platform | null; name: string; creds: Record<string, string>; set: Record<string, boolean>; settings: Settings; active: boolean } | null>(null)
  const [busy, setBusy] = useState<string>('')
  const [del, setDel] = useState<Channel | null>(null)

  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); try { await fn() } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') } }

  const openNew = () => setForm({ id: null, platform: null, name: '', creds: {}, set: {}, settings: { ...blankSettings }, active: true })
  const openEdit = (c: Channel) => setForm({
    id: c.id, platform: c.platform, name: c.name, settings: { ...blankSettings, ...c.settings }, active: c.active,
    creds: Object.fromEntries(Object.entries(c.creds).map(([k, v]) => [k, typeof v === 'string' ? v : ''])),
    set: Object.fromEntries(Object.entries(c.creds).map(([k, v]) => [k, v === true])),
  })
  const save = () => run('save', async () => {
    if (!form?.platform) return
    const body = { platform: form.platform, name: form.name, creds: form.creds, settings: form.settings, active: form.active }
    const saved = form.id ? await api.put<Channel>(`/ecommerce/channels/${form.id}`, body) : await api.post<Channel>('/ecommerce/channels', body)
    setForm(null)
    const t = await api.post<{ ok: boolean; label?: string; error?: string }>(`/ecommerce/channels/${saved.id}/test`, {})
    await reload()
    if (t.ok) onSuccess(`${saved.name} connected — ${t.label}`)
    else onError(`${saved.name} saved, but the connection failed: ${t.error}`)
  })
  const test = (c: Channel) => run(`test${c.id}`, async () => {
    const t = await api.post<{ ok: boolean; label?: string; error?: string }>(`/ecommerce/channels/${c.id}/test`, {})
    await reload()
    if (t.ok) onSuccess(`${c.name}: connected — ${t.label}`); else onError(`${c.name}: ${t.error}`)
  })
  const hooks = (c: Channel) => run(`hook${c.id}`, async () => {
    const r = await api.post<{ url: string; topics: string[] }>(`/ecommerce/channels/${c.id}/webhooks`, {})
    await reload(); onSuccess(`${c.name}: instant order updates on (${r.topics.length} webhooks)`)
  })
  const sync = (c: Channel, what: 'orders' | 'stock') => run(`${what}${c.id}`, async () => {
    const r = await api.post<{ orders?: { seen: number; invoiced: number; problems: number }; stock?: { pushed: number; failed: number }; error?: string }>(`/ecommerce/channels/${c.id}/sync`, { what })
    await reload()
    if (r.error) { onError(`${c.name}: ${r.error}`); return }
    onSuccess(what === 'orders' ? `${c.name}: ${r.orders?.seen ?? 0} orders checked, ${r.orders?.invoiced ?? 0} invoiced${r.orders?.problems ? `, ${r.orders.problems} need attention` : ''}`
      : `${c.name}: stock sent for ${r.stock?.pushed ?? 0} listing${r.stock?.pushed === 1 ? '' : 's'}${r.stock?.failed ? `, ${r.stock.failed} failed` : ''}`)
  })
  const remove = (c: Channel) => run(`del${c.id}`, async () => {
    const r = await api.delete<{ invoicesKept: number }>(`/ecommerce/channels/${c.id}`)
    setDel(null); await reload(); onSuccess(`${c.name} disconnected${r.invoicesKept ? ` — its ${r.invoicesKept} invoices stay in Sales` : ''}`)
  })

  const p = form?.platform ? PLATFORMS[form.platform] : null
  const setS = (patch: Partial<Settings>) => form && setForm({ ...form, settings: { ...form.settings, ...patch } })

  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1, margin: 0 }}>Orders become sales invoices automatically, stock is sent to your stores, and refunds become credit notes. Products are matched by SKU = product code.</p>
      {canAdmin && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openNew}><Plus size={14}/> Connect Store</button>}
    </div>

    {!loading && channels.length === 0 && (
      <div className="ec-empty">
        <ShoppingBag size={28}/>
        <b>No stores connected yet</b>
        <span>Connect Shopify, WooCommerce, Amazon or Flipkart to bring online orders into your books.</span>
        {canAdmin && <button className="coa-btn-primary" onClick={openNew}><Plus size={14}/> Connect Store</button>}
      </div>
    )}

    <div className="ec-cards">
      {channels.map(c => (
        <div key={c.id} className={`ec-card${c.active ? '' : ' off'}`}>
          <div className="ec-card-head">
            <PlatformMark p={c.platform}/>
            <div className="ec-card-title"><b>{c.name}</b><small>{PLATFORMS[c.platform].label}{c.label ? ` · ${c.label}` : ''}</small></div>
            <Badge s={!c.active ? 'Paused' : c.status}/>
          </div>
          {c.status === 'Error' && c.lastError && <div className="ec-err"><AlertTriangle size={13}/> {c.lastError}</div>}
          <div className="ec-stats">
            <button type="button" onClick={() => openOrders(c.id)}><b>{c.orders}</b><small>orders</small></button>
            <button type="button" onClick={() => openOrders(c.id)} className={c.attention ? 'warn' : ''}><b>{c.attention}</b><small>need attention</small></button>
            <span><b>{c.linked}</b><small>products linked</small></span>
          </div>
          <div className="ec-meta">
            <span>Orders checked {c.ordersSyncedAt ? fmtDateTime(c.ordersSyncedAt) : 'never'}</span>
            <span>Stock sent {c.settings.stockSync ? (c.stockSyncedAt ? fmtDateTime(c.stockSyncedAt) : 'not yet') : 'off'}</span>
            <span>{c.settings.autoInvoice ? 'Auto-invoice on' : 'Orders wait for review'}{c.settings.stockBuffer ? ` · ${c.settings.stockBuffer} units held back` : ''}</span>
            {(c.platform === 'shopify' || c.platform === 'woocommerce') && (
              <span>{c.webhooks ? <><CheckCircle2 size={11} style={{ color: '#16a34a', verticalAlign: -1 }}/> Instant updates (webhooks)</> : 'Checked every 5 min · webhooks off'}</span>
            )}
          </div>
          <div className="ec-actions">
            {canAdmin && <button className="coa-btn-outline" disabled={!!busy} onClick={() => void test(c)}><PlugZap size={13}/> {busy === `test${c.id}` ? 'Testing…' : 'Test'}</button>}
            {canWrite && <button className="coa-btn-outline" disabled={!!busy || c.status === 'New'} onClick={() => void sync(c, 'orders')}><RefreshCw size={13}/> {busy === `orders${c.id}` ? 'Syncing…' : 'Sync orders'}</button>}
            {canWrite && <button className="coa-btn-outline" disabled={!!busy || c.status === 'New'} onClick={() => void sync(c, 'stock')}><Boxes size={13}/> {busy === `stock${c.id}` ? 'Sending…' : 'Send stock'}</button>}
            {canAdmin && (c.platform === 'shopify' || c.platform === 'woocommerce') && !c.webhooks && <button className="coa-btn-outline" disabled={!!busy || c.status !== 'Connected'} onClick={() => void hooks(c)}><Webhook size={13}/> {busy === `hook${c.id}` ? 'Setting up…' : 'Turn on webhooks'}</button>}
            <span style={{ flex: 1 }}/>
            {canAdmin && <button className="coa-btn-edit" title="Edit" onClick={() => openEdit(c)}><Pencil size={13}/></button>}
            {canAdmin && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Disconnect" onClick={() => setDel(c)}><Trash2 size={13}/></button>}
          </div>
        </div>
      ))}
    </div>

    {form && (
      <Modal title={form.id ? `Edit ${form.name}` : 'Connect a Store'} width={760} expandable onClose={() => busy !== 'save' && setForm(null)} footer={form.platform ? <>
        <button className="coa-btn-outline" onClick={() => setForm(null)} disabled={busy === 'save'}>Cancel</button>
        <button className="coa-btn-primary" disabled={busy === 'save'} onClick={() => void save()}>{busy === 'save' ? 'Connecting…' : form.id ? 'Save & Test' : 'Connect'}</button>
      </> : <button className="coa-btn-outline" onClick={() => setForm(null)}>Cancel</button>}>
        {!form.platform ? (
          <div className="ec-pick">
            {(Object.keys(PLATFORMS) as Platform[]).map(k => (
              <button key={k} type="button" onClick={() => setForm({ ...form, platform: k, name: PLATFORMS[k].label, settings: { ...form.settings, customerMode: PLATFORMS[k].kind === 'Marketplace' ? 'channel' : 'match' }, creds: k === 'amazon' ? { marketplaceId: 'A21TJRUUN4KGV', region: 'eu' } : {} })}>
                <PlatformMark p={k} size={38}/>
                <b>{PLATFORMS[k].label}</b><small>{PLATFORMS[k].kind}</small>
              </button>
            ))}
          </div>
        ) : p && (<>
          <div className="ec-setup">
            <PlatformMark p={form.platform} size={34}/>
            <div><b>{p.label}</b><ol>{p.steps.map((s, i) => <li key={i}>{s}</li>)}</ol><small>{p.notes}</small></div>
          </div>
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label className="coa-form-full">Channel Name<input maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={`${p.label} store`}/></label>
            {p.fields.map(f => (
              <label key={f.key} className={f.secret || f.options ? '' : 'coa-form-full'}>{f.label}
                {f.options
                  ? <select value={form.creds[f.key] ?? ''} onChange={e => setForm({ ...form, creds: { ...form.creds, [f.key]: e.target.value } })}>{f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input maxLength={255} type={f.secret ? 'password' : 'text'} autoComplete="off" value={form.creds[f.key] ?? ''} placeholder={f.secret && form.set[f.key] ? '•••••••• saved — leave blank to keep' : f.placeholder}
                      onChange={e => setForm({ ...form, creds: { ...form.creds, [f.key]: e.target.value } })}/>}
                {f.help && <small style={{ fontWeight: 400, color: '#94a3b8' }}>{f.help}</small>}
              </label>
            ))}
          </div>
          <div className="ec-settings">
            <b>Sync settings</b>
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
              <label className="trv-check"><input type="checkbox" checked={form.settings.autoInvoice} onChange={e => setS({ autoInvoice: e.target.checked })}/> Create invoices automatically</label>
              <label className="trv-check"><input type="checkbox" checked={form.settings.stockSync} onChange={e => setS({ stockSync: e.target.checked })}/> Send ERP stock to the store</label>
              <label className="trv-check"><input type="checkbox" checked={form.settings.holdUnmapped} onChange={e => setS({ holdUnmapped: e.target.checked })}/> Hold orders with unknown SKUs</label>
              <label className="trv-check"><input type="checkbox" checked={form.settings.restockOnRefund} onChange={e => setS({ restockOnRefund: e.target.checked })}/> Put refunded items back in stock</label>
              <label>Customers
                <select value={form.settings.customerMode} onChange={e => setS({ customerMode: e.target.value as Settings['customerMode'] })}>
                  <option value="match">Each buyer as a customer (match by email / phone)</option>
                  <option value="channel">One customer for the channel</option>
                </select></label>
              <label>Hold Back Stock (units)<input type="number" min={0} value={form.settings.stockBuffer} onChange={e => setS({ stockBuffer: Number(e.target.value) || 0 })}/></label>
              <label>Default GST %<input type="number" min={0} max={40} value={form.settings.defaultTaxPct} onChange={e => setS({ defaultTaxPct: Number(e.target.value) || 0 })}/></label>
              <label>Import Orders From<input type="date" value={form.settings.importFrom} onChange={e => setS({ importFrom: e.target.value })}/></label>
              {multiBranch() && (<label>Branch Code<input maxLength={255} value={form.settings.branchCode} onChange={e => setS({ branchCode: e.target.value })} placeholder="optional"/></label>)}
              {form.id && <label>Status<select value={form.active ? 'Active' : 'Inactive'} onChange={e => setForm({ ...form, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select><span className="field-hint">Inactive channels stop syncing</span></label>}
            </div>
            <p className="trv-help">Online-paid orders are created as <b>Paid</b> invoices, cash-on-delivery as <b>Posted</b>. Marketplace orders are <b>Posted</b> to the channel's customer, since the marketplace pays you later. Only orders placed on or after the import date are brought in (default: the last 7 days).</p>
          </div>
          {!form.id && <button type="button" className="ec-back" onClick={() => setForm({ ...form, platform: null })}>← Choose a different platform</button>}
          <a className="ec-doc" href={{ shopify: 'https://help.shopify.com/en/manual/apps/app-types/custom-apps', woocommerce: 'https://woocommerce.com/document/woocommerce-rest-api/', amazon: 'https://developer-docs.amazon.com/sp-api/docs/self-authorization', flipkart: 'https://seller.flipkart.com/api-docs/FMSAPI.html' }[form.platform]} target="_blank" rel="noreferrer"><ExternalLink size={11}/> {p.label} setup guide</a>
        </>)}
      </Modal>
    )}

    {del && (
      <Modal title={`Disconnect ${del.name}`} width={440} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" disabled={!!busy} onClick={() => void remove(del)}>Disconnect</button>
      </>}>
        <p style={{ fontSize: '0.88rem', color: '#475569', marginTop: 0 }}>Stop syncing <b>{del.name}</b> and forget its credentials, order list and product links? Invoices and credit notes already created stay in Sales and the ledger. To pause instead, edit the channel and untick “Channel active”.</p>
      </Modal>
    )}
  </>)
}
