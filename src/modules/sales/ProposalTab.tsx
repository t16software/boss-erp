import { useState, useMemo, useEffect } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, FileText, Send, CheckCircle, XCircle, Maximize2, Minimize2, ArrowLeft, Package, Printer, Clock, CalendarDays, Receipt, RotateCcw } from 'lucide-react'
import { statusOptions, formStatusOptions, isLocked, canDelete, lockedReason } from './salesFlow'
import { SalesTable, SalesRow, DocCell, DateCell, ItemsCell, AmountCell, StatusCell, ActionsCell, RowAction, EmptyRow, TotalsRow } from './SalesTable'
import { branchOf } from '../shared/BranchTag'
import { SortTh, useTableSort, applySortFilter, pageNums, PAGE_SIZES, type PageSize } from '../shared/tableUtils'
import type { SalesProposal, SalesProposalItem, SalesProposalStatus, Customer, Branch, Product } from '../../types'
import { api } from '../../services/api'
import { useDiscountPolicy, capDiscount } from '../../services/discountPolicy'
import SearchCombo from '../shared/SearchCombo'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import SalesPdfViewer, { type PdfDocData } from '../shared/SalesPdfViewer'
import { useSentMailCheck } from '../shared/SentMailCheck'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'
import { localToday, fromMax, clampFrom, clampTo } from '../../services/dates'
import { defaultBranch, canPickBranch, multiBranch } from '../../services/branchScope'
import BranchTag from '../shared/BranchTag'
import { InternalNotesField, InternalNotesView } from '../shared/InternalNotes'
import SearchSelect from '../shared/SearchSelect'
import { useQuickCustomer } from '../shared/QuickCustomer'
import { docPartyName, snapOf } from '../../services/partySnapshot'
import { useDeletedParties, DeletedPartyMark } from '../shared/DeletedParty'
import { BulkDeleteDocs } from '../shared/BulkDeleteDocs'
import { useQuickProduct } from '../shared/QuickProduct'

const STATUSES: SalesProposalStatus[] = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Cancelled']

/** Line text — older proposals stored the product name instead of a description */
const lineText = (it: SalesProposalItem) => it.description || (it as { productName?: string }).productName || ''

const EMPTY_ITEM: Omit<SalesProposalItem, 'id' | 'amount' | 'discountAmount' | 'taxAmount' | 'total'> = {
  description: '', qty: 1, unit: 'Nos', unitPrice: 0, discountPct: 0, taxPct: 18,
}

function calcItem(raw: Omit<SalesProposalItem, 'amount' | 'discountAmount' | 'taxAmount' | 'total'>): Pick<SalesProposalItem, 'amount' | 'discountAmount' | 'taxAmount' | 'total'> {
  const amount         = raw.qty * raw.unitPrice
  const discountAmount = (amount * raw.discountPct) / 100
  const taxable        = amount - discountAmount
  const taxAmount      = (taxable * raw.taxPct) / 100
  const total          = taxable + taxAmount
  return { amount, discountAmount, taxAmount, total }
}

const today = () => localToday()
const in30   = () => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10) }

type FormDraft = {
  customerId: number
  email: string
  date: string
  validUntil: string
  branchCode: string
  subject: string
  introText: string
  status: SalesProposalStatus
  items: SalesProposalItem[]
  terms: string
  notes: string
  internalNotes?: string
}

const EMPTY_FORM: FormDraft = {
  customerId: 0, email: '', date: today(), validUntil: in30(),
  branchCode: '', subject: '', introText: '', status: 'Draft',
  items: [], terms: 'Payment due within 30 days. Prices valid until the validity date above.', notes: '', internalNotes: '',
}

type Props = {
  customers: Customer[]
  branches: Branch[]
  products: Product[]
  tenantId: number
  canWrite: boolean
  /** Admins: Delete all (the listed documents) */
  canBulkDelete?: boolean
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  onCreatePackingList?: (proposal: SalesProposal) => void
  /** Bill the proposal straight away (services, or goods sent without a packing list / delivery) */
  onCreateInvoice?: (proposal: SalesProposal) => void
  onCountsChange?: (counts: Record<string, number>) => void
}

