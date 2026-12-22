import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Building2 } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { codeFromName } from '../../services/autoCode'


type Department = {
  id: number
  tenantId: number
  code: string
  name: string
  head: string
  description: string
  active: boolean
}

const EMPTY_FORM: Omit<Department, 'id' | 'tenantId' | 'active'> = {
  code: '', name: '', head: '', description: '',
}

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

type Props = {
  canWrite: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function DepartmentsPage({ canWrite, tenantId, onError, onSuccess }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [search, setSearch]   = useState('')
  const [page, setPage]       = useState(1)
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId]   = useState<number | null>(null)
  const [form, setForm]       = useState<Omit<Department, 'id' | 'tenantId' | 'active'>>(EMPTY_FORM)
  const [confirmDelete, setConfirmDelete] = useState<Department | null>(null)
  const fe = useFieldErrors(form)

  // Saved per organisation (/api/departments)
  const [departments, setDepartments] = useState<Department[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    api.get<Department[]>('/departments')
      .then(setDepartments)
      .catch(err => onError(err instanceof Error ? err.message : 'Could not load departments'))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const errMsg = (err: unknown) => err instanceof Error ? err.message : String(err)

  useEffect(() => { setPage(1) }, [search])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return departments
      .filter(d => d.tenantId === tenantId && (q === '' || d.code.toLowerCase().includes(q) || d.name.toLowerCase().includes(q) || d.head.toLowerCase().includes(q)))
      .sort((a, b) => a.code.localeCompare(b.code))
  }, [departments, search, tenantId])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  // The code follows the name ("Finance" → FIN) until it is typed over
  const [codeAuto, setCodeAuto] = useState(true)
  const openAdd = () => {
    setEditId(null); setForm({ ...EMPTY_FORM }); setCodeAuto(true); fe.reset(); setShowForm(true)
  }
  const openEdit = (d: Department) => {
    setEditId(d.id)
    setForm({ code: d.code, name: d.name, head: d.head, description: d.description })
    fe.reset()
    setShowForm(true)
  }

  const handleSubmit = async () => {
    if (!fe.validate({
      code: !form.code.trim() && 'Code is required.',
      name: !form.name.trim() && 'Name is required.',
    })) return
    if (saving) return
    setSaving(true)
    try {
      if (editId !== null) {
        const cur = departments.find(d => d.id === editId)
        const saved = await api.put<Department>(`/departments/${editId}`, { ...form, active: cur?.active ?? true })
        setDepartments(prev => prev.map(d => d.id === editId ? saved : d))
        onSuccess(`Department "${saved.name}" updated`)
      } else {
        const saved = await api.post<Department>('/departments', { ...form, active: true })
        setDepartments(prev => [...prev, saved])
        onSuccess(`Department "${saved.name}" added`)
      }
      setShowForm(false); setForm({ ...EMPTY_FORM }); setEditId(null)
    } catch (err) { onError(errMsg(err)) } finally { setSaving(false) }
  }

  const handleToggle = async (id: number) => {
    const d = departments.find(x => x.id === id)
    if (!d) return
    try {
      const saved = await api.put<Department>(`/departments/${id}`, { ...d, active: !d.active })
      setDepartments(prev => prev.map(x => x.id === id ? saved : x))
    } catch (err) { onError(errMsg(err)) }
  }

  const handleDelete = async (d: Department) => {
    try {
      await api.delete(`/departments/${d.id}`)
      setDepartments(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`Department "${d.name}" deleted`)
      setConfirmDelete(null)
    } catch (err) { onError(errMsg(err)) }
  }


  return (
    <div className="coa-page">

      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search code, name or head..." value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        {canWrite && (
          <button className="coa-btn-primary" style={{ marginLeft: 'auto' }} onClick={openAdd}>
            <Plus size={14}/> Add Department
          </button>
        )}
      </div>

      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Head</th>
              <th>Description</th>
              <th>Status</th>
              {canWrite && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={canWrite ? 6 : 5} className="coa-empty-row">{loading ? 'Loading departments…' : departments.length === 0 ? 'No departments yet — click "Add Department" to create the first one.' : 'No departments match your search.'}</td></tr>
            )}
            {paged.map(d => (
              <tr key={d.id} className={d.active ? '' : 'coa-row-inactive'}>
                <td className="coa-code"><Building2 size={12} style={{ marginRight: 4, color: '#6366f1' }}/>{d.code}</td>
                <td style={{ fontWeight: 500 }}>{d.name}</td>
                <td style={{ color: '#6b7280' }}>{d.head || <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                <td style={{ color: '#6b7280', fontSize: '0.8rem' }}>{d.description || <span style={{ color: '#cbd5e1' }}>—</span>}</td>
                <td>
                  <button
                    className={`badge ${d.active ? 'badge-ok' : 'badge-off'}`}
                    onClick={() => canWrite && handleToggle(d.id)}
                    style={{ cursor: canWrite ? 'pointer' : 'default', border: 'none' }}
                    title={canWrite ? (d.active ? 'Click to deactivate' : 'Click to activate') : undefined}
                  >
                    {d.active ? 'Active' : 'Inactive'}
                  </button>
                </td>
                {canWrite && (
                  <td className="coa-actions">
                    <button className="coa-icon-btn" title="Edit" onClick={() => openEdit(d)}><Pencil size={13}/></button>
                    <button className="coa-icon-btn danger" title="Delete" onClick={() => setConfirmDelete(d)}><Trash2 size={13}/></button>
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
          Page {page} of {totalPages} · {filtered.length} department{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={i} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(Number(n))}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* Add / Edit modal */}
      {showForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{editId ? 'Edit Department' : 'Add Department'}</h4>
              <button className="coa-modal-close" onClick={() => setShowForm(false)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>Code <span className="req">*</span>
                  <input className={fe.cls('code')} value={form.code} onChange={e => { setCodeAuto(!e.target.value); setForm(f => ({ ...f, code: e.target.value.toUpperCase() })) }} placeholder="e.g. FIN" maxLength={10}/>
                  <FieldError msg={fe.errors.code}/>
                </label>
                <label>Name <span className="req">*</span>
                  <input maxLength={120} className={fe.cls('name')} value={form.name} onChange={e => { const name = e.target.value; setForm(f => ({ ...f, name, ...(editId === null && codeAuto ? { code: codeFromName(name, departments.map(d => d.code)) } : {}) })) }} placeholder="e.g. Finance"/>
                  <FieldError msg={fe.errors.name}/>
                </label>
                <label>Department Head
                  <input maxLength={120} value={form.head} onChange={e => setForm(f => ({ ...f, head: e.target.value }))} placeholder="Person's name"/>
                </label>
                <label>Description
                  <input maxLength={2000} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="Brief description"/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSubmit}>{editId ? 'Save Changes' : 'Add Department'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Department</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>
                Delete <strong>{confirmDelete.name}</strong> ({confirmDelete.code})? This action cannot be undone.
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
