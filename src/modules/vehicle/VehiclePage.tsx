import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Truck, Fuel, MapPin, Activity } from 'lucide-react'
import type { Vehicle, FuelLog, Trip, VehicleStatus } from '../../types'
import { localToday } from '../../services/dates'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_VEHICLES: Vehicle[] = [
  { id: 1, reg: 'MH-12-AB-1234', make: 'Tata',     model: 'Ace',      year: 2021, status: 'Active',          driver: 'Ramesh K',  lastService: '2026-01-15', nextService: '2026-07-15', tenantId: 1 },
  { id: 2, reg: 'MH-12-CD-5678', make: 'Mahindra',  model: 'Bolero',   year: 2019, status: 'In Service',      driver: 'Vijay S',   lastService: '2026-02-10', nextService: '2026-08-10', tenantId: 1 },
  { id: 3, reg: 'MH-12-EF-9012', make: 'Toyota',    model: 'Innova',   year: 2022, status: 'Active',          driver: 'Sunil P',   lastService: '2026-03-01', nextService: '2026-09-01', tenantId: 1 },
  { id: 4, reg: 'MH-12-GH-3456', make: 'Ashok Leyland', model: 'Dost', year: 2020, status: 'Out of Service', driver: 'Mohan R',   lastService: '2025-12-20', nextService: '2026-06-20', tenantId: 1 },
  { id: 5, reg: 'MH-12-IJ-7890', make: 'Force',     model: 'Traveller',year: 2023, status: 'Active',          driver: 'Dinesh T',  lastService: '2026-04-01', nextService: '2026-10-01', tenantId: 1 },
]

const SEED_FUEL: FuelLog[] = [
  { id: 1, vehicleId: 1, vehicleReg: 'MH-12-AB-1234', date: '2026-04-10', litres: 40,  cost: 4200,  odometer: 12450, tenantId: 1 },
  { id: 2, vehicleId: 2, vehicleReg: 'MH-12-CD-5678', date: '2026-04-12', litres: 55,  cost: 5775,  odometer: 28900, tenantId: 1 },
  { id: 3, vehicleId: 3, vehicleReg: 'MH-12-EF-9012', date: '2026-04-15', litres: 35,  cost: 3675,  odometer: 8500,  tenantId: 1 },
  { id: 4, vehicleId: 5, vehicleReg: 'MH-12-IJ-7890', date: '2026-04-18', litres: 60,  cost: 6300,  odometer: 5200,  tenantId: 1 },
  { id: 5, vehicleId: 1, vehicleReg: 'MH-12-AB-1234', date: '2026-04-21', litres: 42,  cost: 4410,  odometer: 12890, tenantId: 1 },
]

const SEED_TRIPS: Trip[] = [
  { id: 1, vehicleId: 1, vehicleReg: 'MH-12-AB-1234', driver: 'Ramesh K',  from: 'Pune Warehouse', to: 'Mumbai Hub',     date: '2026-04-10', km: 148, purpose: 'Delivery',     tenantId: 1 },
  { id: 2, vehicleId: 3, vehicleReg: 'MH-12-EF-9012', driver: 'Sunil P',   from: 'Office',         to: 'Client Site A', date: '2026-04-11', km: 32,  purpose: 'Client Visit',  tenantId: 1 },
  { id: 3, vehicleId: 2, vehicleReg: 'MH-12-CD-5678', driver: 'Vijay S',   from: 'Depot',          to: 'Nashik',        date: '2026-04-14', km: 213, purpose: 'Collection',    tenantId: 1 },
  { id: 4, vehicleId: 5, vehicleReg: 'MH-12-IJ-7890', driver: 'Dinesh T',  from: 'Office',         to: 'Airport',       date: '2026-04-17', km: 28,  purpose: 'Staff Transfer', tenantId: 1 },
  { id: 5, vehicleId: 1, vehicleReg: 'MH-12-AB-1234', driver: 'Ramesh K',  from: 'Mumbai Hub',     to: 'Pune Warehouse',date: '2026-04-21', km: 148, purpose: 'Return Trip',   tenantId: 1 },
]

const VEHICLE_STATUSES: VehicleStatus[] = ['Active', 'In Service', 'Out of Service']
const STATUS_COLORS: Record<VehicleStatus, string> = {
  Active: '#22c55e', 'In Service': '#f59e0b', 'Out of Service': '#ef4444',
}

type Tab = 'fleet' | 'fuel' | 'trips'
let _id = 300
const nextId = () => ++_id

