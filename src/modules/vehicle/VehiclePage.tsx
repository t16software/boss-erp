/**
 * Fleet & Vehicle Tracking (extension, module key "vehicle") — /api/fleet
 *   Live Map   every vehicle's last GPS position (auto-refresh), the running trip and its trail
 *   Vehicles   fleet register with document expiry alerts and a GPS device key
 *   Drivers    licence alerts, assigned vehicle and a private tracking link for the driver's phone
 *   Trips      schedule → start → complete / cancel, odometer + GPS distance, trip map
 *   Maintenance, Fuel & Expenses, Alerts & Zones, Reports — separate components (Fleet*.tsx)
 * Layout follows DESIGN-CONTEXT.md.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Plus, Search, X, Pencil, Trash2, ChevronLeft, ChevronRight, Maximize2, Minimize2, ArrowLeft, BarChart2,
  Satellite, Link2, Copy, RefreshCw, Play, CheckCircle2, Ban, MapPinned, Car, Users, Route, Radio, Wrench, Fuel, BellRing, BarChart3,
} from 'lucide-react'
import { api } from '../../services/api'
import { pageNums } from '../shared/tableUtils'
import FleetMap, { type MapVehicle, type MapStop, type MapZone } from './FleetMap'
import FleetService from './FleetService'
import FleetExpenses from './FleetExpenses'
import FleetAlerts from './FleetAlerts'
import FleetReports from './FleetReports'

// ── Types ─────────────────────────────────────────────────────────────────────
type VStatus = 'Available' | 'On Trip' | 'Maintenance' | 'Inactive'
type Vehicle = {
  id: number; regNo: string; name: string; type: string; seats: number; fuelType: string; ownership: 'Own' | 'Attached'; ownerName: string
  status: VStatus; odometer: number; insuranceExpiry: string | null; permitExpiry: string | null; fitnessExpiry: string | null; pucExpiry: string | null
  notes: string; lastLat: number | null; lastLng: number | null; lastSeen: string | null; lastSource: string | null
}
type PayType = 'none' | 'per_trip' | 'percent' | 'per_km' | 'per_day'
type Driver = { id: number; name: string; phone: string; licenseNo: string; licenseExpiry: string | null; status: 'Active' | 'Off Duty' | 'Inactive'; vehicleId: number | null; notes: string; payType: PayType; payRate: number }
type Stop = { name: string; lat?: number; lng?: number }
type TStatus = 'Scheduled' | 'Started' | 'Completed' | 'Cancelled'
type Trip = {
  id: number; tripNo: string; vehicleId: number | null; driverId: number | null; customerName: string; customerPhone: string
  pickup: string; dropoff: string; stops: Stop[]; scheduledAt: string | null; startedAt: string | null; endedAt: string | null
  status: TStatus; startOdometer: number | null; endOdometer: number | null; gpsKm: number; notes: string
  vehicleReg?: string; vehicleName?: string; driverName?: string; driverPhone?: string
}
type Live = {
  id: number; regNo: string; name: string; type: string; status: VStatus; lastLat: number | null; lastLng: number | null; lastSpeed: number | null
  lastHeading: number | null; lastSeen: string | null; lastSource: string | null; tripId: number | null; tripNo: string | null
  pickup: string | null; dropoff: string | null; customerName: string | null; driverName: string | null; driverPhone: string | null
}
type Tab = 'live' | 'vehicles' | 'drivers' | 'trips' | 'service' | 'expenses' | 'alerts' | 'reports'
const TABLE_TABS: Tab[] = ['vehicles', 'drivers', 'trips']
const PAY_TYPES: { key: PayType; label: string; unit: string }[] = [
  { key: 'none', label: 'Salaried / not per booking', unit: '' }, { key: 'per_trip', label: 'Fixed per booking', unit: '₹ / booking' },
  { key: 'percent', label: '% of booking fare', unit: '%' }, { key: 'per_km', label: 'Per km', unit: '₹ / km' }, { key: 'per_day', label: 'Per day (batta)', unit: '₹ / day' },
]

const VEHICLE_TYPES = ['Car', 'SUV', 'MUV', 'Tempo Traveller', 'Mini Bus', 'Bus', 'Van', 'Truck', 'Bike', 'Other']
const FUEL_TYPES = ['Diesel', 'Petrol', 'CNG', 'Electric', 'Hybrid']
const PAGE_SIZE = 10
const STATUS_COLOUR: Record<string, string> = { Available: '#16a34a', 'On Trip': '#2563eb', Maintenance: '#d97706', Inactive: '#94a3b8' }
const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? `${window.location.origin}/api`

// ── Helpers ───────────────────────────────────────────────────────────────────
function statusStyle(s: string): CSSProperties {
  const lo = s.toLowerCase()
  if (['available', 'active', 'completed'].includes(lo)) return { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
  if (['on trip', 'started'].includes(lo)) return { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
  if (['maintenance', 'off duty', 'scheduled'].includes(lo)) return { background: '#fef9c3', color: '#854d0e', borderColor: '#fde047' }
  if (['cancelled'].includes(lo)) return { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
  return { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }
}
const Badge = ({ s }: { s: string }) => <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99, padding: '2px 10px', border: '1.5px solid', whiteSpace: 'nowrap', ...statusStyle(s) }}>{s}</span>
const daysLeft = (d: string | null) => d ? Math.floor((new Date(`${d.slice(0, 10)}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000) : null
const fmtDate = (d: string | null) => d ? new Date(d.length <= 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const fmtDateTime = (d: string | null) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
function ago(ts: string | null): string {
  if (!ts) return 'never'
  const s = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
/** "12.97, 80.24" (copied from Google Maps) → coordinates */
function parseLatLng(s: string): { lat: number; lng: number } | null {
  const m = s.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/)
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null
}
const toLocalInput = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) }

/** Expiry chip: red when expired, amber within 30 days */
function ExpiryChip({ label, date }: { label: string; date: string | null }) {
  const d = daysLeft(date)
  if (d == null || d > 30) return null
  const expired = d < 0
  return (
    <span title={`${label} ${expired ? 'expired' : 'expires'} ${fmtDate(date)}`} style={{
      fontSize: '0.66rem', fontWeight: 700, borderRadius: 99, padding: '1px 7px', marginRight: 4, whiteSpace: 'nowrap',
      background: expired ? '#fef2f2' : '#fef3c7', color: expired ? '#b91c1c' : '#b45309', border: `1px solid ${expired ? '#fca5a5' : '#fde68a'}`,
    }}>{label} {expired ? 'expired' : `${d}d`}</span>
  )
}

type Props = {
  canWrite: boolean; tenantId: number; onSuccess: (m: string) => void; onError: (m: string) => void
  /** Section chosen in the sidebar (Workspace mode lists them there instead of the tab strip) */
  activeTab?: Tab; onTabChange?: (t: Tab) => void
}

