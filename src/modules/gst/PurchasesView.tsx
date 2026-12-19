/**
 * GST → Purchases & 2B: the purchase register of the period (purchase invoices less debit notes — the input tax
 * credit claimed), and the match with GSTR-2B: upload the 2B JSON from the portal and see which bills the
 * suppliers reported (matched / values differ), which they did not (credit at risk) and which are missing
 * from the books.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Download, FileUp, GitCompareArrows, ReceiptText, RefreshCw, Search, Trash2, Upload, XCircle, HelpCircle } from 'lucide-react'
import { api } from '../../services/api'
import { saveTable, type Cell } from '../../services/dataFileFormats'
import { usePageAccess } from '../../services/rolePermissions'
import { PeriodBar, Stat, Loading, ErrorNote, Empty, Amt, MenuButton, NotRegistered } from './gstUi'
import { useGst, q, inr, inr0, fmtDate, errText, periodName, type Period, type Freq, type GstinState, type Inactive } from './gstShared'

type Row = {
  type: 'purchase' | 'debit'; id: number; no: string; date: string; status: string; supplierNo: string; supplierDate: string | null
  party: string; gstin: string; gstinStatus: GstinState; state: string | null; inter: boolean
  value: number; txval: number; iamt: number; camt: number; samt: number; exempt: number; orig: string
}
type Inward = { inactive?: Inactive; rows: Row[]; totals: { txval: number; iamt: number; camt: number; samt: number; value: number }; drafts: string[] }
type PortalInv = { ctin: string; trdnm: string; inum: string; dt: string; val: number; pos: string; rev: string; itcavl: string; txval: number; iamt: number; camt: number; samt: number; csamt: number }
type ReconStatus = 'matched' | 'mismatch' | 'not_in_2b' | 'not_in_books'
type ReconRow = { status: ReconStatus; gstin: string; party: string; supplierNo: string; date: string; book: Row | null; portal: PortalInv | null; diff: { txval: number; tax: number }; note: string }
type Recon = {
  period: string; from: string; to: string; twoB: { gstin: string; period: string; invoices: number; notes: number }
  gstinMismatch: boolean; periodMismatch: boolean
  summary: {
    matched: { count: number; tax: number }; mismatch: { count: number; bookTax: number; portalTax: number }
    notIn2b: { count: number; tax: number }; notInBooks: { count: number; tax: number }; itcBooks: number; itc2b: number
  }
  rows: ReconRow[]; uploadedAt: string; uploadedBy: string
}

const STATUS: Record<ReconStatus, { label: string; tone: string; icon: ReactNode }> = {
  matched: { label: 'Matched', tone: 'green', icon: <CheckCircle2 size={13}/> },
  mismatch: { label: 'Values differ', tone: 'amber', icon: <AlertTriangle size={13}/> },
  not_in_2b: { label: 'Not in 2B', tone: 'red', icon: <XCircle size={13}/> },
  not_in_books: { label: 'Not in books', tone: 'violet', icon: <HelpCircle size={13}/> },
}
const tax = (r: { iamt: number; camt: number; samt: number; csamt?: number }) => Math.round((r.iamt + r.camt + r.samt + (r.csamt ?? 0)) * 100) / 100
const quarterEnd = (ym: string) => `${ym.slice(0, 4)}-${String(Math.ceil(Number(ym.slice(5, 7)) / 3) * 3).padStart(2, '0')}`

export default function PurchasesView({ period, onPeriod, freq }: { period: Period; onPeriod: (p: Period) => void; freq: Freq }) {
  const [view, setView] = useState<'register' | 'match'>('register')
  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <div className="gst-seg">
          <button type="button" className={view === 'register' ? 'on' : ''} onClick={() => setView('register')}><ReceiptText size={14}/> Purchase register</button>
          <button type="button" className={view === 'match' ? 'on' : ''} onClick={() => setView('match')}><GitCompareArrows size={14}/> Match with GSTR-2B</button>
        </div>
        <span className="gst-grow"/>
        {view === 'register' && <PeriodBar value={period} onChange={onPeriod}/>}
      </div>
      {view === 'register' ? <Register period={period}/> : <Match period={period} freq={freq}/>}
    </div>
  )
}

// ── Purchase register ────────────────────────────────────────────────────────

type Filter = 'all' | 'nobill' | 'nogstin' | 'debit'
function Register({ period }: { period: Period }) {
  const can = usePageAccess()
  const { data, error, loading, reload } = useGst<Inward>(`/gst/inward?${q(period)}`)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const rows = useMemo(() => (data?.rows ?? []).filter(r => {
    if (filter === 'nobill' && (r.type !== 'purchase' || r.supplierNo || !tax(r))) return false
    if (filter === 'nogstin' && r.gstinStatus === 'valid') return false
    if (filter === 'debit' && r.type !== 'debit') return false
    const s = search.trim().toLowerCase()
    return !s || [r.no, r.supplierNo, r.party, r.gstin].some(x => x.toLowerCase().includes(s))
  }), [data, search, filter])
  const count = (f: Filter) => (data?.rows ?? []).filter(r => f === 'nobill' ? r.type === 'purchase' && !r.supplierNo && tax(r) > 0 : f === 'nogstin' ? r.gstinStatus !== 'valid' : r.type === 'debit').length
  const t = data?.totals
  const exportRows = (format: 'xlsx' | 'csv') => saveTable([
    ['Type', 'Our number', 'Date', 'Supplier bill no.', 'Supplier bill date', 'Supplier', 'GSTIN', 'Against', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Exempt / nil', 'Total'],
    ...rows.map(r => [r.type === 'debit' ? 'Debit note' : 'Purchase', r.no, r.date, r.supplierNo, r.supplierDate ?? '', r.party, r.gstin, r.orig, r.txval, r.iamt, r.camt, r.samt, r.exempt, r.value] as Cell[]),
  ], `Purchases_${period.from}_${period.to}`, format, 'Purchases')

  return <>
    {error && <ErrorNote text={error} onRetry={reload}/>}
    {!data && loading && <Loading/>}
    {data?.inactive && <NotRegistered info={data.inactive}/>}
    {data && t && <>
      <div className="gst-stats">
        <Stat tone="blue" label="Purchases" value={data.rows.filter(r => r.type === 'purchase').length} hint={`${count('debit')} debit notes`}/>
        <Stat tone="slate" label="Taxable value" value={inr0(t.txval)} hint={`Bills total ${inr0(t.value)}`}/>
        <Stat tone="violet" label="Input tax credit" value={inr0(tax(t))} hint={[t.iamt && `IGST ${inr0(t.iamt)}`, t.camt && `CGST ${inr0(t.camt)}`, t.samt && `SGST ${inr0(t.samt)}`].filter(Boolean).join(' · ') || 'None'}/>
        <Stat tone={count('nogstin') ? 'amber' : 'green'} label="Need attention" value={count('nogstin') + count('nobill')} hint={`${count('nogstin')} without a valid GSTIN · ${count('nobill')} without the supplier's bill no.`}/>
      </div>
      {data.drafts.length > 0 && <div className="gst-note info"><AlertTriangle size={14}/> <span>{data.drafts.length} draft purchase invoice{data.drafts.length > 1 ? 's are' : ' is'} not included ({data.drafts.slice(0, 5).join(', ')}{data.drafts.length > 5 ? '…' : ''}). Post them if they belong here.</span></div>}
      <section className="gst-panel">
        <div className="gst-panel-tools">
          <div className="coa-search-wrap gst-search">
            <Search size={14} className="coa-search-icon"/>
            <input className="coa-search" maxLength={60} placeholder="Supplier, GSTIN or bill no.…" value={search} onChange={e => setSearch(e.target.value)}/>
          </div>
          <div className="gst-chips">
            {([['all', 'All', data.rows.length], ['nobill', 'No supplier bill no.', count('nobill')], ['nogstin', 'No valid GSTIN', count('nogstin')], ['debit', 'Debit notes', count('debit')]] as [Filter, string, number][]).map(([k, label, n]) => (
              <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{label} <em>{n}</em></button>
            ))}
          </div>
          <span className="gst-grow"/>
          <button type="button" className="coa-btn-outline gst-btn" onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? 'gst-spin' : ''}/></button>
          {can('gst.returns', 'export') && <MenuButton label="Export" icon={<Download size={14}/>} disabled={!rows.length} items={[
            { label: 'Excel', onClick: () => void exportRows('xlsx') }, { label: 'CSV', onClick: () => void exportRows('csv') },
          ]}/>}
        </div>
        {rows.length === 0 ? <Empty title={data.rows.length ? 'Nothing matches' : 'No posted purchases in this period'}/> : (
          <div className="gst-table-wrap">
            <table className="gst-table">
              <thead><tr><th>Date</th><th>Our no.</th><th>Supplier's bill</th><th>Supplier</th><th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th><th className="num">Total</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={`${r.type}-${r.id}`} className={r.type === 'debit' ? 'gst-debit' : ''}>
                    <td className="nowrap">{fmtDate(r.date)}</td>
                    <td><b className="mono">{r.no}</b>{r.type === 'debit' && <small className="gst-sub">Debit note{r.orig ? ` · ${r.orig}` : ''}</small>}</td>
                    <td>{r.type === 'debit' ? <span className="zero">–</span> : r.supplierNo ? <><span className="mono">{r.supplierNo}</span>{r.supplierDate && <small className="gst-sub">{fmtDate(r.supplierDate)}</small>}</> : tax(r) ? <span className="gst-missing">Not entered</span> : <span className="zero">–</span>}</td>
                    <td><span className="gst-party"><span>{r.party}</span>{r.gstin ? <small className={`mono${r.gstinStatus !== 'valid' ? ' bad' : ''}`}>{r.gstin}{r.gstinStatus !== 'valid' ? ' · invalid' : ''}</small> : <small className="bad">No GSTIN</small>}</span></td>
                    <Amt v={r.txval}/><Amt v={r.iamt}/><Amt v={r.camt}/><Amt v={r.samt}/><Amt v={r.value} strong/>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={4}>{rows.length} documents</td>
                <td className="num">{inr(rows.reduce((s, r) => s + r.txval, 0))}</td><td className="num">{inr(rows.reduce((s, r) => s + r.iamt, 0))}</td>
                <td className="num">{inr(rows.reduce((s, r) => s + r.camt, 0))}</td><td className="num">{inr(rows.reduce((s, r) => s + r.samt, 0))}</td>
                <td className="num">{inr(rows.reduce((s, r) => s + r.value, 0))}</td></tr></tfoot>
            </table>
          </div>
        )}
      </section>
    </>}
  </>
}

// ── GSTR-2B match ────────────────────────────────────────────────────────────

/** Return periods to choose from: the last 18 months (or 6 quarters), newest first */
function periodChoices(freq: Freq, around: string) {
  const out: string[] = []
  const now = new Date()
  let y = now.getFullYear(), m = now.getMonth() + 1
  for (let i = 0; i < 18; i++) {
    const ym = `${y}-${String(m).padStart(2, '0')}`
    const p = freq === 'quarterly' ? quarterEnd(ym) : ym
    if (!out.includes(p)) out.push(p)
    m--; if (m === 0) { m = 12; y-- }
  }
  if (!out.includes(around)) out.push(around)
  return out
}