const blankVehicle = (tenantId: number): Omit<Vehicle, 'id'> => ({ reg: '', make: '', model: '', year: 2024, status: 'Active', driver: '', lastService: '', nextService: '', tenantId })
const blankFuel    = (tenantId: number): Omit<FuelLog, 'id'> => ({ vehicleId: 0, vehicleReg: '', date: localToday(), litres: 0, cost: 0, odometer: 0, tenantId })
const blankTrip    = (tenantId: number): Omit<Trip, 'id'>    => ({ vehicleId: 0, vehicleReg: '', driver: '', from: '', to: '', date: localToday(), km: 0, purpose: '', tenantId })

export default function VehiclePage({ canWrite, tenantId, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('fleet')
  const [vehicles, setVehicles] = useState<Vehicle[]>(SEED_VEHICLES)
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>(SEED_FUEL)
  const [trips, setTrips] = useState<Trip[]>(SEED_TRIPS)
  const [search, setSearch] = useState('')

  const [vehicleModal, setVehicleModal] = useState<{ open: boolean; item: Omit<Vehicle, 'id'> & { id?: number } } | null>(null)
  const [fuelModal,    setFuelModal]    = useState<{ open: boolean; item: Omit<FuelLog, 'id'> & { id?: number } } | null>(null)
  const [tripModal,    setTripModal]    = useState<{ open: boolean; item: Omit<Trip, 'id'>    & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const totalVehicles = vehicles.length
  const active        = vehicles.filter(v => v.status === 'Active').length
  const inService     = vehicles.filter(v => v.status === 'In Service').length
  const totalKms      = trips.reduce((s, t) => s + t.km, 0)

  function saveVehicle(item: NonNullable<typeof vehicleModal>['item']) {
    if (!item.reg.trim()) { onError('Registration is required.'); return }
    if (item.id) {
      setVehicles(p => p.map(v => v.id === item.id ? { ...item, id: item.id! } : v))
      onSuccess('Vehicle updated.')
    } else {
      setVehicles(p => [...p, { ...item, id: nextId() }])
      onSuccess('Vehicle added.')
    }
    setVehicleModal(null)
  }

  function saveFuel(item: NonNullable<typeof fuelModal>['item']) {
    if (!item.vehicleReg.trim()) { onError('Vehicle registration is required.'); return }
    if (item.id) {
      setFuelLogs(p => p.map(f => f.id === item.id ? { ...item, id: item.id! } : f))
      onSuccess('Fuel log updated.')
    } else {
      setFuelLogs(p => [...p, { ...item, id: nextId() }])
      onSuccess('Fuel log added.')
    }
    setFuelModal(null)
  }

  function saveTrip(item: NonNullable<typeof tripModal>['item']) {
    if (!item.vehicleReg.trim()) { onError('Vehicle registration is required.'); return }
    if (item.id) {
      setTrips(p => p.map(t => t.id === item.id ? { ...item, id: item.id! } : t))
      onSuccess('Trip updated.')
    } else {
      setTrips(p => [...p, { ...item, id: nextId() }])
      onSuccess('Trip logged.')
    }
    setTripModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'fleet') { setVehicles(p => p.filter(v => v.id !== id)); onSuccess('Vehicle removed.') }
    if (type === 'fuel')  { setFuelLogs(p => p.filter(f => f.id !== id)); onSuccess('Fuel log deleted.') }
    if (type === 'trips') { setTrips(p => p.filter(t => t.id !== id));    onSuccess('Trip deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredVehicles = vehicles.filter(v => !q || v.reg.toLowerCase().includes(q) || v.make.toLowerCase().includes(q) || v.driver.toLowerCase().includes(q))
  const filteredFuel     = fuelLogs.filter(f => !q || f.vehicleReg.toLowerCase().includes(q))
  const filteredTrips    = trips.filter(t => !q || t.vehicleReg.toLowerCase().includes(q) || t.driver.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'fleet', label: '🚚 Fleet' },
    { key: 'fuel',  label: '⛽ Fuel Logs' },
    { key: 'trips', label: '🗺️ Trips' },
  ]

  return (
    <div className="module-card vehicle-shell">
      <div className="vehicle-kpi-row">
        <div className="vehicle-kpi"><div className="vehicle-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Truck size={16}/></div><div><div className="vehicle-kpi-val">{totalVehicles}</div><div className="vehicle-kpi-lbl">Total Vehicles</div></div></div>
        <div className="vehicle-kpi"><div className="vehicle-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><Activity size={16}/></div><div><div className="vehicle-kpi-val">{active}</div><div className="vehicle-kpi-lbl">Active</div></div></div>
        <div className="vehicle-kpi"><div className="vehicle-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><Fuel size={16}/></div><div><div className="vehicle-kpi-val">{inService}</div><div className="vehicle-kpi-lbl">In Service</div></div></div>
        <div className="vehicle-kpi"><div className="vehicle-kpi-icon" style={{ background: '#f3e8ff', color: '#8b5cf6' }}><MapPin size={16}/></div><div><div className="vehicle-kpi-val">{totalKms.toLocaleString()}</div><div className="vehicle-kpi-lbl">Total KMs</div></div></div>
      </div>

      <div className="vehicle-toolbar">
        <div className="vehicle-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`vehicle-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="vehicle-toolbar-right">
          <div className="vehicle-search">
            <Search size={13} className="vehicle-si"/>
            <input className="vehicle-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="vehicle-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="vehicle-add-btn" onClick={() => {
              if (tab === 'fleet') setVehicleModal({ open: true, item: blankVehicle(tenantId) })
              if (tab === 'fuel')  setFuelModal({ open: true, item: blankFuel(tenantId) })
              if (tab === 'trips') setTripModal({ open: true, item: blankTrip(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'fleet' ? 'Vehicle' : tab === 'fuel' ? 'Fuel Log' : 'Trip'}
            </button>
          )}
        </div>
      </div>

      {tab === 'fleet' && (
        <div className="vehicle-table-wrap">
          <table className="vehicle-table">
            <thead><tr><th>Reg No</th><th>Make/Model</th><th>Year</th><th>Driver</th><th>Status</th><th>Next Service</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredVehicles.map(v => (
                <tr key={v.id}>
                  <td><strong>{v.reg}</strong></td>
                  <td>{v.make} {v.model}</td>
                  <td>{v.year}</td>
                  <td>{v.driver}</td>
                  <td><span className="vehicle-badge" style={{ background: STATUS_COLORS[v.status] + '20', color: STATUS_COLORS[v.status] }}>{v.status}</span></td>
                  <td>{v.nextService}</td>
                  {canWrite && (
                    <td className="vehicle-row-actions">
                      <button className="vehicle-icon-btn" onClick={() => setVehicleModal({ open: true, item: { ...v } })}><Pencil size={12}/></button>
                      <button className="vehicle-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'fleet', id: v.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredVehicles.length === 0 && <tr><td colSpan={7} className="vehicle-empty">No vehicles found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'fuel' && (
        <div className="vehicle-table-wrap">
          <table className="vehicle-table">
            <thead><tr><th>Vehicle</th><th>Date</th><th>Litres</th><th>Cost</th><th>Odometer</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredFuel.map(f => (
                <tr key={f.id}>
                  <td><strong>{f.vehicleReg}</strong></td>
                  <td>{f.date}</td>
                  <td>{f.litres}</td>
                  <td>{f.cost.toLocaleString('en-IN')}</td>
                  <td>{f.odometer.toLocaleString()}</td>
                  {canWrite && (
                    <td className="vehicle-row-actions">
                      <button className="vehicle-icon-btn" onClick={() => setFuelModal({ open: true, item: { ...f } })}><Pencil size={12}/></button>
                      <button className="vehicle-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'fuel', id: f.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredFuel.length === 0 && <tr><td colSpan={6} className="vehicle-empty">No fuel logs found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'trips' && (
        <div className="vehicle-table-wrap">
          <table className="vehicle-table">
            <thead><tr><th>Vehicle</th><th>Driver</th><th>From → To</th><th>Date</th><th>KM</th><th>Purpose</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredTrips.map(t => (
                <tr key={t.id}>
                  <td><strong>{t.vehicleReg}</strong></td>
                  <td>{t.driver}</td>
                  <td>{t.from} → {t.to}</td>
                  <td>{t.date}</td>
                  <td>{t.km}</td>
                  <td>{t.purpose}</td>
                  {canWrite && (
                    <td className="vehicle-row-actions">
                      <button className="vehicle-icon-btn" onClick={() => setTripModal({ open: true, item: { ...t } })}><Pencil size={12}/></button>
                      <button className="vehicle-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'trips', id: t.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredTrips.length === 0 && <tr><td colSpan={7} className="vehicle-empty">No trips found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {vehicleModal?.open && (
        <div className="vehicle-overlay" onClick={e => { if (e.target === e.currentTarget) setVehicleModal(null) }}>
          <div className="vehicle-modal">
            <div className="vehicle-modal-hd"><span>{vehicleModal.item.id ? 'Edit Vehicle' : 'New Vehicle'}</span><button className="coa-modal-close" onClick={() => setVehicleModal(null)}><X size={15}/></button></div>
            <div className="vehicle-modal-body">
              <div className="vehicle-form-grid">
                <label>Reg No *<input className="vehicle-input" value={vehicleModal.item.reg} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, reg: e.target.value } })} /></label>
                <label>Make<input className="vehicle-input" value={vehicleModal.item.make} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, make: e.target.value } })} /></label>
                <label>Model<input className="vehicle-input" value={vehicleModal.item.model} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, model: e.target.value } })} /></label>
                <label>Year<input className="vehicle-input" type="number" value={vehicleModal.item.year} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, year: parseInt(e.target.value) || 2024 } })} /></label>
                <label>Driver<input className="vehicle-input" value={vehicleModal.item.driver} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, driver: e.target.value } })} /></label>
                <label>Status
                  <select className="vehicle-input" value={vehicleModal.item.status} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, status: e.target.value as VehicleStatus } })}>
                    {VEHICLE_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Last Service<input className="vehicle-input" type="date" value={vehicleModal.item.lastService} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, lastService: e.target.value } })} /></label>
                <label>Next Service<input className="vehicle-input" type="date" value={vehicleModal.item.nextService} onChange={e => setVehicleModal(p => p && { ...p, item: { ...p.item, nextService: e.target.value } })} /></label>
              </div>
            </div>
            <div className="vehicle-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setVehicleModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveVehicle(vehicleModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {fuelModal?.open && (
        <div className="vehicle-overlay" onClick={e => { if (e.target === e.currentTarget) setFuelModal(null) }}>
          <div className="vehicle-modal">
            <div className="vehicle-modal-hd"><span>{fuelModal.item.id ? 'Edit Fuel Log' : 'New Fuel Log'}</span><button className="coa-modal-close" onClick={() => setFuelModal(null)}><X size={15}/></button></div>
            <div className="vehicle-modal-body">
              <div className="vehicle-form-grid">
                <label>Vehicle Reg *<input className="vehicle-input" value={fuelModal.item.vehicleReg} onChange={e => setFuelModal(p => p && { ...p, item: { ...p.item, vehicleReg: e.target.value } })} /></label>
                <label>Date<input className="vehicle-input" type="date" value={fuelModal.item.date} onChange={e => setFuelModal(p => p && { ...p, item: { ...p.item, date: e.target.value } })} /></label>
                <label>Litres<input className="vehicle-input" type="number" min={0} value={fuelModal.item.litres} onChange={e => setFuelModal(p => p && { ...p, item: { ...p.item, litres: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Cost<input className="vehicle-input" type="number" min={0} value={fuelModal.item.cost} onChange={e => setFuelModal(p => p && { ...p, item: { ...p.item, cost: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Odometer<input className="vehicle-input" type="number" min={0} value={fuelModal.item.odometer} onChange={e => setFuelModal(p => p && { ...p, item: { ...p.item, odometer: parseInt(e.target.value) || 0 } })} /></label>
              </div>
            </div>
            <div className="vehicle-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setFuelModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveFuel(fuelModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {tripModal?.open && (
        <div className="vehicle-overlay" onClick={e => { if (e.target === e.currentTarget) setTripModal(null) }}>
          <div className="vehicle-modal">
            <div className="vehicle-modal-hd"><span>{tripModal.item.id ? 'Edit Trip' : 'Log Trip'}</span><button className="coa-modal-close" onClick={() => setTripModal(null)}><X size={15}/></button></div>
            <div className="vehicle-modal-body">
              <div className="vehicle-form-grid">
                <label>Vehicle Reg *<input className="vehicle-input" value={tripModal.item.vehicleReg} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, vehicleReg: e.target.value } })} /></label>
                <label>Driver<input className="vehicle-input" value={tripModal.item.driver} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, driver: e.target.value } })} /></label>
                <label>From<input className="vehicle-input" value={tripModal.item.from} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, from: e.target.value } })} /></label>
                <label>To<input className="vehicle-input" value={tripModal.item.to} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, to: e.target.value } })} /></label>
                <label>Date<input className="vehicle-input" type="date" value={tripModal.item.date} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, date: e.target.value } })} /></label>
                <label>KM<input className="vehicle-input" type="number" min={0} value={tripModal.item.km} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, km: parseInt(e.target.value) || 0 } })} /></label>
                <label className="vehicle-form-full">Purpose<input className="vehicle-input" value={tripModal.item.purpose} onChange={e => setTripModal(p => p && { ...p, item: { ...p.item, purpose: e.target.value } })} /></label>
              </div>
            </div>
            <div className="vehicle-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setTripModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveTrip(tripModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="vehicle-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="vehicle-modal vehicle-modal-sm">
            <div className="vehicle-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="vehicle-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this record?</p></div>
            <div className="vehicle-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="vehicle-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
