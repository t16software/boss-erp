/**
 * Accounts → Trial Balance · Day Book · Cash Flow · Bank Reconciliation (server: routes/books.ts),
 * and in Tally style Profit & Loss A/c and Balance Sheet in Tally's two-sided format (from the trial balance).
 * The books an accountant reads every day: one period bar (From – To, branch), Export CSV and Print on each.
 */
import { Fragment, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Printer, Search, Upload, X, ChevronDown, ChevronRight } from 'lucide-react'
import type { Branch } from '../../types'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'
import { useLatest } from '../../services/useLatest'
import './AccountBooks.css'
import { tallyGroup, tallyOrder, TALLY_GROUPS, type AccountingStyle } from '../../services/accountingStyle'

export type BooksTab = 'tb' | 'daybook' | 'cashflow' | 'bankreco' | 'pl' | 'bs'
type Props = { tab: BooksTab; branches: Branch[]; canWrite: boolean; onError: (m: string) => void; onSuccess: (m: string) => void; onOpenStatement: (code: string) => void; accountingStyle?: AccountingStyle }

const money = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const drcr = (n: number) => n === 0 ? '—' : `${money(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`
const fmtDay = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
const fyStart = () => { const t = localToday(); const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7)); return `${m >= 4 ? y : y - 1}-04-01` }
const TITLES: Record<BooksTab, string> = { tb: 'Trial Balance', daybook: 'Day Book', cashflow: 'Cash Flow Statement', bankreco: 'Bank Reconciliation', pl: 'Profit & Loss A/c', bs: 'Balance Sheet' }

function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click(); URL.revokeObjectURL(url)
}

export default function AccountBooks({ tab, branches, canWrite, onError, onSuccess, onOpenStatement, accountingStyle = 'boss' }: Props) {
  const tally = accountingStyle === 'tally'
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(localToday())
  const [branch, setBranch] = useState('')
  const [csv, setCsv] = useState<(() => void) | null>(null)
  const qs = `from=${from}&to=${to}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`
  return (
    <div className="ab">
      <div className="ab-bar">
        <h2 className="ab-title">{TITLES[tab]}</h2>
        <div className="ab-filters">
          <label className="ab-date">From<input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)}/></label>
          <label className="ab-date">To<input type="date" value={to} min={from} max={localToday()} onChange={e => e.target.value && setTo(e.target.value)}/></label>
          {branches.length > 1 && tab !== 'bankreco' && (
            <select className="coa-filter-select" value={branch} onChange={e => setBranch(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {branches.map(b => <option key={b.id} value={b.code}>{b.code} — {b.name}</option>)}
            </select>
          )}
          <button type="button" className="coa-btn-outline" onClick={() => csv?.()} disabled={!csv}><Download size={14}/> Export</button>
          <button type="button" className="coa-btn-outline" onClick={() => window.print()}><Printer size={14}/> Print</button>
        </div>
      </div>
      <p className="ab-print-sub">{fmtDay(from)} – {fmtDay(to)}{branch ? ` · Branch ${branch}` : ''}</p>
      {tab === 'tb' && <TrialBalance qs={qs} onError={onError} setCsv={setCsv} onOpenStatement={onOpenStatement} tally={tally}/>}
      {tab === 'daybook' && <DayBook qs={qs} onError={onError} setCsv={setCsv} tally={tally}/>}
      {tab === 'cashflow' && <CashFlow qs={qs} onError={onError} setCsv={setCsv}/>}
      {(tab === 'pl' || tab === 'bs') && <FinalAccounts kind={tab} qs={qs} onError={onError} setCsv={setCsv} onOpenStatement={onOpenStatement}/>}
      {tab === 'bankreco' && <BankReco from={from} to={to} canWrite={canWrite} onError={onError} onSuccess={onSuccess} setCsv={setCsv}/>}
    </div>
  )
}

type SetCsv = (f: (() => void) | null) => void

