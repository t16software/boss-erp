/**
 * Public verify link printed on documents: /verify/<org code>?doc=<number>&type=<document type>
 * (VerifyDocumentPage; server: routes/docVerify.ts). The QR is an embedded GIF, so print and the
 * emailed PDF keep it.
 */
import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { api } from './api'

let codeCache: Promise<string> | null = null
/** The organisation's code for its verify link (asked once per page load) */
export function loadVerifyCode(): Promise<string> {
  codeCache ??= api.get<{ code: string }>('/letters/verify-code').then(r => r.code || '').catch(() => { codeCache = null; return '' })
  return codeCache
}
export function useVerifyCode(enabled = true): string {
  const [code, setCode] = useState('')
  useEffect(() => { if (enabled) void loadVerifyCode().then(setCode) }, [enabled])
  return code
}

export function verifyPageUrl(orgCode: string, docNo?: string, docType?: string): string {
  const q = new URLSearchParams()
  if (docNo) q.set('doc', docNo)
  if (docNo && docType) q.set('type', docType)
  const qs = q.toString()
  return `${window.location.origin}/verify/${encodeURIComponent(orgCode)}${qs ? `?${qs}` : ''}`
}
/** The address without the scheme and the document part — short enough to print under a QR */
export const verifyShortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\?.*$/, '')

export function verifyQr(url: string): string {
  try {
    const q = qrcode(0, 'M'); q.addData(url); q.make()
    return q.createDataURL(4, 0)
  } catch { return '' }
}

/** Document types the public page can verify (server DOCS in routes/docVerify.ts) */
export const VERIFIABLE = new Set(['letter', 'invoice', 'proforma', 'proposal', 'sales-order', 'delivery', 'packing-list', 'credit-note', 'debit-note', 'purchase-order', 'pos-receipt'])
