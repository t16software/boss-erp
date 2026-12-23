import { useState, useMemo, useEffect, useRef } from 'react'
import {
  FileText, ShoppingCart, Mail, Save, ChevronDown, ChevronRight,
  Building2, Palette, Settings2, CheckCircle2, Printer, ExternalLink, Upload, Wallet,
} from 'lucide-react'


/* ─── Types ─────────────────────────────────────────────────────────────────── */
import {
  BRAND_FIELDS, FONT_STACK, FONT_SCALE, fontScale, loadTemplateData, templateFor, splitDesign, clearTemplateCache, peekTemplateData, peekTemplate, appPrimary,
  type TemplateType, type LayoutStyle, type FontFamily, type FontSize, type LetterFormat, type LetterDesign, type TemplateConfig,
} from '../../services/docTemplates'
import { api, getToken } from '../../services/api'
import { listBankAccounts } from '../../services/bankAccounts'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'
import { InvoiceSheet, brandingFromTemplate, sheetVars, clearInvoiceBranding, type InvoiceSheetData, type BrandingKind } from '../print/InvoiceSheet'
import '../print/CreateLetterPage.css'
import { Watermark } from '../shared/DocTemplateParts'
import { BossStripe, BossTagline, BossContact, BossWatermark, BossMeta, BossTo, BossSubject, BossSign, BossFooter } from '../print/BossLetterParts'
import { verifyQr, verifyPageUrl, verifyShortUrl, useVerifyCode } from '../../services/verifyLink'


type Props = {
  canWrite:        boolean
  onError:         (msg: string) => void
  onSuccess:       (msg: string) => void
}

