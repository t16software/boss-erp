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
}: Props) {
  const [open, setOpen] = useState(false)
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const wrapRef  = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const calcPos = useCallback(() => {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect()
      setDropPos({ top: r.bottom, left: r.left, width: r.width })
    }
  }, [])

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

  // Filter options by the typed query (searches both primary and secondary)
  const q = value.toLowerCase().trim()
  const filtered = q
    ? options.filter(
        o =>
          o.primary.toLowerCase().includes(q) ||
          o.secondary?.toLowerCase().includes(q),
      )
    : options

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
        style={{
          width: '100%',
          boxSizing: 'border-box',
          ...(hasError ? { borderColor: '#ef4444', boxShadow: '0 0 0 2px rgba(239,68,68,0.15)' } : {}),
        }}
        onFocus={openDropdown}
        onChange={e => {
          onChange(e.target.value)
          openDropdown()
        }}
      />
      {open && !disabled && dropPos && (
        <div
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
            filtered.map(o => (
              <div
                key={o.id}
                style={{
                  padding: '0.45rem 0.75rem',
                  cursor: 'pointer',
                  fontSize: '0.83rem',
                  display: 'flex',
                  gap: '0.5rem',
                  alignItems: 'center',
                  borderBottom: '1px solid #f1f5f9',
                  background: selectedId != null && selectedId === o.id ? '#eff6ff' : undefined,
                }}
                onMouseDown={e => e.preventDefault()} // prevent input blur before click fires
                onClick={() => {
                  onSelect(o)
                  setOpen(false)
                }}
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
        </div>
      )}
    </div>
  )
}
