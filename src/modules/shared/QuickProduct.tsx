/**
 * Add a product without leaving the screen: a product search offers "+ Add product “…”" when the typed name
 * matches nothing; this short form (name, code, goods / service, unit, HSN, prices, GST) saves the product, adds it
 * to every list (announceProduct → App and screens with their own list) and selects it where it was searched.
 *
 *   const quickProduct = useQuickProduct(tenantId, 'a sales invoice')
 *   <SearchCombo … onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
 *   {quickProduct.dialog}
 *
 * onCreate returns a promise of the new id; SearchCombo / SearchSelect pick the product once it is in their options.
 */
import { useEffect, useRef, useState } from 'react'
import { PackagePlus } from 'lucide-react'
import type { Product, ProductType } from '../../types/trade'
import { api, decodeJwt, getToken } from '../../services/api'
import { logActivity, buildSummary } from '../../services/activity-log'
import { announceProduct, productCreateAllowed, PRODUCT_CREATED } from '../../services/customerQuickAdd'
import { Modal, errMsg } from '../travel/travelUi'

const UNITS = ['Nos', 'Pcs', 'Kg', 'g', 'L', 'ml', 'm', 'cm', 'Box', 'Pack', 'Set', 'Pair', 'Dozen', 'Bag', 'Roll', 'Sheet', 'Hr', 'Job']
const GST = [0, 5, 12, 18, 28]
type Draft = { name: string; code: string; type: ProductType; unit: string; hsn: string; sellingPrice: string; purchasePrice: string; taxPct: string; stock: string }
const money = (v: string) => v.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').replace(/^(\d{0,8})\d*/, '$1').replace(/(\.\d{0,2})\d*$/, '$1')

