/**
 * GST module — shared non-visual pieces: the server's answers (server/routes/gst.ts), money / date formats,
 * return periods (month / quarter / financial year / custom dates) and the data hook. The building blocks
 * that render are in gstUi.tsx.
 */
import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'
import type { GstSettings } from '../../types'

// ── Server types ─────────────────────────────────────────────────────────────

export type Freq = 'monthly' | 'quarterly'
export type Tri = { i: number; c: number; s: number }
export type Heads = { txval: number; iamt: number; camt: number; samt: number; csamt: number }
export type { GstSettings }
export const DEFAULT_GST_SETTINGS: GstSettings = {
  businessType: 'regular', filingFrequency: 'monthly', compositionRate: 1,
  reverseCharge: false, eInvoicing: false, hsnMandatory: false, turnoverAbove5Cr: false, registeredFrom: null,
}
export type GstinState = 'none' | 'valid' | 'format' | 'checksum' | 'state'
export type CompanyInfo = { name: string; gstin: string; gstinStatus: GstinState; state: string; stateName: string }
export type Filing = { id: number; arn: string; filedOn: string; filedBy: string; notes: string }
export type ReturnKind = 'GSTR1' | 'GSTR3B' | 'CMP08'
export type ReturnStatus = { type: ReturnKind; label: string; due: string; status: 'filed' | 'open' | 'due' | 'overdue'; filing: Filing | null }
export type CalPeriod = { period: string; frequency: Freq; from: string; to: string; returns: ReturnStatus[] }
/** The return a view's dates belong to */
export type Ret = { period: string; frequency: Freq; fp: string; from: string; to: string; exact: boolean; filing: ReturnStatus | null }
/** The server's answer when GST does not apply: GST off, no GSTIN, not registered, or dates before registration */
export type Inactive = { reason: 'off' | 'no-gstin' | 'unregistered' | 'before'; registeredFrom: string | null }
export type Issue = { id: string; level: 'error' | 'warning' | 'info'; title: string; detail: string; count: number; docs: string[]; fix: string }

// ── Formats ──────────────────────────────────────────────────────────────────

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const inr = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** ₹ without paise, for cards */
export const inr0 = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`
export const triSum = (t: Tri) => r2(t.i + t.c + t.s)
export const taxOf = (h: Heads) => r2(h.iamt + h.camt + h.samt + h.csamt)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** 2026-11-05 → 5 Nov 2026 */
export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MON[m - 1]} ${y}`
}
export const monthName = (ym: string, long = false) => `${(long ? MONTH : MON)[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
/** A return period: "November 2026" or "Oct – Dec 2026" */
export function periodName(period: string, freq: Freq) {
  if (freq === 'monthly') return monthName(period, true)
  const m = Number(period.slice(5, 7))
  return `${MON[m - 3]} – ${MON[m - 1]} ${period.slice(0, 4)}`
}
/** Days from today to a date (negative: past) */
export function daysUntil(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  const [ty, tm, td] = localToday().split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000)
}
export const errText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong.'

/** "Filed 9 Dec 2026", "Due in 3 days", "Overdue by 5 days", "Due 11 Jan 2027" */
export function statusText(r: ReturnStatus) {
  if (r.status === 'filed') return `Filed ${fmtDate(r.filing?.filedOn)}`
  const d = daysUntil(r.due)
  if (r.status === 'open') return `Due ${fmtDate(r.due)}`
  if (r.status === 'overdue') return `Overdue by ${-d} day${d === -1 ? '' : 's'}`
  return d === 0 ? 'Due today' : `Due in ${d} day${d === 1 ? '' : 's'}`
}

// ── Loading ──────────────────────────────────────────────────────────────────

/** GET a GST endpoint. While a new answer loads the last one stays on screen (loading = true). */
export function useGst<T>(path: string) {
  const [tick, setTick] = useState(0)
  const key = `${path}#${tick}`
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({ key: '', data: null, error: '' })
  useEffect(() => {
    let alive = true
    api.get<T>(path)
      .then(data => { if (alive) setState({ key, data, error: '' }) })
      .catch(e => { if (alive) setState(s => ({ key, data: s.data, error: errText(e) })) })
    return () => { alive = false }
  }, [path, key])
  return { data: state.data, error: state.key === key ? state.error : '', loading: state.key !== key, reload: () => setTick(t => t + 1) }
}
export const q = (p: { from: string; to: string }) => `from=${p.from}&to=${p.to}`

