/**
 * The unit of a line or a product: type to search the units (services/units.ts) and pick one — not free text. A
 * unit a record already has that isn't in the list (an older spelling) stays offered. Leaving the box without
 * picking one keeps the unit it had.
 */
import { useState, type CSSProperties } from 'react'
import SearchCombo from './SearchCombo'
import { UNITS, UNIT_NAMES } from '../../services/units'

export function UnitSelect({ value, onChange, disabled, className = 'coa-input', style, title, ariaLabel = 'Unit' }: {
  value: string | null | undefined
  onChange: (unit: string) => void
  disabled?: boolean
  /** The box's class (the form's input style) */
  className?: string
  /** Its size in the row */
  style?: CSSProperties
  title?: string
  ariaLabel?: string
}) {
  const v = value ?? ''
  const units = v && !UNITS.includes(v) ? [v, ...UNITS] : UNITS
  const [text, setText] = useState(v)
  // Set from outside (a product picked, the form opened): show it
  const [seen, setSeen] = useState(v)
  if (seen !== v) { setSeen(v); setText(v) }
  const isUnit = (t: string) => units.some(u => u.toLowerCase() === t.trim().toLowerCase())
  return (
    // Opened: the box empties (the unit shows greyed) so the whole list is offered — typing narrows it.
    // Left without picking: the unit it had comes back.
    <div title={title} style={{ minWidth: 0, ...style }} onFocus={() => setText('')} onBlur={() => setText(t => isUnit(t) ? t : v)}>
      <SearchCombo
        options={units.map(u => ({ id: u, primary: u, secondary: UNIT_NAMES[u] }))}
        value={text}
        onChange={setText}
        onSelect={o => { setText(o.primary); onChange(String(o.id)) }}
        selectedId={v || null}
        strict
        placeholder={v || 'Unit'}
        ariaLabel={ariaLabel}
        inputClassName={className}
        wrapperStyle={{ width: '100%' }}
        disabled={disabled}
        minListWidth={190}
      />
    </div>
  )
}
