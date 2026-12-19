/**
 * GST → GSTR-3B: the summary return — outward supplies (3.1), inter-state sales to unregistered buyers (3.2),
 * input tax credit (4), exempt inward supplies (5) and payment of tax (6.1): what the credit pays, in the order the
 * law sets (IGST credit first), and what is left to pay in cash. The credit carried in comes from the books since
 * 1 April. Download the GSTN JSON or an Excel copy.
 */
import { useState } from 'react'
import { Download, Info, RefreshCw } from 'lucide-react'
import { api } from '../../services/api'
import { saveJson, saveWorkbook, type Cell } from '../../services/dataFileFormats'
import { GST_STATES } from '../../services/gstin'
import { usePageAccess } from '../../services/rolePermissions'
import { PeriodBar, ReturnStrip, Panel, Stat, Loading, ErrorNote, Empty, Amt, MenuButton, NotRegistered } from './gstUi'
import { useGst, q, inr, inr0, triSum, errText, type Period, type Heads, type Tri, type Ret, type CompanyInfo, type Inactive } from './gstShared'

type Gstr3b = {
  inactive?: Inactive
  osup_det: Heads; osup_zero: Heads; osup_nil_exmp: Heads; isup_rev: Heads; osup_nongst: Heads
  inter_sup: { pos: string | null; txval: number; iamt: number }[]
  itc_avl: Heads; itc_rev: Heads; itc_net: Heads; itc_inelg: Heads
  inward_exempt: { inter: number; intra: number }
  payment: { liability: Tri; opening: Tri; itc: Tri; available: Tri; used: { i: Tri; c: Tri; s: Tri }; cash: Tri; closing: Tri }
  notes: string[]
  company: CompanyInfo
  ret: Ret
}
const HEADS: { k: keyof Tri; label: string }[] = [{ k: 'i', label: 'IGST' }, { k: 'c', label: 'CGST' }, { k: 's', label: 'SGST' }]