/* ─── Collapsible section ────────────────────────────────────────────────────── */
function Section({ title, icon, children, defaultOpen = true }: {
  title: string; icon: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="tpl-section">
      <button className="tpl-section-head" onClick={() => setOpen(o => !o)}>
        <span className="tpl-section-head-left">{icon}{title}</span>
        {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
      </button>
      {open && <div className="tpl-section-body">{children}</div>}
    </div>
  )
}

/* ─── Sales invoices use the one shared invoice sheet (same as Quick Invoice and Sales → View PDF) ─ */
const SAMPLE_INVOICE: InvoiceSheetData = {
  title: 'Tax Invoice', noun: 'invoice', copyLabel: 'Original for Recipient', offline: true,
  partyKind: 'customer', partyLabel: 'Billed To', partyName: 'Sample Customer Pvt Ltd',
  partyAddress: '45, MG Road, Bengaluru, Karnataka 560001', partyGstin: '29AABCS1234K1ZC', partyPhone: '+91 98450 12345',
  details: [['Invoice No', 'INV-0001'], ['Invoice Date', '08-12-2026'], ['Due Date', '07-01-2027'], ['PO No', 'PO/2026/118']],
  lines: [
    { name: 'Product Name Alpha', hsn: '9403', unit: 'Nos', qty: 5, rate: 1200, taxPct: 18 },
    { name: 'Product Name Beta',  hsn: '8471', unit: 'Nos', qty: 2, rate: 4500, taxPct: 18 },
    { name: 'Installation Service', hsn: '9987', unit: 'Job', qty: 1, rate: 1500, taxPct: 18 },
  ],
  treatment: 'inter',
  signNote: 'Received the above goods in good condition', signLabel: 'Customer Seal & Signature',
  verify: { docNo: 'INV-0001', type: 'invoice' },
}
const SAMPLE_PO: InvoiceSheetData = {
  title: 'Purchase Order', noun: 'purchase order', offline: true, wordsLabel: 'Order Value (in words)',
  partyKind: 'vendor', partyLabel: 'Order To (Supplier)', partyName: 'Sample Supplier & Co',
  partyAddress: 'SIDCO Industrial Estate, Ambattur, Chennai, Tamil Nadu 600098', partyGstin: '33AABFS6601L1ZA', partyPhone: '+91 94440 66601',
  details: [['PO No', 'PO-0001'], ['PO Date', '08-12-2026'], ['Delivery By', '18-12-2026'], ['Requested By', 'Stores']],
  lines: [
    { name: 'Raw Material Alpha', hsn: '7208', unit: 'Kg', qty: 250, rate: 68, taxPct: 18 },
    { name: 'Component Beta', hsn: '8483', unit: 'Nos', qty: 40, rate: 350, taxPct: 18 },
  ],
  treatment: 'intra',
  signNote: 'We accept this order and its terms', signLabel: 'Supplier Seal & Signature',
  verify: { docNo: 'PO-0001', type: 'purchase-order' },
}

function InvoicePreview({ cfg, kind }: { cfg: TemplateConfig; kind: BrandingKind }) {
  const b = brandingFromTemplate(cfg)
  return (
    <div className="qi qi-embed" style={sheetVars(b)}>
      <InvoiceSheet data={kind === 'sales' ? SAMPLE_INVOICE : SAMPLE_PO} branding={b}/>
    </div>
  )
}

/** Letter Pad → the Create Letter page's A4 letterhead, with sample text */
function LetterPreview({ cfg }: { cfg: TemplateConfig }) {
  const initials = (cfg.companyName || 'Co').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
  const fmt = cfg.letterFormat
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const boss = cfg.letterDesign === 'boss'
  // Sample: the organisation's verify page for a letter numbered LTR-0001
  const orgCode = useVerifyCode(boss)
  const verifyUrl = boss && cfg.showVerifyQr && orgCode ? verifyPageUrl(orgCode, 'LTR-0001') : ''
  const qrUrl = useMemo(() => (verifyUrl ? verifyQr(verifyUrl) : ''), [verifyUrl])
  const logo = cfg.showLogo ? cfg.logoUrl : ''
  const sign = boss && fmt !== 'certificate' ? (
    <BossSign closing="Warm regards," company={cfg.companyName || 'Your Company'} signatoryName="" signatoryTitle={cfg.signatureLabel}
      signatureUrl={cfg.showSignature ? cfg.signatureUrl : ''} sealUrl={cfg.showStamp ? cfg.stampUrl : ''} qrUrl={qrUrl} verifyText={verifyShortUrl(verifyUrl)}/>
  ) : (
    <div className="lt-sign">
      {fmt !== 'certificate' && <div className="lt-closing">Yours faithfully,</div>}
      <div className="lt-sign-art">
        {cfg.showStamp && cfg.stampUrl && <img className="lt-seal" src={cfg.stampUrl} alt=""/>}
        {cfg.showSignature && cfg.signatureUrl && <img className="lt-signature" src={cfg.signatureUrl} alt=""/>}
      </div>
      <div className="lt-sign-name">{cfg.companyName || 'Your Company'}</div>
      <div className="lt-sign-title">{cfg.signatureLabel || 'Authorised Signatory'}</div>
    </div>
  )
  return (
    <div className="lt lt-embed" style={{ '--lt-primary': cfg.primaryColor, '--lt-font': FONT_STACK[cfg.fontFamily], '--lt-fs': String(fontScale(cfg.fontSize)) } as React.CSSProperties}>
      <article className={`lt-sheet is-${fmt}${boss ? ' is-boss' : ''}`}>
        {boss && <BossStripe/>}
        {boss && <BossWatermark logoUrl={logo}/>}
        <header className="lt-head">
          {!cfg.showLogo ? <span/> : cfg.logoUrl ? <img className="lt-logo-img" src={cfg.logoUrl} alt=""/> : <span className="lt-logo">{initials}</span>}
          <div className="lt-head-text">
            <h1>{cfg.companyName || 'Your Company'}</h1>
            {cfg.tagline && (boss ? <BossTagline text={cfg.tagline}/> : <p className="lt-tagline">{cfg.tagline}</p>)}
          </div>
          {boss ? <BossContact phone={cfg.phone} email={cfg.email} website={cfg.website}/> : (
            <div className="lt-head-contact">
              {cfg.address && <span>{cfg.address}</span>}
              {cfg.phone && <span>Ph: {cfg.phone}</span>}
              {cfg.email && <span>{cfg.email}</span>}
            </div>
          )}
        </header>
        <div className="lt-content">
          {fmt === 'certificate' ? (
            <div className="lt-cert">
              <div className="lt-cert-kicker">Certificate of</div>
              <div className="lt-cert-title">Appreciation</div>
              <div className="lt-cert-line">This is proudly presented to</div>
              <div className="lt-cert-name">Recipient Name</div>
              <div className="lt-cert-text"><p>In recognition of outstanding contribution and dedication.</p></div>
              <div className="lt-cert-foot"><div><b>{today}</b><span>Date</span></div>{sign}</div>
            </div>
          ) : (
            <>
              {fmt === 'memo' ? (
                <>
                  <div className="lt-memo-title">Memorandum</div>
                  <table className="lt-memo"><tbody>
                    <tr><th>To</th><td>All Staff</td><th>Date</th><td>{today}</td></tr>
                    <tr><th>From</th><td>{cfg.companyName || 'Management'}</td><th>Ref</th><td>{cfg.letterRefNo || '—'}</td></tr>
                    <tr><th>Subject</th><td colSpan={3}><b>Subject of the memo</b></td></tr>
                  </tbody></table>
                </>
              ) : boss ? (
                <>
                  <BossMeta refNo={cfg.letterRefNo} date={cfg.showLetterDate && today}/>
                  {cfg.showToBlock && <BossTo><b>The Manager</b><span>Recipient Company Pvt Ltd</span><span>City, State – PIN</span></BossTo>}
                  {cfg.showSubjectLine && <BossSubject text="Subject of the letter"/>}
                  <div className="lt-salutation">Dear Sir/Madam,</div>
                </>
              ) : (
                <>
                  <div className="lt-meta">
                    <span>{cfg.letterRefNo && <>Ref: <b>{cfg.letterRefNo}</b></>}</span>
                    {cfg.showLetterDate && <span>Date: <b>{today}</b></span>}
                  </div>
                  {cfg.showToBlock && (
                    <div className="lt-to">
                      <div className="lt-to-label">To</div>
                      <b>The Manager</b><span>Recipient Company Pvt Ltd</span><span>City, State – PIN</span>
                    </div>
                  )}
                  {cfg.showSubjectLine && <div className="lt-subject">Sub: Subject of the letter</div>}
                  <div className="lt-salutation">Dear Sir/Madam,</div>
                </>
              )}
              <div className="lt-text">
                <p>This is how your letters will look. The letterhead, colour, font, signature and seal come from this template; the body is written in Create Letter.</p>
                <p>We thank you for your continued support and look forward to working with you.</p>
              </div>
              {sign}
            </>
          )}
        </div>
        {cfg.showWatermark && <Watermark text={cfg.watermarkText} color="var(--lt-primary)"/>}
        {boss ? <BossFooter address={cfg.address} gstNo={cfg.gstNumber} note={cfg.footerNote} website={cfg.website}/> : (
          <footer className="lt-foot">
            {cfg.footerNote && <div className="lt-foot-note">{cfg.footerNote}</div>}
            {[cfg.companyName, cfg.gstNumber && `GSTIN: ${cfg.gstNumber}`, cfg.phone, cfg.email].filter(Boolean).join('  ·  ')}
          </footer>
        )}
      </article>
    </div>
  )
}

/** Payslip → rendered by the server (lib/hr/payslipDoc.ts), exactly as the PDF; sample data */
function PayslipPreview({ cfg }: { cfg: TemplateConfig }) {
  const [html, setHtml] = useState('')
  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      fetch(`${API_BASE}/payroll/payslip-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` }, body: JSON.stringify({ design: cfg }) })
        .then(r => (r.ok ? r.text() : ''))
        .then(h => { if (live) setHtml(h) }).catch(() => {})
    }, 250)
    return () => { live = false; window.clearTimeout(t) }
  }, [cfg])
  return html
    ? <iframe className="tpl-payslip-frame" title="Payslip preview" srcDoc={html} sandbox="" tabIndex={-1}/>
    : <div className="tpl-payslip-frame tpl-payslip-loading">Loading payslip…</div>
}

