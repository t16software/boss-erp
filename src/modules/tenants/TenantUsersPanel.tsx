/**
 * Tenant Management → Users: a Super Admin manages one organisation's people — add, edit, sign-in
 * on/off, password reset (emailed or set), require a new password, remove.
 * Uses /api/tenants/:id/users*, which work on that organisation's own database.
 */
import { useEffect, useMemo, useState } from 'react'
import { UserPlus, Pencil, KeyRound, Trash2, X, Copy, Check, Search, Power, ShieldAlert, RefreshCw } from 'lucide-react'
import type { Tenant } from '../../types'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE } from '../shared/fieldErrors'
import { usePagedRows } from '../shared/tableUtils'

export type TenantUser = {
  id: number; tenantId: number; name: string; email: string; role: string
  status: 'Active' | 'Inactive'; lastLogin?: string | null; createdAt?: string; mustChangePassword?: boolean
}
export type TenantSummary = {
  total: number; active: number; admins: number; pendingPassword: number; lastLogin: string | null
  planId: number | null; planName: string | null; maxUsers: number | null; roles: string[]
}

type Props = {
  tenant: Tenant
  summary: TenantSummary | null
  onSummaryChange: () => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const FALLBACK_ROLES = ['Admin', 'Finance Manager', 'Branch Accountant', 'Auditor']
const fmtWhen = (d?: string | null) => d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never'
const errText = (e: unknown, fb: string) => e instanceof Error ? e.message : fb

type Draft = { name: string; email: string; role: string; status: 'Active' | 'Inactive'; pwMode: 'generate' | 'set'; password: string; mustChange: boolean }
const blankDraft = (): Draft => ({ name: '', email: '', role: 'Admin', status: 'Active', pwMode: 'generate', password: '', mustChange: true })

export default function TenantUsersPanel({ tenant, summary, onSummaryChange, onSuccess, onError }: Props) {
  const [users, setUsers]     = useState<TenantUser[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery]     = useState('')
  const [roleF, setRoleF]     = useState('')
  const [statusF, setStatusF] = useState<'' | 'Active' | 'Inactive'>('')
  const [busy, setBusy]       = useState(false)

  const [editing, setEditing] = useState<TenantUser | 'new' | null>(null)
  const [draft, setDraft]     = useState<Draft>(blankDraft)
  const fe = useFieldErrors(draft)
  const [resetFor, setResetFor]   = useState<TenantUser | null>(null)
  const [resetMode, setResetMode] = useState<'generate' | 'set'>('generate')
  const [resetPw, setResetPw]     = useState('')
  const resetFe = useFieldErrors({ resetPw })
  const [deleteFor, setDeleteFor] = useState<TenantUser | null>(null)
  const [shown, setShown]   = useState<{ email: string; password: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const roles = summary?.roles ?? FALLBACK_ROLES
  const base = `/tenants/${tenant.id}/users`

  const load = () => {
    setLoading(true)
    api.get<TenantUser[]>(base).then(setUsers).catch(e => onError(errText(e, 'Could not load users'))).finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [tenant.id])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter(u =>
      (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) &&
      (!roleF || u.role === roleF) && (!statusF || u.status === statusF))
  }, [users, query, roleF, statusF])

  const replace = (u: TenantUser) => setUsers(p => p.map(x => x.id === u.id ? u : x))
  const after = (msg: string) => { onSuccess(msg); onSummaryChange() }

  // ── Add / edit ─────────────────────────────────────────────────────────────
  const openNew = () => { setDraft({ ...blankDraft(), role: roles.includes('Admin') ? 'Admin' : roles[0] }); fe.reset(); setEditing('new') }
  const openEdit = (u: TenantUser) => {
    setDraft({ name: u.name, email: u.email, role: u.role, status: u.status, pwMode: 'generate', password: '', mustChange: !!u.mustChangePassword })
    fe.reset()
    setEditing(u)
  }
  const saveUser = async () => {
    if (!fe.validate({
      name:     !draft.name.trim() && 'Enter the user\'s name.',
      email:    !draft.email.trim() ? 'Enter an email address.' : !EMAIL_RE.test(draft.email.trim()) && 'Enter a valid email address.',
      password: editing === 'new' && draft.pwMode === 'set' && draft.password.length < 8 && 'Password must be at least 8 characters.',
    })) return
    setBusy(true)
    try {
      if (editing === 'new') {
        const r = await api.post<{ user: TenantUser; tempPassword?: string }>(base, {
          name: draft.name, email: draft.email, role: draft.role, status: draft.status,
          ...(draft.pwMode === 'set' ? { password: draft.password } : {}),
        })
        setUsers(p => [...p, r.user].sort((a, b) => a.name.localeCompare(b.name)))
        if (r.tempPassword) setShown({ email: r.user.email, password: r.tempPassword })
        after(`${r.user.name} added to ${tenant.name}`)
      } else if (editing) {
        const u = await api.put<TenantUser>(`${base}/${editing.id}`, {
          name: draft.name, email: draft.email, role: draft.role, status: draft.status, mustChangePassword: draft.mustChange,
        })
        replace(u)
        after(`${u.name} updated`)
      }
      setEditing(null)
    } catch (e) {
      const msg = errText(e, 'Could not save the user')
      if (/already/i.test(msg) && /email|user/i.test(msg)) fe.setErrors({ email: msg })
      else onError(msg)
    } finally { setBusy(false) }
  }

  // ── Row actions ────────────────────────────────────────────────────────────
  const toggleStatus = async (u: TenantUser) => {
    try {
      const next = await api.put<TenantUser>(`${base}/${u.id}`, { status: u.status === 'Active' ? 'Inactive' : 'Active' })
      replace(next)
      after(`${u.name} can ${next.status === 'Active' ? 'now sign in' : 'no longer sign in'}`)
    } catch (e) { onError(errText(e, 'Could not change the status')) }
  }
  const doReset = async () => {
    if (!resetFor) return
    if (!resetFe.validate({ resetPw: resetMode === 'set' && resetPw.length < 8 && 'Password must be at least 8 characters.' })) return
    setBusy(true)
    try {
      const r = await api.post<{ user: TenantUser; email: string; tempPassword?: string }>(`${base}/${resetFor.id}/reset-password`,
        resetMode === 'set' ? { password: resetPw } : {})
      replace(r.user)
      if (r.tempPassword) setShown({ email: r.email, password: r.tempPassword })
      after(resetMode === 'set' ? `Password set for ${resetFor.name}` : `New password emailed to ${r.email}`)
      setResetFor(null)
    } catch (e) { onError(errText(e, 'Could not reset the password')) } finally { setBusy(false) }
  }
  const doDelete = async () => {
    if (!deleteFor) return
    setBusy(true)
    try {
      await api.delete(`${base}/${deleteFor.id}`)
      setUsers(p => p.filter(x => x.id !== deleteFor.id))
      after(`${deleteFor.name} removed`)
      setDeleteFor(null)
    } catch (e) { onError(errText(e, 'Could not remove the user')) } finally { setBusy(false) }
  }
  const copyPw = () => {
    if (!shown) return
    navigator.clipboard?.writeText(shown.password).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})
  }

  const atLimit = summary?.maxUsers != null && summary.maxUsers !== -1 && (summary.active ?? 0) >= summary.maxUsers

  const { paged, pager } = usePagedRows(visible, 'user')

  return (
    <div className="cfg-tab-panel tu">
      <div className="tma-head">
        <div>
          <h3 className="cfg-panel-title">Users in {tenant.name}</h3>
          <p className="cfg-panel-desc">
            Add people to this organisation, change their role, control sign-in and passwords.
            {summary?.maxUsers != null && summary.maxUsers !== -1 && <> Plan allows <b>{summary.maxUsers}</b> active users.</>}
          </p>
        </div>
        <div className="tu-head-actions">
          <button className="coa-btn-outline" onClick={() => { load(); onSummaryChange() }} title="Reload"><RefreshCw size={13}/></button>
          <button className="coa-btn-primary" onClick={openNew}><UserPlus size={14}/> Add user</button>
        </div>
      </div>

      {atLimit && (
        <div className="tu-note warn"><ShieldAlert size={14}/> This organisation is at its plan's user limit. As Super Admin you can still add users; its own admins can't.</div>
      )}

      <div className="tma-toolbar">
        <div className="tu-search">
          <Search size={14}/>
          <input maxLength={100} type="search" placeholder="Search name or email…" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search users"/>
        </div>
        <select value={roleF} onChange={e => setRoleF(e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          {[...new Set([...roles, ...users.map(u => u.role)])].map(r => <option key={r}>{r}</option>)}
        </select>
        <select value={statusF} onChange={e => setStatusF(e.target.value as typeof statusF)} aria-label="Status">
          <option value="">Any status</option><option>Active</option><option>Inactive</option>
        </select>
        <span className="tu-count">{visible.length} of {users.length}</span>
      </div>

      {loading ? <p className="tma-empty">Loading users…</p>
        : users.length === 0 ? (
          <div className="tu-empty">
            <UserPlus size={26}/>
            <b>No users yet</b>
            <span>Add the first person (usually an Admin) so this organisation can sign in.</span>
            <button className="coa-btn-primary" onClick={openNew}><UserPlus size={14}/> Add user</button>
          </div>
        ) : visible.length === 0 ? <p className="tma-empty">No users match.</p> : (
          <>
          <div className="tu-table-wrap">
            <table className="tu-table">
              <thead>
                <tr><th>User</th><th>Role</th><th>Status</th><th>Last sign-in</th><th aria-label="Actions"/></tr>
              </thead>
              <tbody>
                {paged.map(u => (
                  <tr key={u.id} className={u.status === 'Inactive' ? 'off' : ''}>
                    <td>
                      <div className="tu-user">
                        <span className="tu-avatar">{u.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>
                        <span className="tu-user-text">
                          <b>{u.name}</b>
                          <small>{u.email}</small>
                        </span>
                      </div>
                    </td>
                    <td><span className="cfg-security-role">{u.role}</span></td>
                    <td>
                      <span className={`badge ${u.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{u.status}</span>
                      {u.mustChangePassword && <span className="tu-flag" title="Must set a new password at next sign-in">New password due</span>}
                    </td>
                    <td className="tu-when">{fmtWhen(u.lastLogin)}</td>
                    <td>
                      <div className="tu-actions">
                        <button onClick={() => openEdit(u)} title="Edit"><Pencil size={14}/></button>
                        <button onClick={() => { setResetFor(u); setResetMode('generate'); setResetPw(''); resetFe.reset() }} title="Reset password"><KeyRound size={14}/></button>
                        <button onClick={() => toggleStatus(u)} className={u.status === 'Active' ? 'warn' : 'ok'}
                          title={u.status === 'Active' ? 'Turn sign-in off' : 'Turn sign-in on'}><Power size={14}/></button>
                        <button onClick={() => setDeleteFor(u)} className="danger" title="Remove"><Trash2 size={14}/></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pager}
          </>
        )}

      {/* ── Add / edit user ──────────────────────────────────────────────── */}
      {editing && (
        <div className="coa-modal-backdrop" onClick={() => !busy && setEditing(null)}>
          <div className="coa-modal" style={{ width: 'min(500px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">{editing === 'new' ? `Add user to ${tenant.name}` : `Edit ${editing.name}`}</span>
              <button className="coa-modal-close" onClick={() => setEditing(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body tu-form">
              <label className="coa-label">Full name <span className="req">*</span>
                <input className={fe.cls('name', 'coa-input')} value={draft.name} autoFocus maxLength={120} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}/>
              <FieldError msg={fe.errors.name}/></label>
              <label className="coa-label">Email (sign-in) <span className="req">*</span>
                <input maxLength={120} className={fe.cls('email', 'coa-input')} type="email" value={draft.email} onChange={e => setDraft(d => ({ ...d, email: e.target.value }))}/>
              <FieldError msg={fe.errors.email}/></label>
              <div className="tu-form-row">
                <label className="coa-label">Role
                  <select className="coa-input" value={draft.role} onChange={e => setDraft(d => ({ ...d, role: e.target.value }))}>
                    {[...new Set([...roles, draft.role])].map(r => <option key={r}>{r}</option>)}
                  </select>
                </label>
                <label className="coa-label">Sign-in
                  <select className="coa-input" value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value as Draft['status'] }))}>
                    <option value="Active">Active — can sign in</option>
                    <option value="Inactive">Inactive — blocked</option>
                  </select>
                </label>
              </div>
              {editing === 'new' ? (
                <fieldset className="tu-choice">
                  <legend>Password</legend>
                  <label><input type="radio" checked={draft.pwMode === 'generate'} onChange={() => setDraft(d => ({ ...d, pwMode: 'generate' }))}/>
                    Generate one and email it <small>The user sets their own at first sign-in</small></label>
                  <label><input type="radio" checked={draft.pwMode === 'set'} onChange={() => setDraft(d => ({ ...d, pwMode: 'set' }))}/>
                    Set a password now</label>
                  {draft.pwMode === 'set' && (
                    <>
                      <input maxLength={128} className={fe.cls('password', 'coa-input')} type="password" autoComplete="new-password" placeholder="At least 8 characters"
                        value={draft.password} onChange={e => setDraft(d => ({ ...d, password: e.target.value }))}/>
                      <FieldError msg={fe.errors.password}/>
                    </>
                  )}
                </fieldset>
              ) : (
                <label className="tu-check">
                  <input type="checkbox" checked={draft.mustChange} onChange={e => setDraft(d => ({ ...d, mustChange: e.target.checked }))}/>
                  Ask for a new password at next sign-in
                </label>
              )}
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
              <button className="coa-btn-primary" onClick={saveUser} disabled={busy}>{busy ? 'Saving…' : editing === 'new' ? 'Add user' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reset password ───────────────────────────────────────────────── */}
      {resetFor && (
        <div className="coa-modal-backdrop" onClick={() => !busy && setResetFor(null)}>
          <div className="coa-modal" style={{ width: 'min(440px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">Reset password — {resetFor.name}</span>
              <button className="coa-modal-close" onClick={() => setResetFor(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body tu-form">
              <fieldset className="tu-choice">
                <label><input type="radio" checked={resetMode === 'generate'} onChange={() => setResetMode('generate')}/>
                  Generate a new password and email it <small>to {resetFor.email}</small></label>
                <label><input type="radio" checked={resetMode === 'set'} onChange={() => setResetMode('set')}/>
                  Set a password myself</label>
                {resetMode === 'set' && (
                  <>
                    <input maxLength={128} className={resetFe.cls('resetPw', 'coa-input')} type="password" autoComplete="new-password" placeholder="At least 8 characters"
                      value={resetPw} onChange={e => setResetPw(e.target.value)} autoFocus/>
                    <FieldError msg={resetFe.errors.resetPw}/>
                  </>
                )}
              </fieldset>
              <p className="tu-hint">Either way, they'll be asked to choose their own password at next sign-in.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setResetFor(null)} disabled={busy}>Cancel</button>
              <button className="coa-btn-primary" onClick={doReset} disabled={busy}>{busy ? 'Working…' : 'Reset password'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Remove user ──────────────────────────────────────────────────── */}
      {deleteFor && (
        <div className="coa-modal-backdrop" onClick={() => !busy && setDeleteFor(null)}>
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">Remove user</span>
              <button className="coa-modal-close" onClick={() => setDeleteFor(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ margin: 0, lineHeight: 1.6 }}>Remove <b>{deleteFor.name}</b> ({deleteFor.email}) from {tenant.name}?</p>
              <p className="tu-hint">They can no longer sign in and the email becomes free to use again. To keep the account, turn sign-in off instead.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDeleteFor(null)} disabled={busy}>Cancel</button>
              <button className="coa-btn-primary tu-danger-btn" onClick={doDelete} disabled={busy}>{busy ? 'Removing…' : 'Remove'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── One-time password ────────────────────────────────────────────── */}
      {shown && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }}>
            <div className="coa-modal-header"><span className="coa-form-title">Temporary password</span></div>
            <div className="coa-modal-body tu-form">
              <p style={{ margin: 0 }}>It has been emailed to <b>{shown.email}</b>. If email isn't set up, share it with them yourself — it's shown only once.</p>
              <div className="tu-pw">
                <code>{shown.password}</code>
                <button className="coa-btn-outline" onClick={copyPw}>{copied ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}</button>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-primary" onClick={() => { setShown(null); setCopied(false) }}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
