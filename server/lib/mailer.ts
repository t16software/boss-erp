/**
 * Thin nodemailer wrapper.
 * Configure via environment variables:
 *   SMTP_HOST     (default: smtp.ethereal.email for dev)
 *   SMTP_PORT     (default: 587)
 *   SMTP_SECURE   (default: false)
 *   SMTP_USER
 *   SMTP_PASS
 *   SMTP_FROM     (default: noreply@freerp.app)
 */
import nodemailer, { type Transporter } from 'nodemailer'

function createTransporter() {
  const host = process.env.SMTP_HOST
  if (!host) {
    // Dev fallback — logs the email to console instead of sending
    return null
  }
  return nodemailer.createTransport({
    host,
    port: parseInt(process.env.SMTP_PORT ?? '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  })
}

const FROM = process.env.SMTP_FROM ?? 'BOSS Cloud <noreply@freerp.app>'

/** The platform's own SMTP (.env SMTP_*) for system notifications, or null when it isn't set */
export function platformMailer(): { transport: Transporter; from: string } | null {
  const transport = createTransporter()
  return transport ? { transport, from: FROM } : null
}

/** What the platform mailer is set to (never the password) — for the Super Admin's Email screen */
export function platformMailStatus() {
  return {
    configured: !!process.env.SMTP_HOST,
    host:   process.env.SMTP_HOST ?? '',
    port:   parseInt(process.env.SMTP_PORT ?? '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user:   process.env.SMTP_USER ?? '',
    hasPassword: !!process.env.SMTP_PASS,
    from:   FROM,
  }
}

/** Connect with the server's SMTP settings and send a short test message. Throws the mail server's error. */
export async function sendPlatformTestEmail(to: string) {
  const transporter = createTransporter()
  if (!transporter) throw Object.assign(new Error('SMTP_HOST is not set on the server — add the SMTP_* settings to .env and restart the server.'), { status: 400 })
  await transporter.verify()      // login first: a clear error for a wrong host, port or password
  const s = platformMailStatus()
  await transporter.sendMail({
    from: FROM, to,
    subject: 'BOSS Cloud — platform email test',
    html: `
      <div style="font-family:sans-serif;max-width:520px;margin:auto">
        <h2 style="color:#1e1b6e">Platform email works</h2>
        <p>This test came from your BOSS Cloud server. Sign-up welcome emails and password resets will be sent the same way.</p>
        <table style="font-size:0.9em;color:#374151">
          <tr><td style="padding:2px 12px 2px 0">Server</td><td>${s.host}:${s.port}${s.secure ? ' (TLS)' : ' (STARTTLS)'}</td></tr>
          <tr><td style="padding:2px 12px 2px 0">From</td><td>${FROM.replace(/</g, '&lt;')}</td></tr>
          <tr><td style="padding:2px 12px 2px 0">Sent</td><td>${new Date().toISOString()}</td></tr>
        </table>
      </div>`,
  })
}

export async function sendWelcomeEmail(opts: {
  to: string
  orgName: string
  adminName: string
  password: string
}) {
  const { to, orgName, adminName, password } = opts

  const html = `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto">
      <h2 style="color:#1e1b6e">Welcome to BOSS Cloud, ${adminName}!</h2>
      <p>Your organisation <strong>${orgName}</strong> has been created successfully.</p>
      <p>Here are your login credentials:</p>
      <table style="border-collapse:collapse;width:100%;margin:1rem 0">
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600">Email</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0">${to}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600">Password</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;font-family:monospace;font-size:1.1em">${password}</td>
        </tr>
      </table>
      <p style="color:#6b7280;font-size:0.9em">
        Please log in and change your password from your profile settings.
      </p>
      <p style="color:#9ca3af;font-size:0.8em">— The BOSS Cloud Team</p>
    </div>
  `

  const transporter = createTransporter()

  if (!transporter) {
    // Dev mode — print to console
    console.log('\n========== WELCOME EMAIL (dev) ==========')
    console.log(`To:       ${to}`)
    console.log(`Org:      ${orgName}`)
    console.log(`Password: ${password}`)
    console.log('=========================================\n')
    return
  }

  await transporter.sendMail({
    from: FROM,
    to,
    subject: `Welcome to BOSS Cloud — your login details for ${orgName}`,
    html,
  })
}

export async function sendPasswordResetEmail(opts: {
  to: string
  name: string
  password: string
}) {
  const { to, name, password } = opts

  const html = `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto">
      <h2 style="color:#1e1b6e">Password Reset — BOSS Cloud</h2>
      <p>Hi <strong>${name}</strong>,</p>
      <p>Your password has been reset by an administrator. Use the credentials below to log in:</p>
      <table style="border-collapse:collapse;width:100%;margin:1rem 0">
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600">Email</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0">${to}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600">New Password</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;font-family:monospace;font-size:1.1em">${password}</td>
        </tr>
      </table>
      <p style="color:#6b7280;font-size:0.9em">
        Please log in and change your password from your profile settings.
      </p>
      <p style="color:#9ca3af;font-size:0.8em">— The BOSS Cloud Team</p>
    </div>
  `

  const transporter = createTransporter()

  if (!transporter) {
    console.log('\n========== PASSWORD RESET EMAIL (dev) ==========')
    console.log(`To:           ${to}`)
    console.log(`New Password: ${password}`)
    console.log('================================================\n')
    return
  }

  await transporter.sendMail({
    from: FROM,
    to,
    subject: 'Your BOSS Cloud password has been reset',
    html,
  })
}
