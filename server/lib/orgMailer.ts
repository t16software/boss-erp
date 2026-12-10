/**
 * Outgoing mail for an organisation, using its SMTP settings from Business Control → Email
 * (system_config.email_settings; password stored encrypted). Shared by the "Send test email"
 * button and by documents sent from the app (invoices, quotations, purchase orders, letters).
 */
import nodemailer from 'nodemailer'
import pool from '../db.js'
import { decryptSecret } from './secrets.js'

export type EmailSettings = {
  enabled: boolean; smtpHost: string; smtpPort: number; username: string
  fromEmail: string; fromName: string; useTls: boolean; passwordEnc?: string
}
export const EMAIL_DEFAULTS: EmailSettings = { enabled: false, smtpHost: '', smtpPort: 587, username: '', fromEmail: '', fromName: '', useTls: true }
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function loadEmail(tenantId: number): Promise<EmailSettings> {
  const { rows } = await pool.query('SELECT email_settings FROM system_config WHERE tenant_id = $1', [tenantId])
  return { ...EMAIL_DEFAULTS, ...(rows[0]?.email_settings ?? {}) }
}

/** Ready to send: switched on, with a host and a From address */
export const isMailReady = (s: EmailSettings) => s.enabled && !!s.smtpHost && EMAIL_RE.test(s.fromEmail)

/** SMTP connection (password: the one given, else the stored one) */
export function makeTransport(s: EmailSettings, password?: string) {
  return nodemailer.createTransport({
    host: s.smtpHost, port: s.smtpPort,
    secure: s.smtpPort === 465,            // 465 = TLS from the start; 587 / 25 upgrade with STARTTLS
    requireTLS: s.useTls && s.smtpPort !== 465,
    auth: s.username ? { user: s.username, pass: password || decryptSecret(s.passwordEnc ?? '') } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  })
}

export const mailFrom = (s: EmailSettings) => (s.fromName ? `"${s.fromName.replace(/"/g, '')}" <${s.fromEmail}>` : s.fromEmail)

/** A sending error in plain words, with a hint for the usual causes */
export function mailErrorMessage(err: unknown): string {
  const e = err as { message?: string; code?: string }
  const hint = e.code === 'EDNS' || /ENOTFOUND/.test(e.message ?? '') ? ' — the SMTP host name was not found; check it for typos.'
             : e.code === 'EAUTH' ? ' — check the username (the full email address) and password. Gmail needs an App Password; in a .env file, quote a password that contains # or spaces.'
             : e.code === 'ECONNECTION' || e.code === 'ETIMEDOUT' || e.code === 'ESOCKET' ? ' — check the host and port, and that the server allows outgoing mail.'
             : e.code === 'EENVELOPE' ? ' — a recipient address was refused by the mail server.'
             : ''
  return `Could not send: ${e.message ?? 'unknown error'}${hint}`
}
