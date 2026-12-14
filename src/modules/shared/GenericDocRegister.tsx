import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, X, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from './fieldErrors'
import { localToday } from '../../services/dates'
import { usePageSize, RowsSelect } from './tableUtils'

export type Party = { id: number; name: string }

export type GenericDoc = {
  id: number
  docNo: string
  date: string
  partyId: number
  amount: number
  status: string
  notes: string
  tenantId: number
  deliveryAddress?: string
  dueDate?: string
}

export type ActionButton = {
  label: string
  icon: React.ReactNode
  color?: string
  fn: (doc: GenericDoc) => void
  show?: (doc: GenericDoc) => boolean
}

type Props = {
  docType: string
  docPrefix: string
  partyLabel: string
  parties: Party[]
  statuses: string[]
  defaultStatus: string
  tenantId: number
  canWrite: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  /** When provided, data is persisted to this API endpoint instead of local state */
  apiEndpoint?: string
  /** Show a Delivery Address textarea in the form */
  showAddressField?: boolean
  /** Show a Due Date field in the form */
  showDueDateField?: boolean
  /** Extra per-row action buttons rendered before Delete */
  actionButtons?: ActionButton[]
}

const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })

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

function nextDocNo(prefix: string, docs: GenericDoc[]): string {
  const nums = docs
    .map(d => parseInt(d.docNo.replace(/[^0-9]/g, ''), 10))
    .filter(n => !isNaN(n))
  const max = nums.length > 0 ? Math.max(...nums) : 0
  return `${prefix}-${String(max + 1).padStart(4, '0')}`
}