export function QuickProductDialog({ name, tenantId, from, onClose, onCreated }: {
  name: string; tenantId: number; from: string; onClose: () => void; onCreated: (p: Product) => void
}) {
  const tid = tenantId || (decodeJwt<{ tenantId?: number }>(getToken() ?? '')?.tenantId ?? 0)
  const [f, setF] = useState<Draft>({ name, code: '', type: 'Goods', unit: 'Nos', hsn: '', sellingPrice: '', purchasePrice: '', taxPct: '18', stock: '' })
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { api.get<{ code: string }>('/products/next-code').then(r => setF(p => (p.code ? p : { ...p, code: r.code }))).catch(() => {}) }, [])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setF(p => ({ ...p, [k]: v })); if (errors[k]) setErrors(e => ({ ...e, [k]: undefined })) }

  const save = async () => {
    const errs: Partial<Record<keyof Draft, string>> = {}
    if (!f.name.trim()) errs.name = 'Name is required.'
    if (!f.code.trim()) errs.code = 'Code is required.'
    if (f.hsn && !/^\d{4,8}$/.test(f.hsn.trim())) errs.hsn = 'HSN / SAC is 4 to 8 digits.'
    if (Object.keys(errs).length) { setErrors(errs); return }
    setBusy(true); setError('')
    try {
      const created = await api.post<Product>('/products', {
        code: f.code.trim(), name: f.name.trim(), type: f.type, unit: f.unit, hsn: f.hsn.trim(),
        sellingPrice: Number(f.sellingPrice) || 0, purchasePrice: Number(f.purchasePrice) || 0, taxPct: Number(f.taxPct) || 0,
        status: 'Active', reorderLevel: 0, stockQty: f.type === 'Service' ? 0 : Number(f.stock) || 0, categoryId: null, description: '', tenantId: tid,
      })
      if (f.type !== 'Service' && Number(f.stock) > 0) created.stockQty = Number(f.stock)
      void logActivity({ tenantId: tid, docType: 'product', docId: created.id, docNo: created.code, action: 'created',
        notes: buildSummary([['Name', created.name], ['Added from', from]]) })
      announceProduct(created)
      onCreated(created)
    } catch (err) { setError(errMsg(err, 'Could not add the product.')) } finally { setBusy(false) }
  }

  return (
    <Modal title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><PackagePlus size={17}/> Add product</span>} width={560} zIndex={1300} onClose={onClose}
      footer={<>
        <button type="button" className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Add and use'}</button>
      </>}>
      <p className="trv-help" style={{ margin: '0 0 0.7rem' }}>{name ? <>No product is called “{name}”. Add it now — </> : <>Add a product — </>}it's picked here, and you can complete its details (category, reorder level, stock) later in Products.</p>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <label className="coa-form-full">Product name <span className="req">*</span>
          <input maxLength={200} autoFocus className={errors.name ? 'input-error' : ''} value={f.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Steel Rod 12mm"/>
          {errors.name && <span className="field-error">{errors.name}</span>}
        </label>
        <label>Code <span className="req">*</span>
          <input maxLength={40} className={`mono${errors.code ? ' input-error' : ''}`} value={f.code} onChange={e => set('code', e.target.value.toUpperCase())}/>
          {errors.code && <span className="field-error">{errors.code}</span>}
        </label>
        <label>Type
          <select value={f.type} onChange={e => set('type', e.target.value as ProductType)}>
            <option value="Goods">Goods (kept in stock)</option>
            <option value="Service">Service</option>
          </select>
        </label>
        <label>Unit
          <select value={f.unit} onChange={e => set('unit', e.target.value)}>{UNITS.map(u => <option key={u}>{u}</option>)}</select>
        </label>
        <label>{f.type === 'Service' ? 'SAC' : 'HSN'} code
          <input maxLength={8} inputMode="numeric" className={errors.hsn ? 'input-error' : ''} value={f.hsn} onChange={e => set('hsn', e.target.value.replace(/\D/g, ''))} placeholder="Optional"/>
          {errors.hsn && <span className="field-error">{errors.hsn}</span>}
        </label>
        <label>Selling price (₹)
          <input inputMode="decimal" value={f.sellingPrice} onChange={e => set('sellingPrice', money(e.target.value))} placeholder="0.00"/>
        </label>
        <label>Purchase price (₹)
          <input inputMode="decimal" value={f.purchasePrice} onChange={e => set('purchasePrice', money(e.target.value))} placeholder="0.00"/>
        </label>
        <label>GST %
          <select value={f.taxPct} onChange={e => set('taxPct', e.target.value)}>{GST.map(g => <option key={g} value={g}>{g}%</option>)}</select>
        </label>
        {f.type !== 'Service' && (
          <label>Opening stock <small style={{ fontWeight: 400, color: '#64748b' }}>optional</small>
            <input inputMode="decimal" value={f.stock} onChange={e => set('stock', money(e.target.value))} placeholder="0"/>
          </label>
        )}
      </div>
      {error && <p className="field-error" role="alert" style={{ marginTop: '0.6rem' }}>{error}</p>}
    </Modal>
  )
}

/**
 * The "+ Add product" option for a product search. onCreate opens the form and resolves with the new product's id
 * (null if cancelled), which the search then selects. Absent when the role may not create products.
 */
export function useQuickProduct(tenantId: number, from: string, always = false) {
  const [draft, setDraft] = useState<string | null>(null)
  const resolver = useRef<((id: number | null) => void) | null>(null)
  const finish = (id: number | null) => { resolver.current?.(id); resolver.current = null; setDraft(null) }
  return {
    onCreate: always || productCreateAllowed()
      ? (text: string) => new Promise<number | null>(resolve => { resolver.current?.(null); resolver.current = resolve; setDraft(text.trim()) })
      : undefined,
    dialog: draft !== null ? (
      <QuickProductDialog name={draft} tenantId={tenantId} from={from} onClose={() => finish(null)} onCreated={p => finish(p.id)}/>
    ) : null,
  }
}

/** Screens that keep their own product list (not App's): add a product created anywhere to it */
export function useAnnouncedProducts<T extends { id: number }>(add: (p: T) => void) {
  const ref = useRef(add)
  useEffect(() => { ref.current = add })
  useEffect(() => {
    const on = (e: Event) => { const p = (e as CustomEvent<T>).detail; if (p?.id) ref.current(p) }
    window.addEventListener(PRODUCT_CREATED, on)
    return () => window.removeEventListener(PRODUCT_CREATED, on)
  }, [])
}
