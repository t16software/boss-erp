import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff, ArrowRight, Lock, KeyRound } from 'lucide-react'
import type { AppUser } from '../../types'
import { api, setToken } from '../../services/api'
import { useFieldErrors } from '../shared/fieldErrors'

type Props = {
  user: AppUser
  /** The temporary password, when the user has just seen it (signup) — then it isn't asked again */
  tempPassword?: string
  onDone: () => void
  onLogout: () => void
}

/** Shown instead of the app while the user is still on a generated (temporary) password */
export default function SetPasswordPage({ user, tempPassword, onDone, onLogout }: Props) {
  const [current, setCurrent] = useState(tempPassword ?? '')
  const [newPwd, setNewPwd]   = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError]     = useState('')
  const [saving, setSaving]   = useState(false)
  const fe = useFieldErrors({ current, newPwd, confirm })

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!fe.validate({
      current: !current && 'Enter the temporary password you were given.',
      newPwd:  newPwd.length < 8 ? 'New password must be at least 8 characters.' : newPwd === current && 'Choose a password different from the temporary one.',
      confirm: !!newPwd && newPwd !== confirm && 'Passwords do not match.',
    })) return
    setSaving(true)
    try {
      const res = await api.post<{ ok: boolean; token: string }>('/users/me/password', { currentPassword: current, newPassword: newPwd })
      setToken(res.token)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the password.')
    } finally {
      setSaving(false)
    }
  }

  const pwdInput = (id: string, key: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <div className="lp-field">
      <label className="lp-label" htmlFor={id}>{label}</label>
      <div className="lp-input-wrap">
        <span className="lp-input-icon"><Lock size={15} /></span>
        <input maxLength={128}
          id={id}
          type={showPwd ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={e => { set(e.target.value); setError('') }}
          className={`lp-input lp-input--pwd${fe.errors[key] ? ' lp-input--error input-error' : ''}`}
          required
        />
        <button type="button" className="lp-pwd-toggle" onClick={() => setShowPwd(v => !v)} tabIndex={-1}
          aria-label={showPwd ? 'Hide passwords' : 'Show passwords'}>
          {showPwd ? <EyeOff size={15}/> : <Eye size={15}/>}
        </button>
      </div>
      {fe.errors[key] && <span className="ob-field-error">{fe.errors[key]}</span>}
    </div>
  )

  return (
    <div className="lp-right">
      <div className="lp-right-inner">
        <div className="lp-form-box">
          <div className="lp-form-header">
            <h2 className="lp-form-title"><KeyRound size={20} style={{ verticalAlign: '-3px', marginRight: 6 }} />Set your password</h2>
            <p className="lp-form-sub">
              You signed in as <strong>{user.email}</strong> with a temporary password. Choose your own password to continue.
            </p>
          </div>

          <form className="lp-form" onSubmit={handleSubmit} noValidate>
            {!tempPassword && pwdInput('sp-current', 'current', 'Temporary password', current, setCurrent, 'current-password')}
            {pwdInput('sp-new', 'newPwd', 'New password (min. 8 characters)', newPwd, setNewPwd, 'new-password')}
            {pwdInput('sp-confirm', 'confirm', 'Confirm new password', confirm, setConfirm, 'new-password')}

            {error && <div className="lp-error" role="alert">{error}</div>}

            <button type="submit" className="lp-btn" disabled={saving}>
              {saving ? <span className="lp-spinner" /> : <><span>Save and continue</span><ArrowRight size={16}/></>}
            </button>
          </form>
        </div>
        <div className="lp-signup-row">
          <span>Not you?</span>
          <button className="lp-signup-link" onClick={onLogout}>Sign out</button>
        </div>
      </div>
    </div>
  )
}