/** Payslip templates exist only while the Payroll extension is installed */
function usePayrollInstalled() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    api.get<{ key: string; enabled: boolean }[]>('/config/flags')
      .then(f => setOn(f.some(x => x.key === 'payroll' && x.enabled))).catch(() => setOn(false))
  }, [])
  return on
}

/** Every template previews the real printed design */
function DocPreview({ cfg, type }: { cfg: TemplateConfig; type: TemplateType }) {
  if (type === 'payslip') return <PayslipPreview cfg={cfg}/>
  return type === 'letterpad' ? <LetterPreview cfg={cfg}/> : <InvoicePreview cfg={cfg} kind={type}/>
}

/* ─── Template defs ─────────────────────────────────────────────────────────── */
/** A4 page thumbnail scaled to the card's width (794px = A4 at 96 dpi) */
function CardThumb({ cfg, type }: { cfg: TemplateConfig; type: TemplateType }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.3)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => setScale(el.clientWidth / 794)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div className="tpl-thumb" ref={ref}>
      <div className="tpl-thumb-page" style={{ transform: `scale(${scale})` }}>
        <DocPreview cfg={cfg} type={type}/>
      </div>
    </div>
  )
}

const TEMPLATE_DEFS: { type: TemplateType; label: string; desc: string }[] = [
  { type: 'sales',     label: 'Sales Invoice',  desc: 'GST tax invoice for customer sales'                },
  { type: 'purchase',  label: 'Purchase Order',  desc: 'Purchase order sent to vendors'                   },
  { type: 'letterpad', label: 'Letter Pad',      desc: 'Official company letterhead for correspondence'   },
  { type: 'payslip',   label: 'Payslip',         desc: 'Monthly salary slip — PDF, email and WhatsApp'    },
]
const TYPE_LABEL: Record<TemplateType, string> = { sales: 'Sales Invoice', purchase: 'Purchase Order', letterpad: 'Letter Pad', payslip: 'Payslip' }

/* ─── Color swatches ─────────────────────────────────────────────────────────── */
const COLOR_PRESETS = [
  '#025864', '#4f46e5', '#0ea5e9', '#10b981', '#f59e0b',
  '#ef4444', '#8b5cf6', '#ec4899', '#64748b', '#0f172a',
]

/* ─── Editor sidebar: company (read-only) · brand kit (shared) · this document ─ */
const MAX_IMAGE_KB = 300

