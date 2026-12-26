/**
 * SearchSelect — a searchable drop-in for a <select> of records (customers, vendors, products, accounts,
 * employees …): type to filter (word by word, name or code), ↑ ↓ Enter to pick, and only values from the list —
 * text that matches nothing is cleared when the field is left (SearchCombo strict).
 *
 *   <SearchSelect value={form.vendorId} onChange={v => set('vendorId', Number(v) || 0)}
 *     options={vendors.map(v => ({ value: v.id, label: v.name, hint: v.code }))} placeholder="Search vendor…"/>
 *
 * The empty value ('' / 0 / null) means nothing chosen; `emptyLabel` is shown then (e.g. "All customers").
 */
import { useState } from 'react'
import SearchCombo from './SearchCombo'

export type SelectOption = { value: string | number; label: string; hint?: string }

export default function SearchSelect({ value, onChange, options, placeholder = 'Type to search…', emptyLabel, className = 'coa-input', disabled, hasError, style, ariaLabel, onCreate, createLabel }: {
  value: string | number | null | undefined
  onChange: (value: string | number) => void
  options: SelectOption[]
  placeholder?: string
  /** Shown while nothing is chosen (a filter's "All …") */
  emptyLabel?: string
  className?: string
  disabled?: boolean
  hasError?: boolean
  style?: React.CSSProperties
  ariaLabel?: string
  /** Offer "+ Add …" when the typed text names no option (e.g. add a contact right here) */
  onCreate?: (text: string) => void | Promise<number | string | null | undefined>
  createLabel?: (text: string) => string
}) {
  const chosen = value === null || value === undefined || value === '' || value === 0 ? undefined : options.find(o => String(o.value) === String(value))
  const [text, setText] = useState(chosen?.label ?? '')
  // Keep the text in step with a value set from outside (a form opened for editing, a reset, the list loading)
  const key = `${value ?? ''}|${chosen?.label ?? ''}`
  const [seen, setSeen] = useState(key)
  // Cleared by our own typing (the text stopped matching): keep what is being typed
  const [ownClear, setOwnClear] = useState(false)
  if (seen !== key) { setSeen(key); if (ownClear && !chosen) setOwnClear(false); else setText(chosen?.label ?? '') }
  return (
    <SearchCombo
      options={options.map(o => ({ id: o.value, primary: o.label, secondary: o.hint }))}
      value={text}
      onChange={setText}
      onSelect={o => { setText(o.primary); onChange(o.id) }}
      selectedId={chosen ? chosen.value : null}
      strict
      onClear={() => { if (chosen) { setOwnClear(true); onChange('') } }}
      placeholder={emptyLabel ?? placeholder}
      ariaLabel={ariaLabel ?? emptyLabel ?? placeholder}
      inputClassName={className}
      wrapperStyle={style}
      disabled={disabled}
      hasError={hasError}
      onCreate={onCreate}
      createLabel={createLabel}
    />
  )
}
