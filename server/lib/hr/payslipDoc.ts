/**
 * Payslip document — the one renderer for payslip PDFs, emails / WhatsApp and the Templates preview.
 *
 * Design comes from Business Control → Templates, like every other document:
 *   company profile (tenants) · logo (branding) · brand kit (doc_templates.brand: colour, font, size,
 *   seal, signature) · payslip options (doc_templates.payslip: style, what to show, footer, watermark)
 */
import { sqlDate } from '../sales-rules.js'
import { fyOf } from './statutory.js'

type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, any>[] }> }   // eslint-disable-line @typescript-eslint/no-explicit-any
type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
type Line = { code: string; name: string; amount: number }

export type PayslipDesign = {
  companyName: string; tagline: string; address: string; phone: string; email: string; website: string; gstNumber: string; logoUrl: string
  primaryColor: string; fontFamily: 'system' | 'serif' | 'mono'; fontSize: 'small' | 'normal' | 'large' | 'xlarge'
  stampUrl: string; signatureUrl: string; signatureLabel: string
  layoutStyle: 'modern' | 'classic'
  showLogo: boolean; showStamp: boolean; showSignature: boolean; showWatermark: boolean; watermarkText: string; footerNote: string
  showAttendance: boolean; showEmployerContrib: boolean; showYtd: boolean; showTaxNote: boolean; showEmpBank: boolean
}

export const PAYSLIP_DEFAULTS: Omit<PayslipDesign, 'companyName' | 'tagline' | 'address' | 'phone' | 'email' | 'website' | 'gstNumber' | 'logoUrl'> = {
  primaryColor: '#2545d3', fontFamily: 'system', fontSize: 'normal', stampUrl: '', signatureUrl: '', signatureLabel: 'Authorised Signatory',
  layoutStyle: 'modern', showLogo: true, showStamp: false, showSignature: false, showWatermark: false, watermarkText: 'CONFIDENTIAL',
  footerNote: 'This is a computer-generated payslip and does not need a signature.',
  showAttendance: true, showEmployerContrib: true, showYtd: true, showTaxNote: false, showEmpBank: true,
}
const BRAND_KEYS = ['primaryColor', 'fontFamily', 'fontSize', 'stampUrl', 'signatureUrl', 'signatureLabel'] as const
const DOC_KEYS = ['layoutStyle', 'showLogo', 'showStamp', 'showSignature', 'showWatermark', 'watermarkText', 'footerNote', 'showAttendance', 'showEmployerContrib', 'showYtd', 'showTaxNote', 'showEmpBank'] as const
const FONT: Record<string, string> = { system: "'Inter','Segoe UI',Arial,sans-serif", serif: "Georgia,'Times New Roman',serif", mono: "'JetBrains Mono',Consolas,monospace" }
const SCALE: Record<string, number> = { small: 0.9, normal: 1, large: 1.1, xlarge: 1.2 }
const pick = (o: J | undefined, keys: readonly string[]) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => keys.includes(k)))