/** Upload / replace / remove one image (seal or signature) */
function ImageSlot({ label, hint, value, onChange, canWrite }: {
  label: string; hint: string; value: string; onChange: (v: string) => void; canWrite: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState('')
  const pick = (file?: File) => {
    setErr('')
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) { setErr('Use a PNG, JPG, WebP or SVG image.'); return }
    if (file.size > MAX_IMAGE_KB * 1024) { setErr(`Image must be under ${MAX_IMAGE_KB} KB.`); return }
    const reader = new FileReader()
    reader.onload = () => onChange(reader.result as string)
    reader.readAsDataURL(file)
  }
  return (
    <div className="tpl-image-slot">
      <button type="button" className={`tpl-image-box${value ? '' : ' is-empty'}`} disabled={!canWrite} onClick={() => ref.current?.click()}>
        {value ? <img src={value} alt={label}/> : <><Upload size={15} strokeWidth={1.6}/><span>Upload</span></>}
      </button>
      <div className="tpl-image-meta">
        <b>{label}</b>
        <span>{hint}</span>
        {canWrite && value && (
          <span className="tpl-image-actions">
            <button type="button" onClick={() => ref.current?.click()}>Replace</button>
            <button type="button" className="danger" onClick={() => onChange('')}>Remove</button>
          </span>
        )}
        {err && <span className="tpl-image-err">{err}</span>}
      </div>
      <input ref={ref} type="file" hidden accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }}/>
    </div>
  )
}

