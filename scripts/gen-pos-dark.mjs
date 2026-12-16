#!/usr/bin/env node
/**
 * Generates src/modules/pos/posDark.css — the POS dark theme — from the POS rules in src/App.css.
 * Every POS rule that sets a colour gets a twin under `.pos-shell.pos-dark` with the colour mapped
 * to its dark counterpart (text lighter, surfaces darker, tints deeper). Receipt paper and the UPI
 * QR stay white. Re-run after changing POS styles:  npm run pos:dark
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const css = fs.readFileSync(path.join(root, 'src/App.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

// ── colour maps (light → dark) ────────────────────────────────────────────────
const BP_TEXT = 'color-mix(in srgb, var(--bp) 55%, #ffffff)'
const SURFACE = '#151e30', SURFACE_2 = '#111a2b', SURFACE_3 = '#1a2438', LINE = '#2a3549', LINE_2 = '#35425a'
const group = (list, to) => Object.fromEntries(list.map(c => [c, to]))
const TEXT = {
  ...group(['#0f172a', '#111827', '#1e293b', '#1e1b4b', '#172554', '#020617', '#18181b'], '#e5e9f2'),
  ...group(['#334155', '#374151', '#3f3f46'], '#d3d9e4'),
  ...group(['#475569', '#4b5563', '#52525b'], '#b6bfce'),
  ...group(['#64748b', '#6b7280', '#71717a'], '#94a0b4'),
  ...group(['#94a3b8', '#9ca3af', '#8f97aa', '#a1a1aa'], '#7d899e'),
  ...group(['#cbd5e1', '#d1d5db'], '#5b6678'),
  ...group(['#dc2626', '#b91c1c', '#991b1b', '#7f1d1d', '#ef4444', '#e11d48'], '#f87171'),
  ...group(['#15803d', '#166534', '#16a34a', '#14532d', '#047857', '#059669'], '#4ade80'),
  ...group(['#92400e', '#b45309', '#78350f', '#a16207', '#854d0e', '#d97706', '#c2410c'], '#fbbf24'),
  ...group(['#1d4ed8', '#2563eb', '#1e40af', '#1e3a8a'], '#93b4ff'),
  ...group(['#4338ca', '#4f46e5', '#6366f1', '#3730a3'], '#a5b4fc'),
  ...group(['#7c3aed', '#6d28d9', '#5b21b6'], '#c4b5fd'),
}
const BG = {
  ...group(['#ffffff', '#fefefe', '#fdfdfd'], SURFACE),
  ...group(['#f8fafc', '#fafbfc', '#f9fafb', '#fafafa', '#fcfcfd'], SURFACE_2),
  ...group(['#f1f5f9', '#f3f4f6', '#f3f5fb', '#f4f6f9', '#f5f7fa', '#f6f8fb'], SURFACE_3),
  ...group(['#e2e8f0', '#e5e7eb', '#e8edf5', '#e5eaf2', '#eef2f6', '#edf1f7'], '#263247'),
  ...group(['#cbd5e1', '#dbe3ef', '#d1d5db', '#d3d8e6'], '#2f3b52'),
  ...group(['#fef2f2', '#fee2e2', '#fff5f5', '#fff1f2', '#ffe4e6'], '#3a1d22'),
  ...group(['#fecaca', '#fca5a5'], '#4a2228'),
  ...group(['#f0fdf4', '#dcfce7', '#ecfdf5', '#d1fae5'], '#15301f'),
  ...group(['#bbf7d0', '#86efac'], '#1d4029'),
  ...group(['#fffbeb', '#fef3c7', '#fef9c3', '#fefce8', '#fff7ed', '#ffedd5'], '#33290f'),
  ...group(['#fde68a', '#fcd34d'], '#4a3a12'),
  ...group(['#eff6ff', '#dbeafe', '#f4f6ff', '#e9eeff', '#eef2ff', '#e0e7ff', '#f5f3ff', '#ede9fe'], '#1b2547'),
  ...group(['#bfdbfe', '#c7d2fe'], '#2b3d73'),
}
const BORDER = {
  ...group(['#e2e8f0', '#e5e7eb', '#e6e9f2', '#e8edf5', '#e5eaf2', '#eef2f6', '#f1f5f9', '#dfe4ec', '#dbe3ef', '#edf1f7', '#f3f4f6'], LINE),
  ...group(['#cbd5e1', '#d3d8e6', '#d5dbe5', '#d1d5db', '#c8d1dd'], LINE_2),
  ...group(['#ffffff', '#f8fafc'], SURFACE),
  ...group(['#94a3b8', '#9ca3af'], '#4a566c'),
  ...group(['#fca5a5', '#fecaca', '#fda4af'], '#7f2d33'),
  ...group(['#86efac', '#bbf7d0', '#a7f3d0'], '#1f5a35'),
  ...group(['#fde68a', '#fcd34d', '#fed7aa'], '#6b5114'),
  ...group(['#bfdbfe', '#c7d2fe', '#a5b4fc', '#93c5fd'], '#2b3d73'),
}

const hex6 = h => {
  h = h.toLowerCase()
  if (h.length === 4) h = '#' + [...h.slice(1)].map(c => c + c).join('')
  return h.length === 9 ? h.slice(0, 7) : h   // #rrggbbaa → colour part (alpha dropped below)
}
const lum = h => { const n = parseInt(hex6(h).slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 }

function mapColour(c, kind) {
  if (/^rgba?\(/i.test(c)) {
    const [r, g, b, a = '1'] = c.replace(/rgba?\(|\)/gi, '').split(',').map(x => x.trim())
    if (+r > 240 && +g > 240 && +b > 240) {   // white wash → faint light wash
      return kind === 'text' ? c : `rgba(255,255,255,${Math.min(+a * 0.1, 0.08).toFixed(3)})`
    }
    return c
  }
  const h = hex6(c)
  const table = kind === 'text' ? TEXT : kind === 'bg' ? BG : BORDER
  if (table[h]) return table[h]
  const L = lum(h)
  if (kind === 'text') return L < 0.3 ? '#e5e9f2' : c
  if (kind === 'bg') return L > 0.88 ? SURFACE_3 : c
  return L > 0.8 ? LINE_2 : c
}
const kindOf = prop => /^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration-color)$/.test(prop) ? 'text'
  : /^background/.test(prop) ? 'bg'
  : /^(border|outline|box-shadow|column-rule|text-shadow)/.test(prop) ? 'border' : null
const COLOUR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g

// Receipt paper and the UPI QR stay white (paper / scannable)
const KEEP_LIGHT = /pos-receipt-(body|paper|divider|store|items|meta|totals|payment|footer|note|barcode|preview)|prv-|pos-upi-qr/
const darkSelector = sel => {
  sel = sel.trim()
  // hand-written dark rules (App.css) and the theme-token config page are not doubled
  if (!/\.pos[-_]/.test(sel) || KEEP_LIGHT.test(sel) || /pos-dark|pcf-/.test(sel)) return null
  if (/^(html|body|:root|\.app-shell)/.test(sel)) return null
  return sel.includes('.pos-shell') ? sel.replace('.pos-shell', '.pos-shell.pos-dark') : `.pos-shell.pos-dark ${sel}`
}

// ── walk the stylesheet (top level + one @media level) ───────────────────────
const out = []
function walk(text, wrap) {
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) break
    const head = text.slice(i, open).trim()
    let depth = 1, j = open + 1
    while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++ }
    const body = text.slice(open + 1, j - 1)
    if (head.startsWith('@media')) walk(body, head)
    else if (!head.startsWith('@')) {
      const sels = head.split(',').map(darkSelector).filter(Boolean)
      if (sels.length) {
        const decls = body.split(';').map(d => d.trim()).filter(Boolean).flatMap(d => {
          const k = d.indexOf(':'); if (k < 0) return []
          const prop = d.slice(0, k).trim().toLowerCase(), val = d.slice(k + 1).trim()
          const kind = kindOf(prop)
          if (!kind) return []
          let mapped = val.replace(COLOUR, c => mapColour(c, kind))
          // the theme colour as text is too dark on navy — lighten it (backgrounds keep it)
          if (kind === 'text') mapped = mapped.replace(/var\(--bp\)/g, BP_TEXT)
          // unchanged colour declarations are repeated too, so a light modifier (e.g. .active)
          // still beats the dark twin of its base rule
          return [`${prop}: ${mapped}`]
        })
        if (decls.length) out.push({ wrap, rule: `${sels.join(',\n')} { ${decls.join('; ')}; }` })
      }
    }
    i = j
  }
}
walk(css, null)

const lines = [
  '/* POS dark theme — GENERATED by scripts/gen-pos-dark.mjs from src/App.css (npm run pos:dark).',
  '   Do not edit by hand: change the generator or the light styles, then re-run. */',
  '',
]
let media = null
for (const { wrap, rule } of out) {
  if (wrap !== media) { if (media) lines.push('}'); if (wrap) lines.push(`${wrap} {`); media = wrap }
  lines.push(wrap ? rule.replace(/^/gm, '  ') : rule)
}
if (media) lines.push('}')
fs.writeFileSync(path.join(root, 'src/modules/pos/posDark.css'), lines.join('\n') + '\n')
console.log(`posDark.css: ${out.length} rules`)
