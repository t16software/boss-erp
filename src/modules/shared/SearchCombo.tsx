/**
 * SearchCombo — reusable searchable dropdown for any entity.
 *
 * Usage (customer select):
 *   <SearchCombo
 *     options={customers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
 *     value={custQuery}
 *     onChange={setCustQuery}
 *     onSelect={opt => handleCustomerChange(opt.id as number)}
 *     selectedId={form.customerId || null}
 *     placeholder="Type to search customer…"
 *   />
 *
 * Usage (product suggest, free-form OK):
 *   <SearchCombo
 *     options={products.map(p => ({ id: p.id, primary: p.name, secondary: p.code }))}
 *     value={item.description}
 *     onChange={v => updateItem(idx, 'description', v)}
 *     onSelect={opt => { ... fill other fields ... }}
 *     placeholder="Product name"
 *     inputClassName="po-item-input wide"
 *   />
 */
import { useState, useRef, useEffect, useCallback } from 'react'

export type ComboOption = {
  id: number | string
  primary: string     // main label — shown in input after selection and in dropdown
  secondary?: string  // shorter code / SKU — shown bold & small at left in dropdown
}

type Props = {
  options: ComboOption[]
  /** Controlled text value of the input field. */
  value: string
  /** Called on every keystroke. */
  onChange: (v: string) => void
  /** Called when the user picks an option from the dropdown. */
  onSelect: (opt: ComboOption) => void
  /** Highlights the currently-selected option in the list. */
  selectedId?: number | string | null
  placeholder?: string
  /** CSS class applied to the `<input>`. Defaults to `coa-input`. */
  inputClassName?: string
  /** Inline style applied to the outer wrapper `<div>`. */
  wrapperStyle?: React.CSSProperties
  disabled?: boolean
  /** Show red error border on the input */
  hasError?: boolean
  /**
   * Only values from the list: when the field is left after typing, text that matches an option exactly picks
   * that option; anything else is cleared (with `onClear`) — so a document can't keep a selection the text no
   * longer shows (pick a customer, then type more → leave the field → cleared).
   */
  strict?: boolean
  /** Strict: clear the selection (only the id — the text is handled here). Called as soon as typing stops matching
   *  the chosen option, and again when the field is left with text that matches nothing. */
  onClear?: () => void
  /** Accessible name (defaults to the placeholder) */
  ariaLabel?: string
  /** Offer "+ Add …" when the typed text names no option (e.g. add a customer right here). When it returns the new
   *  record's id (a promise), the option is selected as soon as it appears in `options` — as if it had been picked. */
  onCreate?: (text: string) => void | Promise<number | string | null | undefined>
  /** The label of that option (default: Add “text”) */
  createLabel?: (text: string) => string
  /** The list opens at least this wide, kept on screen (a narrow box such as a unit) */
  minListWidth?: number
}

