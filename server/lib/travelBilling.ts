/**
 * Tours & Travel — money side: coupons, sales invoices for bookings, vehicle / driver clashes, driver payout.
 *
 * Invoices go through insertSalesInvoice (routes/sales-flow.ts), so they post to the ledger like any
 * other sales invoice. Services are not stocked: lines carry no product, so no stock moves.
 * The advance already taken is booked as a receipt:
 *   advance ≥ total  → invoice is created Paid (the invoice's own receipt)
 *   advance < total  → invoice Posted, plus an ADV-<invoice no> receipt (Dr Cash, Cr Receivable)
 */
import type { PoolClient } from 'pg'
import { RuleError } from './sales-rules.js'
import { insertSalesInvoice } from '../routes/sales-flow.js'
import { postVoucher, accountFor, round2 } from './sales-effects.js'
import type { Discount } from './travelFare.js'

export type CouponScope = 'cab' | 'tour' | 'bus'
type Q = Pick<PoolClient, 'query'>

// ── Coupons ───────────────────────────────────────────────────────────────────
/**
 * A coupon that may be used for this kind of booking and amount, as a Discount.
 * Throws a readable RuleError when it can't be used.
 */
export async function couponDiscount(db: Q, tenantId: number, code: string, scope: CouponScope, amount: number, on: string): Promise<Discount & { code: string; id: number }> {
  const { rows } = await db.query('SELECT *, valid_from::text AS vf, valid_to::text AS vt FROM travel_coupons WHERE tenant_id = $1 AND UPPER(code) = UPPER($2)', [tenantId, code.trim()])
  const c = rows[0]
  if (!c || !c.active) throw new RuleError(`Coupon "${code}" is not valid.`)
  if (c.applies_to !== 'all' && c.applies_to !== scope) throw new RuleError(`Coupon ${c.code} is only for ${({ cab: 'cab bookings', tour: 'tour packages', bus: 'bus tickets' } as Record<string, string>)[c.applies_to]}.`)
  const day = on.slice(0, 10)
  if (c.vf && day < c.vf) throw new RuleError(`Coupon ${c.code} starts on ${c.vf}.`)
  if (c.vt && day > c.vt) throw new RuleError(`Coupon ${c.code} has expired.`)
  if (c.max_uses > 0 && c.used_count >= c.max_uses) throw new RuleError(`Coupon ${c.code} has been fully used.`)
  if (Number(c.min_amount) > 0 && amount < Number(c.min_amount)) throw new RuleError(`Coupon ${c.code} needs a booking of at least ₹${Number(c.min_amount).toLocaleString('en-IN')}.`)
  return { id: c.id, code: c.code, type: c.kind, value: Number(c.value), max: Number(c.max_discount) || undefined, label: `Coupon ${c.code}` }
}
export const useCoupon = (db: Q, id: number) => db.query('UPDATE travel_coupons SET used_count = used_count + 1 WHERE id = $1', [id])

/** Manual discount from a form: { discountType: 'pct' | 'flat' | 'none', discountValue } */
export function manualDiscount(b: Record<string, unknown>): Discount | null {
  const type = String(b.discountType ?? 'none'), value = Math.round((Number(b.discountValue) || 0) * 100) / 100
  if (type === 'none' || !(value > 0)) return null
  if (type !== 'pct' && type !== 'flat') throw new RuleError('Unknown discount type.')
  if (value < 0 || (type === 'pct' && value > 100)) throw new RuleError('Discount is not valid.')
  return { type, value }
}

