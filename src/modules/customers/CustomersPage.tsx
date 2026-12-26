import { useState, useMemo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Users, Tag, RotateCcw,
  Maximize2, Minimize2, ArrowLeft, CalendarDays, Clock, ExternalLink, Phone, Mail,
  MapPin, FileText, AlertCircle, Zap, User, Star, RefreshCw, Lock,
} from 'lucide-react'
import type { Customer, CustomerContact, CustomerGroup, CustomerGroupDef } from '../../types'
import type { SalesInvoice } from '../../types/operations'
import * as CustomerService from '../../services/customer.service'
import type { CustomerFormErrors } from '../../services/customer.service'
import { api } from '../../services/api'
import { STATE_OPTIONS, stateOfGstin, stateName } from '../../services/gstin'
import { logActivity, buildSummary, buildDiff } from '../../services/activity-log'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { useTableSort, applySortFilter, SortTh, pageNums, usePageSize, RowsSelect, usePagedRows } from '../shared/tableUtils'
import DataFileButton from '../shared/DataFileDialog'
import type { SortState } from '../shared/tableUtils'
import './CustomersPage.css'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { useFieldErrors, FieldError, scrollToFirstError } from '../shared/fieldErrors'
import DeletedRecords, { ShowDeletedToggle } from '../shared/DeletedRecords'
import PhoneInput from '../shared/PhoneInput'
import GstinFetch from '../shared/GstinFetch'
import BranchTag, { branchOf } from '../shared/BranchTag'
import { failed, type SyncResult } from '../../services/syncResult'
import { RecordInternalNotes } from '../shared/InternalNotes'

const PAYMENT_TERMS = CustomerService.PAYMENT_TERMS
const { contactsOf, emptyContact } = CustomerService

const num  = (v: unknown) => Number(v) || 0
const inr  = (v: unknown) => '₹' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const inr2 = (v: unknown) => '₹' + num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function inrShort(v: number) {
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)}Cr`
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)}L`
  return inr(v)
}
const todayIso = () => localToday()
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?'

type FormDraft = Omit<Customer, 'id' | 'deletedAt' | 'autoGroup'>

/** Per-customer invoice roll-up (non-cancelled invoices only) */
type Ledger = {
  count: number; billed: number; outstanding: number; overdue: number; overdueCount: number
  lastDate: string; invoices: SalesInvoice[]
}
const EMPTY_LEDGER: Ledger = { count: 0, billed: 0, outstanding: 0, overdue: 0, overdueCount: 0, lastDate: '', invoices: [] }

const isOverdue = (i: SalesInvoice, today: string) =>
  i.status === 'Overdue' || (i.status === 'Posted' && !!i.dueDate && i.dueDate < today)

type SortCol = 'code' | 'name' | 'group' | 'paymentTerms' | 'billed' | 'outstanding' | 'status'

type Props = {
  customers: Customer[]
  onUpdate: (customers: Customer[], onCreated?: (saved: Customer) => void) => void | Promise<SyncResult>
  groups: CustomerGroupDef[]
  onGroupsUpdate: (groups: CustomerGroupDef[]) => void | Promise<SyncResult>
  /** Re-read the live lists from the server (after a restore) */
  onReload?: () => void
  onReloadGroups?: () => void
  canWrite: boolean
  /** Admins can import the JSON file (everyone can export) */
  canImport?: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  activeTab?: 'customers' | 'groups'
  onTabChange?: (tab: string) => void
  salesInvoices?: SalesInvoice[]
}

// ─── Small UI pieces ───────────────────────────────────────────────────────────
function Avatar({ name, color, size = 34 }: { name: string; color?: string; size?: number }) {
  const c = color ?? '#6366f1'
  return (
    <span className="cu-avatar" style={{ width: size, height: size, fontSize: size * 0.36, background: c + '1f', color: c }}>
      {initials(name)}
    </span>
  )
}

function GroupBadge({ name, color, auto = false }: { name: string; color?: string; auto?: boolean }) {
  const c = color ?? '#94a3b8'
  return (
    <span className={`cu-group${auto ? ' auto' : ''}`} style={{ color: c, background: c + '18', borderColor: auto ? c : 'transparent' }}
      title={auto ? 'Auto-assigned by purchase value' : undefined}>
      {auto ? <Zap size={10}/> : <span className="cu-group-dot" style={{ background: c }}/>}
      {name}
    </span>
  )
}

function StatusBadge({ status }: { status: Customer['status'] }) {
  return <span className={`cu-status ${status === 'Active' ? 'on' : 'off'}`}>{status}</span>
}

function InvStatus({ inv, today }: { inv: SalesInvoice; today: string }) {
  const s = isOverdue(inv, today) ? 'Overdue' : inv.status
  const tone = s === 'Paid' ? 'green' : s === 'Overdue' ? 'red' : s === 'Posted' ? 'indigo' : 'gray'
  return <span className={`cu-pill ${tone}`}>{s === 'Posted' ? 'Unpaid' : s}</span>
}

function CreditMeter({ used, limit }: { used: number; limit: number }) {
  if (limit <= 0) return <span className="cu-muted">No limit</span>
  const pct = (used / limit) * 100
  const tone = pct > 100 ? 'bad' : pct >= 80 ? 'warn' : 'ok'
  return (
    <span className="cu-credit" title={`${inr(used)} of ${inr(limit)} credit used`}>
      <span className="cu-credit-track"><span className={tone} style={{ width: `${Math.min(100, pct)}%` }}/></span>
      <span className={`cu-credit-pct ${tone}`}>{Math.round(pct)}%</span>
    </span>
  )
}

