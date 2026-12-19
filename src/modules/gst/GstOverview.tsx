/**
 * GST → Overview: the period at a glance — tax on sales, input tax credit, what is left to pay in cash and the
 * credit carried forward; the filing calendar (due dates, filed / overdue); and what to fix before filing.
 */
import { useState } from 'react'
import { AlertCircle, AlertTriangle, ArrowDownRight, ArrowUpRight, Building2, CalendarClock, ChevronDown, ChevronRight, Info, ListChecks, RefreshCw, Wallet, Banknote } from 'lucide-react'
import type { GstTab } from '../../contexts/ShellContext'
import { Panel, Stat, Loading, ErrorNote, Empty, ReturnChip, PeriodBar, NotRegistered } from './gstUi'
import {
  useGst, q, inr, inr0, triSum, monthName, periodName, type Period, type Tri, type CalPeriod, type CompanyInfo, type GstSettings, type Issue, monthPeriod, quarterPeriod, type Inactive } from './gstShared'

type Overview = {
  inactive?: Inactive
  company: CompanyInfo
  settings: GstSettings
  months: { month: string; output: Tri; itc: Tri; cash: Tri; closing: Tri }[]
  totals: { output: Tri; itc: Tri; cash: Tri; closing: Tri }
  turnover: number
  composition: { rate: number; tax: number } | null
  counts: { sales: number; credits: number; purchases: number; debits: number }
  calendar: CalPeriod[]
  issues: { error: number; warning: number; info: number; list: Issue[] }
}

const split = (t: Tri) => [t.i && `IGST ${inr0(t.i)}`, t.c && `CGST ${inr0(t.c)}`, t.s && `SGST ${inr0(t.s)}`].filter(Boolean).join(' · ') || 'Nothing'
const BUSINESS: Record<GstSettings['businessType'], string> = { regular: 'Regular taxpayer', composition: 'Composition dealer', sez: 'SEZ unit', unregistered: 'Unregistered' }