/** The organisation's payslip design; `override` = unsaved changes from the Templates editor */
export async function payslipDesign(db: Q, tenantId: number, override?: J): Promise<PayslipDesign> {
  const { rows: [t] } = await db.query('SELECT * FROM tenants WHERE id = $1', [tenantId])
  const { rows: [c] } = await db.query('SELECT doc_templates, theme FROM system_config WHERE tenant_id = $1', [tenantId])
  const saved = (c?.doc_templates ?? {}) as J
  const theme = { ...(c?.theme ?? {}), ...(t?.theme ?? {}) } as J
  const d = {
    ...PAYSLIP_DEFAULTS, ...(theme.primaryColor ? { primaryColor: theme.primaryColor } : {}),
    ...pick(saved.brand, BRAND_KEYS), ...pick(saved.payslip, DOC_KEYS),
    ...pick(override, [...BRAND_KEYS, ...DOC_KEYS]),
    companyName: t?.name ?? 'Company', tagline: t?.tagline ?? '', address: t?.address ?? '', phone: t?.phone ?? '', email: t?.email ?? '', website: t?.website ?? '',
    gstNumber: t?.gst_no ?? '', logoUrl: typeof theme.logoUrl === 'string' ? theme.logoUrl : '',
  } as PayslipDesign
  if (!/^#[0-9a-f]{6}$/i.test(d.primaryColor)) d.primaryColor = PAYSLIP_DEFAULTS.primaryColor
  if (d.layoutStyle !== 'classic') d.layoutStyle = 'modern'
  return d
}

/** Year-to-date totals for one employee up to and including a month (finalised runs) */
export async function payslipYtd(db: Q, tenantId: number, employeeId: number, month: string) {
  const fy = fyOf(month)
  const { rows: [r] } = await db.query(
    `SELECT COALESCE(SUM(p.gross),0) gross, COALESCE(SUM(p.total_deductions),0) ded, COALESCE(SUM(p.net),0) net,
            COALESCE(SUM((SELECT COALESCE(SUM((d->>'amount')::numeric),0) FROM jsonb_array_elements(p.deductions) d WHERE d->>'code' = 'TDS')),0) tds,
            COALESCE(SUM((SELECT COALESCE(SUM((d->>'amount')::numeric),0) FROM jsonb_array_elements(p.deductions) d WHERE d->>'code' = 'PF')),0) pf
       FROM payslips p JOIN pay_runs r ON r.id = p.run_id
      WHERE p.tenant_id = $1 AND p.employee_id = $2 AND r.status <> 'Draft' AND r.month >= $3 AND r.month <= $4`, [tenantId, employeeId, fy.firstMonth, month])
  return { fy: fy.label, gross: Number(r.gross), deductions: Number(r.ded), net: Number(r.net), tds: Number(r.tds), pf: Number(r.pf) }
}

// ── Rendering ───────────────────────────────────────────────────────────────────
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
const money = (n: number) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 2026-12-28 → 28 Dec 2026 */
const niceDate = (v: unknown) => { const s = v ? sqlDate(v) : ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const [y, m, dd] = s.split('-').map(Number); return `${dd} ${MONTHS[m - 1].slice(0, 3)} ${y}` }
const lastDayOf = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate()
const safeImg =(u: string) => (/^(data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+|https?:\/\/[^\s"'<>`]+)$/.test(u) ? u : '')

function inWords(n: number): string {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (x: number) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]}${x % 10 ? ' ' + a[x % 10] : ''}`)
  const three = (x: number) => (x >= 100 ? `${a[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' + two(x % 100) : ''}` : two(x))
  let v = Math.round(Math.abs(n)); if (!v) return 'Zero'
  const parts: string[] = []
  const cr = Math.floor(v / 1e7); v %= 1e7; const lk = Math.floor(v / 1e5); v %= 1e5; const th = Math.floor(v / 1e3); v %= 1e3
  if (cr) parts.push(`${three(cr)} Crore`); if (lk) parts.push(`${two(lk)} Lakh`); if (th) parts.push(`${two(th)} Thousand`); if (v) parts.push(three(v))
  return parts.join(' ')
}

export type PayslipInput = {
  month: string; payDate?: unknown; status?: string
  employee: J; daysInMonth: number; payableDays: number; lopDays: number
  earnings: Line[]; deductions: Line[]; employer: Line[]; gross: number; totalDeductions: number; net: number
  tax?: { regime?: string; projectedGross?: number; taxable?: number; yearTax?: number; thisMonth?: number; fy?: string } | null
  ytd?: { fy: string; gross: number; deductions: number; net: number; tds: number; pf: number } | null
  leaveDays?: number
}

export function renderPayslip(d: PayslipDesign, p: PayslipInput) {
  const e = p.employee
  const c = d.primaryColor
  const classic = d.layoutStyle === 'classic'
  const logo = d.showLogo ? safeImg(d.logoUrl) : ''
  const coInitials = (d.companyName || 'Co').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
  const empInitials = String(e.name || '?').split(/\s+/).filter(Boolean).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()
  const acct = e.accountNo ? `XXXX ${String(e.accountNo).slice(-4)}` : ''
  const fact = (k: string, v: unknown) => v ? `<div class="fact"><span>${k}</span><b>${esc(v)}</b></div>` : ''
  const facts = [
    fact('Date of joining', niceDate(e.doj)), fact('PAN', e.pan), fact('UAN', e.uan), fact('ESI number', e.esiNo),
    d.showEmpBank ? fact('Bank', e.bankName) : '', d.showEmpBank ? fact('Account', acct) : '', d.showEmpBank ? fact('IFSC', e.ifsc) : '',
    fact('Tax regime', e.taxRegime === 'old' ? 'Old regime' : e.taxRegime ? 'New regime' : ''),
  ].filter(Boolean).join('')

  // Earnings and deductions side by side; the shorter side is padded so both totals sit on one row
  const rows = Math.max(p.earnings.length, p.deductions.length, 1)
  const body = Array.from({ length: rows }, (_, i) => {
    const a = p.earnings[i], b = p.deductions[i]
    const ac = a ? '' : ' class="blank"', bc = b ? '' : ' class="blank"', bn = b ? ' class="n"' : ' class="n blank"', an = a ? ' class="n"' : ' class="n blank"'
    return `<tr><td${ac}>${a ? esc(a.name) : ''}</td><td${an}>${a ? money(a.amount) : ''}</td><td class="sep"></td><td${bc}>${b ? esc(b.name) : ''}</td><td${bn}>${b ? money(b.amount) : ''}</td></tr>`
  }).join('')
  const erTotal = p.employer.reduce((s, x) => s + x.amount, 0)
  const showEr = d.showEmployerContrib && p.employer.length > 0
  const showYtd = d.showYtd && !!p.ytd
  const sign = (d.showSignature && safeImg(d.signatureUrl)) || (d.showStamp && safeImg(d.stampUrl)) ? `
    <div class="sign">${d.showStamp && safeImg(d.stampUrl) ? `<img class="seal" src="${safeImg(d.stampUrl)}" alt="">` : ''}
      <div class="sig">${d.showSignature && safeImg(d.signatureUrl) ? `<img src="${safeImg(d.signatureUrl)}" alt="">` : '<div class="sig-space"></div>'}
      <div class="sig-line">${esc(d.signatureLabel || 'Authorised Signatory')}</div><div class="sig-co">for ${esc(d.companyName)}</div></div></div>` : ''
  const contact = [d.phone, d.email, d.website].filter(Boolean).join('  ·  ')
  const fs = (11 * (SCALE[d.fontSize] ?? 1)).toFixed(2)

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Payslip ${esc(e.code)} ${esc(monthLabel(p.month))}</title><style>
  @page { size: A4; margin: 0 }
  * { box-sizing: border-box }
  html, body { margin: 0; background: #fff }
  body { font-family: ${FONT[d.fontFamily] ?? FONT.system}; color: #1e293b; font-size: ${fs}px; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact }
  .page { position: relative; width: 210mm; min-height: 297mm; padding: 15mm 15mm 11mm; display: flex; flex-direction: column; overflow: hidden }
  .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap }
  .cap { font-size: .74em; font-weight: 700; letter-spacing: .09em; text-transform: uppercase; color: #64748b }

  /* ── Letterhead ── */
  .hd { display: flex; align-items: center; gap: 16px; ${classic ? 'flex-direction: column; text-align: center; gap: 8px' : ''} }
  .logo { max-height: 56px; max-width: 160px; object-fit: contain }
  .mark { width: 52px; height: 52px; border-radius: ${classic ? '50%' : '14px'}; display: grid; place-items: center; font-weight: 800; font-size: 1.35em; color: #fff; background: ${c} }
  .co { flex: 1; min-width: 0 }
  .co h1 { margin: 0; font-size: 1.75em; line-height: 1.2; color: #0f172a; letter-spacing: -.015em; ${classic ? 'font-variant: small-caps; letter-spacing: .02em' : ''} }
  .co .tag { margin: 1px 0 0; color: ${c}; font-weight: 600; font-size: .9em }
  .co p { margin: 3px 0 0; color: #64748b; font-size: .86em }
  .title { text-align: ${classic ? 'center' : 'right'}; flex-shrink: 0 }
  .title { display: flex; flex-direction: column; align-items: flex-end; gap: 2px }
  .title .k { font-size: .78em; font-weight: 700; letter-spacing: .22em; color: ${c}; text-transform: uppercase }
  .title .m { font-size: 1.55em; font-weight: 800; color: #0f172a; line-height: 1.15; letter-spacing: -.01em }
  .title .pill { margin-top: 4px; font-size: .8em; color: #64748b }
  .title .pill b { color: #0f172a; font-weight: 600 }
  /* Modern underline: a plain full-width hairline */
  .rule { margin: 14px 0 18px; height: 1px; background: #e2e8f0 }

  /* ── Classic letterhead: logo · centred company · pay details, then the title bar ── */
  .chd { display: grid; grid-template-columns: 120px 1fr 120px; align-items: center; gap: 14px; padding: 4px 4px 12px; border-bottom: 1px solid #cbd5e1 }
  .chd-logo { display: flex; align-items: center; justify-content: flex-start }
  .chd-logo .logo { max-height: 64px; max-width: 120px }
  .chd-logo .mark { border-radius: 50% }
  .chd-co { text-align: center; min-width: 0 }
  .chd-co h1 { margin: 0; font-size: 1.7em; line-height: 1.2; color: #0f172a; text-transform: uppercase; letter-spacing: .06em; font-weight: 800 }
  .chd-co .tag { margin: 2px 0 0; color: ${c}; font-weight: 600; font-style: italic; font-size: .9em }
  .chd-co p { margin: 2px 0 0; color: #475569; font-size: .84em }
  .chd-meta { display: flex; flex-direction: column; align-items: flex-end; text-align: right; font-size: .84em }
  .chd-meta span { color: #94a3b8; font-size: .82em; text-transform: uppercase; letter-spacing: .06em }
  .chd-meta b { color: #0f172a; margin-bottom: 4px }
  .cbar { margin: 10px 0 16px; padding: 8px 12px; text-align: center; text-transform: uppercase; letter-spacing: .16em; font-size: .92em; font-weight: 600; color: #fff; background: ${c} }
  .cbar b { font-weight: 800 }

  /* ── Employee ── */
  .emp { border: 1px solid #e2e8f0; border-radius: ${classic ? '0' : '14px'}; overflow: hidden }
  .emp-top { display: flex; align-items: center; gap: 14px; padding: 14px 16px; ${classic ? 'border-bottom: 1px solid #e2e8f0' : `border-bottom: 1px solid #eef2f6`} }
  .av { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; font-weight: 800; font-size: 1.05em; ${classic ? `border: 2px solid ${c}; color: ${c}` : `background: ${c}; color: #fff`} }
  .who { flex: 1; min-width: 0 }
  .who b { display: block; font-size: 1.3em; color: #0f172a; line-height: 1.25 }
  .who span { color: #64748b }
  .code { font-size: .82em; font-weight: 700; color: ${c}; padding: 3px 10px; border-radius: 8px; ${classic ? `border: 1px solid ${c}` : `background: ${c}14`} }
  .facts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px 16px; padding: 12px 16px 14px }
  .fact span { display: block; font-size: .72em; letter-spacing: .06em; text-transform: uppercase; color: #94a3b8; font-weight: 600 }
  .fact b { font-weight: 600; color: #0f172a; font-size: .96em }

  /* ── Pay summary ── */
  .sum { margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr 1.35fr; gap: 12px }
  .tile { padding: 12px 16px; border: 1px solid #e2e8f0; border-radius: ${classic ? '0' : '14px'} }
  .tile b { display: block; margin-top: 3px; font-size: 1.45em; color: #0f172a; font-variant-numeric: tabular-nums }
  .tile.net { ${classic ? `border: 2px solid ${c}` : `border: 0; background: linear-gradient(135deg, ${c}, ${c}cc); color: #fff`} }
  .tile.net .cap { ${classic ? `color: ${c}` : 'color: rgba(255,255,255,.85)'} }
  .tile.net b { font-size: 1.8em; ${classic ? `color: ${c}` : 'color: #fff'} }
  .days { margin-top: 12px; display: flex; gap: 0; border: 1px solid #e2e8f0; border-radius: ${classic ? '0' : '12px'}; overflow: hidden; background: #f8fafc }
  .days div { flex: 1; padding: 8px 14px; border-right: 1px solid #e2e8f0; display: flex; align-items: baseline; justify-content: space-between; gap: 8px }
  .days div:last-child { border-right: 0 }
  .days span { font-size: .8em; color: #64748b } .days b { color: #0f172a }

  /* ── Earnings & deductions ── */
  .pay { margin-top: 18px; width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e2e8f0; border-radius: ${classic ? '0' : '14px'}; overflow: hidden }
  .pay th { padding: 10px 14px; text-align: left; font-size: .76em; letter-spacing: .08em; text-transform: uppercase; ${classic ? `color: ${c}; background: #fff; border-bottom: 2px solid ${c}` : `color: ${c}; background: ${c}12; border-bottom: 1px solid ${c}33`} }
  .pay td { padding: 9px 14px; border-bottom: 1px solid #f1f5f9 }
  .pay td.blank { border-bottom-color: transparent }
  .pay tbody tr:last-child td { border-bottom: 0 }
  .pay .sep { width: 1px; padding: 0; background: #e2e8f0; border-bottom: 0 }
  .pay tfoot td { padding: 10px 14px; font-weight: 800; color: #0f172a; background: #f8fafc; border-top: 1px solid #e2e8f0 }
  .words { margin-top: 10px; padding: 9px 14px; border-radius: ${classic ? '0' : '10px'}; font-size: .92em; color: #475569; ${classic ? 'border: 1px dashed #cbd5e1' : 'background: #f8fafc; border: 1px solid #eef2f6'} }
  .words span { font-size: .8em; letter-spacing: .08em; text-transform: uppercase; color: #94a3b8; font-weight: 700; margin-right: 8px }
  .words b { color: #0f172a; font-weight: 600 }

  /* ── Extras ── */
  .extra { margin-top: 18px; display: grid; grid-template-columns: ${showEr && showYtd ? '1fr 1fr' : '1fr'}; gap: 12px }
  .box { border: 1px solid #e2e8f0; border-radius: ${classic ? '0' : '14px'}; padding: 12px 16px }
  .box .cap { color: ${c}; margin-bottom: 6px }
  .row { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; font-size: .95em }
  .row span { color: #475569 } .row b { color: #0f172a; font-variant-numeric: tabular-nums }
  .row.tot { margin-top: 4px; padding-top: 7px; border-top: 1px solid #eef2f6 } .row.tot span { color: #0f172a; font-weight: 600 }
  .note { margin-top: 12px; font-size: .88em; color: #475569; padding: 10px 14px; background: #f8fafc; border-radius: ${classic ? '0' : '12px'} }

  /* ── Footer ── */
  .bottom { margin-top: auto; padding-top: 22px }
  .sign { display: flex; justify-content: flex-end; align-items: flex-end; gap: 18px; margin-bottom: 14px }
  .seal { height: 80px; opacity: .85 }
  .sig { text-align: center; min-width: 200px } .sig img { max-height: 56px; max-width: 200px } .sig-space { height: 46px }
  .sig-line { border-top: 1px solid #94a3b8; padding-top: 5px; font-weight: 700; font-size: .9em; color: #0f172a } .sig-co { font-size: .8em; color: #64748b }
  .ft { display: flex; justify-content: space-between; gap: 16px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: .78em; color: #94a3b8 }
  .ft span:last-child { text-align: right }
  /* Watermark: same look as the app's documents — faint, over the content, sized to the page width, on every printed page */
  .wm { position: absolute; inset: 0; z-index: 3; display: flex; align-items: center; justify-content: center; overflow: hidden; pointer-events: none; container-type: size }
  .wm span { transform: rotate(-30deg); white-space: nowrap; line-height: 1; font-weight: 900; letter-spacing: .08em; text-transform: uppercase; color: ${c}; opacity: .08; font-size: 64px; font-size: clamp(18px, calc(118cqw / var(--wm-len, 8)), 96px); -webkit-print-color-adjust: exact; print-color-adjust: exact }
  @media print { .wm { position: fixed } }
  </style></head><body><div class="page">

  ${classic ? `
  <div class="chd">
    <div class="chd-logo">${logo ? `<img class="logo" src="${logo}" alt="">` : d.showLogo ? `<div class="mark">${esc(coInitials)}</div>` : ''}</div>
    <div class="chd-co"><h1>${esc(d.companyName)}</h1>${d.tagline ? `<p class="tag">${esc(d.tagline)}</p>` : ''}${d.address ? `<p>${esc(d.address)}</p>` : ''}${contact ? `<p>${esc(contact)}</p>` : ''}${d.gstNumber ? `<p>GSTIN ${esc(d.gstNumber)}</p>` : ''}</div>
    <div class="chd-meta"><span>Pay period</span><b>1 – ${lastDayOf(p.month)} ${esc(monthLabel(p.month).slice(0, 3))} ${esc(p.month.slice(0, 4))}</b>${p.payDate ? `<span>Pay date</span><b>${esc(niceDate(p.payDate))}</b>` : ''}</div>
  </div>
  <div class="cbar">Payslip for the month of <b>${esc(monthLabel(p.month))}</b></div>` : `
  <div class="hd">
    ${logo ? `<img class="logo" src="${logo}" alt="">` : d.showLogo ? `<div class="mark">${esc(coInitials)}</div>` : ''}
    <div class="co"><h1>${esc(d.companyName)}</h1>${d.tagline ? `<p class="tag">${esc(d.tagline)}</p>` : ''}${d.address ? `<p>${esc(d.address)}</p>` : ''}${contact ? `<p>${esc(contact)}</p>` : ''}</div>
    <div class="title"><div class="k">Payslip</div><div class="m">${esc(monthLabel(p.month))}</div>${p.payDate ? `<div class="pill">Paid on <b>${esc(niceDate(p.payDate))}</b></div>` : ''}</div>
  </div>
  <div class="rule"></div>`}

  <div class="emp">
    <div class="emp-top"><div class="av">${esc(empInitials)}</div>
      <div class="who"><b>${esc(e.name)}</b><span>${esc([e.designation, e.department].filter(Boolean).join(' · ') || '—')}</span></div>
      <span class="code">${esc(e.code)}</span></div>
    ${facts ? `<div class="facts">${facts}</div>` : ''}
  </div>

  <div class="sum">
    <div class="tile"><span class="cap">Gross earnings</span><b>₹${money(p.gross)}</b></div>
    <div class="tile"><span class="cap">Total deductions</span><b>₹${money(p.totalDeductions)}</b></div>
    <div class="tile net"><span class="cap">Net pay</span><b>₹${money(p.net)}</b></div>
  </div>
  ${d.showAttendance ? `<div class="days">
    <div><span>Days in month</span><b>${p.daysInMonth}</b></div><div><span>Days paid</span><b>${p.payableDays}</b></div>
    <div><span>Loss of pay</span><b>${p.lopDays}</b></div>${p.leaveDays !== undefined ? `<div><span>Leave taken</span><b>${p.leaveDays}</b></div>` : ''}</div>` : ''}

  <table class="pay">
    <thead><tr><th>Earnings</th><th class="n">Amount (₹)</th><th class="sep"></th><th>Deductions</th><th class="n">Amount (₹)</th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td>Gross earnings</td><td class="n">${money(p.gross)}</td><td class="sep"></td><td>Total deductions</td><td class="n">${money(p.totalDeductions)}</td></tr></tfoot>
  </table>
  <div class="words"><span>Net pay in words</span><b>Rupees ${esc(inWords(p.net))} only</b></div>

  ${showEr || showYtd ? `<div class="extra">
    ${showEr ? `<div class="box"><div class="cap">Employer contributions · not deducted</div>${p.employer.map(x => `<div class="row"><span>${esc(x.name)}</span><b>₹${money(x.amount)}</b></div>`).join('')}
      <div class="row tot"><span>Cost to company this month</span><b>₹${money(p.gross + erTotal)}</b></div></div>` : ''}
    ${showYtd && p.ytd ? `<div class="box"><div class="cap">Year to date · FY ${esc(p.ytd.fy)}</div>
      <div class="row"><span>Gross earnings</span><b>₹${money(p.ytd.gross)}</b></div><div class="row"><span>Provident Fund</span><b>₹${money(p.ytd.pf)}</b></div>
      <div class="row"><span>Income tax (TDS)</span><b>₹${money(p.ytd.tds)}</b></div><div class="row tot"><span>Net pay</span><b>₹${money(p.ytd.net)}</b></div></div>` : ''}
  </div>` : ''}

  ${d.showTaxNote && p.tax?.yearTax !== undefined ? `<div class="note"><b>Income tax working</b> (${p.tax.regime === 'old' ? 'old' : 'new'} regime, FY ${esc(p.tax.fy)}): projected salary ₹${money(p.tax.projectedGross ?? 0)} · taxable ₹${money(p.tax.taxable ?? 0)} · tax for the year ₹${money(p.tax.yearTax ?? 0)}</div>` : ''}

  <div class="bottom">
    ${sign}
    <div class="ft"><span>${esc(d.footerNote || '')}</span><span>${esc([d.companyName, d.gstNumber && `GSTIN ${d.gstNumber}`].filter(Boolean).join('  ·  '))}</span></div>
  </div>
  ${d.showWatermark && d.watermarkText.trim() ? `<div class="wm" style="--wm-len:${Math.max(d.watermarkText.trim().length, 5)}"><span>${esc(d.watermarkText.trim())}</span></div>` : ''}
  </div></body></html>`
}

/** Sample payslip for the Templates preview (no real employee data) */
export function samplePayslip(month: string): PayslipInput {
  const earnings = [{ code: 'BASIC', name: 'Basic', amount: 25000 }, { code: 'HRA', name: 'House Rent Allowance', amount: 12500 }, { code: 'CONV', name: 'Conveyance', amount: 1600 }, { code: 'SPECIAL', name: 'Special Allowance', amount: 7900 }, { code: 'BONUS', name: 'Bonus', amount: 3000 }]
  const deductions = [{ code: 'PF', name: 'Provident Fund (12%)', amount: 1800 }, { code: 'PT', name: 'Professional Tax', amount: 208 }, { code: 'TDS', name: 'Income Tax (TDS)', amount: 1250 }]
  const gross = earnings.reduce((s, x) => s + x.amount, 0), ded = deductions.reduce((s, x) => s + x.amount, 0)
  return {
    month, payDate: `${month}-28`, employee: { code: 'EMP-0001', name: 'Employee Name', designation: 'Designation', department: 'Department', doj: '2023-04-01', pan: 'ABCDE1234F', uan: '100200300400', bankName: 'Bank Name', accountNo: '0000123456789', ifsc: 'BANK0001234', taxRegime: 'new' },
    daysInMonth: 30, payableDays: 29, lopDays: 1, leaveDays: 2, earnings, deductions,
    employer: [{ code: 'EPS', name: 'Employer EPS (8.33%)', amount: 1250 }, { code: 'EPF_ER', name: 'Employer EPF (3.67%)', amount: 550 }, { code: 'PF_ADMIN', name: 'PF Admin & EDLI', amount: 150 }],
    gross, totalDeductions: ded, net: gross - ded,
    tax: { regime: 'new', projectedGross: 600000, taxable: 525000, yearTax: 15000, fy: fyOf(month).label },
    ytd: { fy: fyOf(month).label, gross: gross * 8, deductions: ded * 8, net: (gross - ded) * 8, tds: 1250 * 8, pf: 1800 * 8 },
  }
}
