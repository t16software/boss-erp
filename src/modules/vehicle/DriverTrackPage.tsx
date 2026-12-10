/**
 * Driver's tracking page — /track/<key>, opened on the driver's phone from the private link
 * (no sign-in). Shows today's trips, lets the driver start / complete them, and shares the
 * phone's GPS with the office while "Share my location" is on and this page stays open.
 * For tracking with the screen off, drivers use the Traccar Client app instead (same key).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MapPin, Play, CheckCircle2, Phone, Navigation, AlertTriangle, Loader2 } from 'lucide-react'
import { api } from '../../services/api'

type Trip = {
  id: number; tripNo: string; status: 'Scheduled' | 'Started'; pickup: string; dropoff: string; customerName: string; customerPhone: string
  scheduledAt: string | null; startedAt: string | null; startOdometer: number | null; gpsKm: number; vehicleReg: string | null; vehicleOdometer: number | null
}
type Me = { driver: { id: number; name: string; vehicleReg: string | null; vehicleName: string | null; orgName: string }; trips: Trip[] }

const SEND_EVERY_MS = 20_000
const time = (d: string | null) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const mapsLink = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`

export default function DriverTrackPage({ trackKey }: { trackKey: string }) {
  const [me, setMe]         = useState<Me | null>(null)
  const [error, setError]   = useState('')
  const [busy, setBusy]     = useState<number | null>(null)
  const [sharing, setSharing] = useState(false)
  const [gps, setGps]       = useState<{ lat: number; lng: number; accuracy: number; sentAt: Date | null } | null>(null)
  const [gpsError, setGpsError] = useState('')
  const watchId = useRef<number | null>(null)
  const lastSent = useRef(0)
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null)

  const load = useCallback(() => {
    api.get<Me>(`/track/me?key=${encodeURIComponent(trackKey)}`)
      .then(r => { setMe(r); setError('') })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not open your trips'))
  }, [trackKey])
  useEffect(() => { load(); const id = setInterval(load, 60_000); return () => clearInterval(id) }, [load])
  useEffect(() => { document.title = 'Driver · Trip tracking' }, [])

  const stopSharing = useCallback(() => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current)
    watchId.current = null
    void wakeLock.current?.release().catch(() => {}); wakeLock.current = null
    setSharing(false)
  }, [])
  useEffect(() => stopSharing, [stopSharing])

  const startSharing = async () => {
    if (!('geolocation' in navigator)) { setGpsError('This phone/browser has no GPS access.'); return }
    setGpsError('')
    // Keep the screen on while sharing (where the browser allows it)
    try { wakeLock.current = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null } catch { /* not supported */ }
    watchId.current = navigator.geolocation.watchPosition(pos => {
      const { latitude: lat, longitude: lng, accuracy, speed, heading } = pos.coords
      setGps(g => ({ lat, lng, accuracy, sentAt: g?.sentAt ?? null }))
      if (Date.now() - lastSent.current < SEND_EVERY_MS) return
      lastSent.current = Date.now()
      api.post('/track/ping', { key: trackKey, lat, lng, accuracy, heading, speed: speed != null ? speed * 3.6 : null })
        .then(() => setGps(g => g ? { ...g, sentAt: new Date() } : g))
        .catch(() => { /* network blip — the next fix retries */ })
    }, e => {
      setGpsError(e.code === e.PERMISSION_DENIED ? 'Location permission was denied. Allow location for this site in your browser settings.' : 'Waiting for GPS signal…')
      if (e.code === e.PERMISSION_DENIED) stopSharing()
    }, { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 })
    lastSent.current = 0
    setSharing(true)
  }

  const tripAction = async (t: Trip, kind: 'start' | 'complete') => {
    const label = kind === 'start' ? 'Start odometer (km) — leave blank to use the last reading' : 'End odometer (km) — leave blank to use GPS distance'
    const odo = window.prompt(label, kind === 'start' && t.vehicleOdometer != null ? String(t.vehicleOdometer) : '')
    if (odo === null) return
    setBusy(t.id)
    try {
      await api.post(`/track/trips/${t.id}/${kind}`, { key: trackKey, odometer: odo.trim() === '' ? null : Number(odo) })
      if (kind === 'start' && !sharing) void startSharing()
      if (kind === 'complete') stopSharing()
      load()
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not update the trip')
    } finally { setBusy(null) }
  }

  if (error) return (
    <div className="dt-page"><div className="dt-card dt-error"><AlertTriangle size={22}/><b>Link not valid</b><span>{error}</span></div></div>
  )
  if (!me) return <div className="dt-page"><div className="dt-card dt-center"><Loader2 size={22} className="dt-spin"/> Loading your trips…</div></div>

  const running = me.trips.find(t => t.status === 'Started')
  return (
    <div className="dt-page">
      <header className="dt-head">
        <span className="dt-org">{me.driver.orgName}</span>
        <b>{me.driver.name}</b>
        <span>{me.driver.vehicleReg ? `${me.driver.vehicleReg}${me.driver.vehicleName ? ` · ${me.driver.vehicleName}` : ''}` : 'No vehicle assigned'}</span>
      </header>

      <section className={`dt-card dt-share${sharing ? ' on' : ''}`}>
        <div className="dt-share-row">
          <span className="dt-share-icon"><Navigation size={20}/></span>
          <span className="dt-share-text">
            <b>{sharing ? 'Sharing your location' : 'Location sharing is off'}</b>
            <small>{sharing
              ? gps ? `Accuracy ±${Math.round(gps.accuracy)} m · ${gps.sentAt ? `sent ${gps.sentAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'sending…'}` : 'Getting GPS fix…'
              : running ? 'Turn on so the office can follow this trip.' : 'Turn on when you start driving.'}</small>
          </span>
          <button type="button" className={`dt-toggle${sharing ? ' on' : ''}`} onClick={() => (sharing ? stopSharing() : void startSharing())} aria-pressed={sharing}>
            <span/>
          </button>
        </div>
        {gpsError && <p className="dt-warn">{gpsError}</p>}
        {sharing && <p className="dt-hint">Keep this page open. For tracking with the screen off, use the Traccar Client app (ask the office).</p>}
      </section>

      <h3 className="dt-title">Your trips</h3>
      {me.trips.length === 0 && <div className="dt-card dt-center" style={{ color: '#64748b' }}>No trips for you right now.</div>}
      {me.trips.map(t => (
        <section key={t.id} className={`dt-card dt-trip${t.status === 'Started' ? ' running' : ''}`}>
          <div className="dt-trip-top">
            <b>{t.tripNo}</b>
            <span className={`dt-badge ${t.status === 'Started' ? 'run' : ''}`}>{t.status === 'Started' ? 'Running' : 'Scheduled'}</span>
            <span className="dt-when">{t.status === 'Started' ? `since ${time(t.startedAt)}` : time(t.scheduledAt)}</span>
          </div>
          <a className="dt-place" href={mapsLink(t.pickup)} target="_blank" rel="noreferrer"><MapPin size={14}/><span><small>Pickup</small>{t.pickup}</span></a>
          {t.dropoff && <a className="dt-place" href={mapsLink(t.dropoff)} target="_blank" rel="noreferrer"><MapPin size={14} color="#dc2626"/><span><small>Drop</small>{t.dropoff}</span></a>}
          {(t.customerName || t.customerPhone) && (
            <div className="dt-cust">
              <span>{t.customerName || 'Customer'}</span>
              {t.customerPhone && <a href={`tel:${t.customerPhone.replace(/\s+/g, '')}`}><Phone size={13}/> Call</a>}
            </div>
          )}
          {t.status === 'Started' && <div className="dt-km">GPS distance: <b>{Number(t.gpsKm).toFixed(1)} km</b></div>}
          <button type="button" className={`dt-btn${t.status === 'Started' ? ' done' : ''}`} disabled={busy === t.id || (t.status === 'Scheduled' && !!running)}
            onClick={() => void tripAction(t, t.status === 'Started' ? 'complete' : 'start')}>
            {busy === t.id ? <Loader2 size={16} className="dt-spin"/> : t.status === 'Started' ? <CheckCircle2 size={16}/> : <Play size={16}/>}
            {t.status === 'Started' ? 'Complete trip' : running ? 'Finish the running trip first' : 'Start trip'}
          </button>
        </section>
      ))}
      <p className="dt-foot">Powered by BOSS</p>
    </div>
  )
}
