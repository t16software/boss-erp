/**
 * Business Control → Number Series — how every auto-numbered record is numbered: prefix (with
 * optional {FY} {YYYY} {YY} {MM}), digits and start number, per series. The server hands out the
 * numbers (server/lib/numberSeries.ts); this page shows the next number each series will give.
 */
import { useEffect, useMemo, useState } from 'react'
import { Hash, Save, RotateCcw, Undo2 } from 'lucide-react'
import { api } from '../../services/api'
import { useShell } from '../../contexts/ShellContext'
import { useLatest } from '../../services/useLatest'

type Series = {
  key: string; label: string; group: string; defaultPrefix: string; defaultDigits: number
  /** Modules the series belongs to — shown only when one of them is on ([] = always) */
  modules?: string[]
  prefix: string; digits: number; start: number; next: string; custom: boolean
}
type Draft = Record<string, { prefix: string; digits: number; start: number }>

const PREFIX_RE = /^(?:[A-Za-z0-9/._-]|\{(?:FY|YYYY|YY|MM)\}){0,24}$/
const TOKENS = ['{FY}', '{YYYY}', '{YY}', '{MM}']

/** The prefix with today's date parts (same rule as the server; FY from April) */
function render(prefix: string, d = new Date()) {
  const y = d.getFullYear(), m = d.getMonth() + 1, fy = m >= 4 ? y : y - 1
  return prefix.replace(/\{FY\}/g, `${String(fy).slice(-2)}-${String(fy + 1).slice(-2)}`)
    .replace(/\{YYYY\}/g, String(y)).replace(/\{YY\}/g, String(y).slice(-2)).replace(/\{MM\}/g, String(m).padStart(2, '0'))
}

export default function NumberSeriesSection({ canEdit, onSuccess, onError }: { canEdit: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<Series[] | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [busy, setBusy] = useState(false)
  // Only the series of modules this organisation has (installed / in its plan)
  const { moduleAccess } = useShell()
  const available = (s: Series) => !s.modules?.length || s.modules.some(m => (moduleAccess as Record<string, boolean | undefined>)[m])

  const take = (list: Series[]) => {
    setRows(list)
    setDraft(Object.fromEntries(list.map(s => [s.key, { prefix: s.prefix, digits: s.digits, start: s.start }])))
  }
  // Loaded once — not again after a toast, which would reset the edits
  const onErrorRef = useLatest(onError)
  useEffect(() => { api.get<Series[]>('/config/number-series').then(take).catch(e => onErrorRef.current(e instanceof Error ? e.message : 'Could not load the number series')) }, [onErrorRef])

  const changed = useMemo(() => (rows ?? []).filter(s => {
    const d = draft[s.key]
    return d && (d.prefix !== s.prefix || d.digits !== s.digits || d.start !== s.start)
  }), [rows, draft])
  const bad = (k: string) => !PREFIX_RE.test(draft[k]?.prefix ?? '')
  const set = (k: string, patch: Partial<Draft[string]>) => setDraft(d => ({ ...d, [k]: { ...d[k], ...patch } }))

  /** What the next record would get with the draft settings */
  const preview = (s: Series) => {
    const d = draft[s.key]
    if (!d) return s.next
    if (d.prefix === s.prefix && d.digits === s.digits && d.start === s.start) return s.next
    const prefix = render(d.prefix)
    // Same prefix as today's: continue from the number in use; a new prefix starts at the start number
    const used = render(s.prefix) === prefix ? Number(s.next.slice(prefix.length)) - 1 : 0
    return `${prefix}${String(Math.max((Number.isFinite(used) ? used : 0) + 1, d.start || 1)).padStart(d.digits, '0')}`
  }

  const save = async () => {
    if (changed.some(s => bad(s.key))) { onError('Fix the highlighted prefixes first.'); return }
    setBusy(true)
    try {
      take(await api.put<Series[]>('/config/number-series', Object.fromEntries(changed.map(s => [s.key, draft[s.key]]))))
      onSuccess(`Number series saved (${changed.length})`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save the number series') }
    finally { setBusy(false) }
  }

  const groups = useMemo(() => {
    const m = new Map<string, Series[]>()
    for (const s of rows ?? []) if (available(s)) m.set(s.group, [...(m.get(s.group) ?? []), s])
    return [...m.entries()]
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, moduleAccess])

  return (
    <section className="settings-section">
      <div className="settings-section-header"><Hash size={15}/><span>Number Series</span></div>
      <p className="ns-intro">
        How each record is numbered. The prefix may include <code>{'{FY}'}</code> (25-26), <code>{'{YYYY}'}</code>, <code>{'{YY}'}</code> or <code>{'{MM}'}</code> —
        e.g. <code>INV/{'{FY}'}/</code> gives <b>INV/25-26/0001</b> and starts again from the start number each financial year.
        Numbering continues from the highest number already used with the same prefix; changing the prefix starts a new run.
      </p>
      {rows === null ? <p className="ns-intro">Loading…</p> : (
        <div className="ns-table-wrap">
          <table className="coa-table ns-table">
            <thead><tr><th>Series</th><th>Prefix</th><th>Digits</th><th>Start from</th><th>Next number</th><th/></tr></thead>
            <tbody>
              {groups.map(([group, list]) => [
                <tr key={`g-${group}`} className="ns-group"><td colSpan={6}>{group}</td></tr>,
                ...list.map(s => {
                  const d = draft[s.key] ?? { prefix: s.prefix, digits: s.digits, start: s.start }
                  const isDefault = d.prefix === s.defaultPrefix && d.digits === s.defaultDigits && d.start === 1
                  return (
                    <tr key={s.key}>
                      <td className="ns-label">{s.label}</td>
                      <td>
                        <input className={`coa-input ns-prefix${bad(s.key) ? ' input-error' : ''}`} value={d.prefix} maxLength={40} disabled={!canEdit}
                          list="ns-tokens" placeholder="(none)" onChange={e => set(s.key, { prefix: e.target.value.replace(/\s/g, '') })}
                          title="Letters, numbers, / . _ - and {FY} {YYYY} {YY} {MM}"/>
                      </td>
                      <td>
                        <select className="coa-input ns-digits" value={d.digits} disabled={!canEdit} onChange={e => set(s.key, { digits: Number(e.target.value) })}>
                          {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </td>
                      <td>
                        <input className="coa-input ns-start" type="number" min={1} value={d.start} disabled={!canEdit}
                          onChange={e => set(s.key, { start: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}/>
                      </td>
                      <td><code className="ns-next">{bad(s.key) ? '—' : preview(s) || '—'}</code></td>
                      <td>
                        {canEdit && !isDefault && (
                          <button type="button" className="coa-btn-edit" title={`Back to the original format (${s.defaultPrefix}${'0'.repeat(s.defaultDigits - 1)}1)`}
                            onClick={() => set(s.key, { prefix: s.defaultPrefix, digits: s.defaultDigits, start: 1 })}><Undo2 size={13}/></button>
                        )}
                      </td>
                    </tr>
                  )
                }),
              ])}
            </tbody>
          </table>
          <datalist id="ns-tokens">{TOKENS.map(t => <option key={t} value={t}/>)}</datalist>
        </div>
      )}
      {canEdit ? (
        <div className="dc-actions">
          <button type="button" className="coa-btn-outline" onClick={() => rows && take(rows)} disabled={!changed.length || busy}><RotateCcw size={13}/> Reset</button>
          <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={!changed.length || busy}>
            <Save size={13}/> {busy ? 'Saving…' : changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save Changes'}
          </button>
        </div>
      ) : <p className="ns-intro">Only Admins can change number series.</p>}
    </section>
  )
}