export default function SearchCombo({
  options,
  value,
  onChange,
  onSelect,
  selectedId,
  placeholder = 'Type to search…',
  inputClassName = 'coa-input',
  wrapperStyle,
  disabled,
  hasError,
  strict = false,
  onClear,
  minListWidth = 0,
  ariaLabel,
  onCreate,
  createLabel = t => `Add “${t}”`,
}: Props) {
  const [open, setOpen] = useState(false)
  // Typed since the last pick? Only then is the text checked on leaving (tabbing through changes nothing)
  const typed = useRef(false)
  const pick = (o: ComboOption) => { typed.current = false; onSelect(o); setOpen(false) }
  const settle = () => {
    if (!strict || !typed.current) return
    typed.current = false
    const t = value.trim().toLowerCase()
    if (!t) { onClear?.(); return }
    const exact = options.find(o => o.primary.trim().toLowerCase() === t)
    if (!exact) { onChange(''); onClear?.(); return }
    if (selectedId != null && exact.id === selectedId) { if (value !== exact.primary) onChange(exact.primary) }
    else onSelect(exact)
  }
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const wrapRef  = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const calcPos = useCallback(() => {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect()
      const width = Math.max(r.width, minListWidth)
      setDropPos({ top: r.bottom, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width })
    }
  }, [minListWidth])

  const openDropdown = () => {
    calcPos()
    setOpen(true)
  }

  // Re-calculate position on scroll / resize while open so the dropdown tracks the input
  useEffect(() => {
    if (!open) return
    window.addEventListener('scroll', calcPos, true)
    window.addEventListener('resize', calcPos)
    return () => {
      window.removeEventListener('scroll', calcPos, true)
      window.removeEventListener('resize', calcPos)
    }
  }, [open, calcPos])

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Filter by the typed words — every word must appear in the name or the code (e.g. "tyre 155" finds "Tyre 155/70")
  const words = value.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const all = words.length
    ? options.filter(o => { const hay = `${o.primary} ${o.secondary ?? ''}`.toLowerCase(); return words.every(w => hay.includes(w)) })
    : options
  // Long lists: show the first ones; typing narrows them down
  const LIMIT = 200
  const filtered = all.slice(0, LIMIT)
  // "+ Add …" — the typed text names no option exactly
  const typedText = value.trim()
  const showCreate = !!onCreate && !!typedText && !options.some(o => o.primary.trim().toLowerCase() === typedText.toLowerCase())
  const rows = filtered.length + (showCreate ? 1 : 0)
  // A record added from "+ Add …": picked as soon as it shows up in the options
  const [pendingId, setPendingId] = useState<number | string | null>(null)
  const create = () => {
    setOpen(false)
    const r = onCreate?.(typedText)   // the form takes the focus; leaving this field then clears the unmatched text
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      void (r as Promise<number | string | null | undefined>).then(id => { if (id != null) setPendingId(id) }).catch(() => {})
    }
  }
  useEffect(() => {
    if (pendingId == null) return
    const o = options.find(x => x.id === pendingId)
    if (o) { setPendingId(null); typed.current = false; onSelect(o) }
  }, [pendingId, options, onSelect])

  // Keyboard: ↑ ↓ move, Enter picks, Esc closes
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const [seenQuery, setSeenQuery] = useState(value)
  if (seenQuery !== value) { setSeenQuery(value); setActive(0) }
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { openDropdown(); return }
      setActive(i => e.key === 'ArrowDown' ? Math.min(rows - 1, i + 1) : Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      if (open && filtered[active]) { e.preventDefault(); pick(filtered[active]) }
      else if (showCreate && (active === filtered.length || filtered.length === 0)) { e.preventDefault(); create() }
      else if (strict && typed.current) { e.preventDefault(); setOpen(false); settle() }   // nothing to pick: drop the text now
    } else if (e.key === 'Escape') {
      if (open) { e.stopPropagation(); setOpen(false) }
      settle()
    }
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative', ...wrapperStyle }}>
      <input maxLength={120}
        ref={inputRef}
        className={[inputClassName, hasError ? 'input-error' : ''].filter(Boolean).join(' ') || undefined}
        type="text"
        placeholder={placeholder}
        value={value}
        autoComplete="off"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-label={ariaLabel ?? placeholder}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          ...(hasError ? { borderColor: '#ef4444', boxShadow: '0 0 0 2px rgba(239,68,68,0.15)' } : {}),
        }}
        onFocus={openDropdown}
        onChange={e => {
          typed.current = true
          onChange(e.target.value)
          // Strict: the moment the text stops naming the chosen option, the choice is dropped (the text stays while
          // typing; on leaving it either matches an option exactly or is removed) — a save can't use a stale pick
          if (strict && selectedId != null && selectedId !== '' && selectedId !== 0) {
            const sel = options.find(o => o.id === selectedId)
            if (!sel || sel.primary.trim().toLowerCase() !== e.target.value.trim().toLowerCase()) onClear?.()
          }
          openDropdown()
        }}
        onKeyDown={onKeyDown}
        onBlur={() => { setOpen(false); settle() }}
      />
      {open && !disabled && dropPos && (
        <div
          ref={listRef}
          role="listbox"
          style={{
            position: 'fixed',
            top: dropPos.top,
            left: dropPos.left,
            width: dropPos.width,
            zIndex: 9999,
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: 6,
            boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
            maxHeight: 220,
            overflowY: 'auto',
          }}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: '0.5rem 0.75rem', color: '#94a3b8', fontSize: '0.82rem' }}>
              No matches
            </div>
          ) : (
            filtered.map((o, i) => (
              <div
                key={o.id}
                data-i={i}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                style={{
                  padding: '0.45rem 0.75rem',
                  cursor: 'pointer',
                  fontSize: '0.83rem',
                  display: 'flex',
                  gap: '0.5rem',
                  alignItems: 'center',
                  borderBottom: '1px solid #f1f5f9',
                  background: i === active ? '#e0e7ff' : selectedId != null && selectedId === o.id ? '#eff6ff' : undefined,
                }}
                onMouseDown={e => e.preventDefault()} // prevent input blur before click fires
                onClick={() => pick(o)}
              >
                {o.secondary && (
                  <span
                    style={{
                      fontWeight: 700,
                      color: '#0f172a',
                      fontSize: '0.75rem',
                      flexShrink: 0,
                      background: '#f1f5f9',
                      borderRadius: 3,
                      padding: '0 4px',
                      lineHeight: '18px',
                    }}
                  >
                    {o.secondary}
                  </span>
                )}
                <span style={{ color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {o.primary}
                </span>
              </div>
            ))
          )}
          {showCreate && (
            <div
              data-i={filtered.length}
              role="option"
              aria-selected={active === filtered.length}
              className="combo-create"
              onMouseEnter={() => setActive(filtered.length)}
              onMouseDown={e => e.preventDefault()}
              onClick={create}
              style={{
                padding: '0.5rem 0.75rem', cursor: 'pointer', fontSize: '0.83rem', fontWeight: 600, color: '#1d4ed8',
                display: 'flex', alignItems: 'center', gap: '0.4rem', borderTop: '1px solid #e2e8f0',
                background: active === filtered.length ? '#e0e7ff' : '#f8fafc',
              }}
            >
              <span aria-hidden="true" style={{ fontSize: '1rem', lineHeight: 1 }}>+</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{createLabel(typedText)}</span>
            </div>
          )}
          {all.length > LIMIT && (
            <div style={{ padding: '0.4rem 0.75rem', color: '#94a3b8', fontSize: '0.75rem' }}>{all.length - LIMIT} more — type to narrow down</div>
          )}
        </div>
      )}
    </div>
  )
}
