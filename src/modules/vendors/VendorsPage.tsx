import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Truck, Tag, Maximize2, Minimize2, ArrowLeft, CalendarDays, Clock } from 'lucide-react'
import type { Vendor, VendorGroupDef } from '../../types'
import * as VendorService from '../../services/vendor.service'
import { logActivity, buildSummary, buildDiff } from '../../services/activity-log'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect, usePagedRows } from '../shared/tableUtils'
import DataFileButton from '../shared/DataFileDialog'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone } from '../shared/fieldErrors'
import { STATE_OPTIONS, gstinProblem, stateOfGstin, stateName } from '../../services/gstin'
import DeletedRecords, { ShowDeletedToggle } from '../shared/DeletedRecords'
import PhoneInput from '../shared/PhoneInput'
import { api } from '../../services/api'
import { nextInSeries } from '../../services/autoCode'
import GstinFetch from '../shared/GstinFetch'
import BranchTag, { branchOf } from '../shared/BranchTag'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { failed, type SyncResult } from '../../services/syncResult'
import { RecordInternalNotes } from '../shared/InternalNotes'

const PAYMENT_TERMS = ['Immediate', '7 days', '15 days', '30 days', '45 days', '60 days', '90 days']
const GROUP_PAYMENT_TERMS = ['Immediate', '7 days', '15 days', '30 days', '45 days', '60 days', '90 days']
const PRESET_COLORS = ['#3b82f6','#8b5cf6','#025864','#f59e0b','#ec4899','#10b981','#ef4444','#6366f1','#f97316','#94a3b8']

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

type FormDraft = Omit<Vendor, 'id'>
const EMPTY_FORM: FormDraft = {
  code: '', name: '', contact: '', email: '', phone: '',
  address: '', gstNo: '', stateCode: '', paymentTerms: '',
  status: 'Active', tenantId: 0, group: '',
}

type VendorGroupFormDraft = Omit<VendorGroupDef, 'id'>
// A new group starts with no terms or limit chosen — the user picks them (payment terms are required)
const EMPTY_GROUP: VendorGroupFormDraft = {
  name: '', paymentTerms: '', creditLimit: 0, color: '#3b82f6',
  description: '', tenantId: 0, minPurchaseValue: 0, groupType: 'normal',
}

type Props = {
  /** Current tab — owned by the app shell so the Workspace sidebar can switch it */
  activeTab?: 'vendors' | 'groups'
  onTabChange?: (tab: 'vendors' | 'groups') => void
  vendors: Vendor[]
  groups: VendorGroupDef[]
  onUpdate: (vendors: Vendor[]) => void | Promise<SyncResult>
  onGroupsUpdate: (groups: VendorGroupDef[]) => void | Promise<SyncResult>
  /** Re-read the live lists from the server (after a restore) */
  onReload?: () => void
  onReloadGroups?: () => void
  canWrite: boolean
  /** Admins can import the JSON file (everyone can export) */
  canImport?: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
}

