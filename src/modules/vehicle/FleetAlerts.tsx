/** Fleet → Alerts & Zones: over-speed / geofence alerts, vehicles with no GPS, geofence zones and alert settings */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, Check, CheckCheck, Gauge, LogIn, LogOut, SatelliteDish, MapPin } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { Badge, Modal, Pagination, Segmented, errMsg, fmtDateTime } from '../travel/travelUi'
import FleetMap, { type MapZone } from './FleetMap'
import { usePageSize } from '../shared/tableUtils'

type Alert = { id: number; vehicleId: number | null; regNo: string | null; driverId: number | null; tripId: number | null; kind: 'overspeed' | 'geofence_enter' | 'geofence_exit'; message: string; lat: number | null; lng: number | null; speed: number | null; createdAt: string; acknowledgedAt: string | null; acknowledgedBy: string | null }
type Silent = { vehicleId: number; regNo: string; lastSeen: string | null; tripNo: string }
type Zone = { id: number; name: string; lat: number; lng: number; radiusM: number; alertEnter: boolean; alertExit: boolean; active: boolean }
type LivePos = { regNo: string; lastLat: number | null; lastLng: number | null }

const KIND: Record<Alert['kind'], { label: string; icon: typeof Gauge; colour: string }> = {
  overspeed: { label: 'Over-speed', icon: Gauge, colour: '#dc2626' },
  geofence_enter: { label: 'Entered zone', icon: LogIn, colour: '#2563eb' },
  geofence_exit: { label: 'Left zone', icon: LogOut, colour: '#d97706' },
}
const parseLatLng = (s: string) => { const m = s.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/); return m ? { lat: m[1], lng: m[2] } : null }

type Props = { canWrite: boolean; live: LivePos[]; onSuccess: (m: string) => void; onError: (m: string) => void; onAlertsChanged?: (open: number) => void }

