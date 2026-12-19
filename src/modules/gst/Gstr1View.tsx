/**
 * GST → GSTR-1: outward supplies of the period by return section — B2B (4A), B2C large (5), B2C small (7),
 * credit / debit notes (9B), nil rated / exempt (8), HSN summary (12, B2B / B2C) and documents issued (13).
 * Download the portal JSON (GST Offline Tool / "Prepare offline" upload) or an Excel workbook of every section.
 */
import { useMemo, useState } from 'react'
import { AlertTriangle, Download, RefreshCw, Search } from 'lucide-react'
import { api } from '../../services/api'
import { saveJson, saveWorkbook, type Cell } from '../../services/dataFileFormats'
import { GST_STATES } from '../../services/gstin'
import { usePageAccess } from '../../services/rolePermissions'
import { PeriodBar, ReturnStrip, Loading, ErrorNote, Empty, Amt, MenuButton, NotRegistered } from './gstUi'
import {
  useGst, q, inr, fmtDate, errText, taxOf, type Period, type Heads, type Ret, type CompanyInfo, type Issue, type Inactive } from './gstShared'

type RateRow = Heads & { rt: number }
type DocRow = { id: number; no: string; date: string; value: number; pos: string | null; inter: boolean; party: string; gstin: string; rates: RateRow[]; total: Heads; orig?: string }
type NoteRow = DocRow & { ntty: 'C' | 'D' }
type HsnRow = { hsn: string; desc: string; uqc: string; qty: number; rt: number } & Heads
type Gstr1 = {
  inactive?: Inactive
  b2b: { ctin: string; name: string; docs: DocRow[] }[]
  b2cl: { pos: string; docs: DocRow[] }[]
  b2cs: ({ sply: 'INTRA' | 'INTER'; pos: string | null; rt: number } & Heads)[]
  cdnr: { ctin: string; name: string; docs: NoteRow[] }[]
  cdnur: (NoteRow & { typ: 'B2CL' })[]
  nil: { sply: string; label: string; nil: number; expt: number; ngsup: number }[]
  hsn: { b2b: HsnRow[]; b2c: HsnRow[] }
  docs: { num: number; label: string; series: { from: string; to: string; total: number; cancelled: number; net: number }[] }[]
  summary: { section: string; label: string; count: number; txval: number; tax: number }[]
  company: CompanyInfo
  ret: Ret
}
type Section = 'b2b' | 'b2cl' | 'b2cs' | 'cdn' | 'nil' | 'hsn' | 'docs'
const SECTIONS: { key: Section; label: string; table: string }[] = [
  { key: 'b2b', label: 'B2B', table: '4A' }, { key: 'b2cl', label: 'B2C large', table: '5' }, { key: 'b2cs', label: 'B2C small', table: '7' },
  { key: 'cdn', label: 'Credit notes', table: '9B' }, { key: 'nil', label: 'Nil / exempt', table: '8' }, { key: 'hsn', label: 'HSN summary', table: '12' },
  { key: 'docs', label: 'Documents', table: '13' },
]
const pos = (code: string | null) => code ? `${code}-${GST_STATES[code] ?? ''}` : '—'
const PAGE = 150

