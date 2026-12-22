import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, GitBranch } from 'lucide-react'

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
import type { Branch } from '../../types'
import * as BranchService from '../../services/branch.service'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { failed, type SyncResult } from '../../services/syncResult'
import { codeFromName } from '../../services/autoCode'

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'CAD', 'AUD']


type FormDraft = Omit<Branch, 'id' | 'tenantId'>
const EMPTY_FORM: FormDraft = { code: '', name: '', currency: 'INR', status: 'Active' }

type Props = {
  branches: Branch[]
  onUpdate: (branches: Branch[]) => void | Promise<SyncResult>
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function BranchPage({ branches, onUpdate, canWrite, tenantId, onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatus] = useState<Branch['status'] | 'All'>('All')
  const [page, setPage]           = useState(1)
  const [showForm, setShowForm]   = useState(false)
  const [editId, setEditId]       = useState<number | null>(null)
  const [form, setForm]           = useState<FormDraft>({ ...EMPTY_FORM })
  const [confirmDelete, setConfirmDelete] = useState<Branch | null>(null)
  const fe = useFieldErrors(form)

  useEffect(() => { setPage(1) }, [search, statusFilter])

  const tenanted = useMemo(() => BranchService.listBranches(branches, tenantId), [branches, tenantId])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return tenanted.filter(b =>
      (statusFilter === 'All' || b.status === statusFilter) &&
      (q === '' || b.code.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
    ).sort((a, b) => a.code.localeCompare(b.code))
  }, [tenanted, search, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  // The code follows the name ("Chennai" → CHE, "Head Office" → HO) until it is typed over
  const [codeAuto, setCodeAuto] = useState(true)
  const openAdd = () => {
    setEditId(null)
    setForm({ ...EMPTY_FORM })
    setCodeAuto(true)
    fe.reset()
    setShowForm(true)
  }

  const openEdit = (b: Branch) => {
    setEditId(b.id)
    setForm({ code: b.code, name: b.name, currency: b.currency, status: b.status })
    fe.reset()
    setShowForm(true)
  }

  const closeForm = () => setShowForm(false)

  const handleSave = async () => {
    if (!fe.validate({
      code: !form.code.trim() && 'Branch code is required.',
      name: !form.name.trim() && 'Branch name is required.',
    })) return
    const result = editId === null
      ? BranchService.addBranch(branches, form, tenantId)
      : BranchService.updateBranch(branches, editId, form, tenantId)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ code: result.error })
      else onError(result.error)
      return
    }
    const res = await onUpdate(result.data)
    // Refused by the server: the form stays open with everything typed
    if (failed(res)) { if (/code/i.test(res)) fe.setErrors({ code: res }); return }
    onSuccess(editId === null ? `Branch "${form.code}" added` : `Branch "${form.name}" updated`)
    closeForm()
  }

  const handleDelete = (b: Branch) => {
    const result = BranchService.deleteBranch(branches, b.id, tenantId)
    if (!result.ok) { onError(result.error); return }
    onUpdate(result.data)
    onSuccess(`Branch "${b.name}" deleted`)
    setConfirmDelete(null)
  }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  const totalBranches = tenanted.length
  const activeBranches = useMemo(() => tenanted.filter(b => b.status === 'Active').length, [tenanted])

  return (
    <div className="coa-page">
      {/* ── Summary bar ──────────────────────────────────────────────── */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
          <strong style={{ color: '#1e293b' }}>{totalBranches}</strong>
          <span style={{ color: '#6b7280', fontWeight: 400 }}> branch{totalBranches !== 1 ? 'es' : ''}</span>
        </span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span className="tab-count-badge tab-count-green">✓ {activeBranches} active</span>
        {(totalBranches - activeBranches) > 0 && <span className="tab-count-badge tab-count-amber">{totalBranches - activeBranches} inactive</span>}
      </div>

      {/* ── Toolbar ────────────────────────────────────────────────── */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100}
            className="coa-search"
            placeholder="Search code or branch name…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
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
            <Plus size={14} /> Add Branch
          </button>
        )}
      </div>

      {/* ── Table ──────────────────────────────────────────────────── */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Currency</th>
              <th>Status</th>
              {canWrite && <th style={{ width: 80 }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr>
                <td colSpan={canWrite ? 5 : 4} className="coa-empty-row">
                  <GitBranch size={28} style={{ opacity: 0.3, marginBottom: 6 }} />
                  <br />No branches found.
                </td>
              </tr>
            ) : paged.map(b => (
              <tr key={b.id}>
                <td>
                  <span className="coa-code">{b.code}</span>
                  {b.isMain && <span className="badge badge-info" style={{ marginLeft: 6 }} title="Records and users without a branch belong here">Main</span>}
                </td>
                <td style={{ fontWeight: 500 }}>{b.name}</td>
                <td>{b.currency}</td>
                <td>
                  <span className={`badge ${b.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>
                    {b.status}
                  </span>
                </td>
                {canWrite && (
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <button className="coa-icon-btn" title="Edit" onClick={() => openEdit(b)}>
                        <Pencil size={13} />
                      </button>
                      {!b.isMain && (
                        <button
                          className="coa-icon-btn coa-icon-btn--danger"
                          title="Delete"
                          onClick={() => setConfirmDelete(b)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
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
          Page {page} of {totalPages} · {filtered.length} branch{filtered.length !== 1 ? 'es' : ''}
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
          <div className="coa-modal" style={{ width: 'min(480px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{editId === null ? 'Add Branch' : 'Edit Branch'}</h4>
              <button className="coa-modal-close" onClick={closeForm}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>
                  Branch Code <span className="req">*</span>
                  <input maxLength={20}
                    className={fe.cls('code')}
                    value={form.code}
                    onChange={e => { setCodeAuto(!e.target.value); set('code', e.target.value.toUpperCase()) }}
                    placeholder="e.g. CHN"
                    disabled={editId !== null}
                  />
                  <FieldError msg={fe.errors.code}/>
                </label>
                <label>
                  Branch Name <span className="req">*</span>
                  <input maxLength={120}
                    className={fe.cls('name')}
                    value={form.name}
                    onChange={e => { const name = e.target.value; set('name', name); if (editId === null && codeAuto) set('code', codeFromName(name, branches.map(b => b.code))) }}
                    placeholder="e.g. Chennai"
                  />
                  <FieldError msg={fe.errors.name}/>
                </label>
                <label>
                  Currency
                  <select value={form.currency} onChange={e => set('currency', e.target.value)}>
                    {CURRENCIES.map(c => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <label>
                  Status
                  <select value={form.status} onChange={e => set('status', e.target.value as Branch['status'])}
                    disabled={branches.some(b => b.id === editId && b.isMain)}
                    title={branches.some(b => b.id === editId && b.isMain) ? 'The main branch must stay Active' : undefined}>
                    <option>Active</option>
                    <option>Inactive</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSave}>
                {editId === null ? 'Add Branch' : 'Save Changes'}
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
              <h4 className="coa-form-title">Delete Branch</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ margin: 0, fontSize: '0.88rem', color: '#334155' }}>
                Delete branch <strong>{confirmDelete.name} ({confirmDelete.code})</strong>?
                This action cannot be undone.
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