export default function GenericDocRegister({
  docType, docPrefix, partyLabel, parties, statuses, defaultStatus,
  tenantId, canWrite, onError, onSuccess, apiEndpoint,
  showAddressField, showDueDateField, actionButtons,
}: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [docs, setDocs] = useState<GenericDoc[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('All')
  const [page, setPage] = useState(1)
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)
  const [form, setForm] = useState({
    date: localToday(),
    partyId: parties[0]?.id ?? 0,
    amount: 0,
    status: defaultStatus,
    notes: '',
    deliveryAddress: '',
    dueDate: '',
  })
  const fe = useFieldErrors(form)

  // Load from API when endpoint is given
  useEffect(() => {
    if (!apiEndpoint) return
    setLoading(true)
    api.get<GenericDoc[]>(apiEndpoint)
      .then(data => setDocs(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiEndpoint])

  // Reset to page 1 on filter change
  useEffect(() => { setPage(1) }, [search, statusFilter])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return docs
      .filter(d => d.tenantId === tenantId)
      .filter(d => statusFilter === 'All' || d.status === statusFilter)
      .filter(d =>
        q === '' ||
        d.docNo.toLowerCase().includes(q) ||
        parties.find(p => p.id === d.partyId)?.name.toLowerCase().includes(q)
      )
      .sort((a, b) => b.id - a.id)
  }, [docs, search, statusFilter, tenantId, parties])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged      = filtered.slice((page - 1) * pageSize, page * pageSize)

  const partyName = (id: number) => parties.find(p => p.id === id)?.name ?? '—'

  const resetForm = () => setForm({
    date: localToday(),
    partyId: parties[0]?.id ?? 0,
    amount: 0,
    status: defaultStatus,
    notes: '',
    deliveryAddress: '',
    dueDate: '',
  })

  const openAdd = () => {
    setEditId(null)
    resetForm()
    fe.reset()
    setShowForm(true)
  }

  const openEdit = (d: GenericDoc) => {
    setEditId(d.id)
    setForm({
      date: d.date, partyId: d.partyId, amount: d.amount,
      status: d.status, notes: d.notes,
      deliveryAddress: d.deliveryAddress ?? '',
      dueDate: d.dueDate ?? '',
    })
    fe.reset()
    setShowForm(true)
  }

  const handleSubmit = async () => {
    if (!fe.validate({
      date:    !form.date && 'Date is required.',
      partyId: !form.partyId && `${partyLabel} is required.`,
      amount:  form.amount < 0 && 'Amount cannot be negative.',
      dueDate: showDueDateField && !!form.dueDate && form.dueDate < form.date && 'Due date cannot be before the date.',
    })) return
    setSaving(true)
    const body: Record<string, unknown> = { ...form, tenantId }
    if (!showAddressField) delete body.deliveryAddress
    if (!showDueDateField || !body.dueDate) delete body.dueDate
    try {
      if (apiEndpoint) {
        if (editId !== null) {
          const updated = await api.put<GenericDoc>(`${apiEndpoint}/${editId}`, body)
          setDocs(prev => prev.map(d => d.id === editId ? updated : d))
        } else {
          const docNo = nextDocNo(docPrefix, docs)
          const created = await api.post<GenericDoc>(apiEndpoint, { ...body, docNo })
          setDocs(prev => [...prev, created])
        }
      } else {
        // local-only (no API endpoint)
        const maxId = docs.length > 0 ? Math.max(...docs.map(d => d.id)) : 0
        if (editId !== null) {
          setDocs(prev => prev.map(d => d.id === editId ? { ...d, ...body } : d))
        } else {
          const id = maxId + 1
          const docNo = nextDocNo(docPrefix, docs)
          setDocs(prev => [...prev, { id, docNo, ...(body as Omit<GenericDoc,'id'|'docNo'>) }])
        }
      }
      onSuccess(editId ? `${docType} updated` : `${docType} created`)
      setShowForm(false); setEditId(null); resetForm()
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (d: GenericDoc) => {
    try {
      if (apiEndpoint) {
        await api.delete(`${apiEndpoint}/${d.id}`)
      }
      setDocs(prev => prev.filter(x => x.id !== d.id))
      onSuccess(`${d.docNo} deleted`)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleStatusChange = async (d: GenericDoc, status: string) => {
    try {
      if (apiEndpoint) {
        const updated = await api.put<GenericDoc>(`${apiEndpoint}/${d.id}`, { ...d, status })
        setDocs(prev => prev.map(x => x.id === d.id ? updated : x))
      } else {
        setDocs(prev => prev.map(x => x.id === d.id ? { ...x, status } : x))
      }
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const statusBadgeClass = (s: string) => {
    if (['Confirmed', 'Approved', 'Accepted', 'Received', 'Paid', 'Delivered', 'Packed'].includes(s)) return 'badge badge-ok'
    if (['Sent', 'Dispatched', 'In Transit', 'Posted'].includes(s)) return 'badge badge-info'
    if (['Draft'].includes(s)) return 'badge badge-warn'
    if (['Cancelled', 'Rejected'].includes(s)) return 'badge badge-off'
    return 'badge'
  }

  return (
    <div>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
          <span style={{ fontSize: '0.78rem', color: '#64748b', whiteSpace: 'nowrap' }}>
            <strong style={{ color: '#1e293b' }}>{filtered.length}</strong> {docType.toLowerCase()} record{filtered.length !== 1 ? 's' : ''}
          </span>
        </div>
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder={`Search doc no. or ${partyLabel.toLowerCase()}…`} value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        <select className="coa-filter-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="All">All Statuses</option>
          {statuses.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New {docType}</button>}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th style={{ width: '28%' }}>Doc No. · Notes</th>
              <th style={{ width: '20%' }}>{partyLabel}</th>
              <th style={{ width: '14%' }}>Date</th>
              <th style={{ width: '14%', textAlign: 'center' }}>Status</th>
              <th style={{ width: '14%', textAlign: 'right' }}>Amount</th>
              {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={canWrite ? 6 : 5} className="coa-empty-row">{loading ? 'Loading…' : `No ${docType.toLowerCase()} records found.`}</td></tr>
            )}
            {paged.map(d => (
              <tr key={d.id}>
                {/* Doc No + notes */}
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                    <span className="coa-code" style={{ fontSize: '0.72rem' }}>{d.docNo}</span>
                    <span style={{ fontSize: '0.78rem', color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220, fontStyle: d.notes ? 'normal' : 'italic' }}>
                      {d.notes || 'No notes'}
                    </span>
                  </div>
                </td>
                <td className="coa-name">{partyName(d.partyId)}</td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                {/* Pill status */}
                <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                  {canWrite ? (
                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <select
                        style={{
                          appearance: 'none', WebkitAppearance: 'none',
                          border: '1.5px solid',
                          cursor: 'pointer',
                          borderRadius: 99,
                          padding: '2px 22px 2px 8px',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          letterSpacing: '0.01em',
                          lineHeight: '1.4',
                          ...(['Confirmed','Approved','Accepted','Received','Paid','Delivered','Packed'].includes(d.status)
                            ? { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
                            : ['Sent','Dispatched','In Transit','Posted'].includes(d.status)
                            ? { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
                            : ['Cancelled','Rejected'].includes(d.status)
                            ? { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
                            : { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }),
                        }}
                        value={d.status}
                        onChange={e => handleStatusChange(d, e.target.value)}
                      >
                        {statuses.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <ChevronDown size={9} style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none',
                        color: ['Confirmed','Approved','Accepted','Received','Paid','Delivered','Packed'].includes(d.status) ? '#166534'
                          : ['Sent','Dispatched','In Transit','Posted'].includes(d.status) ? '#1d4ed8'
                          : ['Cancelled','Rejected'].includes(d.status) ? '#b91c1c' : '#475569' }} />
                    </div>
                  ) : (
                    <span className={statusBadgeClass(d.status)}>{d.status}</span>
                  )}
                </td>
                <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e293b', fontSize: '0.83rem' }}>{INR(d.amount)}</td>
                {canWrite && (
                  <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                    <button className="coa-btn-edit" onClick={() => openEdit(d)} title="Edit"><Pencil size={13}/></button>
                    {actionButtons?.filter(ab => ab.show ? ab.show(d) : true).map((ab, i) => (
                      <button key={i} className="coa-btn-edit" style={{ color: ab.color ?? '#0891b2' }} onClick={() => ab.fn(d)} title={ab.label}>
                        {ab.icon}
                      </button>
                    ))}
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => handleDelete(d)} title="Delete"><Trash2 size={13}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} record{filtered.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>

      {/* Form Modal */}
      {showForm && (
        <div className="coa-modal-overlay" onClick={() => setShowForm(false)}>
          <div className="coa-modal" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">{editId ? `Edit ${docType}` : `New ${docType}`}</h4>
              <button className="coa-modal-close" onClick={() => setShowForm(false)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
                <label>
                  Date
                  <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
                <FieldError msg={fe.errors.date}/></label>
                <label>
                  Status
                  <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value }))}>
                    {statuses.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label>
                  {partyLabel} <span className="req">*</span>
                  <select className={fe.cls('partyId')} value={form.partyId} onChange={e => setForm(p => ({ ...p, partyId: Number(e.target.value) }))}>
                    <option value={0}>— Select {partyLabel} —</option>
                    {parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                <FieldError msg={fe.errors.partyId}/></label>
                <label>
                  Amount
                  <input className={fe.cls('amount')} type="number" min={0} step={0.01} value={form.amount} onChange={e => setForm(p => ({ ...p, amount: parseFloat(e.target.value) || 0 }))}/>
                <FieldError msg={fe.errors.amount}/></label>
                {showDueDateField && (
                  <label>
                    Due Date
                    <input className={fe.cls('dueDate')} type="date" value={form.dueDate} onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))}/>
                  <FieldError msg={fe.errors.dueDate}/></label>
                )}
                {showAddressField && (
                  <label className="coa-form-full">
                    Delivery Address
                    <textarea maxLength={2000} rows={2} placeholder="Full delivery address…" value={form.deliveryAddress} onChange={e => setForm(p => ({ ...p, deliveryAddress: e.target.value }))}/>
                  </label>
                )}
                <label className="coa-form-full">
                  Notes
                  <textarea maxLength={2000} rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setShowForm(false)} disabled={saving}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>{saving ? 'Saving…' : editId ? 'Save Changes' : `Create ${docType}`}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