export default function ProposalTab({ customers, branches, products, tenantId, canWrite, canBulkDelete = false, onError, onSuccess, onCreatePackingList, onCreateInvoice, onCountsChange }: Props) {
  // Customers deleted since — their documents keep the name, marked as deleted
  const goneCustomers = useDeletedParties('customer')
  // Business Control → Discounts: the Disc % field is hidden when discounts are off, and capped
  const discPolicy = useDiscountPolicy()
  const [proposals, setProposals]     = useState<SalesProposal[]>([])
  const [loading, setLoading]         = useState(true)
  const [search, setSearch]           = useState('')
  const [statusFilter, setStatus]     = useState<SalesProposalStatus | 'All'>('All')
  const [customerFilter, setCustomer] = useState<number | 'All'>('All')
  const [dateFrom, setDateFrom]        = useState('')
  const [dateTo, setDateTo]            = useState('')
  const [page, setPage]               = useState(1)
  const [pageSize, setPageSize]        = useState<PageSize>(25)
  const { sort, onSort }               = useTableSort<'proposalNo' | 'date' | 'total' | 'status' | 'customerName'>()
  const [showForm, setShowForm]       = useState(false)
  const [fullPage, setFullPage]       = useState(false)
  const [editId, setEditId]           = useState<number | null>(null)
  const [form, setForm]               = useState<FormDraft>(EMPTY_FORM)
  const [showDetail, setShowDetail]   = useState<SalesProposal | null>(null)
  const [detailFullPage, setDetailFullPage] = useState(false)
  const [saving, setSaving]           = useState(false)
  const fe = useFieldErrors(form)

  const [custQuery, setCustQuery]     = useState('')
  const [pdfDoc, setPdfDoc]           = useState<PdfDocData | null>(null)
  // "Sent" only after the proposal has gone out: no email in its history → ask (email now / mark anyway)
  const sentCheck = useSentMailCheck()
  const [markOnEmail, setMarkOnEmail] = useState<SalesProposal | null>(null)
  const [logDoc, setLogDoc]           = useState<SalesProposal | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SalesProposal | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)

  const loadProposals = (deleted = false) => {
    setLoading(true)
    const url = deleted ? '/sales-flow/proposals?deleted=true' : '/sales-flow/proposals'
    api.get<SalesProposal[]>(url)
      .then(data => setProposals(data))
      .catch(e => onError(String((e as Error).message ?? e)))
      .finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadProposals(showDeleted) }, [showDeleted])

  const tenantCustomers = useMemo(() => customers.filter(c => c.tenantId === tenantId && c.status === 'Active'), [customers, tenantId])
  const tenantProducts  = useMemo(() => products.filter(p => p.tenantId === tenantId && p.status === 'Active'), [products, tenantId])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const base = proposals
      .filter(p => p.tenantId === tenantId)
      .filter(p => statusFilter === 'All' || p.status === statusFilter)
      .filter(p => customerFilter === 'All' || p.customerId === customerFilter)
      .filter(p => !dateFrom || p.date >= dateFrom)
      .filter(p => !dateTo   || p.date <= dateTo)
      .filter(p =>
        q === '' ||
        p.proposalNo.toLowerCase().includes(q) ||
        p.subject.toLowerCase().includes(q) ||
        docPartyName('customer', p, customers, p.customerId, '').toLowerCase().includes(q)
      )
      .map(p => ({ ...p, customerName: docPartyName('customer', p, customers, p.customerId, '') }))
    return applySortFilter(base, sort as { col: string | null; dir: 'asc' | 'desc' }, (a, b) => b.id - a.id)
  }, [proposals, search, statusFilter, customerFilter, dateFrom, dateTo, tenantId, customers, sort])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const customerName = (id: number) => customers.find(c => c.id === id)?.name ?? '-'

  const openAdd = () => {
    setEditId(null)
    fe.reset()
    setForm({
      ...EMPTY_FORM,
      branchCode: defaultBranch(branches),
      date: today(), validUntil: in30(),
    })
    setCustQuery('')
    setFullPage(false)
    setShowForm(true)
  }

  const openEdit = (p: SalesProposal) => {
    setEditId(p.id)
    fe.reset()
    setForm({
      customerId: p.customerId, email: p.email ?? '', date: p.date, validUntil: p.validUntil,
      branchCode: p.branchCode, subject: p.subject ?? '', introText: p.introText ?? '',
      status: p.status, items: Array.isArray(p.items) ? p.items.map(i => ({ ...i, description: lineText(i) })) : [],
      terms: p.terms ?? '', notes: p.notes ?? '', internalNotes: p.internalNotes ?? '',
    })
    const cust = customers.find(c => c.id === p.customerId)
    setCustQuery(cust?.name ?? '')
    setFullPage(false)
    setShowForm(true)
  }

  const handleCustomerChange = (id: number) => {
    const cust = customers.find(c => c.id === id)
    setForm(p => ({ ...p, customerId: id, email: cust?.email ?? p.email }))
    setCustQuery(cust?.name ?? '')
  }

  const addItem = () => {
    const raw = { ...EMPTY_ITEM, id: (form.items.at(-1)?.id ?? 0) + 1 }
    setForm(p => ({ ...p, items: [...p.items, { ...raw, ...calcItem(raw) }] }))
  }

  const updateItem = (idx: number, field: keyof typeof EMPTY_ITEM, value: string | number) => {
    setForm(p => {
      const items = p.items.map((it, i) => {
        if (i !== idx) return it
        const updated = { ...it, [field]: value }
        return { ...updated, ...calcItem(updated) }
      })
      return { ...p, items }
    })
  }

  const removeItem = (idx: number) => setForm(p => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))

  const formTotals = useMemo(() => {
    const subtotal      = form.items.reduce((s, i) => s + i.amount, 0)
    const totalDiscount = form.items.reduce((s, i) => s + i.discountAmount, 0)
    const totalTax      = form.items.reduce((s, i) => s + i.taxAmount, 0)
    const grandTotal    = form.items.reduce((s, i) => s + i.total, 0)
    return { subtotal, totalDiscount, totalTax, grandTotal }
  }, [form.items])

  const handleSubmit = async () => {
    const filledItems = form.items.filter(i => i.description.trim() !== '')
    if (!fe.validate({
      customerId: !form.customerId && 'Please select a customer.',
      date: !form.date && 'Proposal date is required.',
      validUntil: !form.validUntil ? 'Valid until date is required.' : form.validUntil < form.date && 'Must be on or after the proposal date.',
      subject: !form.subject.trim() && 'Subject / title is required.',
      items: filledItems.length === 0 && 'Add at least one line item with a description.',
    })) return
    let cleanForm = { ...form, items: filledItems }
    const before = editId !== null ? proposals.find(p => p.id === editId) : undefined
    let emailAfter = false
    if (form.status === 'Sent' && before?.status !== 'Sent') {
      const choice = await sentCheck.check('proposal', before?.proposalNo, before ? `Proposal ${before.proposalNo}` : 'this new proposal', 'customer')
      if (choice === 'cancel') return
      // Saved with its current status; it becomes Sent once the email goes
      if (choice === 'email') { cleanForm = { ...cleanForm, status: before?.status ?? 'Draft' }; emailAfter = true }
    }
    setSaving(true)
    try {
      if (editId !== null) {
        const orig = proposals.find(p => p.id === editId)
        const updated = await api.put<SalesProposal>(`/sales-flow/proposals/${editId}`, {
          ...cleanForm, ...formTotals, tenantId,
        })
        setProposals(prev => prev.map(p => p.id === editId ? updated : p))
        if (emailAfter) emailThenMark(updated)
        onSuccess('Proposal updated')
        void logActivity({ tenantId, docType: 'proposal', docId: updated.id, docNo: updated.proposalNo, action: 'updated',
          notes: buildDiff([
            ['Customer', customerName(orig?.customerId ?? 0), customerName(form.customerId)],
            ['Subject', orig?.subject, form.subject],
            ['Date', orig?.date, form.date],
            ['Status', orig?.status, form.status],
            ['Items', orig?.items?.length, filledItems.length],
            ['Total', orig?.grandTotal !== undefined ? `₹${Number(orig.grandTotal).toFixed(2)}` : undefined, `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      } else {
        // Numbered on the server from the organisation's number series (Business Control → Number Series)
        const created = await api.post<SalesProposal>('/sales-flow/proposals', {
          ...cleanForm, ...formTotals, proposalNo: undefined, tenantId,
        })
        setProposals(prev => [...prev, created])
        if (emailAfter) emailThenMark(created)
        onSuccess(`Proposal ${created.proposalNo} created`)
        void logActivity({ tenantId, docType: 'proposal', docId: created.id, docNo: created.proposalNo, action: 'created',
          notes: buildSummary([
            ['Customer', customerName(form.customerId)],
            ['Items', filledItems.length],
            ['Total', `₹${formTotals.grandTotal.toFixed(2)}`],
          ]) || undefined,
        })
      }
      setShowForm(false); setFullPage(false); setForm(EMPTY_FORM); setEditId(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (p: SalesProposal) => {
    try {
      await api.delete(`/sales-flow/proposals/${p.id}`)
      setProposals(prev => prev.filter(x => x.id !== p.id))
      onSuccess(`${p.proposalNo} deleted`)
      void logActivity({ tenantId, docType: 'proposal', docId: p.id, docNo: p.proposalNo, action: 'deleted' })
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  /** Restore a deleted document (Show Deleted): it is back in the list; the server and this log record the restore */
  const handleRestore = async (p: { id: number; proposalNo: string }) => {
    try {
      await api.patch(`/sales-flow/proposals/${p.id}/restore`, {})
      setProposals(prev => prev.filter(x => x.id !== p.id))
      onSuccess(`${p.proposalNo} restored`)
      void logActivity({ tenantId, docType: 'proposal', docId: p.id, docNo: p.proposalNo, action: 'restored' })
    } catch (e: unknown) { onError(e instanceof Error ? e.message : String(e)) }
  }


  const handleStatus = async (p: SalesProposal, status: SalesProposalStatus) => {
    if (status === 'Sent' && p.status !== 'Sent') {
      const choice = await sentCheck.check('proposal', p.proposalNo, `Proposal ${p.proposalNo}`, 'customer')
      if (choice === 'cancel') return
      if (choice === 'email') { emailThenMark(p); return }
    }
    await applyStatus(p, status)
  }
  /** Open the proposal with the Email form; it is marked Sent once the email goes */
  const emailThenMark = (p: SalesProposal) => { setMarkOnEmail(p); setPdfDoc(buildPdf(p)) }

  const applyStatus = async (p: SalesProposal, status: SalesProposalStatus) => {
    try {
      const updated = await api.patch<SalesProposal>(`/sales-flow/proposals/${p.id}/status`, { status })
      setProposals(prev => prev.map(x => x.id === p.id ? updated : x))
      onSuccess(`${p.proposalNo} -> ${status}`)
      void logActivity({ tenantId, docType: 'proposal', docId: p.id, docNo: p.proposalNo, action: 'status_changed', notes: `${p.status} → ${status}` })
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    }
  }

  const statusBadge = (s: SalesProposalStatus) => {
    const cls = s === 'Accepted' ? 'badge badge-ok' : s === 'Sent' ? 'badge badge-info' : s === 'Rejected' || s === 'Cancelled' ? 'badge badge-off' : 'badge'
    const icon = s === 'Accepted' ? <CheckCircle size={10}/> : s === 'Sent' ? <Send size={10}/> : s === 'Rejected' ? <XCircle size={10}/> : s === 'Draft' ? <FileText size={10}/> : null
    return <span className={cls} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>{icon}{s}</span>
  }

  const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })

  const buildPdf = (p: SalesProposal): PdfDocData => ({
    type: 'proposal',
    docNo: p.proposalNo, date: p.date, status: p.status,
    customerName: docPartyName('customer', p, customers, p.customerId, '-'),
    partySnapshot: snapOf(p),
    branchCode: p.branchCode,
    email: p.email, validUntil: p.validUntil, subject: p.subject,
    introText: p.introText, terms: p.terms,
    grandTotal: Number(p.grandTotal) || 0,
    notes: p.notes,
    items: (Array.isArray(p.items) ? p.items : []).map((it, i) => ({
      no: i + 1, name: lineText(it), qty: it.qty, unit: it.unit,
      unitPrice: it.unitPrice, discountPct: it.discountPct, taxPct: it.taxPct,
      amount: it.amount, discountAmount: it.discountAmount, taxAmount: it.taxAmount, total: it.total,
    })),
  })

  const acceptedCount = filtered.filter(p => p.status === 'Accepted').length
  const pendingCount  = filtered.filter(p => p.status === 'Sent').length

  useEffect(() => {
    onCountsChange?.({ total: filtered.length, accepted: acceptedCount, pending: pendingCount })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered.length, acceptedCount, pendingCount])

  // "+ Add customer" in the customer search: a short form, then the new customer is selected here
  const quickCust = useQuickCustomer(tenantCustomers, id => { handleCustomerChange(id); fe.clear('customerId') }, tenantId)
  const quickProduct = useQuickProduct(tenantId, 'a proposal')

  return (
    <div>
      {/* Single combined toolbar row */}
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search no., subject, customer…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
          <input
            type="date"
            className="coa-date-range-input"
            value={dateFrom}
            max={fromMax(dateTo)}
            onChange={e => { setDateFrom(clampFrom(e.target.value, dateTo)); setPage(1) }}
            title="From date"
          />
          <span className="coa-date-range-sep">–</span>
          <input
            type="date"
            className="coa-date-range-input"
            value={dateTo}
            min={dateFrom || undefined}
            max={localToday()}
            onChange={e => { setDateTo(clampTo(e.target.value, dateFrom)); setPage(1) }}
            title="To date"
          />
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }} title="Clear date range">
              <X size={11}/>
            </button>
          )}
        </div>
        <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatus(e.target.value as SalesProposalStatus | 'All'); setPage(1) }}>
          <option value="All">All Statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <SearchSelect className="coa-filter-select" style={{ minWidth: 200 }} emptyLabel="All Customers" value={customerFilter === 'All' ? '' : customerFilter} onChange={v => { setCustomer(v === '' ? 'All' : Number(v)); setPage(1) }} options={tenantCustomers.map(c => ({ value: c.id, label: c.name, hint: c.code }))}/>
        <button
          className="coa-btn-outline"
          style={{ flexShrink: 0, color: showDeleted ? '#dc2626' : '#64748b', borderColor: showDeleted ? '#fca5a5' : '#e2e8f0', background: showDeleted ? '#fef2f2' : undefined }}
          onClick={() => { setShowDeleted(v => !v); setPage(1) }}
        >
          <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
        </button>
        {canBulkDelete && canWrite && !showDeleted && (
          <BulkDeleteDocs path="sales-flow/proposals" ids={filtered.map(d => d.id)} noun="proposal" plural="proposals" filtered={filtered.length !== proposals.length}
            onDone={() => loadProposals(false)} onSuccess={onSuccess} onError={onError}/>
        )}
        {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> New Proposal</button>}
      </div>

      <SalesTable>
        <thead>
          <tr>
            <SortTh col="proposalNo"   label="Proposal · Customer" sort={sort} onSort={onSort} className="sl-c-doc"/>
            <SortTh col="date"         label="Date"     sort={sort} onSort={onSort} className="sl-c-date"/>
            <th className="sl-c-date">Valid until</th>
            <th className="sl-c-items">Items</th>
            <SortTh col="total"  label="Grand Total" sort={sort} onSort={onSort} className="sl-c-amount" align="right"/>
            <SortTh col="status" label="Status" sort={sort} onSort={onSort} className="sl-c-status" align="center"/>
            {canWrite && <th className="sl-c-actions">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 && (
            <EmptyRow colSpan={canWrite ? 7 : 6} loading={loading}>No proposals found. Click "New Proposal" to create one.</EmptyRow>
          )}
          {paged.map(p => {
            const isDeleted = !!p.deletedAt
            const expired = new Date(p.validUntil) < new Date() && (p.status === 'Draft' || p.status === 'Sent')
            return (
              <SalesRow key={p.id} deleted={isDeleted} onOpen={() => setShowDetail(p)}>
                <DocCell party={docPartyName('customer', p, customers, p.customerId, '-')} partyDeleted={goneCustomers.has(Number(p.customerId)) && 'customer'} no={p.proposalNo} branch={branchOf(p)} deleted={isDeleted} sub={p.subject || 'No subject'}/>
                <DateCell date={p.date}/>
                <DateCell date={p.validUntil} tone={expired ? 'danger' : undefined} note={expired ? 'Expired' : undefined}/>
                <ItemsCell count={Array.isArray(p.items) ? p.items.length : 0}/>
                <AmountCell value={p.grandTotal}/>
                <StatusCell status={p.status} options={statusOptions('proposal', p.status)} onChange={s => handleStatus(p, s)} editable={canWrite && !isDeleted}/>
                {canWrite && (
                  <ActionsCell>
                    {isDeleted ? (
                      <>
                        <RowAction icon={<RotateCcw size={13}/>} label="Restore" tone="accent" onClick={() => void handleRestore(p)}/>
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(p)}/>
                      </>
                    ) : (
                      <>
                        {onCreatePackingList && <RowAction icon={<Package size={13}/>} label="Create packing list" tone="accent" onClick={() => onCreatePackingList(p)}/>}
                        {onCreateInvoice && <RowAction icon={<Receipt size={13}/>} label="Create invoice" tone="success" onClick={() => onCreateInvoice(p)}/>}
                        {!isLocked('proposal', p.status) && <RowAction icon={<Pencil size={13}/>} label="Edit" tone="primary" onClick={() => openEdit(p)}/>}
                        <RowAction icon={<Clock size={13}/>} label="Activity log" tone="log" onClick={() => setLogDoc(p)}/>
                        {canDelete('proposal', p.status) && <RowAction icon={<Trash2 size={13}/>} label="Delete" tone="danger" onClick={() => setConfirmDelete(p)}/>}
                      </>
                    )}
                  </ActionsCell>
                )}
              </SalesRow>
            )
          })}
        </tbody>
        {filtered.length > 0 && (
          <TotalsRow
            label={`${filtered.length} proposal${filtered.length !== 1 ? 's' : ''}`}
            before={4}
            amount={filtered.reduce((s, p) => s + (Number(p.grandTotal) || 0), 0)}
            after={canWrite ? 2 : 1}
          />
        )}
      </SalesTable>

      <div className="coa-pagination">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="coa-pg-size-label">Rows:</span>
          <select className="coa-pg-size" value={pageSize} onChange={e => { setPageSize(Number(e.target.value) as PageSize); setPage(1) }}>
            {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <span className="coa-pagination-info">
          Page {page} of {totalPages} · {filtered.length} proposal{filtered.length !== 1 ? 's' : ''}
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

      {showDetail && (() => {
        const closeDetail = () => { setShowDetail(null); setDetailFullPage(false) }
        const p = showDetail

        const detailBody = (
          <div className="coa-modal-body">
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#475569' }}>
              {statusBadge(p.status)}
              <span><strong>Date:</strong> {new Date(p.date).toLocaleDateString('en-IN')}</span>
              <span><strong>Valid Until:</strong> {new Date(p.validUntil).toLocaleDateString('en-IN')}</span>
              {p.branchCode && <span className="branch-meta"><strong>Branch:</strong> <BranchTag code={p.branchCode} always/></span>}
            </div>
            <div style={{ marginBottom: '0.5rem' }}>
              <strong style={{ fontSize: '1rem', color: '#1e293b' }}>{p.subject}</strong>
            </div>
            {p.introText && (
              <p style={{ fontSize: '0.82rem', color: '#475569', marginBottom: '0.75rem', lineHeight: 1.6 }}>{p.introText}</p>
            )}
            <div className="coa-table-wrap">
              <table className="coa-table">
                <thead>
                  <tr>
                    <th>Description</th><th>Qty</th><th>Unit</th>
                    <th className="coa-th-right">Unit Price</th>
                    <th className="coa-th-right">Disc%</th>
                    <th className="coa-th-right">Tax%</th>
                    <th className="coa-th-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(Array.isArray(p.items) ? p.items : []).map(i => (
                    <tr key={i.id}>
                      <td>{lineText(i)}</td>
                      <td>{i.qty}</td>
                      <td>{i.unit}</td>
                      <td className="coa-bal">{fmt(Number(i.unitPrice))}</td>
                      <td className="coa-bal">{i.discountPct}%</td>
                      <td className="coa-bal">{i.taxPct}%</td>
                      <td className="coa-bal">{fmt(Number(i.total))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.3rem', marginTop: '0.75rem', fontSize: '0.83rem', color: '#475569' }}>
              <span>Subtotal: {fmt(Number(p.subtotal))}</span>
              <span style={{ color: '#16a34a' }}>Discount: - {fmt(Number(p.totalDiscount))}</span>
              <span>Tax: {fmt(Number(p.totalTax))}</span>
              <span style={{ fontWeight: 800, fontSize: '0.98rem', color: '#0f172a', borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                Grand Total: {fmt(Number(p.grandTotal))}
              </span>
            </div>
            {p.terms && (
              <div style={{ marginTop: '0.75rem', padding: '0.6rem 0.8rem', background: '#f8fafc', borderRadius: 6, fontSize: '0.78rem', color: '#64748b', borderLeft: '3px solid #e2e8f0' }}>
                <strong style={{ display: 'block', marginBottom: '0.2rem', color: '#475569' }}>Terms & Conditions</strong>
                {p.terms}
              </div>
            )}
            {p.notes && (
              <p style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: '#64748b', fontStyle: 'italic' }}>{p.notes}</p>
            )}
            <InternalNotesView text={p.internalNotes}/>
          </div>
        )

        const detailFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeDetail}>Close</button>
            <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => setLogDoc(p)}>
              <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
            </button>
            <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => setPdfDoc(buildPdf(p))}>
              <Printer size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View PDF
            </button>
            {canWrite && onCreatePackingList && (
              <button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }} onClick={() => { onCreatePackingList(p); closeDetail() }}>
                <Package size={13} style={{ marginRight: 4 }}/> Create Packing List
              </button>
            )}
            {canWrite && onCreateInvoice && (
              <button className="coa-btn-outline" style={{ color: '#16a34a', borderColor: '#16a34a' }} onClick={() => { onCreateInvoice(p); closeDetail() }}>
                <Receipt size={13} style={{ marginRight: 4 }}/> Create Invoice
              </button>
            )}
            {canWrite && !p.deletedAt && canDelete('proposal', p.status) && <button className="coa-btn-danger" onClick={() => { setConfirmDelete(p); closeDetail() }}><Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>Delete</button>}
            {canWrite && !isLocked('proposal', p.status) && <button className="coa-btn-primary" onClick={() => { openEdit(p); closeDetail() }}>Edit</button>}
            {canWrite && isLocked('proposal', p.status) && <span className="sl-locked-note" title={lockedReason('proposal', p.status)}>Locked · {p.status}</span>}
          </div>
        )

        if (detailFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeDetail}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{p.proposalNo} - {docPartyName('customer', p, customers, p.customerId, '-')}{goneCustomers.has(Number(p.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setDetailFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 480px))' }}>{detailBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>{detailFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(740px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title">{p.proposalNo} - {docPartyName('customer', p, customers, p.customerId, '-')}{goneCustomers.has(Number(p.customerId)) && <DeletedPartyMark kind="customer"/>}</h4>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button className="coa-modal-close" title="Expand" onClick={() => setDetailFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeDetail}><X size={15}/></button>
                </div>
              </div>
              {detailBody}
              {detailFooter}
            </div>
          </div>
        )
      })()}

      {showForm && (() => {
        const closeForm = () => { setShowForm(false); setFullPage(false) }

        const formHeader = (
          <div className="coa-modal-header">
            <h4 className="coa-form-title">{editId ? 'Edit Proposal' : 'New Sales Proposal'}</h4>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <button className="coa-modal-close" title={fullPage ? 'Back to modal' : 'Open in full page'} onClick={() => setFullPage(p => !p)}>
                {fullPage ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}
              </button>
              <button className="coa-modal-close" onClick={closeForm}><X size={15}/></button>
            </div>
          </div>
        )

        const formBody = (
          <div className="coa-modal-body">
            <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span>Customer <span className="req">*</span></span>
                <SearchCombo
                  options={tenantCustomers.map(c => ({ id: c.id, primary: c.name, secondary: c.code }))}
                  value={custQuery}
                  onChange={(v) => { setCustQuery(v); if (fe.errors.customerId) fe.clear('customerId') }}
                  onSelect={(opt) => { handleCustomerChange(opt.id as number); fe.clear('customerId') }}
                  selectedId={form.customerId || null}
                  strict onClear={() => setForm(p => ({ ...p, customerId: 0 }))}
                  onCreate={quickCust.onCreate} createLabel={t => `Add customer “${t}”`}
                  placeholder="Type to search customer..."
                  hasError={!!fe.errors.customerId}
                />
                <FieldError msg={fe.errors.customerId}/>
              </label>

              <label>
                Email Address
                <input maxLength={120} type="email" placeholder="customer@example.com" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}/>
              </label>
              {multiBranch() && (<label>
                Branch
                <select disabled={!canPickBranch()} value={form.branchCode} onChange={e => setForm(p => ({ ...p, branchCode: e.target.value }))}>
                  {branches.filter(b => b.tenantId === tenantId).map(b => <option key={b.code} value={b.code}>{b.code} - {b.name}</option>)}
                </select>
              </label>)}
              <label>
                Status
                <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as SalesProposalStatus }))}>
                  {formStatusOptions('proposal', editId !== null ? proposals.find(x => x.id === editId)?.status : undefined).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                Proposal Date <span className="req">*</span>
                <input className={fe.cls('date')} type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
              <FieldError msg={fe.errors.date}/></label>
              <label>
                Valid Until <span className="req">*</span>
                <input className={fe.cls('validUntil')} type="date" value={form.validUntil} onChange={e => setForm(p => ({ ...p, validUntil: e.target.value }))}/>
              <FieldError msg={fe.errors.validUntil}/></label>
              <label className="coa-form-full">
                Subject / Title <span className="req">*</span>
                <input maxLength={200} type="text" placeholder="e.g. Annual Software Support Proposal" value={form.subject}
                  style={fe.errors.subject ? { borderColor: '#ef4444', boxShadow: '0 0 0 2px rgba(239,68,68,0.15)' } : undefined}
                  onChange={e => { setForm(p => ({ ...p, subject: e.target.value })); if (fe.errors.subject) fe.clear('subject') }}/>
              </label>
              <label className="coa-form-full">
                Introduction (optional)
                <textarea maxLength={2000} rows={2} placeholder="Brief cover text sent to the customer..." value={form.introText} onChange={e => setForm(p => ({ ...p, introText: e.target.value }))}/>
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.75rem 0 0.3rem' }}>
              <strong style={{ fontSize: '0.82rem', color: '#0f172a' }}>Line Items <span className="req">*</span></strong>
              <button className="coa-btn-outline" onClick={() => { addItem(); fe.clear('items') }}><Plus size={12}/> Add Item</button>
            </div>
            {form.items.length === 0 && (
              <p style={{ fontSize: '0.8rem', color: fe.errors.items ? '#ef4444' : '#94a3b8', textAlign: 'center', padding: '0.75rem', border: fe.errors.items ? '1px solid #fca5a5' : undefined, borderRadius: 6 }}>No items yet. Click "Add Item".</p>
            )}
            <FieldError msg={fe.errors.items}/>
            {form.items.length > 0 && (
              <div className="po-item-row" style={{ fontWeight: 600, fontSize: '0.74rem', color: '#64748b', background: '#f8fafc', borderRadius: '4px 4px 0 0', padding: '0.3rem 0.4rem', marginBottom: '0.2rem' }}>
                <span className="po-item-input wide" style={{ background: 'none', border: 'none', padding: 0 }}>Description</span>
                <span className="po-item-input narrow" style={{ background: 'none', border: 'none', padding: 0 }}>Qty</span>
                <span className="po-item-input narrow" style={{ background: 'none', border: 'none', padding: 0 }}>Unit</span>
                <span className="po-item-input medium" style={{ background: 'none', border: 'none', padding: 0 }}>Unit Price</span>
                {discPolicy.salesEnabled && <span className="po-item-input narrow" style={{ background: 'none', border: 'none', padding: 0 }} title={`Up to ${discPolicy.salesMaxPct}%`}>Disc%</span>}
                <span className="po-item-input narrow" style={{ background: 'none', border: 'none', padding: 0 }}>Tax%</span>
                <span className="po-item-total" style={{ background: 'none', fontWeight: 600, color: '#64748b' }}>Total</span>
                <span style={{ width: '24px' }}></span>
              </div>
            )}
            {form.items.map((it, idx) => (
              <div key={it.id} className="po-item-row">
                <SearchCombo
                  options={tenantProducts.map(p => ({ id: p.id, primary: p.name, secondary: p.code }))}
                  value={it.description}
                  strict
                  onChange={(v) => { updateItem(idx, 'description', v); if (fe.errors.items) fe.clear('items') }}
                  onSelect={(opt) => {
                    const match = tenantProducts.find(p => p.id === opt.id)
                    if (!match) return
                    updateItem(idx, 'description', match.name)
                    updateItem(idx, 'unit', match.unit)
                    updateItem(idx, 'unitPrice', match.sellingPrice)
                    updateItem(idx, 'taxPct', match.taxPct)
                    fe.clear('items')
                  }}
                  placeholder="Description / product name"
                  inputClassName="po-item-input wide"
                  wrapperStyle={{ flex: '0 0 auto', width: 'var(--po-wide, 200px)', minWidth: 0 }}
                 onCreate={quickProduct.onCreate} createLabel={t => `Add product “${t}”`}/>
                <input className="po-item-input narrow" type="number" min={1} placeholder="Qty" value={it.qty} onChange={e => updateItem(idx, 'qty', Number(e.target.value))}/>
                <input maxLength={20} className="po-item-input narrow" placeholder="Unit" value={it.unit} onChange={e => updateItem(idx, 'unit', e.target.value)}/>
                <input className="po-item-input medium" type="number" min={0} placeholder="Price" value={it.unitPrice} onChange={e => updateItem(idx, 'unitPrice', Number(e.target.value))}/>
                {discPolicy.salesEnabled && <input className="po-item-input narrow" type="number" min={0} max={discPolicy.salesMaxPct} placeholder="Disc%" title={`Up to ${discPolicy.salesMaxPct}%`} value={it.discountPct} onChange={e => updateItem(idx, 'discountPct', capDiscount(Number(e.target.value), discPolicy.salesMaxPct))}/>}
                <input className="po-item-input narrow" type="number" min={0} max={100} placeholder="Tax%" value={it.taxPct} onChange={e => updateItem(idx, 'taxPct', Number(e.target.value))}/>
                <span className="po-item-total">{fmt(it.total)}</span>
                <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => removeItem(idx)}><X size={12}/></button>
              </div>
            ))}
            {form.items.length > 0 && (
              <div style={{ textAlign: 'right', fontSize: '0.83rem', color: '#475569', marginTop: '0.4rem', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.2rem' }}>
                <span>Subtotal: {fmt(formTotals.subtotal)}</span>
                <span style={{ color: '#16a34a' }}>Discount: - {fmt(formTotals.totalDiscount)}</span>
                <span>Tax: {fmt(formTotals.totalTax)}</span>
                <strong style={{ fontSize: '0.9rem', color: '#1e293b' }}>Grand Total: {fmt(formTotals.grandTotal)}</strong>
              </div>
            )}

            <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr', marginTop: '0.75rem' }}>
              <label>
                Terms & Conditions
                <textarea maxLength={2000} rows={2} value={form.terms} onChange={e => setForm(p => ({ ...p, terms: e.target.value }))}/>
              </label>
              <label>
                Internal Notes
                <textarea maxLength={2000} rows={2} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
              </label>
              <InternalNotesField party="customer" value={form.internalNotes ?? ''} onChange={v => setForm(p => ({ ...p, internalNotes: v }))}/>
            </div>
          </div>
        )

        const formFooter = (
          <div className="coa-modal-footer">
            <button className="coa-btn-outline" onClick={closeForm} disabled={saving}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>
              {saving ? 'Saving...' : editId ? 'Save Changes' : 'Create Proposal'}
            </button>
          </div>
        )

        if (fullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{editId ? 'Edit Proposal' : 'New Sales Proposal'}</h4>
                <button className="coa-modal-close" style={{ position: 'static', transform: 'none', background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b' }} title="Back to modal" onClick={() => setFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.2rem max(1.5rem, calc(50vw - 500px))' }}>
                {formBody}
              </div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0 }}>
                {formFooter}
              </div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(780px,95vw)' }} onClick={e => e.stopPropagation()}>
              {formHeader}
              {formBody}
              {formFooter}
            </div>
          </div>
        )
      })()}

      {pdfDoc && <SalesPdfViewer doc={pdfDoc} autoEmail={!!markOnEmail}
        onEmailed={markOnEmail ? () => { setMarkOnEmail(null); void applyStatus(markOnEmail, 'Sent') } : undefined}
        onClose={() => { setPdfDoc(null); setMarkOnEmail(null) }} />}
      {sentCheck.prompt}
      {logDoc && <ActivityLogViewer docType="proposal" docId={logDoc.id} docNo={logDoc.proposalNo} onClose={() => setLogDoc(null)} />}

      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Delete Proposal</h4>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
            </div>
            <div className="coa-modal-body">
              <p style={{ fontSize: '0.88rem', color: '#475569' }}>Delete <strong>{confirmDelete.proposalNo}</strong>? This action cannot be undone.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { void handleDelete(confirmDelete); setConfirmDelete(null) }}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {quickCust.dialog}
      {quickProduct.dialog}
    </div>
  )
}