// ── Customers ─────────────────────────────────────────────────────────────────
/** The customer for a booking: matched by phone (last 10 digits), then by name; created when new */
export async function customerFor(db: Q, tenantId: number, name: string, phone: string, email: string, group = 'Travel', address = ''): Promise<number> {
  const digits = phone.replace(/\D/g, '').slice(-10)
  if (digits.length >= 8) {
    const { rows } = await db.query(
      `SELECT id FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND RIGHT(regexp_replace(phone, '\\D', '', 'g'), 10) = $2 ORDER BY id LIMIT 1`, [tenantId, digits])
    if (rows[0]) return rows[0].id
  }
  const { rows: byName } = await db.query('SELECT id FROM customers WHERE tenant_id = $1 AND deleted_at IS NULL AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1', [tenantId, name.trim()])
  if (byName[0]) return byName[0].id
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customers:${tenantId}`])
  const { rows: [{ n }] } = await db.query(
    `SELECT COALESCE(MAX(SUBSTRING(code FROM 2)::int), 0) + 1 AS n FROM customers WHERE tenant_id = $1 AND code ~ '^C[0-9]+$'`, [tenantId])
  const { rows } = await db.query(
    `INSERT INTO customers (tenant_id, code, name, cust_group, email, phone, address) VALUES ($1,$2,$3,$6,$4,$5,$7) RETURNING id`,
    [tenantId, 'C' + String(n).padStart(3, '0'), name.trim().slice(0, 120), email.slice(0, 120), phone.slice(0, 30), group, address.slice(0, 1000)])
  return rows[0].id
}

// ── Invoices ──────────────────────────────────────────────────────────────────
export type InvoiceLine = { productName: string; qty: number; unitPrice: number; taxPct: number; unit?: string }

/** Raise the sales invoice for a booking and book its advance. Runs inside the caller's transaction. */
export async function invoiceBooking(c: PoolClient, tenantId: number, p: {
  customer: { name: string; phone: string; email: string }; date: string; lines: InvoiceLine[]; advance: number; notes: string; by: string
}) {
  const customerId = await customerFor(c, tenantId, p.customer.name, p.customer.phone, p.customer.email)
  const lines = p.lines.filter(l => l.qty > 0 && l.unitPrice > 0)
  if (!lines.length) throw new RuleError('Nothing to bill — the amount is zero.')
  const gross = round2(lines.reduce((s, l) => s + round2(l.qty * l.unitPrice * (1 + l.taxPct / 100)), 0))
  const paid = p.advance > 0 && p.advance >= gross - 0.01
  const inv = await insertSalesInvoice(c, tenantId, {
    date: p.date, customerId, status: paid ? 'Paid' : 'Posted', taxMode: 'exclusive', notes: p.notes, updatedBy: p.by, billTo: p.customer.name,
    items: lines.map(l => ({ ...l, unit: l.unit ?? 'Nos', discountPct: 0 })),
  })
  const advance = round2(Math.min(p.advance, gross))
  if (!paid && advance > 0) {
    await postVoucher(c, tenantId, `ADV-${inv.sinvNo}`, p.date, '', [
      { coaCode: await accountFor(c, tenantId, 'cash'), debit: advance, credit: 0, narration: `Advance received — ${inv.sinvNo}` },
      { coaCode: await accountFor(c, tenantId, 'receivable'), debit: 0, credit: advance, narration: `Advance received — ${inv.sinvNo}` },
    ])
  }
  return { ...inv, status: paid ? 'Paid' : 'Posted', advance }
}

// ── Vehicle / driver clashes ──────────────────────────────────────────────────
export type Clash = { kind: 'booking' | 'trip'; ref: string; who: 'vehicle' | 'driver'; from: string; to: string; label: string }

/**
 * Other cab bookings and Fleet trips that hold this vehicle or driver in [from, to].
 * A started trip holds them until it ends; a scheduled one for 4 hours from its time.
 */
export async function clashes(db: Q, tenantId: number, o: { vehicleId: number | null; driverId: number | null; from: Date; to: Date; bookingId?: number | null; tripId?: number | null }): Promise<Clash[]> {
  if (!o.vehicleId && !o.driverId) return []
  const [{ rows: bk }, { rows: tr }] = await Promise.all([
    db.query(
      `SELECT b.booking_no, b.vehicle_id, b.driver_id, b.customer_name, b.start_at AS f,
              COALESCE(b.end_at, b.start_at + make_interval(mins => GREATEST(240, (b.est_hours * 60)::int))) AS t
         FROM travel_bookings b
        WHERE b.tenant_id = $1 AND b.status = 'Assigned' AND b.id <> COALESCE($4::int, 0)
          AND (b.vehicle_id = $2 OR b.driver_id = $3)
          AND b.start_at < $6 AND COALESCE(b.end_at, b.start_at + make_interval(mins => GREATEST(240, (b.est_hours * 60)::int))) > $5`,
      [tenantId, o.vehicleId, o.driverId, o.bookingId ?? null, o.from, o.to]),
    db.query(
      `SELECT t.trip_no, t.vehicle_id, t.driver_id, t.customer_name, t.status, COALESCE(t.started_at, t.scheduled_at) AS f,
              CASE WHEN t.status = 'Started' THEN GREATEST(NOW(), t.started_at) + INTERVAL '2 hours' ELSE t.scheduled_at + INTERVAL '4 hours' END AS t
         FROM fleet_trips t
        WHERE t.tenant_id = $1 AND t.status IN ('Scheduled','Started') AND t.id <> COALESCE($4::int, 0)
          AND (t.vehicle_id = $2 OR t.driver_id = $3) AND COALESCE(t.started_at, t.scheduled_at) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM travel_bookings b WHERE b.fleet_trip_id = t.id)
          AND COALESCE(t.started_at, t.scheduled_at) < $6
          AND (CASE WHEN t.status = 'Started' THEN GREATEST(NOW(), t.started_at) + INTERVAL '2 hours' ELSE t.scheduled_at + INTERVAL '4 hours' END) > $5`,
      [tenantId, o.vehicleId, o.driverId, o.tripId ?? null, o.from, o.to]),
  ])
  const who = (r: { vehicle_id: number | null }) => (o.vehicleId && r.vehicle_id === o.vehicleId ? 'vehicle' : 'driver') as Clash['who']
  return [
    ...bk.map(r => ({ kind: 'booking' as const, ref: r.booking_no, who: who(r), from: r.f.toISOString(), to: r.t.toISOString(), label: r.customer_name })),
    ...tr.map(r => ({ kind: 'trip' as const, ref: r.trip_no, who: who(r), from: r.f.toISOString(), to: r.t.toISOString(), label: `${r.status}${r.customer_name ? ` · ${r.customer_name}` : ''}` })),
  ]
}

// ── Driver payout ─────────────────────────────────────────────────────────────
/** What the driver earns for a completed booking, from the driver's pay rule */
export function driverPayout(rule: { pay_type: string; pay_rate: number | string } | undefined, fare: { taxable: number; km: number; days: number }): number {
  if (!rule) return 0
  const rate = Number(rule.pay_rate) || 0
  switch (rule.pay_type) {
    case 'per_trip': return round2(rate)
    case 'percent': return round2(fare.taxable * rate / 100)
    case 'per_km': return round2(fare.km * rate)
    case 'per_day': return round2(Math.max(1, fare.days) * rate)
    default: return 0
  }
}
