/**
 * The organisation's home-screen icon ("Add to Home Screen" / installed app): square PNGs drawn here
 * from its logo on white — or, without a logo, its initials on its brand colour — and kept with its
 * branding (PUT /tenants/me/branding). The server hands them out at /api/branding/icon/:size.png.
 */
import { api } from './api'
import type { Tenant } from '../types'

type IconTheme = { logoUrl?: string | null; logoText?: string; primaryColor?: string; appIconKey?: string }

/** What the icon is drawn from — a different key means the icon must be drawn again */
export function appIconKey(t: IconTheme, name: string): string {
  const src = t.logoUrl ? `L${t.logoUrl.length}:${t.logoUrl.slice(-48)}` : `T${initialsOf(t, name)}:${t.primaryColor ?? ''}`
  let h = 2166136261
  for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 16777619) }
  return `v2-${(h >>> 0).toString(36)}`
}

const initialsOf = (t: IconTheme, name: string) =>
  (t.logoText || name.split(/\s+/).map(w => w[0]).join('').slice(0, 2) || 'B').toUpperCase().slice(0, 3)

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = () => reject(new Error('The logo could not be read'))
  img.src = src
})

/** One square icon: the logo centred on white inside the area every phone keeps when it rounds icons */
async function drawIcon(size: number, t: IconTheme, name: string, logo: HTMLImageElement | null): Promise<string> {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  if (logo) {
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, size, size)
    const box = size * 0.68
    const scale = Math.min(box / logo.naturalWidth, box / logo.naturalHeight)
    const w = logo.naturalWidth * scale, h = logo.naturalHeight * scale
    g.imageSmoothingQuality = 'high'
    g.drawImage(logo, (size - w) / 2, (size - h) / 2, w, h)
  } else {
    const color = /^#[0-9a-f]{6}$/i.test(t.primaryColor ?? '') ? t.primaryColor! : '#2f55e6'
    const grad = g.createLinearGradient(0, 0, size, size)
    grad.addColorStop(0, color)
    grad.addColorStop(1, shade(color, -0.28))
    g.fillStyle = grad
    g.fillRect(0, 0, size, size)
    const text = initialsOf(t, name)
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `800 ${Math.round(size * (text.length > 2 ? 0.3 : 0.38))}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
    g.fillText(text, size / 2, size / 2 + size * 0.02)
  }
  return c.toDataURL('image/png')
}

/** Darker / lighter shade of a #rrggbb colour (amount −1…1) */
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)))
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map(v => ch(v).toString(16).padStart(2, '0')).join('')}`
}

/**
 * Make sure the organisation's home-screen icon matches its current logo / initials and colour;
 * draws and saves a new one when it doesn't. Admins only (the save needs branding rights).
 * Returns the updated organisation when a new icon was saved, else null.
 */
export async function ensureAppIcons(t: IconTheme, name: string): Promise<Tenant | null> {
  const key = appIconKey(t, name)
  if (t.appIconKey === key) return null
  const logo = t.logoUrl ? await loadImage(t.logoUrl).catch(() => null) : null
  const [appIcon192, appIcon512] = await Promise.all([drawIcon(192, t, name, logo), drawIcon(512, t, name, logo)])
  return api.put<Tenant>('/tenants/me/branding', { appIcon192, appIcon512, appIconKey: key })
}
