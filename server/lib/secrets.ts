/**
 * Encrypt small secrets (e.g. an organisation's SMTP password) before storing them.
 * AES-256-GCM with a key derived from the server's JWT_SECRET; output "v1:iv:tag:data" (base64).
 */
import crypto from 'node:crypto'

const key = () => crypto.createHash('sha256').update(`boss-erp-secrets:${process.env.JWT_SECRET ?? ''}`).digest()

export function encryptSecret(plain: string): string {
  if (!plain) return ''
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':')
}

export function decryptSecret(stored: string): string {
  if (!stored) return ''
  const [v, iv, tag, data] = stored.split(':')
  if (v !== 'v1' || !iv || !tag || !data) return ''
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
  } catch { return '' }
}
