import { useState, useMemo, useEffect, Fragment, useRef } from 'react'
import { Plus, ChevronLeft, ChevronRight, X, Scale, ChevronDown, FileDown, Upload, Search, CalendarDays, BookOpen } from 'lucide-react'
import type { LedgerEntry, CoaAccount, Branch, SystemConfig } from '../../types'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { usePageSize, RowsSelect } from '../shared/tableUtils'

type Tab = 'journal' | 'gl' | 'soa'
type CoaType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'

type GlRow = {
  acct: CoaAccount
  isDebitNormal: boolean
  openingBalance: number
  rows: (LedgerEntry & { balance: number })[]
  closingBalance: number
  totalDr: number
  totalCr: number
}

type Props = {
  entries: LedgerEntry[]
  /** Add vouchers the server has just posted to the list */
  onPosted: (saved: LedgerEntry[]) => void
  coaList: CoaAccount[]
  branches: Branch[]
  sysConfig: SystemConfig
  onSysConfigChange: (c: SystemConfig) => void
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess?: (msg: string) => void
  tab: Tab
  onModuleChange?: (mod: string, tab?: string) => void
  /** Accounting Vouchers extension installed — adds its tab to the Accounts strip */
  showVouchers?: boolean
}

/** Local calendar date (toISOString would give yesterday's date before 5:30 am IST) */

type VoucherLine = { key: number; coaCode: string; debit: string; credit: string }
type VoucherForm = { voucherNo: string; date: string; branchCode: string; narration: string; lines: VoucherLine[] }
let _lineKey = 0
const blankLine = (): VoucherLine => ({ key: ++_lineKey, coaCode: '', debit: '', credit: '' })
const EMPTY_FORM: VoucherForm = { voucherNo: '', date: localToday(), branchCode: '', narration: '', lines: [blankLine(), blankLine()] }

const COA_TYPES: CoaType[] = ['Asset', 'Liability', 'Equity', 'Income', 'Expense']


const TYPE_COLOR: Record<string, string> = {
  Asset:     '#0ea5e9',
  Liability: '#f43f5e',
  Equity:    '#8b5cf6',
  Income:    '#22c55e',
  Expense:   '#f97316',
}

const TYPE_BG: Record<string, string> = {
  Asset:     '#f0f9ff',
  Liability: '#fff1f2',
  Equity:    '#faf5ff',
  Income:    '#f0fdf4',
  Expense:   '#fff7ed',
}

const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })

