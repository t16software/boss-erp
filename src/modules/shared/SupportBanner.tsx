/**
 * Shown while the Super Admin works inside an organisation (platform support session,
 * server/lib/supportSession.ts): whose organisation this is, and the way back to the platform.
 */
import { useState } from 'react'
import { LifeBuoy, LogOut } from 'lucide-react'
import { api, setToken, clearSessionData } from '../../services/api'
import type { AppUser } from '../../types'

export default function SupportBanner({ user }: { user: AppUser }) {
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState('')
  if (!user.support) return null
  const exit = async () => {
    setLeaving(true); setError('')
    try {
      const r = await api.post<{ token: string }>('/auth/support/exit', {})
      clearSessionData()   // nothing of the previous identity carries over
      setToken(r.token)
      window.location.assign('/tenants')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not leave — sign out and sign in again.')
      setLeaving(false)
    }
  }
  return (
    <div className="support-banner" role="status">
      <LifeBuoy size={15} aria-hidden/>
      <span className="support-banner-text">
        <b>Platform support</b> — you are signed in to <b>{user.support.tenantName ?? 'this organisation'}</b> as its Admin.
        Changes are saved to this organisation.
      </span>
      {error && <span className="support-banner-error">{error}</span>}
      <button type="button" className="support-banner-exit" onClick={() => void exit()} disabled={leaving}>
        <LogOut size={13}/> {leaving ? 'Leaving…' : 'Exit to platform'}
      </button>
    </div>
  )
}
