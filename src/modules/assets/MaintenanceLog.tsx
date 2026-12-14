/** Assets → Maintenance: service and repair history across all assets (logged from an asset's detail) */
import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { api } from '../../services/api'
import { Badge, INR, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { n, type Maintenance } from './assetTypes'
import { usePagedRows } from '../shared/tableUtils'

export default function MaintenanceLog({ onOpenAsset, onError }: { onOpenAsset: (id: number) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<Maintenance[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [st, setSt] = useState<'all' | 'Open' | 'Done'>('all')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Maintenance[]>('/assets/maintenance').then(setRows).catch(e => onError(errMsg(e, 'Could not load the log'))).finally(() => setLoading(false)) }, [])
  const shown = useMemo(() => rows.filter(m => (st === 'all' || m.status === st) &&
    (!q || `${m.assetCode} ${m.assetName} ${m.description} ${m.vendorName} ${m.kind}`.toLowerCase().includes(q.toLowerCase()))), [rows, q, st])
  const cost = shown.reduce((s, m) => s + n(m.cost), 0)
  const { paged, pager } = usePagedRows(shown, 'record')

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
      <Segmented value={st} onChange={setSt} options={[{ key: 'all', label: 'All', count: rows.length }, { key: 'Open', label: 'Open', count: rows.filter(m => m.status === 'Open').length }, { key: 'Done', label: 'Done' }]}/>
      <div className="coa-search" style={{ flex: 1, minWidth: 180, display: 'flex', alignItems: 'center', gap: 6 }}><Search size={14}/><input maxLength={100} value={q} onChange={e => setQ(e.target.value)} placeholder="Asset, work done, vendor…" style={{ flex: 1 }}/></div>
      <p className="trv-help" style={{ margin: 0 }}>To log a service, open the asset in the register and choose Log service.</p>
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Date</th><th>Asset</th><th>Type</th><th>Work done</th><th>Vendor</th><th style={{ textAlign: 'right' }}>Cost</th><th>Next due</th><th style={{ textAlign: 'center' }}>Status</th></tr></thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : 'No service records.'}</td></tr>}
          {paged.map(m => (
            <tr key={m.id} style={{ cursor: 'pointer' }} onClick={() => onOpenAsset(m.assetId)}>
              <td>{fmtDate(m.date)}</td><td><span className="coa-code">{m.assetCode}</span> <span style={{ fontSize: '0.82rem' }}>{m.assetName}</span></td><td style={{ fontSize: '0.8rem' }}>{m.kind}</td>
              <td style={{ fontSize: '0.8rem' }}>{m.description}</td><td style={{ fontSize: '0.8rem' }}>{m.vendorName || '—'}</td><td style={{ textAlign: 'right' }}>{INR(m.cost)}</td>
              <td>{fmtDate(m.nextDue)}</td><td style={{ textAlign: 'center' }}><Badge s={m.status}/></td>
            </tr>
          ))}
        </tbody>
        {shown.length > 0 && <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={5}>{shown.length} record{shown.length === 1 ? '' : 's'}</td><td style={{ textAlign: 'right' }}>{INR(cost)}</td><td colSpan={2}/></tr></tfoot>}
      </table>
    </div>
    {pager}
  </>)
}