function fyStart(fiscalYear: string): string {
  const yr = parseInt(fiscalYear.slice(0, 4), 10)
  return isNaN(yr) ? new Date().getFullYear() + '-04-01' : `${yr}-04-01`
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

/** Text placed into the print / Excel HTML — narrations and names must never become markup */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function openPrint(title: string, body: string) {
  const w = window.open('', '_blank', 'width=900,height=700')
  if (!w) return
  w.document.write(`<html><head><title>${esc(title)}</title><style>body{font-family:sans-serif;font-size:12px}table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #ccc;padding:4px 8px}th{background:#f1f5f9}.right{text-align:right}</style></head><body><h3>${title}</h3>${body}</body></html>`)
  w.document.close(); w.print()
}

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

function balLabel(balance: number, isDebitNormal: boolean): string {
  const abs = INR(Math.abs(balance))
  if (balance === 0) return abs
  if (isDebitNormal) return balance > 0 ? `${abs} Dr` : `${abs} Cr`
  return balance > 0 ? `${abs} Cr` : `${abs} Dr`
}

function isUnusualBalance(balance: number, _isDebitNormal: boolean): boolean {
  return balance < 0
}

export default function LedgersPage({
  entries, onPosted, coaList, branches, sysConfig, onSysConfigChange, canWrite, onError, onSuccess, tab, onModuleChange,
}: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const today = localToday()

  // -- Journal Entries state --------------------------------------------------
  const [jrnlTypeFilter,  setJrnlTypeFilter]  = useState<CoaType | 'All'>('All')
  const [coaFilter,       setCoaFilter]       = useState('All')
  const [branchFilter,    setBranchFilter]    = useState('All')
  const [jrnlFrom,        setJrnlFrom]        = useState('')
  const [jrnlTo,          setJrnlTo]          = useState('')
  const [showForm,        setShowForm]        = useState(false)
  const [form,            setForm]            = useState<VoucherForm>(EMPTY_FORM)
  const fe = useFieldErrors(form)
  const [posting,         setPosting]         = useState(false)
  const [sortCol,         setSortCol]         = useState<'date' | 'voucherNo' | 'coaCode'>('date')
  const [sortAsc,         setSortAsc]         = useState(false)
  const [page,            setPage]            = useState(1)
  const [jrnlSearch,      setJrnlSearch]      = useState('')

  useEffect(() => { setPage(1) }, [coaFilter, branchFilter, jrnlFrom, jrnlTo, jrnlTypeFilter, sortCol, sortAsc, jrnlSearch])

  // -- SOA state -------------------------------------------------------------
  const [soaTypeFilter, setSoaTypeFilter] = useState<CoaType | 'All'>('All')
  const [soaCode,       setSoaCode]       = useState(coaList[0]?.code ?? '')
  const [soaFrom,       setSoaFrom]       = useState(fyStart(sysConfig.fiscalYear))
  const [soaTo,         setSoaTo]         = useState(today)
  const [soaBranch,     setSoaBranch]     = useState('All')

  // -- GL state --------------------------------------------------------------
  const [glTypeFilter,  setGlTypeFilter]  = useState<CoaType | 'All'>('All')
  const [glGroupFilter, setGlGroupFilter] = useState('All')
  const [glBranch,      setGlBranch]      = useState('All')
  const [glFrom,        setGlFrom]        = useState(fyStart(sysConfig.fiscalYear))
  const [glTo,          setGlTo]          = useState(today)
  const [expandedGl,    setExpandedGl]    = useState<Set<string>>(new Set())


  const importRef = useRef<HTMLInputElement>(null)

  const method = sysConfig.accountingMethod
  const toggleMethod = () =>
    onSysConfigChange({ ...sysConfig, accountingMethod: method === 'Cash' ? 'Accrual' : 'Cash' })

  // -- SOA account list (respects method + type filter) ----------------------
  const soaCoaList = useMemo(() => {
    let list = method === 'Cash' ? coaList.filter(a => a.group === 'Cash & Bank') : coaList
    if (soaTypeFilter !== 'All') list = list.filter(a => a.type === soaTypeFilter)
    return list
  }, [method, coaList, soaTypeFilter])

  useEffect(() => {
    if (!soaCoaList.find(a => a.code === soaCode) && soaCoaList.length > 0) {
      setSoaCode(soaCoaList[0].code)
    }
  }, [soaCoaList, soaCode])

  const openAdd = () => {
    setForm({ ...EMPTY_FORM, date: localToday(), branchCode: defaultBranch(branches), lines: [blankLine(), blankLine()] })
    fe.reset()
    setShowForm(true)
  }

  const setLine = (key: number, patch: Partial<VoucherLine>) =>
    setForm(f => ({ ...f, lines: f.lines.map(l => l.key === key ? { ...l, ...patch } : l) }))
  const voucherDr = form.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)
  const voucherCr = form.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0)
  const filledLines = form.lines.filter(l => l.coaCode && ((Number(l.debit) || 0) > 0 || (Number(l.credit) || 0) > 0))
  const voucherReady = filledLines.length >= 2 && voucherDr > 0 && Math.abs(voucherDr - voucherCr) < 0.005

  /** Post the whole voucher at once — the server checks it balances and books it atomically */
  const handleSubmit = async () => {
    onError('')
    if (posting || !fe.validate({
      date:  !form.date && 'Date is required.',
      lines: !voucherReady && (voucherDr === 0 && voucherCr === 0 ? 'Enter at least one debit line and one credit line.'
        : Math.abs(voucherDr - voucherCr) < 0.005 ? 'Choose an account on every line with an amount.'
        : 'Debits and credits must be equal before posting.'),
    })) return
    setPosting(true)
    try {
      const saved = await api.post<LedgerEntry[]>('/ledger', filledLines.map(l => ({
        voucherNo: form.voucherNo.trim(), date: form.date, coaCode: l.coaCode,
        debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, branchCode: form.branchCode, narration: form.narration,
      })))
      onPosted(saved)
      setShowForm(false)
      setForm(EMPTY_FORM)
      onSuccess?.(`Voucher ${saved[0]?.voucherNo ?? ''} posted`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not post the voucher')
    } finally { setPosting(false) }
  }

  // -- Import CSV ------------------------------------------------------------
  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const text = ev.target?.result as string
        const lines = text.split(/\r?\n/).filter(l => l.trim())
        if (lines.length < 2) { onError('CSV must have a header row and at least one data row'); return }
        const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/[^a-z]/g, ''))
        const get = (row: string[], ...keys: string[]) => {
          for (const k of keys) { const i = headers.indexOf(k); if (i >= 0) return row[i]?.trim().replace(/^"|"$/g, '') ?? '' }
          return ''
        }
        const errors: string[] = []
        const vouchers = new Map<string, { voucherNo: string; date: string; coaCode: string; debit: number; credit: number; branchCode: string; narration: string }[]>()
        lines.slice(1).forEach((line, idx) => {
          const cols = line.split(',')
          const voucherNo  = get(cols, 'voucherno', 'voucher')
          const date       = get(cols, 'date')
          const coaCode    = get(cols, 'coacode', 'account', 'code')
          const debit      = Number(get(cols, 'debit'))  || 0
          const credit     = Number(get(cols, 'credit')) || 0
          const branchCode = get(cols, 'branchcode', 'branch') || defaultBranch(branches)
          const narration  = get(cols, 'narration', 'description', 'desc')
          if (!voucherNo || !date || !coaCode) {
            errors.push(`Row ${idx + 2}: missing voucherNo, date or coaCode`); return
          }
          vouchers.set(voucherNo, [...(vouchers.get(voucherNo) ?? []), { voucherNo, date, coaCode, debit, credit, branchCode, narration }])
        })
        // Each voucher is posted on its own: a voucher that doesn't balance is reported, the rest still go in
        void (async () => {
          const posted: LedgerEntry[] = []
          for (const [no, rows] of vouchers) {
            try { posted.push(...await api.post<LedgerEntry[]>('/ledger', rows)) }
            catch (err) { errors.push(`Voucher ${no}: ${err instanceof Error ? err.message : 'not posted'}`) }
          }
          if (posted.length) {
            onPosted(posted)
            const count = new Set(posted.map(p => p.voucherNo)).size
            onSuccess?.(`Imported ${count} voucher${count !== 1 ? 's' : ''} (${posted.length} lines)`)
          }
          if (errors.length > 0)
            onError(errors.length === 1 ? errors[0] : `Import finished with ${errors.length} problems:\n${errors.join('\n')}`)
        })()
      } catch (_e: unknown) { onError('Failed to parse file') }
      if (importRef.current) importRef.current.value = ''
    }
    reader.readAsText(file)
  }

  // -- Export Journal ---------------------------------------------------------
  const exportJournalExcel = () => {
    const hdr = ['Voucher No', 'Date', 'Account', 'Branch', 'Debit', 'Credit', 'Narration']
    const rows = filtered.map(e => {
      const acct = coaList.find(a => a.code === e.coaCode)
      return [e.voucherNo, e.date, `${e.coaCode}${acct ? ' — ' + acct.name : ''}`, e.branchCode,
              e.debit > 0 ? e.debit : '', e.credit > 0 ? e.credit : '', e.narration]
    })
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    dlBlob(buildXls(tbl), `journal-entries-${today}.xls`)
  }
  const exportJournalPdf = () => {
    const hdr = ['Voucher No', 'Date', 'Account', 'Branch', 'Debit', 'Credit', 'Narration']
    const rows = filtered.map(e => {
      const acct = coaList.find(a => a.code === e.coaCode)
      return [e.voucherNo, e.date, `${e.coaCode}${acct ? ' — ' + acct.name : ''}`, e.branchCode,
              e.debit > 0 ? INR(e.debit) : '—', e.credit > 0 ? INR(e.credit) : '—', e.narration]
    })
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td${i >= 4 && i <= 5 ? ' class="right"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    openPrint('Journal Entries', tbl)
  }

  // -- Export GL --------------------------------------------------------------
  const exportGlExcel = () => {
    const hdr = ['Code', 'Account', 'Type', 'Group', 'Opening Bal', 'Entries', 'Total Debit', 'Closing Bal']
    const rows: (string | number)[][] = []
    glData.forEach(d => {
      rows.push([d.acct.code, d.acct.name, d.acct.type, d.acct.group,
                 balLabel(d.openingBalance, d.isDebitNormal), d.rows.length, d.totalDr, balLabel(d.closingBalance, d.isDebitNormal)])
    })
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    dlBlob(buildXls(tbl), `general-ledger-${today}.xls`)
  }
  const exportGlPdf = () => {
    const hdr = ['Code', 'Account', 'Type', 'Opening Bal', 'Entries', 'Total Debit', 'Closing Bal']
    const rows = glData.map(d => [d.acct.code, d.acct.name, d.acct.type,
      balLabel(d.openingBalance, d.isDebitNormal), d.rows.length, INR(d.totalDr), balLabel(d.closingBalance, d.isDebitNormal)])
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td${i >= 3 ? ' class="right"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    openPrint('General Ledger', tbl)
  }

  // -- Export SOA -------------------------------------------------------------
  const exportSoaExcel = () => {
    if (!soaData) return
    const hdr = ['Date', 'Voucher No', 'Narration', 'Debit', 'Credit', 'Balance']
    const rows = soaData.rows.map(r => [r.date, r.voucherNo, r.narration,
      r.debit > 0 ? r.debit : '', r.credit > 0 ? r.credit : '', balLabel(r.balance, soaData.isDebitNormal)])
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    dlBlob(buildXls(tbl), `soa-${soaData.acct.code}-${today}.xls`)
  }
  const exportSoaPdf = () => {
    if (!soaData) return
    const hdr = ['Date', 'Voucher No', 'Narration', 'Debit', 'Credit', 'Balance']
    const rows = soaData.rows.map(r => [r.date, r.voucherNo, r.narration,
      r.debit > 0 ? INR(r.debit) : '—', r.credit > 0 ? INR(r.credit) : '—', balLabel(r.balance, soaData.isDebitNormal)])
    const tbl = `<table><tr>${hdr.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td${i >= 3 ? ' class="right"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
    openPrint(`SOA — ${soaData.acct.code} ${soaData.acct.name}`, tbl)
  }

  const filtered = useMemo(() => {

    let base = entries
    if (method === 'Cash') {
      base = base.filter(e => coaList.find(a => a.code === e.coaCode)?.group === 'Cash & Bank')
    }
    if (jrnlTypeFilter !== 'All') {
      base = base.filter(e => coaList.find(a => a.code === e.coaCode)?.type === jrnlTypeFilter)
    }
    if (jrnlFrom) base = base.filter(e => e.date >= jrnlFrom)
    if (jrnlTo)   base = base.filter(e => e.date <= jrnlTo)
    if (jrnlSearch) {
      const q = jrnlSearch.toLowerCase()
      base = base.filter(e =>
        e.voucherNo.toLowerCase().includes(q) ||
        e.narration.toLowerCase().includes(q) ||
        e.coaCode.toLowerCase().includes(q)
      )
    }
    return base
      .filter(e =>
        (coaFilter    === 'All' || e.coaCode    === coaFilter) &&
        (branchFilter === 'All' || e.branchCode === branchFilter)
      )
      .sort((a, b) => {
        const av = a[sortCol].toLowerCase()
        const bv = b[sortCol].toLowerCase()
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av)
      })
  }, [entries, coaFilter, branchFilter, jrnlFrom, jrnlTo, jrnlTypeFilter, sortCol, sortAsc, method, coaList])

  const filteredTotals = useMemo(() => ({
    debit:  filtered.reduce((s, e) => s + e.debit,  0),
    credit: filtered.reduce((s, e) => s + e.credit, 0),
  }), [filtered])

  const sort = (col: typeof sortCol) => {
    if (sortCol === col) setSortAsc(p => !p)
    else { setSortCol(col); setSortAsc(col !== 'date') }
  }
  const sortIcon = (col: typeof sortCol) => sortCol === col ? (sortAsc ? ' ↑' : ' ↓') : ''

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged      = filtered.slice((page - 1) * pageSize, page * pageSize)

  const usedCodes    = [...new Set(entries.map(e => e.coaCode))].sort()
  const usedBranches = [...new Set(entries.map(e => e.branchCode))].sort()

  const soaData = useMemo(() => {
    const acct = coaList.find(a => a.code === soaCode)
    if (!acct) return null

    const isDebitNormal = acct.normalBalance === 'Debit'

    const prior   = entries.filter(e =>
      e.coaCode === soaCode &&
      (soaBranch === 'All' || e.branchCode === soaBranch) &&
      e.date < soaFrom,
    )
    const priorDr = prior.reduce((s, e) => s + e.debit,  0)
    const priorCr = prior.reduce((s, e) => s + e.credit, 0)
    const openingBalance = isDebitNormal
      ? acct.openingBalance + priorDr - priorCr
      : acct.openingBalance + priorCr - priorDr

    const rangeEntries = entries
      .filter(e =>
        e.coaCode === soaCode &&
        (soaBranch === 'All' || e.branchCode === soaBranch) &&
        e.date >= soaFrom && e.date <= soaTo,
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)

    let bal = openingBalance
    const rows = rangeEntries.map(e => {
      bal = isDebitNormal
        ? bal + e.debit - e.credit
        : bal + e.credit - e.debit
      return { ...e, balance: bal }
    })

    const totalDr = rangeEntries.reduce((s, e) => s + e.debit,  0)
    const totalCr = rangeEntries.reduce((s, e) => s + e.credit, 0)

    return { acct, isDebitNormal, openingBalance, rows, closingBalance: bal, totalDr, totalCr }
  }, [entries, coaList, soaCode, soaFrom, soaTo, soaBranch])

  // -- GL: all groups available for filter dropdown ---------------------------
  const allGlGroups = useMemo(() => [...new Set(coaList.map(a => a.group))].sort(), [coaList])

  // -- GL data: one GlRow per active account matching filters -----------------
  const glData = useMemo((): GlRow[] => {
    const accts = coaList.filter(a => {
      if (glTypeFilter  !== 'All' && a.type  !== glTypeFilter)  return false
      if (glGroupFilter !== 'All' && a.group !== glGroupFilter) return false
      return true
    })
    return accts.map(acct => {
      const isDebitNormal = acct.normalBalance === 'Debit'
      const allEnt = entries.filter(e =>
        e.coaCode === acct.code && (glBranch === 'All' || e.branchCode === glBranch)
      )
      const prior   = allEnt.filter(e => e.date < glFrom)
      const priorDr = prior.reduce((s, e) => s + e.debit,  0)
      const priorCr = prior.reduce((s, e) => s + e.credit, 0)
      const openingBalance = isDebitNormal
        ? acct.openingBalance + priorDr - priorCr
        : acct.openingBalance + priorCr - priorDr
      const rangeEntries = allEnt
        .filter(e => e.date >= glFrom && e.date <= glTo)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      let bal = openingBalance
      const rows = rangeEntries.map(e => {
        bal = isDebitNormal ? bal + e.debit - e.credit : bal + e.credit - e.debit
        return { ...e, balance: bal }
      })
      const totalDr = rangeEntries.reduce((s, e) => s + e.debit,  0)
      const totalCr = rangeEntries.reduce((s, e) => s + e.credit, 0)
      return { acct, isDebitNormal, openingBalance, rows, closingBalance: bal, totalDr, totalCr }
    }).filter(d => d.rows.length > 0 || d.openingBalance !== 0 || d.acct.openingBalance !== 0)
  }, [entries, coaList, glFrom, glTo, glTypeFilter, glGroupFilter, glBranch])

  const glByType = useMemo(() => {
    const groups: Partial<Record<CoaType, GlRow[]>> = {}
    for (const d of glData) {
      if (!groups[d.acct.type as CoaType]) groups[d.acct.type as CoaType] = []
      groups[d.acct.type as CoaType]!.push(d)
    }
    return groups
  }, [glData])

  const toggleGlExpand = (code: string) => setExpandedGl(prev => {
    const next = new Set(prev)
    if (next.has(code)) next.delete(code); else next.add(code)
    return next
  })

  return (
    <div className="coa-page">
      <input type="file" accept=".csv,.txt" ref={importRef} style={{display:'none'}} onChange={handleImport}/>


      {/* ── COA gate: block ledger tabs until Chart of Accounts is set up ── */}
      {coaList.length === 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 1rem', gap: '1.2rem', textAlign: 'center' }}>
          <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#fef9c3', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <BookOpen size={24} style={{ color: '#ca8a04' }}/>
          </div>
          <div>
            <h3 style={{ margin: '0 0 0.35rem', fontSize: '1rem', color: '#1e293b', fontWeight: 600 }}>Chart of Accounts not set up</h3>
            <p style={{ margin: 0, fontSize: '0.86rem', color: '#6b7280', maxWidth: 380 }}>
              Journal entries, General Ledger and Statement of Accounts are available only after your Chart of Accounts is configured.
            </p>
          </div>
          {onModuleChange && (
            <button
              className="coa-btn-primary"
              style={{ display: 'flex', alignItems: 'center', gap: 7 }}
              onClick={() => onModuleChange('coa')}
            >
              <BookOpen size={15}/> Set Up Chart of Accounts
            </button>
          )}
        </div>
      )}

      {/* ----------------------------------------------
          TAB: JOURNAL ENTRIES
          ---------------------------------------------- */}
      {coaList.length > 0 && tab === 'journal' && (<>

        {/* Balance summary */}
        <div className={`ldg-summary${filteredTotals.debit === filteredTotals.credit ? ' balanced' : ' unbalanced'}`}>
          <span className="ldg-summary-head">Summary</span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <strong style={{ color: '#1e293b' }}>{filtered.length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {filtered.length !== 1 ? 'entries' : 'entry'}</span>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Dr</span>
            <strong style={{ color: '#0369a1' }}>{INR(filteredTotals.debit)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Cr</span>
            <strong style={{ color: '#7c3aed' }}>{INR(filteredTotals.credit)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className={`tab-count-badge ${filteredTotals.debit === filteredTotals.credit ? 'tab-count-green' : 'tab-count-red'}`}>
            {filteredTotals.debit === filteredTotals.credit
              ? '✓ Balanced'
              : `Diff: ${INR(Math.abs(filteredTotals.debit - filteredTotals.credit))}`}
          </span>
          <div className="ldg-summary-actions">
            <button className="coa-btn-outline" title="Export Excel" onClick={exportJournalExcel}><FileDown size={14}/> Excel</button>
            <button className="coa-btn-outline" title="Export PDF" onClick={exportJournalPdf}><FileDown size={14}/> PDF</button>
            {canWrite && (
              <button className="coa-btn-outline" title="Import CSV" onClick={() => importRef.current?.click()}>
                <Upload size={14}/> Import
              </button>
            )}
          </div>
          <div className="ldg-summary-icon-wrap">
            <Scale size={18}/>
          </div>
        </div>

        {/* Toolbar */}
        <div className="coa-toolbar">
          <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 130 }}>
            <Search size={14} className="coa-search-icon"/>
            <input maxLength={100} className="coa-search" placeholder="Search voucher or narration…"
              value={jrnlSearch} onChange={e => { setJrnlSearch(e.target.value); setPage(1) }}/>
          </div>
          <select className="coa-filter-select" value={jrnlTypeFilter} onChange={e => setJrnlTypeFilter(e.target.value as CoaType | 'All')}>
            <option value="All">All Types</option>
            {COA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="coa-filter-select" value={coaFilter} onChange={e => setCoaFilter(e.target.value)}>
            <option value="All">All Accounts</option>
            {usedCodes.map(c => {
              const a = coaList.find(x => x.code === c)
              return <option key={c} value={c}>{c}{a ? ` — ${a.name}` : ''}</option>
            })}
          </select>
          <select className="coa-filter-select" value={branchFilter} onChange={e => setBranchFilter(e.target.value)}>
            <option value="All">All Branches</option>
            {usedBranches.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <div className="coa-date-range">
            <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
            <input max={fromMax(jrnlTo)} type="date" className="coa-date-range-input" value={jrnlFrom} onChange={e => { setJrnlFrom(clampFrom(e.target.value, jrnlTo)); setPage(1) }}/>
            <span className="coa-date-range-sep">–</span>
            <input min={jrnlFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={jrnlTo} onChange={e => { setJrnlTo(clampTo(e.target.value, jrnlFrom)); setPage(1) }}/>
            {(jrnlFrom || jrnlTo) && (
              <button className="coa-date-range-clear" onClick={() => { setJrnlFrom(''); setJrnlTo(''); setPage(1) }}><X size={11}/></button>
            )}
          </div>
          {(jrnlSearch || jrnlTypeFilter !== 'All' || coaFilter !== 'All' || branchFilter !== 'All') && (
            <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }}
              onClick={() => { setJrnlSearch(''); setJrnlTypeFilter('All'); setCoaFilter('All'); setBranchFilter('All'); setPage(1) }}>
              <X size={12}/> Clear
            </button>
          )}
          <button className={`ldg-method-badge ${method === 'Cash' ? 'cash' : 'accrual'}`} onClick={toggleMethod}
            title={`Switch to ${method === 'Cash' ? 'Accrual' : 'Cash'} Basis`}>
            <span className="ldg-method-dot"/>
            {method === 'Cash' ? 'Cash Basis' : 'Accrual Basis'}
          </button>
          {canWrite && (
            <button className="coa-btn-primary" style={{ marginLeft: 'auto' }} onClick={openAdd}>
              <Plus size={14}/> New Voucher
            </button>
          )}
        </div>

        {/* Journal table */}
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead>
              <tr>
                <th className="ldg-th-sort" onClick={() => sort('voucherNo')}>Voucher No{sortIcon('voucherNo')}</th>
                <th className="ldg-th-sort" onClick={() => sort('date')}>Date{sortIcon('date')}</th>
                <th className="ldg-th-sort" onClick={() => sort('coaCode')}>Account{sortIcon('coaCode')}</th>
                <th>Branch</th>
                <th className="ldg-th-right">Debit</th>
                <th className="ldg-th-right">Credit</th>
                <th>Narration</th>
              </tr>
            </thead>
            <tbody>
              {paged.length === 0 && (
                <tr><td colSpan={7} className="ldg-empty-row">No ledger entries match the current filters.</td></tr>
              )}
              {paged.map(e => {
                const acct = coaList.find(a => a.code === e.coaCode)
                return (
                  <tr key={e.id}>
                    <td><span className="ldg-voucher">{e.voucherNo}</span></td>
                    <td><span className="ldg-date">{e.date}</span></td>
                    <td>
                      <span className="ldg-coa-pill">{e.coaCode}</span>
                      {acct && <span className="ldg-acct-name">{acct.name}</span>}
                    </td>
                    <td><span className="ldg-branch-tag">{e.branchCode}</span></td>
                    <td className="ldg-th-right">
                      {e.debit > 0
                        ? <span className="ldg-debit">{INR(e.debit)}</span>
                        : <span className="ldg-zero">—</span>}
                    </td>
                    <td className="ldg-th-right">
                      {e.credit > 0
                        ? <span className="ldg-credit">{INR(e.credit)}</span>
                        : <span className="ldg-zero">—</span>}
                    </td>
                    <td><span className="ldg-narration">{e.narration}</span></td>
                  </tr>
                )
              })}
            </tbody>
            {paged.length > 0 && (
              <tfoot>
                <tr className="ldg-tfoot-totals">
                  <td colSpan={4} className="ldg-tfoot-label">Page Total</td>
                  <td className="ldg-th-right ldg-debit">{INR(paged.reduce((s, e) => s + e.debit,  0))}</td>
                  <td className="ldg-th-right ldg-credit">{INR(paged.reduce((s, e) => s + e.credit, 0))}</td>
                  <td/>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">
            Page {page} of {totalPages} · {filtered.length} entr{filtered.length !== 1 ? 'ies' : 'y'}
          </span>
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
      </>)}

      {/* ----------------------------------------------
          TAB: GENERAL LEDGER
          ---------------------------------------------- */}
      {coaList.length > 0 && tab === 'gl' && (<>

        {/* GL summary */}
        <div className="ldg-summary">
          <span className="ldg-summary-head">Summary</span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <strong style={{ color: '#1e293b' }}>{glData.length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {glData.length !== 1 ? 'accounts' : 'account'}</span>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Dr</span>
            <strong style={{ color: '#0369a1' }}>{INR(glData.reduce((s,d)=>s+d.totalDr,0))}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Cr</span>
            <strong style={{ color: '#7c3aed' }}>{INR(glData.reduce((s,d)=>s+d.totalCr,0))}</strong>
          </span>
          <div className="ldg-summary-actions">
            <button className="coa-btn-outline" title="Export GL Excel" onClick={exportGlExcel}><FileDown size={14}/> Excel</button>
            <button className="coa-btn-outline" title="Export GL PDF" onClick={exportGlPdf}><FileDown size={14}/> PDF</button>
          </div>
          <div className="ldg-summary-icon-wrap"><Scale size={18}/></div>
        </div>

        {/* GL filters bar */}
        <div className="coa-toolbar">
          <div className="coa-date-range">
            <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
            <input max={fromMax(glTo)} type="date" className="coa-date-range-input" value={glFrom} onChange={e => setGlFrom(clampFrom(e.target.value, glTo))}/>
            <span className="coa-date-range-sep">–</span>
            <input min={glFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={glTo} onChange={e => setGlTo(clampTo(e.target.value, glFrom))}/>
          </div>
          <select className="coa-filter-select" value={glTypeFilter} onChange={e => setGlTypeFilter(e.target.value as CoaType | 'All')}>
            <option value="All">All Types</option>
            {COA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="coa-filter-select" value={glGroupFilter} onChange={e => setGlGroupFilter(e.target.value)}>
            <option value="All">All Groups</option>
            {allGlGroups.map(g => <option key={g} value={g}>{g}</option>)}
          </select>
          <select className="coa-filter-select" value={glBranch} onChange={e => setGlBranch(e.target.value)}>
            <option value="All">All Branches</option>
            {branches.map(b => <option key={b.id} value={b.code}>{b.code} — {b.name}</option>)}
          </select>
          {(glTypeFilter !== 'All' || glGroupFilter !== 'All' || glBranch !== 'All'
            || glFrom !== fyStart(sysConfig.fiscalYear) || glTo !== today) && (
            <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }}
              onClick={() => {
                setGlTypeFilter('All'); setGlGroupFilter('All'); setGlBranch('All')
                setGlFrom(fyStart(sysConfig.fiscalYear)); setGlTo(today)
              }}>
              <X size={12}/> Clear
            </button>
          )}
          <button className={`ldg-method-badge ${method === 'Cash' ? 'cash' : 'accrual'}`} onClick={toggleMethod}
            style={{ marginLeft: 'auto' }}
            title={`Switch to ${method === 'Cash' ? 'Accrual' : 'Cash'} Basis`}>
            <span className="ldg-method-dot"/>
            {method === 'Cash' ? 'Cash Basis' : 'Accrual Basis'}
          </button>
        </div>

        {glData.length === 0
          ? <p className="ldg-empty-row">No accounts with activity for the selected filters.</p>
          : (
            <div className="coa-table-wrap">
              {COA_TYPES.map(type => {
                const grp = glByType[type]
                if (!grp?.length) return null
                const typeDr = grp.reduce((s,d)=>s+d.totalDr,0)
                const typeCr = grp.reduce((s,d)=>s+d.totalCr,0)
                return (
                  <table className="ldg-gl-table" key={type}>
                    <thead>
                      <tr className="ldg-gl-type-hdr" style={{background: TYPE_BG[type]}}>
                        <th colSpan={6} style={{color: TYPE_COLOR[type], borderLeft:`3px solid ${TYPE_COLOR[type]}`}}>
                          {type}
                        </th>
                        <th className="ldg-th-right" style={{color: TYPE_COLOR[type]}}>Dr {INR(typeDr)}</th>
                        <th className="ldg-th-right" style={{color: TYPE_COLOR[type]}}>Cr {INR(typeCr)}</th>
                      </tr>
                      <tr className="ldg-gl-col-hdr">
                        <th style={{width:'24px'}}/>
                        <th>Code</th>
                        <th>Account Name</th>
                        <th>Group</th>
                        <th className="ldg-th-right">Opening Bal</th>
                        <th className="ldg-th-right">Entries</th>
                        <th className="ldg-th-right">Debit</th>
                        <th className="ldg-th-right">Closing Bal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.map(d => {
                        const isExp = expandedGl.has(d.acct.code)
                        return (
                          <Fragment key={d.acct.code}>
                            <tr className="ldg-gl-acct-row" onClick={() => toggleGlExpand(d.acct.code)}>
                              <td className="ldg-gl-expand-cell">
                                <ChevronDown size={13} className={`ldg-gl-chevron${isExp?' open':''}`}/>
                              </td>
                              <td><span className="ldg-coa-pill">{d.acct.code}</span></td>
                              <td className="ldg-gl-acct-name">{d.acct.name}</td>
                              <td><span className="ldg-branch-tag">{d.acct.group}</span></td>
                              <td className={`ldg-th-right ${isUnusualBalance(d.openingBalance, d.isDebitNormal) ? 'ldg-unusual' : ''}`}>
                                {balLabel(d.openingBalance, d.isDebitNormal)}
                              </td>
                              <td className="ldg-th-right">{d.rows.length}</td>
                              <td className="ldg-th-right"><span className="ldg-debit">{d.totalDr > 0 ? INR(d.totalDr) : '—'}</span></td>
                              <td className={`ldg-th-right ${isUnusualBalance(d.closingBalance, d.isDebitNormal) ? 'ldg-unusual' : ''}`}>
                                <strong>{balLabel(d.closingBalance, d.isDebitNormal)}</strong>
                              </td>
                            </tr>
                            {isExp && d.rows.map(r => (
                              <tr key={r.id} className="ldg-gl-txn-row">
                                <td/>
                                <td><span className="ldg-date" style={{fontSize:'11px'}}>{r.date}</span></td>
                                <td colSpan={2} style={{fontSize:'11.5px'}}>
                                  <span className="ldg-voucher" style={{fontSize:'10px',marginRight:'6px'}}>{r.voucherNo}</span>
                                  {r.narration}
                                </td>
                                <td/>
                                <td className="ldg-th-right">
                                  {r.debit  > 0 ? <span className="ldg-debit">{INR(r.debit)}</span>
                                                : <span className="ldg-credit">{INR(r.credit)}</span>}
                                </td>
                                <td/>
                                <td className="ldg-th-right" style={{fontSize:'11px'}}>
                                  {balLabel(r.balance, d.isDebitNormal)}
                                </td>
                              </tr>
                            ))}
                          </Fragment>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="ldg-tfoot-totals">
                        <td colSpan={5}/>
                        <td className="ldg-th-right"><strong>{grp.reduce((s,d)=>s+d.rows.length,0)}</strong></td>
                        <td className="ldg-th-right ldg-debit"><strong>{INR(typeDr)}</strong></td>
                        <td/>
                      </tr>
                    </tfoot>
                  </table>
                )
              })}
            </div>
          )
        }
      </>)}

      {/* ----------------------------------------------
          TAB: STATEMENT OF ACCOUNTS
          ---------------------------------------------- */}
      {coaList.length > 0 && tab === 'soa' && (<>

        {/* SOA summary — shown first when account data is available */}
        {soaData && (
        <div className="ldg-summary">
          <span className="ldg-summary-head">Summary</span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <strong style={{ color: '#1e293b' }}>{soaData.rows.length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {soaData.rows.length !== 1 ? 'transactions' : 'transaction'}</span>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Opening</span>
            <strong style={{ color: '#1e293b' }}>{balLabel(soaData.openingBalance, soaData.isDebitNormal)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Dr</span>
            <strong style={{ color: '#0369a1' }}>{INR(soaData.totalDr)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat">
            <span className="ldg-summary-stat-lbl">Cr</span>
            <strong style={{ color: '#7c3aed' }}>{INR(soaData.totalCr)}</strong>
          </span>
          <span className="ldg-summary-sep"/>
          <span className={`tab-count-badge ${isUnusualBalance(soaData.closingBalance, soaData.isDebitNormal) ? 'tab-count-red' : 'tab-count-green'}`}>
            Closing: {balLabel(soaData.closingBalance, soaData.isDebitNormal)}
          </span>
          <div className="ldg-summary-actions">
            <button className="coa-btn-outline" title="Export SOA Excel" onClick={exportSoaExcel}><FileDown size={14}/> Excel</button>
            <button className="coa-btn-outline" title="Export SOA PDF" onClick={exportSoaPdf}><FileDown size={14}/> PDF</button>
          </div>
          <div className="ldg-summary-icon-wrap"><Scale size={18}/></div>
        </div>
        )}

        {/* Filter controls */}
        <div className="coa-toolbar">
          {method === 'Cash' && (
            <span style={{ fontSize: '0.72rem', color: '#0891b2', background: '#e0f2fe',
              border: '1px solid #7dd3fc', borderRadius: 99, padding: '2px 10px',
              fontWeight: 600, flexShrink: 0 }}>
              Cash Basis — Cash &amp; Bank only
            </span>
          )}
          <select className="coa-filter-select" value={soaTypeFilter} onChange={e => setSoaTypeFilter(e.target.value as CoaType | 'All')}>
            <option value="All">All Types</option>
            {COA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="coa-filter-select" style={{ flex: '1 1 200px', minWidth: 160 }}
            value={soaCode} onChange={e => setSoaCode(e.target.value)}>
            {soaCoaList.length === 0
              ? <option value="">No accounts found</option>
              : soaCoaList.map(a => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)
            }
          </select>
          <div className="coa-date-range">
            <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
            <input max={fromMax(soaTo)} type="date" className="coa-date-range-input" value={soaFrom} onChange={e => setSoaFrom(clampFrom(e.target.value, soaTo))}/>
            <span className="coa-date-range-sep">–</span>
            <input min={soaFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={soaTo} onChange={e => setSoaTo(clampTo(e.target.value, soaFrom))}/>
          </div>
          <select className="coa-filter-select" value={soaBranch} onChange={e => setSoaBranch(e.target.value)}>
            <option value="All">All Branches</option>
            {branches.map(b => <option key={b.id} value={b.code}>{b.code} — {b.name}</option>)}
          </select>
          {(soaTypeFilter !== 'All' || soaFrom !== fyStart(sysConfig.fiscalYear) || soaTo !== today || soaBranch !== 'All') && (
            <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }}
              onClick={() => {
                setSoaTypeFilter('All'); setSoaFrom(fyStart(sysConfig.fiscalYear)); setSoaTo(today); setSoaBranch('All')
              }}>
              <X size={12}/> Clear
            </button>
          )}
          <button className={`ldg-method-badge ${method === 'Cash' ? 'cash' : 'accrual'}`} onClick={toggleMethod}
            style={{ marginLeft: 'auto' }}
            title={`Switch to ${method === 'Cash' ? 'Accrual' : 'Cash'} Basis`}>
            <span className="ldg-method-dot"/>
            {method === 'Cash' ? 'Cash Basis' : 'Accrual Basis'}
          </button>
        </div>

        {!soaData ? (
          <div className="ldg-soa-empty">
            <span className="ldg-soa-empty-icon">??</span>
            <span className="ldg-soa-empty-text">Select an account to view its statement</span>
          </div>
        ) : (<>

          {/* Account card */}          <div className="ldg-soa-card">
            <div className="ldg-soa-card-left">
              <span className="ldg-soa-code-badge">{soaData.acct.code}</span>
              <div className="ldg-soa-card-name-wrap">
                <span className="ldg-soa-acct-name">{soaData.acct.name}</span>
                <span className="ldg-soa-acct-meta">{soaData.acct.group}</span>
              </div>
            </div>
            <div className="ldg-soa-card-right">
              <span
                className="coa-type-badge"
                style={{ '--type-color': TYPE_COLOR[soaData.acct.type] ?? '#64748b' } as React.CSSProperties}
              >
                {soaData.acct.type}
              </span>
              <span className="ldg-soa-normal-tag">Normal: {soaData.acct.normalBalance}</span>
              {!soaData.acct.active && <span className="ldg-soa-inactive-tag">Inactive</span>}
            </div>
          </div>

          {/* SOA table */}
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead>
                <tr>
                  <th style={{ width: '90px' }}>Date</th>
                  <th style={{ width: '110px' }}>Voucher No</th>
                  <th>Narration</th>
                  <th className="ldg-th-right" style={{ width: '110px' }}>Debit</th>
                  <th className="ldg-th-right" style={{ width: '110px' }}>Credit</th>
                  <th className="ldg-th-right" style={{ width: '130px' }}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {/* Opening balance row */}
                <tr className="ldg-soa-row-opening">
                  <td><span className="ldg-date">{soaFrom}</span></td>
                  <td colSpan={2} className="ldg-soa-spec-label">Opening Balance</td>
                  <td/><td/>
                  <td className="ldg-th-right">
                    <span className="ldg-soa-bal">
                      {balLabel(soaData.openingBalance, soaData.isDebitNormal)}
                    </span>
                  </td>
                </tr>

                {soaData.rows.length === 0 && (
                  <tr><td colSpan={6} className="ldg-empty-row">No transactions in this period.</td></tr>
                )}

                {soaData.rows.map(r => {
                  const balCls = isUnusualBalance(r.balance, soaData.isDebitNormal)
                    ? 'unusual'
                    : soaData.isDebitNormal
                      ? (r.balance >= 0 ? 'dr-bal' : 'cr-bal')
                      : (r.balance >= 0 ? 'cr-bal' : 'dr-bal')
                  return (
                    <tr key={r.id}>
                      <td><span className="ldg-date">{r.date}</span></td>
                      <td><span className="ldg-voucher">{r.voucherNo}</span></td>
                      <td><span className="ldg-narration">{r.narration}</span></td>
                      <td className="ldg-th-right">
                        {r.debit > 0
                          ? <span className="ldg-debit">{INR(r.debit)}</span>
                          : <span className="ldg-zero">—</span>}
                      </td>
                      <td className="ldg-th-right">
                        {r.credit > 0
                          ? <span className="ldg-credit">{INR(r.credit)}</span>
                          : <span className="ldg-zero">—</span>}
                      </td>
                      <td className="ldg-th-right">
                        <span className={`ldg-soa-bal ${balCls}`}>
                          {balLabel(r.balance, soaData.isDebitNormal)}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="ldg-soa-row-totals">
                  <td colSpan={3} className="ldg-tfoot-label">Period Totals</td>
                  <td className="ldg-th-right ldg-debit">{INR(soaData.totalDr)}</td>
                  <td className="ldg-th-right ldg-credit">{INR(soaData.totalCr)}</td>
                  <td/>
                </tr>
                <tr className="ldg-soa-row-closing">
                  <td><span className="ldg-date">{soaTo}</span></td>
                  <td colSpan={2} className="ldg-soa-spec-label">Closing Balance</td>
                  <td/><td/>
                  <td className="ldg-th-right">
                    <span className={`ldg-soa-closing-bal${isUnusualBalance(soaData.closingBalance, soaData.isDebitNormal) ? ' unusual' : ''}`}>
                      {balLabel(soaData.closingBalance, soaData.isDebitNormal)}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>)}
      </>)}

      {/* ----------------------------------------------
          MODAL: POST ENTRY
          ---------------------------------------------- */}
      {showForm && canWrite && (
        <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowForm(false) }}>
          <div className="coa-modal ldg-modal ldg-voucher-modal">
            <div className="coa-modal-header">
              <h4 className="coa-form-title">New Journal Voucher</h4>
              <button className="coa-modal-close" onClick={() => setShowForm(false)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid">
                <label>
                  Voucher No
                  <input maxLength={40} value={form.voucherNo} onChange={e => setForm(p => ({ ...p, voucherNo: e.target.value }))} placeholder="Automatic (JV-0001…)"/>
                </label>
                <label>
                  Date <span className="req">*</span>
                  <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
                <FieldError msg={fe.errors.date}/></label>
                {multiBranch() && (<label>
                  Branch
                  <select disabled={!canPickBranch()} value={form.branchCode} onChange={e => setForm(p => ({ ...p, branchCode: e.target.value }))}>
                    {branches.map(b => <option key={b.id} value={b.code}>{b.code} — {b.name}</option>)}
                  </select>
                </label>)}
                <label>
                  Narration
                  <input maxLength={500} value={form.narration} onChange={e => setForm(p => ({ ...p, narration: e.target.value }))} placeholder="e.g. Owner's capital introduced"/>
                </label>
              </div>

              <table className="ldg-voucher-lines">
                <thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th><th/></tr></thead>
                <tbody>
                  {form.lines.map(l => (
                    <tr key={l.key}>
                      <td>
                        <select value={l.coaCode} onChange={e => setLine(l.key, { coaCode: e.target.value })}>
                          <option value="">— Select account —</option>
                          {coaList.filter(a => a.active).map(a => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}
                        </select>
                      </td>
                      <td><input type="number" min="0" step="0.01" value={l.debit} placeholder="0.00"
                        onChange={e => setLine(l.key, { debit: e.target.value, ...(Number(e.target.value) > 0 ? { credit: '' } : {}) })}/></td>
                      <td><input type="number" min="0" step="0.01" value={l.credit} placeholder="0.00"
                        onChange={e => setLine(l.key, { credit: e.target.value, ...(Number(e.target.value) > 0 ? { debit: '' } : {}) })}/></td>
                      <td>
                        {form.lines.length > 2 && (
                          <button type="button" className="ldg-line-remove" title="Remove line"
                            onClick={() => setForm(f => ({ ...f, lines: f.lines.filter(x => x.key !== l.key) }))}><X size={13}/></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><button type="button" className="coa-btn-outline" onClick={() => setForm(f => ({ ...f, lines: [...f.lines, blankLine()] }))}><Plus size={13}/> Add line</button></td>
                    <td className="r"><b>{INR(voucherDr)}</b></td>
                    <td className="r"><b>{INR(voucherCr)}</b></td>
                    <td/>
                  </tr>
                </tfoot>
              </table>

              {voucherDr === 0 && voucherCr === 0
                ? <div className={`ldg-entry-hint ${fe.errors.lines ? 'unbalanced' : 'neutral'}`}>Enter at least one debit line and one credit line</div>
                : voucherReady
                  ? <div className="ldg-entry-hint balanced">✓ Debits = Credits — the voucher balances</div>
                  : <div className="ldg-entry-hint unbalanced">
                      {Math.abs(voucherDr - voucherCr) < 0.005 ? 'Choose an account on every line with an amount' :
                        <>Difference: {INR(Math.abs(voucherDr - voucherCr))} ({voucherDr > voucherCr ? 'debits are higher' : 'credits are higher'})</>}
                    </div>}
              <FieldError msg={fe.errors.lines}/>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              <button className="coa-btn-primary" disabled={posting} onClick={() => void handleSubmit()}>{posting ? 'Posting…' : 'Post Voucher'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