/** Load JSON for a view; reloads when the query changes, never in a loop on errors */
function useLoad<T>(url: string, onError: (m: string) => void, tick = 0) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const err = useLatest(onError)
  useEffect(() => {
    let live = true
    setLoading(true)
    api.get<T>(url).then(d => { if (live) setData(d) }).catch(e => { if (live) err.current(e instanceof Error ? e.message : 'Could not load') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [url, tick, err])
  return { data, loading }
}

// ── Trial balance ──────────────────────────────────────────────────────────────
type TbAccount = { code: string; name: string; type: string; group: string; opening: number; debit: number; credit: number; closing: number }
type Tb = { accounts: TbAccount[]; totals: { openingDr: number; openingCr: number; debit: number; credit: number; closingDr: number; closingCr: number }; difference: number; openingDifference: number }
const TYPES = ['Asset', 'Liability', 'Equity', 'Income', 'Expense']
const TYPE_LABEL: Record<string, string> = { Asset: 'Assets', Liability: 'Liabilities', Equity: 'Capital & equity', Income: 'Income', Expense: 'Expenses' }

function TrialBalance({ qs, onError, setCsv, onOpenStatement, tally }: { qs: string; onError: (m: string) => void; setCsv: SetCsv; onOpenStatement: (c: string) => void; tally: boolean }) {
  const { data, loading } = useLoad<Tb>(`/books/trial-balance?${qs}`, onError)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  // BOSS: by account type. Tally: by Tally group, in Tally's order (Capital Account … Indirect Expenses)
  const groups = useMemo(() => {
    const accounts = data?.accounts ?? []
    const keys = tally
      ? [...new Set(accounts.map(a => tallyGroup(a)))].sort((x, y) => tallyOrder(x) - tallyOrder(y))
      : TYPES
    return keys.map(k => {
      const rows = accounts.filter(a => (tally ? tallyGroup(a) : a.type) === k)
      const s = (f: (a: TbAccount) => number) => rows.reduce((x, a) => x + f(a), 0)
      return { type: k, label: tally ? k : TYPE_LABEL[k], rows, opening: s(a => a.opening), debit: s(a => a.debit), credit: s(a => a.credit), closing: s(a => a.closing) }
    }).filter(g => g.rows.length)
  }, [data, tally])
  useEffect(() => {
    if (!data) { setCsv(null); return }
    setCsv(() => () => downloadCsv('trial-balance.csv', [
      ['Code', tally ? 'Ledger' : 'Account', tally ? 'Under (Group)' : 'Group', 'Opening', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr'],
      ...data.accounts.map(a => [a.code, a.name, tally ? tallyGroup(a) : a.group, a.opening, a.debit, a.credit, a.closing > 0 ? a.closing : '', a.closing < 0 ? -a.closing : '']),
      ['', 'Total', '', '', data.totals.debit, data.totals.credit, data.totals.closingDr, data.totals.closingCr],
    ]))
  }, [data, setCsv, tally])
  if (loading && !data) return <p className="ab-empty">Loading…</p>
  if (!data?.accounts.length) return <p className="ab-empty">No balances or postings in this period.</p>
  const toggle = (t: string) => setClosed(s => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  return (<>
    {Math.abs(data.difference) >= 0.01
      ? <p className="ab-alert"><AlertTriangle size={15}/> The trial balance does not agree — closing debits and credits differ by ₹{money(Math.abs(data.difference))}.{Math.abs(data.openingDifference) >= 0.01 ? ` Opening balances are out by ₹${money(Math.abs(data.openingDifference))} — check the opening balances in Chart of Accounts.` : ''}</p>
      : <p className="ab-ok"><CheckCircle2 size={15}/> Debits and credits agree — ₹{money(data.totals.closingDr)} each.</p>}
    <div className="coa-table-wrap">
      <table className="coa-table ab-table">
        <thead><tr><th>{tally ? 'Particulars' : 'Account'}</th><th className="r">Opening</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Closing Dr</th><th className="r">Closing Cr</th></tr></thead>
        <tbody>
          {groups.map(g => (
            <Fragment key={g.type}>
              <tr className="ab-group" onClick={() => toggle(g.type)}>
                <td>{closed.has(g.type) ? <ChevronRight size={14}/> : <ChevronDown size={14}/>} {g.label} <small>{g.rows.length}</small></td>
                <td className="r">{drcr(g.opening)}</td><td className="r">{money(g.debit)}</td><td className="r">{money(g.credit)}</td>
                <td className="r">{g.closing > 0 ? money(g.closing) : ''}</td><td className="r">{g.closing < 0 ? money(-g.closing) : ''}</td>
              </tr>
              {!closed.has(g.type) && g.rows.map(a => (
                <tr key={a.code} className="ab-row" onClick={() => onOpenStatement(a.code)} title="Open its statement of accounts">
                  <td><span className="ab-code">{a.code}</span> {a.name}{!tally && a.group ? <small className="ab-muted"> · {a.group}</small> : null}</td>
                  <td className="r">{drcr(a.opening)}</td><td className="r">{a.debit ? money(a.debit) : '—'}</td><td className="r">{a.credit ? money(a.credit) : '—'}</td>
                  <td className="r ab-strong">{a.closing > 0 ? money(a.closing) : ''}</td><td className="r ab-strong">{a.closing < 0 ? money(-a.closing) : ''}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
        <tfoot><tr><td>Total</td><td className="r">{drcr(data.totals.openingDr - data.totals.openingCr)}</td><td className="r">{money(data.totals.debit)}</td><td className="r">{money(data.totals.credit)}</td>
          <td className="r">{money(data.totals.closingDr)}</td><td className="r">{money(data.totals.closingCr)}</td></tr></tfoot>
      </table>
    </div>
    <p className="ab-hint">{tally ? 'Click a ledger to open its ledger account.' : 'Click an account to open its statement of accounts.'}</p>
  </>)
}

// ── Profit & Loss A/c and Balance Sheet (Tally's two-sided format) ─────────────
type FaItem = { label: string; amount: number; code?: string }
type FaRow = { label: string; amount: number; items: FaItem[]; carry?: boolean }
const PL_GROUPS = ['Sales Accounts', 'Purchase Accounts', 'Direct Incomes', 'Direct Expenses', 'Indirect Incomes', 'Indirect Expenses']
/** Income / expense ledgers always sit in the Profit & Loss A/c (a tax expense included) */
const plGroup = (a: TbAccount) => { const g = tallyGroup(a); return PL_GROUPS.includes(g) ? g : a.type === 'Income' ? 'Indirect Incomes' : 'Indirect Expenses' }
const isPl = (a: TbAccount) => a.type === 'Income' || a.type === 'Expense'
const headOf = (group: string) => TALLY_GROUPS.find(g => g.name === group)?.head ?? 'Suspense A/c'
const sum = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0)

/** Rows for some primary heads: each with its ledgers (Detailed) or its groups when it has more than one, signed for the side */
function headRows(accounts: TbAccount[], heads: string[], keyOf: (a: TbAccount) => string, value: (a: TbAccount) => number, detailed: boolean): FaRow[] {
  return heads.map(head => {
    const rows = accounts.filter(a => keyOf(a) === head && Math.abs(value(a)) >= 0.005)
    const groups = [...new Set(rows.map(a => tallyGroup(a)))].sort((x, y) => tallyOrder(x) - tallyOrder(y))
    const items: FaItem[] = detailed
      ? rows.map(a => ({ label: a.name, amount: value(a), code: a.code }))
      : groups.length > 1 ? groups.map(g => ({ label: g, amount: sum(rows.filter(a => tallyGroup(a) === g).map(a => ({ amount: value(a) }))) })) : []
    return { label: head, amount: sum(rows.map(a => ({ amount: value(a) }))), items }
  }).filter(r => Math.abs(r.amount) >= 0.005 || r.items.length)
}

function FinalAccounts({ kind, qs, onError, setCsv, onOpenStatement }: { kind: 'pl' | 'bs'; qs: string; onError: (m: string) => void; setCsv: SetCsv; onOpenStatement: (c: string) => void }) {
  const { data, loading } = useLoad<Tb>(`/books/trial-balance?${qs}`, onError)
  const [detailed, setDetailed] = useState(false)
  const view = useMemo(() => {
    if (!data) return null
    const pl = data.accounts.filter(isPl), bsAcc = data.accounts.filter(a => !isPl(a))
    const move = (a: TbAccount) => a.debit - a.credit          // this period, Dr +
    const dr = (a: TbAccount) => move(a), cr = (a: TbAccount) => -move(a)
    // Trading part: purchases and direct expenses against sales and direct incomes
    const tradeDr = headRows(pl, ['Purchase Accounts', 'Direct Expenses'], plGroup, dr, detailed)
    const tradeCr = headRows(pl, ['Sales Accounts', 'Direct Incomes'], plGroup, cr, detailed)
    const gp = sum(tradeCr) - sum(tradeDr)
    const indDr = headRows(pl, ['Indirect Expenses'], plGroup, dr, detailed)
    const indCr = headRows(pl, ['Indirect Incomes'], plGroup, cr, detailed)
    const np = gp + sum(indCr) - sum(indDr)
    const c = (label: string, amount: number): FaRow => ({ label, amount, items: [], carry: true })
    const plLeft = [...tradeDr, ...(gp > 0.005 ? [c('Gross Profit c/o', gp)] : [])]
    const plRight = [...tradeCr, ...(gp < -0.005 ? [c('Gross Loss c/o', -gp)] : [])]
    const plLeft2 = [...(gp < -0.005 ? [c('Gross Loss b/f', -gp)] : []), ...indDr, ...(np > 0.005 ? [c('Net Profit', np)] : [])]
    const plRight2 = [...(gp > 0.005 ? [c('Gross Profit b/f', gp)] : []), ...indCr, ...(np < -0.005 ? [c('Net Loss', -np)] : [])]
    // Balance sheet: closing balances; the Profit & Loss A/c carries what income and expenses add up to
    const plOpening = -sum(pl.map(a => ({ amount: a.closing - move(a) })))
    const liab = headRows(bsAcc, ['Capital Account', 'Loans (Liability)', 'Current Liabilities', 'Suspense A/c'], a => headOf(tallyGroup(a)), a => -a.closing, detailed)
    const plRow: FaRow = { label: 'Profit & Loss A/c', amount: plOpening + np, items: [{ label: 'Opening Balance', amount: plOpening }, { label: 'Current Period', amount: np }] }
    const assets = headRows(bsAcc, ['Fixed Assets', 'Investments', 'Current Assets'], a => headOf(tallyGroup(a)), a => a.closing, detailed)
    const left = [...liab, ...(Math.abs(plOpening) >= 0.005 || Math.abs(np) >= 0.005 ? [plRow] : [])]
    const diff = sum(assets) - sum(left)
    return {
      plLeft, plRight, plLeft2, plRight2, np, diff,
      bsLeft: [...left, ...(diff > 0.005 ? [c('Difference in opening balances', diff)] : [])],
      bsRight: [...assets, ...(diff < -0.005 ? [c('Difference in opening balances', -diff)] : [])],
    }
  }, [data, detailed])
  useEffect(() => {
    if (!view) { setCsv(null); return }
    const lines = (side: string, rows: FaRow[]) => rows.flatMap(r => [[side, r.label, '', r.amount.toFixed(2)], ...r.items.map(i => [side, '', i.label, i.amount.toFixed(2)])])
    setCsv(() => () => downloadCsv(kind === 'pl' ? 'profit-and-loss.csv' : 'balance-sheet.csv', kind === 'pl'
      ? [['Side', 'Particulars', 'Detail', 'Amount'], ...lines('Dr', [...view.plLeft, ...view.plLeft2]), ...lines('Cr', [...view.plRight, ...view.plRight2])]
      : [['Side', 'Particulars', 'Detail', 'Amount'], ...lines('Liabilities', view.bsLeft), ...lines('Assets', view.bsRight)]))
  }, [view, kind, setCsv])
  if (loading && !data) return <p className="ab-empty">Loading…</p>
  if (!view) return <p className="ab-empty">No balances or postings in this period.</p>
  const side = (title: string, rows: FaRow[], total: number) => (
    <table className="coa-table ab-table ab-fa-side">
      <thead><tr><th>{title}</th><th className="r"></th><th className="r">Amount</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={3} className="ab-muted">—</td></tr>}
        {rows.map(r => (
          <Fragment key={r.label}>
            <tr className={r.carry ? 'ab-fa-carry' : 'ab-fa-head'}><td>{r.label}</td><td></td><td className="r">{money(r.amount)}</td></tr>
            {r.items.map(i => (
              <tr key={`${r.label}-${i.code ?? i.label}`} className={`ab-fa-item${i.code ? ' ab-row' : ''}`} onClick={i.code ? () => onOpenStatement(i.code!) : undefined}>
                <td>{i.label}</td><td className="r">{money(i.amount)}</td><td></td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
      <tfoot><tr><td>Total</td><td></td><td className="r">{money(total)}</td></tr></tfoot>
    </table>
  )
  const totalOf = (a: FaRow[], b: FaRow[]) => Math.max(sum(a), sum(b))
  return (<>
    <div className="ab-subbar">
      <div className="ab-seg" role="group" aria-label="Detail">
        <button type="button" className={!detailed ? 'on' : ''} onClick={() => setDetailed(false)}>Condensed</button>
        <button type="button" className={detailed ? 'on' : ''} onClick={() => setDetailed(true)}>Detailed</button>
      </div>
      {kind === 'pl'
        ? <span className={`ab-strong ab-fa-result ${view.np >= 0 ? 'ab-pos' : 'ab-neg'}`}>{view.np >= 0 ? 'Net Profit' : 'Net Loss'} ₹{money(Math.abs(view.np))}</span>
        : Math.abs(view.diff) >= 0.01
          ? <span className="ab-strong ab-fa-result ab-neg">Difference in opening balances ₹{money(Math.abs(view.diff))}</span>
          : <span className="ab-strong ab-fa-result ab-pos">Liabilities and assets agree</span>}
    </div>
    {kind === 'pl' ? (<>
      <div className="ab-fa">{side('Particulars (Dr)', view.plLeft, totalOf(view.plLeft, view.plRight))}{side('Particulars (Cr)', view.plRight, totalOf(view.plLeft, view.plRight))}</div>
      <div className="ab-fa">{side('Particulars (Dr)', view.plLeft2, totalOf(view.plLeft2, view.plRight2))}{side('Particulars (Cr)', view.plRight2, totalOf(view.plLeft2, view.plRight2))}</div>
    </>) : (
      <div className="ab-fa">{side('Liabilities', view.bsLeft, totalOf(view.bsLeft, view.bsRight))}{side('Assets', view.bsRight, totalOf(view.bsLeft, view.bsRight))}</div>
    )}
    <p className="ab-hint">{kind === 'pl' ? 'For the period From – To. ' : 'As at the To date; the Profit & Loss A/c carries the profit up to then. '}Detailed shows every ledger — click one to open its ledger account.</p>
  </>)
}

// ── Day book ───────────────────────────────────────────────────────────────────
type Voucher = { voucherNo: string; date: string; kind: string; narration: string; branch: string; amount: number; lines: { code: string; account: string; debit: number; credit: number }[] }
type Db = { kinds: string[]; total: number; totals: { debit: number }; page: number; size: number; vouchers: Voucher[] }

function DayBook({ qs, onError, setCsv, tally }: { qs: string; onError: (m: string) => void; setCsv: SetCsv; tally: boolean }) {
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => { const t = setTimeout(() => { setQuery(q.trim()); setPage(1) }, 350); return () => clearTimeout(t) }, [q])
  const [seenQs, setSeenQs] = useState(qs)
  if (seenQs !== qs) { setSeenQs(qs); setPage(1) }
  const url = `/books/day-book?${qs}&page=${page}&size=50${kind ? `&type=${encodeURIComponent(kind)}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`
  const { data, loading } = useLoad<Db>(url, onError)
  useEffect(() => {
    if (!data) { setCsv(null); return }
    setCsv(() => () => downloadCsv('day-book.csv', [
      ['Date', 'Voucher', 'Type', 'Account', 'Debit', 'Credit', 'Narration'],
      ...data.vouchers.flatMap(v => v.lines.map((l, i) => [i ? '' : v.date, i ? '' : v.voucherNo, i ? '' : v.kind, l.account, l.debit || '', l.credit || '', i ? '' : v.narration])),
    ]))
  }, [data, setCsv])
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1
  return (<>
    <div className="ab-subbar">
      <div className="coa-search-wrap ab-search"><Search size={14} className="coa-search-icon"/><input className="coa-search" maxLength={80} value={q} onChange={e => setQ(e.target.value)} placeholder="Voucher no, account or narration…"/></div>
      <select className="coa-filter-select" value={kind} onChange={e => { setKind(e.target.value); setPage(1) }} aria-label="Voucher type">
        <option value="">All vouchers</option>
        {(data?.kinds ?? []).map(k => <option key={k}>{k}</option>)}
      </select>
      {data && <span className="ab-muted">{data.total} voucher{data.total === 1 ? '' : 's'} · ₹{money(data.totals.debit)}</span>}
    </div>
    {loading && !data ? <p className="ab-empty">Loading…</p> : !data?.vouchers.length ? <p className="ab-empty">No vouchers in this period.</p> : (
      <div className="coa-table-wrap">
        <table className="coa-table ab-table ab-daybook">
          <thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
          <tbody>
            {data.vouchers.map(v => (
              <Fragment key={`${v.date}|${v.voucherNo}`}>
                {v.lines.map((l, i) => (
                  <tr key={i} className={i === 0 ? 'ab-vfirst' : 'ab-vline'}>
                    <td>{i === 0 ? fmtDay(v.date) : ''}</td>
                    <td>{i === 0 ? <><span className="mono">{v.voucherNo}</span> <span className={`ab-kind k-${v.kind.toLowerCase().replace(/\s+/g, '-')}`}>{v.kind}</span></> : ''}</td>
                    <td className={l.credit ? 'ab-to' : ''}>{tally ? <span className="ab-drcr">{l.credit ? 'Cr' : 'Dr'}</span> : l.credit ? 'To ' : ''}{l.account}</td>
                    <td className="r">{l.debit ? money(l.debit) : ''}</td><td className="r">{l.credit ? money(l.credit) : ''}</td>
                  </tr>
                ))}
                {v.narration && <tr className="ab-narr"><td/><td/><td colSpan={3}>({v.narration})</td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    )}
    {data && pages > 1 && (
      <div className="ab-pager">
        <button type="button" className="coa-btn-outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
        <span>Page {page} of {pages}</span>
        <button type="button" className="coa-btn-outline" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
    )}
  </>)
}

// ── Cash flow ──────────────────────────────────────────────────────────────────
type Cf = { opening: number; closing: number; net: number; cashAccounts: string[]; sections: { key: string; label: string; inflow: number; outflow: number; net: number; items: { name: string; inflow: number; outflow: number; net: number }[] }[] }

function CashFlow({ qs, onError, setCsv }: { qs: string; onError: (m: string) => void; setCsv: SetCsv }) {
  const { data, loading } = useLoad<Cf>(`/books/cash-flow?${qs}`, onError)
  useEffect(() => {
    if (!data) { setCsv(null); return }
    setCsv(() => () => downloadCsv('cash-flow.csv', [
      ['Section', 'Account', 'Inflow', 'Outflow', 'Net'],
      ['Opening cash & bank', '', '', '', data.opening],
      ...data.sections.flatMap(s => [...s.items.map(i => [s.label, i.name, i.inflow, i.outflow, i.net]), [s.label, 'Net', s.inflow, s.outflow, s.net]]),
      ['Net change', '', '', '', data.net], ['Closing cash & bank', '', '', '', data.closing],
    ]))
  }, [data, setCsv])
  if (loading && !data) return <p className="ab-empty">Loading…</p>
  if (!data) return null
  if (!data.cashAccounts.length) return <p className="ab-empty">No cash or bank ledgers found — accounts in the "Cash &amp; Bank" group, or linked to a bank account, are counted.</p>
  const ties = Math.abs(data.opening + data.net - data.closing) < 0.01
  return (<>
    <div className="ab-cards">
      <div className="ab-card"><span>Opening cash &amp; bank</span><b>₹{money(data.opening)}</b></div>
      <div className={`ab-card ${data.net >= 0 ? 'up' : 'down'}`}><span>Net change</span><b>{data.net >= 0 ? '+' : '−'}₹{money(Math.abs(data.net))}</b></div>
      <div className="ab-card"><span>Closing cash &amp; bank</span><b>₹{money(data.closing)}</b></div>
    </div>
    {!ties && <p className="ab-alert"><AlertTriangle size={15}/> Some cash movements could not be classified (e.g. a voucher between cash and a cash ledger only) — the closing figure is taken from the books.</p>}
    {data.sections.map(s => (
      <section key={s.key} className="ab-cf">
        <header><h3>{s.label}</h3><span className={s.net >= 0 ? 'ab-pos' : 'ab-neg'}>{s.net >= 0 ? '+' : '−'}₹{money(Math.abs(s.net))}</span></header>
        {s.items.length === 0 ? <p className="ab-muted">No cash movements.</p> : (
          <table className="coa-table ab-table">
            <thead><tr><th>Against</th><th className="r">Received</th><th className="r">Paid</th><th className="r">Net</th></tr></thead>
            <tbody>{s.items.map(i => <tr key={i.name}><td>{i.name}</td><td className="r">{i.inflow ? money(i.inflow) : '—'}</td><td className="r">{i.outflow ? money(i.outflow) : '—'}</td><td className={`r ab-strong ${i.net >= 0 ? 'ab-pos' : 'ab-neg'}`}>{money(i.net)}</td></tr>)}</tbody>
            <tfoot><tr><td>Net {s.label.toLowerCase()}</td><td className="r">{money(s.inflow)}</td><td className="r">{money(s.outflow)}</td><td className="r">{money(s.net)}</td></tr></tfoot>
          </table>
        )}
      </section>
    ))}
  </>)
}

// ── Bank reconciliation ────────────────────────────────────────────────────────
type BankAcc = { code: string; name: string; bank: string }
type RecoEntry = { id: number; voucherNo: string; date: string; deposit: number; withdrawal: number; narration: string; party: string; clearedOn: string | null; source: string; statementRef: string }
type Reco = { account: { code: string; name: string }; entries: RecoEntry[]; statement: { book: number; notCredited: number; notDebited: number; bank: number } }

function BankReco({ from, to, canWrite, onError, onSuccess, setCsv }: { from: string; to: string; canWrite: boolean; onError: (m: string) => void; onSuccess: (m: string) => void; setCsv: SetCsv }) {
  const { data: accounts } = useLoad<BankAcc[]>('/books/bank-reco/accounts', onError)
  const [account, setAccount] = useState('')
  const acc = account || accounts?.[0]?.code || ''
  const [tick, setTick] = useState(0)
  const { data, loading } = useLoad<Reco>(acc ? `/books/bank-reco?account=${encodeURIComponent(acc)}&from=${from}&to=${to}` : '/books/bank-reco/accounts', onError, tick)
  // The account list (an array) is the data until the first reconciliation arrives — tell them apart by its statement
  const reco = acc && data && !Array.isArray(data) && 'statement' in data ? data : null
  const [show, setShow] = useState<'pending' | 'cleared' | 'all'>('pending')
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [bulkDate, setBulkDate] = useState(localToday())
  const [importing, setImporting] = useState(false)
  const rows = (reco?.entries ?? []).filter(e => show === 'all' || (show === 'cleared' ? e.clearedOn && e.clearedOn <= to : !e.clearedOn || e.clearedOn > to))
  useEffect(() => {
    if (!reco) { setCsv(null); return }
    setCsv(() => () => downloadCsv('bank-reconciliation.csv', [
      ['Date', 'Voucher', 'Particulars', 'Deposit', 'Withdrawal', 'Bank date'],
      ...reco.entries.map(e => [e.date, e.voucherNo, e.party || e.narration, e.deposit || '', e.withdrawal || '', e.clearedOn ?? '']),
      [], ['Balance as per books', '', '', '', '', reco.statement.book], ['Add: cheques issued, not presented', '', '', '', '', reco.statement.notDebited],
      ['Less: deposits not yet credited', '', '', '', '', reco.statement.notCredited], ['Balance as per bank', '', '', '', '', reco.statement.bank],
    ]))
  }, [reco, setCsv])
  const setDate = async (ids: number[], clearedOn: string | null) => {
    try {
      await api.put('/books/bank-reco/clear', { entryIds: ids, clearedOn })
      setPicked(new Set()); setTick(t => t + 1)
      onSuccess(clearedOn ? `${ids.length} entr${ids.length === 1 ? 'y' : 'ies'} cleared on ${fmtDay(clearedOn)}` : 'Bank date removed')
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save the bank date') }
  }
  if (accounts && !accounts.length) return <p className="ab-empty">No bank ledgers yet — add a bank account in Business Control → Finance &amp; Tax → Bank Accounts, linked to its ledger.</p>
  const st = reco?.statement
  return (<>
    <div className="ab-subbar">
      <select className="coa-filter-select" value={acc} onChange={e => { setAccount(e.target.value); setPicked(new Set()) }} aria-label="Bank account">
        {(accounts ?? []).map(a => <option key={a.code} value={a.code}>{a.code} — {a.name}{a.bank ? ` (${a.bank})` : ''}</option>)}
      </select>
      <div className="ab-seg" role="radiogroup" aria-label="Show">
        {([['pending', 'Not cleared'], ['cleared', 'Cleared'], ['all', 'All']] as const).map(([k, l]) => <button key={k} type="button" className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>)}
      </div>
      {canWrite && <button type="button" className="coa-btn-primary" onClick={() => setImporting(true)}><Upload size={14}/> Import bank statement</button>}
    </div>
    {st && (
      <div className="ab-reco">
        <div><span>Balance as per books</span><b>{drcr(st.book)}</b></div>
        <div><span>Add: cheques issued, not yet presented</span><b>{money(st.notDebited)}</b></div>
        <div><span>Less: deposits not yet credited by the bank</span><b>{money(st.notCredited)}</b></div>
        <div className="ab-reco-total"><span>Balance as per bank on {fmtDay(to)}</span><b>{drcr(st.bank)}</b></div>
      </div>
    )}
    {canWrite && picked.size > 0 && (
      <div className="ab-bulk">
        <b>{picked.size} selected</b>
        <label>Bank date <input type="date" value={bulkDate} onChange={e => setBulkDate(e.target.value)}/></label>
        <button type="button" className="coa-btn-primary" onClick={() => void setDate([...picked], bulkDate)}><CheckCircle2 size={14}/> Mark cleared</button>
        <button type="button" className="coa-btn-outline" onClick={() => void setDate([...picked], null)}>Remove bank date</button>
        <button type="button" className="coa-btn-outline" onClick={() => setPicked(new Set())}>Clear selection</button>
      </div>
    )}
    {loading && !reco ? <p className="ab-empty">Loading…</p> : !rows.length ? <p className="ab-empty">{show === 'pending' ? 'Everything up to this date has cleared the bank.' : 'No entries.'}</p> : (
      <div className="coa-table-wrap">
        <table className="coa-table ab-table">
          <thead><tr>
            {canWrite && <th style={{ width: 34 }}><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && rows.every(r => picked.has(r.id))} onChange={e => setPicked(e.target.checked ? new Set(rows.map(r => r.id)) : new Set())}/></th>}
            <th>Date</th><th>Voucher</th><th>Particulars</th><th className="r">Deposit</th><th className="r">Withdrawal</th><th>Bank date</th>
          </tr></thead>
          <tbody>
            {rows.map(e => (
              <tr key={e.id} className={e.clearedOn && e.clearedOn <= to ? 'ab-cleared' : ''}>
                {canWrite && <td><input type="checkbox" aria-label={`Select ${e.voucherNo}`} checked={picked.has(e.id)} onChange={() => setPicked(s => { const n = new Set(s); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n })}/></td>}
                <td>{fmtDay(e.date)}</td>
                <td className="mono">{e.voucherNo}</td>
                <td>{e.party || '—'}{e.narration ? <small className="ab-muted"> · {e.narration}</small> : null}</td>
                <td className="r">{e.deposit ? money(e.deposit) : ''}</td>
                <td className="r">{e.withdrawal ? money(e.withdrawal) : ''}</td>
                <td>
                  {canWrite
                    ? <input type="date" className="ab-bankdate" value={e.clearedOn ?? ''} min={e.date} aria-label={`Bank date of ${e.voucherNo}`}
                        onChange={ev => void setDate([e.id], ev.target.value || null)}/>
                    : (e.clearedOn ? fmtDay(e.clearedOn) : '—')}
                  {e.source === 'statement' && <small className="ab-muted" title={e.statementRef}> · statement</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    {importing && acc && <ImportStatement account={acc} onClose={() => setImporting(false)} onDone={m => { setImporting(false); setTick(t => t + 1); onSuccess(m) }} onError={onError}/>}
  </>)
}

// ── Bank statement import (CSV) ────────────────────────────────────────────────
type Line = { date: string; description: string; ref: string; withdrawal: number; deposit: number }
function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let cell = ''; let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c; continue }
    if (c === '"') q = true
    else if (c === ',' || c === '\t' || c === ';') { row.push(cell.trim()); cell = '' }
    else if (c === '\n') { row.push(cell.trim()); out.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c
  }
  if (cell || row.length) { row.push(cell.trim()); out.push(row) }
  return out.filter(r => r.some(Boolean))
}
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
/** 31/12/2026 · 31-12-26 · 2026-12-31 · 31-Dec-2026 · 31 Dec 2026 → 2026-12-31 */
function toIso(s: string): string {
  const t = s.trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(t)
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = /^(\d{1,2})[\s/.-]([A-Za-z]{3})[A-Za-z]*[\s/.-](\d{2,4})/.exec(t)
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`
  return ''
}
const amt = (s: string) => Number(String(s ?? '').replace(/[^0-9.-]/g, '')) || 0
const find = (h: string[], ...re: RegExp[]) => h.findIndex(x => re.some(r => r.test(x)))
/** Like find, but never the columns in `skip` (a "Dr/Cr" column is neither the withdrawal nor the deposit) */
const findExcept = (h: string[], skip: number[], ...re: RegExp[]) => h.findIndex((x, i) => !skip.includes(i) && re.some(r => r.test(x)))

function ImportStatement({ account, onClose, onDone, onError }: { account: string; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<string[][] | null>(null)
  const [head, setHead] = useState(0)
  const [map, setMap] = useState({ date: -1, desc: -1, ref: -1, wd: -1, dep: -1, amount: -1, drcr: -1 })
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ total: number; matched: unknown[]; unmatched: Line[] } | null>(null)
  const read = (f?: File) => {
    if (!f) return
    if (!/\.(csv|txt|tsv)$/i.test(f.name)) { onError('Use the statement saved as CSV (Excel: File → Save As → CSV).'); return }
    f.text().then(t => {
      const r = parseCsv(t)
      // The header is the first row that names a date column
      const h = Math.max(0, r.findIndex(x => x.some(c => /date/i.test(c))))
      const hd = r[h].map(c => c.toLowerCase())
      setRows(r); setHead(h)
      // The "Dr/Cr" (type) column first: its heading also says dr and cr, but it holds no amounts
      const drcr = find(hd, /\bdr\s*\/\s*cr\b|\bcr\s*\/\s*dr\b|^type$|txn type|transaction type/)
      const skip = drcr >= 0 ? [drcr] : []
      setMap({
        date: find(hd, /^(txn |transaction |value )?date/, /date/), desc: find(hd, /narration|description|particular|details|remark/),
        ref: find(hd, /ref|cheque|chq|utr/),
        wd: findExcept(hd, skip, /withdraw|debit(?! card)|^dr\b|paid out/), dep: findExcept(hd, skip, /deposit|credit|^cr\b|paid in/),
        amount: findExcept(hd, skip, /^amount|amount \(/), drcr,
      })
    }).catch(() => onError('Could not read that file.'))
  }
  const lines: Line[] = useMemo(() => {
    if (!rows) return []
    return rows.slice(head + 1).map(r => {
      const date = toIso(r[map.date] ?? '')
      let wd = map.wd >= 0 ? Math.abs(amt(r[map.wd])) : 0, dep = map.dep >= 0 ? Math.abs(amt(r[map.dep])) : 0
      if (map.wd < 0 && map.dep < 0 && map.amount >= 0) {
        const a = amt(r[map.amount]); const t = String(r[map.drcr] ?? '').toLowerCase()
        if (/cr|credit|dep/.test(t) || (!t && a > 0)) dep = Math.abs(a); else wd = Math.abs(a)
      }
      return { date, description: r[map.desc] ?? '', ref: r[map.ref] ?? '', withdrawal: wd, deposit: dep }
    }).filter(l => l.date && (l.withdrawal || l.deposit))
  }, [rows, head, map])
  const run = async () => {
    setBusy(true)
    try {
      const r = await api.post<{ total: number; matched: unknown[]; unmatched: Line[] }>('/books/bank-reco/import', { account, lines })
      setResult(r)
      if (!r.unmatched.length) onDone(`All ${r.total} statement lines matched and cleared.`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not import the statement') } finally { setBusy(false) }
  }
  const headers = rows?.[head] ?? []
  const col = (k: keyof typeof map, label: string) => (
    <label>{label}<select className="coa-input" value={map[k]} onChange={e => setMap(m => ({ ...m, [k]: Number(e.target.value) }))}>
      <option value={-1}>—</option>{headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select></label>
  )
  return (
    <div className="coa-modal-overlay" onClick={onClose}>
      <div className="coa-modal ab-import" onClick={e => e.stopPropagation()} role="dialog" aria-label="Import bank statement">
        <div className="coa-modal-header"><h2>Import bank statement</h2><button type="button" className="coa-btn-icon" onClick={onClose} aria-label="Close"><X size={16}/></button></div>
        <div className="coa-modal-body">
          {!rows && (<>
            <p className="ab-muted">Download the statement from your bank's net banking as <b>CSV</b> (or Excel saved as CSV). Each line is matched to a posting of the same amount within 10 days and marked cleared on the statement's date.</p>
            <label className="coa-btn-outline ab-file"><Upload size={14}/> Choose CSV file<input type="file" hidden accept=".csv,.txt,.tsv,text/csv" onChange={e => { read(e.target.files?.[0]); e.target.value = '' }}/></label>
          </>)}
          {rows && !result && (<>
            <p className="ab-muted">Check the columns — they were picked from the headings.</p>
            <div className="ab-map">{col('date', 'Date')}{col('desc', 'Description')}{col('ref', 'Reference / cheque no.')}{col('wd', 'Withdrawal (debit)')}{col('dep', 'Deposit (credit)')}{map.wd < 0 && map.dep < 0 && <>{col('amount', 'Amount')}{col('drcr', 'Dr / Cr')}</>}</div>
            <p className={lines.length ? 'ab-ok' : 'ab-alert'}>{lines.length ? <><CheckCircle2 size={15}/> {lines.length} statement lines read ({fmtDay(lines[0].date)} – {fmtDay(lines[lines.length - 1].date)}).</> : <><AlertTriangle size={15}/> No lines with a date and an amount — check the columns.</>}</p>
          </>)}
          {result && (<>
            <p className="ab-ok"><CheckCircle2 size={15}/> {result.matched.length} of {result.total} lines matched and cleared.</p>
            {result.unmatched.length > 0 && (<>
              <p className="ab-muted">Not in the books yet — bank charges, interest, receipts not entered… Post them with a Payment / Receipt voucher, then import again.</p>
              <div className="coa-table-wrap ab-unmatched"><table className="coa-table ab-table">
                <thead><tr><th>Date</th><th>Description</th><th className="r">Withdrawal</th><th className="r">Deposit</th></tr></thead>
                <tbody>{result.unmatched.map((l, i) => <tr key={i}><td>{fmtDay(l.date)}</td><td>{l.description}{l.ref ? <small className="ab-muted"> · {l.ref}</small> : null}</td><td className="r">{l.withdrawal ? money(l.withdrawal) : ''}</td><td className="r">{l.deposit ? money(l.deposit) : ''}</td></tr>)}</tbody>
              </table></div>
            </>)}
          </>)}
        </div>
        <div className="coa-modal-footer">
          {result
            ? <button type="button" className="coa-btn-primary" onClick={() => onDone(`${result.matched.length} of ${result.total} statement lines matched and cleared.`)}>Done</button>
            : <>
                <button type="button" className="coa-btn-outline" onClick={onClose}>Cancel</button>
                {rows && <button type="button" className="coa-btn-primary" disabled={!lines.length || busy} onClick={() => void run()}>{busy ? 'Matching…' : `Match ${lines.length} lines`}</button>}
              </>}
        </div>
      </div>
    </div>
  )
}
