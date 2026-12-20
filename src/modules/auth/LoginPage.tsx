import { useState, useEffect } from 'react'
import type { FormEvent, CSSProperties } from 'react'
import { Eye, EyeOff, ArrowRight, Mail, Lock, ShieldCheck, TrendingUp, Clock3, Wallet, Rocket, AlertTriangle, CheckCircle2, Cloud, ShoppingCart, Truck, Boxes, BookOpen, Users, Store, Percent, BarChart3 } from 'lucide-react'
import type { AppUser } from '../../types'
import { api, setToken } from '../../services/api'
import { isInstalledApp } from '../../services/pullToRefresh'
import { fetchLook } from '../../services/lookCache'
import { DEMO_CREDENTIALS, USERS } from '../../services/store'
import { loadHostBranding, storedHostBranding, platformUrl, type HostBranding } from '../../services/branding'
import { VersionTag } from '../shared/WhatsNew'

type Props = {
  onLogin:  (user: AppUser) => void
  onSignup?: () => void
}

const KEEP_KEY = 'boss_keep_signed_in'

/** Modules shown travelling round the cloud in the sign-in graphic */
const ORBIT = [
  { icon: ShoppingCart, label: 'Sales' }, { icon: Truck, label: 'Purchases' }, { icon: Boxes, label: 'Inventory' },
  { icon: BookOpen, label: 'Accounts' }, { icon: Users, label: 'HR & Payroll' }, { icon: Store, label: 'POS' },
  { icon: Percent, label: 'GST' }, { icon: BarChart3, label: 'Reports' },
]

