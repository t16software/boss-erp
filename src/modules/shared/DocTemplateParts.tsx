/**
 * Printed-document pieces driven by the organisation's template (Business Control → Templates):
 * letterhead, bank details / terms / signature block, footer and watermark.
 * Used by SalesPdfViewer and PurchasePdfViewer.
 */
import type { CSSProperties } from 'react'
import type { TemplateConfig } from '../../services/docTemplates'

/** Logo + company name, tagline, address and contacts (left side of the document header) */
export function DocLetterhead({ cfg }: { cfg: TemplateConfig }) {
  const initials = (cfg.companyName || 'Co').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
  const contact = [cfg.phone && `Ph: ${cfg.phone}`, cfg.email, cfg.website].filter(Boolean).join('  ·  ')
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
      {cfg.showLogo && (cfg.logoUrl
        ? <img src={cfg.logoUrl} alt="" style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: 8, flexShrink: 0 }}/>
        : <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 52, height: 52, borderRadius: 10, background: cfg.primaryColor, color: '#fff', fontWeight: 800, fontSize: '1.15rem', flexShrink: 0 }}>{initials}</span>)}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: '1.3rem', color: '#0f172a', letterSpacing: '-0.4px', lineHeight: 1.2 }}>{cfg.companyName || 'Your Company'}</div>
        {cfg.tagline && <div style={{ fontSize: '0.78rem', color: cfg.primaryColor, fontWeight: 600, marginTop: 2 }}>{cfg.tagline}</div>}
        {cfg.address && <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: 4, whiteSpace: 'pre-line' }}>{cfg.address}</div>}
        {contact && <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: 2 }}>{contact}</div>}
        {cfg.gstNumber && <div style={{ fontSize: '0.74rem', color: '#334155', marginTop: 2, fontWeight: 600 }}>GSTIN: {cfg.gstNumber}</div>}
      </div>
    </div>
  )
}

/** Bank details, terms, signature + stamp. `terms` (the document's own) wins over the template's. */
export function DocClosing({ cfg, terms, showBank = true, showTerms = true, signatureLabel }: { cfg: TemplateConfig; terms?: string; showBank?: boolean; showTerms?: boolean; signatureLabel?: string }) {
  const termsText = showTerms ? (terms ?? '').trim() || cfg.termsText.trim() : ''
  const bank = showBank && cfg.showBankDetails && cfg.bankDetails.trim()
  return (
    <div style={{ marginTop: '1.5rem', display: 'grid', gridTemplateColumns: '1fr auto', gap: '1.25rem', alignItems: 'end', breakInside: 'avoid' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', minWidth: 0 }}>
        {bank && (
          <div style={{ padding: '0.7rem 0.85rem', borderRadius: 6, background: '#f8fafc', borderLeft: `3px solid ${cfg.primaryColor}` }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', color: cfg.primaryColor, marginBottom: 4, letterSpacing: '0.05em' }}>Bank Details</div>
            <div style={{ fontSize: '0.78rem', color: '#334155', lineHeight: 1.6, whiteSpace: 'pre-line', fontWeight: 600 }}>{bank}</div>
          </div>
        )}
        {termsText && (
          <div>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 4, letterSpacing: '0.05em' }}>Terms &amp; Conditions</div>
            <div style={{ fontSize: '0.76rem', color: '#475569', whiteSpace: 'pre-line', lineHeight: 1.55 }}>{termsText}</div>
          </div>
        )}
      </div>
      {cfg.showSignature && (
        <div style={{ textAlign: 'center', minWidth: 180 }}>
          <div style={{ fontSize: '0.76rem', color: '#334155', marginBottom: 4 }}>For <b>{cfg.companyName || 'Your Company'}</b></div>
          <div style={{ position: 'relative', height: 58, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {cfg.showStamp && cfg.stampUrl && <img src={cfg.stampUrl} alt="" style={{ width: 56, height: 56, objectFit: 'contain', opacity: 0.85 }}/>}
            {cfg.signatureUrl && <img src={cfg.signatureUrl} alt="" style={{ maxHeight: 48, maxWidth: 130, objectFit: 'contain' }}/>}
          </div>
          <div style={{ borderTop: '1px solid #94a3b8', paddingTop: 4, fontSize: '0.74rem', color: '#475569', fontWeight: 600 }}>{signatureLabel ?? cfg.signatureLabel}</div>
        </div>
      )}
    </div>
  )
}

/** Footer line: the template's note + company contacts */
export function DocFooter({ cfg }: { cfg: TemplateConfig }) {
  return (
    <div style={{ marginTop: '1.75rem', paddingTop: '0.6rem', borderTop: `2px solid ${cfg.primaryColor}`, display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.72rem', color: '#64748b' }}>
      <span>{cfg.footerNote}</span>
      <span>{[cfg.companyName, cfg.gstNumber && `GSTIN ${cfg.gstNumber}`].filter(Boolean).join(' · ')}</span>
    </div>
  )
}

/**
 * Diagonal watermark — the one used by every document (sales / purchase PDFs, quick invoice,
 * letters). Styled by `.doc-watermark` in App.css: drawn faintly over the content so tables
 * can't hide it, sized to fit the page width whatever the text length, and repeated on every
 * printed page. The page root must be position: relative.
 */
export function Watermark({ text, color }: { text: string | null | undefined; color: string }) {
  const t = (text ?? '').trim()
  if (!t) return null
  return (
    <div className="doc-watermark" aria-hidden style={{ '--wm-color': color, '--wm-len': Math.max(t.length, 5) } as CSSProperties}>
      <span>{t}</span>
    </div>
  )
}

/** The template's watermark (Templates → this document → Show watermark) */
export function DocWatermark({ cfg }: { cfg: TemplateConfig }) {
  if (!cfg.showWatermark) return null
  return <Watermark text={cfg.watermarkText} color={cfg.primaryColor}/>
}
