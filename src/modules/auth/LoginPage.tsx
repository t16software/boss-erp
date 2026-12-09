import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff, ArrowRight, Mail, Lock, ShieldCheck, Zap, BarChart3, Layers } from 'lucide-react'
import type { AppUser } from '../../types'
import { api, setToken } from '../../services/api'
import { DEMO_CREDENTIALS, USERS } from '../../services/store'

type Props = {
  onLogin:  (user: AppUser) => void
  onSignup?: () => void
}

export default function LoginPage({ onLogin, onSignup }: Props) {
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const [showPwd, setShowPwd]   = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await api.post<{ token: string; user: { id: number; tenantId: number; name: string; email: string; role: string; mustChangePassword?: boolean } }>(
        '/auth/login',
        { email: email.trim().toLowerCase(), password },
      )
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
      }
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
    <div className="lp-shell">

      {/* ── Left branding panel ── */}
      <div className="lp-left">
        <div className="lp-left-noise" />

        <div className="lp-left-top">
          <div className="lp-brand">
            <div className="lp-brand-icon">B</div>
            <div className="lp-brand-text">
              <span className="lp-brand-name">BOSS ERP</span>
              <span className="lp-brand-tagline">Business OS Suite</span>
            </div>
          </div>
        </div>

        <div className="lp-left-body">
          <div className="lp-hero-badge">Business <span className="lp-badge-highlight">OS</span> Suite</div>
          <h1 className="lp-hero-title">
            Run your whole<br />
            <span className="lp-hero-accent">business smarter</span>
          </h1>
          <p className="lp-hero-sub">
            One platform to run your entire business — finance, sales, inventory, HR and more.
          </p>

          <div className="lp-feature-list">
            <div className="lp-feature-item">
              <span className="lp-feature-icon"><ShieldCheck size={15} /></span>
              <div>
                <div className="lp-feature-title">Role-based access control</div>
                <div className="lp-feature-desc">Fine-grained permissions per module</div>
              </div>
            </div>
            <div className="lp-feature-item">
              <span className="lp-feature-icon"><Layers size={15} /></span>
              <div>
                <div className="lp-feature-title">Automated workflows</div>
                <div className="lp-feature-desc">Purchase, sales & inventory flows</div>
              </div>
            </div>
            <div className="lp-feature-item">
              <span className="lp-feature-icon"><BarChart3 size={15} /></span>
              <div>
                <div className="lp-feature-title">Real-time financial reports</div>
                <div className="lp-feature-desc">Live dashboards and ledger insights</div>
              </div>
            </div>
            <div className="lp-feature-item">
              <span className="lp-feature-icon"><Zap size={15} /></span>
              <div>
                <div className="lp-feature-title">Plug-and-play modules</div>
                <div className="lp-feature-desc">Enable exactly what you need</div>
              </div>
            </div>
          </div>
        </div>

        <div className="lp-left-bottom">
          <div className="lp-stat-row">
            <div className="lp-stat"><span className="lp-stat-num">50K+</span><span className="lp-stat-label">Transactions</span></div>
            <div className="lp-stat-div" />
            <div className="lp-stat"><span className="lp-stat-num">99.9%</span><span className="lp-stat-label">Uptime</span></div>
            <div className="lp-stat-div" />
            <div className="lp-stat"><span className="lp-stat-num">256-bit</span><span className="lp-stat-label">Encryption</span></div>
          </div>
          <p className="lp-copyright">&copy; {new Date().getFullYear()} BOSS ERP · Business <span className="lp-badge-highlight">OS</span> Suite · All rights reserved</p>
        </div>
      </div>

      {/* ── Right form panel ── */}
      <div className="lp-right">
        <div className="lp-right-inner">
        <div className="lp-form-box">

          <div className="lp-form-header">
            <h2 className="lp-form-title">Welcome back</h2>
            <p className="lp-form-sub">Sign in to your workspace</p>
          </div>

          <form className="lp-form" onSubmit={handleSubmit} noValidate>
            <div className="lp-field">
              <label className="lp-label" htmlFor="lp-email">Email address</label>
              <div className="lp-input-wrap">
                <span className="lp-input-icon"><Mail size={15} /></span>
                <input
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
                <input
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

            {error && <div className="lp-error" role="alert">{error}</div>}

            <button type="submit" className="lp-btn" disabled={loading}>
              {loading
                ? <span className="lp-spinner" />
                : <><span>Sign In</span><ArrowRight size={16}/></>
              }
            </button>
          </form>

        </div>

        {onSignup && (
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


