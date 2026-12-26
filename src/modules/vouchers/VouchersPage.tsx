/**
 * Accounts → Vouchers (Accounting Vouchers extension) — payment, receipt, contra, journal,
 * credit note and debit note vouchers that post straight to the ledger (/api/vouchers).
 * Posted vouchers are never edited or deleted: cancelling posts a reversing entry and keeps the
 * record. Layout follows DESIGN-CONTEXT.md (Accounts tab strip, summary bar, toolbar, table,
 * pagination, modal ⇄ full-page form, activity log, printable voucher).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  Plus, Search, X, Ban, Clock, Printer, FileDown, ReceiptText, ChevronLeft, ChevronRight,
  CalendarDays, Maximize2, Minimize2, ArrowLeft,
} from 'lucide-react'
import { api } from '../../services/api'
import { docAccent } from '../../services/docTemplates'
import { logActivity, buildSummary } from '../../services/activity-log'
import SearchCombo, { type ComboOption } from '../shared/SearchCombo'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { pageNums, usePageSize, RowsSelect } from '../shared/tableUtils'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { CoaAccount } from '../../types'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { RecordInternalNotes } from '../shared/InternalNotes'

// ── Voucher types ─────────────────────────────────────────────────────────────
type VType = 'payment' | 'receipt' | 'contra' | 'journal' | 'credit-note' | 'debit-note'

const TYPES: { key: VType; label: string; prefix: string; main: 'credit' | 'debit' | null; mainLabel: string; linesLabel: string; help: string }[] = [
  { key: 'payment',     label: 'Payment',     prefix: 'PV-',  main: 'credit', mainLabel: 'Paid From (Cash / Bank)',     linesLabel: 'Paid For',      help: 'Money paid out — expenses, supplier payments, advances. The cash / bank account is credited; each line is debited.' },
  { key: 'receipt',     label: 'Receipt',     prefix: 'RV-',  main: 'debit',  mainLabel: 'Received Into (Cash / Bank)', linesLabel: 'Received For',  help: 'Money received — customer payments, other income. The cash / bank account is debited; each line is credited.' },
  { key: 'contra',      label: 'Contra',      prefix: 'CV-',  main: 'credit', mainLabel: 'From (Cash / Bank)',          linesLabel: 'To (Cash / Bank)', help: 'Moving money between cash and bank — deposits, withdrawals, transfers between bank accounts.' },
  { key: 'journal',     label: 'Journal',     prefix: 'JV-',  main: null,     mainLabel: '',                            linesLabel: 'Account',       help: 'Adjustments that don’t touch cash — depreciation, provisions, corrections. Debits must equal credits.' },
  { key: 'credit-note', label: 'Credit Note', prefix: 'CRN-', main: 'credit', mainLabel: 'Customer Account (Credited)', linesLabel: 'Debit To',      help: 'Reduce what a customer owes — returns, discounts, rate differences. The customer account is credited.' },
  { key: 'debit-note',  label: 'Debit Note',  prefix: 'DBN-', main: 'debit',  mainLabel: 'Supplier Account (Debited)',  linesLabel: 'Credit To',     help: 'Reduce what you owe a supplier — purchase returns, short supply, rate differences. The supplier account is debited.' },
]
// Expense vouchers (Quick Access → Record Expense) are listed here too: money paid out like a payment
const typeDef = (t: string) => TYPES.find(x => x.key === t) ?? { ...TYPES[0], key: t as VType, label: t === 'expense' ? 'Expense' : t, prefix: 'EXP-' }
const CASH_BANK = ['Cash & Bank', 'Bank']

type Voucher = {
  id: number; voucherNo: string; type: VType; date: string; partyName: string; reference: string; narration: string
  amount: number; status: 'Posted' | 'Cancelled'; reversalNo?: string | null; cancelReason?: string | null
  createdBy: string; createdAt: string; cancelledBy?: string | null; cancelledAt?: string | null
}
type VLine = { coaCode: string; accountName: string | null; debit: number; credit: number; narration: string }
type VoucherDetail = Voucher & { lines: VLine[]; reversalLines: VLine[] }

type FormLine = { coaCode: string; text: string; amount: string; debit: string; credit: string; narration: string }
const blankLine = (): FormLine => ({ coaCode: '', text: '', amount: '', debit: '', credit: '', narration: '' })

// ── Helpers ───────────────────────────────────────────────────────────────────
const INR = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (s: string) => Math.round((parseFloat(s) || 0) * 100) / 100
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const fmtDate = (iso: string) => iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

function statusStyle(s: string): CSSProperties {
  const lo = s.toLowerCase()
  if (['approved', 'paid', 'received', 'executed', 'settled', 'delivered', 'posted'].some(x => lo === x))
    return { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
  if (['sent', 'issued', 'accepted', 'partial', 'in transit'].some(x => lo === x))
    return { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
  if (['cancelled', 'rejected', 'overdue'].some(x => lo === x))
    return { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
  if (lo === 'pending approval')
    return { background: '#fef9c3', color: '#854d0e', borderColor: '#fde047' }
  return { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }
}

/** 125000.5 → "One Lakh Twenty-Five Thousand Rupees and Fifty Paise Only" */
function amountInWords(n: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (x: number) => x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? `-${ones[x % 10]}` : '')
  const three = (x: number) => [x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred` : '', two(x % 100)].filter(Boolean).join(' ')
  const words = (x: number): string => {
    if (x === 0) return 'Zero'
    const parts: string[] = []
    const crore = Math.floor(x / 1e7); x %= 1e7
    const lakh = Math.floor(x / 1e5); x %= 1e5
    const thousand = Math.floor(x / 1e3); x %= 1e3
    if (crore) parts.push(`${words(crore)} Crore`)
    if (lakh) parts.push(`${two(lakh)} Lakh`)
    if (thousand) parts.push(`${two(thousand)} Thousand`)
    if (x) parts.push(three(x))
    return parts.join(' ')
  }
  const rupees = Math.floor(n), paise = Math.round((n - rupees) * 100)
  return `${words(rupees)} Rupees${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

function buildXls(tableHtml: string): Blob {
  const xls = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"/></head><body>${tableHtml}</body></html>`
  return new Blob([xls], { type: 'application/vnd.ms-excel' })
}
function dlBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 100)
}
function openPrint(title: string, body: string, extraCss = '') {
  const w = window.open('', '_blank', 'width=900,height=700')
  if (!w) return
  w.document.write(`<html><head><title>${esc(title)}</title><style>body{font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#0f172a;margin:24px}table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #cbd5e1;padding:6px 8px}th{background:#f1f5f9;text-align:left}.right{text-align:right}${extraCss}</style></head><body>${body}</body></html>`)
  w.document.close(); w.print()
}

