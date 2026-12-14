import { useState, useMemo } from 'react'
import { Search, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Permission, RoleRecord } from '../../types'
import { ROLE_PERMISSIONS } from '../../services/rbac'
import { api } from '../../services/api'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
const PLATFORM_ROLE_NAMES = new Set(['Super Admin', 'Admin'])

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

const ALL_PERMISSIONS: Permission[] = [
  // Platform (SaaS Super Admin only)
  'saas:admin',
  'tenant:read', 'tenant:write',
  'config:manage',
  // Tenant / brand owner
  'branding:manage',
  'branch:manage',
  'settings:manage',
  'users:read', 'users:write',
  'roles:manage',
  'documents:read', 'documents:write',
  'notifications:read',
  // Operational
  'coa:read', 'coa:write',
  'ledger:read', 'ledger:write',
  'purchase:read', 'purchase:write',
  'sales:read', 'sales:write',
  'pf:read', 'pf:write',
  'sf:read', 'sf:write',
  'customer:read', 'customer:write',
  'vendor:read', 'vendor:write',
  'product:read', 'product:write',
  'inventory:read', 'inventory:write',
  'reports:read',
  'pos:read', 'pos:write',
]

const BLANK_FORM = { name: '', description: '', permissions: [] as Permission[] }


type Props = {
  canManage: boolean
  currentUserRole?: string
  roleRecords?: RoleRecord[]
  onRolesUpdate?: (roles: RoleRecord[]) => void
}

