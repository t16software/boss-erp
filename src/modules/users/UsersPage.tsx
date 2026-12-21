import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Users, Eye, EyeOff } from 'lucide-react'
import type { AppUser, Branch, Role } from '../../types'
import * as UserService from '../../services/user.service'
import { useFieldErrors, FieldError, EMAIL_RE } from '../shared/fieldErrors'
import { multiBranch } from '../../services/branchScope'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import BranchTag from '../shared/BranchTag'
import { failed, type SyncResult } from '../../services/syncResult'

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

const ROLES: Role[] = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant', 'Auditor']


const ROLE_BADGE_CLASS: Record<Role, string> = {
  'Super Admin':        'badge badge-danger',   // SaaS platform controller
  'Admin':              'badge badge-info',      // tenant / brand owner
  'Finance Manager':    'badge badge-warn',
  'Branch Accountant':  'badge badge-ok',
  'Auditor':            'badge',
}

type FormDraft = Omit<AppUser, 'id' | 'lastLogin'> & { password?: string }
const EMPTY_FORM: FormDraft = {
  name: '', email: '', role: 'Branch Accountant', tenantId: 0, status: 'Active', password: '',
}

type Props = {
  users: AppUser[]
  /** The organisation's branches — every user works in one */
  branches?: Branch[]
  onUpdate: (users: AppUser[]) => void | Promise<SyncResult>
  /** Called when creating a new user — receives form including password */
  onAdd?: (form: FormDraft) => Promise<void>
  canWrite: boolean
  tenantId: number
  currentUserRole?: string
  /** The organisation's custom roles (Business Control → Roles & Permissions) */
  customRoles?: string[]
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function UsersPage({ users, branches = [], onUpdate, onAdd, canWrite, tenantId, currentUserRole, customRoles = [], onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const mainBranch = branches.find(b => b.isMain)?.code ?? branches[0]?.code ?? ''
  const isSuperAdmin = currentUserRole === 'Super Admin'
  // Roles the current user is allowed to assign
  // Built-in roles, then the organisation's custom roles (Business Control → Roles & Permissions)
  const assignableRoles: Role[] = [
    ...(isSuperAdmin ? ROLES : ROLES.filter(r => r !== 'Super Admin')),
    ...customRoles.filter(r => !ROLES.includes(r as Role)).map(r => r as Role),
  ]
  const [search, setSearch]           = useState('')
  const [roleFilter, setRoleFilter]   = useState<Role | 'All'>('All')
  const [statusFilter, setStatus]     = useState<AppUser['status'] | 'All'>('All')
  const [page, setPage]               = useState(1)
  const [showForm, setShowForm]       = useState(false)
  const [editId, setEditId]           = useState<number | null>(null)
  const [form, setForm]               = useState<FormDraft>({ ...EMPTY_FORM, tenantId })
  const fe = useFieldErrors(form)
  const [confirmDelete, setConfirmDelete] = useState<AppUser | null>(null)
  const [saving, setSaving]           = useState(false)
  const [showPw, setShowPw]           = useState(false)

  useEffect(() => { setPage(1) }, [search, roleFilter, statusFilter])

  const tenanted = useMemo(() => UserService.listUsers(users, tenantId), [users, tenantId])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return tenanted.filter(u =>
      (roleFilter === 'All' || u.role === roleFilter) &&
      (statusFilter === 'All' || u.status === statusFilter) &&
      (q === '' || u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q))
    ).sort((a, b) => a.name.localeCompare(b.name))
  }, [tenanted, search, roleFilter, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const openAdd = () => {
    setEditId(null)
    setForm({ ...EMPTY_FORM, tenantId, branchCode: mainBranch })
    fe.reset()
    setShowForm(true)
  }

  const openEdit = (u: AppUser) => {
    setEditId(u.id)
    setForm({ name: u.name, email: u.email, role: u.role, tenantId: u.tenantId, status: u.status, branchCode: u.branchCode || mainBranch })
    fe.reset()
    setShowForm(true)
  }

  const closeForm = () => { setShowForm(false); setShowPw(false) }

  const handleSave = async () => {
    if (!fe.validate({
      name:     !form.name.trim() && 'Full name is required.',
      email:    !form.email.trim() ? 'Email is required.' : !EMAIL_RE.test(form.email.trim()) && 'Enter a valid email address.',
      password: editId === null && (!form.password || form.password.length < 8) && 'Password must be at least 8 characters.',
    })) return
    const fail = (msg: string) => {
      if (/already (registered|exists)/i.test(msg)) fe.setErrors({ email: msg })
      else onError(msg)
    }
    if (editId === null) {
      // ── Add new user ─────────────────────────────────────────────
      setSaving(true)
      try {
        await onAdd?.(form)
        onSuccess(`User "${form.name}" added`)
        closeForm()
      } catch (err) {
        fail(err instanceof Error ? err.message : 'Failed to add user')
      } finally {
        setSaving(false)
      }
    } else {
      // ── Edit existing user ───────────────────────────────────────
      const result = UserService.updateUser(users, editId, form)
      if (!result.ok) { fail(result.error); return }
      const res = await onUpdate(result.data)
      if (failed(res)) return   // form stays open with what was typed
      onSuccess(`User "${form.name}" updated`)
      closeForm()
    }
  }

  const handleDelete = (u: AppUser) => {
    onUpdate(UserService.deleteUser(users, u.id))
    onSuccess(`User "${u.name}" deleted`)
    setConfirmDelete(null)
  }

  const toggleStatus = (u: AppUser) => {
    onUpdate(UserService.toggleUserStatus(users, u.id))
    onSuccess(`${u.name} → ${u.status === 'Active' ? 'Inactive' : 'Active'}`)
  }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  const totalUsers = tenanted.length
  const activeUsers = useMemo(() => tenanted.filter(u => u.status === 'Active').length, [tenanted])

  return (
    <div className="coa-page">
      {/* ── Summary bar ──────────────────────────────────────────────── */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
          <strong style={{ color: '#1e293b' }}>{totalUsers}</strong>
          <span style={{ color: '#6b7280', fontWeight: 400 }}> user{totalUsers !== 1 ? 's' : ''}</span>
        </span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span className="tab-count-badge tab-count-green">✓ {activeUsers} active</span>
        {(totalUsers - activeUsers) > 0 && <span className="tab-count-badge tab-count-amber">{totalUsers - activeUsers} inactive</span>}
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span className="tab-count-badge tab-count-blue">{ROLES.length} roles</span>
      </div>

      {/* ── Toolbar ────────────────────────────────────────────────── */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100}
            className="coa-search"
            placeholder="Search name, email, role…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select
          className="coa-filter-select"
          value={roleFilter}
          onChange={e => setRoleFilter(e.target.value as typeof roleFilter)}
        >
          <option value="All">All Roles</option>
          {assignableRoles.map(r => <option key={r}>{r}</option>)}
        </select>
        <select
          className="coa-filter-select"
          value={statusFilter}
          onChange={e => setStatus(e.target.value as typeof statusFilter)}
        >
          <option value="All">All Status</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </select>
        {canWrite && (
          <button className="coa-btn-primary" onClick={openAdd}>
            <Plus size={14} /> Add User
          </button>
        )}
      </div>

      {/* ── Table ──────────────────────────────────────────────────── */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Branch</th>
              <th>Status</th>
              <th>Last Login</th>
              {canWrite && <th style={{ width: 96 }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr>
                <td colSpan={canWrite ? 7 : 6} className="coa-empty-row">
                  <Users size={28} style={{ opacity: 0.3, marginBottom: 6 }} /><br />No users found.
                </td>
              </tr>
            ) : paged.map(u => (
              <tr key={u.id}>
                <td style={{ fontWeight: 500 }}>{u.name}</td>
                <td style={{ color: '#475569' }}>{u.email}</td>
                <td><span className={ROLE_BADGE_CLASS[u.role]}>{u.role}</span></td>
                <td>{u.branchCode ? <BranchTag code={u.branchCode} always/> : <span style={{ color: '#94a3b8' }}>—</span>}</td>
                <td>
                  {canWrite ? (
                    <button
                      className={`badge ${u.status === 'Active' ? 'badge-ok' : 'badge-off'}`}
                      style={{ cursor: 'pointer', border: 'none' }}
                      title="Click to toggle status"
                      onClick={() => toggleStatus(u)}
                    >
                      {u.status}
                    </button>
                  ) : (
                    <span className={`badge ${u.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{u.status}</span>
                  )}
                </td>
                <td style={{ color: '#94a3b8', fontSize: '0.77rem' }}>{u.lastLogin ?? '—'}</td>
                {canWrite && (
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <button className="coa-icon-btn" title="Edit" onClick={() => openEdit(u)}>
                        <Pencil size={13} />
                      </button>
                      <button
                        className="coa-icon-btn coa-icon-btn--danger"
                        title="Delete"
                        onClick={() => setConfirmDelete(u)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ─────────────────────────────────────────────── */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} user{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
            <ChevronLeft size={14} />
          </button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`}
                  onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
            <ChevronRight size={14} />
          </button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* ── Add / Edit Modal ───────────────────────────────────────── */}
      {showForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(500px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{editId === null ? 'Add User' : 'Edit User'}</h4>
              <button className="coa-modal-close" onClick={closeForm}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>
                  Full Name <span className="req">*</span>
                  <input maxLength={120} className={fe.cls('name')} value={form.name} onChange={e => set('name', e.target.value)} placeholder="User's full name" />
                <FieldError msg={fe.errors.name}/></label>
                <label>
                  Email <span className="req">*</span>
                  <input maxLength={120} className={fe.cls('email')}
                    type="email"
                    value={form.email}
                    onChange={e => set('email', e.target.value)}
                    placeholder="user@domain.com"
                    disabled={editId !== null}
                  />
                <FieldError msg={fe.errors.email}/></label>
                <label>
                  Role
                  <select value={form.role} onChange={e => set('role', e.target.value as Role)}>
                    {assignableRoles.map(r => <option key={r}>{r}</option>)}
                  </select>
                </label>
                {multiBranch() && (<label>
                  Branch <span className="req">*</span>
                  <select value={form.branchCode || mainBranch} onChange={e => set('branchCode', e.target.value)}>
                    {branches.filter(b => b.status === 'Active' || b.code === form.branchCode).map(b =>
                      <option key={b.code} value={b.code}>{b.code} — {b.name}{b.isMain ? ' (Main)' : ''}</option>)}
                  </select>
                  <span className="field-hint">
                    {form.role === 'Admin' || form.role === 'Super Admin'
                      ? 'Admins see every branch; new records go to this branch unless they pick another.'
                      : 'This user only sees and creates records of this branch.'}
                  </span>
                </label>)}
                <label>
                  Status
                  <select value={form.status} onChange={e => set('status', e.target.value as AppUser['status'])}>
                    <option>Active</option>
                    <option>Inactive</option>
                  </select>
                </label>
                {editId === null && (
                  <label className="coa-form-full">
                    Password <span className="req">*</span>
                    <div style={{ position: 'relative' }}>
                      <input maxLength={128} className={fe.cls('password')}
                        type={showPw ? 'text' : 'password'}
                        value={form.password ?? ''}
                        onChange={e => set('password', e.target.value)}
                        placeholder="Min. 8 characters"
                        style={{ paddingRight: '2.2rem' }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw(p => !p)}
                        style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0 }}
                        tabIndex={-1}
                      >
                        {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  <FieldError msg={fe.errors.password}/></label>
                )}
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : editId === null ? 'Add User' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Confirm ─────────────────────────────────────────── */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete User</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ margin: 0, fontSize: '0.88rem', color: '#334155' }}>
                Delete user <strong>{confirmDelete.name}</strong> ({confirmDelete.email})? This cannot be undone.
              </p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
