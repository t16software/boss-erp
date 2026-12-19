/**
 * GST → HSN & rates: each product's HSN / SAC code and GST rate, as the returns use them. Shows which products
 * have no code or too short a code (4 digits, or 6 when the turnover is above ₹5 crore); edit in place and save
 * one row or all changes at once.
 */
import { useMemo, useState } from 'react'
import { Check, Hash, Save, Search } from 'lucide-react'
import type { GstRate } from '../../types'
import type { Product } from '../../types/trade'
import * as ProductService from '../../services/product.service'
import { usePageAccess } from '../../services/rolePermissions'
import { usePagedRows } from '../shared/tableUtils'
import { Stat } from './gstUi'

type Edit = { hsn: string; taxPct: number }
type Filter = 'all' | 'missing' | 'short'

export default function HsnRatesView({ products, onProductsUpdate, tenantId, canWrite: canWriteIn, gstRates, hsnDigits }: {
  products: Product[]; onProductsUpdate: (arr: Product[]) => void; tenantId: number; canWrite: boolean; gstRates: GstRate[]; hsnDigits: 4 | 6
}) {
  const can = usePageAccess()
  const canWrite = canWriteIn && can('gst.setup', 'edit')
  const [search, setSearch] = useState('')
  const [type, setType] = useState('All')
  const [filter, setFilter] = useState<Filter>('all')
  const [edits, setEdits] = useState<Record<number, Edit>>({})
  const [savedIds, setSavedIds] = useState<number[]>([])

  const mine = useMemo(() => products.filter(p => p.tenantId === tenantId && !p.deletedAt), [products, tenantId])
  const digits = (h: string) => h.replace(/\D/g, '').length
  const isShort = (h: string) => !!h && digits(h) < hsnDigits
  const counts = { all: mine.length, missing: mine.filter(p => !p.hsn?.trim()).length, short: mine.filter(p => isShort(p.hsn ?? '')).length }
  const types = useMemo(() => ['All', ...Array.from(new Set(mine.map(p => p.type))).sort()], [mine])

  const rows = useMemo(() => mine.filter(p => {
    if (type !== 'All' && p.type !== type) return false
    if (filter === 'missing' && p.hsn?.trim()) return false
    if (filter === 'short' && !isShort(p.hsn ?? '')) return false
    const s = search.trim().toLowerCase()
    return !s || p.code.toLowerCase().includes(s) || p.name.toLowerCase().includes(s) || (p.hsn ?? '').toLowerCase().includes(s)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }).sort((a, b) => a.code.localeCompare(b.code)), [mine, type, filter, search, hsnDigits])
  const { paged, pager } = usePagedRows(rows, 'product')

  const value = (p: Product): Edit => edits[p.id] ?? { hsn: p.hsn ?? '', taxPct: p.taxPct }
  const dirtyIds = Object.keys(edits).map(Number).filter(id => { const p = mine.find(x => x.id === id); return p && (edits[id].hsn !== (p.hsn ?? '') || edits[id].taxPct !== p.taxPct) })
  const setEdit = (p: Product, patch: Partial<Edit>) => { setEdits(e => ({ ...e, [p.id]: { ...value(p), ...patch } })); setSavedIds(s => s.filter(id => id !== p.id)) }
  const hsnError = (h: string) => h && !/^\d{4,8}$/.test(h) ? 'HSN / SAC is 4 to 8 digits' : ''

  /** Apply the edits of these products in one update (each saved by the app's product sync) */
  const save = (ids: number[]) => {
    let list = products
    const ok: number[] = []
    for (const id of ids) {
      const p = list.find(x => x.id === id), e = edits[id]
      if (!p || !e || hsnError(e.hsn)) continue
      const { id: _id, ...rest } = p
      const r = ProductService.updateProduct(list, id, { ...rest, hsn: e.hsn, taxPct: e.taxPct })
      if (r.ok) { list = r.data; ok.push(id) }
    }
    if (!ok.length) return
    onProductsUpdate(list)
    setEdits(e => { const n = { ...e }; ok.forEach(id => delete n[id]); return n })
    setSavedIds(s => [...s, ...ok])
  }

  return (
    <div className="gst-view">
      <div className="gst-stats">
        <Stat tone="blue" icon={<Hash size={17}/>} label="Products" value={counts.all}/>
        <Stat tone="green" label="With an HSN / SAC code" value={counts.all - counts.missing}/>
        <Stat tone={counts.missing ? 'red' : 'green'} label="Missing a code" value={counts.missing} hint="Needed in the GSTR-1 HSN summary"/>
        <Stat tone={counts.short ? 'amber' : 'green'} label={`Shorter than ${hsnDigits} digits`} value={counts.short} hint={hsnDigits === 6 ? 'Turnover above ₹5 crore' : 'Turnover up to ₹5 crore'}/>
      </div>
      <section className="gst-panel">
        <div className="gst-panel-tools">
          <div className="coa-search-wrap gst-search">
            <Search size={14} className="coa-search-icon"/>
            <input className="coa-search" maxLength={100} placeholder="Code, name or HSN…" value={search} onChange={e => setSearch(e.target.value)}/>
          </div>
          <select className="coa-filter-select" value={type} onChange={e => setType(e.target.value)} aria-label="Product type">{types.map(t => <option key={t}>{t}</option>)}</select>
          <div className="gst-chips">
            {([['all', 'All'], ['missing', 'Missing'], ['short', 'Too short']] as [Filter, string][]).map(([k, l]) => (
              <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l} <em>{counts[k]}</em></button>
            ))}
          </div>
          <span className="gst-grow"/>
          {canWrite && dirtyIds.length > 0 && <button type="button" className="coa-btn-primary gst-btn" onClick={() => save(dirtyIds)}><Save size={14}/> Save {dirtyIds.length} change{dirtyIds.length > 1 ? 's' : ''}</button>}
        </div>
        <div className="gst-table-wrap">
          <table className="gst-table gst-edit-table">
            <thead><tr><th>Code</th><th>Product</th><th>Type</th><th>HSN / SAC</th><th>GST rate</th>{canWrite && <th className="center">Save</th>}</tr></thead>
            <tbody>
              {paged.length === 0 && <tr><td colSpan={canWrite ? 6 : 5} className="gst-empty-cell">No products found.</td></tr>}
              {paged.map(p => {
                const v = value(p), dirty = dirtyIds.includes(p.id), err = hsnError(v.hsn)
                return (
                  <tr key={p.id} className={dirty ? 'gst-dirty' : ''}>
                    <td className="mono">{p.code}</td>
                    <td>{p.name}</td>
                    <td className="gst-muted">{p.type}</td>
                    <td>
                      {canWrite ? <input className={`mono w-hsn${err ? ' bad' : !v.hsn ? ' empty' : isShort(v.hsn) ? ' warn' : ''}`} inputMode="numeric" maxLength={8} value={v.hsn} placeholder={p.type === 'Service' ? 'SAC, e.g. 998713' : 'e.g. 4011'} title={err || (isShort(v.hsn) ? `Use ${hsnDigits} digits` : '')} onChange={e => setEdit(p, { hsn: e.target.value.replace(/\D/g, '') })}/>
                        : v.hsn ? <span className={`mono${isShort(v.hsn) ? ' gst-warn-text' : ''}`}>{v.hsn}</span> : <span className="gst-missing">Missing</span>}
                    </td>
                    <td>
                      {canWrite ? (
                        <select value={gstRates.find(r => r.rate === v.taxPct)?.id ?? 'custom'} onChange={e => { const r = gstRates.find(x => x.id === e.target.value); if (r) setEdit(p, { taxPct: r.rate }) }}>
                          {gstRates.map(r => <option key={r.id} value={r.id}>{r.rate}% — {r.label}</option>)}
                          {!gstRates.some(r => r.rate === v.taxPct) && <option value="custom">{v.taxPct}% (not a slab)</option>}
                        </select>
                      ) : `${p.taxPct}%`}
                    </td>
                    {canWrite && <td className="center">
                      {dirty ? <button type="button" className="coa-btn-primary gst-btn gst-btn-sm" disabled={!!err} onClick={() => save([p.id])}>Save</button>
                        : savedIds.includes(p.id) ? <span className="gst-saved"><Check size={13}/> Saved</span> : null}
                    </td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {pager}
      </section>
    </div>
  )
}
