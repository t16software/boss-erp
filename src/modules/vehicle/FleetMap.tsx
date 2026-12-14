/**
 * OpenStreetMap (Leaflet) for the fleet: vehicle markers, a trip's GPS trail and its planned stops.
 * Plain Leaflet in a React wrapper — markers are drawn as HTML (divIcon), so no image assets are needed.
 * Tiles: openstreetmap.org (free; for heavy production use, point TILE_URL at a tile provider).
 */
import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const INDIA: L.LatLngTuple = [20.59, 78.96]

export type MapVehicle = { id: number; label: string; lat: number; lng: number; colour: string; heading?: number | null; popup: string; selected?: boolean }
export type MapStop = { name: string; lat: number; lng: number }
export type MapZone = { name: string; lat: number; lng: number; radiusM: number; active?: boolean }

type Props = {
  vehicles?: MapVehicle[]
  path?: [number, number][]
  stops?: MapStop[]
  /** Geofence circles */
  zones?: MapZone[]
  /** A moving point (trip playback) */
  marker?: { lat: number; lng: number; label: string } | null
  height?: number | string
  onVehicleClick?: (id: number) => void
  /** Fit the view to the content whenever this value changes */
  fitKey?: string | number
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

function vehicleIcon(v: MapVehicle) {
  const arrow = v.heading != null ? `<span class="fm-arrow" style="transform:rotate(${Math.round(v.heading)}deg)">▲</span>` : ''
  return L.divIcon({
    className: 'fm-marker-wrap',
    html: `<div class="fm-marker${v.selected ? ' sel' : ''}" style="--c:${v.colour}">${arrow}<span class="fm-dot"></span><span class="fm-label">${esc(v.label)}</span></div>`,
    iconSize: [0, 0], iconAnchor: [0, 0],
  })
}
const stopIcon = (n: number) => L.divIcon({ className: 'fm-marker-wrap', html: `<div class="fm-stop">${n}</div>`, iconSize: [0, 0], iconAnchor: [0, 0] })

export default function FleetMap({ vehicles = [], path, stops = [], zones = [], marker = null, height = 460, onVehicleClick, fitKey }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const clickRef = useRef(onVehicleClick)
  clickRef.current = onVehicleClick

  useEffect(() => {
    if (!box.current || map.current) return
    const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(INDIA, 5)
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m)
    layer.current = L.layerGroup().addTo(m)
    map.current = m
    // The map is often created inside a tab or modal that was just laid out
    setTimeout(() => m.invalidateSize(), 50)
    return () => { m.remove(); map.current = null; layer.current = null }
  }, [])

  // Redraw content
  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    zones.forEach(z => L.circle([z.lat, z.lng], { radius: z.radiusM, color: z.active === false ? '#94a3b8' : '#d97706', weight: 2, fillOpacity: 0.08, dashArray: z.active === false ? '4 4' : undefined })
      .bindTooltip(esc(z.name)).addTo(g))
    if (path && path.length > 1) {
      L.polyline(path, { color: '#2f55e6', weight: 4, opacity: 0.85 }).addTo(g)
      L.circleMarker(path[0], { radius: 6, color: '#16a34a', fillColor: '#16a34a', fillOpacity: 1 }).bindTooltip('Start').addTo(g)
    }
    stops.forEach((s, i) => L.marker([s.lat, s.lng], { icon: stopIcon(i + 1) }).bindTooltip(esc(s.name || `Stop ${i + 1}`)).addTo(g))
    vehicles.forEach(v => {
      const mk = L.marker([v.lat, v.lng], { icon: vehicleIcon(v), zIndexOffset: v.selected ? 1000 : 0 }).bindPopup(v.popup).addTo(g)
      mk.on('click', () => clickRef.current?.(v.id))
    })
    if (marker) L.marker([marker.lat, marker.lng], { icon: vehicleIcon({ id: -1, label: marker.label, lat: marker.lat, lng: marker.lng, colour: '#2563eb', popup: '', selected: true }), zIndexOffset: 2000 }).addTo(g)
  }, [vehicles, path, stops, zones, marker])

  // Fit to what is shown
  useEffect(() => {
    const m = map.current
    if (!m) return
    const pts: L.LatLngTuple[] = [...vehicles.map(v => [v.lat, v.lng] as L.LatLngTuple), ...(path ?? []), ...stops.map(s => [s.lat, s.lng] as L.LatLngTuple), ...zones.map(z => [z.lat, z.lng] as L.LatLngTuple)]
    if (pts.length === 1) m.setView(pts[0], 14)
    else if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey])

  return <div ref={box} className="fm-map" style={{ height }}/>
}