export default function Gstr1View({ period, onPeriod }: { period: Period; onPeriod: (p: Period) => void }) {
  const can = usePageAccess()
  const { data, error, loading, reload } = useGst<Gstr1>(`/gst/gstr1?${q(period)}`)
  const checks = useGst<Issue[]>(`/gst/checks?${q(period)}`)
  const [section, setSection] = useState<Section>('b2b')
  const [search, setSearch] = useState('')
  const [hsnSide, setHsnSide] = useState<'b2b' | 'b2c'>('b2b')
  const [limit, setLimit] = useState(PAGE)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const errors = (checks.data ?? []).filter(i => i.level === 'error')

  const counts = useMemo(() => {
    if (!data || data.inactive) return {} as Record<Section, { count: number; txval: number; tax: number }>
    const s = Object.fromEntries(data.summary.map(x => [x.section, x]))
    const cdn = { count: (s.cdnr?.count ?? 0) + (s.cdnur?.count ?? 0), txval: (s.cdnr?.txval ?? 0) + (s.cdnur?.txval ?? 0), tax: (s.cdnr?.tax ?? 0) + (s.cdnur?.tax ?? 0) }
    const hsnRows = [...data.hsn.b2b, ...data.hsn.b2c]
    return {
      b2b: s.b2b, b2cl: s.b2cl, b2cs: s.b2cs, cdn, nil: s.nil,
      hsn: { count: hsnRows.length, txval: hsnRows.reduce((t, h) => t + h.txval, 0), tax: hsnRows.reduce((t, h) => t + taxOf(h), 0) },
      docs: { count: data.docs.reduce((t, d) => t + d.series.reduce((u, x) => u + x.net, 0), 0), txval: 0, tax: 0 },
    } as Record<Section, { count: number; txval: number; tax: number }>
  }, [data])

  const match = (...xs: (string | null | undefined)[]) => !search.trim() || xs.some(x => (x ?? '').toLowerCase().includes(search.trim().toLowerCase()))

  const downloadJson = async () => {
    if (!data) return
    setBusy('json'); setNotice('')
    try {
      const json = await api.get<unknown>(`/gst/gstr1/json?${q(period)}`)
      saveJson(json, `GSTR1_${data.company.gstin}_${data.ret.fp}.json`)
    } catch (e) { setNotice(errText(e)) } finally { setBusy('') }
  }
  const downloadExcel = async () => {
    if (!data) return
    setBusy('xlsx'); setNotice('')
    try { await saveWorkbook(workbook(data), `GSTR1_${data.company.gstin || 'books'}_${data.ret.fp}`) }
    catch (e) { setNotice(errText(e)) } finally { setBusy('') }
  }

  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <PeriodBar value={period} onChange={p => { onPeriod(p); setLimit(PAGE) }}/>
        <span className="gst-grow"/>
        <button type="button" className="coa-btn-outline gst-btn" onClick={() => { reload(); checks.reload() }} disabled={loading}><RefreshCw size={14} className={loading ? 'gst-spin' : ''}/> Refresh</button>
        {can('gst.returns', 'export') && (
          <MenuButton primary label={busy ? 'Preparing…' : 'Download'} icon={<Download size={14}/>} disabled={!data || !!data.inactive || !!busy} items={[
            { label: 'JSON for the GST portal', hint: 'Upload in "Prepare offline"', onClick: () => void downloadJson(), disabled: data?.company?.gstinStatus === 'none' },
            { label: 'Excel workbook', hint: 'Every section on its own sheet', onClick: () => void downloadExcel() },
          ]}/>
        )}
      </div>

      {error && <ErrorNote text={error} onRetry={reload}/>}
      {notice && <ErrorNote text={notice}/>}
      {!data && loading && <Loading/>}
      {data?.inactive && <NotRegistered info={data.inactive}/>}
      {data && !data.inactive && <>
        <ReturnStrip ret={data.ret} canFile={can('gst.returns', 'edit')} onChanged={reload} onUsePeriod={onPeriod}/>
        {errors.length > 0 && (
          <div className="gst-note error">
            <AlertTriangle size={15}/>
            <span><b>{errors.length === 1 ? errors[0].title : `${errors.length} problems`}</b> — the portal would reject {errors.length === 1 ? 'this' : 'these'}. See Overview → Before you file.</span>
          </div>
        )}

        <div className="gst-sections">
          {SECTIONS.map(s => {
            const c = counts[s.key]
            return (
              <button key={s.key} type="button" className={`gst-section${section === s.key ? ' on' : ''}${!c?.count ? ' empty' : ''}`} onClick={() => { setSection(s.key); setLimit(PAGE) }}>
                <span className="gst-section-top"><b>{s.label}</b><small>Table {s.table}</small></span>
                <span className="gst-section-count">{c?.count ?? 0} {s.key === 'b2cs' || s.key === 'hsn' ? 'row' : s.key === 'nil' ? 'type' : 'doc'}{(c?.count ?? 0) === 1 ? '' : 's'}</span>
                {s.key !== 'docs' && <span className="gst-section-amt">₹{inr(c?.txval ?? 0)}{c?.tax ? <em> · tax ₹{inr(c.tax)}</em> : null}</span>}
              </button>
            )
          })}
        </div>

        <section className="gst-panel">
          {(section === 'b2b' || section === 'cdn' || section === 'b2cl') && (
            <div className="gst-panel-tools">
              <div className="coa-search-wrap gst-search">
                <Search size={14} className="coa-search-icon"/>
                <input className="coa-search" maxLength={60} placeholder={section === 'b2cl' ? 'Invoice no. or state…' : 'Customer, GSTIN or number…'} value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE) }}/>
              </div>
            </div>
          )}
          {section === 'hsn' && (
            <div className="gst-panel-tools">
              <div className="gst-seg">
                <button type="button" className={hsnSide === 'b2b' ? 'on' : ''} onClick={() => setHsnSide('b2b')}>B2B ({data.hsn.b2b.length})</button>
                <button type="button" className={hsnSide === 'b2c' ? 'on' : ''} onClick={() => setHsnSide('b2c')}>B2C ({data.hsn.b2c.length})</button>
              </div>
              <span className="gst-muted">Sales to registered buyers (B2B) and to everyone else (B2C), by HSN, unit and rate.</span>
            </div>
          )}

          {section === 'b2b' && <DocTable groups={data.b2b.filter(g => match(g.name, g.ctin) || g.docs.some(d => match(d.no)))} limit={limit} onMore={() => setLimit(l => l + PAGE)} empty="No sales to registered buyers in this period."/>}
          {section === 'b2cl' && <DocTable groups={data.b2cl.map(g => ({ ctin: '', name: pos(g.pos), docs: g.docs.filter(d => match(d.no, pos(g.pos))) })).filter(g => g.docs.length)} limit={limit} onMore={() => setLimit(l => l + PAGE)} b2cl empty={`No invoices to unregistered buyers in other states above ₹1 lakh.`}/>}
          {section === 'b2cs' && <B2csTable rows={data.b2cs}/>}
          {section === 'cdn' && <>
            <DocTable notes groups={data.cdnr.filter(g => match(g.name, g.ctin) || g.docs.some(d => match(d.no)))} limit={limit} onMore={() => setLimit(l => l + PAGE)} empty="No credit notes to registered buyers."/>
            {data.cdnur.length > 0 && <>
              <h4 className="gst-subhead">Unregistered buyers — notes on large inter-state invoices (CDNUR)</h4>
              <DocTable notes groups={[{ ctin: '', name: 'Unregistered', docs: data.cdnur.filter(d => match(d.no)) }]} limit={limit} onMore={() => setLimit(l => l + PAGE)} empty=""/>
            </>}
            <p className="gst-foot-note">Credit notes to unregistered buyers on smaller invoices are netted in B2C small.</p>
          </>}
          {section === 'nil' && <NilTable rows={data.nil}/>}
          {section === 'hsn' && <HsnTable rows={data.hsn[hsnSide]}/>}
          {section === 'docs' && <DocsTable docs={data.docs}/>}
        </section>
      </>}
    </div>
  )
}

