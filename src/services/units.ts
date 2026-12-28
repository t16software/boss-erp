/**
 * Quantities follow their unit. Things you count — Nos, Pcs, Box, Set, Pair, Dozen, Pack, Bag, Roll, Job … — are
 * whole numbers: a quantity box steps 10 → 9 → 8 (not 9.99), and 9.5 becomes 10 when you leave it
 * (services/numberInputs.ts). Things you measure — Kg, g, Litre, ml, Metre, cm, Ton, Sqft, hours … — and any other
 * unit take decimals, to 3 places.
 */
const COUNTED = new Set([
  'no', 'nos', 'number', 'numbers', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'each', 'ea',
  'box', 'boxes', 'set', 'sets', 'pair', 'pairs', 'prs', 'dozen', 'doz', 'dzn',
  'pack', 'packs', 'pac', 'packet', 'packets', 'pkt', 'pkg', 'bag', 'bags', 'roll', 'rolls', 'rol', 'sheet', 'sheets',
  'bottle', 'bottles', 'btl', 'carton', 'cartons', 'ctn', 'bundle', 'bundles', 'bdl', 'tin', 'tins', 'can', 'cans',
  'jar', 'jars', 'tube', 'tubes', 'strip', 'strips', 'card', 'cards', 'book', 'books', 'ream', 'reams', 'cup', 'cups',
  'plate', 'plates', 'bunch', 'bunches', 'job', 'jobs', 'visit', 'visits', 'trip', 'trips', 'seat', 'seats', 'person',
  'persons', 'pax',
])

/** The units to choose from (UnitSelect) — the commonest first */
export const UNITS: string[] = [
  'Nos', 'Pcs', 'Kg', 'g', 'Litre', 'ml', 'Metre', 'cm', 'Box', 'Pack', 'Set', 'Pair', 'Dozen', 'Bag', 'Roll', 'Sheet',
  'Bottle', 'Carton', 'Bundle', 'Ton', 'Quintal', 'mm', 'Ft', 'Inch', 'Sq ft', 'Sq m', 'Hr', 'Day', 'Job',
]

/** What a unit is called, to search by ("kilo" finds Kg) */
export const UNIT_NAMES: Record<string, string> = {
  Nos: 'numbers', Pcs: 'pieces', Kg: 'kilogram', g: 'gram', Litre: 'liquid', ml: 'millilitre', Metre: 'length',
  cm: 'centimetre', mm: 'millimetre', Ft: 'feet', Inch: 'length', 'Sq ft': 'square feet', 'Sq m': 'square metre',
  Ton: '1000 kg', Quintal: '100 kg', Dozen: '12', Hr: 'hour', Day: 'days', Job: 'service',
}

/** A unit that is counted in whole numbers */
export const isCountedUnit = (unit?: string | null) => COUNTED.has(String(unit ?? '').trim().toLowerCase().replace(/\.$/, ''))

/**
 * Props for a quantity box of this unit: its step and lowest value — `positive`: more than zero (else zero allowed).
 * A counted unit's box is marked `data-whole` so it rounds to a whole number when left.
 */
export function qtyProps(unit?: string | null, positive = false) {
  return isCountedUnit(unit)
    ? { step: 1, min: positive ? 1 : 0, 'data-whole': '' }
    : { step: 0.001, min: positive ? 0.001 : 0 }
}