export default function RolesPage({ canManage, currentUserRole, roleRecords = [], onRolesUpdate }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const isSuperAdmin = currentUserRole === 'Super Admin'

  // Permissions this user is allowed to grant (Super Admin = all, others = their role's subset)
  const grantablePermissions: Permission[] = useMemo(() => {
    if (isSuperAdmin) return ALL_PERMISSIONS
    return ALL_PERMISSIONS.filter(p => {
      const myPerms = ROLE_PERMISSIONS[currentUserRole as keyof typeof ROLE_PERMISSIONS]
      return myPerms?.includes(p) ?? false
    })
  }, [isSuperAdmin, currentUserRole])

  // Fall back to ROLE_PERMISSIONS display when DB has returned no records yet
  const defaultRoles: RoleRecord[] = useMemo(() =>
    Object.entries(ROLE_PERMISSIONS).map(([name, permissions], i) => ({
      id: -(i + 1), // negative id = local-only default
      name,
      permissions: permissions as Permission[],
      description: roleDesc(name),
      isCustom: false,
      tenantId: 0,
      createdAt: '',
    })), [])

  const allRoles = roleRecords.length > 0 ? roleRecords : defaultRoles
  // Non-Super-Admins cannot see or manage the Super Admin system role
  const roles = isSuperAdmin
    ? allRoles
    : allRoles.filter(r => r.name !== 'Super Admin')

  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [form, setForm] = useState(BLANK_FORM)
  const [formError, setFormError] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return roles.filter(r =>
      q === '' || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)
    )
  }, [roles, search])

  const platformRoles = useMemo(() => filtered.filter(r => PLATFORM_ROLE_NAMES.has(r.name)), [filtered])
  const tenantRoles   = useMemo(() => filtered.filter(r => !PLATFORM_ROLE_NAMES.has(r.name)), [filtered])

  const totalPages = Math.max(1, Math.ceil(tenantRoles.length / pageSize))
  const pagedTenant = tenantRoles.slice((page - 1) * pageSize, page * pageSize)

  const openEdit = (r: RoleRecord) => {
    setEditing(r.name)
    setForm({ name: r.name, description: r.description, permissions: [...r.permissions] })
    setFormError('')
    setShowForm(true)
  }

  const closeForm = () => setShowForm(false)

  const togglePerm = (p: Permission) =>
    setForm(f => ({
      ...f,
      permissions: f.permissions.includes(p)
        ? f.permissions.filter(x => x !== p)
        : [...f.permissions, p],
    }))

  const [saving, setSaving] = useState(false)

  /** Save a role's permissions — they take effect for its users on their next page load */
  const handleSave = async () => {
    if (!editing || saving) return
    const existing = roles.find(r => r.name === editing)
    if (!existing) return
    if (form.permissions.length === 0) { setFormError('Give the role at least one permission.'); return }
    setSaving(true)
    setFormError('')
    try {
      const saved = existing.id > 0
        ? await api.put<RoleRecord>(`/roles/${existing.id}`, { description: form.description, permissions: form.permissions })
        : await api.post<RoleRecord>('/roles', { name: existing.name, description: form.description, permissions: form.permissions, isCustom: false })
      onRolesUpdate?.([...roles.filter(r => r.name !== saved.name), saved])
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the role')
    } finally {
      setSaving(false)
    }
  }

  const [deleteError, setDeleteError] = useState('')
  const handleDelete = async (role: RoleRecord) => {
    setDeleteError('')
    try {
      if (role.id > 0) await api.delete<void>(`/roles/${role.id}`)
      onRolesUpdate?.(roles.filter(r => r.id !== role.id))
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the role')
    }
  }

  return (
    <div className="coa-page">
      {!canManage && <p className="notice">You need Roles Management permission to view this section.</p>}

      {canManage && (
        <div className="coa-toolbar">
          <div className="coa-search-wrap">
            <Search size={14} className="coa-search-icon"/>
            <input maxLength={100} className="coa-search" placeholder="Search role name or description…"
              value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
          </div>
        </div>
      )}
      {canManage && (
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: '#64748b' }}>
          Choose what each staff role can see and do. Assign roles to people in <b>Users</b>; changes apply when they next open or refresh the app.
        </p>
      )}
      {deleteError && <p className="notice" style={{ color: '#b91c1c' }}>{deleteError}</p>}

      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Description</th>
              <th>Permissions (count)</th>
              {canManage && <th style={{ width: 100 }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {/* ── Platform roles section ─────────────────────────────── */}
            {platformRoles.length > 0 && (
              <tr>
                <td colSpan={canManage ? 4 : 3} style={{ padding: '5px 12px', fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.07em', background: '#f1f5f9', borderBottom: '1px solid #e2e8f0' }}>
                  Platform
                </td>
              </tr>
            )}
            {platformRoles.map(r => (
              <tr key={r.name}>
                <td>
                  <span className={`badge ${r.isCustom ? 'badge-warn' : 'badge-info'}`}>{r.name}</span>
                </td>
                <td>{r.description || '—'}</td>
                <td>
                  <div className="perm-chips">
                    {r.permissions.length === 0
                      ? <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>No permissions</span>
                      : r.permissions.map(p => <span key={p} className="perm-chip">{p}</span>)
                    }
                  </div>
                </td>
                {canManage && (
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Fixed</span>
                    </div>
                  </td>
                )}
              </tr>
            ))}

            {/* ── Tenant roles section ──────────────────────────────── */}
            <tr>
              <td colSpan={canManage ? 4 : 3} style={{ padding: '5px 12px', fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.07em', background: '#f1f5f9', borderBottom: '1px solid #e2e8f0' }}>
                Tenant
              </td>
            </tr>
            {pagedTenant.length === 0 ? (
              <tr><td colSpan={canManage ? 4 : 3} className="coa-empty-row">No tenant roles found.</td></tr>
            ) : pagedTenant.map(r => (
              <tr key={r.name}>
                <td>
                  <span className={`badge ${r.isCustom ? 'badge-warn' : 'badge-info'}`}>{r.name}</span>
                </td>
                <td>{r.description || '—'}</td>
                <td>
                  <div className="perm-chips">
                    {r.permissions.length === 0
                      ? <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>No permissions</span>
                      : r.permissions.map(p => <span key={p} className="perm-chip">{p}</span>)
                    }
                  </div>
                </td>
                {canManage && (
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <button className="coa-icon-btn" onClick={() => openEdit(r)}>Edit</button>
                      {r.isCustom && (
                        <button className="coa-icon-btn coa-icon-btn--danger" onClick={() => handleDelete(r)}>Delete</button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          {tenantRoles.length} tenant role{tenantRoles.length !== 1 ? 's' : ''}{totalPages > 1 ? ` · Page ${page} of ${totalPages}` : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p-1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`}
                  onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p+1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {showForm && (
        <div className="coa-modal-overlay" onClick={closeForm}>
          <div className="coa-modal roles-modal" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Edit Role — {editing}</h4>
              <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              {formError && <p className="notice" style={{ marginBottom: '0.7rem' }}>{formError}</p>}
              <div className="roles-form-grid">
                <label>
                  Role Name
                  <input
                    value={form.name}
                    readOnly
                    disabled
                  />
                </label>
                <label>
                  Description
                  <input maxLength={2000}
                    value={form.description}
                    onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                    placeholder="Brief description of this role"
                  />
                </label>
              </div>

              <div className="roles-perm-section">
                <div className="roles-perm-heading">
                  Permissions
                  <span className="roles-perm-count">{form.permissions.length} selected</span>
                </div>
                <div className="roles-perm-grid">
                  {grantablePermissions.map(p => (
                    <label key={p} className="roles-perm-check">
                      <input
                        type="checkbox"
                        checked={form.permissions.includes(p)}
                        onChange={() => togglePerm(p)}
                      />
                      <span>{p}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function roleDesc(name: string): string {
  const m: Record<string, string> = {
    'Super Admin': 'SaaS platform controller — full access across all tenants, tenant management and platform config',
    Admin: 'Tenant (brand) owner — full access within their own tenant; no SaaS-level controls',
    'Finance Manager': 'COA, ledger and document access',
    'Branch Accountant': 'Ledger posting and COA read',
    Auditor: 'Read-only across COA and ledgers',
  }
  return m[name] ?? ''
}
