/**
 * "Verify this document" block printed on sales / purchase documents (invoice sheet and the other
 * document pages): a QR that opens /verify/<org>?doc=<no>&type=<type>, and the address to type in.
 * Inline styles, so the emailed PDF (mailDoc.documentHtml) carries it unchanged.
 * Switched off per template: Templates → <document> → "Show verify QR".
 */
import { useMemo } from 'react'
import { useVerifyCode, verifyPageUrl, verifyQr, verifyShortUrl } from '../../services/verifyLink'

export function VerifyBlock({ docNo, docType, color = '#1d4ed8', align = 'center' }: { docNo?: string; docType?: string; color?: string; align?: 'center' | 'left' }) {
  const code = useVerifyCode(!!docNo)
  const url = code && docNo ? verifyPageUrl(code, docNo, docType) : ''
  const qr = useMemo(() => (url ? verifyQr(url) : ''), [url])
  if (!qr) return null
  return (
    <div className="doc-verify" style={{ display: 'flex', flexDirection: align === 'center' ? 'column' : 'row', alignItems: 'center', gap: align === 'center' ? 3 : 10, textAlign: align === 'center' ? 'center' : 'left', breakInside: 'avoid' }}>
      <img src={qr} alt="Verify QR code" style={{ width: 72, height: 72, imageRendering: 'pixelated', flex: 'none' }}/>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, lineHeight: 1.25 }}>
        <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color }}>Verify this document</span>
        <span style={{ fontSize: 9, color: '#334155' }}>Scan, or visit {verifyShortUrl(url)}</span>
      </div>
    </div>
  )
}
