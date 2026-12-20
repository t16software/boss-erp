/**
 * Chatbot knowledge: FAQs, notes, web pages and text documents, split into chunks and searched
 * with Postgres full-text search (no extra services). Web pages are fetched server-side with
 * guards against reaching internal addresses (SSRF): http(s) only, public IPs only (checked
 * again on every redirect), 15 s timeout, 3 MB cap.
 */
import dns from 'node:dns/promises'
import net from 'node:net'
import type { Pool, PoolClient } from 'pg'

type Q = Pick<Pool | PoolClient, 'query'>
const CHUNK = 1400, OVERLAP = 150

/** Split text into overlapping chunks on paragraph / sentence boundaries */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  if (clean.length <= CHUNK) return clean ? [clean] : []
  const out: string[] = []
  let i = 0
  while (i < clean.length) {
    let end = Math.min(clean.length, i + CHUNK)
    if (end < clean.length) {
      const cut = Math.max(clean.lastIndexOf('\n\n', end), clean.lastIndexOf('. ', end))
      if (cut > i + CHUNK * 0.5) end = cut + 1
    }
    out.push(clean.slice(i, end).trim())
    if (end >= clean.length) break
    i = Math.max(end - OVERLAP, i + 1)
  }
  return out.filter(Boolean)
}

/** (Re)build the chunks of one knowledge item */
export async function indexKnowledge(db: Q, tenantId: number, id: number, title: string, content: string) {
  await db.query('DELETE FROM ai_chunks WHERE knowledge_id = $1', [id])
  const parts = chunkText(content)
  for (let i = 0; i < parts.length; i++) {
    await db.query('INSERT INTO ai_chunks (tenant_id, knowledge_id, idx, content) VALUES ($1,$2,$3,$4)', [tenantId, id, i, `${title ? `${title}\n` : ''}${parts[i]}`])
  }
  return parts.length
}

/** Best-matching chunks for a question (any of its words; ranked) */
export async function searchKnowledge(db: Q, tenantId: number, query: string, limit = 6): Promise<{ title: string; url: string; text: string }[]> {
  const words = [...new Set(query.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2))].slice(0, 12)
  if (!words.length) return []
  const tsq = words.map(w => `${w}:*`).join(' | ')
  const { rows } = await db.query(
    `SELECT k.title, k.url, c.content, ts_rank(c.tsv, to_tsquery('simple', $2)) AS r
       FROM ai_chunks c JOIN ai_knowledge k ON k.id = c.knowledge_id
      WHERE c.tenant_id = $1 AND k.active AND c.tsv @@ to_tsquery('simple', $2)
      ORDER BY r DESC LIMIT $3`, [tenantId, tsq, limit])
  return rows.map(r => ({ title: r.title, url: r.url, text: r.content }))
}

// ── Web pages ─────────────────────────────────────────────────────────────────
function privateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  const l = ip.toLowerCase()
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || (l.startsWith('::ffff:') && privateIp(l.slice(7)))
}
async function assertPublic(url: URL) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http(s) addresses can be read.')
  if (url.port && !['80', '443', ''].includes(url.port)) throw new Error('Only standard web ports (80 / 443) are allowed.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => { throw new Error(`Can't find ${host}.`) })).map(a => a.address)
  if (!addrs.length || addrs.some(privateIp)) throw new Error('That address is not a public website.')
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', rupee: '₹' }
export function htmlToText(html: string): { title: string; text: string } {
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').trim()
  const body = html
    .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, m => (m.length > 4000 ? ' ' : m)) // keep small headers / footers (contact details)
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e: string) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m)
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim()
  return { title: htmlToTitle(title), text: body }
}
const htmlToTitle = (t: string) => t.replace(/\s+/g, ' ').replace(/&amp;/g, '&').slice(0, 300)

export async function fetchPage(rawUrl: string): Promise<{ title: string; text: string; url: string }> {
  let url: URL
  try { url = new URL(rawUrl.trim()) } catch { throw new Error('Enter a full address, e.g. https://example.com/faq') }
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15_000)
    let res: Response
    try {
      res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'BOSS-Cloud-Chatbot/1.0 (+knowledge import)', Accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' } })
    } catch (e) { clearTimeout(timer); throw new Error((e as Error).name === 'AbortError' ? 'The page took too long to load.' : `Could not load the page: ${(e as Error).message}`) }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { clearTimeout(timer); url = new URL(res.headers.get('location')!, url); continue }
    if (!res.ok) { clearTimeout(timer); throw new Error(`The page answered ${res.status}.`) }
    const type = res.headers.get('content-type') ?? ''
    if (!/text\/html|text\/plain|application\/xhtml/.test(type)) { clearTimeout(timer); throw new Error(`That address is not a web page (${type.split(';')[0] || 'unknown type'}). For PDFs, copy the text into a note.`) }
    // Read at most 3 MB
    const reader = res.body?.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    if (reader) for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 3_000_000) { await reader.cancel(); break }
      chunks.push(value)
    }
    clearTimeout(timer)
    const raw = Buffer.concat(chunks).toString('utf8')
    const r = /text\/plain/.test(type) ? { title: url.pathname.split('/').pop() || url.hostname, text: raw } : htmlToText(raw)
    if (r.text.length < 40) throw new Error('No readable text on that page (it may need JavaScript to show its content).')
    return { ...r, url: url.toString() }
  }
  throw new Error('Too many redirects.')
}
