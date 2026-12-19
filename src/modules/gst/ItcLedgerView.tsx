/**
 * GST → ITC ledger: input tax credit month by month through a financial year — credit brought forward, credit
 * from the month's purchases, the tax on sales it paid (in the legal set-off order), what was left to pay in
 * cash and the credit carried to the next month. Click a month for IGST / CGST / SGST.
 */
import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { saveTable, type Cell } from '../../services/dataFileFormats'
import { usePageAccess } from '../../services/rolePermissions'
import { localToday } from '../../services/dates'
import { Stat, Loading, ErrorNote, Empty, MenuButton, NotRegistered } from './gstUi'
import { useGst, inr, inr0, triSum, monthName, type Tri, type Inactive } from './gstShared'

type LedgerRow = { month: string; opening: Tri; itc: Tri; output: Tri; liability: Tri; used: { i: Tri; c: Tri; s: Tri }; cash: Tri; closing: Tri }
type Ledger = { fy: number; months: LedgerRow[]; inactive?: Inactive }
const HEADS: { k: keyof Tri; label: string }[] = [{ k: 'i', label: 'IGST' }, { k: 'c', label: 'CGST' }, { k: 's', label: 'SGST' }]
/** Credit of a head used in the month (against any tax) */
const usedOf = (r: LedgerRow, k: keyof Tri) => triSum(r.used[k])
const usedAll = (r: LedgerRow) => usedOf(r, 'i') + usedOf(r, 'c') + usedOf(r, 's')

export default function ItcLedgerView() {
  const can = usePageAccess()
  const today = localToday()
  const currentFy = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1
  const [fy, setFy] = useState(currentFy)
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, reload } = useGst<Ledger>(`/gst/itc?fy=${fy}`)
  const months = data?.months ?? []
  const sum = (f: (r: LedgerRow) => number) => months.reduce((s, r) => s + f(r), 0)
  const last = months[months.length - 1]

  const exportRows = (format: 'xlsx' | 'csv') => saveTable([
    ['Month', 'Head', 'Brought forward', 'Credit from purchases', 'Tax on sales', 'Credit used', 'Paid in cash', 'Carried forward'],
    ...months.flatMap(r => HEADS.map(h => [monthName(r.month, true), h.label, r.opening[h.k], r.itc[h.k], r.liability[h.k], usedOf(r, h.k), r.cash[h.k], r.closing[h.k]] as Cell[])),
  ], `ITC_ledger_FY${fy}-${String(fy + 1).slice(2)}`, format, 'ITC ledger')

  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <label className="gst-inline-field">Financial year
          <select className="coa-filter-select" value={fy} onChange={e => { setFy(Number(e.target.value)); setOpen(null) }}>
            {Array.from({ length: 6 }, (_, i) => currentFy - i).map(y => <option key={y} value={y}>FY {y}-{String(y + 1).slice(2)}</option>)}
          </select>
        </label>
        <span className="gst-grow"/>
        <button type="button" className="coa-btn-outline gst-btn" onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? 'gst-spin' : ''}/> Refresh</button>
        {can('gst.returns', 'export') && <MenuButton label="Export" icon={<Download size={14}/>} disabled={!months.length} items={[
          { label: 'Excel', onClick: () => void exportRows('xlsx') }, { label: 'CSV', onClick: () => void exportRows('csv') },
        ]}/>}
      </div>

      {error && <ErrorNote text={error} onRetry={reload}/>}
      {!data && loading && <Loading/>}
      {data?.inactive && <NotRegistered info={data.inactive}/>}
      {data && !data.inactive && <>
        <div className="gst-stats">
          <Stat tone="violet" label="Credit from purchases" value={inr0(sum(r => triSum(r.itc)))} hint="Purchases less debit notes"/>
          <Stat tone="blue" label="Tax paid with credit" value={inr0(sum(usedAll))} hint={`Tax on sales ${inr0(sum(r => triSum(r.liability)))}`}/>
          <Stat tone={sum(r => triSum(r.cash)) > 0 ? 'red' : 'green'} label="Paid in cash" value={inr0(sum(r => triSum(r.cash)))}/>
          <Stat tone="green" label={last ? `Credit at end of ${monthName(last.month)}` : 'Credit'} value={inr0(last ? triSum(last.closing) : 0)}
            hint={last ? HEADS.map(h => `${h.label} ${inr0(last.closing[h.k])}`).join(' · ') : undefined}/>
        </div>

        <section className="gst-panel">
          {months.length === 0 ? <Empty title="This financial year has not started yet"/> : (
            <div className="gst-table-wrap">
              <table className="gst-table gst-ledger">
                <thead>
                  <tr><th>Month</th><th className="num">Brought forward</th><th className="num">+ Credit from purchases</th><th className="num">Tax on sales</th><th className="num">− Credit used</th><th className="num">Paid in cash</th><th className="num">Carried forward</th></tr>
                </thead>
                <tbody>
                  {months.map(r => (
                    <Fragment key={r.month}>
                      <tr className="gst-click" onClick={() => setOpen(o => o === r.month ? null : r.month)} aria-expanded={open === r.month}>
                        <td><span className="gst-expander">{open === r.month ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<b>{monthName(r.month, true)}</b></span></td>
                        <td className="num">{inr(triSum(r.opening))}</td>
                        <td className="num">{inr(triSum(r.itc))}</td>
                        <td className="num">{inr(triSum(r.liability))}</td>
                        <td className="num">{inr(usedAll(r))}</td>
                        <td className={`num${triSum(r.cash) > 0 ? ' due' : ''}`}>{inr(triSum(r.cash))}</td>
                        <td className="num strong">{inr(triSum(r.closing))}</td>
                      </tr>
                      {open === r.month && HEADS.map(h => (
                        <tr key={h.k} className="gst-detail">
                          <td className="gst-detail-head">{h.label}</td>
                          <td className="num">{inr(r.opening[h.k])}</td>
                          <td className="num">{inr(r.itc[h.k])}</td>
                          <td className="num">{inr(r.liability[h.k])}</td>
                          <td className="num" title={`${h.label} credit used: ${HEADS.map(x => `against ${x.label} ${inr(r.used[h.k][x.k])}`).join(', ')}`}>{inr(usedOf(r, h.k))}</td>
                          <td className="num">{inr(r.cash[h.k])}</td>
                          <td className="num">{inr(r.closing[h.k])}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td>Year so far</td><td className="num">{inr(months[0] ? triSum(months[0].opening) : 0)}</td><td className="num">{inr(sum(r => triSum(r.itc)))}</td>
                    <td className="num">{inr(sum(r => triSum(r.liability)))}</td><td className="num">{inr(sum(usedAll))}</td><td className="num">{inr(sum(r => triSum(r.cash)))}</td>
                    <td className="num">{inr(last ? triSum(last.closing) : 0)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
          <p className="gst-foot-note">Worked out from posted documents since 1 April. Credit used in a row is the credit of that head, whatever tax it paid. A month's tax on sales is never below zero — when credit notes exceed sales, adjust the excess in a later return.</p>
        </section>
      </>}
    </div>
  )
}