function DocTable({ groups, limit, onMore, notes = false, b2cl = false, empty }: {
  groups: { ctin: string; name: string; docs: (DocRow | NoteRow)[] }[]; limit: number; onMore: () => void; notes?: boolean; b2cl?: boolean; empty: string
}) {
  const rows = groups.flatMap(g => g.docs.map(d => ({ g, d })))
  if (!rows.length) return empty ? <Empty title={empty}/> : null
  const shown = rows.slice(0, limit)
  const total = rows.reduce((t, { d }) => ({ value: t.value + d.value, txval: t.txval + d.total.txval, iamt: t.iamt + d.total.iamt, camt: t.camt + d.total.camt, samt: t.samt + d.total.samt }), { value: 0, txval: 0, iamt: 0, camt: 0, samt: 0 })
  return (
    <div className="gst-table-wrap">
      <table className="gst-table">
        <thead>
          <tr>
            <th>{notes ? 'Note' : 'Invoice'}</th><th>Date</th>
            <th>{b2cl ? 'Place of supply' : 'Buyer'}</th>
            {notes && <th>Against</th>}
            {!b2cl && <th>Place of supply</th>}
            <th className="num">{notes ? 'Note value' : 'Invoice value'}</th><th className="num">Rate</th><th className="num">Taxable</th>
            <th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ g, d }) => d.rates.map((r, i) => (
            <tr key={`${d.id}-${r.rt}`} className={i ? 'gst-cont' : ''}>
              {i === 0 ? <>
                <td><b className="mono">{d.no}</b></td>
                <td className="nowrap">{fmtDate(d.date)}</td>
                <td>{b2cl ? pos(d.pos) : <span className="gst-party"><span>{g.name}</span>{g.ctin && <small className="mono">{g.ctin}</small>}</span>}</td>
                {notes && <td className="mono">{d.orig ?? '—'}</td>}
                {!b2cl && <td className="nowrap">{pos(d.pos)}</td>}
                <td className="num">{inr(d.value)}</td>
              </> : <><td/><td/><td/>{notes && <td/>}{!b2cl && <td/>}<td/></>}
              <td className="num">{r.rt}%</td>
              <Amt v={r.txval}/><Amt v={r.iamt}/><Amt v={r.camt}/><Amt v={r.samt}/>
            </tr>
          )))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={(notes ? 4 : 3) + (b2cl ? 0 : 1)}>{rows.length} {notes ? 'notes' : 'invoices'}</td>
            <td className="num">{inr(total.value)}</td><td/>
            <td className="num">{inr(total.txval)}</td><td className="num">{inr(total.iamt)}</td><td className="num">{inr(total.camt)}</td><td className="num">{inr(total.samt)}</td>
          </tr>
        </tfoot>
      </table>
      {rows.length > limit && <div className="gst-more"><button type="button" className="coa-btn-outline" onClick={onMore}>Show more ({rows.length - limit} left)</button></div>}
    </div>
  )
}