function Match({ period, freq }: { period: Period; freq: Freq }) {
  const can = usePageAccess()
  const canImport = can('gst.returns', 'import')
  const [month, setMonth] = useState(() => freq === 'quarterly' ? quarterEnd(period.to.slice(0, 7)) : period.to.slice(0, 7))
  const { data, error, loading, reload } = useGst<Recon | null>(`/gst/reconciliation?period=${month}`)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [filter, setFilter] = useState<ReconStatus | 'all'>('all')
  const [search, setSearch] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const upload = async (f: File) => {
    setNotice(null)
    if (f.size > 7.5 * 1024 * 1024) { setNotice({ ok: false, text: 'The file is larger than 7.5 MB. Download GSTR-2B for one month at a time.' }); return }
    if (/\.zip$/i.test(f.name)) { setNotice({ ok: false, text: 'Unzip the download first and choose the .json file inside.' }); return }
    let json: unknown
    try { json = JSON.parse(await f.text()) } catch { setNotice({ ok: false, text: 'This is not a JSON file. Download GSTR-2B as JSON from the portal.' }); return }
    setBusy(true)
    try {
      await api.post('/gst/2b', { period: month, data: json })
      setNotice({ ok: true, text: `GSTR-2B for ${periodName(month, freq)} uploaded and matched.` })
      reload()
    } catch (e) { setNotice({ ok: false, text: errText(e) }) } finally { setBusy(false); if (file.current) file.current.value = '' }
  }
  const remove = async () => {
    if (!window.confirm(`Remove the uploaded GSTR-2B for ${periodName(month, freq)}?`)) return
    setBusy(true); setNotice(null)
    try { await api.delete(`/gst/2b?period=${month}`); reload() } catch (e) { setNotice({ ok: false, text: errText(e) }) } finally { setBusy(false) }
  }
  const rows = useMemo(() => (data?.rows ?? []).filter(r => (filter === 'all' || r.status === filter) &&
    (!search.trim() || [r.party, r.gstin, r.supplierNo, r.book?.no ?? ''].some(x => x.toLowerCase().includes(search.trim().toLowerCase())))), [data, filter, search])
  const exportRows = (format: 'xlsx' | 'csv') => saveTable([
    ['Status', 'Supplier', 'GSTIN', 'Supplier bill no.', 'Bill date', 'Our number', 'Books taxable', 'Books tax', '2B taxable', '2B tax', 'Difference (tax)', 'Note'],
    ...rows.map(r => [STATUS[r.status].label, r.party, r.gstin, r.supplierNo, r.date, r.book?.no ?? '', r.book?.txval ?? '', r.book ? tax(r.book) : '', r.portal?.txval ?? '', r.portal ? tax(r.portal) : '', r.diff.tax, r.note] as Cell[]),
  ], `GSTR2B_match_${month}`, format, 'Match')

  const picker = (
    <label className="gst-inline-field">
      {freq === 'quarterly' ? 'Quarter' : 'Month'}
      <select className="coa-filter-select" value={month} onChange={e => { setMonth(e.target.value); setNotice(null) }}>
        {periodChoices(freq, month).map(p => <option key={p} value={p}>{periodName(p, freq)}</option>)}
      </select>
    </label>
  )
  const input = <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f) }}/>

  return <>
    <div className="gst-toolbar">
      {picker}
      <span className="gst-grow"/>
      {data && canImport && <>
        <button type="button" className="coa-btn-outline gst-btn" disabled={busy} onClick={() => file.current?.click()}><Upload size={14}/> Upload again</button>
        <button type="button" className="coa-btn-outline gst-btn gst-danger" disabled={busy} onClick={() => void remove()}><Trash2 size={14}/> Remove</button>
      </>}
      {input}
    </div>
    {notice && <div className={`gst-note ${notice.ok ? 'ok' : 'error'}`}>{notice.ok ? <CheckCircle2 size={15}/> : <AlertTriangle size={15}/>}<span>{notice.text}</span></div>}
    {error && <ErrorNote text={error} onRetry={reload}/>}
    {loading && !data && <Loading text="Matching…"/>}
    {!loading && !error && !data && (
      <div className="gst-upload">
        <span className="gst-upload-icon"><FileUp size={26}/></span>
        <b>Upload GSTR-2B for {periodName(month, freq)}</b>
        <ol>
          <li>On the GST portal open <b>Returns Dashboard</b>, choose the period and open <b>GSTR-2B</b>.</li>
          <li>Click <b>Download GSTR-2B details (JSON)</b>.</li>
          <li>Upload that file here — every supplier bill is matched with your purchases.</li>
        </ol>
        {canImport
          ? <button type="button" className="coa-btn-primary gst-btn" disabled={busy} onClick={() => file.current?.click()}><Upload size={14}/> {busy ? 'Matching…' : 'Choose the JSON file'}</button>
          : <p className="gst-muted">Ask someone allowed to import GST data to upload it.</p>}
      </div>
    )}
    {data && <>
      {data.gstinMismatch && <div className="gst-note error"><AlertTriangle size={15}/><span>This GSTR-2B is for GSTIN <b className="mono">{data.twoB.gstin}</b> — not your GSTIN.</span></div>}
      {data.periodMismatch && <div className="gst-note warn"><AlertTriangle size={15}/><span>The file says period <b className="mono">{data.twoB.period}</b>, but it was uploaded for {periodName(month, freq)}.</span></div>}
      <div className="gst-stats five">
        {(['matched', 'mismatch', 'not_in_2b', 'not_in_books'] as ReconStatus[]).map(s => {
          const sm = data.summary
          const n = s === 'matched' ? sm.matched.count : s === 'mismatch' ? sm.mismatch.count : s === 'not_in_2b' ? sm.notIn2b.count : sm.notInBooks.count
          const amt = s === 'matched' ? sm.matched.tax : s === 'mismatch' ? sm.mismatch.bookTax : s === 'not_in_2b' ? sm.notIn2b.tax : sm.notInBooks.tax
          return (
            <button key={s} type="button" className={`gst-stat tone-${STATUS[s].tone} gst-stat-btn${filter === s ? ' on' : ''}`} onClick={() => setFilter(f => f === s ? 'all' : s)}>
              <span className="gst-stat-icon">{STATUS[s].icon}</span>
              <div><small>{STATUS[s].label}</small><b>{n}</b><em>tax {inr0(amt)}</em></div>
            </button>
          )
        })}
        <div className="gst-stat tone-slate">
          <div><small>Credit: books vs 2B</small><b>{inr0(data.summary.itcBooks)}</b><em>2B allows {inr0(data.summary.itc2b)}</em></div>
        </div>
      </div>
      <section className="gst-panel">
        <div className="gst-panel-tools">
          <div className="coa-search-wrap gst-search">
            <Search size={14} className="coa-search-icon"/>
            <input className="coa-search" maxLength={60} placeholder="Supplier, GSTIN or bill no.…" value={search} onChange={e => setSearch(e.target.value)}/>
          </div>
          <span className="gst-muted">{data.twoB.invoices} bills in 2B{data.twoB.notes ? ` · ${data.twoB.notes} supplier credit notes (not matched)` : ''} · uploaded {fmtDate(String(data.uploadedAt).slice(0, 10))}{data.uploadedBy ? ` by ${data.uploadedBy}` : ''}</span>
          <span className="gst-grow"/>
          {can('gst.returns', 'export') && <MenuButton label="Export" icon={<Download size={14}/>} disabled={!rows.length} items={[
            { label: 'Excel', onClick: () => void exportRows('xlsx') }, { label: 'CSV', onClick: () => void exportRows('csv') },
          ]}/>}
        </div>
        {rows.length === 0 ? <Empty title={data.rows.length ? 'Nothing matches' : 'No bills in this GSTR-2B and no purchases in the period'}/> : (
          <div className="gst-table-wrap">
            <table className="gst-table">
              <thead>
                <tr><th>Status</th><th>Supplier</th><th>Bill</th><th className="num">Books: taxable</th><th className="num">Books: tax</th><th className="num">2B: taxable</th><th className="num">2B: tax</th><th className="num">Difference</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.status}-${r.gstin}-${r.supplierNo}-${r.book?.id ?? i}`}>
                    <td><span className={`gst-tag ${STATUS[r.status].tone}`}>{STATUS[r.status].icon}{STATUS[r.status].label}</span></td>
                    <td><span className="gst-party"><span>{r.party || '—'}</span>{r.gstin && <small className="mono">{r.gstin}</small>}</span></td>
                    <td><span className="mono">{r.supplierNo || '—'}</span><small className="gst-sub">{fmtDate(r.date)}{r.book ? ` · ${r.book.no}` : ''}</small><small className="gst-sub gst-note-line">{r.note}</small></td>
                    <td className="num">{r.book ? inr(r.book.txval) : <span className="zero">–</span>}</td>
                    <td className="num">{r.book ? inr(tax(r.book)) : <span className="zero">–</span>}</td>
                    <td className="num">{r.portal ? inr(r.portal.txval) : <span className="zero">–</span>}</td>
                    <td className="num">{r.portal ? inr(tax(r.portal)) : <span className="zero">–</span>}</td>
                    <td className={`num${r.status === 'matched' ? '' : r.diff.tax ? ' neg' : ''}`}>{r.status === 'matched' ? <span className="zero">–</span> : inr(r.diff.tax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>}
  </>
}
