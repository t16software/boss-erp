/**
 * What a phone shows for the app on its home screen: the name "BOSS" with the organisation's own
 * icon (on its address, acme.<domain>), else the BOSS icon. Set from the address's branding:
 *   Android / Chrome   the web app manifest (built here, so each organisation gets its own icon)
 *   iPhone / iPad      apple-touch-icon and apple-mobile-web-app-title
 * Installed from the POS register, the app opens straight into the register.
 */
import type { HostBranding } from './branding'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'
let lastBrand: HostBranding | null = null
let lastStart = ''

const absolute = (path: string) => new URL(path, window.location.origin).href

function setLink(rel: string, href: string) {
  let el = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
  if (!el) { el = document.createElement('link'); el.rel = rel; document.head.appendChild(el) }
  if (el.href !== href) el.href = href
}

function setMeta(name: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!el) { el = document.createElement('meta'); el.name = name; document.head.appendChild(el) }
  if (el.content !== content) el.content = content
}

/** The organisation's icon URL on the API (which lives on another address), or null */
function orgIcon(brand: HostBranding | null, size: 192 | 512): string | null {
  const v = brand?.tenant?.appIcon
  if (!v) return null
  return `${new URL(API_BASE, window.location.origin).href.replace(/\/$/, '')}/branding/icon/${size}.png?host=${encodeURIComponent(window.location.host)}&v=${encodeURIComponent(v)}`
}

/** Point the page's install details at this address's branding; `pathname` decides where the installed app opens */
export function applyInstallBranding(brand: HostBranding | null, pathname = window.location.pathname) {
  lastBrand = brand ?? lastBrand
  const start = pathname.startsWith('/pos') ? '/pos' : '/'
  const org = lastBrand?.tenant ?? null
  const icon192 = orgIcon(lastBrand, 192), icon512 = orgIcon(lastBrand, 512)
  const key = `${start}|${icon512 ?? ''}|${org?.primaryColor ?? ''}`
  if (key === lastStart) return
  lastStart = key

  const theme = org?.primaryColor && /^#[0-9a-f]{6}$/i.test(org.primaryColor) ? org.primaryColor : '#1e1b6e'
  const manifest = {
    name: 'BOSS',
    short_name: 'BOSS',
    description: org ? `${org.name} on BOSS — Business Operating System Software` : 'BOSS — Business Operating System Software',
    id: absolute('/'),
    start_url: absolute(start),
    scope: absolute('/'),
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: theme,
    icons: icon192 && icon512
      ? [
          { src: icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
        ]
      : [
          { src: absolute('/brand/icon-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: absolute('/brand/icon-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: absolute('/brand/icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
  }
  setLink('manifest', `data:application/manifest+json;charset=utf-8,${encodeURIComponent(JSON.stringify(manifest))}`)
  setLink('apple-touch-icon', icon192 ?? '/apple-touch-icon.png')
  setMeta('apple-mobile-web-app-title', 'BOSS')
  setMeta('application-name', 'BOSS')
  setMeta('theme-color', theme)
}
