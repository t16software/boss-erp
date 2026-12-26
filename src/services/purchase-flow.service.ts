import type {
  PurchaseFlowData, PurchaseRequest, PurchaseQuotation, PurchaseFlowOrder,
  GoodsReceiveNote, PurchaseInvoice, DebitNote,
  PRStatus, PQStatus, PFOrderStatus, GRNStatus, PInvStatus, DebitNoteStatus,
  PFItem, ServiceResult, Vendor,
} from '../types'
import { localToday } from './dates'
import { localDay } from './sales-flow.service'
import { docPartyName, rememberParties } from './partySnapshot'

const today = () => localToday()
const dueDate30 = () => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10) }
const nextId = (arr: { id: number }[]) => (arr.reduce((m, x) => Math.max(m, x.id), 0)) + 1
const seq = (arr: { id: number }[], prefix: string) => `${prefix}${String(nextId(arr)).padStart(5, '0')}`

export function calcPFItem(item: Pick<PFItem, 'qty' | 'unitPrice' | 'taxPct'>): Pick<PFItem, 'amount' | 'taxAmount' | 'total'> {
  const amount = item.qty * item.unitPrice
  const taxAmount = Math.round(amount * item.taxPct) / 100
  return { amount, taxAmount, total: amount + taxAmount }
}

function pfTotals(items: PFItem[]) {
  const subtotal   = items.reduce((s, i) => s + i.amount, 0)
  const totalTax   = items.reduce((s, i) => s + i.taxAmount, 0)
  return { subtotal, totalTax, grandTotal: subtotal + totalTax }
}

// ── Purchase Request ──────────────────────────────────────────────────────────
export function addPR(
  data: PurchaseFlowData,
  draft: Omit<PurchaseRequest, 'id' | 'prNo' | 'tenantId'>,
  tenantId: number,
): ServiceResult<PurchaseFlowData> {
  if (!draft.requestedBy.trim()) return { ok: false, error: 'Requested by is required' }
  if (!draft.branchCode) return { ok: false, error: 'Branch is required' }
  const pr: PurchaseRequest = { ...draft, id: nextId(data.requests), prNo: seq(data.requests, 'PR-2600'), tenantId }
  return { ok: true, data: { ...data, requests: [...data.requests, pr] } }
}

export function updatePR(data: PurchaseFlowData, id: number, draft: Omit<PurchaseRequest, 'id' | 'prNo' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.requests.findIndex(r => r.id === id && r.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Purchase request not found' }
  const updated = { ...data.requests[idx], ...draft }
  return { ok: true, data: { ...data, requests: data.requests.map(r => r.id === id ? updated : r) } }
}

export function deletePR(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  const pr = data.requests.find(r => r.id === id && r.tenantId === tenantId)
  if (!pr) return { ok: false, error: 'Not found' }
  if (data.quotations.some(q => q.prId === id)) return { ok: false, error: 'Cannot delete: linked quotation exists' }
  return { ok: true, data: { ...data, requests: data.requests.filter(r => r.id !== id) } }
}

export function changePRStatus(data: PurchaseFlowData, id: number, status: PRStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, requests: data.requests.map(r => r.id === id && r.tenantId === tenantId ? { ...r, status } : r) } }
}

