/**
 * GST → Rate Slabs: the GST rates offered on product create / edit (the default one is pre-selected).
 * A table of the slabs, each with its rate and how it splits (CGST + SGST within the state, IGST across states);
 * changes are kept on the page until saved.
 */
import { useEffect, useMemo, useState } from 'react'
import { BadgePercent, Check, Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import type { GstRate } from '../../types'
import { usePageAccess } from '../../services/rolePermissions'
import './GstRateSlabs.css'

/** Rates in use in India — offered as one-tap picks when adding a slab */
const QUICK_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40]

const newId = () => Math.random().toString(36).slice(2, 10)
const fmtRate = (n: number) => `${Number(n.toFixed(3))}%`
/** Colour family by rate: nil, low, standard, high */
const tone = (r: number) => r === 0 ? 'nil' : r <= 5 ? 'low' : r <= 12 ? 'mid' : r <= 18 ? 'std' : 'high'

type Draft = { label: string; rate: string }
const rateError = (rate: string) => {
  if (rate.trim() === '') return 'Enter the rate.'
  const n = Number(rate)
  return Number.isNaN(n) || n < 0 || n > 100 ? 'Rate must be between 0 and 100.' : ''
}

export default function GstRateSlabs({ rates, onSave, canWrite: canWriteIn }: {
  rates: GstRate[]
  onSave: (rates: GstRate[]) => Promise<void>
  canWrite: boolean
}) {
  // Roles & Permissions: GST settings & rate slabs → edit
  const canPage = usePageAccess()
  const canWrite = canWriteIn && canPage('gst.setup', 'edit')
  const [list, setList] = useState<GstRate[]>(rates)
  useEffect(() => { setList(rates) }, [rates])
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>({ label: '', rate: '' })
  const [draftErr, setDraftErr] = useState<{ label?: string; rate?: string }>({})
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const sorted = useMemo(() => [...list].sort((a, b) => a.rate - b.rate || a.label.localeCompare(b.label)), [list])
  const dirty = JSON.stringify(list) !== JSON.stringify(rates)
  const defaultSlab = list.find(r => r.isDefault)

  const check = (d: Draft, exceptId: string | null) => {
    const label = d.label.trim()
    const err = {
      label: !label ? 'Enter a name.' : list.some(r => r.id !== exceptId && r.label.trim().toLowerCase() === label.toLowerCase() && String(r.rate) === String(Number(d.rate))) ? 'This slab already exists.' : '',
      rate: rateError(d.rate),
    }
    setDraftErr(err)
    return !err.label && !err.rate
  }
  const startAdd = () => { setEditing(null); setDraft({ label: '', rate: '' }); setDraftErr({}); setAdding(true) }
  const startEdit = (r: GstRate) => { setAdding(false); setDraft({ label: r.label, rate: String(r.rate) }); setDraftErr({}); setEditing(r.id) }
  const cancel = () => { setAdding(false); setEditing(null); setDraftErr({}) }
  const commit = () => {
    if (!check(draft, editing)) return
    const label = draft.label.trim(), rate = Number(draft.rate)
    if (editing) setList(prev => prev.map(r => r.id === editing ? { ...r, label, rate } : r))
    else setList(prev => [...prev, { id: newId(), label, rate, isDefault: prev.length === 0 }])
    cancel()
  }
  const remove = (id: string) => setList(prev => {
    const next = prev.filter(r => r.id !== id)
    // The default goes with it: the next slab becomes the default so new products still get one
    if (prev.find(r => r.id === id)?.isDefault && next.length) next[0] = { ...next[0], isDefault: true }
    return next
  })
  const makeDefault = (id: string) => setList(prev => prev.map(r => ({ ...r, isDefault: r.id === id })))

  const save = async () => {
    setSaving(true); setNotice(null)
    try {
      await onSave(list)
      setNotice({ ok: true, text: 'Rate slabs saved.' })
      window.setTimeout(() => setNotice(null), 2500)
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Could not save the rate slabs.' })
    } finally { setSaving(false) }
  }

  const formRow = (key: string) => (
    <tr key={key} className="gsl-row-edit" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') cancel() }}>
      <td data-label="Rate">
        <div className="gsl-rate-input">
          <input className={`coa-input${draftErr.rate ? ' input-error' : ''}`} type="number" inputMode="decimal" min={0} max={100} step="0.01" placeholder="18"
            aria-label="Rate" autoFocus={!editing} value={draft.rate} onChange={e => setDraft(d => ({ ...d, rate: e.target.value }))}/>
          <b>%</b>
        </div>
        {draftErr.rate && <em className="gsl-err">{draftErr.rate}</em>}
      </td>
      <td data-label="Name">
        <input className={`coa-input${draftErr.label ? ' input-error' : ''}`} maxLength={60} placeholder="e.g. Standard" aria-label="Name"
          autoFocus={!!editing} value={draft.label} onChange={e => setDraft(d => ({ ...d, label: e.target.value }))}/>
        {draftErr.label && <em className="gsl-err">{draftErr.label}</em>}
      </td>
      <td colSpan={3} className="gsl-quick-cell">
        <div className="gsl-quick" aria-label="Common rates">
          <span>Quick pick</span>
          {QUICK_RATES.map(q => (
            <button key={q} type="button" className={`gsl-chip${draft.rate !== '' && Number(draft.rate) === q ? ' on' : ''}`}
              onClick={() => setDraft(d => ({ ...d, rate: String(q) }))}>{fmtRate(q)}</button>
          ))}
        </div>
      </td>
      <td className="gsl-actions">
        <button type="button" className="gsl-icon-btn ok" onClick={commit} title={editing ? 'Done' : 'Add slab'}><Check size={15}/></button>
        <button type="button" className="gsl-icon-btn" onClick={cancel} title="Cancel"><X size={15}/></button>
      </td>
    </tr>
  )

  return (
    <section className="gsl">
      <div className="gsl-panel">
        <header className="gsl-head">
          <div className="gsl-head-icon"><BadgePercent size={18}/></div>
          <div className="gsl-head-text">
            <h2>GST rate slabs</h2>
            <p>The GST rates offered when you add or edit a product. The <Star size={12} className="gsl-star-inline"/> default is picked for new products.</p>
          </div>
          <div className="gsl-stats">
            <span><b>{list.length}</b> slab{list.length === 1 ? '' : 's'}</span>
            {defaultSlab && <span>Default <b>{fmtRate(defaultSlab.rate)}</b></span>}
          </div>
          {canWrite && !adding && (
            <button type="button" className="coa-btn-primary gsl-add-btn" onClick={startAdd}><Plus size={14}/> Add slab</button>
          )}
        </header>

        <div className="gsl-table-wrap">
          <table className="gsl-table">
            <thead>
              <tr>
                <th style={{ width: 120 }}>Rate</th>
                <th>Name</th>
                <th>Within state</th>
                <th>Across states</th>
                <th style={{ width: 130 }}>Default</th>
                {canWrite && <th style={{ width: 96 }} className="gsl-actions">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {sorted.map(r => editing === r.id ? formRow(r.id) : (
                <tr key={r.id} className={r.isDefault ? 'is-default' : ''}>
                  <td data-label="Rate"><span className={`gsl-rate gsl-tone-${tone(r.rate)}`}>{fmtRate(r.rate)}</span></td>
                  <td data-label="Name" className="gsl-name">{r.label || <i>Unnamed</i>}</td>
                  <td data-label="Within state" className="gsl-split">
                    {r.rate === 0 ? <span className="gsl-muted">Nil / exempt</span> : <><span className="gsl-nw">CGST {fmtRate(r.rate / 2)}</span> <span className="gsl-plus">+</span> <span className="gsl-nw">SGST {fmtRate(r.rate / 2)}</span></>}
                  </td>
                  <td data-label="Across states" className="gsl-split">{r.rate === 0 ? <span className="gsl-muted">—</span> : <>IGST {fmtRate(r.rate)}</>}</td>
                  <td data-label="Default">
                    {r.isDefault
                      ? <span className="gsl-default"><Star size={12} fill="currentColor"/> Default</span>
                      : canWrite
                        ? <button type="button" className="gsl-make-default" onClick={() => makeDefault(r.id)} title="Pick this rate for new products"><Star size={12}/> Set default</button>
                        : <span className="gsl-muted">—</span>}
                  </td>
                  {canWrite && (
                    <td className="gsl-actions">
                      <button type="button" className="gsl-icon-btn" onClick={() => startEdit(r)} title="Edit"><Pencil size={14}/></button>
                      <button type="button" className="gsl-icon-btn danger" onClick={() => remove(r.id)} title="Remove"><Trash2 size={14}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {canWrite && adding && formRow('new')}
              {!list.length && !adding && (
                <tr><td colSpan={canWrite ? 6 : 5} className="gsl-empty">No GST rate slabs yet.{canWrite ? ' Click "Add slab" to create one.' : ''}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {notice && !dirty && <div className={`gsl-notice${notice.ok ? '' : ' err'}`}>{notice.ok ? <Check size={14}/> : <X size={14}/>} {notice.text}</div>}

      {canWrite && dirty && (
        <div className="gsl-savebar" role="status">
          <span>You have unsaved changes to the rate slabs.</span>
          {notice && !notice.ok && <span className="gsl-err">{notice.text}</span>}
          <div className="gsl-savebar-actions">
            <button type="button" className="coa-btn-outline" disabled={saving} onClick={() => { setList(rates); cancel() }}>Discard</button>
            <button type="button" className="coa-btn-primary" disabled={saving || adding || !!editing} onClick={() => void save()}>{saving ? 'Saving…' : 'Save rates'}</button>
          </div>
        </div>
      )}
    </section>
  )
}