function EditorSidebar({ cfg, update, type, canWrite }: {
  cfg: TemplateConfig
  update: <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => void
  type: TemplateType
  canWrite: boolean
}) {
  const toggle = (key: 'showLogo' | 'showStamp' | 'showSignature' | 'showBankDetails' | 'showWatermark' | 'showLetterDate' | 'showToBlock' | 'showSubjectLine' | 'showVerifyQr'
    | 'showAttendance' | 'showEmployerContrib' | 'showYtd' | 'showTaxNote' | 'showEmpBank', label: string, note?: string) => (
    <label className="tpl-toggle">
      <input type="checkbox" checked={cfg[key]} onChange={e => update(key, e.target.checked)} disabled={!canWrite}/>
      <span>{label}{note && <small className="tpl-toggle-note">{note}</small>}</span>
    </label>
  )
  // Saved bank accounts (Settings → Finance) replace the free-text bank details
  const [hasBankAccounts, setHasBankAccounts] = useState(false)
  useEffect(() => { listBankAccounts().then(l => setHasBankAccounts(l.some(b => b.isDefault && b.status === 'Active'))).catch(() => {}) }, [])
  const docName = type === 'sales' ? 'sales documents' : type === 'purchase' ? 'purchase documents' : type === 'payslip' ? 'payslips' : 'letters'

  return (
    <div className="tpl-sidebar">
      <Section title="Company Details" icon={<Building2 size={13}/>}>
        <div className="tpl-company-card">
          {cfg.logoUrl ? <img src={cfg.logoUrl} alt="" className="tpl-company-logo"/> : <span className="tpl-company-logo is-text">{(cfg.companyName || 'Co').slice(0, 2).toUpperCase()}</span>}
          <div className="tpl-company-text">
            <b>{cfg.companyName || 'Your company'}</b>
            {cfg.tagline && <span>{cfg.tagline}</span>}
            {cfg.address && <span>{cfg.address}</span>}
            <span>{[cfg.phone, cfg.email].filter(Boolean).join(' · ')}</span>
            {cfg.gstNumber && <span>GSTIN {cfg.gstNumber}</span>}
          </div>
        </div>
        <p className="tpl-hint">
          Company details are edited in <b>Settings → General</b> and the logo in <b>Settings → Branding</b> — every document uses the same ones.
        </p>
      </Section>

      <Section title="Brand Kit" icon={<Palette size={13}/>}>
        <p className="tpl-hint tpl-hint--top"><span className="tpl-shared-badge">Shared</span> Used on every document — sales, purchase, letters{type === 'payslip' ? ' and payslips' : ''}.</p>
        <div className="tpl-field-label">Document colour</div>
        <div className="tpl-swatch-row">
          {COLOR_PRESETS.map(c => (
            <button key={c} type="button" className={`tpl-swatch${cfg.primaryColor === c ? ' active' : ''}`} style={{ background: c }} onClick={() => update('primaryColor', c)} title={c} disabled={!canWrite}/>
          ))}
          <input type="color" value={cfg.primaryColor} onChange={e => update('primaryColor', e.target.value)} disabled={!canWrite} className="tpl-color-picker" title="Custom colour"/>
        </div>
        <label className="tpl-field" style={{ marginTop: 10 }}>Font
          <select value={cfg.fontFamily} onChange={e => update('fontFamily', e.target.value as FontFamily)} disabled={!canWrite}>
            <option value="system">Modern Sans</option>
            <option value="serif">Classic Serif</option>
            <option value="mono">Monospace</option>
          </select>
        </label>
        <div className="tpl-field-label" style={{ marginTop: 10 }}>Font size</div>
        <div className="tpl-size-row" role="radiogroup" aria-label="Font size">
          {([['small', 'Small', 'A'], ['normal', 'Normal', 'A'], ['large', 'Large', 'A'], ['xlarge', 'Extra large', 'A']] as [FontSize, string, string][]).map(([v, label, glyph]) => (
            <button key={v} type="button" role="radio" aria-checked={cfg.fontSize === v} disabled={!canWrite}
              className={`tpl-size${cfg.fontSize === v ? ' active' : ''}`} onClick={() => update('fontSize', v)} title={`${label} — ${Math.round(FONT_SCALE[v] * 100)}%`}>
              <span style={{ fontSize: `${11 * FONT_SCALE[v] + (v === 'small' ? 0 : 1)}px` }}>{glyph}</span>{label}
            </button>
          ))}
        </div>
        <div className="tpl-field-label" style={{ marginTop: 12 }}>Seal &amp; signature</div>
        <ImageSlot label="Company seal / stamp" hint="Round PNG on a transparent background" value={cfg.stampUrl} onChange={v => update('stampUrl', v)} canWrite={canWrite}/>
        <ImageSlot label="Authorised signature" hint="Scan on white or transparent background" value={cfg.signatureUrl} onChange={v => update('signatureUrl', v)} canWrite={canWrite}/>
        <label className="tpl-field" style={{ marginTop: 8 }}>Signatory label
          <input value={cfg.signatureLabel} onChange={e => update('signatureLabel', e.target.value)} placeholder="Authorised Signatory" maxLength={60} disabled={!canWrite}/>
        </label>
        {hasBankAccounts ? (
          <div className="tpl-field" style={{ marginTop: 8 }}>Bank details
            <div className="tpl-bank-readonly">{cfg.bankDetails}</div>
            <small className="tpl-toggle-note">The default account from <b>Settings → Finance → Bank Accounts</b> — change or add accounts there.</small>
          </div>
        ) : (
        <label className="tpl-field" style={{ marginTop: 8 }}>Bank details
          <textarea rows={3} value={cfg.bankDetails} onChange={e => update('bankDetails', e.target.value)} maxLength={500} disabled={!canWrite}
            placeholder={'Bank: HDFC Bank, Anna Salai\nA/c No: 50100123456789 · IFSC: HDFC0001234\nUPI: company@hdfcbank'} style={{ resize: 'vertical' }}/>
          <small className="tpl-toggle-note">Or save your accounts in <b>Settings → Finance → Bank Accounts</b> — the default one is printed.</small>
        </label>
        )}
      </Section>

      {type === 'payslip' && (
        <Section title="Payslip Options" icon={<Wallet size={13}/>}>
          <p className="tpl-hint tpl-hint--top">Only for payslips — the PDF, email and WhatsApp copies all use this design.</p>
          {toggle('showLogo', 'Show logo')}
          {toggle('showAttendance', 'Show attendance', 'Days in month, days paid, loss of pay, leave')}
          {toggle('showEmpBank', 'Show employee bank account', 'Last 4 digits only')}
          {toggle('showEmployerContrib', 'Show employer contributions', 'PF / ESI paid by the company, and cost to company')}
          {toggle('showYtd', 'Show year-to-date totals', 'Gross, PF, TDS and net for the financial year')}
          {toggle('showTaxNote', 'Show income-tax working', 'Projected salary and tax for the year')}
          {toggle('showSignature', 'Show signature', cfg.signatureUrl ? undefined : 'Upload a signature in the Brand Kit')}
          {toggle('showStamp', 'Show seal', cfg.stampUrl ? undefined : 'Upload a seal in the Brand Kit')}
          {toggle('showWatermark', 'Show watermark')}
          {cfg.showWatermark && (
            <label className="tpl-field" style={{ marginTop: 4 }}>Watermark text
              <input value={cfg.watermarkText} onChange={e => update('watermarkText', e.target.value.toUpperCase())} placeholder="CONFIDENTIAL" maxLength={20} disabled={!canWrite}/>
            </label>
          )}
          <label className="tpl-field" style={{ marginTop: 8 }}>Footer note
            <input value={cfg.footerNote} onChange={e => update('footerNote', e.target.value)} placeholder="This is a computer-generated payslip…" maxLength={160} disabled={!canWrite}/>
          </label>
        </Section>
      )}

      {type !== 'payslip' && <Section title={type === 'letterpad' ? 'Letter Pad Options' : type === 'sales' ? 'Sales Document Options' : 'Purchase Document Options'} icon={<Settings2 size={13}/>}>
        <p className="tpl-hint tpl-hint--top">Only for {docName}.</p>
        {toggle('showLogo', 'Show logo')}
        {toggle('showStamp', 'Show seal', cfg.stampUrl ? undefined : 'Upload a seal in the Brand Kit')}
        {toggle('showSignature', 'Show signature', cfg.signatureUrl ? undefined : 'Upload a signature in the Brand Kit')}
        {type === 'sales' && toggle('showBankDetails', 'Show bank details', cfg.bankDetails.trim() ? undefined : 'Add a bank account in Settings → Finance')}
        {toggle('showWatermark', 'Show watermark')}
        {type !== 'letterpad' && toggle('showVerifyQr', 'Show verify QR', 'Anyone can check the document is genuine at your verify page')}
        {cfg.showWatermark && (
          <label className="tpl-field" style={{ marginTop: 4 }}>Watermark text
            <input value={cfg.watermarkText} onChange={e => update('watermarkText', e.target.value.toUpperCase())} placeholder="ORIGINAL" maxLength={20} disabled={!canWrite}/>
          </label>
        )}
        {type !== 'letterpad' && (
          <label className="tpl-field" style={{ marginTop: 8 }}>Terms &amp; conditions
            <textarea rows={4} value={cfg.termsText} onChange={e => update('termsText', e.target.value)} maxLength={1500} disabled={!canWrite} style={{ resize: 'vertical' }}/>
          </label>
        )}
        {type === 'letterpad' && (
          <label className="tpl-field" style={{ marginTop: 8 }}>Footer note
            <input value={cfg.footerNote} onChange={e => update('footerNote', e.target.value)} placeholder="e.g. Registered office: Chennai" maxLength={160} disabled={!canWrite}/>
          </label>
        )}
      </Section>}

      {type === 'letterpad' && (
        <Section title="Letter Design" icon={<Palette size={13}/>}>
          <div className="tpl-header-grid">
            {([
              { key: 'standard', label: 'Standard', desc: 'Classic letterhead with a colour rule' },
              { key: 'boss',     label: 'BOSS',     desc: 'Colour stripe, contact chips, dark footer' },
            ] as { key: LetterDesign; label: string; desc: string }[]).map(f => (
              <button key={f.key} type="button" className={`tpl-header-opt${cfg.letterDesign === f.key ? ' active' : ''}`} onClick={() => update('letterDesign', f.key)} disabled={!canWrite}>
                <span className="tpl-header-opt-label">{f.label}</span>
                <span className="tpl-header-opt-desc">{f.desc}</span>
              </button>
            ))}
          </div>
          {cfg.letterDesign === 'boss' && toggle('showVerifyQr', 'Show "Verify with us" QR', 'Opens the verify page with the letter number filled in')}
          {cfg.letterDesign === 'boss' && <p className="tpl-hint">The footer shows the company address, GSTIN, website and the footer note.</p>}
        </Section>
      )}

      {type === 'letterpad' && (
        <Section title="Letter Format" icon={<FileText size={13}/>}>
          <div className="tpl-header-grid">
            {([
              { key: 'plain',       label: 'Plain',       desc: 'Date · to · subject' },
              { key: 'formal',      label: 'Formal',      desc: 'Block format with Ref No' },
              { key: 'memo',        label: 'Memo',        desc: 'Internal memorandum' },
              { key: 'certificate', label: 'Certificate', desc: 'Award / recognition' },
            ] as { key: LetterFormat; label: string; desc: string }[]).map(f => (
              <button key={f.key} type="button" className={`tpl-header-opt${cfg.letterFormat === f.key ? ' active' : ''}`} onClick={() => update('letterFormat', f.key)} disabled={!canWrite}>
                <span className="tpl-header-opt-label">{f.label}</span>
                <span className="tpl-header-opt-desc">{f.desc}</span>
              </button>
            ))}
          </div>
          {cfg.letterFormat !== 'certificate' && (
            <>
              <label className="tpl-field" style={{ marginTop: 8 }}>Reference number
                <input value={cfg.letterRefNo} onChange={e => update('letterRefNo', e.target.value)} placeholder="LTR/2026/001" maxLength={40} disabled={!canWrite}/>
              </label>
              {toggle('showLetterDate', 'Show date')}
              {cfg.letterFormat !== 'memo' && toggle('showToBlock', 'Show "To" address block')}
              {cfg.letterFormat !== 'memo' && toggle('showSubjectLine', 'Show subject line')}
            </>
          )}
        </Section>
      )}
    </div>
  )
}