// ── Purchase Quotation ────────────────────────────────────────────────────────
export function addPQ(data: PurchaseFlowData, draft: Omit<PurchaseQuotation, 'id' | 'pqNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (!draft.vendorId) return { ok: false, error: 'Vendor is required' }
  const tots = pfTotals(draft.items)
  const pq: PurchaseQuotation = { ...draft, id: nextId(data.quotations), pqNo: seq(data.quotations, 'PQ-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, quotations: [...data.quotations, pq] } }
}

export function updatePQ(data: PurchaseFlowData, id: number, draft: Omit<PurchaseQuotation, 'id' | 'pqNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.quotations.findIndex(q => q.id === id && q.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = pfTotals(draft.items)
  const updated = { ...data.quotations[idx], ...draft, ...tots }
  return { ok: true, data: { ...data, quotations: data.quotations.map(q => q.id === id ? updated : q) } }
}

export function deletePQ(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (data.orders.some(o => o.pqId === id)) return { ok: false, error: 'Cannot delete: linked order exists' }
  return { ok: true, data: { ...data, quotations: data.quotations.filter(q => !(q.id === id && q.tenantId === tenantId)) } }
}

export function changePQStatus(data: PurchaseFlowData, id: number, status: PQStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, quotations: data.quotations.map(q => q.id === id && q.tenantId === tenantId ? { ...q, status } : q) } }
}

export function convertPQtoPO(data: PurchaseFlowData, pqId: number, branchCode: string, tenantId: number): ServiceResult<PurchaseFlowData> {
  const pq = data.quotations.find(q => q.id === pqId && q.tenantId === tenantId)
  if (!pq) return { ok: false, error: 'Quotation not found' }
  const po: PurchaseFlowOrder = {
    id: nextId(data.orders), pfPoNo: seq(data.orders, 'PFPO-2600'), date: today(),
    pqId, vendorId: pq.vendorId, branchCode: branchCode || pq.branchCode,
    items: pq.items.map(i => ({ ...i })),
    subtotal: pq.subtotal, totalTax: pq.totalTax, grandTotal: pq.grandTotal,
    notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, orders: [...data.orders, po] } }
}

// ── Purchase Flow Order ───────────────────────────────────────────────────────
export function addPFOrder(data: PurchaseFlowData, draft: Omit<PurchaseFlowOrder, 'id' | 'pfPoNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (!draft.vendorId) return { ok: false, error: 'Vendor is required' }
  const tots = pfTotals(draft.items)
  const po: PurchaseFlowOrder = { ...draft, id: nextId(data.orders), pfPoNo: seq(data.orders, 'PFPO-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, orders: [...data.orders, po] } }
}

export function updatePFOrder(data: PurchaseFlowData, id: number, draft: Omit<PurchaseFlowOrder, 'id' | 'pfPoNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.orders.findIndex(o => o.id === id && o.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = pfTotals(draft.items)
  const updated = { ...data.orders[idx], ...draft, ...tots }
  return { ok: true, data: { ...data, orders: data.orders.map(o => o.id === id ? updated : o) } }
}

export function deletePFOrder(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (data.grns.some(g => g.pfPoId === id)) return { ok: false, error: 'Cannot delete: linked GRN exists' }
  return { ok: true, data: { ...data, orders: data.orders.filter(o => !(o.id === id && o.tenantId === tenantId)) } }
}

export function changePFOrderStatus(data: PurchaseFlowData, id: number, status: PFOrderStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, orders: data.orders.map(o => o.id === id && o.tenantId === tenantId ? { ...o, status } : o) } }
}

export function convertPOtoGRN(data: PurchaseFlowData, poId: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  const po = data.orders.find(o => o.id === poId && o.tenantId === tenantId)
  if (!po) return { ok: false, error: 'Order not found' }
  const grn: GoodsReceiveNote = {
    id: nextId(data.grns), grnNo: seq(data.grns, 'GRN-2600'), date: today(),
    pfPoId: poId, vendorId: po.vendorId, branchCode: po.branchCode,
    items: po.items.map(i => ({ ...i })), notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, grns: [...data.grns, grn] } }
}

// ── Goods Receive Note ────────────────────────────────────────────────────────
export function addGRN(data: PurchaseFlowData, draft: Omit<GoodsReceiveNote, 'id' | 'grnNo' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (!draft.vendorId) return { ok: false, error: 'Vendor is required' }
  const grn: GoodsReceiveNote = { ...draft, id: nextId(data.grns), grnNo: seq(data.grns, 'GRN-2600'), tenantId }
  return { ok: true, data: { ...data, grns: [...data.grns, grn] } }
}

