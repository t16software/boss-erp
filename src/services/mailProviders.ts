// ─── Outgoing mail providers ──────────────────────────────────────────────────
// Business Control → Email: pick the provider (or detect it from the email address)
// and the SMTP server, port and encryption are filled in.
// Port 465 = TLS from the start; 587 = STARTTLS. The server treats both as encrypted.

export type MailProvider = {
  id: string
  label: string
  host: string
  port: number
  /** What to use as the password — shown under the form */
  note: string
}

export const MAIL_PROVIDERS: MailProvider[] = [
  { id: 'gmail',     label: 'Gmail (personal)',            host: 'smtp.gmail.com',            port: 587, note: 'Use a Gmail App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password.' },
  { id: 'google',    label: 'Google Workspace',            host: 'smtp.gmail.com',            port: 587, note: 'Use an App Password for the mailbox (needs 2-Step Verification). Your Workspace admin must allow it.' },
  { id: 'microsoft', label: 'Microsoft 365 / Exchange',    host: 'smtp.office365.com',        port: 587, note: 'Use the mailbox password. Your Microsoft 365 admin must turn on "Authenticated SMTP" for this mailbox.' },
  { id: 'outlook',   label: 'Outlook.com / Hotmail',       host: 'smtp-mail.outlook.com',     port: 587, note: 'Use the account password, or an app password if two-step verification is on.' },
  { id: 'godaddy',   label: 'GoDaddy Workspace Email',     host: 'smtpout.secureserver.net',  port: 465, note: 'Use the full email address and its mailbox password.' },
  { id: 'titan',     label: 'Titan (Hostinger / GoDaddy Professional Email)', host: 'smtp.titan.email', port: 465, note: 'Use the full email address and its mailbox password.' },
  { id: 'hostinger', label: 'Hostinger Email',             host: 'smtp.hostinger.com',        port: 465, note: 'Use the full email address and its mailbox password (hPanel → Emails).' },
  { id: 'zoho-in',   label: 'Zoho Mail (India)',           host: 'smtp.zoho.in',              port: 465, note: 'Use an app-specific password if two-factor sign-in is on (Zoho Accounts → Security).' },
  { id: 'zoho',      label: 'Zoho Mail (global)',          host: 'smtp.zoho.com',             port: 465, note: 'Use an app-specific password if two-factor sign-in is on (Zoho Accounts → Security).' },
  { id: 'zoho-eu',   label: 'Zoho Mail (Europe)',          host: 'smtp.zoho.eu',              port: 465, note: 'Use an app-specific password if two-factor sign-in is on (Zoho Accounts → Security).' },
  { id: 'yahoo',     label: 'Yahoo Mail',                  host: 'smtp.mail.yahoo.com',       port: 465, note: 'Use a Yahoo app password (Account security → Generate app password).' },
  { id: 'icloud',    label: 'iCloud Mail',                 host: 'smtp.mail.me.com',          port: 587, note: 'Use an app-specific password from appleid.apple.com.' },
  { id: 'brevo',     label: 'Brevo (Sendinblue)',          host: 'smtp-relay.brevo.com',      port: 587, note: 'Username is your Brevo SMTP login; password is an SMTP key (Brevo → SMTP & API).' },
  { id: 'ses',       label: 'Amazon SES (Mumbai)',         host: 'email-smtp.ap-south-1.amazonaws.com', port: 587, note: 'Use SES SMTP credentials (SES console → SMTP settings), not your AWS keys. Change the region in the host if yours differs.' },
]

export const providerById = (id: string | null | undefined) => MAIL_PROVIDERS.find(p => p.id === id)

/** The provider whose server matches these settings, if any */
export const providerForHost = (host: string, port: number) =>
  MAIL_PROVIDERS.find(p => p.host === host.trim().toLowerCase() && p.port === port)