function B2csTable({ rows }: { rows: Gstr1['b2cs'] }) {
  if (!rows.length) return <Empty title="No sales to unregistered buyers in this period."/>
  const t = rows.reduce((a, r) => ({ txval: a.txval + r.txval, iamt: a.iamt + r.iamt, camt: a.camt + r.camt, samt: a.samt + r.samt }), { txval: 0, iamt: 0, camt: 0, samt: 0 })
  return (
    <div className="gst-table-wrap">
      <table className="gst-table">
        <thead><tr><th>Supply</th><th>Place of supply</th><th className="num">Rate</th><th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={`${r.sply}-${r.pos}-${r.rt}`}>
              <td><span className={`gst-tag ${r.sply === 'INTER' ? 'violet' : 'blue'}`}>{r.sply === 'INTER' ? 'Inter-state' : 'Within state'}</span></td>
              <td>{pos(r.pos)}</td><td className="num">{r.rt}%</td>
              <Amt v={r.txval}/><Amt v={r.iamt}/><Amt v={r.camt}/><Amt v={r.samt}/>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={3}>Total</td><td className="num">{inr(t.txval)}</td><td className="num">{inr(t.iamt)}</td><td className="num">{inr(t.camt)}</td><td className="num">{inr(t.samt)}</td></tr></tfoot>
      </table>
    </div>
  )
}

function NilTable({ rows }: { rows: Gstr1['nil'] }) {
  return (
    <div className="gst-table-wrap">
      <table className="gst-table">
        <thead><tr><th>Supplies</th><th className="num">Nil rated</th><th className="num">Exempted</th><th className="num">Non-GST</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.sply}><td>{r.label}</td><Amt v={r.nil}/><Amt v={r.expt}/><Amt v={r.ngsup}/></tr>)}</tbody>
      </table>
    </div>
  )
}

function HsnTable({ rows }: { rows: HsnRow[] }) {
  if (!rows.length) return <Empty title="Nothing in this part of the HSN summary."/>
  const t = rows.reduce((a, r) => ({ txval: a.txval + r.txval, iamt: a.iamt + r.iamt, camt: a.camt + r.camt, samt: a.samt + r.samt }), { txval: 0, iamt: 0, camt: 0, samt: 0 })
  return (
    <div className="gst-table-wrap">
      <table className="gst-table">
        <thead><tr><th>HSN / SAC</th><th>Description</th><th>Unit</th><th className="num">Quantity</th><th className="num">Rate</th><th className="num">Taxable</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={`${r.hsn}-${r.uqc}-${r.rt}`} className={!r.hsn ? 'gst-row-warn' : ''}>
              <td className="mono">{r.hsn || <span className="gst-missing">Missing</span>}</td>
              <td>{r.desc}</td><td className="mono">{r.uqc}</td>
              <td className="num">{r.qty ? r.qty.toLocaleString('en-IN') : '–'}</td><td className="num">{r.rt}%</td>
              <Amt v={r.txval}/><Amt v={r.iamt}/><Amt v={r.camt}/><Amt v={r.samt}/>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={5}>Total</td><td className="num">{inr(t.txval)}</td><td className="num">{inr(t.iamt)}</td><td className="num">{inr(t.camt)}</td><td className="num">{inr(t.samt)}</td></tr></tfoot>
      </table>
    </div>
  )
}