export default function Gstr3bView({ period, onPeriod }: { period: Period; onPeriod: (p: Period) => void }) {
  const can = usePageAccess()
  const { data, error, loading, reload } = useGst<Gstr3b>(`/gst/gstr3b?${q(period)}`)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const downloadJson = async () => {
    if (!data) return
    setBusy(true); setNotice('')
    try { saveJson(await api.get<unknown>(`/gst/gstr3b/json?${q(period)}`), `GSTR3B_${data.company.gstin}_${data.ret.fp}.json`) }
    catch (e) { setNotice(errText(e)) } finally { setBusy(false) }
  }
  const downloadExcel = async () => {
    if (!data) return
    setBusy(true); setNotice('')
    try { await saveWorkbook(workbook(data), `GSTR3B_${data.company.gstin || 'books'}_${data.ret.fp}`) }
    catch (e) { setNotice(errText(e)) } finally { setBusy(false) }
  }

  const p = data?.payment
  const paidByItc = p ? r2sum(HEADS.map(h => triSum(p.used[h.k]))) : 0

  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <PeriodBar value={period} onChange={onPeriod}/>
        <span className="gst-grow"/>
        <button type="button" className="coa-btn-outline gst-btn" onClick={reload} disabled={loading}><RefreshCw size={14} className={loading ? 'gst-spin' : ''}/> Refresh</button>
        {can('gst.returns', 'export') && (
          <MenuButton primary label={busy ? 'Preparing…' : 'Download'} icon={<Download size={14}/>} disabled={!data || !!data.inactive || busy} items={[
            { label: 'JSON for the GST portal', hint: 'GSTR-3B offline utility', onClick: () => void downloadJson(), disabled: data?.company?.gstinStatus === 'none' },
            { label: 'Excel workbook', hint: 'Tables 3.1 to 6.1', onClick: () => void downloadExcel() },
          ]}/>
        )}
      </div>

      {error && <ErrorNote text={error} onRetry={reload}/>}
      {notice && <ErrorNote text={notice}/>}
      {!data && loading && <Loading/>}
      {data?.inactive && <NotRegistered info={data.inactive}/>}
      {data && p && <>
        <ReturnStrip ret={data.ret} canFile={can('gst.returns', 'edit')} onChanged={reload} onUsePeriod={onPeriod}/>

        <div className="gst-stats">
          <Stat tone="blue" label="Tax payable" value={inr0(triSum(p.liability))} hint="On sales less credit notes"/>
          <Stat tone="violet" label="Paid through credit" value={inr0(paidByItc)} hint={`Credit available ${inr0(triSum(p.available))}`}/>
          <Stat tone={triSum(p.cash) > 0 ? 'red' : 'green'} label="Pay in cash" value={inr0(triSum(p.cash))} hint={triSum(p.cash) > 0 ? 'Create the challan (PMT-06) on the portal' : 'Nothing to pay in cash'}/>
          <Stat tone="green" label="Credit carried forward" value={inr0(triSum(p.closing))} hint="To next period"/>
        </div>

        {data.notes.map(n => <div key={n} className="gst-note warn"><Info size={14}/> <span>{n}</span></div>)}

        <Panel title="3.1 Outward supplies and inward supplies liable to reverse charge" flush>
          <div className="gst-table-wrap">
            <table className="gst-table">
              <thead><tr><th>Nature of supplies</th><th className="num">Taxable value</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th><th className="num">Cess</th></tr></thead>
              <tbody>
                <HeadsRow label="(a) Outward taxable supplies (other than zero rated, nil rated and exempted)" h={data.osup_det} strong/>
                <HeadsRow label="(b) Outward taxable supplies (zero rated)" h={data.osup_zero}/>
                <HeadsRow label="(c) Other outward supplies (nil rated, exempted)" h={data.osup_nil_exmp} noTax/>
                <HeadsRow label="(d) Inward supplies (liable to reverse charge)" h={data.isup_rev}/>
                <HeadsRow label="(e) Non-GST outward supplies" h={data.osup_nongst} noTax/>
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="gst-cols">
          <Panel title="3.2 Inter-state supplies to unregistered persons" flush>
            {data.inter_sup.length === 0 ? <Empty title="None in this period"/> : (
              <div className="gst-table-wrap">
                <table className="gst-table">
                  <thead><tr><th>Place of supply</th><th className="num">Taxable value</th><th className="num">IGST</th></tr></thead>
                  <tbody>{data.inter_sup.map(u => <tr key={u.pos ?? '-'}><td>{u.pos ? `${u.pos}-${GST_STATES[u.pos] ?? ''}` : <span className="gst-missing">State not set</span>}</td><Amt v={u.txval}/><Amt v={u.iamt}/></tr>)}</tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title="5 Exempt, nil rated and non-GST inward supplies" flush>
            <div className="gst-table-wrap">
              <table className="gst-table">
                <thead><tr><th>Nature of supplies</th><th className="num">Inter-state</th><th className="num">Intra-state</th></tr></thead>
                <tbody><tr><td>Exempt and nil rated purchases</td><Amt v={data.inward_exempt.inter}/><Amt v={data.inward_exempt.intra}/></tr></tbody>
              </table>
            </div>
          </Panel>
        </div>

        <Panel title="4 Eligible input tax credit" flush>
          <div className="gst-table-wrap">
            <table className="gst-table">
              <thead><tr><th>Details</th><th className="num">IGST</th><th className="num">CGST</th><th className="num">SGST</th><th className="num">Cess</th></tr></thead>
              <tbody>
                <HeadsRow label="(A)(5) All other ITC — purchases less debit notes" h={data.itc_avl} noTx/>
                <HeadsRow label="(B) ITC reversed" h={data.itc_rev} noTx/>
                <HeadsRow label="(C) Net ITC available (A − B)" h={data.itc_net} noTx strong/>
                <HeadsRow label="(D) Ineligible ITC" h={data.itc_inelg} noTx/>
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="6.1 Payment of tax" flush>
          <div className="gst-table-wrap">
            <table className="gst-table gst-pay">
              <thead>
                <tr><th rowSpan={2}>Tax</th><th className="num" rowSpan={2}>Payable</th><th className="center" colSpan={3}>Paid through credit</th><th className="num" rowSpan={2}>Paid in cash</th></tr>
                <tr><th className="num">IGST credit</th><th className="num">CGST credit</th><th className="num">SGST credit</th></tr>
              </thead>
              <tbody>
                {HEADS.map(h => (
                  <tr key={h.k}>
                    <td><b>{h.label}</b></td>
                    <Amt v={p.liability[h.k]} strong/>
                    <Amt v={p.used.i[h.k]}/><Amt v={p.used.c[h.k]}/><Amt v={p.used.s[h.k]}/>
                    <td className={`num${p.cash[h.k] > 0 ? ' due' : ''}`}>{p.cash[h.k] ? inr(p.cash[h.k]) : <span className="zero">–</span>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td>Total</td><td className="num">{inr(triSum(p.liability))}</td><td className="num">{inr(triSum(p.used.i))}</td><td className="num">{inr(triSum(p.used.c))}</td><td className="num">{inr(triSum(p.used.s))}</td><td className="num">{inr(triSum(p.cash))}</td></tr>
              </tfoot>
            </table>
          </div>
          <div className="gst-credit-flow">
            {HEADS.map(h => (
              <div key={h.k} className="gst-credit-card">
                <b>{h.label} credit</b>
                <dl>
                  <dt>Brought forward</dt><dd>{inr(p.opening[h.k])}</dd>
                  <dt>This period</dt><dd>{inr(p.itc[h.k])}</dd>
                  <dt>Used</dt><dd>{inr(triSum(p.used[h.k]))}</dd>
                  <dt>Carried forward</dt><dd className="strong">{inr(p.closing[h.k])}</dd>
                </dl>
              </div>
            ))}
          </div>
          <p className="gst-foot-note"><Info size={13}/> Credit is used in the order the law sets: IGST credit first (against IGST, then CGST and SGST), then CGST credit (CGST, then IGST) and SGST credit (SGST, then IGST). CGST credit never pays SGST, nor SGST credit CGST.</p>
        </Panel>
      </>}
    </div>
  )
}

const r2sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100

function HeadsRow({ label, h, strong = false, noTax = false, noTx = false }: { label: string; h: Heads; strong?: boolean; noTax?: boolean; noTx?: boolean }) {
  return (
    <tr className={strong ? 'gst-strong-row' : ''}>
      <td>{label}</td>
      {!noTx && <Amt v={h.txval} strong={strong}/>}
      {noTax ? <><td className="num na">—</td><td className="num na">—</td><td className="num na">—</td><td className="num na">—</td></>
        : <><Amt v={h.iamt}/><Amt v={h.camt}/><Amt v={h.samt}/><Amt v={h.csamt}/></>}
    </tr>
  )
}

function workbook(r: Gstr3b): { name: string; table: Cell[][] }[] {
  const row = (label: string, h: Heads, tx = true): Cell[] => [label, ...(tx ? [h.txval] : []), h.iamt, h.camt, h.samt, h.csamt]
  const p = r.payment
  return [
    { name: '3.1', table: [['Nature of supplies', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'],
      row('(a) Outward taxable supplies', r.osup_det), row('(b) Zero rated', r.osup_zero), row('(c) Nil rated, exempted', r.osup_nil_exmp),
      row('(d) Inward supplies liable to reverse charge', r.isup_rev), row('(e) Non-GST outward supplies', r.osup_nongst)] },
    { name: '3.2', table: [['Place of supply', 'Taxable value', 'IGST'], ...r.inter_sup.map(u => [u.pos ? `${u.pos}-${GST_STATES[u.pos] ?? ''}` : '', u.txval, u.iamt] as Cell[])] },
    { name: '4', table: [['Details', 'IGST', 'CGST', 'SGST', 'Cess'],
      row('(A)(5) All other ITC', r.itc_avl, false), row('(B) ITC reversed', r.itc_rev, false), row('(C) Net ITC available', r.itc_net, false), row('(D) Ineligible ITC', r.itc_inelg, false)] },
    { name: '5', table: [['Nature of supplies', 'Inter-state', 'Intra-state'], ['Exempt and nil rated purchases', r.inward_exempt.inter, r.inward_exempt.intra]] },
    { name: '6.1', table: [['Tax', 'Payable', 'Paid with IGST credit', 'Paid with CGST credit', 'Paid with SGST credit', 'Paid in cash'],
      ...HEADS.map(h => [h.label, p.liability[h.k], p.used.i[h.k], p.used.c[h.k], p.used.s[h.k], p.cash[h.k]] as Cell[]),
      [], ['Credit', 'Brought forward', 'This period', 'Used', 'Carried forward'],
      ...HEADS.map(h => [h.label, p.opening[h.k], p.itc[h.k], triSum(p.used[h.k]), p.closing[h.k]] as Cell[])] },
  ]
}