export function updateGRN(data: PurchaseFlowData, id: number, draft: Omit<GoodsReceiveNote, 'id' | 'grnNo' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.grns.findIndex(g => g.id === id && g.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  return { ok: true, data: { ...data, grns: data.grns.map(g => g.id === id ? { ...g, ...draft } : g) } }
}

export function deleteGRN(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (data.invoices.some(i => i.grnId === id)) return { ok: false, error: 'Cannot delete: linked invoice exists' }
  return { ok: true, data: { ...data, grns: data.grns.filter(g => !(g.id === id && g.tenantId === tenantId)) } }
}

export function changeGRNStatus(data: PurchaseFlowData, id: number, status: GRNStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, grns: data.grns.map(g => g.id === id && g.tenantId === tenantId ? { ...g, status } : g) } }
}

export function convertGRNtoInvoice(data: PurchaseFlowData, grnId: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  const grn = data.grns.find(g => g.id === grnId && g.tenantId === tenantId)
  if (!grn) return { ok: false, error: 'GRN not found' }
  const tots = pfTotals(grn.items)
  const inv: PurchaseInvoice = {
    id: nextId(data.invoices), pinvNo: seq(data.invoices, 'PINV-2600'), date: today(),
    dueDate: dueDate30(), grnId, vendorId: grn.vendorId, branchCode: grn.branchCode,
    items: grn.items.map(i => ({ ...i })), ...tots, notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, invoices: [...data.invoices, inv] } }
}

// ── Purchase Invoice ──────────────────────────────────────────────────────────
export function addPInv(data: PurchaseFlowData, draft: Omit<PurchaseInvoice, 'id' | 'pinvNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (!draft.vendorId) return { ok: false, error: 'Vendor is required' }
  const tots = pfTotals(draft.items)
  const inv: PurchaseInvoice = { ...draft, id: nextId(data.invoices), pinvNo: seq(data.invoices, 'PINV-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, invoices: [...data.invoices, inv] } }
}

export function updatePInv(data: PurchaseFlowData, id: number, draft: Omit<PurchaseInvoice, 'id' | 'pinvNo' | 'subtotal' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.invoices.findIndex(i => i.id === id && i.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = pfTotals(draft.items)
  return { ok: true, data: { ...data, invoices: data.invoices.map(i => i.id === id ? { ...i, ...draft, ...tots } : i) } }
}

export function deletePInv(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (data.debitNotes.some(d => d.pinvId === id)) return { ok: false, error: 'Cannot delete: linked debit note exists' }
  return { ok: true, data: { ...data, invoices: data.invoices.filter(i => !(i.id === id && i.tenantId === tenantId)) } }
}

export function changePInvStatus(data: PurchaseFlowData, id: number, status: PInvStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, invoices: data.invoices.map(i => i.id === id && i.tenantId === tenantId ? { ...i, status } : i) } }
}

// ── Debit Note ────────────────────────────────────────────────────────────────
export function addDebitNote(data: PurchaseFlowData, draft: Omit<DebitNote, 'id' | 'dnNo' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  if (!draft.vendorId) return { ok: false, error: 'Vendor is required' }
  if (!draft.reason.trim()) return { ok: false, error: 'Reason is required' }
  if (draft.amount <= 0) return { ok: false, error: 'Amount must be positive' }
  const dn: DebitNote = { ...draft, id: nextId(data.debitNotes), dnNo: seq(data.debitNotes, 'DN-2600'), tenantId }
  return { ok: true, data: { ...data, debitNotes: [...data.debitNotes, dn] } }
}

export function updateDebitNote(data: PurchaseFlowData, id: number, draft: Omit<DebitNote, 'id' | 'dnNo' | 'tenantId'>, tenantId: number): ServiceResult<PurchaseFlowData> {
  const idx = data.debitNotes.findIndex(d => d.id === id && d.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  return { ok: true, data: { ...data, debitNotes: data.debitNotes.map(d => d.id === id ? { ...d, ...draft } : d) } }
}

export function deleteDebitNote(data: PurchaseFlowData, id: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, debitNotes: data.debitNotes.filter(d => !(d.id === id && d.tenantId === tenantId)) } }
}