// ─── Page ──────────────────────────────────────────────────────────────────────
export default function CustomersPage({
  customers, onUpdate, groups, onGroupsUpdate, onReload, onReloadGroups, canWrite, canImport = false, tenantId, onError, onSuccess,
  activeTab: activeTabProp, onTabChange, salesInvoices = [],
}: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [activeTab, setActiveTabInternal] = useState<'customers' | 'groups'>(activeTabProp ?? 'customers')
  const setActiveTab = (t: 'customers' | 'groups') => { setActiveTabInternal(t); onTabChange?.(t) }
  useEffect(() => { if (activeTabProp) setActiveTabInternal(activeTabProp) }, [activeTabProp])

  const navigate = useNavigate()
  const today = todayIso()

  // ── List state ──────────────────────────────────────────────────────────────
  const [search, setSearch]           = useState('')
  const [statusFilter, setStatus]     = useState<Customer['status'] | 'All'>('All')
  const [groupFilter, setGroupFilter] = useState<CustomerGroup | 'All'>('All')
  const [quickFilter, setQuickFilter] = useState<'all' | 'overdue' | 'overLimit'>('all')
  const [dateFrom, setDateFrom]       = useState('')
  const [dateTo, setDateTo]           = useState('')
  const [showDeleted, setShowDeleted] = useState(false)
  const [deletedDocs, setDeletedDocs] = useState<Customer[]>([])
  const [page, setPage]               = useState(1)
  const { sort, onSort } = useTableSort<SortCol>('name', 'asc')

  // ── Overlays ────────────────────────────────────────────────────────────────
  const [drawerId, setDrawerId]           = useState<number | null>(null)
  const [showForm, setShowForm]           = useState(false)
  const [formFullPage, setFormFullPage]   = useState(false)
  const [viewFullPage, setViewFullPage]   = useState(false)
  const [editId, setEditId]               = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Customer | null>(null)
  const [logDoc, setLogDoc]               = useState<Customer | null>(null)

  const tenantedGroups = useMemo(() => CustomerService.listGroups(groups, tenantId), [groups, tenantId])
  const normalGroups   = useMemo(() => tenantedGroups.filter(g => (g.groupType ?? 'normal') === 'normal'), [tenantedGroups])
  const groupColor     = useMemo(() => new Map(tenantedGroups.map(g => [g.name, g.color])), [tenantedGroups])

  // Group is optional: a grouped customer takes (and can't override) the group's payment terms
  // and credit limit; a customer without a group has their own.
  const groupRule = (name?: string) => (name ? normalGroups.find(g => g.name === name) : undefined)
  const emptyForm = (): FormDraft => ({
    code: CustomerService.nextCustomerCode(customers, tenantId),
    name: '', group: '', contact: '', contacts: [emptyContact(true)], email: '', phone: '',
    address: '', gstNo: '', stateCode: '', creditLimit: 0, paymentTerms: '30 days',
    status: 'Active', tenantId,
  })
  const [form, setForm]     = useState<FormDraft>(emptyForm)
  const [errors, setErrors] = useState<CustomerFormErrors>({})

  // ── Invoice roll-up per customer ────────────────────────────────────────────
  const ledgers = useMemo(() => {
    const map = new Map<number, Ledger>()
    for (const inv of salesInvoices) {
      if (inv.tenantId !== tenantId || inv.status === 'Cancelled') continue
      const l = map.get(inv.customerId) ?? { ...EMPTY_LEDGER, invoices: [] }
      const amt = num(inv.grandTotal)
      l.count++
      l.billed += amt
      if (inv.status === 'Posted' || inv.status === 'Overdue') {
        l.outstanding += amt
        if (isOverdue(inv, today)) { l.overdue += amt; l.overdueCount++ }
      }
      if (inv.date > l.lastDate) l.lastDate = inv.date
      l.invoices.push(inv)
      map.set(inv.customerId, l)
    }
    for (const l of map.values()) l.invoices.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    return map
  }, [salesInvoices, tenantId, today])
  const ledgerOf = (id: number) => ledgers.get(id) ?? EMPTY_LEDGER

  // ── Deleted list (server-side) ──────────────────────────────────────────────
  useEffect(() => {
    if (!showDeleted) return
    api.get<Customer[]>('/customers?deleted=true')
      .then(data => setDeletedDocs(data.filter(c => c.tenantId === tenantId)))
      .catch(() => setDeletedDocs([]))
  }, [showDeleted, tenantId])

  const tenanted = useMemo(() => CustomerService.listCustomers(customers, tenantId), [customers, tenantId])
  const sourceList = showDeleted ? deletedDocs : tenanted

  // ── Headline stats ──────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    let billed = 0, outstanding = 0, overdue = 0, overdueCustomers = 0, overLimit = 0
    for (const c of tenanted) {
      const l = ledgers.get(c.id)
      if (!l) continue
      billed += l.billed; outstanding += l.outstanding; overdue += l.overdue
      if (l.overdueCount) overdueCustomers++
      if (num(c.creditLimit) > 0 && l.outstanding > num(c.creditLimit)) overLimit++
    }
    return {
      total: tenanted.length,
      active: tenanted.filter(c => c.status === 'Active').length,
      billed, outstanding, overdue, overdueCustomers, overLimit,
    }
  }, [tenanted, ledgers])

  // ── Filter / sort / page ────────────────────────────────────────────────────
  useEffect(() => { setPage(1) }, [search, statusFilter, groupFilter, quickFilter, showDeleted, dateFrom, dateTo])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return sourceList
      .filter(c =>
        (statusFilter === 'All' || c.status === statusFilter) &&
        (groupFilter === 'All' || c.group === groupFilter || c.autoGroup === groupFilter) &&
        (!dateFrom || !c.createdAt || c.createdAt >= dateFrom) &&
        (!dateTo   || !c.createdAt || c.createdAt <= dateTo + 'T23:59:59') &&
        (q === '' || [c.code, c.name, c.contact, c.email, c.phone, c.gstNo, ...contactsOf(c).flatMap(k => [k.name, k.phone, k.email])]
          .some(v => (v ?? '').toLowerCase().includes(q))))
      .map(c => {
        const l = ledgerOf(c.id)
        return { ...c, creditLimit: num(c.creditLimit), billed: l.billed, outstanding: l.outstanding, overdueAmt: l.overdue, invCount: l.count }
      })
      .filter(r =>
        quickFilter === 'all' ||
        (quickFilter === 'overdue' && r.overdueAmt > 0) ||
        (quickFilter === 'overLimit' && r.creditLimit > 0 && r.outstanding > r.creditLimit))
  }, [sourceList, search, statusFilter, groupFilter, quickFilter, dateFrom, dateTo, ledgers]) // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = useMemo(() => applySortFilter(rows, sort as SortState<string>, (a, b) => a.name.localeCompare(b.name)), [rows, sort])
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  // Clamp when the last row on the last page disappears (delete / filter change)
  const curPage = Math.min(page, totalPages)
  const paged = sorted.slice((curPage - 1) * pageSize, curPage * pageSize)

  const filtersActive = search !== '' || statusFilter !== 'All' || groupFilter !== 'All' || quickFilter !== 'all' || !!dateFrom || !!dateTo
  const clearFilters = () => {
    setSearch(''); setStatus('All'); setGroupFilter('All'); setQuickFilter('all'); setDateFrom(''); setDateTo('')
  }

  const drawerCustomer = drawerId !== null ? tenanted.find(c => c.id === drawerId) ?? null : null

  // ── Form handlers ───────────────────────────────────────────────────────────
  // The server's next code skips every code ever used — deleted customers and other branches included
  const suggestCode = () => api.get<{ code: string }>('/customers/next-code').then(r => r.code)
  const openAdd = () => {
    const draft = emptyForm()
    setEditId(null); setForm(draft); setErrors({}); setShowForm(true)
    // replace the local guess unless the user has already typed their own code
    suggestCode().then(code => setForm(p => (p.code === draft.code ? { ...p, code } : p))).catch(() => {})
  }
  const openEdit = (c: Customer) => {
    setEditId(c.id)
    const { id: _id, deletedAt: _d, autoGroup: _a, ...rest } = c
    const contacts = contactsOf(c)
    const rule = groupRule(rest.group)
    setForm({
      ...rest,
      // the group's current terms win (they may have changed since the customer was saved)
      paymentTerms: rule?.paymentTerms ?? rest.paymentTerms,
      creditLimit: rule ? num(rule.creditLimit) : num(rest.creditLimit),
      contacts: contacts.length ? contacts.map(k => ({ ...k })) : [emptyContact(true)],
    })
    setErrors({})
    setShowForm(true)
  }
  const closeForm = () => { setShowForm(false); setFormFullPage(false); setErrors({}) }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) => {
    setForm(p => ({ ...p, [k]: v }))
    if (k in errors) setErrors(e => { const n = { ...e }; delete n[k as keyof CustomerFormErrors]; return n })
  }
  const handleGroupChange = (g: CustomerGroup) => {
    const rule = groupRule(g)
    // No group → keep the current values, now editable
    setForm(p => ({ ...p, group: g, paymentTerms: rule?.paymentTerms ?? p.paymentTerms, creditLimit: rule ? num(rule.creditLimit) : p.creditLimit }))
    setErrors(e => { const n = { ...e }; delete n.group; return n })
  }

  // ── Contact person rows ─────────────────────────────────────────────────────
  const contactRows = form.contacts ?? []
  const setContacts = (next: CustomerContact[]) => {
    setForm(p => ({ ...p, contacts: next }))
    if (errors.contacts) setErrors(e => { const n = { ...e }; delete n.contacts; return n })
  }
  const setContact = (i: number, patch: Partial<CustomerContact>) =>
    setContacts(contactRows.map((k, j) => j === i ? { ...k, ...patch } : k))
  const addContact = () => setContacts([...contactRows, emptyContact(contactRows.length === 0)])
  const removeContact = (i: number) => {
    const next = contactRows.filter((_, j) => j !== i)
    if (next.length && !next.some(k => k.isPrimary)) next[0] = { ...next[0], isPrimary: true }
    setContacts(next)
  }
  const makePrimary = (i: number) => setContacts(contactRows.map((k, j) => ({ ...k, isPrimary: j === i })))

  const [savingCustomer, setSavingCustomer] = useState(false)
  const handleSave = async () => {
    if (savingCustomer) return
    const errs = CustomerService.validateCustomer(form, true)
    if (form.group && !groupRule(form.group)) errs.group = `"${form.group}" no longer exists — pick another group or none.`
    if (Object.keys(errs).length > 0) { setErrors(errs); scrollToFirstError(); return }
    // The code may belong to a customer this list doesn't show (deleted, or in another branch) — ask the server first
    const before = editId !== null ? customers.find(c => c.id === editId) : undefined
    if (form.code.trim() && form.code.trim().toUpperCase() !== (before?.code ?? '').toUpperCase()) {
      setSavingCustomer(true)
      try {
        const r = await api.get<{ error: string | null }>(`/customers/code-check?code=${encodeURIComponent(form.code.trim())}&id=${editId ?? 0}`)
        if (r.error) { setErrors({ code: r.error }); scrollToFirstError(); return }
      } catch { /* the server checks again when saving */ }
      finally { setSavingCustomer(false) }
    }
    // A grouped customer always carries the group's current payment terms and credit limit
    const rule = groupRule(form.group)
    const data = rule ? { ...form, paymentTerms: rule.paymentTerms, creditLimit: num(rule.creditLimit) } : form
    const result = editId === null
      ? CustomerService.addCustomer(customers, data)
      : CustomerService.updateCustomer(customers, editId, data)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) { setErrors({ code: result.error }); scrollToFirstError() }
      else onError(result.error)
      return
    }
    if (editId === null) {
      const snap = { ...form }
      const res = await onUpdate(result.data, saved => {
        void logActivity({ tenantId, docType: 'customer', docId: saved.id, docNo: saved.code, action: 'created',
          notes: buildSummary([['Name', snap.name], ['Group', snap.group], ['Status', snap.status]]) })
      })
      // Refused by the server: the form stays open with everything typed
      if (failed(res)) { if (/code/i.test(res)) { setErrors({ code: res }); scrollToFirstError() } return }
    } else {
      const before = customers.find(c => c.id === editId)
      const res = await onUpdate(result.data)
      if (failed(res)) { if (/code/i.test(res)) { setErrors({ code: res }); scrollToFirstError() } return }
      void logActivity({ tenantId, docType: 'customer', docId: editId, docNo: form.code, action: 'updated',
        notes: buildDiff([
          ['Name', before?.name, form.name], ['Group', before?.group, form.group], ['Status', before?.status, form.status],
          ['Payment Terms', before?.paymentTerms, data.paymentTerms], ['Credit Limit', before?.creditLimit, data.creditLimit],
          ['Contacts', contactsOf(before ?? { contact: '' }).map(k => k.name).join(', '),
            (form.contacts ?? []).filter(k => k.name.trim()).map(k => k.name.trim()).join(', ')],
        ]) })
    }
    onSuccess(editId === null ? `Customer "${form.name.trim()}" added` : `Customer "${form.name.trim()}" updated`)
    closeForm()
  }

  const handleDelete = (c: Customer) => {
    onUpdate(CustomerService.deleteCustomer(customers, c.id))
    void logActivity({ tenantId, docType: 'customer', docId: c.id, docNo: c.code, action: 'deleted',
      notes: buildSummary([['Name', c.name]]) })
    onSuccess(`"${c.name}" moved to deleted`)
    setConfirmDelete(null)
    if (drawerId === c.id) { setDrawerId(null); setViewFullPage(false) }
  }

  const handleRestore = async (c: Customer) => {
    try {
      await api.patch(`/customers/${c.id}/restore`, {})
      void logActivity({ tenantId, docType: 'customer', docId: c.id, docNo: c.code, action: 'restored' })
      setDeletedDocs(prev => prev.filter(d => d.id !== c.id))
      onReload?.()
      onSuccess(`"${c.name}" restored`)
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Restore failed')
    }
  }

  const goToInvoice = (sinvId: number) => {
    setDrawerId(null); setViewFullPage(false)
    navigate('/sales', { state: { tab: 'invoice', sinvId } })
  }

  // ─── Render (same layout as the Vendors page) ────────────────────────────────
  return (
    <div className="module-card cu">

      {/* Summary strip — counts plus receivables; overdue / over-limit act as quick filters */}
      {activeTab === 'customers' && tenanted.length > 0 && (
        <div className="cu-summary">
          <span className="cu-summary-label">Summary</span>
          <span className="cu-summary-sep"/>
          <span><strong>{stats.total}</strong> total</span>
          <span className="cu-summary-sep"/>
          <span><strong className="ok">{stats.active}</strong> active</span>
          <span className="cu-summary-sep"/>
          <span><strong className="muted">{stats.total - stats.active}</strong> inactive</span>
          <span className="cu-summary-sep"/>
          <span>Billed <strong>{inrShort(stats.billed)}</strong></span>
          <span className="cu-summary-sep"/>
          <span>Outstanding <strong>{inrShort(stats.outstanding)}</strong></span>
          <span className="cu-summary-sep"/>
          <button type="button" className={`cu-summary-filter${stats.overdue ? ' bad' : ''}${quickFilter === 'overdue' ? ' on' : ''}`}
            onClick={() => setQuickFilter(f => f === 'overdue' ? 'all' : 'overdue')} title="Show customers with overdue invoices">
            <strong>{inrShort(stats.overdue)}</strong> overdue{stats.overdueCustomers ? ` · ${stats.overdueCustomers}` : ''}
          </button>
          <span className="cu-summary-sep"/>
          <button type="button" className={`cu-summary-filter${stats.overLimit ? ' bad' : ''}${quickFilter === 'overLimit' ? ' on' : ''}`}
            onClick={() => setQuickFilter(f => f === 'overLimit' ? 'all' : 'overLimit')} title="Show customers over their credit limit">
            <strong>{stats.overLimit}</strong> over credit limit
          </button>
        </div>
      )}

      {activeTab === 'groups' && (
        <GroupsTab
          groups={tenantedGroups}
          allGroups={groups}
          customers={customers}
          canWrite={canWrite}
          tenantId={tenantId}
          onGroupsUpdate={onGroupsUpdate}
          onCustomersUpdate={next => onUpdate(next)}
          onReloadGroups={onReloadGroups}
          onError={onError}
          onSuccess={onSuccess}
          onGroupClick={name => {
            clearFilters()
            setShowDeleted(false)
            setGroupFilter(name as CustomerGroup)
            setActiveTab('customers')
          }}
        />
      )}

      {activeTab === 'customers' && tenanted.length === 0 && !showDeleted && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--bp-light)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Users size={28} style={{ color: 'var(--bp)' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No customers yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Add your first customer to start raising proposals and invoices</div>
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && <button className="coa-btn-primary" onClick={openAdd} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Customer</button>}
            <DataFileButton title="Customers" sections={['customerGroups', 'customers']} canImport={canImport && canWrite}
              onImported={() => { onReload?.(); onReloadGroups?.() }} onSuccess={onSuccess} onError={onError}/>
            {/* The list toolbar (with its Show Deleted toggle) is hidden while there are no active customers */}
            <button className="coa-btn-outline" onClick={() => setShowDeleted(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Trash2 size={14}/> Show Deleted Customers</button>
          </div>
        </div>
      )}

      {activeTab === 'customers' && (tenanted.length > 0 || showDeleted) && (<>
        <div className="coa-toolbar">
          <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
            <Search size={14} className="coa-search-icon"/>
            <input maxLength={100} className="coa-search" placeholder="Search code, name, contact, phone, email, GST…" value={search}
              onChange={e => setSearch(e.target.value)}/>
          </div>
          <select className="coa-filter-select" value={statusFilter} onChange={e => setStatus(e.target.value as typeof statusFilter)}>
            <option value="All">All Status</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          <select className="coa-filter-select" value={groupFilter} onChange={e => setGroupFilter(e.target.value as typeof groupFilter)}>
            <option value="All">All Groups</option>
            {tenantedGroups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
          </select>
          <div className="coa-date-range">
            <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
            <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => setDateFrom(clampFrom(e.target.value, dateTo))} title="Created from"/>
            <span className="coa-date-range-sep">–</span>
            <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo} onChange={e => setDateTo(clampTo(e.target.value, dateFrom))} title="Created to"/>
            {(dateFrom || dateTo) && (
              <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }} title="Clear">
                <X size={11}/>
              </button>
            )}
          </div>
          <button
            className="coa-btn-outline"
            style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
            onClick={() => setShowDeleted(v => !v)}
            title={showDeleted ? 'Back to active customers' : 'Show deleted customers'}
          >
            <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
          </button>
          {!showDeleted && <DataFileButton title="Customers" sections={['customerGroups', 'customers']} canImport={canImport && canWrite}
            onImported={() => { onReload?.(); onReloadGroups?.() }} onSuccess={onSuccess} onError={onError}/>}
          {canWrite && !showDeleted && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> Add Customer</button>}
        </div>

        {quickFilter !== 'all' && (
          <div className="cu-filter-note">
            Showing customers {quickFilter === 'overdue' ? 'with overdue invoices' : 'over their credit limit'}
            <button onClick={() => setQuickFilter('all')}><X size={12}/> Show all</button>
          </div>
        )}

        {/* Table */}
        <div className="coa-table-wrap cu-list">
          <table className="coa-table">
            <thead>
              <tr>
                <SortTh col="name"         label="Code · Name"   sort={sort} onSort={onSort} style={{ width: '21%' }}/>
                <SortTh col="group"        label="Group"         sort={sort} onSort={onSort} style={{ width: '9%' }}/>
                <th style={{ width: '14%' }}>Contact · Phone</th>
                <th style={{ width: '15%' }}>Email</th>
                <th style={{ width: '11%' }}>GST No.</th>
                <SortTh col="paymentTerms" label="Terms"         sort={sort} onSort={onSort} style={{ width: '7%' }}/>
                <SortTh col="outstanding"  label="Outstanding"   sort={sort} onSort={onSort} style={{ width: '9%' }} align="right"/>
                <SortTh col="status"       label="Status"        sort={sort} onSort={onSort} style={{ width: '6%' }} align="center"/>
                <th style={{ width: '8%', textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paged.length === 0 && (
                <tr><td colSpan={9} className="coa-empty-row">
                  {showDeleted ? 'No deleted customers.' : filtersActive ? 'No customers match these filters.' : 'No customers found. Click "Add Customer" to create one.'}
                  {filtersActive && <> <button className="cu-link" onClick={clearFilters}>Clear filters</button></>}
                </td></tr>
              )}
              {paged.map(c => {
                const isDeleted = !!c.deletedAt
                const people = contactsOf(c)
                const primary = people.find(k => k.isPrimary) ?? people[0]
                const groupName = c.autoGroup || c.group
                const color = groupColor.get(groupName) ?? '#94a3b8'
                return (
                  <tr key={c.id} className={isDeleted ? 'cu-row-deleted' : undefined}
                    style={{ cursor: isDeleted ? 'default' : 'pointer' }} onClick={() => !isDeleted && setDrawerId(c.id)}>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span className="coa-code" style={{ fontSize: '0.72rem' }}>{c.code}</span><BranchTag code={branchOf(c)}/>
                          {isDeleted && <span className="cu-deleted-tag">Deleted</span>}
                        </span>
                        <span style={{ fontSize: '0.82rem', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220 }}>{c.name}</span>
                      </div>
                    </td>
                    <td>
                      {groupName
                        ? <span className="badge" style={{ background: color + '20', color, border: 'none', fontWeight: 600, fontSize: '0.72rem' }}>
                            {c.autoGroup ? '⚡ ' : ''}{groupName}
                          </span>
                        : <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>—</span>}
                    </td>
                    <td style={{ fontSize: '0.8rem', color: '#475569' }}>
                      <div style={{ whiteSpace: 'nowrap' }}>
                        {primary?.name || c.contact || '—'}
                        {people.length > 1 && <span className="cu-more" title={people.slice(1).map(k => k.name).join(', ')}>+{people.length - 1}</span>}
                      </div>
                      {c.phone && <div style={{ fontSize: '0.74rem', color: '#94a3b8', whiteSpace: 'nowrap' }}>{c.phone}</div>}
                    </td>
                    <td style={{ fontSize: '0.79rem', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160 }} title={c.email}>{c.email || '—'}</td>
                    <td style={{ fontSize: '0.79rem', color: '#475569' }}>{c.gstNo || '—'}</td>
                    <td style={{ fontSize: '0.79rem', color: '#475569' }}>{c.paymentTerms}</td>
                    <td style={{ textAlign: 'right', fontSize: '0.82rem', fontWeight: 600, color: '#1e293b', whiteSpace: 'nowrap' }}>
                      {c.outstanding > 0
                        ? <>
                            {inr(c.outstanding)}
                            {c.overdueAmt > 0 && <div style={{ fontSize: '0.7rem', fontWeight: 600, color: '#be123c' }}>{inr(c.overdueAmt)} overdue</div>}
                            {c.creditLimit > 0 && c.outstanding > c.creditLimit && <div style={{ fontSize: '0.7rem', fontWeight: 600, color: '#c2410c' }}>over limit</div>}
                          </>
                        : <span style={{ color: '#cbd5e1' }}>—</span>}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`badge ${c.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{c.status}</span>
                    </td>
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                      <div className="cu-actions">
                      {isDeleted ? (
                        canWrite && <button className="coa-btn-edit" style={{ color: '#16a34a' }} onClick={() => handleRestore(c)} title="Restore"><RotateCcw size={13}/></button>
                      ) : (<>
                        {canWrite && <button className="coa-btn-edit" onClick={() => openEdit(c)} title="Edit"><Pencil size={13}/></button>}
                        <button className="coa-btn-edit" style={{ color: '#7c3aed' }} onClick={() => setLogDoc(c)} title="Activity Log"><Clock size={13}/></button>
                        {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(c)} title="Delete"><Trash2 size={13}/></button>}
                      </>)}
                      </div>
                    </td>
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
            Page {curPage} of {totalPages} · {sorted.length} customer{sorted.length !== 1 ? 's' : ''}
          </span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={curPage === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(curPage - 1)} disabled={curPage === 1}><ChevronLeft size={14}/></button>
            {pageNums(curPage, totalPages).map((n, i) =>
              n === '…'
                ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={'coa-pg-btn' + (n === curPage ? ' active' : '')} onClick={() => setPage(n)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(curPage + 1)} disabled={curPage === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={curPage === totalPages} title="Last">»</button>
          </div>
        </div>
      </>)}

      {/* ═══ Detail (app-standard view modal) ═══ */}
      {drawerCustomer && (() => {
        const c = drawerCustomer
        const l = ledgerOf(c.id)
        const color = groupColor.get(c.group)
        const closeView = () => { setDrawerId(null); setViewFullPage(false) }
        const body = (<>
                <div className="cu-view-id">
                  <Avatar name={c.name} color={color} size={40}/>
                  <div className="cu-drawer-badges">
                    <span className="cu-code-chip">{c.code}</span>
                    {c.group ? <GroupBadge name={c.group} color={color}/> : <span className="cu-muted" style={{ fontSize: '0.75rem' }}>No group</span>}
                    {c.autoGroup && <GroupBadge name={c.autoGroup} color={groupColor.get(c.autoGroup)} auto/>}
                    <StatusBadge status={c.status}/>
                  </div>
                </div>
                <div className="cu-kpis">
                  <div><span>Billed</span><strong>{inr(l.billed)}</strong><small>{l.count} invoice{l.count !== 1 ? 's' : ''}</small></div>
                  <div><span>Outstanding</span><strong>{inr(l.outstanding)}</strong>
                    <small className={l.overdue ? 'bad' : ''}>{l.overdue ? `${inr(l.overdue)} overdue` : 'Nothing overdue'}</small></div>
                </div>
                <div className="cu-credit-block">
                  <div className="cu-credit-block-head">
                    <span>Credit limit</span>
                    <strong>{num(c.creditLimit) > 0 ? inr(c.creditLimit) : 'No limit'}</strong>
                  </div>
                  {num(c.creditLimit) > 0 && <>
                    <CreditMeter used={l.outstanding} limit={num(c.creditLimit)}/>
                    <small className="cu-muted">
                      {l.outstanding > num(c.creditLimit)
                        ? `${inr(l.outstanding - num(c.creditLimit))} over limit`
                        : `${inr(num(c.creditLimit) - l.outstanding)} available`}
                      {' · '}{c.paymentTerms} terms
                    </small>
                  </>}
                </div>

                <h3 className="cu-section-title">Contact persons</h3>
                {contactsOf(c).length === 0 ? (
                  <p className="cu-muted cu-drawer-empty">No contact persons added.</p>
                ) : (
                  <ul className="cu-people">
                    {contactsOf(c).map((k, i) => (
                      <li key={i}>
                        <Avatar name={k.name || '?'} color={color} size={32}/>
                        <div className="cu-people-text">
                          <span className="cu-people-name">
                            {k.name}
                            {k.isPrimary && <span className="cu-primary-tag"><Star size={10}/> Primary</span>}
                          </span>
                          {k.designation && <span className="cu-muted">{k.designation}</span>}
                          <span className="cu-people-links">
                            {k.phone && <a href={`tel:${k.phone}`}><Phone size={11}/> {k.phone}</a>}
                            {k.email && <a href={`mailto:${k.email}`}><Mail size={11}/> {k.email}</a>}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="cu-section-title">Company details</h3>
                <dl className="cu-details">
                  <div><dt><Phone size={13}/> Phone</dt><dd>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—'}</dd></div>
                  <div><dt><Mail size={13}/> Email</dt><dd>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</dd></div>
                  <div><dt><FileText size={13}/> GSTIN</dt><dd className="mono">{c.gstNo || '—'}</dd></div>
                  <div><dt><CalendarDays size={13}/> Terms</dt><dd>{c.paymentTerms}</dd></div>
                  <div><dt><User size={13}/> Customer since</dt><dd>{c.createdAt ? c.createdAt.slice(0, 10) : '—'}</dd></div>
                  <div className="full"><dt><MapPin size={13}/> Address</dt><dd>{c.address || '—'}</dd></div>
                </dl>

                <h3 className="cu-section-title">
                  Invoices
                  {l.lastDate && <span className="cu-muted"> · last on {l.lastDate}</span>}
                </h3>
                {l.invoices.length === 0 ? (
                  <p className="cu-muted cu-drawer-empty">No invoices for this customer yet.</p>
                ) : (
                  <ul className="cu-inv-list">
                    {l.invoices.map(inv => (
                      <li key={inv.id}>
                        <button type="button" onClick={() => goToInvoice(inv.id)} title={`Open ${inv.sinvNo} in Sales`}>
                          <span className="cu-inv-main">
                            <span className="mono">{inv.sinvNo}</span>
                            <span className="cu-muted">{inv.date}{inv.dueDate && ` · due ${inv.dueDate}`}</span>
                          </span>
                          <span className="cu-inv-amt">{inr2(inv.grandTotal)}</span>
                          <InvStatus inv={inv} today={today}/>
                          <ExternalLink size={13} className="cu-inv-go"/>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
        </>)
        const footer = (<>
                <button className="coa-btn-outline" onClick={closeView}>Close</button>
                <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => setLogDoc(c)}>
                  <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
                </button>
                {canWrite && <>
                  <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }} onClick={() => { closeView(); setConfirmDelete(c) }}><Trash2 size={13}/> Delete</button>
                  <button className="coa-btn-primary" onClick={() => { closeView(); openEdit(c) }}><Pencil size={13}/> Edit</button>
                </>}
        </>)

        // Expanded: the same view as a full page (like the customer form)
        if (viewFullPage) {
          return (
            <div className="cu-fullpage" role="dialog" aria-modal="true" aria-label={`${c.name} details`}>
              <div className="cu-fullpage-head">
                <button className="cu-btn outline sm" onClick={closeView}><ArrowLeft size={14}/> Back</button>
                <h4>{c.name}</h4>
                <button className="cu-icon-btn" title="Back to dialog" onClick={() => setViewFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div className="cu-fullpage-body cu-view-body">{body}<RecordInternalNotes path="customers" id={c.id} party="customer" readOnly={!canWrite}/></div>
              <div className="cu-fullpage-foot">{footer}</div>
            </div>
          )
        }
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(760px, 96vw)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${c.name} details`}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{c.name}</h4>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <button className="coa-modal-close" title="Open full page" onClick={() => setViewFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeView} aria-label="Close"><X size={16}/></button>
                </div>
              </div>
              <div className="coa-modal-body cu-view-body">{body}<RecordInternalNotes path="customers" id={c.id} party="customer" readOnly={!canWrite}/></div>
              <div className="coa-modal-footer">{footer}</div>
            </div>
          </div>
        )
      })()}

      {/* ═══ Add / Edit form ═══ */}
      {showForm && (() => {
        const title = editId === null ? 'New customer' : 'Edit customer'
        const autoGroup = editId !== null ? customers.find(c => c.id === editId)?.autoGroup : undefined
        const groupMissing = !!form.group && !normalGroups.some(g => g.name === form.group)
        const body = (
          <div className="cu-form">
            {/* GSTIN → registered name, address and state (when the platform has set up the GST lookup) */}
            <GstinFetch gstin={form.gstNo ?? ''} onGstinChange={v => set('gstNo', v)}
              onFill={(tp, name) => {
                setForm(p => ({ ...p, gstNo: tp.gstin, name: name || p.name, address: tp.address || p.address, stateCode: tp.stateCode || p.stateCode }))
                setErrors(e => { const n = { ...e }; delete n.gstNo; delete n.name; return n })
              }}/>
            <fieldset>
              <legend>Basic information</legend>
              <div className="cu-form-grid">
                <label className="coa-label full">
                  Customer name <span className="req">*</span>
                  <input maxLength={120} autoFocus className={`coa-input${errors.name ? ' input-error' : ''}`} value={form.name}
                    onChange={e => set('name', e.target.value)} placeholder="Company or person name"/>
                  {errors.name && <span className="field-error">{errors.name}</span>}
                </label>
                <label className="coa-label">
                  Customer code <span className="req">*</span>
                  {editId === null ? (<>
                    <div className="cu-code-input">
                      <input className={`coa-input mono${errors.code ? ' input-error' : ''}`} value={form.code} maxLength={40}
                        onChange={e => set('code', e.target.value.toUpperCase().replace(/\s+/g, ''))}/>
                      <button type="button" className="cu-icon-btn" title="Regenerate code"
                        onClick={() => { suggestCode().then(code => set('code', code)).catch(() => set('code', CustomerService.nextCustomerCode(customers, tenantId))) }}><RefreshCw size={14}/></button>
                    </div>
                    {errors.code
                      ? <span className="field-error">{errors.code}</span>
                      : <span className="field-hint">Auto-generated. You can change it now; it is locked once saved.</span>}
                  </>) : (<>
                    <div className="cu-code-input locked">
                      <input className="coa-input mono" value={form.code} readOnly disabled/>
                      <Lock size={13}/>
                    </div>
                    <span className="field-hint">Code can't be changed after the customer is created.</span>
                  </>)}
                </label>
                <label className="coa-label">
                  Group
                  <select className={`coa-input${errors.group ? ' input-error' : ''}`} value={form.group} onChange={e => handleGroupChange(e.target.value)}>
                    <option value="">— No group —</option>
                    {groupMissing && <option value={form.group}>{form.group}</option>}
                    {normalGroups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
                  </select>
                  {errors.group
                    ? <span className="field-error">{errors.group}</span>
                    : groupMissing
                      ? <span className="field-error">"{form.group}" no longer exists — pick another group or none</span>
                      : <span className="field-hint">{form.group ? 'Payment terms & credit limit come from this group' : 'Optional — a group sets payment terms & credit limit'}</span>}
                </label>
                {autoGroup && (
                  <div className="coa-label full">
                    Auto group <span className="cu-muted">(assigned by purchase value)</span>
                    <div style={{ marginTop: 6 }}><GroupBadge name={autoGroup} color={groupColor.get(autoGroup)} auto/></div>
                  </div>
                )}
                <label className="coa-label">
                  Status
                  <select className="coa-input" value={form.status} onChange={e => set('status', e.target.value as Customer['status'])}>
                    <option>Active</option>
                    <option>Inactive</option>
                  </select>
                </label>
              </div>
            </fieldset>

            <fieldset>
              <legend>Contact persons</legend>
              <div className="cu-people-edit">
                {contactRows.length === 0 && <p className="cu-muted cu-people-none">No contact persons yet.</p>}
                {contactRows.map((k, i) => {
                  const ce = errors.contacts?.[i] ?? {}
                  return (
                    <div key={i} className={`cu-person${k.isPrimary ? ' primary' : ''}`}>
                      <div className="cu-person-head">
                        <span className="cu-person-no">Person {i + 1}</span>
                        <button type="button" className={`cu-primary-btn${k.isPrimary ? ' on' : ''}`} onClick={() => makePrimary(i)}
                          title={k.isPrimary ? 'Primary contact' : 'Make primary contact'}>
                          <Star size={12}/> {k.isPrimary ? 'Primary' : 'Make primary'}
                        </button>
                        <button type="button" className="cu-icon-btn danger" onClick={() => removeContact(i)} title="Remove person"><Trash2 size={14}/></button>
                      </div>
                      <div className="cu-form-grid">
                        <label className="coa-label">
                          Name
                          <input maxLength={120} className={`coa-input${ce.name ? ' input-error' : ''}`} value={k.name} onChange={e => setContact(i, { name: e.target.value })} placeholder="Full name"/>
                          {ce.name && <span className="field-error">{ce.name}</span>}
                        </label>
                        <label className="coa-label">
                          Designation
                          <input maxLength={120} className="coa-input" value={k.designation} onChange={e => setContact(i, { designation: e.target.value })} placeholder="e.g. Purchase Manager"/>
                        </label>
                        <label className="coa-label">
                          Phone
                          <PhoneInput className={`coa-input${ce.phone ? ' input-error' : ''}`} value={k.phone} onChange={e => setContact(i, { phone: e.target.value })}/>
                          {ce.phone && <span className="field-error">{ce.phone}</span>}
                        </label>
                        <label className="coa-label">
                          Email
                          <input maxLength={120} className={`coa-input${ce.email ? ' input-error' : ''}`} type="email" value={k.email} onChange={e => setContact(i, { email: e.target.value })} placeholder="name@company.com"/>
                          {ce.email && <span className="field-error">{ce.email}</span>}
                        </label>
                      </div>
                    </div>
                  )
                })}
                <button type="button" className="cu-add-person" onClick={addContact}><Plus size={14}/> Add contact person</button>
              </div>
            </fieldset>

            <fieldset>
              <legend>Company contact</legend>
              <div className="cu-form-grid">
                <label className="coa-label">
                  Phone <span className="req">*</span>
                  <PhoneInput className={`coa-input${errors.phone ? ' input-error' : ''}`} value={form.phone}
                    onChange={e => set('phone', e.target.value)}/>
                  {errors.phone && <span className="field-error">{errors.phone}</span>}
                </label>
                <label className="coa-label">
                  Email
                  <input maxLength={120} className={`coa-input${errors.email ? ' input-error' : ''}`} type="email" value={form.email}
                    onChange={e => set('email', e.target.value)} placeholder="accounts@company.com"/>
                  {errors.email && <span className="field-error">{errors.email}</span>}
                </label>
                <label className="coa-label full">
                  Address
                  <textarea maxLength={2000} className="coa-input" rows={2} value={form.address} onChange={e => set('address', e.target.value)} placeholder="Billing address"/>
                </label>
              </div>
            </fieldset>

            <fieldset>
              <legend>Billing</legend>
              <div className="cu-form-grid">
                <label className="coa-label">
                  GSTIN
                  <input className={`coa-input mono${errors.gstNo ? ' input-error' : ''}`} value={form.gstNo} maxLength={15}
                    onChange={e => set('gstNo', e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder="33AABCS0001N1ZU"/>
                  {errors.gstNo && <span className="field-error">{errors.gstNo}</span>}
                </label>
                <label className="coa-label">
                  State (place of supply)
                  {stateOfGstin(form.gstNo)
                    ? <input className="coa-input" value={stateName(stateOfGstin(form.gstNo))} disabled title="From the GSTIN"/>
                    : <select className="coa-input" value={form.stateCode ?? ''} onChange={e => set('stateCode', e.target.value)}>
                        <option value="">— Same as ours / not set —</option>
                        {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name} ({o.code})</option>)}
                      </select>}
                  <span className="field-hint">{stateOfGstin(form.gstNo) ? 'From the GSTIN' : 'Decides IGST or CGST + SGST for buyers without a GSTIN'}</span>
                </label>
                <label className="coa-label">
                  Payment terms
                  <select className="coa-input" value={form.paymentTerms} onChange={e => set('paymentTerms', e.target.value)}
                    disabled={!!groupRule(form.group)}>
                    {!PAYMENT_TERMS.includes(form.paymentTerms) && <option>{form.paymentTerms}</option>}
                    {PAYMENT_TERMS.map(t => <option key={t}>{t}</option>)}
                  </select>
                  {groupRule(form.group) && <span className="field-hint"><Lock size={11}/> Set by the "{form.group}" group</span>}
                </label>
                <label className="coa-label">
                  Credit limit (₹)
                  <input className="coa-input" type="number" min={0} step={1000} value={form.creditLimit}
                    onChange={e => set('creditLimit', Math.max(0, Number(e.target.value) || 0))}
                    disabled={!!groupRule(form.group)}/>
                  <span className="field-hint">
                    {groupRule(form.group)
                      ? <><Lock size={11}/> Set by the "{form.group}" group — change it under Groups</>
                      : '0 = no limit'}
                  </span>
                </label>
              </div>
            </fieldset>
          </div>
        )
        const footer = (<>
          <button className="cu-btn outline" onClick={closeForm}>Cancel</button>
          <button className="cu-btn primary" onClick={() => void handleSave()} disabled={savingCustomer}>{savingCustomer ? 'Checking…' : editId === null ? 'Add customer' : 'Save changes'}</button>
        </>)

        if (formFullPage) {
          return (
            <div className="cu-fullpage">
              <div className="cu-fullpage-head">
                <button className="cu-btn outline sm" onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4>{title}</h4>
                <button className="cu-icon-btn" title="Back to dialog" onClick={() => setFormFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div className="cu-fullpage-body">{body}<RecordInternalNotes path="customers" id={editId} party="customer" readOnly={!canWrite}/></div>
              <div className="cu-fullpage-foot">{footer}</div>
            </div>
          )
        }
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal cu-modal" style={{ width: 'min(640px, 95vw)' }} onClick={e => e.stopPropagation()}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void handleSave() }}>
              <div className="coa-modal-header">
                <span>{title}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <button className="coa-modal-close" title="Open full page" onClick={() => setFormFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeForm} aria-label="Close"><X size={16}/></button>
                </div>
              </div>
              <div className="coa-modal-body">{body}<RecordInternalNotes path="customers" id={editId} party="customer" readOnly={!canWrite}/></div>
              <div className="coa-modal-footer">{footer}</div>
            </div>
          </div>
        )
      })()}

      {/* Delete confirm */}
      {confirmDelete && (() => {
        const l = ledgerOf(confirmDelete.id)
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span>Delete customer</span>
                <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16}/></button>
              </div>
              <div className="coa-modal-body">
                <p style={{ margin: 0 }}>Delete <strong>{confirmDelete.name}</strong> ({confirmDelete.code})? You can restore it later from <em>Deleted</em>.</p>
                {l.outstanding > 0 && (
                  <p className="cu-warn-box"><AlertCircle size={14}/> This customer still owes {inr(l.outstanding)} across open invoices.</p>
                )}
              </div>
              <div className="coa-modal-footer">
                <button className="cu-btn outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
                <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
              </div>
            </div>
          </div>
        )
      })()}

      {logDoc && (
        <ActivityLogViewer docType="customer" docId={logDoc.id} docNo={logDoc.code} onClose={() => setLogDoc(null)}/>
      )}
    </div>
  )
}