/* ─── Main page — template card selector ────────────────────────────────────── */
export default function TemplatesPage({ canWrite }: Props) {

  // Show each card with the organisation's saved design (refreshes when the editor tab saves)
  const [designs, setDesigns] = useState<Record<TemplateType, TemplateConfig> | null>(() => {
    const d = peekTemplateData()   // remembered design at once — no default-design flash while it loads
    return d ? { sales: templateFor('sales', d), purchase: templateFor('purchase', d), letterpad: templateFor('letterpad', d), payslip: templateFor('payslip', d) } : null
  })
  const payrollOn = usePayrollInstalled()
  const defs = TEMPLATE_DEFS.filter(d => d.type !== 'payslip' || payrollOn)
  useEffect(() => {
    const load = () => {
      clearTemplateCache()
      loadTemplateData().then(d => setDesigns({
        sales: templateFor('sales', d), purchase: templateFor('purchase', d), letterpad: templateFor('letterpad', d), payslip: templateFor('payslip', d),
      }))
    }
    load()
    const onStorage = (e: StorageEvent) => { if (e.key === 'boss_tpl_saved') load() }
    window.addEventListener('focus', load)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('focus', load); window.removeEventListener('storage', onStorage) }
  }, [])

  const openEditor = (type: TemplateType) => {
    window.open(`/template-editor?type=${type}&editable=1`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="module-card">

      <div className="tpl-cards-area">
        <div className="tpl-cards-header">
          <h2 className="tpl-cards-title">Document Templates</h2>
          <p className="tpl-cards-sub">Select a template to open the full editor in a focused tab — no distractions.</p>
        </div>
        <div className="tpl-cards-grid">
          {defs.map(def => (
            <div key={def.type} className="tpl-card" style={{ '--tpl-accent': designs?.[def.type]?.primaryColor ?? appPrimary() } as React.CSSProperties}>
              <button type="button" className="tpl-card-preview" onClick={() => canWrite && openEditor(def.type)}
                disabled={!canWrite} aria-label={`Open ${def.label} editor`}>
                {designs
                  ? <CardThumb cfg={designs[def.type]} type={def.type}/>
                  : <div className="tpl-thumb tpl-thumb--loading"/>}
              </button>
              <div className="tpl-card-body">
                <div className="tpl-card-head">
                  <span className="tpl-card-icon">
                    {def.type === 'sales' ? <FileText size={15}/> : def.type === 'purchase' ? <ShoppingCart size={15}/> : def.type === 'payslip' ? <Wallet size={15}/> : <Mail size={15}/>}
                  </span>
                  <div>
                    <div className="tpl-card-title">{def.label}</div>
                    <div className="tpl-card-desc">{def.desc}</div>
                  </div>
                </div>
                <button
                  className="coa-btn coa-btn-primary"
                  onClick={() => openEditor(def.type)}
                  disabled={!canWrite}
                  title={canWrite ? `Open ${def.label} editor` : 'Permission required'}
                >
                  <ExternalLink size={13}/> Open Editor
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ─── Standalone editor — rendered at /template-editor (new tab, no app shell) ─ */
export function TemplateEditorStandalone() {
  const initType = useMemo(() => {
    const p = new URLSearchParams(window.location.search).get('type') as TemplateType
    return (['sales', 'purchase', 'letterpad', 'payslip'] as TemplateType[]).includes(p) ? p : 'sales'
  }, [])

  const [type, setType] = useState<TemplateType>(initType)
  const [saved, setSaved] = useState(false)
  const [zoom, setZoom]   = useState(75)   // percent — 75% fits A4 nicely in the canvas

  const searchParams = useMemo(() => new URLSearchParams(window.location.search), [])
  const isEditable = useMemo(() => searchParams.get('editable') === '1' || searchParams.get('mode') === 'edit', [searchParams])
  const isPreviewOnly = !isEditable
  const editUrl = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('editable', '1')
    return `${window.location.pathname}?${params.toString()}`
  }, [])

  const [salesCfg,     setSalesCfg]     = useState<TemplateConfig>(() => peekTemplate('sales'))
  const [purchaseCfg,  setPurchaseCfg]  = useState<TemplateConfig>(() => peekTemplate('purchase'))
  const [letterpadCfg, setLetterpadCfg] = useState<TemplateConfig>(() => peekTemplate('letterpad'))
  const [payslipCfg,   setPayslipCfg]   = useState<TemplateConfig>(() => peekTemplate('payslip'))
  const payrollOn = usePayrollInstalled()
  const [saving, setSaving]   = useState(false)
  const [saveError, setSaveError] = useState('')
  const loaded = useRef(false)

  // Load the organisation's saved designs + company profile
  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    clearTemplateCache()
    loadTemplateData().then(d => {
      setSalesCfg(templateFor('sales', d))
      setPurchaseCfg(templateFor('purchase', d))
      setLetterpadCfg(templateFor('letterpad', d))
      setPayslipCfg(templateFor('payslip', d))
    })
  }, [])

  const cfg    = type === 'sales' ? salesCfg    : type === 'purchase' ? purchaseCfg    : type === 'payslip' ? payslipCfg    : letterpadCfg
  const setCfg = type === 'sales' ? setSalesCfg : type === 'purchase' ? setPurchaseCfg : type === 'payslip' ? setPayslipCfg : setLetterpadCfg

  const update = <K extends keyof TemplateConfig>(key: K, value: TemplateConfig[K]) => {
    setCfg(c => ({ ...c, [key]: value }))
    // Brand kit is shared by all three documents
    if ((BRAND_FIELDS as readonly string[]).includes(key)) {
      const share = (c: TemplateConfig) => ({ ...c, [key]: value })
      setSalesCfg(share); setPurchaseCfg(share); setLetterpadCfg(share); setPayslipCfg(share)
    }
    setSaved(false)
    setSaveError('')
  }

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    setSaveError('')
    try {
      // Brand kit (shared) + this document's own settings
      const { brand, doc } = splitDesign(cfg)
      await api.put('/config/doc-templates/brand', brand)
      await api.put(`/config/doc-templates/${type}`, doc)
      clearInvoiceBranding()
      clearTemplateCache()
      void loadTemplateData()   // refresh the remembered design, so pages opened next start from it
      try { localStorage.setItem('boss_tpl_saved', String(Date.now())) } catch { /* storage blocked */ }
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save the template')
    } finally {
      setSaving(false)
    }
  }

  /** Print only the A4 paper — opens a fresh window with just the paper HTML */
  const handlePrint = () => {
    const paperEl = document.querySelector('.tpl-paper') as HTMLElement | null
    if (!paperEl) return
    const win = window.open('', '_blank', 'width=900,height=700')
    if (!win) return
    // Collect all <style> and <link rel=stylesheet> from current document
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map(s => s.outerHTML)
      .join('\n')
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Print</title>${styles}
      <style>
        @page { margin: 0; size: A4 portrait; }
        body  { margin: 0; padding: 0; background: #fff; }
        .tpl-paper { box-shadow: none !important; width: 794px; min-height: 1123px; }
      </style>
    </head><body>${paperEl.outerHTML}</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => { win.print(); win.close() }, 400)
  }

  const typeLabel = TYPE_LABEL[type]

  return (
    <div className="tpl-standalone">

      {/* ── Slim topbar ── */}
      <div className="tpl-standalone-bar">
        <button className="tpl-standalone-close" onClick={() => window.close()} title="Close tab">✕</button>
        <span className="tpl-standalone-title">
          <FileText size={14}/> {typeLabel} Template
        </span>
        <div className="tpl-toolbar-divider"/>

        <div style={{ flex: 1 }}/>

        {isPreviewOnly ? (
          <>
            <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>Preview only</span>
            <button className="tpl-action-btn" onClick={handlePrint}>
              <Printer size={14}/> Print
            </button>
            <button className="tpl-action-btn primary" onClick={() => window.location.assign(editUrl)}>
              <FileText size={14}/> Edit template
            </button>
          </>
        ) : (
          <>
            <div className="tpl-type-group">
              {([
                { key: 'sales'     as TemplateType, label: 'Sales Invoice',  icon: <FileText     size={13}/> },
                { key: 'purchase'  as TemplateType, label: 'Purchase Order', icon: <ShoppingCart size={13}/> },
                { key: 'letterpad' as TemplateType, label: 'Letter Pad',     icon: <Mail         size={13}/> },
                ...(payrollOn || type === 'payslip' ? [{ key: 'payslip' as TemplateType, label: 'Payslip', icon: <Wallet size={13}/> }] : []),
              ]).map(t => (
                <button key={t.key} className={`tpl-type-btn${type === t.key ? ' active' : ''}`} onClick={() => { setType(t.key); setSaved(false) }}>
                  {t.icon} {t.label}
                </button>
              ))}
            </div>

            <div className="tpl-toolbar-divider"/>

            {type === 'letterpad' && (
              <div className="tpl-style-group">
                <span className="tpl-style-label">Design:</span>
                {([['standard', 'Standard'], ['boss', 'BOSS']] as [LetterDesign, string][]).map(([s, label]) => (
                  <button key={s} className={`tpl-style-btn${cfg.letterDesign === s ? ' active' : ''}`} onClick={() => update('letterDesign', s)}>{label}</button>
                ))}
              </div>
            )}
            {type !== 'letterpad' && (
              <div className="tpl-style-group">
                <span className="tpl-style-label">Style:</span>
                {(['modern', 'classic'] as LayoutStyle[]).map(s => (
                  <button key={s} className={`tpl-style-btn${cfg.layoutStyle === s ? ' active' : ''}`} onClick={() => update('layoutStyle', s)}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
            )}

            <div className="tpl-toolbar-divider"/>

            <button className="tpl-action-btn" onClick={handlePrint}>
              <Printer size={14}/> Print
            </button>
            {saveError && <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600, maxWidth: 260 }}>{saveError}</span>}
            <button className={`tpl-action-btn${saved ? ' saved' : ' primary'}`} onClick={handleSave} disabled={saving}>
              {saved ? <><CheckCircle2 size={14}/> Saved</> : <><Save size={14}/> {saving ? 'Saving…' : 'Save'}</>}
            </button>
          </>
        )}
      </div>

      {/* ── Split editor ── */}
      <div className={`tpl-editor${isPreviewOnly ? ' tpl-editor--preview' : ''}`}>
        {isEditable && <EditorSidebar cfg={cfg} update={update} type={type} canWrite={true} />}

        {/* A4 canvas */}
        <div className="tpl-canvas">
          {/* Zoom bar */}
          <div className="tpl-zoom-bar">
            <button className="tpl-zoom-btn" onClick={() => setZoom(z => Math.max(40, z - 10))} title="Zoom out" disabled={zoom <= 40}>−</button>
            <span className="tpl-zoom-label">{zoom}%</span>
            <button className="tpl-zoom-btn" onClick={() => setZoom(z => Math.min(150, z + 10))} title="Zoom in" disabled={zoom >= 150}>+</button>
            <button className="tpl-zoom-reset" onClick={() => setZoom(75)} title="Reset zoom">↺</button>
          </div>
          <div className="tpl-canvas-inner">
            <div className="tpl-paper-label">
              {typeLabel} — Live Preview
              <span className="tpl-paper-badge">{type === 'letterpad' ? `${cfg.letterDesign === 'boss' ? 'BOSS · ' : ''}${cfg.letterFormat}` : cfg.layoutStyle}</span>
            </div>
            <div style={{ transformOrigin: 'top center', transform: `scale(${zoom / 100})`, marginBottom: `${(zoom / 100 - 1) * 1123}px` }}>
              <div className="tpl-paper">
                <DocPreview cfg={cfg} type={type} />
              </div>
            </div>
          </div>
        </div>
      </div>

    </div>
  )
}