export function changeDebitNoteStatus(data: PurchaseFlowData, id: number, status: DebitNoteStatus, tenantId: number): ServiceResult<PurchaseFlowData> {
  return { ok: true, data: { ...data, debitNotes: data.debitNotes.map(d => d.id === id && d.tenantId === tenantId ? { ...d, status } : d) } }
}

export function createDebitNoteFromInvoice(data: PurchaseFlowData, pinvId: number, reason: string, amount: number, tenantId: number): ServiceResult<PurchaseFlowData> {
  const inv = data.invoices.find(i => i.id === pinvId && i.tenantId === tenantId)
  if (!inv) return { ok: false, error: 'Invoice not found' }
  if (!reason.trim()) return { ok: false, error: 'Reason is required' }
  if (amount <= 0) return { ok: false, error: 'Amount must be positive' }
  const dn: DebitNote = {
    id: nextId(data.debitNotes), dnNo: seq(data.debitNotes, 'DN-2600'), date: today(),
    pinvId, vendorId: inv.vendorId, branchCode: inv.branchCode, reason, amount,
    notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, debitNotes: [...data.debitNotes, dn] } }
}

/** The vendor's name — on a document (doc), as it was then (party_snapshot); else the record, or a deleted vendor's last name */
export function getVendorName(vendors: Vendor[], id: number, doc?: unknown) {
  return docPartyName('vendor', doc, vendors, id)
}

/**
 * The /purchase-flow API returns every document's number as docNo (and NUMERIC as strings). Map them onto
 * the PurchaseFlowData shape the dashboard, search, reports and activity log read (pinvNo, grnNo …),
 * keeping the original fields so either name works — as normalizeSalesFlow does for sales.
 */
export function normalizePurchaseFlow(raw: Partial<Record<keyof PurchaseFlowData, unknown[]>>): Partial<PurchaseFlowData> {
  type Row = Record<string, unknown>
  const n = (v: unknown) => Number(v) || 0
  const map = <T,>(list: unknown[] | undefined, noKey: string, money = true) => list === undefined ? undefined : (list as Row[]).map(r => ({
    ...r,
    [noKey]: String(r[noKey] ?? r.docNo ?? ''),
    date: localDay(r.date),
    ...('dueDate' in r ? { dueDate: localDay(r.dueDate) } : {}),
    ...(money ? { subtotal: n(r.subtotal), totalTax: n(r.totalTax), grandTotal: n(r.grandTotal ?? r.amount) } : {}),
    ...('amount' in r ? { amount: n(r.amount) } : {}),
    items: Array.isArray(r.items) ? r.items : [],
  })) as unknown as T[]
  const out: Partial<PurchaseFlowData> = {}
  const set = <K extends keyof PurchaseFlowData>(k: K, v: PurchaseFlowData[K] | undefined) => { if (v) out[k] = v }
  set('requests',   map<PurchaseRequest>(raw.requests, 'prNo'))
  set('quotations', map<PurchaseQuotation>(raw.quotations, 'pqNo'))
  set('orders',     map<PurchaseFlowOrder>(raw.orders, 'pfPoNo'))
  set('grns',       map<GoodsReceiveNote>(raw.grns, 'grnNo', false))
  set('invoices',   map<PurchaseInvoice>(raw.invoices, 'pinvNo'))
  set('debitNotes', map<DebitNote>(raw.debitNotes, 'dnNo'))
  for (const k of ['quotations', 'orders', 'grns', 'invoices', 'debitNotes'] as const) rememberParties('vendor', out[k])
  return out
}