// ── Periods ──────────────────────────────────────────────────────────────────

export type PeriodMode = 'month' | 'quarter' | 'fy' | 'custom'
export type Period = { mode: PeriodMode; from: string; to: string }

const pad = (n: number) => String(n).padStart(2, '0')
const lastDayOf = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(y, m, 0).getDate())}` }
const addMonths = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}` }
/** The quarter's last month (Indian quarters: Apr–Jun … Jan–Mar) */
export const quarterEnd = (ym: string) => `${ym.slice(0, 4)}-${pad(Math.ceil(Number(ym.slice(5, 7)) / 3) * 3)}`
const fyOf = (ym: string) => Number(ym.slice(5, 7)) >= 4 ? Number(ym.slice(0, 4)) : Number(ym.slice(0, 4)) - 1

export const monthPeriod = (ym: string): Period => ({ mode: 'month', from: `${ym}-01`, to: lastDayOf(ym) })
export const quarterPeriod = (ym: string): Period => { const e = quarterEnd(ym); return { mode: 'quarter', from: `${addMonths(e, -2)}-01`, to: lastDayOf(e) } }
export const fyPeriod = (fy: number): Period => ({ mode: 'fy', from: `${fy}-04-01`, to: `${fy + 1}-03-31` })

/** The period most likely being filed: last month until the 20th, then this month (quarterly: its quarter) */
export function defaultPeriod(freq: Freq): Period {
  const today = localToday()
  const base = Number(today.slice(8, 10)) <= 20 ? addMonths(today.slice(0, 7), -1) : today.slice(0, 7)
  return freq === 'quarterly' ? quarterPeriod(base) : monthPeriod(base)
}
export function periodText(p: Period) {
  switch (p.mode) {
    case 'month': return monthName(p.from.slice(0, 7), true)
    case 'quarter': return `${MON[Number(p.from.slice(5, 7)) - 1]} – ${MON[Number(p.to.slice(5, 7)) - 1]} ${p.to.slice(0, 4)}`
    case 'fy': return `FY ${p.from.slice(0, 4)}-${p.to.slice(2, 4)}`
    default: return `${fmtDate(p.from)} – ${fmtDate(p.to)}`
  }
}
/** The previous / next month, quarter or year */
export const shiftPeriod = (p: Period, dir: 1 | -1): Period => {
  const ym = p.from.slice(0, 7)
  if (p.mode === 'month') return monthPeriod(addMonths(ym, dir))
  if (p.mode === 'quarter') return quarterPeriod(addMonths(ym, dir * 3))
  if (p.mode === 'fy') return fyPeriod(Number(p.from.slice(0, 4)) + dir)
  return p
}
/** The same time as another kind of period (by its last month, never after this month) */
export const convertPeriod = (p: Period, mode: PeriodMode): Period => {
  const ym = p.to.slice(0, 7) > localToday().slice(0, 7) ? localToday().slice(0, 7) : p.to.slice(0, 7)
  if (mode === 'month') return monthPeriod(ym)
  if (mode === 'quarter') return quarterPeriod(ym)
  if (mode === 'fy') return fyPeriod(fyOf(ym))
  return { ...p, mode: 'custom' }
}
/** Choices for the period select, newest first (nothing after the current period) */
export function periodChoices(mode: PeriodMode): Period[] {
  const now = localToday().slice(0, 7)
  if (mode === 'month') return Array.from({ length: 36 }, (_, i) => monthPeriod(addMonths(now, -i)))
  if (mode === 'quarter') return Array.from({ length: 12 }, (_, i) => quarterPeriod(addMonths(quarterEnd(now), -3 * i)))
  if (mode === 'fy') return Array.from({ length: 6 }, (_, i) => fyPeriod(fyOf(now) - i))
  return []
}