export default function FleetAlerts({ canWrite, live, onSuccess, onError, onAlertsChanged }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [view, setView] = useState<'alerts' | 'zones' | 'settings'>('alerts')
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [silent, setSilent] = useState<Silent[]>([])
  const [noGpsMin, setNoGpsMin] = useState(15)
  const [zones, setZones] = useState<Zone[]>([])
  const [showAll, setShowAll] = useState(false)
  const [kind, setKind] = useState('All')
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)

  const loadAlerts = () => api.get<{ alerts: Alert[]; noGps: Silent[]; noGpsMinutes: number }>(`/fleet/alerts${showAll ? '?all=1' : ''}`)
    .then(r => { setAlerts(r.alerts); setSilent(r.noGps); setNoGpsMin(r.noGpsMinutes); onAlertsChanged?.(r.alerts.filter(a => !a.acknowledgedAt).length) })
    .catch(e => onError(errMsg(e, 'Could not load alerts'))).finally(() => setLoading(false))
  const loadZones = () => api.get<Zone[]>('/fleet/geofences').then(setZones).catch(e => onError(errMsg(e, 'Could not load zones')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadAlerts() }, [showAll])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadZones() }, [])
  // New alerts arrive with GPS updates — refresh every 30 s
  useEffect(() => {
    if (view !== 'alerts') return
    const id = setInterval(() => void loadAlerts(), 30000)
    return () => clearInterval(id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, showAll])
  useEffect(() => { setPage(1) }, [view, kind, showAll])

  const fAlerts = useMemo(() => alerts.filter(a => kind === 'All' || a.kind === kind), [alerts, kind])
  const open = alerts.filter(a => !a.acknowledgedAt).length
  const list = view === 'alerts' ? fAlerts : zones
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize))

  const ack = async (id?: number) => {
    try { await api.post(id ? `/fleet/alerts/${id}/ack` : '/fleet/alerts/ack-all', {}); if (!id) onSuccess('All alerts acknowledged'); await loadAlerts() }
    catch (e) { onError(errMsg(e, 'Could not acknowledge')) }
  }

  // ── Zone form ───────────────────────────────────────────────────────────────
  const [zForm, setZForm] = useState<{ name: string; lat: string; lng: string; radiusM: string; alertEnter: boolean; alertExit: boolean; active: boolean } | null>(null)
  const [zEdit, setZEdit] = useState<number | null>(null)
  const zFe = useFieldErrors(zForm)
  const [zDel, setZDel] = useState<Zone | null>(null)
  const [saving, setSaving] = useState(false)
  const saveZone = async () => {
    if (!zForm) return
    if (!zFe.validate({
      name:    !zForm.name.trim() && 'Zone name is required.',
      radiusM: !(Number(zForm.radiusM) > 0) && 'Enter the radius in metres.',
      lat:     (!zForm.lat || !zForm.lng) && 'Paste the centre as “lat, lng” or pick a vehicle.',
    })) return
    setSaving(true)
    try {
      const body = { ...zForm, lat: Number(zForm.lat), lng: Number(zForm.lng), radiusM: Number(zForm.radiusM) }
      if (zEdit) await api.put(`/fleet/geofences/${zEdit}`, body); else await api.post('/fleet/geofences', body)
      onSuccess(`Zone "${zForm.name}" saved`); setZForm(null); await loadZones()
    } catch (e) { onError(errMsg(e, 'Could not save the zone')) } finally { setSaving(false) }
  }
  const delZone = async () => {
    if (!zDel) return
    try { await api.delete(`/fleet/geofences/${zDel.id}`); onSuccess('Zone deleted'); setZDel(null); await loadZones() } catch (e) { onError(errMsg(e, 'Could not delete')) }
  }
  const formZone: MapZone[] = zForm && Number(zForm.lat) && Number(zForm.lng) ? [{ name: zForm.name || 'New zone', lat: Number(zForm.lat), lng: Number(zForm.lng), radiusM: Number(zForm.radiusM) || 500 }] : []
  const located = live.filter(v => v.lastLat != null && v.lastLng != null)

  // ── Settings ────────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<{ speedLimit: string; noGpsMinutes: string } | null>(null)
  useEffect(() => {
    if (view === 'settings' && !settings) api.get<{ speedLimit: number; noGpsMinutes: number }>('/fleet/settings')
      .then(s => setSettings({ speedLimit: String(s.speedLimit), noGpsMinutes: String(s.noGpsMinutes) })).catch(e => onError(errMsg(e, 'Could not load settings')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])
  const saveSettings = async () => {
    if (!settings) return
    setSaving(true)
    try { await api.put('/fleet/settings', { speedLimit: Number(settings.speedLimit), noGpsMinutes: Number(settings.noGpsMinutes) }); onSuccess('Alert settings saved'); await loadAlerts() }
    catch (e) { onError(errMsg(e, 'Could not save settings')) } finally { setSaving(false) }
  }

  return (<>
    <Segmented value={view} onChange={setView} options={[
      { key: 'alerts', label: 'Alerts', count: open + silent.length || undefined },
      { key: 'zones', label: 'Geofence Zones', count: zones.length },
      { key: 'settings', label: 'Alert Settings' },
    ]}/>

    {view === 'alerts' && (<>
      {silent.length > 0 && (
        <div className="fleet-nogps">
          <SatelliteDish size={16}/>
          <div><b>No GPS for over {noGpsMin} min on a running trip</b>
            <span>{silent.map(s => `${s.regNo} (${s.tripNo})`).join(' · ')} — check the driver's phone or the device.</span></div>
        </div>
      )}
      <div className="coa-toolbar">
        <select className="coa-filter-select" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="All">All Alerts</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <label className="trv-check" style={{ margin: 0 }}><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)}/> Include acknowledged</label>
        <span style={{ flex: 1 }}/>
        {canWrite && open > 0 && <button className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => void ack()}><CheckCheck size={14}/> Acknowledge all ({open})</button>}
      </div>
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead><tr><th>When</th><th>Vehicle</th><th>Alert</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {fAlerts.length === 0 && <tr><td colSpan={5} className="coa-empty-row">{loading ? 'Loading…' : showAll ? 'No alerts yet.' : '✓ No open alerts.'}</td></tr>}
            {fAlerts.slice((page - 1) * pageSize, page * pageSize).map(a => {
              const k = KIND[a.kind], Icon = k.icon
              return (
                <tr key={a.id} style={a.acknowledgedAt ? { opacity: 0.6 } : undefined}>
                  <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{fmtDateTime(a.createdAt)}</td>
                  <td><span className="coa-code">{a.regNo ?? '—'}</span></td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}><Icon size={14} color={k.colour}/><b style={{ color: k.colour }}>{k.label}</b></div>
                    <div style={{ fontSize: '0.78rem', color: '#475569' }}>{a.message}
                      {a.lat != null && a.lng != null && <a href={`https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lng}#map=16/${a.lat}/${a.lng}`} target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}><MapPin size={11}/> map</a>}</div>
                  </td>
                  <td style={{ textAlign: 'center' }}>{a.acknowledgedAt ? <span title={`${a.acknowledgedBy ?? ''} · ${fmtDateTime(a.acknowledgedAt)}`}><Badge s="Closed"/></span> : <Badge s="Open"/>}</td>
                  {canWrite && <td className="coa-actions" style={{ justifyContent: 'center' }}>{!a.acknowledgedAt && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Acknowledge" onClick={() => void ack(a.id)}><Check size={13}/></button>}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={fAlerts.length} noun="alert" onPage={setPage}/>
    </>)}

    {view === 'zones' && (<>
      <div className="coa-toolbar">
        <p className="trv-help" style={{ flex: 1, margin: 0 }}>A zone is a circle on the map (depot, airport, city limit). Vehicles entering or leaving it raise an alert.</p>
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => { setZEdit(null); setZForm({ name: '', lat: '', lng: '', radiusM: '500', alertEnter: true, alertExit: true, active: true }) }}><Plus size={14}/> Add Zone</button>}
      </div>
      {zones.length > 0 && <div className="fleet-zone-map"><FleetMap zones={zones.map(z => ({ ...z }))} height={300} fitKey={zones.length}/></div>}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead><tr><th>Zone</th><th>Centre</th><th style={{ textAlign: 'right' }}>Radius</th><th>Alert On</th><th style={{ textAlign: 'center' }}>Status</th>{canWrite && <th style={{ textAlign: 'center' }}>Actions</th>}</tr></thead>
          <tbody>
            {zones.length === 0 && <tr><td colSpan={6} className="coa-empty-row">No zones yet — add your office yard or airport.</td></tr>}
            {zones.slice((page - 1) * pageSize, page * pageSize).map(z => (
              <tr key={z.id}>
                <td style={{ fontWeight: 600 }}>{z.name}</td>
                <td style={{ fontSize: '0.78rem', color: '#475569', fontFamily: 'monospace' }}>{z.lat.toFixed(5)}, {z.lng.toFixed(5)}</td>
                <td style={{ textAlign: 'right' }}>{z.radiusM >= 1000 ? `${(z.radiusM / 1000).toLocaleString('en-IN')} km` : `${z.radiusM} m`}</td>
                <td style={{ fontSize: '0.8rem' }}>{[z.alertEnter && 'Enter', z.alertExit && 'Exit'].filter(Boolean).join(' · ') || '—'}</td>
                <td style={{ textAlign: 'center' }}><Badge s={z.active ? 'Active' : 'Paused'}/></td>
                {canWrite && (
                  <td className="coa-actions" style={{ justifyContent: 'center' }}>
                    <button className="coa-btn-edit" title="Edit" onClick={() => { setZEdit(z.id); setZForm({ name: z.name, lat: String(z.lat), lng: String(z.lng), radiusM: String(z.radiusM), alertEnter: z.alertEnter, alertExit: z.alertExit, active: z.active }) }}><Pencil size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setZDel(z)}><Trash2 size={13}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination pageSize={pageSize} onPageSize={setPageSize} page={page} total={totalPages} count={zones.length} noun="zone" onPage={setPage}/>
    </>)}

    {view === 'settings' && (
      <div className="fleet-settings">
        {!settings ? <p className="coa-empty-row">Loading…</p> : (<>
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            <label>Speed Limit (km/h)<input type="number" min={20} max={300} value={settings.speedLimit} disabled={!canWrite} onChange={e => setSettings({ ...settings, speedLimit: e.target.value })}/></label>
            <label>No-GPS Alert After (minutes)<input type="number" min={1} max={1440} value={settings.noGpsMinutes} disabled={!canWrite} onChange={e => setSettings({ ...settings, noGpsMinutes: e.target.value })}/></label>
          </div>
          <p className="trv-help">Over-speed is raised when a GPS point is above the limit (at most once every 10 minutes per vehicle). A vehicle on a started trip with no GPS point for the set minutes is listed at the top of Alerts.</p>
          {canWrite && <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="coa-btn-primary" disabled={saving} onClick={() => void saveSettings()}>{saving ? 'Saving…' : 'Save Settings'}</button></div>}
        </>)}
      </div>
    )}

    {zForm && (
      <Modal title={zEdit ? 'Edit Zone' : 'Add Zone'} width={700} expandable onClose={() => !saving && setZForm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setZForm(null)} disabled={saving}>Cancel</button>
        <button className="coa-btn-primary" disabled={saving} onClick={() => void saveZone()}>{saving ? 'Saving…' : zEdit ? 'Update' : 'Add Zone'}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          <label>Zone Name <span className="req">*</span><input maxLength={80} className={zFe.cls('name')} value={zForm.name} onChange={e => setZForm({ ...zForm, name: e.target.value })} placeholder="Office yard"/><FieldError msg={zFe.errors.name}/></label>
          <label>Radius (metres) <span className="req">*</span><input className={zFe.cls('radiusM')} type="number" min={50} max={100000} value={zForm.radiusM} onChange={e => setZForm({ ...zForm, radiusM: e.target.value })}/><FieldError msg={zFe.errors.radiusM}/></label>
          <label className="coa-form-full">Centre — paste “lat, lng” from Google Maps <span className="req">*</span>
            <input maxLength={60} className={zFe.cls('lat')} value={zForm.lat && zForm.lng ? `${zForm.lat}, ${zForm.lng}` : ''} placeholder="13.0827, 80.2707"
              onChange={e => { const p = parseLatLng(e.target.value); setZForm(p ? { ...zForm, ...p } : { ...zForm, lat: '', lng: '' }) }}/>
            <FieldError msg={zFe.errors.lat}/></label>
          {located.length > 0 && (
            <label className="coa-form-full">…or use a vehicle's current position
              <select value="" onChange={e => { const v = located.find(x => x.regNo === e.target.value); if (v) setZForm({ ...zForm, lat: String(v.lastLat), lng: String(v.lastLng) }) }}>
                <option value="">Choose vehicle…</option>{located.map(v => <option key={v.regNo}>{v.regNo}</option>)}
              </select></label>
          )}
          <label className="trv-check"><input type="checkbox" checked={zForm.alertEnter} onChange={e => setZForm({ ...zForm, alertEnter: e.target.checked })}/> Alert when a vehicle enters</label>
          <label className="trv-check"><input type="checkbox" checked={zForm.alertExit} onChange={e => setZForm({ ...zForm, alertExit: e.target.checked })}/> Alert when a vehicle leaves</label>
          <label>Status<select value={zForm.active ? 'Active' : 'Inactive'} onChange={e => setZForm({ ...zForm, active: e.target.value === 'Active' })}><option>Active</option><option>Inactive</option></select></label>
        </div>
        {formZone.length > 0 && <div style={{ marginTop: '0.8rem' }}><FleetMap zones={formZone} height={240} fitKey={`${zForm.lat},${zForm.lng},${zForm.radiusM}`}/></div>}
      </Modal>
    )}

    {zDel && (
      <Modal title="Delete Zone" width={400} onClose={() => setZDel(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setZDel(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => void delZone()}>Delete</button>
      </>}><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete zone <strong>{zDel.name}</strong>? Past alerts are kept.</p></Modal>
    )}
  </>)
}
