/**
 * "Columns" — show or hide a list's columns; the choice is kept in this browser per list.
 *
 *   const cols = useColumns('products', [{ key: 'type', label: 'Type' }, { key: 'hsn', label: 'HSN', hidden: true }, …])
 *   <ColumnPicker {...cols}/>            … in the toolbar
 *   {cols.show('type') && <th>Type</th>} … and the same for each cell
 *
 * Columns marked `locked` are always shown (e.g. the name) and listed greyed out.
 */
import { useEffect, useRef, useState } from 'react'
import { Columns3, Check } from 'lucide-react'

export type ColumnDef = { key: string; label: string; hidden?: boolean; locked?: boolean }
const storeKey = (list: string) => `boss.columns.${list}`

export function useColumns(list: string, defs: ColumnDef[]) {
  const defaults = () => new Set(defs.filter(d => d.hidden && !d.locked).map(d => d.key))
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(storeKey(list))
      if (raw) { const keys = JSON.parse(raw) as string[]; return new Set(keys.filter(k => defs.some(d => d.key === k && !d.locked))) }
    } catch { /* private mode or bad JSON — the defaults */ }
    return defaults()
  })
  const save = (next: Set<string>) => { setHidden(next); try { localStorage.setItem(storeKey(list), JSON.stringify([...next])) } catch { /* not kept */ } }
  return {
    defs,
    hidden,
    show: (key: string) => !hidden.has(key),
    toggle: (key: string) => { const n = new Set(hidden); if (n.has(key)) n.delete(key); else n.add(key); save(n) },
    showAll: () => save(new Set()),
    reset: () => save(defaults()),
    /** How many of these columns are on (for colSpan) */
    count: defs.filter(d => !hidden.has(d.key)).length,
  }
}

export default function ColumnPicker({ defs, hidden, toggle, showAll, reset }: ReturnType<typeof useColumns>) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  const off = defs.filter(d => !d.locked && hidden.has(d.key)).length
  return (
    <div className="colpick" ref={ref}>
      <button type="button" className={`coa-btn-outline colpick-btn${open ? ' open' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(o => !o)}
        title="Show or hide columns">
        <Columns3 size={14}/> Columns{off > 0 && <em>{off} hidden</em>}
      </button>
      {open && (
        <div className="colpick-menu" role="dialog" aria-label="Columns">
          <div className="colpick-head">Show columns</div>
          <ul>
            {defs.map(d => {
              const on = d.locked || !hidden.has(d.key)
              return (
                <li key={d.key}>
                  <label className={d.locked ? 'locked' : ''} title={d.locked ? 'Always shown' : undefined}>
                    <input type="checkbox" checked={on} disabled={d.locked} onChange={() => toggle(d.key)}/>
                    <span className="colpick-box" aria-hidden>{on && <Check size={11} strokeWidth={3}/>}</span>
                    {d.label}
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="colpick-foot">
            <button type="button" onClick={showAll}>Show all</button>
            <button type="button" onClick={reset}>Default</button>
          </div>
        </div>
      )}
    </div>
  )
}