export default function LoginPage({ onLogin, onSignup }: Props) {
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const [showPwd, setShowPwd]   = useState(false)
  // "Keep me signed in on this device" (7 days) — the last choice on this device is remembered
  const [remember, setRemember] = useState(() => { try { return localStorage.getItem(KEEP_KEY) === '1' } catch { return false } })
  // Which organisation this address belongs to (acme.<domain>) — its logo, name and colour.
  // Until that is known nothing platform-branded is shown (no BOSS logo, no sign-up), so an
  // organisation's address never flashes the defaults; a repeat visit opens branded at once.
  const [brand, setBrand]       = useState<HostBranding | null>(storedHostBranding)
  useEffect(() => {
    loadHostBranding().then(b => {
      setBrand(b)
      if (b.tenant) document.title = `${b.tenant.name} — Sign in`
    })
  }, [])
  const resolved = brand !== null
  const org = brand?.tenant ?? null
  const blocked = !!brand?.unknown || !!org?.suspended
  // The organisation's colours drive the button, links and focus rings
  const orgStyle = org ? { '--lp-primary': org.primaryColor || '#2f55e6', '--lp-accent': org.accentColor || org.primaryColor || '#2f55e6' } as CSSProperties : undefined
  const initials = org ? (org.logoText || org.name).slice(0, 2).toUpperCase() : ''

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (blocked) return
    setError('')
    setLoading(true)
    try {
      const res = await api.post<{ token: string; user: { id: number; tenantId: number; name: string; email: string; role: string; mustChangePassword?: boolean
        support?: AppUser['support'] } }>(
        '/auth/login',
        { email: email.trim().toLowerCase(), password, host: window.location.host, remember, installed: isInstalledApp() },
      )
      try { localStorage.setItem(KEEP_KEY, remember ? '1' : '0') } catch { /* private mode */ }
      setToken(res.token)
      const appUser: AppUser = {
        id:        res.user.id,
        name:      res.user.name,
        email:     res.user.email,
        role:      res.user.role as AppUser['role'],
        tenantId:  res.user.tenantId,
        status:    'Active',
        lastLogin: new Date().toISOString().slice(0, 16),
        mustChangePassword: res.user.mustChangePassword === true,
        // Super Admin signing in at an organisation's address: a platform support session
        ...(res.user.support ? { support: res.user.support } : {}),
      }
      // Theme, language and custom wording first, so the app opens already customised
      await fetchLook(res.user.tenantId).catch(() => {})
      onLogin(appUser)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed.'
      const isNetworkError = err instanceof TypeError || msg === 'Failed to fetch' || msg.includes('NetworkError')
      // Backend unreachable OR database not seeded (401 for known demo user) →
      // fall back to in-memory demo session so the app is usable out of the box.
      const normalised = email.trim().toLowerCase()
      if (isNetworkError || msg === 'Invalid credentials') {
        if (DEMO_CREDENTIALS[normalised] === password) {
          const mockUser = USERS.find(u => u.email === normalised)
          if (mockUser) { onLogin(mockUser); return }
        }
      }
      if (isNetworkError) {
        setError('Server unreachable. Use a demo account (password: "demo") to continue offline.')
      } else {
        setError(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={`lp-shell lp-shell--brand${org ? ' lp-shell--org' : ''}${resolved ? '' : ' lp-shell--pending'}`} style={orgStyle}>

      {/* ── Left brand panel: BOSS — the same on every address (the form on the right is the organisation's) ── */}
      <div className="lpx-left">
        <div className="lpx-rings" aria-hidden="true">
          <span /><span /><span /><span />
          {/* The cloud in the main circle, and the modules travelling round it */}
          <div className="lpx-core"><Cloud size={44} strokeWidth={2.2} /></div>
          <div className="lpx-orbit">
            {ORBIT.map(({ icon: Icon, label }, i) => (
              <div key={label} className="lpx-orbit-item" style={{ '--a': `${(360 / ORBIT.length) * i}deg` } as CSSProperties} title={label}>
                <span className="lpx-orbit-chip"><Icon size={15} strokeWidth={2.2} /></span>
              </div>
            ))}
          </div>
        </div>
        <div className="lpx-glow" aria-hidden="true" />

        <div className="lpx-top">
          {/* Wordmark + the tagline as text (readable at any size, unlike the tagline drawn into boss-logo.png) */}
          <div className="boss-brand" role="img" aria-label="BOSS Cloud — Business Operating System Software">
            <span className="boss-brand-row">
              <img src="/brand/boss-wordmark.png" alt="" />
              <span className="lpx-cloud-badge" title="Cloud-based"><Cloud size={18} strokeWidth={2.4} aria-hidden="true" /></span>
            </span>
            <span className="boss-brand-tag">Business Operating System Software</span>
          </div>
        </div>

        <div className="lpx-body">
          <h1 className="lpx-title">
            Your business,<br />
            on <span className="lpx-accent">one operating system.</span>
          </h1>
          <p className="lpx-sub">
            <b>BOSS <span className="lpx-cloud-word">Cloud</span> — the Business Operating System Software</b> — a{' '}
            <b className="lpx-cloud-word">cloud-based application</b> that brings
            everything your business runs on into one secure place, ready on any device with nothing to install.
            It takes care of the routine work, keeps every number up to date and shows
            you, every day, where you stand — so your time goes into customers and growth, not paperwork.
          </p>

          <div className="lpx-why">
            <div className="lpx-why-title">Why businesses choose BOSS</div>
            <ul className="lpx-why-list">
              {[
                'GST-ready from day one',
                'Your own logo, colours and web address',
                'The right access for every team member',
                'A private database for your business',
                'Starts simple, grows with you',
              ].map(t => <li key={t}><CheckCircle2 size={15} aria-hidden="true" /> {t}</li>)}
              <li className="lpx-why-cloud"><Cloud size={15} aria-hidden="true" /> In the cloud — nothing to install, works on desktop, tablet and phone</li>
            </ul>
          </div>

          <div className="lpx-cards">
            <div className="lpx-card">
              <span className="lpx-card-icon"><TrendingUp size={17} /></span>
              <div className="lpx-card-title">Know your numbers today</div>
              <div className="lpx-card-desc">Sales, profit, cash and dues as they happen — not at month end</div>
            </div>
            <div className="lpx-card">
              <span className="lpx-card-icon"><Clock3 size={17} /></span>
              <div className="lpx-card-title">Hours back every week</div>
              <div className="lpx-card-desc">Enter it once — everything that follows updates itself</div>
            </div>
            <div className="lpx-card">
              <span className="lpx-card-icon"><Wallet size={17} /></span>
              <div className="lpx-card-title">Get paid sooner</div>
              <div className="lpx-card-desc">See who owes what and follow up before it becomes a problem</div>
            </div>
            <div className="lpx-card">
              <span className="lpx-card-icon"><Rocket size={17} /></span>
              <div className="lpx-card-title">Ready when you grow</div>
              <div className="lpx-card-desc">Add people and locations without changing how you work</div>
            </div>
          </div>
        </div>

        {/* Phones: the footer below (with the version) is hidden — the version sits in the header instead */}
        <VersionTag className="lpx-version-phone" prefix="BOSS "/>

        <div className="lpx-bottom">
          <p className="lpx-trust"><ShieldCheck size={14} /> Secure sign-in · your data is never shared with other businesses</p>
          <p className="lpx-copy">&copy; {new Date().getFullYear()} <VersionTag className="lpx-copy-version" prefix="BOSS "/> · Business Operating System Software</p>
        </div>
      </div>

      {/* ── Right form panel ── */}
      <div className="lp-right">
        <div className="lp-right-inner">
        <div className="lp-form-box">

          <div className="lp-form-header lpx-form-header">
            {!resolved ? <span className="lpx-mark-pending" aria-hidden="true" /> : org ? (
              org.logoUrl
                ? <img src={org.logoUrl} className="lpx-org-logo" alt={org.name} />
                : <span className="lpx-org-initials" style={{ '--org': org.primaryColor || '#2f55e6' } as CSSProperties}>{initials}</span>
            ) : (
              <img src="/brand/boss-mark.png" className="lpx-form-mark" alt="" aria-hidden="true" />
            )}
            <h2 className="lp-form-title">{org ? org.name : resolved ? 'Welcome back' : 'Sign in'}</h2>
            <p className="lp-form-sub">{org ? 'Welcome back — sign in to your workspace' : 'Sign in to continue to your workspace'}</p>
          </div>

          {blocked && (
            <div className="lpx-notice" role="alert">
              <AlertTriangle size={16} />
              <div>
                {brand?.unknown
                  ? <><b>No organisation uses this address.</b> Check the link you were given, or </>
                  : <><b>{org?.name}'s account is suspended.</b> Contact support, or </>}
                <a href={platformUrl(brand!)}>go to the main sign-in page</a>.
              </div>
            </div>
          )}

          <form className="lp-form" onSubmit={handleSubmit} noValidate>
            <div className="lp-field">
              <label className="lp-label" htmlFor="lp-email">Email address</label>
              <div className="lp-input-wrap">
                <span className="lp-input-icon"><Mail size={15} /></span>
                <input maxLength={120}
                  id="lp-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={e => { setEmail(e.target.value); setError('') }}
                  className="lp-input"
                  required
                />
              </div>
            </div>

            <div className="lp-field">
              <div className="lp-label-row">
                <label className="lp-label" htmlFor="lp-pwd">Password</label>
              </div>
              <div className="lp-input-wrap">
                <span className="lp-input-icon"><Lock size={15} /></span>
                <input maxLength={128}
                  id="lp-pwd"
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => { setPassword(e.target.value); setError('') }}
                  className="lp-input lp-input--pwd"
                  required
                />
                <button
                  type="button"
                  className="lp-pwd-toggle"
                  onClick={() => setShowPwd(v => !v)}
                  tabIndex={-1}
                  aria-label={showPwd ? 'Hide password' : 'Show password'}
                >
                  {showPwd ? <EyeOff size={15}/> : <Eye size={15}/>}
                </button>
              </div>
            </div>

            <label className="lp-remember">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)}/>
              <span>Keep me signed in on this device <small>for 7 days</small></span>
            </label>
            {/* One fixed spot for the hint or a sign-in error: an error never changes the page's height */}
            <div className="lp-msg-slot">
              {error
                ? <div className="lp-error" role="alert">{error}</div>
                : <p className="lp-remember-hint">Don't tick this on a shared or public computer.</p>}
            </div>

            <button type="submit" className="lp-btn" disabled={loading || blocked}>
              {loading
                ? <span className="lp-spinner" />
                : <><span>Sign In</span><ArrowRight size={16}/></>
              }
            </button>
          </form>

          <p className="lpx-secure"><Lock size={12}/> {org ? <>Secured by <b className="lpx-powered">BOSS</b></> : resolved ? "Your organisation's data is kept in its own private database" : 'Secure sign-in'}</p>
        </div>

        {onSignup && resolved && !org && !brand?.unknown && (
          <div className="lp-signup-row">
            <span>Don't have an account?</span>
            <button className="lp-signup-link" onClick={onSignup}>Get started free →</button>
          </div>
        )}
        </div>{/* lp-right-inner */}
      </div>

    </div>
  )
}


