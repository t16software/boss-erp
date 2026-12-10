/**
 * Cab fare calculation — the one place fares are worked out (estimate, quote and final bill).
 *
 *   local       base fare covers a package (e.g. 4 h / 40 km); extra km and extra hours on top
 *   outstation  per km on max(actual km, minimum km per day × days) + driver allowance per day
 *   transfer    flat fare (airport / station) covering some km; extra km on top
 *   daily       rental per day (covering km per day) + extra km + driver allowance per day
 *
 * Night charge: once per night the driver is on duty — every night of a multi-day trip, plus a
 * night when the trip starts before 06:00 or ends at / after 22:00 (organisation's time zone).
 * GST applies to the fare; tolls and parking are passed on at cost, without GST.
 */
export type PlanType = 'local' | 'outstation' | 'transfer' | 'daily'
export type Tariff = {
  name: string; plan_type: PlanType; base_fare: number; included_km: number; included_hours: number
  per_km: number; per_hour: number; min_km_per_day: number; driver_allowance: number; night_charge: number; gst_pct: number
}
/** Discount on the fare before GST: a percentage (optionally capped) or a flat amount */
export type Discount = { type: 'pct' | 'flat'; value: number; max?: number; label?: string }
export type FareInput = { startAt: Date; endAt?: Date | null; km: number; hours?: number | null; tolls?: number; parking?: number; timeZone?: string; discount?: Discount | null }
export type FareLine = { label: string; amount: number }
export type Fare = {
  lines: FareLine[]; gross: number; discount: number; discountLabel: string; taxable: number; gstPct: number; gst: number; tolls: number; parking: number; total: number
  days: number; nights: number; km: number; chargeableKm: number; hours: number
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
const n = (v: unknown) => Math.max(0, Number(v) || 0)

/** Calendar date (YYYY-MM-DD) and hour of a moment in a time zone */
function local(d: Date, timeZone: string) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const get = (t: string) => p.find(x => x.type === t)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) }
}

export function calculateFare(t: Tariff, input: FareInput): Fare {
  const tz = input.timeZone || 'Asia/Kolkata'
  const start = input.startAt
  const end = input.endAt && input.endAt > start ? input.endAt : null
  const s = local(start, tz), e = end ? local(end, tz) : s
  const days = Math.max(1, Math.round((Date.parse(`${e.date}T00:00:00Z`) - Date.parse(`${s.date}T00:00:00Z`)) / 86_400_000) + 1)
  const hours = r2(end ? (end.getTime() - start.getTime()) / 3_600_000 : n(input.hours))
  const km = r2(n(input.km))
  const endHour = end ? e.hour : null
  const nightCount = (days - 1) + (s.hour < 6 ? 1 : 0) + (endHour != null && endHour >= 22 ? 1 : 0)

  const lines: FareLine[] = []
  const add = (label: string, amount: number) => { if (r2(amount) > 0) lines.push({ label, amount: r2(amount) }) }
  let chargeableKm = km
  const base = n(t.base_fare), perKm = n(t.per_km), perHour = n(t.per_hour)
  const inclKm = n(t.included_km), inclHours = n(t.included_hours)

  switch (t.plan_type) {
    case 'local': {
      add(`Package${inclHours || inclKm ? ` (${inclHours ? `${inclHours} h` : ''}${inclHours && inclKm ? ' / ' : ''}${inclKm ? `${inclKm} km` : ''})` : ''}`, base)
      const exKm = Math.max(0, km - inclKm), exH = Math.max(0, Math.ceil(hours) - inclHours)
      add(`Extra ${r2(exKm)} km × ₹${perKm}`, exKm * perKm)
      add(`Extra ${exH} h × ₹${perHour}`, exH * perHour)
      break
    }
    case 'outstation': {
      const minKm = n(t.min_km_per_day) * days
      chargeableKm = Math.max(km, minKm)
      add('Base fare', base)
      add(`${r2(chargeableKm)} km × ₹${perKm}${chargeableKm > km ? ` (minimum ${n(t.min_km_per_day)} km/day × ${days})` : ''}`, chargeableKm * perKm)
      add(`Driver allowance ${days} day${days > 1 ? 's' : ''} × ₹${n(t.driver_allowance)}`, days * n(t.driver_allowance))
      break
    }
    case 'transfer': {
      add(`Transfer fare${inclKm ? ` (up to ${inclKm} km)` : ''}`, base)
      const exKm = Math.max(0, km - inclKm)
      add(`Extra ${r2(exKm)} km × ₹${perKm}`, exKm * perKm)
      break
    }
    case 'daily': {
      add(`Rental ${days} day${days > 1 ? 's' : ''} × ₹${base}`, days * base)
      const allowedKm = inclKm * days, exKm = Math.max(0, km - allowedKm)
      add(`Extra ${r2(exKm)} km × ₹${perKm}${allowedKm ? ` (beyond ${allowedKm} km)` : ''}`, exKm * perKm)
      add(`Driver allowance ${days} day${days > 1 ? 's' : ''} × ₹${n(t.driver_allowance)}`, days * n(t.driver_allowance))
      break
    }
  }
  const nights = n(t.night_charge) > 0 ? nightCount : 0
  add(`Night charge ${nights} × ₹${n(t.night_charge)}`, nights * n(t.night_charge))

  const gross = r2(lines.reduce((sum, l) => sum + l.amount, 0))
  const discount = discountOn(gross, input.discount)
  const taxable = r2(gross - discount)
  const gstPct = n(t.gst_pct)
  const gst = r2(taxable * gstPct / 100)
  const tolls = r2(n(input.tolls)), parking = r2(n(input.parking))
  return { lines, gross, discount, discountLabel: discount ? input.discount?.label || discountText(input.discount!) : '', taxable, gstPct, gst, tolls, parking, total: r2(taxable + gst + tolls + parking), days, nights, km, chargeableKm: r2(chargeableKm), hours }
}

/** Discount amount on a gross amount — never more than the amount itself */
export function discountOn(gross: number, d: Discount | null | undefined): number {
  if (!d || !(Number(d.value) > 0) || gross <= 0) return 0
  let amt = d.type === 'pct' ? gross * Math.min(100, Number(d.value)) / 100 : Number(d.value)
  if (d.type === 'pct' && Number(d.max) > 0) amt = Math.min(amt, Number(d.max))
  return r2(Math.min(gross, amt))
}
export const discountText = (d: Discount) => d.type === 'pct' ? `Discount ${Number(d.value)}%` : 'Discount'