export default function VehiclePage({ canWrite, onSuccess, onError, activeTab, onTabChange }: Props) {
  const [ownTab, setOwnTab] = useState<Tab>('live')
  const tab = activeTab ?? ownTab
  const setTab = (t: Tab) => { setOwnTab(t); onTabChange?.(t) }
  const [showSummary, setShowSummary] = useState(true)
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [drivers, setDrivers]   = useState<Driver[]>([])
  const [trips, setTrips]       = useState<Trip[]>([])
  const [live, setLive]         = useState<Live[]>([])
  const [loading, setLoading]   = useState(true)
  const [zones, setZones]       = useState<MapZone[]>([])
  const [openAlerts, setOpenAlerts] = useState(0)
  const loadSignals = () => Promise.all([
    api.get<MapZone[]>('/fleet/geofences').then(setZones),
    api.get<{ alerts: unknown[]; noGps: unknown[] }>('/fleet/alerts').then(r => setOpenAlerts(r.alerts.length + r.noGps.length)),
  ]).catch(() => {})
  const err = (e: unknown, fallback: string) => onError(e instanceof Error ? e.message : fallback)

  const loadAll = async () => {
    try {
      const [v, d, t, l] = await Promise.all([
        api.get<Vehicle[]>('/fleet/vehicles'), api.get<Driver[]>('/fleet/drivers'), api.get<Trip[]>('/fleet/trips'), api.get<Live[]>('/fleet/live'),
      ])
      setVehicles(v); setDrivers(d); setTrips(t); setLive(l)
    } catch (e) { err(e, 'Could not load the fleet') } finally { setLoading(false) }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadAll(); void loadSignals() }, [])

  // Live positions refresh every 15 s while the Live tab is open
  useEffect(() => {
    if (tab !== 'live') return
    const id = setInterval(() => { api.get<Live[]>('/fleet/live').then(setLive).catch(() => {}); void loadSignals() }, 15000)
    return () => clearInterval(id)
  }, [tab])

  const vehicleById = (id: number | null) => vehicles.find(v => v.id === id)
  const docAlerts = useMemo(() => {
    const soon = (d: string | null) => { const n = daysLeft(d); return n != null && n <= 30 }
    return vehicles.filter(v => v.status !== 'Inactive' && [v.insuranceExpiry, v.permitExpiry, v.fitnessExpiry, v.pucExpiry].some(soon)).length
      + drivers.filter(d => d.status !== 'Inactive' && soon(d.licenseExpiry)).length
  }, [vehicles, drivers])

  // ── Shared table state ──────────────────────────────────────────────────────
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage]     = useState(1)
  useEffect(() => { setPage(1) }, [tab, search, filter])
  useEffect(() => { setSearch(''); setFilter('All') }, [tab])

  // ── Vehicle form ────────────────────────────────────────────────────────────
  const blankVehicle = { regNo: '', name: '', type: 'Car', seats: '4', fuelType: 'Diesel', ownership: 'Own', ownerName: '', status: 'Available', odometer: '0', insuranceExpiry: '', permitExpiry: '', fitnessExpiry: '', pucExpiry: '', notes: '' }
  const [vForm, setVForm] = useState<typeof blankVehicle | null>(null)
  const [vEdit, setVEdit] = useState<number | null>(null)
  const [vErr, setVErr]   = useState(false)
  const [full, setFull]   = useState(false)
  const [saving, setSaving] = useState(false)
  const openVehicle = (v?: Vehicle) => {
    setVEdit(v?.id ?? null); setVErr(false); setFull(false)
    setVForm(v ? { regNo: v.regNo, name: v.name, type: v.type, seats: String(v.seats), fuelType: v.fuelType, ownership: v.ownership, ownerName: v.ownerName, status: v.status, odometer: String(v.odometer),
      insuranceExpiry: v.insuranceExpiry?.slice(0, 10) ?? '', permitExpiry: v.permitExpiry?.slice(0, 10) ?? '', fitnessExpiry: v.fitnessExpiry?.slice(0, 10) ?? '', pucExpiry: v.pucExpiry?.slice(0, 10) ?? '', notes: v.notes } : { ...blankVehicle })
  }
  const saveVehicle = async () => {
    if (!vForm) return
    if (!vForm.regNo.trim()) { setVErr(true); onError('Registration number is required'); return }
    setSaving(true)
    try {
      const body = { ...vForm, seats: Number(vForm.seats), odometer: Number(vForm.odometer) }
      const saved = vEdit ? await api.put<Vehicle>(`/fleet/vehicles/${vEdit}`, body) : await api.post<Vehicle>('/fleet/vehicles', body)
      setVehicles(list => vEdit ? list.map(v => v.id === saved.id ? saved : v) : [...list, saved].sort((a, b) => a.regNo.localeCompare(b.regNo)))
      setVForm(null); setFull(false)
      onSuccess(`Vehicle ${saved.regNo} ${vEdit ? 'updated' : 'added'}`)
      api.get<Live[]>('/fleet/live').then(setLive).catch(() => {})
    } catch (e) { err(e, 'Could not save the vehicle') } finally { setSaving(false) }
  }

  // ── Driver form ─────────────────────────────────────────────────────────────
  const blankDriver = { name: '', phone: '', licenseNo: '', licenseExpiry: '', status: 'Active', vehicleId: '', notes: '', payType: 'none' as PayType, payRate: '' }
  const [dForm, setDForm] = useState<typeof blankDriver | null>(null)
  const [dEdit, setDEdit] = useState<number | null>(null)
  const [dErr, setDErr]   = useState(false)
  const openDriver = (d?: Driver) => {
    setDEdit(d?.id ?? null); setDErr(false); setFull(false)
    setDForm(d ? { name: d.name, phone: d.phone, licenseNo: d.licenseNo, licenseExpiry: d.licenseExpiry?.slice(0, 10) ?? '', status: d.status, vehicleId: d.vehicleId ? String(d.vehicleId) : '', notes: d.notes, payType: d.payType ?? 'none', payRate: d.payRate ? String(d.payRate) : '' } : { ...blankDriver })
  }
  const saveDriver = async () => {
    if (!dForm) return
    if (!dForm.name.trim()) { setDErr(true); onError('Driver name is required'); return }
    setSaving(true)
    try {
      const body = { ...dForm, vehicleId: dForm.vehicleId ? Number(dForm.vehicleId) : null, payRate: dForm.payType === 'none' ? 0 : Number(dForm.payRate) || 0 }
      const saved = dEdit ? await api.put<Driver>(`/fleet/drivers/${dEdit}`, body) : await api.post<Driver>('/fleet/drivers', body)
      setDrivers(list => dEdit ? list.map(d => d.id === saved.id ? saved : d) : [...list, saved].sort((a, b) => a.name.localeCompare(b.name)))
      setDForm(null); setFull(false)
      onSuccess(`Driver ${saved.name} ${dEdit ? 'updated' : 'added'}`)
    } catch (e) { err(e, 'Could not save the driver') } finally { setSaving(false) }
  }

  // ── Trip form ───────────────────────────────────────────────────────────────
  const blankTrip = { vehicleId: '', driverId: '', customerName: '', customerPhone: '', pickup: '', dropoff: '', scheduledAt: '', notes: '', stops: [] as { name: string; coords: string }[] }
  const [tForm, setTForm] = useState<typeof blankTrip | null>(null)
  const [tEdit, setTEdit] = useState<number | null>(null)
  const [tErr, setTErr]   = useState<{ vehicle?: boolean; pickup?: boolean }>({})
  const openTrip = (t?: Trip) => {
    setTEdit(t?.id ?? null); setTErr({}); setFull(false)
    setTForm(t ? {
      vehicleId: t.vehicleId ? String(t.vehicleId) : '', driverId: t.driverId ? String(t.driverId) : '', customerName: t.customerName, customerPhone: t.customerPhone,
      pickup: t.pickup, dropoff: t.dropoff, scheduledAt: toLocalInput(t.scheduledAt), notes: t.notes,
      stops: (t.stops ?? []).map(s => ({ name: s.name, coords: s.lat != null && s.lng != null ? `${s.lat}, ${s.lng}` : '' })),
    } : { ...blankTrip, stops: [] })
  }
  const saveTrip = async () => {
    if (!tForm) return
    const errs = { vehicle: !tForm.vehicleId, pickup: !tForm.pickup.trim() }
    if (errs.vehicle || errs.pickup) { setTErr(errs); onError(errs.vehicle ? 'Choose a vehicle' : 'Enter the pickup location'); return }
    setSaving(true)
    try {
      const body = {
        ...tForm, vehicleId: Number(tForm.vehicleId), driverId: tForm.driverId ? Number(tForm.driverId) : null,
        scheduledAt: tForm.scheduledAt ? new Date(tForm.scheduledAt).toISOString() : null,
        stops: tForm.stops.filter(s => s.name || s.coords).map(s => ({ name: s.name, ...(parseLatLng(s.coords) ?? {}) })),
      }
      const saved = tEdit ? await api.put<Trip>(`/fleet/trips/${tEdit}`, body) : await api.post<Trip>('/fleet/trips', body)
      setTForm(null); setFull(false)
      onSuccess(`Trip ${saved.tripNo} ${tEdit ? 'updated' : 'scheduled'}`)
      setTrips(await api.get<Trip[]>('/fleet/trips'))
    } catch (e) { err(e, 'Could not save the trip') } finally { setSaving(false) }
  }

  // ── Trip actions: start / complete (odometer), cancel (reason) ──────────────
  const [tripAction, setTripAction] = useState<{ trip: Trip; kind: 'start' | 'complete' | 'cancel'; value: string } | null>(null)
  const runTripAction = async () => {
    if (!tripAction) return
    const { trip, kind, value } = tripAction
    if (kind === 'cancel' && !value.trim()) { onError('Give a reason for cancelling'); return }
    setSaving(true)
    try {
      const body = kind === 'cancel' ? { reason: value.trim() } : { odometer: value.trim() === '' ? null : Number(value) }
      await api.post<Trip>(`/fleet/trips/${trip.id}/${kind}`, body)
      setTripAction(null)
      onSuccess(`Trip ${trip.tripNo} ${kind === 'start' ? 'started' : kind === 'complete' ? 'completed' : 'cancelled'}`)
      await loadAll()
    } catch (e) { err(e, 'Could not update the trip') } finally { setSaving(false) }
  }

  // ── Trip map view ───────────────────────────────────────────────────────────
  const [mapTrip, setMapTrip] = useState<{ trip: Trip; path: [number, number][] } | null>(null)
  const openTripMap = async (t: Trip) => {
    try {
      const pts = await api.get<{ lat: number; lng: number }[]>(`/fleet/trips/${t.id}/path`)
      setMapTrip({ trip: t, path: pts.map(p => [p.lat, p.lng]) })
    } catch (e) { err(e, 'Could not load the trip route') }
  }

  // ── Tracking keys: driver link / vehicle device ─────────────────────────────
  const [keyView, setKeyView] = useState<{ kind: 'driver' | 'vehicle'; id: number; name: string; key: string } | null>(null)
  const openKey = async (kind: 'driver' | 'vehicle', id: number, name: string, regenerate = false) => {
    if (regenerate && !window.confirm('Make a new key? The old link / device identifier stops working immediately.')) return
    try {
      const r = await api.post<{ key: string }>(kind === 'driver' ? `/fleet/drivers/${id}/link` : `/fleet/vehicles/${id}/device-key`, { regenerate })
      setKeyView({ kind, id, name, key: r.key })
      if (regenerate) onSuccess('New key created — share it again')
    } catch (e) { err(e, 'Could not get the tracking key') }
  }
  const copy = (text: string, what: string) => { navigator.clipboard?.writeText(text).then(() => onSuccess(`${what} copied`)).catch(() => {}) }

  // ── Delete ──────────────────────────────────────────────────────────────────
  const [confirmDelete, setConfirmDelete] = useState<{ kind: 'vehicle' | 'driver'; id: number; name: string } | null>(null)
  const doDelete = async () => {
    if (!confirmDelete) return
    try {
      await api.delete(`/fleet/${confirmDelete.kind === 'vehicle' ? 'vehicles' : 'drivers'}/${confirmDelete.id}`)
      if (confirmDelete.kind === 'vehicle') setVehicles(l => l.filter(v => v.id !== confirmDelete.id))
      else setDrivers(l => l.filter(d => d.id !== confirmDelete.id))
      onSuccess(`${confirmDelete.name} deleted`)
      setConfirmDelete(null)
    } catch (e) { err(e, 'Could not delete') }
  }

  // ── Live tab selection ──────────────────────────────────────────────────────
  const [selected, setSelected] = useState<number | null>(null)
  const [trail, setTrail] = useState<[number, number][]>([])
  const selectedLive = live.find(v => v.id === selected) ?? null
  useEffect(() => {
    if (!selectedLive?.tripId) { setTrail([]); return }
    api.get<{ lat: number; lng: number }[]>(`/fleet/trips/${selectedLive.tripId}/path`).then(p => setTrail(p.map(x => [x.lat, x.lng]))).catch(() => setTrail([]))
  }, [selectedLive?.tripId, selectedLive?.lastSeen])
  const mapVehicles: MapVehicle[] = useMemo(() => live.filter(v => v.lastLat != null && v.lastLng != null).map(v => ({
    id: v.id, label: v.regNo, lat: v.lastLat!, lng: v.lastLng!, colour: STATUS_COLOUR[v.status] ?? '#64748b', heading: v.lastHeading, selected: v.id === selected,
    popup: `<b>${esc(v.regNo)}</b> ${esc(v.name)}<br>${esc(v.status)}${v.driverName ? ` · ${esc(v.driverName)}` : ''}${v.tripNo ? `<br>${esc(v.tripNo)}: ${esc(v.pickup ?? '')} → ${esc(v.dropoff ?? '')}` : ''}<br><small>${v.lastSpeed != null ? `${Math.round(v.lastSpeed)} km/h · ` : ''}${ago(v.lastSeen)}</small>`,
  })), [live, selected])

  // ── Filtered lists ──────────────────────────────────────────────────────────
  const q = search.trim().toLowerCase()
  const fVehicles = vehicles.filter(v => (filter === 'All' || v.status === filter) && (!q || [v.regNo, v.name, v.type, v.ownerName].some(s => s.toLowerCase().includes(q))))
  const fDrivers  = drivers.filter(d => (filter === 'All' || d.status === filter) && (!q || [d.name, d.phone, d.licenseNo, vehicleById(d.vehicleId)?.regNo ?? ''].some(s => s.toLowerCase().includes(q))))
  const fTrips    = trips.filter(t => (filter === 'All' || t.status === filter) && (!q || [t.tripNo, t.customerName, t.pickup, t.dropoff, t.vehicleReg ?? '', t.driverName ?? ''].some(s => s.toLowerCase().includes(q))))
  const rows = tab === 'vehicles' ? fVehicles : tab === 'drivers' ? fDrivers : fTrips
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const slice = <T,>(l: T[]) => l.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const statusFilters: Partial<Record<Tab, string[]>> = {
    vehicles: ['Available', 'On Trip', 'Maintenance', 'Inactive'], drivers: ['Active', 'Off Duty', 'Inactive'], trips: ['Scheduled', 'Started', 'Completed', 'Cancelled'],
  }
  const counts = { vehicles: vehicles.length, drivers: drivers.length, trips: trips.filter(t => t.status === 'Scheduled' || t.status === 'Started').length }

  // ── Forms (shared between modal and full page) ──────────────────────────────
  const formTitle = vForm ? (vEdit ? 'Edit Vehicle' : 'Add Vehicle') : dForm ? (dEdit ? 'Edit Driver' : 'Add Driver') : tForm ? (tEdit ? 'Edit Trip' : 'New Trip') : ''
  const closeForm = () => { if (!saving) { setVForm(null); setDForm(null); setTForm(null); setFull(false) } }
  const formBody = vForm ? (
    <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
      <label>Registration No <span className="req">*</span>
        <input value={vForm.regNo} onChange={e => setVForm({ ...vForm, regNo: e.target.value.toUpperCase() })} placeholder="TN 09 AB 1234" style={vErr && !vForm.regNo.trim() ? { borderColor: '#fca5a5' } : undefined}/></label>
      <label>Make / Model<input value={vForm.name} onChange={e => setVForm({ ...vForm, name: e.target.value })} placeholder="Toyota Innova Crysta"/></label>
      <label>Type<select value={vForm.type} onChange={e => setVForm({ ...vForm, type: e.target.value })}>{VEHICLE_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Seats<input type="number" min={1} value={vForm.seats} onChange={e => setVForm({ ...vForm, seats: e.target.value })}/></label>
      <label>Fuel<select value={vForm.fuelType} onChange={e => setVForm({ ...vForm, fuelType: e.target.value })}>{FUEL_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Odometer (km)<input type="number" min={0} value={vForm.odometer} onChange={e => setVForm({ ...vForm, odometer: e.target.value })}/></label>
      <label>Ownership<select value={vForm.ownership} onChange={e => setVForm({ ...vForm, ownership: e.target.value })}><option>Own</option><option>Attached</option></select></label>
      {vForm.ownership === 'Attached'
        ? <label>Owner Name<input value={vForm.ownerName} onChange={e => setVForm({ ...vForm, ownerName: e.target.value })} placeholder="Vehicle owner"/></label>
        : <span/>}
      <label>Status
        <select value={vForm.status} onChange={e => setVForm({ ...vForm, status: e.target.value })} disabled={vForm.status === 'On Trip'}>
          {(vForm.status === 'On Trip' ? ['On Trip'] : ['Available', 'Maintenance', 'Inactive']).map(s => <option key={s}>{s}</option>)}
        </select></label>
      <label>Insurance Expiry<input type="date" value={vForm.insuranceExpiry} onChange={e => setVForm({ ...vForm, insuranceExpiry: e.target.value })}/></label>
      <label>Permit Expiry<input type="date" value={vForm.permitExpiry} onChange={e => setVForm({ ...vForm, permitExpiry: e.target.value })}/></label>
      <label>Fitness (FC) Expiry<input type="date" value={vForm.fitnessExpiry} onChange={e => setVForm({ ...vForm, fitnessExpiry: e.target.value })}/></label>
      <label>PUC Expiry<input type="date" value={vForm.pucExpiry} onChange={e => setVForm({ ...vForm, pucExpiry: e.target.value })}/></label>
      <label className="coa-form-full">Notes<textarea rows={2} value={vForm.notes} onChange={e => setVForm({ ...vForm, notes: e.target.value })}/></label>
    </div>
  ) : dForm ? (
    <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
      <label>Name <span className="req">*</span><input value={dForm.name} onChange={e => setDForm({ ...dForm, name: e.target.value })} style={dErr && !dForm.name.trim() ? { borderColor: '#fca5a5' } : undefined}/></label>
      <label>Phone<input value={dForm.phone} onChange={e => setDForm({ ...dForm, phone: e.target.value })} placeholder="+91 98400 00000"/></label>
      <label>Licence No<input value={dForm.licenseNo} onChange={e => setDForm({ ...dForm, licenseNo: e.target.value.toUpperCase() })}/></label>
      <label>Licence Expiry<input type="date" value={dForm.licenseExpiry} onChange={e => setDForm({ ...dForm, licenseExpiry: e.target.value })}/></label>
      <label>Assigned Vehicle
        <select value={dForm.vehicleId} onChange={e => setDForm({ ...dForm, vehicleId: e.target.value })}>
          <option value="">— None —</option>
          {vehicles.filter(v => v.status !== 'Inactive').map(v => <option key={v.id} value={v.id}>{v.regNo}{v.name ? ` · ${v.name}` : ''}</option>)}
        </select></label>
      <label>Status<select value={dForm.status} onChange={e => setDForm({ ...dForm, status: e.target.value })}><option>Active</option><option>Off Duty</option><option>Inactive</option></select></label>
      <label>Pay Rule<select value={dForm.payType} onChange={e => setDForm({ ...dForm, payType: e.target.value as PayType })}>{PAY_TYPES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
      {dForm.payType !== 'none' && <label>Rate ({PAY_TYPES.find(p => p.key === dForm.payType)!.unit})<input type="number" min={0} max={dForm.payType === 'percent' ? 100 : undefined} step="0.01" value={dForm.payRate} onChange={e => setDForm({ ...dForm, payRate: e.target.value })}/></label>}
      <label className="coa-form-full">Notes<textarea rows={2} value={dForm.notes} onChange={e => setDForm({ ...dForm, notes: e.target.value })}/></label>
    </div>
  ) : tForm ? (
    <>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <label>Vehicle <span className="req">*</span>
          <select value={tForm.vehicleId} style={tErr.vehicle ? { borderColor: '#fca5a5' } : undefined}
            onChange={e => {
              const vid = e.target.value
              const assigned = drivers.find(d => String(d.vehicleId) === vid && d.status === 'Active')
              setTForm({ ...tForm, vehicleId: vid, driverId: tForm.driverId || (assigned ? String(assigned.id) : '') })
            }}>
            <option value="">Choose…</option>
            {vehicles.filter(v => v.status !== 'Inactive').map(v => <option key={v.id} value={v.id}>{v.regNo}{v.name ? ` · ${v.name}` : ''} ({v.status})</option>)}
          </select></label>
        <label>Driver
          <select value={tForm.driverId} onChange={e => setTForm({ ...tForm, driverId: e.target.value })}>
            <option value="">— None —</option>
            {drivers.filter(d => d.status !== 'Inactive').map(d => <option key={d.id} value={d.id}>{d.name}{d.status === 'Off Duty' ? ' (off duty)' : ''}</option>)}
          </select></label>
        <label>Scheduled At<input type="datetime-local" value={tForm.scheduledAt} onChange={e => setTForm({ ...tForm, scheduledAt: e.target.value })}/></label>
        <label>Customer<input value={tForm.customerName} onChange={e => setTForm({ ...tForm, customerName: e.target.value })}/></label>
        <label>Customer Phone<input value={tForm.customerPhone} onChange={e => setTForm({ ...tForm, customerPhone: e.target.value })}/></label>
        <span/>
        <label style={{ gridColumn: 'span 1' }}>Pickup <span className="req">*</span>
          <input value={tForm.pickup} onChange={e => setTForm({ ...tForm, pickup: e.target.value })} placeholder="Chennai Airport, T1" style={tErr.pickup ? { borderColor: '#fca5a5' } : undefined}/></label>
        <label style={{ gridColumn: 'span 2' }}>Drop<input value={tForm.dropoff} onChange={e => setTForm({ ...tForm, dropoff: e.target.value })} placeholder="Hotel / address"/></label>
      </div>
      <div style={{ marginTop: '0.8rem' }}>
        <strong style={{ fontSize: '0.8rem', color: '#334155' }}>Stops <span style={{ fontWeight: 400, color: '#94a3b8' }}>— paste coordinates from Google Maps (e.g. 12.97, 80.24) to show them on the map</span></strong>
        {tForm.stops.length > 0 && (
          <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 6, marginTop: '0.4rem' }}>
            {tForm.stops.map((s, i) => (
              <div key={i} className="po-item-row" style={{ flexWrap: 'nowrap', gap: '0.4rem', padding: '0.35rem 0.5rem', borderTop: i ? '1px solid #f1f5f9' : undefined }}>
                <span style={{ flex: '0 0 22px', fontWeight: 700, color: '#64748b', fontSize: '0.78rem' }}>{i + 1}</span>
                <input className="po-item-input" style={{ flex: '2 1 200px' }} placeholder="Stop name" value={s.name}
                  onChange={e => setTForm({ ...tForm, stops: tForm.stops.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })}/>
                <input className="po-item-input" style={{ flex: '1 1 160px', borderColor: s.coords && !parseLatLng(s.coords) ? '#fca5a5' : undefined }} placeholder="lat, lng (optional)" value={s.coords}
                  onChange={e => setTForm({ ...tForm, stops: tForm.stops.map((x, j) => j === i ? { ...x, coords: e.target.value } : x) })}/>
                <button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setTForm({ ...tForm, stops: tForm.stops.filter((_, j) => j !== i) })}><X size={12}/></button>
              </div>
            ))}
          </div>
        )}
        {tForm.stops.length < 20 && (
          <button type="button" className="coa-btn-outline" style={{ marginTop: '0.4rem' }} onClick={() => setTForm({ ...tForm, stops: [...tForm.stops, { name: '', coords: '' }] })}><Plus size={13}/> Add Stop</button>
        )}
      </div>
      <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: '0.6rem' }}>
        <label className="coa-form-full">Notes<textarea rows={2} value={tForm.notes} onChange={e => setTForm({ ...tForm, notes: e.target.value })}/></label>
      </div>
    </>
  ) : null
  const formFooter = (
    <div className="coa-modal-footer" style={full ? { borderTop: 'none', padding: 0 } : undefined}>
      <button className="coa-btn-outline" onClick={closeForm} disabled={saving}>Cancel</button>
      <button className="coa-btn-primary" disabled={saving} onClick={() => void (vForm ? saveVehicle() : dForm ? saveDriver() : saveTrip())}>
        {saving ? 'Saving…' : (vEdit || dEdit || tEdit) ? 'Update' : vForm ? 'Add Vehicle' : dForm ? 'Add Driver' : 'Schedule Trip'}
      </button>
    </div>
  )

  if (formBody && full) {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
          <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{formTitle}</h4>
          <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} onClick={() => setFull(false)}><Minimize2 size={14}/></button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{formBody}</div>
        <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{formFooter}</div>
      </div>
    )
  }

  const TABS: { key: Tab; label: string; icon: ReactNode; count?: number }[] = [
    { key: 'live', label: 'Live Map', icon: <Radio size={13}/> },
    { key: 'vehicles', label: 'Vehicles', icon: <Car size={13}/>, count: counts.vehicles },
    { key: 'drivers', label: 'Drivers', icon: <Users size={13}/>, count: counts.drivers },
    { key: 'trips', label: 'Trips', icon: <Route size={13}/>, count: counts.trips },
    { key: 'service', label: 'Maintenance', icon: <Wrench size={13}/> },
    { key: 'expenses', label: 'Fuel & Expenses', icon: <Fuel size={13}/> },
    { key: 'alerts', label: 'Alerts & Zones', icon: <BellRing size={13}/>, count: openAlerts },
    { key: 'reports', label: 'Reports', icon: <BarChart3 size={13}/> },
  ]
  const onTripCount = vehicles.filter(v => v.status === 'On Trip').length
  const tracked = live.filter(v => v.lastSeen && Date.now() - new Date(v.lastSeen).getTime() < 10 * 60000).length

  return (
    <div className="coa-page">
      <div className="coa-tab-nav" style={{ alignItems: 'center' }}>
        {TABS.map(t => (
          <button key={t.key} className={`coa-tab-btn${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {t.icon} {t.label}
            {t.count ? <span className="tab-count-badge tab-count-blue">{t.count}</span> : null}
          </button>
        ))}
        <span onClick={() => setShowSummary(v => !v)} title={showSummary ? 'Hide summary' : 'Show summary'}
          style={{ marginLeft: 'auto', flexShrink: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '0 4px', color: showSummary ? '#4f46e5' : '#cbd5e1' }}>
          <BarChart2 size={15} strokeWidth={2.5}/>
        </span>
      </div>

      {showSummary && (
        <div className={`ldg-summary ${docAlerts ? 'unbalanced' : 'balanced'}`}>
          <span className="ldg-summary-head">Fleet</span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat"><strong style={{ color: '#1e293b' }}>{vehicles.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> vehicles</span></span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat"><span className="ldg-summary-stat-lbl">On trip</span><strong style={{ color: '#1d4ed8' }}>{onTripCount}</strong></span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat"><span className="ldg-summary-stat-lbl">Available</span><strong style={{ color: '#047857' }}>{vehicles.filter(v => v.status === 'Available').length}</strong></span>
          <span className="ldg-summary-sep"/>
          <span className="ldg-summary-stat"><span className="ldg-summary-stat-lbl">GPS live</span><strong style={{ color: '#0f172a' }}>{tracked}</strong></span>
          <span className="ldg-summary-sep"/>
          <span className={`tab-count-badge ${docAlerts ? 'tab-count-amber' : 'tab-count-green'}`}>{docAlerts ? `${docAlerts} document alert${docAlerts > 1 ? 's' : ''}` : '✓ Documents valid'}</span>
          <div className="ldg-summary-icon-wrap"><MapPinned size={18}/></div>
        </div>
      )}

      {/* ── Live map ────────────────────────────────────────────────────── */}
      {tab === 'live' && (
        <div className="fleet-live">
          <div className="fleet-live-map">
            <FleetMap vehicles={mapVehicles} path={trail} zones={zones} height="100%" onVehicleClick={setSelected} fitKey={`${mapVehicles.length > 0 ? 1 : 0}-${selected ?? ''}`}/>
            {openAlerts > 0 && (
              <button type="button" className="fleet-alert-pill" onClick={() => setTab('alerts')}><BellRing size={13}/> {openAlerts} open alert{openAlerts > 1 ? 's' : ''}</button>
            )}
            {!loading && mapVehicles.length === 0 && (
              <div className="fleet-live-empty">
                <Satellite size={22}/>
                <b>No GPS positions yet</b>
                <span>Share a driver's tracking link (Drivers → <Link2 size={11}/>) or connect a GPS device (Vehicles → <Satellite size={11}/>). Positions appear here as they arrive.</span>
              </div>
            )}
          </div>
          <div className="fleet-live-list">
            <div className="fleet-live-head">Vehicles <button className="coa-btn-edit" title="Refresh" onClick={() => api.get<Live[]>('/fleet/live').then(setLive).catch(() => {})}><RefreshCw size={12}/></button></div>
            {live.length === 0 && <p className="coa-empty-row" style={{ padding: '1.5rem 0.5rem' }}>{loading ? 'Loading…' : 'No vehicles yet.'}</p>}
            {live.map(v => (
              <button key={v.id} type="button" className={`fleet-live-item${selected === v.id ? ' on' : ''}`} onClick={() => setSelected(selected === v.id ? null : v.id)}>
                <span className="fleet-dot" style={{ background: STATUS_COLOUR[v.status] }}/>
                <span className="fleet-live-main">
                  <b>{v.regNo}</b> <em>{v.name || v.type}</em>
                  <small>{v.status}{v.driverName ? ` · ${v.driverName}` : ''}{v.tripNo ? ` · ${v.tripNo}` : ''}</small>
                  <small>{v.lastSeen ? `${v.lastSpeed != null ? `${Math.round(v.lastSpeed)} km/h · ` : ''}${ago(v.lastSeen)} · ${v.lastSource}` : 'No GPS yet'}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Tables ──────────────────────────────────────────────────────── */}
      {tab === 'service' && <FleetService vehicles={vehicles} canWrite={canWrite} onSuccess={onSuccess} onError={onError} onVehiclesChanged={() => void loadAll()}/>}
      {tab === 'expenses' && <FleetExpenses vehicles={vehicles} canWrite={canWrite} onSuccess={onSuccess} onError={onError} onVehiclesChanged={() => void loadAll()}/>}
      {tab === 'alerts' && <FleetAlerts canWrite={canWrite} live={live} onSuccess={onSuccess} onError={onError} onAlertsChanged={() => void loadSignals()}/>}
      {tab === 'reports' && <FleetReports trips={trips} onError={onError}/>}

      {TABLE_TABS.includes(tab) && (<>
        <div className="coa-toolbar">
          <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
            <Search size={14} className="coa-search-icon"/>
            <input className="coa-search" value={search} onChange={e => setSearch(e.target.value)}
              placeholder={tab === 'vehicles' ? 'Search reg no, model, type…' : tab === 'drivers' ? 'Search name, phone, licence…' : 'Search trip, customer, place, vehicle…'}/>
          </div>
          <select className="coa-filter-select" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="All">All Statuses</option>
            {(statusFilters[tab] ?? []).map(s => <option key={s}>{s}</option>)}
          </select>
          {canWrite && (
            <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => tab === 'vehicles' ? openVehicle() : tab === 'drivers' ? openDriver() : openTrip()}>
              <Plus size={14}/> {tab === 'vehicles' ? 'Add Vehicle' : tab === 'drivers' ? 'Add Driver' : 'New Trip'}
            </button>
          )}
        </div>

        <div className="coa-table-wrap">
          <table className="coa-table">
            {tab === 'vehicles' && (<>
              <thead><tr><th>Reg No · Model</th><th>Type</th><th>Ownership</th><th style={{ textAlign: 'right' }}>Odometer</th><th>Documents</th><th>Last GPS</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
              <tbody>
                {fVehicles.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : vehicles.length ? 'No vehicles match.' : 'No vehicles yet — add your fleet to start.'}</td></tr>}
                {slice(fVehicles).map(v => (
                  <tr key={v.id} style={{ cursor: canWrite ? 'pointer' : undefined }} onClick={() => canWrite && openVehicle(v)}>
                    <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{v.regNo}</span><span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{v.name || '—'}</span></div></td>
                    <td style={{ fontSize: '0.8rem' }}>{v.type}<div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{v.seats} seats · {v.fuelType}</div></td>
                    <td style={{ fontSize: '0.8rem' }}>{v.ownership}{v.ownerName && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{v.ownerName}</div>}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{v.odometer.toLocaleString('en-IN')} km</td>
                    <td>
                      <ExpiryChip label="Insurance" date={v.insuranceExpiry}/><ExpiryChip label="Permit" date={v.permitExpiry}/>
                      <ExpiryChip label="FC" date={v.fitnessExpiry}/><ExpiryChip label="PUC" date={v.pucExpiry}/>
                      {[v.insuranceExpiry, v.permitExpiry, v.fitnessExpiry, v.pucExpiry].every(d => { const n = daysLeft(d); return n == null || n > 30 }) && <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>OK</span>}
                    </td>
                    <td style={{ fontSize: '0.75rem', color: '#64748b' }}>{v.lastSeen ? `${ago(v.lastSeen)} · ${v.lastSource}` : '—'}</td>
                    <td style={{ textAlign: 'center' }}><Badge s={v.status}/></td>
                    <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                      {canWrite && <button className="coa-btn-edit" title="Edit" onClick={() => openVehicle(v)}><Pencil size={13}/></button>}
                      {canWrite && <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="GPS device setup" onClick={() => void openKey('vehicle', v.id, v.regNo)}><Satellite size={13}/></button>}
                      {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete({ kind: 'vehicle', id: v.id, name: v.regNo })}><Trash2 size={13}/></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </>)}

            {tab === 'drivers' && (<>
              <thead><tr><th>Name · Phone</th><th>Licence</th><th>Vehicle</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
              <tbody>
                {fDrivers.length === 0 && <tr><td colSpan={5} className="coa-empty-row">{loading ? 'Loading…' : drivers.length ? 'No drivers match.' : 'No drivers yet.'}</td></tr>}
                {slice(fDrivers).map(d => (
                  <tr key={d.id} style={{ cursor: canWrite ? 'pointer' : undefined }} onClick={() => canWrite && openDriver(d)}>
                    <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span style={{ fontWeight: 600 }}>{d.name}</span><span style={{ fontSize: '0.76rem', color: '#64748b' }}>{d.phone || '—'}</span></div></td>
                    <td style={{ fontSize: '0.8rem' }}>{d.licenseNo || '—'}<div><ExpiryChip label="Licence" date={d.licenseExpiry}/>{d.licenseExpiry && (daysLeft(d.licenseExpiry) ?? 99) > 30 && <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>till {fmtDate(d.licenseExpiry)}</span>}</div></td>
                    <td>{vehicleById(d.vehicleId) ? <span className="coa-code">{vehicleById(d.vehicleId)!.regNo}</span> : <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                    <td style={{ textAlign: 'center' }}><Badge s={d.status}/></td>
                    <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                      {canWrite && <button className="coa-btn-edit" title="Edit" onClick={() => openDriver(d)}><Pencil size={13}/></button>}
                      {canWrite && <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Tracking link for the driver's phone" onClick={() => void openKey('driver', d.id, d.name)}><Link2 size={13}/></button>}
                      {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setConfirmDelete({ kind: 'driver', id: d.id, name: d.name })}><Trash2 size={13}/></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </>)}

            {tab === 'trips' && (<>
              <thead><tr><th>Trip · Customer</th><th>Vehicle · Driver</th><th>Route</th><th>Schedule</th><th style={{ textAlign: 'right' }}>Distance</th><th style={{ textAlign: 'center' }}>Status</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
              <tbody>
                {fTrips.length === 0 && <tr><td colSpan={7} className="coa-empty-row">{loading ? 'Loading…' : trips.length ? 'No trips match.' : 'No trips yet — schedule the first one.'}</td></tr>}
                {slice(fTrips).map(t => {
                  const odoKm = t.endOdometer != null && t.startOdometer != null ? t.endOdometer - t.startOdometer : null
                  return (
                    <tr key={t.id} style={{ cursor: 'pointer' }} onClick={() => void openTripMap(t)}>
                      <td><div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}><span className="coa-code">{t.tripNo}</span><span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{t.customerName || '—'}</span></div></td>
                      <td style={{ fontSize: '0.8rem' }}>{t.vehicleReg ?? '—'}<div style={{ fontSize: '0.74rem', color: '#64748b' }}>{t.driverName ?? 'No driver'}</div></td>
                      <td style={{ fontSize: '0.8rem', maxWidth: 260 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.pickup} → {t.dropoff || '…'}</div>{t.stops?.length ? <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{t.stops.length} stop{t.stops.length > 1 ? 's' : ''}</div> : null}</td>
                      <td style={{ fontSize: '0.78rem', color: '#475569' }}>{t.status === 'Scheduled' ? fmtDateTime(t.scheduledAt) : `${fmtDateTime(t.startedAt)}${t.endedAt ? ` – ${new Date(t.endedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}`}</td>
                      <td style={{ textAlign: 'right', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}>{odoKm != null ? `${odoKm} km` : Number(t.gpsKm) ? `${Number(t.gpsKm).toFixed(1)} km` : '—'}{Number(t.gpsKm) > 0 && odoKm != null && <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>GPS {Number(t.gpsKm).toFixed(1)}</div>}</td>
                      <td style={{ textAlign: 'center' }}><Badge s={t.status}/></td>
                      <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                        <button className="coa-btn-edit" style={{ color: '#0891b2' }} title="Route map" onClick={() => void openTripMap(t)}><MapPinned size={13}/></button>
                        {canWrite && t.status === 'Scheduled' && <button className="coa-btn-edit" title="Edit" onClick={() => openTrip(t)}><Pencil size={13}/></button>}
                        {canWrite && t.status === 'Scheduled' && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Start trip" onClick={() => setTripAction({ trip: t, kind: 'start', value: String(vehicleById(t.vehicleId)?.odometer ?? '') })}><Play size={13}/></button>}
                        {canWrite && t.status === 'Started' && <button className="coa-btn-edit" style={{ color: '#16a34a' }} title="Complete trip" onClick={() => setTripAction({ trip: t, kind: 'complete', value: '' })}><CheckCircle2 size={13}/></button>}
                        {canWrite && (t.status === 'Scheduled' || t.status === 'Started') && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Cancel trip" onClick={() => setTripAction({ trip: t, kind: 'cancel', value: '' })}><Ban size={13}/></button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </>)}
          </table>
        </div>

        <div className="coa-pagination">
          <span className="coa-pagination-info">Page {page} of {totalPages} · {rows.length} {tab === 'vehicles' ? 'vehicle' : tab === 'drivers' ? 'driver' : 'trip'}{rows.length !== 1 ? 's' : ''}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, i) => n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>)}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      </>)}

      {/* ── Add / edit modal ───────────────────────────────────────────── */}
      {formBody && (
        <div className="coa-modal-overlay" onClick={closeForm}>
          <div className="coa-modal" style={{ width: tForm ? 'min(860px,95vw)' : 'min(760px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{formTitle}</h4>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button className="coa-modal-close" title="Expand" onClick={() => setFull(true)}><Maximize2 size={14}/></button>
                <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
              </div>
            </div>
            <div className="coa-modal-body">{formBody}</div>
            {formFooter}
          </div>
        </div>
      )}

      {/* ── Trip start / complete / cancel ─────────────────────────────── */}
      {tripAction && (
        <div className="coa-modal-overlay" onClick={() => !saving && setTripAction(null)}>
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{tripAction.kind === 'start' ? 'Start' : tripAction.kind === 'complete' ? 'Complete' : 'Cancel'} Trip {tripAction.trip.tripNo}</h4>
              <button className="coa-modal-close" onClick={() => setTripAction(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.84rem', color: '#475569', marginTop: 0 }}>
                {tripAction.trip.vehicleReg} · {tripAction.trip.pickup} → {tripAction.trip.dropoff || '…'}
                {tripAction.kind === 'complete' && Number(tripAction.trip.gpsKm) > 0 && <><br/>GPS distance so far: <b>{Number(tripAction.trip.gpsKm).toFixed(1)} km</b></>}
              </p>
              <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr' }}>
                <label className="coa-form-full">
                  {tripAction.kind === 'cancel' ? <>Reason <span className="req">*</span></> : tripAction.kind === 'start' ? 'Start odometer (km)' : 'End odometer (km)'}
                  <input autoFocus type={tripAction.kind === 'cancel' ? 'text' : 'number'} value={tripAction.value}
                    placeholder={tripAction.kind === 'complete' ? `Blank = start ${tripAction.trip.startOdometer ?? ''} + GPS km` : tripAction.kind === 'cancel' ? 'e.g. Customer cancelled' : ''}
                    onChange={e => setTripAction({ ...tripAction, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void runTripAction() }}/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setTripAction(null)} disabled={saving}>Back</button>
              <button className={tripAction.kind === 'cancel' ? 'coa-btn-danger' : 'coa-btn-primary'} onClick={() => void runTripAction()} disabled={saving}>
                {saving ? 'Saving…' : tripAction.kind === 'start' ? 'Start Trip' : tripAction.kind === 'complete' ? 'Complete Trip' : 'Cancel Trip'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Trip route map ─────────────────────────────────────────────── */}
      {mapTrip && (() => {
        const t = mapTrip.trip
        const stops: MapStop[] = (t.stops ?? []).filter(s => s.lat != null && s.lng != null).map(s => ({ name: s.name, lat: s.lat!, lng: s.lng! }))
        return (
          <div className="coa-modal-overlay" onClick={() => setMapTrip(null)}>
            <div className="coa-modal" style={{ width: 'min(900px,96vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">Trip {t.tripNo} · {t.pickup} → {t.dropoff || '…'}</h4>
                <button className="coa-modal-close" onClick={() => setMapTrip(null)}><X size={15}/></button>
              </div>
              <div className="coa-modal-body">
                <div className="coa-form-grid fleet-trip-meta" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
                  <div><span>Status</span><b><Badge s={t.status}/></b></div>
                  <div><span>Vehicle · Driver</span><b>{t.vehicleReg ?? '—'} · {t.driverName ?? '—'}</b></div>
                  <div><span>Customer</span><b>{t.customerName || '—'} {t.customerPhone}</b></div>
                  <div><span>Distance</span><b>{t.endOdometer != null && t.startOdometer != null ? `${t.endOdometer - t.startOdometer} km (odometer) · ` : ''}{Number(t.gpsKm).toFixed(1)} km GPS</b></div>
                </div>
                <div style={{ marginTop: '0.75rem', borderRadius: 8, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                  <FleetMap path={mapTrip.path} stops={stops} height={420} fitKey={t.id}/>
                </div>
                {mapTrip.path.length === 0 && <p style={{ fontSize: '0.78rem', color: '#94a3b8', margin: '0.5rem 0 0' }}>No GPS points for this trip yet{stops.length ? ' — showing the planned stops.' : '.'}</p>}
                {t.notes && <p style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'pre-line' }}>{t.notes}</p>}
              </div>
              <div className="coa-modal-footer"><button className="coa-btn-outline" onClick={() => setMapTrip(null)}>Close</button></div>
            </div>
          </div>
        )
      })()}

      {/* ── Tracking key: driver link / GPS device ─────────────────────── */}
      {keyView && (() => {
        const link = `${window.location.origin}/track/${keyView.key}`
        const osmand = `${API_BASE.replace(/\/+$/, '')}/track/osmand`
        return (
          <div className="coa-modal-overlay" onClick={() => setKeyView(null)}>
            <div className="coa-modal" style={{ width: 'min(620px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{keyView.kind === 'driver' ? `Tracking link · ${keyView.name}` : `GPS device · ${keyView.name}`}</h4>
                <button className="coa-modal-close" onClick={() => setKeyView(null)}><X size={15}/></button>
              </div>
              <div className="coa-modal-body fleet-key">
                {keyView.kind === 'driver' && (<>
                  <h5>Option 1 — Browser link (simplest)</h5>
                  <p>Send this link to the driver. They open it on their phone, see their trips, start / complete them and share location while the page is open.</p>
                  <div className="fleet-key-row"><code>{link}</code>
                    <button className="coa-btn-outline" onClick={() => copy(link, 'Link')}><Copy size={13}/> Copy</button>
                    <a className="coa-btn-outline" href={`https://wa.me/?text=${encodeURIComponent(`Your trip tracking link: ${link}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
                  </div>
                </>)}
                <h5>{keyView.kind === 'driver' ? 'Option 2 — Traccar Client app (tracks with the screen off)' : 'Traccar server / GPS tracker (OsmAnd protocol)'}</h5>
                <p>{keyView.kind === 'driver'
                  ? 'Install the free “Traccar Client” app on the driver’s phone and set:'
                  : 'In your Traccar server, forward positions with the OsmAnd protocol (or set a phone app / tracker that supports it) using:'}</p>
                <div className="fleet-key-row"><span>Server URL</span><code>{osmand}</code><button className="coa-btn-outline" onClick={() => copy(osmand, 'Server URL')}><Copy size={13}/></button></div>
                <div className="fleet-key-row"><span>Device identifier</span><code>{keyView.key}</code><button className="coa-btn-outline" onClick={() => copy(keyView.key, 'Device identifier')}><Copy size={13}/></button></div>
                <p className="fleet-key-note">Keep this private — anyone with it can send locations for {keyView.name}. Making a new key stops the old one immediately.</p>
              </div>
              <div className="coa-modal-footer">
                <button className="coa-btn-outline" style={{ marginRight: 'auto', color: '#dc2626', borderColor: '#fca5a5' }} onClick={() => void openKey(keyView.kind, keyView.id, keyView.name, true)}><RefreshCw size={13}/> New Key</button>
                <button className="coa-btn-outline" onClick={() => setKeyView(null)}>Close</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Delete confirm ─────────────────────────────────────────────── */}
      {confirmDelete && (
        <div className="coa-modal-overlay" onClick={() => setConfirmDelete(null)}>
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete {confirmDelete.kind === 'vehicle' ? 'Vehicle' : 'Driver'}</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body"><p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.name}</strong>? This cannot be undone. Vehicles and drivers with trips can only be set to Inactive.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => void doDelete()}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
