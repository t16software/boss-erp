/**
 * Settings → Invoice: business defaults used when a new invoice is started (Quick Invoice and new
 * sales invoices) — numbering, due days, GST, units, default notes. Saved via PUT /api/config/invoice-defaults.
 * How documents look (layout, seal, signature, bank details, terms) is set once in
 * Business Control → Templates, so it is not repeated here.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Save, RotateCcw, ScrollText, Palette, ExternalLink } from 'lucide-react'
import { api } from '../../services/api'
import { useShell } from '../../contexts/ShellContext'

export type InvoiceDefaults = {
  invoicePrefix: string
  dueDays: number
  gstType: 'intra' | 'inter' | 'lut'
  defaultTaxPct: number
  defaultUnit: string
  placeOfSupply: string
  lutNo: string
  notes: string
}

const GST_RATES = [0, 5, 12, 18, 28]
const UNITS = ['Nos', 'Pcs', 'Box', 'Kg', 'Ltr', 'Mtr', 'Set', 'Job', 'Hrs']

type Props = {
  canEdit: boolean
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

export default function InvoiceDefaultsTab({ canEdit, onSuccess, onError }: Props) {
  const [saved, setSaved]   = useState<InvoiceDefaults | null>(null)
  const { onSettingsTabChange } = useShell()
  const [draft, setDraft]   = useState<InvoiceDefaults | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get<InvoiceDefaults>('/config/invoice-defaults')
      .then(d => { setSaved(d); setDraft(d) })
      .catch(() => onError('Could not load invoice settings'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!draft || !saved) return <section className="settings-section"><p className="inv-def-loading">Loading invoice settings…</p></section>

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = <K extends keyof InvoiceDefaults>(k: K, v: InvoiceDefaults[K]) => setDraft(p => p && ({ ...p, [k]: v }))

  const save = async () => {
    setSaving(true)
    try {
      const d = await api.put<InvoiceDefaults>('/config/invoice-defaults', draft)
      setSaved(d); setDraft(d)
      onSuccess('Invoice defaults saved')
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save invoice settings')
    } finally {
      setSaving(false)
    }
  }


  return (
    <>
      <section className="settings-section">
        <div className="settings-section-header">
          <FileText size={15}/>
          <span>Numbering, Dates &amp; Tax</span>
        </div>
        <div className="settings-grid-2">
          <div className="settings-field">
            <span>Invoice numbers</span>
            <button type="button" className="coa-btn-outline" style={{ alignSelf: 'flex-start' }} onClick={() => onSettingsTabChange('numbering')}>Set in Number Series →</button>
            <small className="inv-def-hint">Prefix, digits and start number for invoices and every other document are set in Business Control → Number Series.</small>
          </div>
          <label className="settings-field">
            <span>Payment due (days after invoice date)</span>
            <input type="number" min={0} max={365} value={draft.dueDays} disabled={!canEdit}
              onChange={e => set('dueDays', Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))))}/>
            <small className="inv-def-hint">{draft.dueDays === 0 ? 'Due immediately' : `Due ${draft.dueDays} days after the invoice date`} · a customer's own payment terms take priority</small>
          </label>
          <label className="settings-field">
            <span>GST type</span>
            <select value={draft.gstType} disabled={!canEdit} onChange={e => set('gstType', e.target.value as InvoiceDefaults['gstType'])}>
              <option value="intra">CGST + SGST (within the state)</option>
              <option value="inter">IGST (to another state)</option>
              <option value="lut">SEZ / Export under LUT (zero-rated)</option>
            </select>
          </label>
          <label className="settings-field">
            <span>Default GST rate for new lines</span>
            <select value={draft.defaultTaxPct} disabled={!canEdit} onChange={e => set('defaultTaxPct', Number(e.target.value))}>
              {GST_RATES.map(r => <option key={r} value={r}>{r}%</option>)}
            </select>
          </label>
          <label className="settings-field">
            <span>Default unit</span>
            <input list="inv-def-units" value={draft.defaultUnit} maxLength={12} disabled={!canEdit}
              onChange={e => set('defaultUnit', e.target.value)}/>
            <datalist id="inv-def-units">{UNITS.map(u => <option key={u} value={u}/>)}</datalist>
          </label>
          <label className="settings-field">
            <span>Place of supply</span>
            <input value={draft.placeOfSupply} maxLength={60} disabled={!canEdit}
              onChange={e => set('placeOfSupply', e.target.value)} placeholder="e.g. Tamil Nadu (33)"/>
          </label>
          <label className="settings-field">
            <span>LUT number (for SEZ / export supplies)</span>
            <input value={draft.lutNo} maxLength={30} disabled={!canEdit}
              onChange={e => set('lutNo', e.target.value.toUpperCase())} placeholder="e.g. AD330419005022P"/>
            <small className="inv-def-hint">Printed with the "supply under LUT without payment of IGST" declaration</small>
          </label>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-header">
          <ScrollText size={15}/>
          <span>Default Notes</span>
        </div>
        <label className="settings-field">
          <span>Pre-filled in the notes of each new invoice (can be changed per invoice)</span>
          <textarea rows={2} maxLength={500} value={draft.notes} disabled={!canEdit} onChange={e => set('notes', e.target.value)}
            placeholder="e.g. Thank you for your business."/>
        </label>
      </section>

      <section className="settings-section inv-def-design">
        <div className="settings-section-header">
          <Palette size={15}/>
          <span>Invoice Design</span>
        </div>
        <p className="inv-def-hint" style={{ margin: 0 }}>
          Layout (Modern / Classic), document colour, seal, signature, bank details and terms &amp; conditions are set once in
          <b> Business Control → Templates</b> and used by every invoice, quotation, purchase order and letter.
        </p>
        <Link to="/templates" className="coa-btn-outline inv-def-design-link"><ExternalLink size={13}/> Open Templates</Link>
      </section>

      {canEdit ? (
        <div className="inv-def-actions">
          {dirty && <span className="inv-def-dirty">Unsaved changes</span>}
          <button type="button" className="coa-btn-outline" disabled={!dirty || saving} onClick={() => setDraft(saved)}>
            <RotateCcw size={13}/> Discard
          </button>
          <button type="button" className="coa-btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
            <Save size={13}/> {saving ? 'Saving…' : 'Save invoice defaults'}
          </button>
        </div>
      ) : (
        <p className="inv-def-hint">Only an Admin or Finance Manager can change invoice defaults.</p>
      )}
    </>
  )
}