// ── Groups sub-tab ────────────────────────────────────────────────────────────
type GroupTabProps = {
  groups: CustomerGroupDef[]
  allGroups: CustomerGroupDef[]
  customers: Customer[]
  canWrite: boolean
  tenantId: number
  onGroupsUpdate: (g: CustomerGroupDef[]) => void | Promise<SyncResult>
  onCustomersUpdate: (c: Customer[]) => void
  onReloadGroups?: () => void
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  onGroupClick: (groupName: string) => void
}

type GroupFormDraft = Omit<CustomerGroupDef, 'id'>
// A new group starts with no terms or limit chosen — the user picks them (payment terms are required)
const EMPTY_GROUP: GroupFormDraft = {
  name: '', paymentTerms: '', creditLimit: 0, color: '#3b82f6', description: '', tenantId: 0, minPurchaseValue: 0, groupType: 'normal',
}
const PRESET_COLORS = ['#3b82f6','#8b5cf6','#025864','#f59e0b','#ec4899','#10b981','#ef4444','#6366f1','#f97316','#94a3b8']

function GroupsTab({ groups, allGroups, customers, canWrite, tenantId, onGroupsUpdate, onCustomersUpdate, onReloadGroups, onError, onSuccess, onGroupClick }: GroupTabProps) {
  const [showDeleted, setShowDeleted] = useState(false)
  const [showForm, setShowForm]     = useState(false)
  const [editId, setEditId]         = useState<number | null>(null)
  const [form, setForm]             = useState<GroupFormDraft>({ ...EMPTY_GROUP, tenantId })
  const fe = useFieldErrors(form)
  const [confirmDel, setConfirmDel] = useState<CustomerGroupDef | null>(null)

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of customers) {
      if (c.tenantId !== tenantId) continue
      m.set(c.group, (m.get(c.group) ?? 0) + 1)
      if (c.autoGroup && c.autoGroup !== c.group) m.set(c.autoGroup, (m.get(c.autoGroup) ?? 0) + 1)
    }
    return m
  }, [customers, tenantId])


  const openAdd = () => { setEditId(null); setForm({ ...EMPTY_GROUP, tenantId }); fe.reset(); setShowForm(true) }
  const openEdit = (g: CustomerGroupDef) => {
    setEditId(g.id)
    const { id: _, ...rest } = g
    setForm({ ...rest, groupType: rest.groupType ?? ((rest.minPurchaseValue ?? 0) > 0 ? 'auto' : 'normal') })
    fe.reset()
    setShowForm(true)
  }
  const closeForm = () => setShowForm(false)

  const handleSave = async () => {
    const type = form.groupType ?? 'normal'
    if (!fe.validate({
      name: !form.name.trim() && 'Group name is required.',
      paymentTerms: type === 'normal' && !form.paymentTerms && 'Select the default payment terms.',
      minPurchaseValue: type === 'auto' && !(num(form.minPurchaseValue) > 0) && 'Auto groups need a minimum purchase value above 0.',
    })) return
    const payload: GroupFormDraft = { ...form, groupType: type, minPurchaseValue: type === 'auto' ? num(form.minPurchaseValue) : 0 }
    const before = editId !== null ? allGroups.find(g => g.id === editId) : undefined
    const result = editId === null
      ? CustomerService.addGroup(allGroups, payload)
      : CustomerService.updateGroup(allGroups, editId, payload)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ name: result.error })
      else onError(result.error)
      return
    }
    const res = await onGroupsUpdate(result.data)
    if (failed(res)) { if (/name|already/i.test(res)) fe.setErrors({ name: res }); return }
    // Renaming a group must carry its customers along, or they end up orphaned
    const newName = payload.name.trim()
    if (before && before.name !== newName) {
      const moved = CustomerService.renameGroupOnCustomers(customers, tenantId, before.name, newName)
      if (moved !== customers) onCustomersUpdate(moved)
    }
    onSuccess(editId === null ? `Group "${newName}" added` : `Group "${newName}" updated`)
    closeForm()
  }

  const handleDelete = (g: CustomerGroupDef) => {
    const result = CustomerService.deleteGroup(allGroups, g.id, customers)
    if (!result.ok) { onError(result.error); return }
    onGroupsUpdate(result.data)
    onSuccess(`Group "${g.name}" deleted`)
    setConfirmDel(null)
  }

  // Same table as Vendors → Groups (app standard)
  const { sort: grpSort, onSort: onGrpSort } = useTableSort<'name' | 'groupType' | 'paymentTerms' | 'creditLimit' | 'minPurchaseValue' | 'count'>('name', 'asc')
  const rows = applySortFilter(
    groups.map(g => ({ ...g, groupType: g.groupType ?? 'normal', count: counts.get(g.name) ?? 0 })),
    grpSort as SortState<string>,
    (x, y) => x.name.localeCompare(y.name),
  )

  const { paged: pagedGroups, pager: pagerGroups } = usePagedRows(rows, 'group')

  return (
    <>
      {groups.length === 0 && !showDeleted && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Tag size={28} style={{ color: '#3b82f6' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No customer groups yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Groups set payment terms and credit limits for the customers in them</div>
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && <button className="coa-btn-primary" onClick={openAdd} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Group</button>}
            <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="customer groups"/>
          </div>
        </div>
      )}
      {showDeleted && (<>
        <div className="coa-toolbar" style={{ justifyContent: 'flex-end' }}>
          <ShowDeletedToggle on onToggle={() => setShowDeleted(false)} noun="customer groups"/>
        </div>
        <DeletedRecords<CustomerGroupDef>
          endpoint="/customers/groups" tenantId={tenantId} noun="customer groups" canWrite={canWrite}
          label={g => g.name}
          columns={[
            { label: 'Group Name', render: g => <GroupBadge name={g.name} color={g.color} auto={g.groupType === 'auto'}/> },
            { label: 'Default Payment Terms', render: g => g.paymentTerms },
            { label: 'Default Credit Limit', align: 'right', render: g => inr(g.creditLimit) },
          ]}
          onRestored={() => onReloadGroups?.()}
          onSuccess={onSuccess} onError={onError}
        />
      </>)}
      {groups.length > 0 && !showDeleted && (<>
        <div className="coa-toolbar">
          <span style={{ fontSize: '0.8rem', color: '#64748b', marginRight: 'auto' }}>{groups.length} group{groups.length !== 1 ? 's' : ''} configured</span>
          <ShowDeletedToggle on={false} onToggle={() => setShowDeleted(true)} noun="customer groups"/>
          {canWrite && <button className="coa-btn-primary" onClick={openAdd}><Plus size={14}/> Add Group</button>}
        </div>
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead>
              <tr>
                <SortTh col="name"             label="Group Name"            sort={grpSort} onSort={onGrpSort}/>
                <SortTh col="groupType"        label="Type"                  sort={grpSort} onSort={onGrpSort}/>
                <SortTh col="paymentTerms"     label="Default Payment Terms" sort={grpSort} onSort={onGrpSort}/>
                <SortTh col="creditLimit"      label="Default Credit Limit"  sort={grpSort} onSort={onGrpSort} align="right"/>
                <SortTh col="minPurchaseValue" label="Min. Purchase Value"   sort={grpSort} onSort={onGrpSort} align="right"/>
                <th>Description</th>
                <SortTh col="count"            label="Customers"             sort={grpSort} onSort={onGrpSort}/>
                {canWrite && <th style={{ width: 80 }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {pagedGroups.map(g => {
                const isAuto = g.groupType === 'auto'
                return (
                  <tr key={g.id}>
                    <td><GroupBadge name={g.name} color={g.color} auto={isAuto}/></td>
                    <td>
                      <span className="badge" style={{ background: isAuto ? '#fef3c7' : '#f1f5f9', color: isAuto ? '#b45309' : '#475569', border: 'none', fontSize: '0.72rem' }}>
                        {isAuto ? '⚡ Auto' : 'Manual'}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.8rem', color: '#475569' }}>{isAuto ? '—' : g.paymentTerms}</td>
                    <td className="coa-bal">{isAuto ? '—' : num(g.creditLimit) > 0 ? inr(g.creditLimit) : 'No limit'}</td>
                    <td className="coa-bal">{isAuto ? inr(g.minPurchaseValue) : '—'}</td>
                    <td style={{ fontSize: '0.78rem', color: '#64748b', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.description}>{g.description || '—'}</td>
                    <td>
                      {g.count > 0
                        ? <button type="button" className="coa-link-btn" onClick={() => onGroupClick(g.name)} title="Show these customers"
                            style={{ background: 'none', border: 'none', color: 'var(--bp)', cursor: 'pointer', fontWeight: 600, padding: 0 }}>{g.count}</button>
                        : <span style={{ color: '#94a3b8' }}>0</span>}
                    </td>
                    {canWrite && (
                      <td>
                        <div className="coa-actions">
                          <button className="coa-btn-edit" title="Edit" onClick={() => openEdit(g)}><Pencil size={13}/></button>
                          <button className="coa-btn-edit" style={{ color: '#dc2626' }} title={g.count ? 'Reassign customers before deleting' : 'Delete'}
                            disabled={g.count > 0} onClick={() => setConfirmDel(g)}><Trash2 size={13}/></button>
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

      {/* Add / Edit group */}
      {showForm && (
        <div className="coa-modal-overlay">
          <div className="coa-modal cu-modal" style={{ width: 'min(520px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>{editId === null ? 'New group' : 'Edit group'}</span>
              <button className="coa-modal-close" onClick={closeForm} aria-label="Close"><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="cu-form-grid">
                <label className="coa-label full">
                  Group name <span className="req">*</span>
                  <input maxLength={80} autoFocus className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Wholesale"/>
                  <FieldError msg={fe.errors.name}/>
                  {editId !== null && (counts.get(allGroups.find(g => g.id === editId)?.name ?? '') ?? 0) > 0 && (
                    <span className="field-hint">Renaming moves its customers to the new name.</span>
                  )}
                </label>

                <div className="coa-label full">
                  Type
                  <div className="cu-type-cards">
                    {([
                      { value: 'normal', icon: <User size={16}/>, title: 'Manual', desc: 'Picked in the customer form' },
                      { value: 'auto',   icon: <Zap size={16}/>,  title: 'Auto',   desc: 'Assigned by total billing' },
                    ] as const).map(opt => {
                      const active = (form.groupType ?? 'normal') === opt.value
                      return (
                        <button key={opt.value} type="button" className={active ? 'active' : ''}
                          onClick={() => setForm(p => ({ ...p, groupType: opt.value, minPurchaseValue: opt.value === 'normal' ? 0 : p.minPurchaseValue }))}>
                          <span className="cu-type-icon">{opt.icon}</span>
                          <span><strong>{opt.title}</strong><small>{opt.desc}</small></span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {(form.groupType ?? 'normal') === 'normal' ? (<>
                  <label className="coa-label">
                    Default payment terms <span className="req">*</span>
                    <select className={fe.cls('paymentTerms', `coa-input${form.paymentTerms ? '' : ' is-placeholder'}`)} value={form.paymentTerms}
                      onChange={e => setForm(p => ({ ...p, paymentTerms: e.target.value }))}>
                      <option value="" disabled>Select payment terms</option>
                      {[...new Set([...PAYMENT_TERMS, ...(form.paymentTerms ? [form.paymentTerms] : [])])].map(t => <option key={t}>{t}</option>)}
                    </select>
                    <FieldError msg={fe.errors.paymentTerms}/>
                  </label>
                  <label className="coa-label">
                    Default credit limit (₹)
                    <input className="coa-input" type="number" min={0} value={form.creditLimit ? form.creditLimit : ''} placeholder="Enter limit — blank = no limit"
                      onChange={e => setForm(p => ({ ...p, creditLimit: Math.max(0, Number(e.target.value) || 0) }))}/>
                  </label>
                </>) : (
                  <label className="coa-label full">
                    Minimum total billing (₹) <span className="req">*</span>
                    <input className={fe.cls('minPurchaseValue', 'coa-input')} type="number" min={1} value={form.minPurchaseValue ?? 0}
                      onChange={e => setForm(p => ({ ...p, minPurchaseValue: Math.max(0, Number(e.target.value) || 0) }))}/>
                    <FieldError msg={fe.errors.minPurchaseValue}/>
                    <span className="field-hint">Customers whose total invoices reach this amount join this group.</span>
                  </label>
                )}

                <div className="coa-label full">
                  Colour
                  <div className="cu-swatches">
                    {PRESET_COLORS.map(c => (
                      <button key={c} type="button" className={form.color === c ? 'active' : ''} style={{ background: c }}
                        onClick={() => setForm(p => ({ ...p, color: c }))} aria-label={`Colour ${c}`}/>
                    ))}
                    <input type="color" value={form.color} onChange={e => setForm(p => ({ ...p, color: e.target.value }))} title="Custom colour"/>
                    <GroupBadge name={form.name || 'Preview'} color={form.color} auto={form.groupType === 'auto'}/>
                  </div>
                </div>

                <label className="coa-label full">
                  Description
                  <input maxLength={2000} className="coa-input" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional"/>
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="cu-btn outline" onClick={closeForm}>Cancel</button>
              <button className="cu-btn primary" onClick={handleSave}>{editId === null ? 'Add group' : 'Save changes'}</button>
            </div>
          </div>
        </div>
      )}

      {confirmDel && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Delete group</span>
              <button className="coa-modal-close" onClick={() => setConfirmDel(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ margin: 0 }}>Delete group <strong>{confirmDel.name}</strong>? You can restore it later from <b>Show Deleted</b>.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="cu-btn outline" onClick={() => setConfirmDel(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDel)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