export default function GstOverview({ period, onPeriod, canFile, onOpen }: {
  period: Period; onPeriod: (p: Period) => void; canFile: boolean; onOpen: (tab: GstTab, p?: Period) => void
}) {
  const { data, error, loading, reload } = useGst<Overview>(`/gst/overview?${q(period)}`)
  const [openIssue, setOpenIssue] = useState<string | null>(null)

  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <PeriodBar value={period} onChange={onPeriod}/>
        <span className="gst-grow"/>
        <button type="button" className="coa-btn-outline gst-btn" onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? 'gst-spin' : ''}/> Refresh</button>
      </div>

      {error && <ErrorNote text={error} onRetry={reload}/>}
      {!data && loading && <Loading/>}
      {data?.inactive && <NotRegistered info={data.inactive}/>}
      {data && !data.inactive && <>
        <CompanyStrip c={data.company} s={data.settings}/>

        {data.composition ? (
          <div className="gst-stats">
            <Stat tone="blue" icon={<ArrowUpRight size={17}/>} label="Turnover" value={inr0(data.turnover)} hint={`${data.counts.sales} invoices · ${data.counts.credits} credit notes`}/>
            <Stat tone="amber" icon={<Banknote size={17}/>} label={`Composition tax (${data.composition.rate}%)`} value={inr0(data.composition.tax)} hint="Paid with CMP-08 each quarter"/>
            <Stat tone="slate" icon={<ArrowDownRight size={17}/>} label="Purchases" value={data.counts.purchases} hint="No input tax credit under composition"/>
          </div>
        ) : (
          <div className="gst-stats">
            <Stat tone="blue" icon={<ArrowUpRight size={17}/>} label="Tax on sales" value={inr0(triSum(data.totals.output))} hint={split(data.totals.output)}/>
            <Stat tone="violet" icon={<ArrowDownRight size={17}/>} label="Input tax credit" value={inr0(triSum(data.totals.itc))} hint={split(data.totals.itc)}/>
            <Stat tone={triSum(data.totals.cash) > 0 ? 'red' : 'green'} icon={<Banknote size={17}/>} label="To pay in cash" value={inr0(triSum(data.totals.cash))} hint={triSum(data.totals.cash) > 0 ? split(data.totals.cash) : 'Credit covers the tax'}/>
            <Stat tone="green" icon={<Wallet size={17}/>} label="Credit carried forward" value={inr0(triSum(data.totals.closing))} hint={split(data.totals.closing)}/>
          </div>
        )}

        <div className="gst-cols">
          <Panel title="Filing calendar" icon={<CalendarClock size={16}/>} className="gst-cal-panel" flush>
            {data.calendar.length === 0 ? <Empty title="No return periods in these dates"/> : (
              <ul className="gst-cal">
                {data.calendar.map(c => (
                  <li key={c.period}>
                    <div className="gst-cal-period">
                      <b>{periodName(c.period, c.frequency)}</b>
                      <small>{c.frequency === 'quarterly' ? 'Quarter' : 'Month'}</small>
                    </div>
                    <div className="gst-cal-returns">
                      {c.returns.map(r => <ReturnChip key={r.type} r={r} period={c.period} freq={c.frequency} canFile={canFile} onChanged={reload}/>)}
                    </div>
                    {data.settings.businessType !== 'composition' && (
                      <div className="gst-cal-open">
                        <button type="button" className="gst-link" onClick={() => onOpen('gstr1', c.frequency === 'quarterly' ? quarterPeriod(c.period) : monthPeriod(c.period))}>GSTR-1</button>
                        <button type="button" className="gst-link" onClick={() => onOpen('gstr3b', c.frequency === 'quarterly' ? quarterPeriod(c.period) : monthPeriod(c.period))}>GSTR-3B</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {data.settings.filingFrequency === 'quarterly' && data.settings.businessType !== 'composition' && (
              <p className="gst-foot-note"><Info size={13}/> Quarterly (QRMP): pay the tax of the first two months of each quarter with PMT-06 by the 25th of the next month.</p>
            )}
          </Panel>

          <Panel title="Before you file" icon={<ListChecks size={16}/>} flush
            extra={<span className="gst-issue-counts">
              {data.issues.error > 0 && <span className="tone-red">{data.issues.error} to fix</span>}
              {data.issues.warning > 0 && <span className="tone-amber">{data.issues.warning} to check</span>}
              {data.issues.error + data.issues.warning === 0 && <span className="tone-green">All clear</span>}
            </span>}>
            {data.issues.list.length === 0 ? <Empty title="Nothing to fix" text="Every document in this period is ready for the returns."/> : (
              <ul className="gst-issues">
                {data.issues.list.map(i => (
                  <li key={i.id} className={`lvl-${i.level}`}>
                    <button type="button" className="gst-issue-head" onClick={() => setOpenIssue(o => o === i.id ? null : i.id)} aria-expanded={openIssue === i.id}>
                      {i.level === 'error' ? <AlertCircle size={15}/> : i.level === 'warning' ? <AlertTriangle size={15}/> : <Info size={15}/>}
                      <span className="gst-issue-title">{i.title}</span>
                      {i.count > 1 || i.docs.length ? <em>{i.count}</em> : null}
                      {openIssue === i.id ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}
                    </button>
                    {openIssue === i.id && (
                      <div className="gst-issue-body">
                        <p>{i.detail}</p>
                        {i.docs.length > 0 && <div className="gst-issue-docs">{i.docs.map(d => <span key={d}>{d}</span>)}{i.count > i.docs.length && <span className="more">+{i.count - i.docs.length} more</span>}</div>}
                        <p className="gst-issue-fix">Fix in: <b>{i.fix}</b></p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        {!data.composition && (
          <Panel title="Month by month" icon={<CalendarClock size={16}/>} flush
            extra={<button type="button" className="gst-link" onClick={() => onOpen('itc')}>Credit ledger →</button>}>
            {data.months.length === 0 ? <Empty title="No months"/> : (
              <div className="gst-table-wrap">
                <table className="gst-table">
                  <thead>
                    <tr><th>Month</th><th className="num">Tax on sales</th><th className="num">Input tax credit</th><th className="gst-bar-col"/><th className="num">Cash to pay</th><th className="num">Credit carried</th></tr>
                  </thead>
                  <tbody>
                    {data.months.map(m => {
                      const out = triSum(m.output), itc = triSum(m.itc), max = Math.max(out, itc, 1)
                      return (
                        <tr key={m.month} className="gst-click" onClick={() => onOpen('gstr3b', monthPeriod(m.month))} title="Open GSTR-3B for this month">
                          <td><b>{monthName(m.month, true)}</b></td>
                          <td className="num">{inr(out)}</td>
                          <td className="num">{inr(itc)}</td>
                          <td className="gst-bar-col">
                            <div className="gst-bars" aria-hidden>
                              <span className="out" style={{ width: `${(out / max) * 100}%` }}/>
                              <span className="itc" style={{ width: `${(itc / max) * 100}%` }}/>
                            </div>
                          </td>
                          <td className={`num${triSum(m.cash) > 0 ? ' strong' : ''}`}>{inr(triSum(m.cash))}</td>
                          <td className="num">{inr(triSum(m.closing))}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {data.months.length > 1 && (
                    <tfoot>
                      <tr><td>Total</td><td className="num">{inr(triSum(data.totals.output))}</td><td className="num">{inr(triSum(data.totals.itc))}</td><td/><td className="num">{inr(triSum(data.totals.cash))}</td><td className="num">{inr(triSum(data.totals.closing))}</td></tr>
                    </tfoot>
                  )}
                </table>
                <div className="gst-legend"><span className="out"/> Tax on sales <span className="itc"/> Input tax credit</div>
              </div>
            )}
          </Panel>
        )}
      </>}
    </div>
  )
}

function CompanyStrip({ c, s }: { c: CompanyInfo; s: GstSettings }) {
  const bad = c.gstinStatus !== 'valid'
  return (
    <div className={`gst-company${bad ? ' bad' : ''}`}>
      <span className="gst-company-icon"><Building2 size={17}/></span>
      <div className="gst-company-text">
        <b>{c.name || 'Your organisation'}</b>
        <span>
          {c.gstin ? <span className="mono">{c.gstin}</span> : 'No GSTIN'}
          {c.stateName && <> · {c.stateName}</>}
          {' · '}{BUSINESS[s.businessType]}
          {s.businessType === 'composition' ? ` (${s.compositionRate}%)` : s.filingFrequency === 'quarterly' ? ' · quarterly returns (QRMP)' : ' · monthly returns'}
        </span>
      </div>
      {bad && (
        <div className="gst-company-warn">
          <AlertTriangle size={14}/>
          {c.gstinStatus === 'none' ? 'Set your GSTIN in Business Control → Company Profile — returns need it.'
            : c.gstinStatus === 'checksum' ? 'Your GSTIN has a typing mistake — correct it in Business Control → Company Profile.'
            : 'Your GSTIN looks wrong — check it in Business Control → Company Profile.'}
        </div>
      )}
    </div>
  )
}
