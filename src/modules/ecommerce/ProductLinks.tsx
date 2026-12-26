/** E-Commerce → Product Links: store listings ↔ ERP products (by SKU), stock and price sent to the store */
import { useEffect, useMemo, useState } from 'react'
import { Search, Download, Upload, Trash2, IndianRupee, Link2 } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, INR, Modal, Pagination, errMsg, fmtDateTime } from '../travel/travelUi'
import { PlatformMark } from './Channels'
import { PLATFORMS, type Channel, type Link, type Product } from './ecomTypes'
import { usePageSize } from '../shared/tableUtils'
import SearchSelect from '../shared/SearchSelect'
import { useQuickProduct, useAnnouncedProducts } from '../shared/QuickProduct'

type Props = { channels: Channel[]; channelId: number | null; setChannelId: (id: number | null) => void; canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void; onChanged: () => void }

export default function ProductLinks({ channels, channelId, setChannelId, canWrite, onSuccess, onError, onChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [rows, setRows] = useState<Link[]>([])
  const [products, setProducts] = useState<Product[]>([])
  useAnnouncedProducts<Product>(p => { if (p.type !== 'Service') setProducts(l => (l.some(x => x.id === p.id) ? l : [...l, p])) })
  const quickProduct = useQuickProduct(0, 'an online store link')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState('')
  const ch = channels.find(c => c.id === channelId) ?? null

  const load = () => api.get<Link[]>(`/ecommerce/links${channelId ? `?channelId=${channelId}` : ''}`).then(setRows).catch(e => onError(errMsg(e, 'Could not load links'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setLoading(true); void load() }, [channelId])
  useEffect(() => {
    api.get<Product[] | { data: Product[] }>('/products').then(r => setProducts((Array.isArray(r) ? r : r.data).filter(p => p.status !== 'Inactive' && p.type !== 'Service')))
      .catch(() => {})
  }, [])
  useEffect(() => setPage(1), [search, filter, channelId])

  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(l => (filter === 'All' || (filter === 'Linked') === !!l.productId || (filter === 'Errors' && !!l.lastError))
      && (!q || [l.externalSku, l.externalName, l.productCode ?? '', l.productName ?? ''].some(s => s.toLowerCase().includes(q))))
  }, [rows, search, filter])
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))
  const unlinked = rows.filter(l => !l.productId).length

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key)
    try { onSuccess(await fn()); await load(); onChanged() } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') }
  }
  const importCat = () => ch && run('import', async () => {
    const r = await api.post<{ listings: number; linked: number }>(`/ecommerce/channels/${ch.id}/import-listings`, {})
    return `${ch.name}: ${r.listings} listing${r.listings !== 1 ? 's' : ''} read, ${r.linked} linked to ERP products by SKU`
  })
  const setLink = (l: Link, patch: { productId?: number | null; syncStock?: boolean }) => run(`l${l.id}`, async () => {
    await api.put(`/ecommerce/links/${l.id}`, { productId: patch.productId !== undefined ? patch.productId : l.productId, syncStock: patch.syncStock ?? l.syncStock })
    return patch.productId !== undefined ? (patch.productId ? `${l.externalSku || l.externalName} linked` : 'Link removed') : `Stock sync ${patch.syncStock ? 'on' : 'off'} for ${l.externalSku}`
  })
  const sendPrice = (l: Link) => run(`p${l.id}`, async () => {
    const r = await api.post<{ price: number }>(`/ecommerce/links/${l.id}/price`, {})
    return `Price ${INR(r.price)} sent to ${l.channelName} for ${l.externalSku}`
  })

  const [addSku, setAddSku] = useState<{ sku: string; productId: string } | null>(null)
  const skuFe = useFieldErrors(addSku)
  const [publish, setPublish] = useState<string | null>(null)
  const [del, setDel] = useState<Link | null>(null)
  const canPublish = ch && (ch.platform === 'shopify' || ch.platform === 'woocommerce')
  const linkedIds = new Set(rows.filter(l => l.channelId === channelId && l.productId).map(l => l.productId))

  return (<>
    {quickProduct.dialog}
    <div className="coa-toolbar">
      <select className="coa-filter-select" value={channelId ?? ''} onChange={e => setChannelId(Number(e.target.value) || null)}>
        <option value="">All Channels</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/>
        <input maxLength={100} className="coa-search" placeholder="Search SKU or product…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      <select className="coa-filter-select" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="All">All Listings</option><option value="Linked">Linked</option><option value="Not linked">Not linked</option><option value="Errors">With errors</option>
      </select>
      {canWrite && ch && <>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} disabled={!!busy || ch.status !== 'Connected'} onClick={() => void importCat()}
          title={ch.platform === 'flipkart' ? 'Looks up your ERP product codes as Flipkart SKUs' : 'Reads the store catalogue and links SKUs to product codes'}>
          <Download size={14}/> {busy === 'import' ? 'Reading…' : ch.platform === 'flipkart' ? 'Find my SKUs' : 'Import catalogue'}</button>
        <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setAddSku({ sku: '', productId: '' })}><Link2 size={14}/> Link SKU</button>
        {canPublish && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setPublish('')}><Upload size={14}/> Publish Product</button>}
      </>}
    </div>
    {!ch && channels.length > 1 && <p className="trv-help" style={{ margin: 0 }}>Choose a channel to import its catalogue, link SKUs or publish products.</p>}
    {unlinked > 0 && <p className="trv-help" style={{ margin: 0, color: '#b45309' }}>{unlinked} listing{unlinked > 1 ? 's are' : ' is'} not linked — orders for {unlinked > 1 ? 'them' : 'it'} wait in “Needs Mapping” and stock isn't sent.</p>}

    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Store Listing</th><th>ERP Product</th><th style={{ textAlign: 'right' }}>Stock: ERP → Store</th><th style={{ textAlign: 'right' }}>Price: ERP / Store</th><th style={{ textAlign: 'center' }}>Stock Sync</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={6} className="coa-empty-row">{loading ? 'Loading…' : rows.length ? 'No listings match.' : ch ? `No listings yet — ${ch.platform === 'flipkart' ? 'press "Find my SKUs"' : 'press "Import catalogue"'}${canPublish ? ' or publish a product' : ''}.` : 'Choose a channel and import its catalogue.'}</td></tr>}
          {list.slice((page - 1) * pageSize, page * pageSize).map(l => (
            <tr key={l.id}>
              <td><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><PlatformMark p={l.platform} size={22}/>
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}><span className="coa-code">{l.externalSku || 'no SKU'}</span><span style={{ fontSize: '0.78rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>{l.externalName}</span>
                  {l.lastError && <span style={{ fontSize: '0.7rem', color: '#b91c1c' }} title={l.lastError}>⚠ {l.lastError.slice(0, 70)}</span>}</div></div></td>
              <td style={{ minWidth: 200 }}>
                {canWrite
                  ? <SearchSelect className="ec-prod-select" value={l.productId ?? ''} disabled={busy === `l${l.id}`} emptyLabel="— Not linked —" ariaLabel="ERP product"
                      onChange={v => void setLink(l, { productId: Number(v) || null })} options={products.map(p => ({ value: p.id, label: p.name, hint: p.code }))}/>
                  : l.productCode ? <span>{l.productCode} · {l.productName}</span> : <Badge s="Not linked"/>}
              </td>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{l.productId ? <><b>{Number(l.stockQty ?? 0)}</b> → {l.pushedQty != null ? Number(l.pushedQty) : '—'}{l.pushedAt && <div style={{ fontSize: '0.68rem', color: '#94a3b8' }}>{fmtDateTime(l.pushedAt)}</div>}</> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
              <td style={{ textAlign: 'right', fontSize: '0.8rem' }}>{l.sellingPrice != null ? INR(l.sellingPrice) : '—'}<div style={{ color: l.externalPrice != null && l.sellingPrice != null && Math.abs(Number(l.externalPrice) - Number(l.sellingPrice)) > 0.01 ? '#b45309' : '#94a3b8' }}>{l.externalPrice != null ? INR(l.externalPrice) : '—'}</div></td>
              <td style={{ textAlign: 'center' }}><input type="checkbox" checked={l.syncStock} disabled={!canWrite || !l.productId} onChange={e => void setLink(l, { syncStock: e.target.checked })}/></td>
              {canWrite && (
                <td className="coa-actions" style={{ justifyContent: 'center' }}>
                  <button className="coa-btn-edit" style={{ color: '#047857' }} title="Send the ERP selling price to the store" disabled={!l.productId || !!busy} onClick={() => void sendPrice(l)}><IndianRupee size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Forget this listing" onClick={() => setDel(l)}><Trash2 size={13}/></button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={list.length} noun="listing" onPage={setPage}/>

    {addSku && ch && (
      <Modal title={`Link a ${PLATFORMS[ch.platform].label} SKU`} width={480} onClose={() => !busy && setAddSku(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setAddSku(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => skuFe.validate({
          sku:       !addSku.sku.trim() && 'Enter the store SKU.',
          productId: !addSku.productId && 'Choose the ERP product.',
        }) && void run('add', async () => {
          const r = await api.post<{ foundOnStore: boolean }>(`/ecommerce/channels/${ch.id}/links`, { sku: addSku.sku.trim(), productId: Number(addSku.productId) })
          setAddSku(null)
          return r.foundOnStore || !['amazon', 'flipkart'].includes(ch.platform) ? `SKU ${addSku.sku} linked` : `SKU ${addSku.sku} linked — not found on ${ch.name} yet, check the SKU`
        })}>{busy === 'add' ? 'Linking…' : 'Link'}</button>
      </>}>
        <p className="trv-help" style={{ marginTop: 0 }}>Use this when the store SKU differs from the ERP product code.</p>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <label>Store SKU <span className="req">*</span><input maxLength={120} className={skuFe.cls('sku')} value={addSku.sku} onChange={e => setAddSku({ ...addSku, sku: e.target.value })} placeholder="SKU exactly as on the store"/><FieldError msg={skuFe.errors.sku}/></label>
          <label>ERP Product <span className="req">*</span><SearchSelect className={skuFe.cls('productId')} value={addSku.productId} placeholder="Search product…" ariaLabel="ERP product"
            onChange={v => setAddSku({ ...addSku, productId: String(v) })} options={products.map(p => ({ value: p.id, label: p.name, hint: p.code }))} onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/><FieldError msg={skuFe.errors.productId}/></label>
        </div>
      </Modal>
    )}

    {publish !== null && ch && (
      <Modal title={`Publish to ${ch.name}`} width={480} onClose={() => !busy && setPublish(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setPublish(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy || !publish} onClick={() => void run('pub', async () => {
          await api.post(`/ecommerce/channels/${ch.id}/publish`, { productId: Number(publish) })
          const p = products.find(x => String(x.id) === publish); setPublish(null)
          return `${p?.code} published on ${ch.name}`
        })}>{busy === 'pub' ? 'Publishing…' : 'Publish'}</button>
      </>}>
        <p className="trv-help" style={{ marginTop: 0 }}>Creates the product on {ch.name} with the ERP name, code as SKU, selling price and current stock{ch.settings.stockBuffer ? ` (minus ${ch.settings.stockBuffer} held back)` : ''}. Add photos and details in the store afterwards.</p>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <label>ERP Product<SearchSelect className="" value={publish} placeholder="Search product…" ariaLabel="ERP product"
            onChange={v => setPublish(String(v))} options={products.filter(p => !linkedIds.has(p.id)).map(p => ({ value: p.id, label: p.name, hint: `${p.code} · ${INR(p.sellingPrice)} · ${Number(p.stockQty)} in stock` }))} onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/></label>
        </div>
      </Modal>
    )}

    {del && (
      <Modal title="Forget Listing" width={420} onClose={() => setDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void run('del', async () => { await api.delete(`/ecommerce/links/${del.id}`); setDel(null); return 'Listing removed from the list' })}>Remove</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569', marginTop: 0 }}>Stop tracking <b>{del.externalSku || del.externalName}</b>? Nothing changes on the store; it comes back on the next catalogue import.</p></Modal>
    )}
  </>)
}
