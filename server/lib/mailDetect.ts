/**
 * Which company hosts the mail for an email address — from the domain's MX records.
 * Lets Business Control → Email fill in the right SMTP server instead of guessing
 * (e.g. t16software.com → MX smtp.secureserver.net → GoDaddy, not Titan).
 * Provider ids match src/services/mailProviders.ts.
 */
import { promises as dns, Resolver } from 'node:dns'

// Free mailbox domains: the address itself tells the provider
const BY_DOMAIN: Record<string, string> = {
  'gmail.com': 'gmail', 'googlemail.com': 'gmail',
  'outlook.com': 'outlook', 'hotmail.com': 'outlook', 'live.com': 'outlook', 'msn.com': 'outlook',
  'yahoo.com': 'yahoo', 'yahoo.co.in': 'yahoo', 'ymail.com': 'yahoo', 'rocketmail.com': 'yahoo',
  'icloud.com': 'icloud', 'me.com': 'icloud', 'mac.com': 'icloud',
  'zoho.com': 'zoho', 'zohomail.com': 'zoho', 'zohomail.in': 'zoho-in',
}

// Company domains: recognise the mail host in the MX records
const BY_MX: [RegExp, string][] = [
  [/(^|\.)(google\.com|googlemail\.com)$/, 'google'],
  [/(^|\.)(outlook\.com|office365\.us)$/, 'microsoft'],
  [/(^|\.)secureserver\.net$/, 'godaddy'],
  [/(^|\.)titan\.email$/, 'titan'],
  [/(^|\.)hostinger\.(com|in)$/, 'hostinger'],
  [/(^|\.)zoho\.in$/, 'zoho-in'],
  [/(^|\.)zoho\.eu$/, 'zoho-eu'],
  [/(^|\.)zoho\.com$/, 'zoho'],
  [/(^|\.)yahoodns\.net$/, 'yahoo'],
  [/(^|\.)icloud\.com$/, 'icloud'],
]

async function mxHosts(domain: string): Promise<string[]> {
  const sort = (r: { exchange: string; priority: number }[]) => r.sort((a, b) => a.priority - b.priority).map(x => x.exchange.toLowerCase())
  try {
    return sort(await dns.resolveMx(domain))
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') return []
    // The machine's own DNS refused or failed — ask public resolvers instead
    const r = new Resolver({ timeout: 4000, tries: 2 })
    r.setServers(['1.1.1.1', '8.8.8.8'])
    return sort(await new Promise((resolve, reject) => r.resolveMx(domain, (e, a) => (e ? reject(e) : resolve(a)))))
  }
}

export async function detectMailProvider(email: string): Promise<{ domain: string; provider: string | null; mx: string[] }> {
  const domain = email.trim().toLowerCase().split('@')[1] ?? ''
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw Object.assign(new Error('Enter a full email address, e.g. you@company.com'), { status: 400 })
  if (BY_DOMAIN[domain]) return { domain, provider: BY_DOMAIN[domain], mx: [] }
  let mx: string[] = []
  try { mx = await mxHosts(domain) } catch { /* DNS unavailable — report not detected */ }
  const provider = mx.map(h => BY_MX.find(([re]) => re.test(h))?.[1]).find(Boolean) ?? null
  return { domain, provider, mx }
}
