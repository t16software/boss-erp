/**
 * Business Control → Discounts — switch discounts on / off for sales documents and the POS and set
 * the most that may be given. Applies to every user; the server refuses anything outside it.
 */
import { useEffect, useState } from 'react'
import { Percent, Save, RotateCcw, ShoppingBag, FileText } from 'lucide-react'
import { loadDiscountPolicy, saveDiscountPolicy, DISCOUNT_DEFAULTS, type DiscountPolicy } from '../../services/discountPolicy'

export default function DiscountsSection({ canEdit, onSuccess, onError }: { canEdit: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [saved, setSaved] = useState<DiscountPolicy | null>(null)
  const [form, setForm] = useState<DiscountPolicy>(DISCOUNT_DEFAULTS)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void loadDiscountPolicy().then(p => { setSaved(p); setForm(p) }) }, [])

  const dirty = !!saved && JSON.stringify(saved) !== JSON.stringify(form)
  const set = <K extends keyof DiscountPolicy>(k: K, v: DiscountPolicy[K]) => setForm(f => ({ ...f, [k]: v }))
  const pctField = (k: 'salesMaxPct' | 'posMaxLinePct' | 'posMaxBillPct', label: string, hint: string, enabled: boolean) => (
    <label className="settings-field">
      <span>{label}</span>
      <div className="dc-pct">
        <input type="number" min={0} max={100} step={0.5} value={form[k]} disabled={!canEdit || !enabled}
          onChange={e => set(k, Math.min(100, Math.max(0, Number(e.target.value) || 0)))}/>
        <b>%</b>
      </div>
      <small className="dc-hint">{hint}</small>
    </label>
  )
  const toggle = (k: 'salesEnabled' | 'posEnabled', label: string) => (
    <label className="dc-toggle">
      <input type="checkbox" checked={form[k]} disabled={!canEdit} onChange={e => set(k, e.target.checked)}/>
      <span>{label}</span>
    </label>
  )

  const save = async () => {
    setBusy(true)
    try {
      const p = await saveDiscountPolicy(form)
      setSaved(p); setForm(p)
      onSuccess('Discount settings saved')
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save the discount settings') }
    finally { setBusy(false) }
  }

  return (
    <section className="settings-section">
      <div className="settings-section-header"><Percent size={15}/><span>Discounts</span></div>
      <p className="dc-intro">Control where discounts can be given and how much. Applies to every user — anything outside these limits is refused when saving.</p>

      <div className="dc-grid">
        <div className="dc-card">
          <div className="dc-card-head"><FileText size={14}/> Sales documents <small>Proposals, proforma invoices, sales invoices</small></div>
          {toggle('salesEnabled', 'Allow discounts on sales documents')}
          {pctField('salesMaxPct', 'Maximum discount per line', form.salesEnabled ? 'The highest Disc % a line can have.' : 'Discounts are off — the Disc % field is hidden.', form.salesEnabled)}
        </div>
        <div className="dc-card">
          <div className="dc-card-head"><ShoppingBag size={14}/> POS register</div>
          {toggle('posEnabled', 'Allow discounts at the POS')}
          {pctField('posMaxLinePct', 'Maximum discount per item', form.posEnabled ? 'The highest Disc % on an item in the cart.' : 'Discounts are off at the POS.', form.posEnabled)}
          {pctField('posMaxBillPct', 'Maximum bill discount', 'The whole-bill discount, as a % of the bill.', form.posEnabled)}
        </div>
      </div>

      {canEdit ? (
        <div className="dc-actions">
          <button type="button" className="coa-btn-outline" onClick={() => saved && setForm(saved)} disabled={!dirty || busy}><RotateCcw size={13}/> Reset</button>
          <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={!dirty || busy}><Save size={13}/> {busy ? 'Saving…' : 'Save Changes'}</button>
        </div>
      ) : <p className="dc-intro">Only Admins can change these settings.</p>}
    </section>
  )
}