function DocsTable({ docs }: { docs: Gstr1['docs'] }) {
  if (!docs.length) return <Empty title="No documents issued in this period."/>
  return (
    <div className="gst-table-wrap">
      <table className="gst-table">
        <thead><tr><th>Document</th><th>From</th><th>To</th><th className="num">Total</th><th className="num">Cancelled</th><th className="num">Net issued</th></tr></thead>
        <tbody>
          {docs.flatMap(d => d.series.map((s, i) => (
            <tr key={`${d.num}-${s.from}`} className={i ? 'gst-cont' : ''}>
              <td>{i === 0 ? d.label : ''}</td><td className="mono">{s.from}</td><td className="mono">{s.to}</td>
              <td className="num">{s.total}</td><td className="num">{s.cancelled || '–'}</td><td className="num strong">{s.net}</td>
            </tr>
          )))}
        </tbody>
      </table>
    </div>
  )
}

/** Every section as a sheet, in the portal's Excel column order */
function workbook(g: Gstr1): { name: string; table: Cell[][] }[] {
  const d = (iso: string) => fmtDate(iso)
  const rateRows = (docs: { d: DocRow; head: Cell[] }[], tail: (r: RateRow) => Cell[]) => docs.flatMap(({ d: x, head }) => x.rates.map(r => [...head, r.rt, r.txval, ...tail(r)]))
  return [
    { name: 'b2b', table: [
      ['GSTIN of recipient', 'Receiver name', 'Invoice number', 'Invoice date', 'Invoice value', 'Place of supply', 'Reverse charge', 'Invoice type', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
      ...rateRows(g.b2b.flatMap(c => c.docs.map(x => ({ d: x, head: [c.ctin, c.name, x.no, d(x.date), x.value, pos(x.pos), 'N', 'Regular B2B'] as Cell[] }))), r => [r.iamt, r.camt, r.samt, r.csamt]),
    ] },
    { name: 'b2cl', table: [
      ['Invoice number', 'Invoice date', 'Invoice value', 'Place of supply', 'Rate', 'Taxable value', 'IGST', 'Cess'],
      ...rateRows(g.b2cl.flatMap(p => p.docs.map(x => ({ d: x, head: [x.no, d(x.date), x.value, pos(x.pos)] as Cell[] }))), r => [r.iamt, r.csamt]),
    ] },
    { name: 'b2cs', table: [
      ['Type', 'Supply', 'Place of supply', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
      ...g.b2cs.map(r => ['OE', r.sply === 'INTER' ? 'Inter-state' : 'Intra-state', pos(r.pos), r.rt, r.txval, r.iamt, r.camt, r.samt, r.csamt] as Cell[]),
    ] },
    { name: 'cdnr', table: [
      ['GSTIN of recipient', 'Receiver name', 'Note number', 'Note date', 'Note type', 'Against invoice', 'Place of supply', 'Note value', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
      ...rateRows(g.cdnr.flatMap(c => c.docs.map(x => ({ d: x, head: [c.ctin, c.name, x.no, d(x.date), x.ntty === 'C' ? 'Credit note' : 'Debit note', x.orig ?? '', pos(x.pos), x.value] as Cell[] }))), r => [r.iamt, r.camt, r.samt, r.csamt]),
    ] },
    { name: 'cdnur', table: [
      ['UR type', 'Note number', 'Note date', 'Note type', 'Against invoice', 'Place of supply', 'Note value', 'Rate', 'Taxable value', 'IGST', 'Cess'],
      ...rateRows(g.cdnur.map(x => ({ d: x, head: [x.typ, x.no, d(x.date), x.ntty === 'C' ? 'Credit note' : 'Debit note', x.orig ?? '', pos(x.pos), x.value] as Cell[] })), r => [r.iamt, r.csamt]),
    ] },
    { name: 'exemp', table: [['Description', 'Nil rated', 'Exempted', 'Non-GST'], ...g.nil.map(n => [n.label, n.nil, n.expt, n.ngsup] as Cell[])] },
    ...(['b2b', 'b2c'] as const).map(side => ({ name: `hsn(${side})`, table: [
      ['HSN', 'Description', 'UQC', 'Total quantity', 'Rate', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
      ...g.hsn[side].map(h => [h.hsn, h.desc, h.uqc, h.qty, h.rt, h.txval, h.iamt, h.camt, h.samt, h.csamt] as Cell[]),
    ] })),
    { name: 'docs', table: [
      ['Nature of document', 'Sr. No. From', 'Sr. No. To', 'Total number', 'Cancelled', 'Net issued'],
      ...g.docs.flatMap(x => x.series.map(s => [x.label, s.from, s.to, s.total, s.cancelled, s.net] as Cell[])),
    ] },
  ]
}