export default function VendorsPage({ vendors, groups, onUpdate, onGroupsUpdate, onReload, onReloadGroups, canWrite, canImport = false, tenantId, onError, onSuccess, activeTab = 'vendors', onTabChange }: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const setActiveTab = (t: 'vendors' | 'groups') => onTabChange?.(t)
  const [showDeleted, setShowDeleted]     = useState(false)
  const [search, setSearch]               = useState('')
  const [statusFilter, setStatus]         = useState<Vendor['status'] | 'All'>('All')
  const [groupFilter, setGroupFilter]     = useState<string>('All')
  const [page, setPage]                   = useState(1)
  const [showForm, setShowForm]           = useState(false)
  const [formFullPage, setFormFullPage]   = useState(false)
  const [editId, setEditId]               = useState<number | null>(null)
  const [form, setForm]                   = useState<FormDraft>({ ...EMPTY_FORM, tenantId })
  const fe = useFieldErrors(form)
  const [showDetail, setShowDetail]       = useState<Vendor | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Vendor | null>(null)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [logDoc,   setLogDoc]   = useState<Vendor | null>(null)

  const { sort: vendSort, onSort: onVendSort } = useTableSort<'code' | 'name' | 'group' | 'paymentTerms' | 'status'>('name', 'asc')

  useEffect(() => { setPage(1) }, [search, statusFilter, groupFilter, dateFrom, dateTo])

  const tenanted = useMemo(() => VendorService.listVendors(vendors, tenantId), [vendors, tenantId])
  const tenantedGroups = useMemo(() => VendorService.listVendorGroups(groups, tenantId), [groups, tenantId])
  const normalGroups = useMemo(() => tenantedGroups.filter(g => (g.groupType ?? 'normal') === 'normal'), [tenantedGroups])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return tenanted.filter(v =>
      (statusFilter === 'All' || v.status === statusFilter) &&
      (groupFilter === 'All' || v.group === groupFilter || v.autoGroup === groupFilter) &&
      (!dateFrom || !v.createdAt || v.createdAt >= dateFrom) &&
      (!dateTo   || !v.createdAt || v.createdAt <= dateTo + 'T23:59:59') &&
      (q === '' || v.code.toLowerCase().includes(q) || v.name.toLowerCase().includes(q) ||
        v.contact.toLowerCase().includes(q) || v.email.toLowerCase().includes(q))
    ).sort((a, b) => a.name.localeCompare(b.name))
  }, [tenanted, search, statusFilter, groupFilter, dateFrom, dateTo])

  const sorted = useMemo(() => applySortFilter(filtered, vendSort, (a, b) => a.name.localeCompare(b.name)), [filtered, vendSort])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const paged = sorted.slice((page - 1) * pageSize, page * pageSize)

  // A new vendor starts with the next code (V001 …): at once from the list, then the server's (deleted ones count too)
  const openAdd = () => {
    const code = nextInSeries(vendors.map(v => v.code), 'V', 3)
    setEditId(null)
    setForm({ ...EMPTY_FORM, tenantId, code })   // Group and Payment terms start empty — chosen, never assumed
    fe.reset()
    setShowForm(true)
    api.get<{ code: string }>('/vendors/next-code').then(r => setForm(p => (p.code === code ? { ...p, code: r.code } : p))).catch(() => {})
  }

  const openEdit = (v: Vendor) => {
    setEditId(v.id)
    const { id: _id, ...rest } = v
    setForm(rest)
    fe.reset()
    setShowForm(true)
    setShowDetail(null)
  }

  const closeForm = () => { setShowForm(false); setFormFullPage(false) }

  const handleSave = async () => {
    if (!fe.validate({
      code:  !form.code.trim() && 'Code is required.',
      name:  !form.name.trim() && 'Name is required.',
      phone: !!form.phone.trim() && !isPhone(form.phone.trim()) && 'Enter a 10-digit phone number.',
      email: !!form.email.trim() && !EMAIL_RE.test(form.email.trim()) && 'Enter a valid email address.',
      gstNo: !!form.gstNo.trim() && gstinProblem(form.gstNo),
    })) return
    const result = editId === null
      ? VendorService.addVendor(vendors, form)
      : VendorService.updateVendor(vendors, editId, form)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ code: result.error })
      else onError(result.error)
      return
    }
    const res = await onUpdate(result.data)
    // Refused by the server: the form stays open with everything typed
    if (failed(res)) { if (/code/i.test(res)) fe.setErrors({ code: res }); return }
    if (editId === null) {
      const created = result.data.find(v => v.tenantId === tenantId && v.code === form.code)
      if (created) {
        void logActivity({ tenantId, docType: 'vendor', docId: created.id, docNo: created.code, action: 'created',
          notes: buildSummary([['Name', form.name], ['Status', form.status], ['Payment Terms', form.paymentTerms]]) })
      }
    } else {
      const before = vendors.find(v => v.id === editId)
      void logActivity({ tenantId, docType: 'vendor', docId: editId, docNo: form.code, action: 'updated',
        notes: buildDiff([['Name', before?.name, form.name], ['Status', before?.status, form.status], ['Payment Terms', before?.paymentTerms, form.paymentTerms]]) })
    }
    onSuccess(editId === null ? `Vendor "${form.name}" added` : `Vendor "${form.name}" updated`)
    closeForm()
  }

  const handleDelete = (v: Vendor) => {
    onUpdate(VendorService.deleteVendor(vendors, v.id))
    void logActivity({ tenantId, docType: 'vendor', docId: v.id, docNo: v.code, action: 'deleted',
      notes: buildSummary([['Name', v.name]]) })
    onSuccess(`Vendor "${v.name}" deleted`)
    setConfirmDelete(null)
    setShowDetail(null)
  }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) =>
    setForm(p => ({ ...p, [k]: v }))

  return (
    <div className="module-card">
      {/* Summary strip */}
      {activeTab === 'vendors' && tenanted.length > 0 && (
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#1e293b' }}>{tenanted.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> total</span></span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#16a34a' }}>{tenanted.filter(v => v.status === 'Active').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> active</span></span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#6b7280' }}>{tenanted.filter(v => v.status === 'Inactive').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> inactive</span></span>
        {tenantedGroups.length > 0 && tenantedGroups.slice(0, 4).map(g => (
          <span key={g.id} style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        )).concat(tenantedGroups.slice(0, 4).map(g => (
          <span key={'g' + g.id} style={{ fontSize: '0.8rem', whiteSpace: 'nowrap', cursor: 'pointer' }}
            onClick={() => { setGroupFilter(g.name); setPage(1) }}>
            <strong style={{ color: g.color }}>{tenanted.filter(v => v.group === g.name || v.autoGroup === g.name).length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {g.name}</span>
          </span>
        )))}
      </div>
      )}
      {/* Groups tab content */}
      {activeTab === 'groups' && (
        <VendorGroupsTab
          groups={tenantedGroups}
          allGroups={groups}
          vendors={vendors}
          canWrite={canWrite}
          tenantId={tenantId}
          onGroupsUpdate={onGroupsUpdate}
          onReloadGroups={onReloadGroups}
          onError={onError}
          onSuccess={onSuccess}
          onGroupClick={(groupName) => { setGroupFilter(groupName); setShowDeleted(false); setActiveTab('vendors') }}
        />
      )}
      {activeTab === 'vendors' && (<>
      {tenanted.length === 0 && !showDeleted && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#fefce8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Truck size={28} style={{ color: '#ca8a04' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No vendors yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Add your first vendor to get started</div>
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && <button className="coa-btn-primary" onClick={openAdd} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Vendor</button>}
            <DataFileButton title="Vendors" sections={['vendorGroups', 'vendors']} canImport={canImport && canWrite}
              onImported={() => { onReload?.(); onReloadGroups?.() }} onSuccess={onSuccess} onError={onError}/>
            <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="vendors"/>
          </div>
        </div>
      )}
      {showDeleted && (<>
        <div className="coa-toolbar" style={{ justifyContent: 'flex-end' }}>
          <ShowDeletedToggle on onToggle={() => setShowDeleted(false)} noun="vendors"/>
        </div>
        <DeletedRecords<Vendor>
          endpoint="/vendors" tenantId={tenantId} noun="vendors" canWrite={canWrite}
          label={v => v.name} logAs={{ docType: 'vendor', docNo: v => v.code }}
          columns={[
            { label: 'Code', render: v => <code style={{ fontSize: '0.75rem' }}>{v.code}</code> },
            { label: 'Name', render: v => <span style={{ fontWeight: 600 }}>{v.name}</span> },
            { label: 'Contact', render: v => v.contact || '—' },
            { label: 'Phone', render: v => v.phone || '—' },
          ]}
          onRestored={() => onReload?.()}
          onSuccess={onSuccess} onError={onError}
        />
      </>)}
      {tenanted.length > 0 && !showDeleted && (<>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search code, name, contact, email…" value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}/>
        </div>
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatus(e.target.value as typeof statusFilter); setPage(1) }}>
          <option value="All">All Status</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </select>
        <select className="coa-filter-select" value={groupFilter} onChange={e => { setGroupFilter(e.target.value); setPage(1) }}>
          <option value="All">All Groups</option>
          {tenantedGroups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
        </select>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom}
            onChange={e => { setDateFrom(clampFrom(e.target.value, dateTo)); setPage(1) }} title="From date"/>
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo}
            onChange={e => { setDateTo(clampTo(e.target.value, dateFrom)); setPage(1) }} title="To date"/>
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }} title="Clear">
              <X size={11}/>
            </button>
          )}
        </div>
        <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="vendors"/>
        <DataFileButton title="Vendors" sections={['vendorGroups', 'vendors']} canImport={canImport && canWrite}
          onImported={() => { onReload?.(); onReloadGroups?.() }} onSuccess={onSuccess} onError={onError}/>
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> Add Vendor</button>}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <SortTh col="name"         label="Code · Name"    sort={vendSort} onSort={onVendSort} style={{ width: '24%' }}/>
              <SortTh col="group"        label="Group"          sort={vendSort} onSort={onVendSort} style={{ width: '12%' }}/>
              <th style={{ width: '12%' }}>Contact</th>
              <th style={{ width: '12%' }}>Phone</th>
              <th style={{ width: '14%' }}>Email</th>
              <th style={{ width: '9%' }}>GST No.</th>
              <SortTh col="paymentTerms" label="Payment Terms"   sort={vendSort} onSort={onVendSort} style={{ width: '9%' }}/>
              <SortTh col="status"       label="Status"          sort={vendSort} onSort={onVendSort} style={{ width: '8%' }} align="center"/>
              {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 && (
              <tr><td colSpan={canWrite ? 9 : 8} className="coa-empty-row">
                No vendors found. Click "Add Vendor" to create one.
              </td></tr>
            )}
            {paged.map(v => {
              const groupDef = tenantedGroups.find(g => g.name === (v.autoGroup || v.group))
              const displayGroup = v.autoGroup || v.group
              return (
              <tr key={v.id} style={{ cursor: 'pointer' }} onClick={() => setShowDetail(v)}>
                <td>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <span className="coa-code" style={{ fontSize: '0.72rem' }}>{v.code}</span><BranchTag code={branchOf(v)}/>
                    </span>
                    <span style={{ fontSize: '0.82rem', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 200 }}>{v.name}</span>
                  </div>
                </td>
                <td>
                  {displayGroup
                    ? <span className="badge" style={{ background: (groupDef?.color ?? '#94a3b8') + '20', color: groupDef?.color ?? '#94a3b8', border: 'none', fontWeight: 600, fontSize: '0.72rem' }}>
                        {v.autoGroup ? '⚡ ' : ''}{displayGroup}
                      </span>
                    : <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>—</span>
                  }
                </td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{v.contact || '—'}</td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{v.phone || '—'}</td>
                <td style={{ fontSize: '0.79rem', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>{v.email || '—'}</td>
                <td style={{ fontSize: '0.79rem', color: '#475569' }}>{v.gstNo || '—'}</td>
                <td style={{ fontSize: '0.79rem', color: '#475569' }}>{v.paymentTerms}</td>
                <td style={{ textAlign: 'center' }}>
                  <span className={`badge ${v.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{v.status}</span>
                </td>
                {canWrite && (
                  <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                    <button className="coa-btn-edit" onClick={() => openEdit(v)} title="Edit"><Pencil size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#7c3aed' }} onClick={() => setLogDoc(v)} title="Activity Log"><Clock size={13}/></button>
                    <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(v)} title="Delete"><Trash2 size={13}/></button>
                  </td>
                )}
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="coa-pagination">
        <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {sorted.length} vendor{sorted.length !== 1 ? 's' : ''}
        </span>
        <div className="coa-pagination-controls">
          <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
          {pageNums(page, totalPages).map((n, i) =>
            n === '…'
              ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
              : <button key={n} className={'coa-pg-btn' + (n === page ? ' active' : '')} onClick={() => setPage(n as number)}>{n}</button>
          )}
          <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
          <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
        </div>
      </div>
      </>)}

      {/* Detail / form / delete dialogs — outside the list block so "Add First Vendor" opens the form too */}
      {/* Detail Modal */}
      {showDetail && (() => {
        const v = showDetail
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(560px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ width: 30, height: 30, borderRadius: '50%', background: 'rgba(255,255,255,0.22)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.85rem', flexShrink: 0 }}>
                    {v.name.charAt(0).toUpperCase()}
                  </span>
                  {v.name}
                </h4>
                <button className="coa-modal-close" onClick={() => setShowDetail(null)}><X size={16}/></button>
              </div>
              <div className="coa-modal-body">
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem', alignItems: 'center' }}>
                  <code style={{ fontSize: '0.75rem', background: '#f1f5f9', padding: '2px 8px', borderRadius: 4, color: '#475569' }}>{v.code}</code>
                  <span className={`badge ${v.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{v.status}</span>
                  {(v.autoGroup || v.group) && (() => {
                    const gd = tenantedGroups.find(g => g.name === (v.autoGroup || v.group))
                    return (
                      <span className="badge" style={{ background: (gd?.color ?? '#94a3b8') + '20', color: gd?.color ?? '#94a3b8', border: 'none', fontWeight: 600, fontSize: '0.72rem' }}>
                        {v.autoGroup ? '⚡ ' : ''}{v.autoGroup || v.group}
                      </span>
                    )
                  })()}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem 1.2rem', fontSize: '0.83rem' }}>
                  {[
                    { label: 'Contact Person', value: v.contact || '—' },
                    { label: 'Phone',          value: v.phone || '—' },
                    { label: 'Email',          value: v.email || '—', full: true },
                    { label: 'GST No.',        value: v.gstNo || '—' },
                    { label: 'Payment Terms',  value: v.paymentTerms },
                    { label: 'Address',        value: v.address || '—', full: true },
                  ].map(row => (
                    <div key={row.label} style={{ gridColumn: row.full ? '1 / -1' : undefined }}>
                      <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>{row.label}</div>
                      <div style={{ color: '#1e293b', fontWeight: 500 }}>{row.value}</div>
                    </div>
                  ))}
                </div>
                <RecordInternalNotes path="vendors" id={v.id} party="vendor" readOnly={!canWrite}/>
              </div>
              <div className="coa-modal-footer">
                <button className="coa-btn-outline" onClick={() => setShowDetail(null)}>Close</button>
                {canWrite && (
                  <>
                    <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => { setShowDetail(null); setLogDoc(v) }}>
                      <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
                    </button>
                    <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }} onClick={() => { setShowDetail(null); setConfirmDelete(v) }}>
                      <Trash2 size={13}/> Delete
                    </button>
                    <button className="coa-btn-primary" onClick={() => openEdit(v)}>
                      <Pencil size={13}/> Edit
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Add / Edit Form */}
      {showForm && (() => {
        const formTitle = editId === null ? 'Add Vendor' : 'Edit Vendor'
        const formBody = (
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            {/* GSTIN → registered name, address and state (when the platform has set up the GST lookup) */}
            <div style={{ gridColumn: '1 / -1' }}>
              <GstinFetch gstin={form.gstNo} onGstinChange={v => set('gstNo', v)} who="vendor"
                onFill={(tp, name) => setForm(p => ({ ...p, gstNo: tp.gstin, name: name || p.name, address: tp.address || p.address, stateCode: tp.stateCode || p.stateCode }))}/>
            </div>
            <label className="coa-label">Code <span className="req">*</span><input maxLength={40} className={fe.cls('code', 'coa-input')} value={form.code} onChange={e => set('code', e.target.value)} placeholder="e.g. V005"/><FieldError msg={fe.errors.code}/></label>
            <label className="coa-label">Name <span className="req">*</span><input maxLength={120} className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => set('name', e.target.value)} placeholder="Vendor company name"/><FieldError msg={fe.errors.name}/></label>
            <label className="coa-label">Contact Person<input maxLength={120} className="coa-input" value={form.contact} onChange={e => set('contact', e.target.value)} placeholder="Primary contact name"/></label>
            <label className="coa-label">Phone<PhoneInput className={fe.cls('phone', 'coa-input')} value={form.phone} onChange={e => set('phone', e.target.value)}/><FieldError msg={fe.errors.phone}/></label>
            <label className="coa-label">Email<input maxLength={120} className={fe.cls('email', 'coa-input')} type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="contact@vendor.com"/><FieldError msg={fe.errors.email}/></label>
            <label className="coa-label">GST No.<input maxLength={15} className={fe.cls('gstNo', 'coa-input mono')} value={form.gstNo} onChange={e => set('gstNo', e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder="GSTIN (optional)"/><FieldError msg={fe.errors.gstNo}/></label>
            <label className="coa-label">State
              {stateOfGstin(form.gstNo)
                ? <input className="coa-input" value={stateName(stateOfGstin(form.gstNo))} disabled title="From the GSTIN"/>
                : <select className="coa-input" value={form.stateCode ?? ''} onChange={e => set('stateCode', e.target.value)}>
                    <option value="">— Same as ours / not set —</option>
                    {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name} ({o.code})</option>)}
                  </select>}
            </label>
            <label className="coa-label">Group
              <select className={`coa-input${form.group ? '' : ' is-placeholder'}`} value={form.group} onChange={e => {
                const name = e.target.value
                set('group', name)
                // The group's default terms fill an empty Payment terms (and can still be changed)
                const terms = normalGroups.find(g => g.name === name)?.paymentTerms
                if (terms && !form.paymentTerms) set('paymentTerms', terms)
              }}>
                <option value="">— Select —</option>
                {normalGroups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
              </select>
            </label>
            <label className="coa-label">Payment Terms
              <select className={`coa-input${form.paymentTerms ? '' : ' is-placeholder'}`} value={form.paymentTerms} onChange={e => set('paymentTerms', e.target.value)}>
                <option value="">— Select —</option>
                {[...new Set([...PAYMENT_TERMS, ...(form.paymentTerms ? [form.paymentTerms] : [])])].map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label className="coa-label">Status
              <select className="coa-input" value={form.status} onChange={e => set('status', e.target.value as Vendor['status'])}>
                <option>Active</option><option>Inactive</option>
              </select>
            </label>
            <label className="coa-label" style={{ gridColumn: '1 / -1' }}>Address<input maxLength={2000} className="coa-input" value={form.address} onChange={e => set('address', e.target.value)} placeholder="Full address"/></label>
          </div>
        )
        const formFooter = (
          <>
            <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSave}>{editId === null ? 'Add Vendor' : 'Save Changes'}</button>
          </>
        )

        if (formFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{formTitle}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setFormFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem max(1.5rem, calc(50vw - 360px))' }}>{formBody}<RecordInternalNotes path="vendors" id={editId} party="vendor" readOnly={!canWrite}/></div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0, display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>{formFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(700px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span>{formTitle}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <button className="coa-modal-close" title="Open full page" onClick={() => setFormFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeForm}><X size={16}/></button>
                </div>
              </div>
              <div className="coa-modal-body">{formBody}<RecordInternalNotes path="vendors" id={editId} party="vendor" readOnly={!canWrite}/></div>
              <div className="coa-modal-footer">{formFooter}</div>
            </div>
          </div>
        )
      })()}

      {/* Delete Confirm */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Delete Vendor</span>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p>Delete <strong>{confirmDelete.name}</strong> ({confirmDelete.code})? You can restore it later from <b>Show Deleted</b>.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
            </div>
          </div>
        </div>
      )}
      </>)}
      {/* Activity Log */}
      {logDoc && (
        <ActivityLogViewer
          docType="vendor"
          docId={logDoc.id}
          docNo={logDoc.code}
          onClose={() => setLogDoc(null)}
        />
      )}
    </div>
  )
}

// ── Vendor Groups management sub-tab ─────────────────────────────────────────
type VendorGroupTabProps = {
  groups: VendorGroupDef[]
  allGroups: VendorGroupDef[]
  vendors: Vendor[]
  canWrite: boolean
  tenantId: number
  onGroupsUpdate: (g: VendorGroupDef[]) => void | Promise<SyncResult>
  onReloadGroups?: () => void
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  onGroupClick: (groupName: string) => void
}

function VendorGroupsTab({ groups, allGroups, vendors, canWrite, tenantId, onGroupsUpdate, onReloadGroups, onError, onSuccess, onGroupClick }: VendorGroupTabProps) {
  const [showDeleted, setShowDeleted] = useState(false)
  const [showForm, setShowForm]     = useState(false)
  const [editId, setEditId]         = useState<number | null>(null)
  const [form, setForm]             = useState<VendorGroupFormDraft>({ ...EMPTY_GROUP, tenantId })
  const fe = useFieldErrors(form)
  const [confirmDel, setConfirmDel] = useState<VendorGroupDef | null>(null)

  const { sort: grpSort, onSort: onGrpSort } = useTableSort<'name' | 'paymentTerms' | 'creditLimit' | 'minPurchaseValue' | 'count'>('name', 'asc')

  const groupsWithCount = useMemo(() =>
    groups.map(g => ({ ...g, count: vendors.filter(v => (v.group === g.name || v.autoGroup === g.name) && v.tenantId === tenantId).length })),
  [groups, vendors, tenantId])

  const sortedGroups = useMemo(() => applySortFilter(
    groupsWithCount,
    grpSort as import('../shared/tableUtils').SortState<string>,
    (a, b) => a.name.localeCompare(b.name),
  ), [groupsWithCount, grpSort])

  const openAdd = () => { setEditId(null); setForm({ ...EMPTY_GROUP, tenantId }); fe.reset(); setShowForm(true) }
  const openEdit = (g: VendorGroupDef) => {
    setEditId(g.id)
    const { id: _, ...rest } = g
    setForm({ ...rest, groupType: rest.groupType ?? ((rest.minPurchaseValue ?? 0) > 0 ? 'auto' : 'normal') })
    fe.reset()
    setShowForm(true)
  }
  const closeForm = () => setShowForm(false)

  const handleSave = async () => {
    if (!fe.validate({
      name: !form.name.trim() && 'Group name is required.',
      paymentTerms: (form.groupType ?? 'normal') === 'normal' && !form.paymentTerms && 'Select the default payment terms.',
    })) return
    const payload: VendorGroupFormDraft = {
      ...form,
      groupType: form.groupType ?? 'normal',
      minPurchaseValue: (form.groupType ?? 'normal') === 'auto' ? (form.minPurchaseValue ?? 0) : 0,
    }
    const result = editId === null
      ? VendorService.addVendorGroup(allGroups, payload)
      : VendorService.updateVendorGroup(allGroups, editId, payload)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ name: result.error })
      else onError(result.error)
      return
    }
    const res = await onGroupsUpdate(result.data)
    if (failed(res)) { if (/name|already/i.test(res)) fe.setErrors({ name: res }); return }
    onSuccess(editId === null ? `Group "${form.name}" added` : `Group "${form.name}" updated`)
    closeForm()
  }

  const handleDelete = (g: VendorGroupDef) => {
    const result = VendorService.deleteVendorGroup(allGroups, g.id, vendors)
    if (!result.ok) { onError(result.error); return }
    onGroupsUpdate(result.data)
    onSuccess(`Group "${g.name}" deleted`)
    setConfirmDel(null)
  }

  const { paged: pagedGroups, pager: pagerGroups } = usePagedRows(sortedGroups, 'group')

  return (
    <>
      {groups.length === 0 && !showDeleted && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Tag size={28} style={{ color: '#3b82f6' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No vendor groups yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Organise your vendors by creating a group first</div>
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && <button className="coa-btn-primary" onClick={openAdd} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Group</button>}
            <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="vendor groups"/>
          </div>
        </div>
      )}
      {showDeleted && (<>
        <div className="coa-toolbar" style={{ justifyContent: 'flex-end' }}>
          <ShowDeletedToggle on onToggle={() => setShowDeleted(false)} noun="vendor groups"/>
        </div>
        <DeletedRecords<VendorGroupDef>
          endpoint="/vendors/groups" tenantId={tenantId} noun="vendor groups" canWrite={canWrite}
          label={g => g.name}
          columns={[
            { label: 'Group Name', render: g => <span className="badge" style={{ background: g.color + '20', color: g.color, border: 'none', fontWeight: 600 }}>{g.name}</span> },
            { label: 'Default Payment Terms', render: g => g.paymentTerms },
            { label: 'Default Credit Limit', align: 'right', render: g => `₹${Number(g.creditLimit || 0).toLocaleString('en-IN')}` },
          ]}
          onRestored={() => onReloadGroups?.()}
          onSuccess={onSuccess} onError={onError}
        />
      </>)}
      {groups.length > 0 && !showDeleted && (<>
      {/* Groups toolbar */}
      <div className="coa-toolbar">
        <span style={{ fontSize: '0.8rem', color: '#64748b', marginRight: 'auto' }}>{groups.length} group{groups.length !== 1 ? 's' : ''} configured</span>
        <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="vendor groups"/>
        {canWrite && (
          <button className="coa-btn-primary" onClick={openAdd}><Plus size={14}/> Add Group</button>
        )}
      </div>

      {/* Groups table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <SortTh col="name"             label="Group Name"            sort={grpSort} onSort={onGrpSort}/>
              <th>Type</th>
              <SortTh col="paymentTerms"     label="Default Payment Terms" sort={grpSort} onSort={onGrpSort}/>
              <SortTh col="creditLimit"      label="Default Credit Limit"  sort={grpSort} onSort={onGrpSort} align="right"/>
              <SortTh col="minPurchaseValue" label="Min. Purchase Value"   sort={grpSort} onSort={onGrpSort} align="right"/>
              <th>Description</th>
              <SortTh col="count"            label="Vendors"               sort={grpSort} onSort={onGrpSort}/>
              {canWrite && <th style={{ width: 80 }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {sortedGroups.length === 0 ? (
              <tr><td colSpan={canWrite ? 8 : 7} style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>No groups defined. Add one to get started.</td></tr>
            ) : pagedGroups.map(g => {
              const count = g.count
              return (
                <tr key={g.id}>
                  <td>
                    <span className="badge" style={{ background: g.color + '20', color: g.color, border: 'none', fontWeight: 600 }}>
                      {g.name}
                    </span>
                  </td>
                  <td>
                    {(g.groupType ?? 'normal') === 'auto'
                      ? <span className="badge badge-info" style={{ fontSize: '0.72rem' }}>⚡ Auto</span>
                      : <span className="badge badge-off" style={{ fontSize: '0.72rem' }}>Normal</span>
                    }
                  </td>
                  <td>{g.paymentTerms}</td>
                  <td style={{ textAlign: 'right' }}>{g.creditLimit.toLocaleString('en-IN')}</td>
                  <td style={{ textAlign: 'right' }}>
                    {(g.minPurchaseValue ?? 0) > 0
                      ? <span style={{ fontWeight: 600, color: '#0891b2' }}>₹{(g.minPurchaseValue ?? 0).toLocaleString('en-IN')}</span>
                      : <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>—</span>
                    }
                  </td>
                  <td style={{ color: '#64748b' }}>{g.description || '—'}</td>
                  <td>
                    <span
                      className={`badge ${count > 0 ? 'badge-ok' : ''}`}
                      style={count > 0 ? { cursor: 'pointer', textDecoration: 'underline dotted' } : undefined}
                      title={count > 0 ? `View ${count} vendor(s) in ${g.name}` : undefined}
                      onClick={() => { if (count > 0) onGroupClick(g.name) }}
                    >{count}</span>
                  </td>
                  {canWrite && (
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button className="coa-icon-btn" title="Edit" onClick={() => openEdit(g)}><Pencil size={13}/></button>
                        <button className="coa-icon-btn coa-icon-btn--danger" title="Delete" onClick={() => setConfirmDel(g)}><Trash2 size={13}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {pagerGroups}
      </>)}

      {/* Add/Edit Group modal */}
      {showForm && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(520px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>{editId === null ? 'Add Group' : 'Edit Group'}</span>
              <button className="coa-modal-close" onClick={closeForm}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.85rem 1rem' }}>
                {/* Group Name */}
                <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
                  Group Name <span className="req">*</span>
                  <input maxLength={80} className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Premium"/>
                  <FieldError msg={fe.errors.name}/>
                </label>

                {/* Group Type card toggle */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="coa-label" style={{ display: 'block', marginBottom: '0.45rem' }}>Group Type</span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                    {([
                      { value: 'normal', icon: '🏢', title: 'Normal', desc: 'Manually assigned in vendor form' },
                      { value: 'auto',   icon: '⚡', title: 'Auto',   desc: 'Auto-assigned by total purchase value' },
                    ] as const).map(opt => {
                      const active = (form.groupType ?? 'normal') === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setForm(p => ({ ...p, groupType: opt.value, minPurchaseValue: opt.value === 'normal' ? 0 : p.minPurchaseValue }))}
                          style={{
                            display: 'flex', alignItems: 'flex-start', gap: '0.55rem', padding: '0.6rem 0.75rem',
                            border: active ? '2px solid #6366f1' : '1.5px solid #e2e8f0',
                            borderRadius: 10, background: active ? '#eef2ff' : '#f8fafc',
                            cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s',
                          }}
                        >
                          <span style={{ fontSize: '1.1rem', lineHeight: 1, flexShrink: 0, marginTop: 1 }}>{opt.icon}</span>
                          <span>
                            <span style={{ display: 'block', fontSize: '0.83rem', fontWeight: 600, color: active ? '#4338ca' : '#374151' }}>{opt.title}</span>
                            <span style={{ display: 'block', fontSize: '0.72rem', color: active ? '#6366f1' : '#6b7280', marginTop: 1 }}>{opt.desc}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Payment Terms + Credit Limit for Normal groups */}
                {(form.groupType ?? 'normal') === 'normal' && (<>
                  <label className="coa-label">
                    Default Payment Terms <span className="req">*</span>
                    <select className={fe.cls('paymentTerms', `coa-input${form.paymentTerms ? '' : ' is-placeholder'}`)} value={form.paymentTerms}
                      onChange={e => setForm(p => ({ ...p, paymentTerms: e.target.value }))}>
                      <option value="" disabled>Select payment terms</option>
                      {[...new Set([...GROUP_PAYMENT_TERMS, ...(form.paymentTerms ? [form.paymentTerms] : [])])].map(t => <option key={t}>{t}</option>)}
                    </select>
                    <FieldError msg={fe.errors.paymentTerms}/>
                  </label>
                  <label className="coa-label">
                    Default Credit Limit (₹)
                    <input className="coa-input" type="number" min={0} value={form.creditLimit ? form.creditLimit : ''} placeholder="Enter limit — blank = no limit"
                      onChange={e => setForm(p => ({ ...p, creditLimit: Math.max(0, Number(e.target.value) || 0) }))}/>
                  </label>
                </>)}

                {/* Min. Purchase Value for Auto groups */}
                {(form.groupType ?? 'normal') === 'auto' && (
                  <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
                    Min. Purchase Value for Auto-Assignment (₹)
                    <input className="coa-input" type="number" min={0} value={form.minPurchaseValue ?? 0} onChange={e => setForm(p => ({ ...p, minPurchaseValue: Number(e.target.value) }))}/>
                    <span className="field-hint">Vendors whose cumulative purchase total reaches this amount are auto-assigned to this group.</span>
                  </label>
                )}

                {/* Badge Color */}
                <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
                  Badge Color
                  <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    {PRESET_COLORS.map(c => (
                      <button key={c} type="button" onClick={() => setForm(p => ({ ...p, color: c }))}
                        style={{ width: 24, height: 24, minHeight: 0, borderRadius: '50%', background: c, border: form.color === c ? '2.5px solid #1e293b' : '2px solid transparent', cursor: 'pointer', padding: 0, flexShrink: 0 }}
                        title={c}
                      />
                    ))}
                    <input type="color" value={form.color} onChange={e => setForm(p => ({ ...p, color: e.target.value }))}
                      style={{ width: 28, height: 28, border: 'none', padding: 0, cursor: 'pointer', borderRadius: 4, background: 'none' }} title="Custom color"/>
                    <span className="badge" style={{ background: form.color + '20', color: form.color, border: 'none', marginLeft: 4 }}>{form.name || 'Preview'}</span>
                  </div>
                </label>

                {/* Description */}
                <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
                  Description
                  <input maxLength={2000} className="coa-input" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional description"/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSave}>{editId === null ? 'Add Group' : 'Save Changes'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {confirmDel && (
        <div className="coa-modal-backdrop">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Delete Group</span>
              <button className="coa-modal-close" onClick={() => setConfirmDel(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p>Delete group <strong>{confirmDel.name}</strong>? You can restore it later from <b>Show Deleted</b>.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDel(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDel)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
