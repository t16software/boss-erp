/** Assets → Depreciation: preview and post a run up to a date (DEP voucher), history, undo the latest run */
import { useEffect, useState } from 'react'
import { Play, Undo2, Eye } from 'lucide-react'
import { api } from '../../services/api'
import { Badge, INR, Modal, errMsg, fmtDate, fmtDateTime } from '../travel/travelUi'
import { n, type DepRun, type PreviewItem } from './assetTypes'
import { usePagedRows } from '../shared/tableUtils'
import { localToday } from '../../services/dates'

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }
type RunLine = { id: number; assetCode: string; name: string; periodFrom: string; periodTo: string; openingValue: string; amount: string; closingValue: string }

const lastMonthEnd = () => { const d = new Date(); d.setDate(0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export default function Depreciation({ canWrite, onSuccess, onError }: Props) {
  const [upto, setUpto] = useState(lastMonthEnd())
  type Preview = { upto: string; total: number; items: PreviewItem[] }
  const [pv, setPv] = useState<Preview | null>(null)
  const [runs, setRuns] = useState<DepRun[]>([])
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<{ run: DepRun; lines: RunLine[] } | null>(null)

  const loadRuns = () => api.get<DepRun[]>('/assets/depreciation/runs').then(setRuns).catch(e => onError(errMsg(e, 'Could not load runs')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadRuns() }, [])
  const loadPreview = (date: string) => api.get<Preview>(`/assets/depreciation/preview?upto=${date}`)
    // A slower answer for an earlier date must not replace the one for the date now chosen
    .then(p => setPv(cur => (p.upto === date ? p : cur)))
  useEffect(() => {
    setPv(null)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(upto)) return
    let live = true
    api.get<Preview>(`/assets/depreciation/preview?upto=${upto}`).then(p => { if (live) setPv(p) }).catch(e => { if (live) onError(errMsg(e, 'Could not preview')) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upto])
  const ready = pv && pv.upto === upto

  const post = async () => {
    if (!ready || !pv.items.length || !confirm(`Post depreciation of ${INR(pv.total)} for ${pv.items.length} asset(s) up to ${fmtDate(upto)}?`)) return
    setBusy(true)
    try { const r = await api.post<DepRun>('/assets/depreciation/runs', { upto }); onSuccess(`Depreciation posted — voucher ${r.voucherNo}`); await loadRuns(); await loadPreview(upto) }
    catch (e) { onError(errMsg(e, 'Could not post depreciation')) } finally { setBusy(false) }
  }
  const undo = async (r: DepRun) => {
    if (!confirm(`Undo ${r.runNo}? The voucher is reversed and the assets go back to their earlier values.`)) return
    try { await api.post(`/assets/depreciation/runs/${r.id}/undo`, {}); onSuccess(`${r.runNo} undone`); await loadRuns(); await loadPreview(upto) }
    catch (e) { onError(errMsg(e, 'Could not undo')) }
  }
  const open = async (r: DepRun) => {
    try { setView({ run: r, lines: await api.get<RunLine[]>(`/assets/depreciation/runs/${r.id}`) }) } catch (e) { onError(errMsg(e, 'Could not load')) }
  }
  const latestPosted = runs.find(r => r.status === 'Posted')

  const { paged, pager } = usePagedRows(runs, 'run')

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
      <p className="trv-help" style={{ flex: 1, minWidth: 260 }}>Charges depreciation on every asset in use, from where it last stopped up to the date you pick — usually month or year end. Posts one voucher: Dr Depreciation, Cr Accumulated Depreciation.</p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>Up to <input type="date" value={upto} max={localToday()} onChange={e => setUpto(e.target.value > localToday() ? localToday() : e.target.value)} className="coa-select" title="Depreciation can't be charged for future dates"/></label>
      {canWrite && <button className="coa-btn-primary" disabled={busy || !ready || !pv.items.length} onClick={() => void post()}><Play size={14}/> Post {pv?.items.length ? INR(pv.total) : ''}</button>}
    </div>

    <div className="coa-table-wrap" style={{ marginBottom: 18 }}>
      <table className="coa-table">
        <thead><tr><th>Asset</th><th>Category</th><th>Method</th><th>Period</th><th style={{ textAlign: 'right' }}>Days</th><th style={{ textAlign: 'right' }}>Opening</th><th style={{ textAlign: 'right' }}>Depreciation</th><th style={{ textAlign: 'right' }}>Closing</th></tr></thead>
        <tbody>
          {!pv && <tr><td colSpan={8} className="coa-empty-row">Loading…</td></tr>}
          {pv && pv.items.length === 0 && <tr><td colSpan={8} className="coa-empty-row">Nothing due up to {fmtDate(upto)} — every asset is depreciated to this date or fully depreciated.</td></tr>}
          {pv?.items.map(i => (
            <tr key={i.id}><td><span className="coa-code">{i.assetCode}</span> <span style={{ fontSize: '0.82rem' }}>{i.name}</span></td><td style={{ fontSize: '0.8rem' }}>{i.categoryName}</td><td style={{ fontSize: '0.8rem' }}>{i.method}</td>
              <td style={{ fontSize: '0.78rem' }}>{fmtDate(i.from)} – {fmtDate(i.to)}</td><td style={{ textAlign: 'right' }}>{i.days}</td>
              <td style={{ textAlign: 'right' }}>{INR(i.opening)}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(i.amount)}</td><td style={{ textAlign: 'right' }}>{INR(i.closing)}</td></tr>
          ))}
        </tbody>
        {!!pv?.items.length && <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={6}>Total</td><td style={{ textAlign: 'right' }}>{INR(pv.total)}</td><td/></tr></tfoot>}
      </table>
    </div>

    <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem' }}>Posted runs</h4>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Run / Voucher</th><th>Up to</th><th style={{ textAlign: 'right' }}>Assets</th><th style={{ textAlign: 'right' }}>Amount</th><th>Posted</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
        <tbody>
          {runs.length === 0 && <tr><td colSpan={7} className="coa-empty-row">No depreciation posted yet.</td></tr>}
          {paged.map(r => (
            <tr key={r.id} style={{ opacity: r.status === 'Posted' ? 1 : 0.55 }}>
              <td><span className="coa-code">{r.runNo}</span></td><td>{fmtDate(r.periodTo)}</td><td style={{ textAlign: 'right' }}>{r.assetCount}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(n(r.total))}</td>
              <td style={{ fontSize: '0.78rem' }}>{fmtDateTime(r.createdAt)} · {r.createdBy}</td><td style={{ textAlign: 'center' }}><Badge s={r.status}/></td>
              <td className="coa-actions" style={{ justifyContent: 'center' }}>
                {r.status === 'Posted' && <button className="coa-btn-edit" title="View assets" onClick={() => void open(r)}><Eye size={13}/></button>}
                {canWrite && r.id === latestPosted?.id && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Undo this run" onClick={() => void undo(r)}><Undo2 size={13}/></button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}

    {view && (
      <Modal title={`${view.run.runNo} · up to ${fmtDate(view.run.periodTo)}`} width={760} onClose={() => setView(null)} footer={<button className="coa-btn-primary" onClick={() => setView(null)}>Close</button>}>
        <div className="coa-table-wrap"><table className="coa-table">
          <thead><tr><th>Asset</th><th>Period</th><th style={{ textAlign: 'right' }}>Opening</th><th style={{ textAlign: 'right' }}>Depreciation</th><th style={{ textAlign: 'right' }}>Closing</th></tr></thead>
          <tbody>{view.lines.map(l => (
            <tr key={l.id}><td><span className="coa-code">{l.assetCode}</span> <span style={{ fontSize: '0.82rem' }}>{l.name}</span></td><td style={{ fontSize: '0.78rem' }}>{fmtDate(l.periodFrom)} – {fmtDate(l.periodTo)}</td>
              <td style={{ textAlign: 'right' }}>{INR(l.openingValue)}</td><td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(l.amount)}</td><td style={{ textAlign: 'right' }}>{INR(l.closingValue)}</td></tr>
          ))}</tbody>
        </table></div>
      </Modal>
    )}
  </>)
}
