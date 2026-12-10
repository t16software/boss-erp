/**
 * Turn a document on screen (invoice sheet, letter, …) into a self-contained HTML page for an email
 * attachment: the element's markup + only the CSS rules it uses, with images embedded. The server
 * turns it into a PDF (server/lib/pdf.ts) that looks exactly like the app's printed A4 sheet.
 * Form fields (Quick Invoice) become plain text and screen-only controls are dropped.
 */
import { api } from './api'

const SCREEN_ONLY = '.qi-screen, .qi-remove, .qi-suggest, .qi-addline, .qi-item-actions, .qi-restore, .qi-field-x, .pdf-no-print, [data-mail-skip]'

/** Replace inputs / textareas / selects in the clone with their current text */
function freezeFields(src: HTMLElement, clone: HTMLElement) {
  const from = src.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')
  const to = clone.querySelectorAll<HTMLElement>('input, textarea, select')
  to.forEach((node, i) => {
    const f = from[i]
    if (!f || (f instanceof HTMLInputElement && (f.type === 'checkbox' || f.type === 'radio' || f.type === 'file' || f.type === 'hidden'))) { node.remove(); return }
    const text = f instanceof HTMLSelectElement ? (f.selectedOptions[0]?.textContent ?? '') : f.value
    const span = document.createElement(f instanceof HTMLTextAreaElement ? 'div' : 'span')
    span.className = node.className
    span.textContent = text
    if (f instanceof HTMLTextAreaElement) span.style.whiteSpace = 'pre-line'
    node.replaceWith(span)
  })
}

/**
 * Embed images that are linked by URL (e.g. /brand/…) as data: URLs, using the copy the browser
 * already loaded. The server turns the attachment into a PDF without fetching anything, so a
 * linked image would otherwise come out blank. Images from other sites that refuse this stay as is.
 */
function inlineImages(src: HTMLElement, clone: HTMLElement) {
  const from = src.querySelectorAll('img'), to = clone.querySelectorAll('img')
  to.forEach((node, i) => {
    const img = from[i]
    if (!img || img.src.startsWith('data:') || !img.complete || !img.naturalWidth) return
    try {
      const c = document.createElement('canvas')
      c.width = img.naturalWidth; c.height = img.naturalHeight
      c.getContext('2d')!.drawImage(img, 0, 0)
      node.setAttribute('src', c.toDataURL('image/png'))
    } catch { /* image from another site that doesn't allow it — keep the link */ }
  })
}

/** CSS text of every rule that applies inside `root` (plus :root variables, fonts and @page) */
function usedCss(root: HTMLElement): string {
  const keep = (selectorText: string) => selectorText.split(',').some(raw => {
    const sel = raw.replace(/::?(before|after|placeholder|marker|selection|-webkit-[\w-]+)/g, '').replace(/:(hover|focus|focus-visible|focus-within|active|visited|disabled|not\(:disabled\))/g, '').trim()
    if (!sel) return false
    if (sel === ':root') return true
    try { return root.matches(sel) || !!root.querySelector(sel) } catch { return false }
  })
  const walk = (rules: CSSRuleList): string[] => {
    const out: string[] = []
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) { if (keep(rule.selectorText)) out.push(rule.cssText) }
      else if (rule instanceof CSSMediaRule) {
        const inner = walk(rule.cssRules)
        if (inner.length) out.push(`@media ${rule.conditionText} {\n${inner.join('\n')}\n}`)
      }
      else if (rule instanceof CSSFontFaceRule || rule instanceof CSSPageRule) out.push(rule.cssText)
    }
    return out
  }
  const css: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    try { css.push(...walk(sheet.cssRules)) } catch { /* cross-origin stylesheet (web fonts) — skip */ }
  }
  return css.join('\n')
}

/**
 * Standalone HTML for `el`. The nearest `.qi` / `.lt` wrapper (colour variables, resets) is kept
 * around it so the sheet looks the same as on screen.
 */
export function documentHtml(el: HTMLElement, title: string): string {
  const clone = el.cloneNode(true) as HTMLElement
  freezeFields(el, clone)
  inlineImages(el, clone)
  clone.querySelectorAll(SCREEN_ONLY).forEach(n => n.remove())
  clone.querySelectorAll<HTMLElement>('.qi-print').forEach(n => { n.style.display = n.closest('.qi-items') ? 'block' : 'inline' })

  const shell = el.parentElement?.closest<HTMLElement>('.qi, .lt')
  const wrap = document.createElement('div')
  if (shell) {
    wrap.className = `${shell.className.split(/\s+/).filter(c => c === 'qi' || c === 'lt').join(' ')} ${shell.classList.contains('lt') ? 'lt-embed' : 'qi-embed'}`
    const vars = shell.getAttribute('style')
    if (vars) wrap.setAttribute('style', vars)
  }
  wrap.appendChild(clone)

  const css = usedCss(wrap)
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
${css}
html, body { margin: 0; }
body { background: #e5e8ee; padding: 24px 0; font-family: 'Inter', 'Segoe UI', Arial, sans-serif; }
.mail-doc { width: fit-content; max-width: 100%; margin: 0 auto; background: #fff; box-shadow: 0 6px 24px rgba(15,23,42,0.12); overflow-x: auto; }
@media print { body { background: #fff; padding: 0; } .mail-doc { box-shadow: none; } @page { size: A4 portrait; margin: 0; } }
</style></head>
<body><div class="mail-doc">${wrap.outerHTML}</div></body></html>`
}

/** Safe file name, e.g. "Tax Invoice INV-0001.html" */
export const attachmentName = (title: string) => `${title.replace(/[^\w .()&-]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Document'}.html`

export type MailStatus = { ready: boolean; fromEmail: string; fromName: string }
export const mailStatus = () => api.get<MailStatus>('/mail/status')

export type SendMailBody = {
  to: string; cc?: string; subject: string; message: string
  docType?: string; docNo?: string
  attachment?: { filename: string; html: string }
}
export const sendMail = (b: SendMailBody) => api.post<{ ok: boolean; message: string }>('/mail/send', b)

export type MailLogRow = { id: number; toAddrs: string; ccAddrs: string; subject: string; status: 'Sent' | 'Failed'; error: string; sentAt: string }
export const mailLog = (docType: string, docNo: string) =>
  api.get<MailLogRow[]>(`/mail/log?docType=${encodeURIComponent(docType)}&docNo=${encodeURIComponent(docNo)}`)

/** A customer's / vendor's email from the master list (documents store names) */
const partyCache = new Map<string, Promise<{ name: string; email?: string }[]>>()
export function partyEmail(kind: 'customer' | 'vendor', name: string): Promise<string> {
  const url = kind === 'vendor' ? '/vendors' : '/customers'
  if (!partyCache.has(url)) partyCache.set(url, api.get<{ name: string; email?: string }[]>(url).catch(() => []))
  return partyCache.get(url)!.then(list => list.find(p => p.name === name)?.email ?? '')
}
