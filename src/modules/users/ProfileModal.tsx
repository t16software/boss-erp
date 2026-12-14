import { useState } from 'react'
import { X, User, Lock, MoreHorizontal, Save, Eye, EyeOff, Mail, Shield, Building2, Clock, CheckCircle2 } from 'lucide-react'
import type { AppUser, Tenant } from '../../types'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'

type Tab = 'profile' | 'password' | 'more'

type Props = {
  user: AppUser
  tenants: Tenant[]
  onClose: () => void
  onSave: (updated: Pick<AppUser, 'name'>) => void
  onSuccess: (msg: string) => void
}

const TABS: { id: Tab; label: string; Icon: React.FC<{ size?: number }> }[] = [
  { id: 'profile',  label: 'Profile',  Icon: User          },
  { id: 'password', label: 'Password', Icon: Lock          },
  { id: 'more',     label: 'More',     Icon: MoreHorizontal },
]

export default function ProfileModal({ user, tenants, onClose, onSave, onSuccess }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>('profile')

  // Profile tab state
  const [displayName, setDisplayName] = useState(user.name)
  const fe = useFieldErrors({ displayName })

  // Password tab state
  const [currentPwd, setCurrentPwd]   = useState('')
  const [newPwd,     setNewPwd]       = useState('')
  const [confirmPwd, setConfirmPwd]   = useState('')
  const pwFe = useFieldErrors({ currentPwd, newPwd, confirmPwd })
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew,     setShowNew]     = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [pwdError,    setPwdError]    = useState('')

  // More tab state
  const [emailNotif,  setEmailNotif]  = useState(true)
  const [inAppNotif,  setInAppNotif]  = useState(true)
  const [dateFormat,  setDateFormat]  = useState('DD/MM/YYYY')

  const tenantName = tenants.find(t => t.id === user.tenantId)?.name ?? 'Unknown'

  const handleSaveProfile = () => {
    const trimmed = displayName.trim()
    if (!fe.validate({ displayName: !trimmed && 'Display name is required.' })) return
    api.put<AppUser>('/users/me', { name: trimmed })
      .then(() => {
        onSave({ name: trimmed })
        onSuccess('Profile updated successfully')
        onClose()
      })
      .catch(err => onSuccess((err as Error).message || 'Failed to update profile'))
  }

  const handleChangePassword = () => {
    setPwdError('')
    // Same minimum as the server (server/routes/users.ts)
    if (!pwFe.validate({
      currentPwd: !currentPwd && 'Please enter your current password.',
      newPwd:     newPwd.length < 8 ? 'New password must be at least 8 characters.' : newPwd === currentPwd && 'Choose a password different from the current one.',
      confirmPwd: newPwd !== confirmPwd && 'Passwords do not match.',
    })) return
    api.post<{ ok: boolean }>('/users/me/password', { currentPassword: currentPwd, newPassword: newPwd })
      .then(() => {
        onSuccess('Password changed successfully')
        setCurrentPwd(''); setNewPwd(''); setConfirmPwd('')
        onClose()
      })
      .catch(err => setPwdError((err as Error).message || 'Failed to change password'))
  }

  const handleSaveMore = () => {
    onSuccess('Preferences saved')
    onClose()
  }

  const lastLogin = user.lastLogin
    ? new Date(user.lastLogin).toLocaleString()
    : 'This session'

  return (
    <div className="prof-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="prof-modal" role="dialog" aria-modal="true" aria-label="My Profile">

        {/* Header */}
        <div className="prof-header">
          <div className="prof-header-avatar">{user.name.charAt(0).toUpperCase()}</div>
          <div className="prof-header-info">
            <span className="prof-header-name">{user.name}</span>
            <span className="prof-header-meta">{user.email} &middot; {user.role}</span>
          </div>
          <button className="prof-close-btn" onClick={onClose} aria-label="Close"><X size={16}/></button>
        </div>

        {/* Tab bar */}
        <div className="prof-tab-bar">
          {TABS.map(t => (
            <button
              key={t.id}
              className={`prof-tab-btn${activeTab === t.id ? ' active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              <t.Icon size={13}/> {t.label}
            </button>
          ))}
        </div>

        {/* Panel */}
        <div className="prof-panel">

          {/* ── Profile ─────────────────────────────────────────────── */}
          {activeTab === 'profile' && (
            <div className="prof-section">
              <div className="prof-field-group">
                <label className="prof-field">
                  <span className="prof-field-label"><User size={12}/> Display Name</span>
                  <input
                    className={fe.cls('displayName', 'prof-input')}
                    type="text"
                    value={displayName}
                    onChange={e => setDisplayName(e.target.value)}
                    placeholder="Your full name"
                    maxLength={60}
                  />
                  <FieldError msg={fe.errors.displayName}/>
                </label>
                <label className="prof-field">
                  <span className="prof-field-label"><Mail size={12}/> Email Address</span>
                  <input className="prof-input prof-input--readonly" type="email" value={user.email} readOnly />
                </label>
                <div className="prof-field">
                  <span className="prof-field-label"><Shield size={12}/> Role</span>
                  <div className="prof-badge">{user.role}</div>
                </div>
                <div className="prof-field">
                  <span className="prof-field-label"><Building2 size={12}/> Organisation</span>
                  <div className="prof-badge prof-badge--org">{tenantName}</div>
                </div>
              </div>
              <div className="prof-actions">
                <button className="prof-btn-secondary" onClick={onClose}>Cancel</button>
                <button
                  className="prof-btn-primary"
                  onClick={handleSaveProfile}
                  disabled={displayName.trim() === user.name}
                >
                  <Save size={13}/> Save Profile
                </button>
              </div>
            </div>
          )}

          {/* ── Password ────────────────────────────────────────────── */}
          {activeTab === 'password' && (
            <div className="prof-section">
              <div className="prof-field-group">
                <label className="prof-field">
                  <span className="prof-field-label">Current Password</span>
                  <div className="prof-pwd-wrap">
                    <input maxLength={128}
                      className={pwFe.cls('currentPwd', 'prof-input')}
                      type={showCurrent ? 'text' : 'password'}
                      value={currentPwd}
                      onChange={e => setCurrentPwd(e.target.value)}
                      placeholder="Enter current password"
                    />
                    <button type="button" className="prof-pwd-eye" onClick={() => setShowCurrent(v => !v)} tabIndex={-1}>
                      {showCurrent ? <EyeOff size={14}/> : <Eye size={14}/>}
                    </button>
                  </div>
                <FieldError msg={pwFe.errors.currentPwd}/></label>
                <label className="prof-field">
                  <span className="prof-field-label">New Password</span>
                  <div className="prof-pwd-wrap">
                    <input maxLength={128}
                      className={pwFe.cls('newPwd', 'prof-input')}
                      type={showNew ? 'text' : 'password'}
                      value={newPwd}
                      onChange={e => setNewPwd(e.target.value)}
                      placeholder="At least 8 characters"
                    />
                    <button type="button" className="prof-pwd-eye" onClick={() => setShowNew(v => !v)} tabIndex={-1}>
                      {showNew ? <EyeOff size={14}/> : <Eye size={14}/>}
                    </button>
                  </div>
                <FieldError msg={pwFe.errors.newPwd}/></label>
                <label className="prof-field">
                  <span className="prof-field-label">Confirm New Password</span>
                  <div className="prof-pwd-wrap">
                    <input maxLength={128}
                      className={pwFe.cls('confirmPwd', 'prof-input')}
                      type={showConfirm ? 'text' : 'password'}
                      value={confirmPwd}
                      onChange={e => setConfirmPwd(e.target.value)}
                      placeholder="Repeat new password"
                    />
                    <button type="button" className="prof-pwd-eye" onClick={() => setShowConfirm(v => !v)} tabIndex={-1}>
                      {showConfirm ? <EyeOff size={14}/> : <Eye size={14}/>}
                    </button>
                  </div>
                <FieldError msg={pwFe.errors.confirmPwd}/></label>
                {pwdError && <p className="prof-error">{pwdError}</p>}

                {/* Strength indicator */}
                {newPwd.length > 0 && (
                  <div className="prof-strength">
                    <span className="prof-strength-label">Strength:</span>
                    <div className="prof-strength-bars">
                      {[1, 2, 3, 4].map(n => (
                        <div
                          key={n}
                          className={`prof-strength-bar${newPwd.length >= n * 3 ? ' filled' : ''}`}
                          style={{ background: newPwd.length >= n * 3
                            ? newPwd.length < 8 ? '#f59e0b' : newPwd.length < 10 ? '#3b82f6' : '#16a34a'
                            : undefined }}
                        />
                      ))}
                    </div>
                    <span className="prof-strength-hint">
                      {newPwd.length < 8 ? 'Weak' : newPwd.length < 10 ? 'Medium' : 'Strong'}
                    </span>
                  </div>
                )}
              </div>
              <div className="prof-actions">
                <button className="prof-btn-secondary" onClick={onClose}>Cancel</button>
                <button
                  className="prof-btn-primary"
                  onClick={handleChangePassword}
                >
                  <Lock size={13}/> Change Password
                </button>
              </div>
            </div>
          )}

          {/* ── More ────────────────────────────────────────────────── */}
          {activeTab === 'more' && (
            <div className="prof-section">
              {/* Account info */}
              <div className="prof-info-card">
                <div className="prof-info-row">
                  <span className="prof-info-label"><Clock size={12}/> Last Login</span>
                  <span className="prof-info-value">{lastLogin}</span>
                </div>
                <div className="prof-info-row">
                  <span className="prof-info-label"><CheckCircle2 size={12}/> Status</span>
                  <span className={`prof-status-badge prof-status-badge--${user.status.toLowerCase()}`}>{user.status}</span>
                </div>
                <div className="prof-info-row">
                  <span className="prof-info-label">User ID</span>
                  <span className="prof-info-value prof-info-value--mono">#{user.id}</span>
                </div>
              </div>

              {/* Preferences */}
              <p className="prof-section-title">Preferences</p>
              <div className="prof-field-group">
                <div className="prof-toggle-row">
                  <div>
                    <div className="prof-toggle-label">Email Notifications</div>
                    <div className="prof-toggle-desc">Receive updates and alerts via email</div>
                  </div>
                  <label className="prof-switch">
                    <input type="checkbox" checked={emailNotif} onChange={e => setEmailNotif(e.target.checked)}/>
                    <span className="prof-switch-track"/>
                  </label>
                </div>
                <div className="prof-toggle-row">
                  <div>
                    <div className="prof-toggle-label">In-App Alerts</div>
                    <div className="prof-toggle-desc">Show notification badges in the sidebar</div>
                  </div>
                  <label className="prof-switch">
                    <input type="checkbox" checked={inAppNotif} onChange={e => setInAppNotif(e.target.checked)}/>
                    <span className="prof-switch-track"/>
                  </label>
                </div>
                <label className="prof-field">
                  <span className="prof-field-label">Date Format</span>
                  <select className="prof-input prof-select" value={dateFormat} onChange={e => setDateFormat(e.target.value)}>
                    <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                    <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                  </select>
                </label>
              </div>
              <div className="prof-actions">
                <button className="prof-btn-secondary" onClick={onClose}>Cancel</button>
                <button className="prof-btn-primary" onClick={handleSaveMore}>
                  <Save size={13}/> Save Preferences
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  )
}