// ── Page ──────────────────────────────────────────────────────────────────────
type Props = {
  canWrite: boolean
  coaList: CoaAccount[]
  tenantId: number
  companyName: string
  /** A voucher was posted or cancelled — the ledger changed */
  onPosted?: () => void
  onModuleChange?: (mod: string, tab?: string) => void
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function VouchersPage({ canWrite, coaList, tenantId, companyName, onPosted, onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [loading, setLoading]   = useState(true)

  // Toolbar
  const [search, setSearch]       = useState('')
  const [dateFrom, setDateFrom]   = useState('')
  const [dateTo, setDateTo]       = useState('')
  const [typeFilter, setTypeFilter] = useState<VType | 'All'>('All')
  const [statusFilter, setStatus] = useState<'All' | 'Posted' | 'Cancelled'>('All')
  const [page, setPage]           = useState(1)

  useEffect(() => {
    api.get<Voucher[]>('/vouchers')
      .then(setVouchers)
      .catch(err => onError(err instanceof Error ? err.message : 'Could not load vouchers'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { setPage(1) }, [search, dateFrom, dateTo, typeFilter, statusFilter])

  // Postable accounts: active, and not a parent of other accounts
  const accounts = useMemo(() => {
    const parents = new Set(coaList.map(a => a.parentCode).filter(Boolean))
    return coaList.filter(a => a.active && !parents.has(a.code)).sort((a, b) => a.code.localeCompare(b.code))
  }, [coaList])
  const acctName = (code: string) => coaList.find(a => a.code === code)?.name ?? code
  const toOptions = (list: CoaAccount[]): ComboOption[] => list.map(a => ({ id: a.code, primary: a.name, secondary: a.code }))

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return vouchers
      .filter(v => typeFilter === 'All' || v.type === typeFilter)
      .filter(v => statusFilter === 'All' || v.status === statusFilter)
      .filter(v => (!dateFrom || v.date.slice(0, 10) >= dateFrom) && (!dateTo || v.date.slice(0, 10) <= dateTo))
      .filter(v => !q || [v.voucherNo, v.partyName, v.reference, v.narration].some(s => (s ?? '').toLowerCase().includes(q)))
  }, [vouchers, typeFilter, statusFilter, dateFrom, dateTo, search])
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const totals = useMemo(() => {
    const posted = filtered.filter(v => v.status === 'Posted')
    const sum = (t: VType) => posted.filter(v => v.type === t).reduce((s, v) => s + Number(v.amount), 0)
    return { receipts: sum('receipt'), payments: sum('payment') + posted.filter(v => String(v.type) === 'expense').reduce((s, v) => s + Number(v.amount), 0), cancelled: filtered.length - posted.length }
  }, [filtered])

  // ── New voucher form (modal ⇄ full page share formBody / formFooter) ──────────
  const [showForm, setShowForm] = useState(false)
  const [formFull, setFormFull] = useState(false)
  const [fType, setFType]       = useState<VType>('payment')
  const [fDate, setFDate]       = useState(today())
  const [fNo, setFNo]           = useState('')
  const [fParty, setFParty]     = useState('')
  const [fRef, setFRef]         = useState('')
  const [fNarr, setFNarr]       = useState('')
  const [fMain, setFMain]       = useState('')
  const [fMainText, setFMainText] = useState('')
  const [fLines, setFLines]     = useState<FormLine[]>([blankLine()])
  const fe = useFieldErrors({ date: fDate, main: fMain, lines: fLines })
  const [posting, setPosting]   = useState(false)

  const def = typeDef(fType)
  const openAdd = (type?: VType) => {
    const t: VType = type ?? (typeFilter === 'All' ? 'payment' : typeFilter)
    setFType(t); setFDate(today()); setFNo(''); setFParty(''); setFRef(''); setFNarr('')
    setFMain(''); setFMainText(''); fe.reset()
    setFLines(t === 'journal' ? [blankLine(), blankLine()] : [blankLine()])
    setFormFull(false); setShowForm(true)
  }
  // Tally keys (App.tsx): F4 Contra, F5 Payment, F6 Receipt, F7 Journal open a new voucher of that type
  const openAddRef = useRef(openAdd); openAddRef.current = openAdd
  useEffect(() => {
    if (!canWrite) return
    const take = () => {
      try {
        const t = sessionStorage.getItem('boss.newVoucher') as VType | null
        if (!t || !TYPES.some(x => x.key === t)) return
        sessionStorage.removeItem('boss.newVoucher'); openAddRef.current(t)
      } catch { /* private mode */ }
    }
    take()
    window.addEventListener('boss:new-voucher', take)
    return () => window.removeEventListener('boss:new-voucher', take)
  }, [canWrite])
  const closeForm = () => { if (!posting) { setShowForm(false); setFormFull(false) } }
  const changeType = (t: VType) => {
    setFType(t); setFMain(''); setFMainText(''); fe.reset()
    setFLines(t === 'journal' ? [blankLine(), blankLine()] : [blankLine()])
  }

  const mainOptions = useMemo(() => {
    if (fType === 'payment' || fType === 'receipt' || fType === 'contra') return accounts.filter(a => CASH_BANK.includes(a.group))
    if (fType === 'credit-note') { const r = accounts.filter(a => a.group === 'Receivables'); return r.length ? r : accounts }
    if (fType === 'debit-note')  { const p = accounts.filter(a => a.group === 'Payables');    return p.length ? p : accounts }
    return accounts
  }, [accounts, fType])
  const lineOptions = useMemo(
    () => (fType === 'contra' ? accounts.filter(a => CASH_BANK.includes(a.group)) : accounts).filter(a => a.code !== fMain),
    [accounts, fType, fMain])

  const setLine = (i: number, patch: Partial<FormLine>) => setFLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l))
  const isJournal = fType === 'journal'
  const totalDr = isJournal ? fLines.reduce((s, l) => s + num(l.debit), 0) : fLines.reduce((s, l) => s + num(l.amount), 0)
  const totalCr = isJournal ? fLines.reduce((s, l) => s + num(l.credit), 0) : totalDr
  const balanced = Math.abs(totalDr - totalCr) < 0.005 && totalDr > 0

  const handleSubmit = async () => {
    const used = fLines.filter(l => l.coaCode || l.amount || l.debit || l.credit)
    if (!fe.validate({
      date:  !fDate && 'Voucher date is required.',
      main:  def.main && !fMain && `Choose the ${def.mainLabel.toLowerCase()}.`,
      lines: used.some(l => !l.coaCode) ? 'Choose an account on every line.'
        : (used.length === 0 || !balanced) && (isJournal ? 'Debits and credits must be equal and above zero.' : 'Enter at least one amount.'),
    })) return
    setPosting(true)
    try {
      const lines = used.map(l => isJournal
        ? { coaCode: l.coaCode, debit: num(l.debit), credit: num(l.credit), narration: l.narration }
        : { coaCode: l.coaCode, amount: num(l.amount), narration: l.narration })
      const v = await api.post<Voucher>('/vouchers', {
        type: fType, date: fDate, voucherNo: fNo.trim() || undefined, partyName: fParty, reference: fRef, narration: fNarr,
        mainAccount: def.main ? fMain : undefined, lines,
      })
      setVouchers(list => [v, ...list])
      void logActivity({ tenantId, docType: 'voucher', docId: v.id, docNo: v.voucherNo, action: 'created',
        notes: buildSummary([['Type', def.label], ['Party', fParty], ['Amount', `₹${INR(v.amount)}`], ['Reference', fRef]]) || undefined })
      onPosted?.()
      setShowForm(false); setFormFull(false)
      onSuccess(`${def.label} voucher ${v.voucherNo} posted — ₹${INR(v.amount)}`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not post the voucher')
    } finally {
      setPosting(false)
    }
  }

  // ── Detail, cancel, activity log ────────────────────────────────────────────
  const [detail, setDetail]           = useState<VoucherDetail | null>(null)
  const [cancelTarget, setCancelTarget] = useState<Voucher | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const cancelFe = useFieldErrors({ reason: cancelReason })
  const [cancelling, setCancelling]   = useState(false)
  const [logDoc, setLogDoc]           = useState<Voucher | null>(null)

  const loadDetail = (id: number) => api.get<VoucherDetail>(`/vouchers/${id}`)
  const openDetail = async (v: Voucher) => {
    try { setDetail(await loadDetail(v.id)) }
    catch (err) { onError(err instanceof Error ? err.message : 'Could not open the voucher') }
  }

  const confirmCancel = async () => {
    if (!cancelTarget) return
    if (!cancelFe.validate({ reason: !cancelReason.trim() && 'Give a reason for cancelling.' })) return
    setCancelling(true)
    try {
      const v = await api.post<Voucher>(`/vouchers/${cancelTarget.id}/cancel`, { reason: cancelReason.trim() })
      setVouchers(list => list.map(x => x.id === v.id ? v : x))
      void logActivity({ tenantId, docType: 'voucher', docId: v.id, docNo: v.voucherNo, action: 'status_changed',
        notes: `Posted → Cancelled · ${cancelReason.trim()} · reversal ${v.reversalNo}` })
      onPosted?.()
      if (detail?.id === v.id) setDetail(await loadDetail(v.id))
      setCancelTarget(null); setCancelReason('')
      onSuccess(`${v.voucherNo} cancelled — reversing entry ${v.reversalNo} posted`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not cancel the voucher')
    } finally {
      setCancelling(false)
    }
  }

  // Printable voucher: company, voucher details, entry, amount in words, signatures
  const printVoucher = async (v: Voucher) => {
    try {
      const d = detail?.id === v.id ? detail : await loadDetail(v.id)
      const t = typeDef(d.type)
      const rows = d.lines.map(l => `<tr><td>${esc(l.coaCode)} — ${esc(l.accountName ?? acctName(l.coaCode))}${l.narration && l.narration !== d.narration ? `<div class="note">${esc(l.narration)}</div>` : ''}</td><td class="right">${l.debit ? INR(l.debit) : ''}</td><td class="right">${l.credit ? INR(l.credit) : ''}</td></tr>`).join('')
      const body = `
        <div class="head"><div class="co">${esc(companyName)}</div><div class="ttl">${esc(t.label)} Voucher</div></div>
        ${d.status === 'Cancelled' ? `<div class="void">CANCELLED — ${esc(d.cancelReason ?? '')} (reversal ${esc(d.reversalNo ?? '')})</div>` : ''}
        <table class="meta"><tr><td><b>Voucher No</b> ${esc(d.voucherNo)}</td><td><b>Date</b> ${fmtDate(d.date)}</td></tr>
          <tr><td><b>Party</b> ${esc(d.partyName || '—')}</td><td><b>Reference</b> ${esc(d.reference || '—')}</td></tr></table>
        <table><tr><th>Account</th><th class="right" style="width:120px">Debit (₹)</th><th class="right" style="width:120px">Credit (₹)</th></tr>${rows}
          <tr class="tot"><td class="right">Total</td><td class="right">${INR(d.amount)}</td><td class="right">${INR(d.amount)}</td></tr></table>
        <p><b>Amount in words:</b> ${amountInWords(Number(d.amount))}</p>
        ${d.narration ? `<p><b>Narration:</b> ${esc(d.narration)}</p>` : ''}
        <div class="sign"><div>Prepared by<br><span>${esc(d.createdBy)}</span></div><div>Checked by</div><div>Approved by</div>${d.type === 'payment' || d.type === 'receipt' ? `<div>${d.type === 'payment' ? 'Receiver' : 'Payer'}’s signature</div>` : ''}</div>`
      openPrint(`${t.label} Voucher ${d.voucherNo}`, body,
        `.head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid ${docAccent()};padding-bottom:8px}.co{font-size:18px;font-weight:700}.ttl{font-size:15px;font-weight:700;text-transform:uppercase;color:${docAccent()}}.meta td{border:0;padding:4px 0}.note{color:#64748b;font-size:11px}.tot td{font-weight:700;background:#f8fafc}.void{margin-top:10px;padding:6px 10px;border:1px solid #fca5a5;background:#fef2f2;color:#b91c1c;font-weight:700}.sign{display:flex;justify-content:space-between;gap:16px;margin-top:56px}.sign div{flex:1;border-top:1px solid #94a3b8;padding-top:4px;text-align:center;color:#475569}.sign span{font-size:11px;color:#0f172a}`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not print the voucher')
    }
  }

  // ── Exports (filtered list) ─────────────────────────────────────────────────
  const listTable = (money: (n: number) => string) => {
    const hdr = ['Voucher No', 'Date', 'Type', 'Party', 'Reference', 'Narration', 'Amount', 'Status']
    const rows = filtered.map(v => [v.voucherNo, v.date.slice(0, 10), typeDef(v.type).label, v.partyName, v.reference, v.narration, money(Number(v.amount)), v.status])
    return `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td${i === 6 ? ' class="right"' : ''}>${esc(String(c ?? ''))}</td>`).join('')}</tr>`).join('')}</table>`
  }
  const exportExcel = () => dlBlob(buildXls(listTable(n => String(n))), `vouchers-${today()}.xls`)
  const exportPdf = () => openPrint('Accounting Vouchers', `<h3>Accounting Vouchers${companyName ? ` — ${esc(companyName)}` : ''}</h3>${listTable(INR)}`)

  // ── Form content ────────────────────────────────────────────────────────────
  const formBody = (
    <>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
        <label>
          Voucher Type <span className="req">*</span>
          <select value={fType} onChange={e => changeType(e.target.value as VType)}>
            {TYPES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>
        <label>
          Date <span className="req">*</span>
          <input type="date" className={fe.cls('date')} value={fDate} onChange={e => setFDate(e.target.value)}/>
          <FieldError msg={fe.errors.date}/>
        </label>
        <label>
          Voucher No
          <input maxLength={40} value={fNo} onChange={e => setFNo(e.target.value.toUpperCase())} placeholder={`Auto (${def.prefix}…)`}/>
        </label>
        <label>
          Reference
          <input maxLength={80} value={fRef} onChange={e => setFRef(e.target.value)} placeholder="Cheque / UTR / bill no"/>
        </label>
        <p className="coa-form-full vch-help">{def.help}</p>
        <label style={{ gridColumn: 'span 2' }}>
          Party{fType === 'contra' || fType === 'journal' ? ' (optional)' : ''}
          <input maxLength={160} value={fParty} onChange={e => setFParty(e.target.value)} placeholder="Customer, supplier, employee…"/>
        </label>
        {def.main && (
          <label style={{ gridColumn: 'span 2' }}>
            {def.mainLabel} <span className="req">*</span>
            <SearchCombo
              options={toOptions(mainOptions)} value={fMainText} selectedId={fMain || null}
              onChange={v => { setFMainText(v); setFMain('') }}
              onSelect={o => { setFMain(String(o.id)); setFMainText(o.primary) }}
              strict onClear={() => setFMain('')}
              placeholder="Search account…" hasError={!!fe.errors.main}/>
            <FieldError msg={fe.errors.main}/>
          </label>
        )}
      </div>

      {/* Line items */}
      <div style={{ marginTop: '0.9rem' }}>
        <strong style={{ fontSize: '0.8rem', color: '#334155' }}>
          {isJournal ? 'Debit / Credit Lines' : def.linesLabel}
          {fe.errors.lines && <span className="field-error" style={{ display: 'inline', marginLeft: 6 }}>— {fe.errors.lines}</span>}
        </strong>
        <div style={{ overflowX: 'auto', border: `1px ${fe.errors.lines ? 'dashed #fca5a5' : 'solid #e2e8f0'}`, borderRadius: 6, marginTop: '0.4rem', background: fe.errors.lines ? '#fef2f2' : undefined }}>
          <div style={{ display: 'flex', fontWeight: 600, fontSize: '0.73rem', color: '#64748b', background: '#f8fafc', padding: '0.35rem 0.5rem', gap: '0.4rem', minWidth: 560 }}>
            <span style={{ flex: '2 1 200px' }}>Account</span>
            {isJournal
              ? <><span style={{ flex: '0 0 110px', textAlign: 'right' }}>Debit</span><span style={{ flex: '0 0 110px', textAlign: 'right' }}>Credit</span></>
              : <span style={{ flex: '0 0 120px', textAlign: 'right' }}>Amount</span>}
            <span style={{ flex: '1 1 140px' }}>Line Note</span>
            <span style={{ width: 28 }}/>
          </div>
          {fLines.map((l, i) => (
            <div key={i} className="po-item-row" style={{ flexWrap: 'nowrap', minWidth: 560, gap: '0.4rem', borderTop: '1px solid #f1f5f9', padding: '0.35rem 0.5rem' }}>
              <SearchCombo
                options={toOptions(lineOptions)} value={l.text} selectedId={l.coaCode || null}
                onChange={v => setLine(i, { text: v, coaCode: '' })}
                onSelect={o => setLine(i, { coaCode: String(o.id), text: o.primary })}
                strict onClear={() => setLine(i, { coaCode: '' })}
                placeholder="Search account…" inputClassName="po-item-input" wrapperStyle={{ flex: '2 1 200px' }}/>
              {isJournal ? (
                <>
                  <input maxLength={15} className="po-item-input" style={{ flex: '0 0 110px', textAlign: 'right' }} inputMode="decimal" placeholder="0.00"
                    value={l.debit} onChange={e => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })}/>
                  <input maxLength={15} className="po-item-input" style={{ flex: '0 0 110px', textAlign: 'right' }} inputMode="decimal" placeholder="0.00"
                    value={l.credit} onChange={e => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })}/>
                </>
              ) : (
                <input maxLength={15} className="po-item-input" style={{ flex: '0 0 120px', textAlign: 'right' }} inputMode="decimal" placeholder="0.00"
                  value={l.amount} onChange={e => setLine(i, { amount: e.target.value })}/>
              )}
              <input maxLength={500} className="po-item-input" style={{ flex: '1 1 140px' }} placeholder="Optional" value={l.narration} onChange={e => setLine(i, { narration: e.target.value })}/>
              <button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} title="Remove line"
                disabled={fLines.length <= (isJournal ? 2 : 1)} onClick={() => setFLines(ls => ls.filter((_, j) => j !== i))}>
                <X size={12}/>
              </button>
            </div>
          ))}
        </div>
        {fType !== 'contra' && (
          <button type="button" className="coa-btn-outline" style={{ marginTop: '0.5rem' }} onClick={() => setFLines(ls => [...ls, blankLine()])}>
            <Plus size={13}/> Add Line
          </button>
        )}

        {/* Totals block */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem', fontSize: '0.83rem', color: '#475569', marginTop: '0.6rem' }}>
          {isJournal && <span>Debits: {INR(totalDr)} · Credits: {INR(totalCr)}</span>}
          {isJournal && totalDr !== totalCr && (totalDr || totalCr) ? <span style={{ color: '#dc2626' }}>Difference: {INR(Math.abs(totalDr - totalCr))}</span> : null}
          <strong style={{ fontSize: '0.9rem', color: '#1e293b', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
            Voucher Total: ₹{INR(totalDr)}
          </strong>
          {totalDr > 0 && <span style={{ fontSize: '0.74rem', color: '#64748b' }}>{amountInWords(totalDr)}</span>}
        </div>
      </div>

      <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: '0.6rem' }}>
        <label className="coa-form-full">
          Narration
          <textarea maxLength={500} rows={2} value={fNarr} onChange={e => setFNarr(e.target.value)} placeholder="What this voucher is for"/>
        </label>
      </div>
    </>
  )
  const formFooter = (
    <div className="coa-modal-footer" style={{ borderTop: formFull ? 'none' : undefined, padding: formFull ? 0 : undefined }}>
      <button className="coa-btn-outline" onClick={closeForm} disabled={posting}>Cancel</button>
      <button className="coa-btn-primary" onClick={() => void handleSubmit()} disabled={posting}>
        {posting ? 'Posting…' : `Post ${def.label} Voucher`}
      </button>
    </div>
  )

  // Full-page form
  if (showForm && formFull) {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}>
            <ArrowLeft size={14}/> Back
          </button>
          <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>New {def.label} Voucher</h4>
          <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }}
            title="Back to popup" onClick={() => setFormFull(false)}><Minimize2 size={14}/></button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{formBody}</div>
        <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{formFooter}</div>
      </div>
    )
  }

  return (
    <div className="coa-page">

      {/* Summary bar */}
      <div className="ldg-summary balanced">
          <span className="ldg-summary-head">Summary</span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <strong style={{ color: '#1e293b' }}>{filtered.length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> voucher{filtered.length !== 1 ? 's' : ''}</span>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Receipts</span>
            <strong style={{ color: '#047857' }}>{INR(totals.receipts)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Payments</span>
            <strong style={{ color: '#b91c1c' }}>{INR(totals.payments)}</strong>
          </span>
          {totals.cancelled > 0 && <>
            <span className="ldg-summary-sep"/>
            <span className="tab-count-badge tab-count-red">{totals.cancelled} cancelled</span>
          </>}
          <div className="ldg-summary-actions">
            <button className="coa-btn-outline" title="Export Excel" onClick={exportExcel} disabled={!filtered.length}><FileDown size={14}/> Excel</button>
            <button className="coa-btn-outline" title="Export PDF" onClick={exportPdf} disabled={!filtered.length}><FileDown size={14}/> PDF</button>
          </div>
          <div className="ldg-summary-icon-wrap"><ReceiptText size={18}/></div>
        </div>

      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search voucher no, party, reference…" value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => setDateFrom(clampFrom(e.target.value, dateTo))}/>
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo} onChange={e => setDateTo(clampTo(e.target.value, dateFrom))}/>
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }}><X size={11}/></button>
          )}
        </div>
        <select className="coa-filter-select" value={typeFilter} onChange={e => setTypeFilter(e.target.value as VType | 'All')}>
          <option value="All">All Types</option>
          {TYPES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <select className="coa-filter-select" value={statusFilter} onChange={e => setStatus(e.target.value as typeof statusFilter)}>
          <option value="All">All Statuses</option><option>Posted</option><option>Cancelled</option>
        </select>
        {canWrite && (
          <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => openAdd()}>
            <Plus size={14}/> New {typeFilter === 'All' ? 'Voucher' : `${typeDef(typeFilter).label} Voucher`}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th style={{ width: '22%' }}>Voucher No · Party</th>
              <th style={{ width: '10%' }}>Date</th>
              <th style={{ width: '11%' }}>Type</th>
              <th>Narration · Reference</th>
              <th style={{ width: '12%', textAlign: 'right' }}>Amount</th>
              <th style={{ width: '10%', textAlign: 'center' }}>Status</th>
              <th style={{ width: '11%', textAlign: 'center' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={7} className="coa-empty-row">
                {loading ? 'Loading…' : vouchers.length === 0 ? `No vouchers yet${canWrite ? ' — click "New Voucher" to post the first one.' : '.'}` : 'No vouchers match your filters.'}
              </td></tr>
            )}
            {paged.map(v => (
              <tr key={v.id} style={{ cursor: 'pointer', ...(v.status === 'Cancelled' ? { opacity: 0.7 } : {}) }} onClick={() => void openDetail(v)}>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                    <span className="coa-code" style={v.status === 'Cancelled' ? { textDecoration: 'line-through' } : undefined}>{v.voucherNo}</span>
                    <span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{v.partyName || <span style={{ color: '#cbd5e1' }}>—</span>}</span>
                  </div>
                </td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{fmtDate(v.date)}</td>
                <td><span className={`vch-type vch-type--${v.type}`}>{typeDef(v.type).label}</span></td>
                <td>
                  <div style={{ fontSize: '0.8rem', color: '#334155', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.narration || <span style={{ color: '#cbd5e1' }}>—</span>}</div>
                  {v.reference && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Ref: {v.reference}</div>}
                </td>
                <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>₹{INR(Number(v.amount))}</td>
                <td style={{ textAlign: 'center' }}>
                  <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', ...statusStyle(v.status) }}>{v.status}</span>
                </td>
                <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                  <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="View PDF" onClick={() => void printVoucher(v)}><Printer size={13}/></button>
                  <button className="coa-btn-edit" style={{ color: '#7c3aed' }} title="Activity Log" onClick={() => setLogDoc(v)}><Clock size={13}/></button>
                  {canWrite && v.status === 'Posted' && (
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel voucher" onClick={() => { setCancelTarget(v); setCancelReason(''); cancelFe.reset() }}><Ban size={13}/></button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">Page {page} of {totalPages} · {filtered.length} voucher{filtered.length !== 1 ? 's' : ''}</span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* New voucher — modal */}
      {showForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(860px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">New {def.label} Voucher</h4>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button className="coa-modal-close" title="Expand" onClick={() => setFormFull(true)}><Maximize2 size={14}/></button>
                <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
              </div>
            </div>
            <div className="coa-modal-body">{formBody}</div>
            {formFooter}
          </div>
        </div>
      )}

      {/* Detail */}
      {detail && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(760px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{typeDef(detail.type).label} Voucher · {detail.voucherNo}</h4>
              <button className="coa-modal-close" onClick={() => setDetail(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid vch-detail" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
                <div><span>Date</span><b>{fmtDate(detail.date)}</b></div>
                <div><span>Status</span><b><span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', ...statusStyle(detail.status) }}>{detail.status}</span></b></div>
                <div><span>Amount</span><b>₹{INR(Number(detail.amount))}</b></div>
                <div><span>Party</span><b>{detail.partyName || '—'}</b></div>
                <div><span>Reference</span><b>{detail.reference || '—'}</b></div>
                <div><span>Posted By</span><b>{detail.createdBy} · {new Date(detail.createdAt).toLocaleString('en-IN')}</b></div>
                {detail.narration && <div className="coa-form-full"><span>Narration</span><b style={{ fontWeight: 500 }}>{detail.narration}</b></div>}
              </div>

              <div className="coa-table-wrap" style={{ marginTop: '0.8rem' }}>
                <table className="coa-table">
                  <thead><tr><th>Account</th><th>Line Note</th><th style={{ textAlign: 'right' }}>Debit</th><th style={{ textAlign: 'right' }}>Credit</th></tr></thead>
                  <tbody>
                    {detail.lines.map((l, i) => (
                      <tr key={i}>
                        <td><span className="coa-code">{l.coaCode}</span> {l.accountName ?? acctName(l.coaCode)}</td>
                        <td style={{ color: '#64748b', fontSize: '0.8rem' }}>{l.narration}</td>
                        <td style={{ textAlign: 'right', color: '#0369a1' }}>{l.debit ? INR(l.debit) : ''}</td>
                        <td style={{ textAlign: 'right', color: '#7c3aed' }}>{l.credit ? INR(l.credit) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p style={{ fontSize: '0.78rem', color: '#64748b', margin: '0.5rem 0 0' }}>{amountInWords(Number(detail.amount))}</p>

              {detail.status === 'Cancelled' && (
                <div className="vch-cancelled">
                  <b>Cancelled</b> by {detail.cancelledBy} on {detail.cancelledAt ? new Date(detail.cancelledAt).toLocaleString('en-IN') : ''} — “{detail.cancelReason}”.
                  Reversing entry <span className="coa-code">{detail.reversalNo}</span>:
                  {detail.reversalLines.map((l, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, fontSize: '0.78rem' }}>
                      <span style={{ flex: 1 }}>{l.coaCode} {l.accountName ?? acctName(l.coaCode)}</span>
                      <span>{l.debit ? `Dr ${INR(l.debit)}` : `Cr ${INR(l.credit)}`}</span>
                    </div>
                  ))}
                </div>
              )}
              <RecordInternalNotes path="vouchers" id={detail.id} party="party" readOnly={!canWrite}/>
            </div>
            <div className="coa-modal-footer">
              {canWrite && detail.status === 'Posted' && (
                <button className="coa-btn-outline" style={{ marginRight: 'auto', color: '#dc2626', borderColor: '#fca5a5' }}
                  onClick={() => { setCancelTarget(detail); setCancelReason(''); cancelFe.reset() }}><Ban size={13}/> Cancel Voucher</button>
              )}
              <button className="coa-btn-outline" style={{ color: '#7c3aed' }} onClick={() => setLogDoc(detail)}><Clock size={13}/> Activity</button>
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => void printVoucher(detail)}><Printer size={13}/> View PDF</button>
              <button className="coa-btn-outline" onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm cancel */}
      {cancelTarget && (
        <div className="coa-modal-overlay" style={{ zIndex: 1050 }}>
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Cancel Voucher</h4>
              <button className="coa-modal-close" onClick={() => setCancelTarget(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569', marginTop: 0 }}>
                Cancel <strong>{cancelTarget.voucherNo}</strong> (₹{INR(Number(cancelTarget.amount))})? A reversing entry
                <strong> REV-{cancelTarget.voucherNo}</strong> is posted today. The voucher stays on record as Cancelled.
              </p>
              <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
                <label className="coa-form-full">
                  Reason <span className="req">*</span>
                  <input maxLength={2000} autoFocus className={cancelFe.cls('reason')} value={cancelReason} onChange={e => setCancelReason(e.target.value)} placeholder="e.g. Entered twice"
                    onKeyDown={e => { if (e.key === 'Enter') void confirmCancel() }}/>
                  <FieldError msg={cancelFe.errors.reason}/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>Keep Voucher</button>
              <button className="coa-btn-danger" onClick={() => void confirmCancel()} disabled={cancelling}>
                {cancelling ? 'Cancelling…' : 'Cancel Voucher'}
              </button>
            </div>
          </div>
        </div>
      )}

      {logDoc && <ActivityLogViewer docType="voucher" docId={logDoc.id} docNo={logDoc.voucherNo} onClose={() => setLogDoc(null)}/>}
    </div>
  )
}
