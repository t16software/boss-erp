import type {
  SalesFlowData, Proposal, PackingList, DeliveryVoucher,
  SalesInvoice, CreditNote, ProformaInvoice,
  ProposalStatus, PackingListStatus, DVStatus, SInvStatus, CreditNoteStatus, ProformaInvStatus,
  SFItem, ServiceResult, Customer,
} from '../types'
import { localToday } from './dates'
import { docPartyName, rememberParties } from './partySnapshot'

const today = () => localToday()
const dueDate30 = () => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10) }
const nextId = (arr: { id: number }[]) => (arr.reduce((m, x) => Math.max(m, x.id), 0)) + 1
const seq = (arr: { id: number }[], prefix: string) => `${prefix}${String(nextId(arr)).padStart(5, '0')}`

export function calcSFItem(item: Pick<SFItem, 'qty' | 'unitPrice' | 'discountPct' | 'taxPct'>): Pick<SFItem, 'amount' | 'discountAmount' | 'taxAmount' | 'total'> {
  const amount = item.qty * item.unitPrice
  const discountAmount = Math.round(amount * item.discountPct) / 100
  const taxAmount = Math.round((amount - discountAmount) * item.taxPct) / 100
  return { amount, discountAmount, taxAmount, total: amount - discountAmount + taxAmount }
}

function sfTotals(items: SFItem[]) {
  const subtotal       = items.reduce((s, i) => s + i.amount, 0)
  const totalDiscount  = items.reduce((s, i) => s + i.discountAmount, 0)
  const totalTax       = items.reduce((s, i) => s + i.taxAmount, 0)
  return { subtotal, totalDiscount, totalTax, grandTotal: subtotal - totalDiscount + totalTax }
}

// ── Proposal ──────────────────────────────────────────────────────────────────
export function addProposal(data: SalesFlowData, draft: Omit<Proposal, 'id' | 'propNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  const tots = sfTotals(draft.items)
  const prop: Proposal = { ...draft, id: nextId(data.proposals), propNo: seq(data.proposals, 'PROP-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, proposals: [...data.proposals, prop] } }
}

export function updateProposal(data: SalesFlowData, id: number, draft: Omit<Proposal, 'id' | 'propNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.proposals.findIndex(p => p.id === id && p.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = sfTotals(draft.items)
  return { ok: true, data: { ...data, proposals: data.proposals.map(p => p.id === id ? { ...p, ...draft, ...tots } : p) } }
}

export function deleteProposal(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  if (data.packingLists.some(pl => pl.proposalId === id)) return { ok: false, error: 'Cannot delete: packing list exists' }
  if (data.proformaInvoices.some(pi => pi.proposalId === id)) return { ok: false, error: 'Cannot delete: proforma invoice exists' }
  return { ok: true, data: { ...data, proposals: data.proposals.filter(p => !(p.id === id && p.tenantId === tenantId)) } }
}

export function changeProposalStatus(data: SalesFlowData, id: number, status: ProposalStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, proposals: data.proposals.map(p => p.id === id && p.tenantId === tenantId ? { ...p, status } : p) } }
}

export function convertProposalToPL(data: SalesFlowData, proposalId: number, tenantId: number): ServiceResult<SalesFlowData> {
  const prop = data.proposals.find(p => p.id === proposalId && p.tenantId === tenantId)
  if (!prop) return { ok: false, error: 'Proposal not found' }
  const pl: PackingList = {
    id: nextId(data.packingLists), plNo: seq(data.packingLists, 'PL-2600'), date: today(),
    proposalId, customerId: prop.customerId, branchCode: prop.branchCode,
    items: prop.items.map(i => ({ id: i.id, productName: i.productName, qty: i.qty, unit: i.unit, packedQty: 0 })),
    notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, packingLists: [...data.packingLists, pl] } }
}

export function convertProposalToProforma(data: SalesFlowData, proposalId: number, tenantId: number): ServiceResult<SalesFlowData> {
  const prop = data.proposals.find(p => p.id === proposalId && p.tenantId === tenantId)
  if (!prop) return { ok: false, error: 'Proposal not found' }
  const pi: ProformaInvoice = {
    id: nextId(data.proformaInvoices), piNo: seq(data.proformaInvoices, 'PI-2600'), date: today(),
    proposalId, customerId: prop.customerId, branchCode: prop.branchCode,
    items: prop.items.map(i => ({ ...i })),
    subtotal: prop.subtotal, totalDiscount: prop.totalDiscount, totalTax: prop.totalTax, grandTotal: prop.grandTotal,
    notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, proformaInvoices: [...data.proformaInvoices, pi] } }
}

// ── Packing List ──────────────────────────────────────────────────────────────
export function addPackingList(data: SalesFlowData, draft: Omit<PackingList, 'id' | 'plNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  const pl: PackingList = { ...draft, id: nextId(data.packingLists), plNo: seq(data.packingLists, 'PL-2600'), tenantId }
  return { ok: true, data: { ...data, packingLists: [...data.packingLists, pl] } }
}

export function updatePackingList(data: SalesFlowData, id: number, draft: Omit<PackingList, 'id' | 'plNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.packingLists.findIndex(pl => pl.id === id && pl.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  return { ok: true, data: { ...data, packingLists: data.packingLists.map(pl => pl.id === id ? { ...pl, ...draft } : pl) } }
}

export function deletePackingList(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  if (data.deliveryVouchers.some(dv => dv.plId === id)) return { ok: false, error: 'Cannot delete: delivery voucher exists' }
  return { ok: true, data: { ...data, packingLists: data.packingLists.filter(pl => !(pl.id === id && pl.tenantId === tenantId)) } }
}

export function changePLStatus(data: SalesFlowData, id: number, status: PackingListStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, packingLists: data.packingLists.map(pl => pl.id === id && pl.tenantId === tenantId ? { ...pl, status } : pl) } }
}

export function convertPLtoDV(data: SalesFlowData, plId: number, tenantId: number): ServiceResult<SalesFlowData> {
  const pl = data.packingLists.find(p => p.id === plId && p.tenantId === tenantId)
  if (!pl) return { ok: false, error: 'Packing list not found' }
  const dv: DeliveryVoucher = {
    id: nextId(data.deliveryVouchers), dvNo: seq(data.deliveryVouchers, 'DV-2600'), date: today(),
    plId, customerId: pl.customerId, branchCode: pl.branchCode,
    deliveryAddress: '', notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, deliveryVouchers: [...data.deliveryVouchers, dv] } }
}

// ── Delivery Voucher ──────────────────────────────────────────────────────────
export function addDV(data: SalesFlowData, draft: Omit<DeliveryVoucher, 'id' | 'dvNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  const dv: DeliveryVoucher = { ...draft, id: nextId(data.deliveryVouchers), dvNo: seq(data.deliveryVouchers, 'DV-2600'), tenantId }
  return { ok: true, data: { ...data, deliveryVouchers: [...data.deliveryVouchers, dv] } }
}

export function updateDV(data: SalesFlowData, id: number, draft: Omit<DeliveryVoucher, 'id' | 'dvNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.deliveryVouchers.findIndex(dv => dv.id === id && dv.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  return { ok: true, data: { ...data, deliveryVouchers: data.deliveryVouchers.map(dv => dv.id === id ? { ...dv, ...draft } : dv) } }
}

export function deleteDV(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  if (data.invoices.some(i => i.dvId === id)) return { ok: false, error: 'Cannot delete: sales invoice exists' }
  return { ok: true, data: { ...data, deliveryVouchers: data.deliveryVouchers.filter(dv => !(dv.id === id && dv.tenantId === tenantId)) } }
}

export function changeDVStatus(data: SalesFlowData, id: number, status: DVStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, deliveryVouchers: data.deliveryVouchers.map(dv => dv.id === id && dv.tenantId === tenantId ? { ...dv, status } : dv) } }
}

export function convertDVtoInvoice(data: SalesFlowData, dvId: number, tenantId: number): ServiceResult<SalesFlowData> {
  const dv = data.deliveryVouchers.find(d => d.id === dvId && d.tenantId === tenantId)
  if (!dv) return { ok: false, error: 'Delivery voucher not found' }
  // Try to get items from the packing list
  const pl = dv.plId ? data.packingLists.find(p => p.id === dv.plId) : null
  const prop = pl?.proposalId ? data.proposals.find(p => p.id === pl.proposalId) : null
  const items: SFItem[] = prop ? prop.items.map(i => ({ ...i })) : []
  const tots = sfTotals(items)
  const inv: SalesInvoice = {
    id: nextId(data.invoices), sinvNo: seq(data.invoices, 'SINV-2600'), date: today(),
    dueDate: dueDate30(), dvId, customerId: dv.customerId, branchCode: dv.branchCode,
    items, ...tots, notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, invoices: [...data.invoices, inv] } }
}

// ── Sales Invoice ─────────────────────────────────────────────────────────────
export function addSInv(data: SalesFlowData, draft: Omit<SalesInvoice, 'id' | 'sinvNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  const tots = sfTotals(draft.items)
  const inv: SalesInvoice = { ...draft, id: nextId(data.invoices), sinvNo: seq(data.invoices, 'SINV-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, invoices: [...data.invoices, inv] } }
}

export function updateSInv(data: SalesFlowData, id: number, draft: Omit<SalesInvoice, 'id' | 'sinvNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.invoices.findIndex(i => i.id === id && i.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = sfTotals(draft.items)
  return { ok: true, data: { ...data, invoices: data.invoices.map(i => i.id === id ? { ...i, ...draft, ...tots } : i) } }
}

export function deleteSInv(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  if (data.creditNotes.some(cn => cn.sinvId === id)) return { ok: false, error: 'Cannot delete: credit note exists' }
  return { ok: true, data: { ...data, invoices: data.invoices.filter(i => !(i.id === id && i.tenantId === tenantId)) } }
}

export function changeSInvStatus(data: SalesFlowData, id: number, status: SInvStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, invoices: data.invoices.map(i => i.id === id && i.tenantId === tenantId ? { ...i, status } : i) } }
}

// ── Credit Note ───────────────────────────────────────────────────────────────
export function createCreditNoteFromInvoice(data: SalesFlowData, sinvId: number, reason: string, amount: number, tenantId: number): ServiceResult<SalesFlowData> {
  const inv = data.invoices.find(i => i.id === sinvId && i.tenantId === tenantId)
  if (!inv) return { ok: false, error: 'Invoice not found' }
  if (!reason.trim()) return { ok: false, error: 'Reason is required' }
  if (amount <= 0) return { ok: false, error: 'Amount must be positive' }
  const cn: CreditNote = {
    id: nextId(data.creditNotes), cnNo: seq(data.creditNotes, 'CN-2600'), date: today(),
    sinvId, customerId: inv.customerId, branchCode: inv.branchCode, reason, amount,
    notes: '', status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, creditNotes: [...data.creditNotes, cn] } }
}

export function addCreditNote(data: SalesFlowData, draft: Omit<CreditNote, 'id' | 'cnNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  if (!draft.reason.trim()) return { ok: false, error: 'Reason is required' }
  if (draft.amount <= 0) return { ok: false, error: 'Amount must be positive' }
  const cn: CreditNote = { ...draft, id: nextId(data.creditNotes), cnNo: seq(data.creditNotes, 'CN-2600'), tenantId }
  return { ok: true, data: { ...data, creditNotes: [...data.creditNotes, cn] } }
}

export function updateCreditNote(data: SalesFlowData, id: number, draft: Omit<CreditNote, 'id' | 'cnNo' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.creditNotes.findIndex(cn => cn.id === id && cn.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  return { ok: true, data: { ...data, creditNotes: data.creditNotes.map(cn => cn.id === id ? { ...cn, ...draft } : cn) } }
}

export function deleteCreditNote(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, creditNotes: data.creditNotes.filter(cn => !(cn.id === id && cn.tenantId === tenantId)) } }
}

export function changeCNStatus(data: SalesFlowData, id: number, status: CreditNoteStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, creditNotes: data.creditNotes.map(cn => cn.id === id && cn.tenantId === tenantId ? { ...cn, status } : cn) } }
}

// ── Proforma Invoice ──────────────────────────────────────────────────────────
export function addProforma(data: SalesFlowData, draft: Omit<ProformaInvoice, 'id' | 'piNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  if (!draft.customerId) return { ok: false, error: 'Customer is required' }
  const tots = sfTotals(draft.items)
  const pi: ProformaInvoice = { ...draft, id: nextId(data.proformaInvoices), piNo: seq(data.proformaInvoices, 'PI-2600'), ...tots, tenantId }
  return { ok: true, data: { ...data, proformaInvoices: [...data.proformaInvoices, pi] } }
}

export function updateProforma(data: SalesFlowData, id: number, draft: Omit<ProformaInvoice, 'id' | 'piNo' | 'subtotal' | 'totalDiscount' | 'totalTax' | 'grandTotal' | 'tenantId'>, tenantId: number): ServiceResult<SalesFlowData> {
  const idx = data.proformaInvoices.findIndex(pi => pi.id === id && pi.tenantId === tenantId)
  if (idx < 0) return { ok: false, error: 'Not found' }
  const tots = sfTotals(draft.items)
  return { ok: true, data: { ...data, proformaInvoices: data.proformaInvoices.map(pi => pi.id === id ? { ...pi, ...draft, ...tots } : pi) } }
}

export function deleteProforma(data: SalesFlowData, id: number, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, proformaInvoices: data.proformaInvoices.filter(pi => !(pi.id === id && pi.tenantId === tenantId)) } }
}

export function changeProformaStatus(data: SalesFlowData, id: number, status: ProformaInvStatus, tenantId: number): ServiceResult<SalesFlowData> {
  return { ok: true, data: { ...data, proformaInvoices: data.proformaInvoices.map(pi => pi.id === id && pi.tenantId === tenantId ? { ...pi, status } : pi) } }
}

export function convertProformaToInvoice(data: SalesFlowData, piId: number, tenantId: number): ServiceResult<SalesFlowData> {
  const pi = data.proformaInvoices.find(p => p.id === piId && p.tenantId === tenantId)
  if (!pi) return { ok: false, error: 'Proforma not found' }
  const tots = sfTotals(pi.items)
  const inv: SalesInvoice = {
    id: nextId(data.invoices), sinvNo: seq(data.invoices, 'SINV-2600'), date: today(),
    dueDate: dueDate30(), dvId: null, customerId: pi.customerId, branchCode: pi.branchCode,
    items: pi.items.map(i => ({ ...i })), ...tots, notes: `From Proforma ${pi.piNo}`, status: 'Draft', tenantId,
  }
  return { ok: true, data: { ...data, invoices: [...data.invoices, inv] } }
}

/**
 * Calendar day (YYYY-MM-DD, local time) for an API date. DATE columns arrive as
 * UTC timestamps (local midnight in IST = 18:30 the previous day UTC), so
 * slicing the string would land on the wrong day.
 */
export function localDay(v: unknown): string {
  if (!v) return ''
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const dt = new Date(v as string)
  if (isNaN(dt.getTime())) return ''
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/**
 * The /sales-flow API returns invoices, proforma and credit notes with UI-oriented
 * field names (docNo / partyId / amount, NUMERIC as strings). Map them onto the
 * SalesFlowData shape that the dashboard, customers and reports read, keeping the
 * original fields so either name works.
 */
export function normalizeSalesFlow(raw: Partial<Record<keyof SalesFlowData, unknown[]>>): Partial<SalesFlowData> {
  const n = (v: unknown) => Number(v) || 0
  const d = localDay
  type Row = Record<string, unknown>
  const out: Partial<SalesFlowData> = {}
  if (raw.invoices) out.invoices = (raw.invoices as Row[]).map(r => ({
    ...r,
    sinvNo:        String(r.sinvNo ?? r.docNo ?? ''),
    customerId:    (r.customerId ?? r.partyId ?? null) as number,
    date:          d(r.date), dueDate: d(r.dueDate),
    subtotal:      n(r.subtotal), totalDiscount: n(r.totalDiscount), totalTax: n(r.totalTax),
    grandTotal:    n(r.grandTotal ?? r.amount),
    items:         Array.isArray(r.items) ? r.items : [],
  })) as unknown as SalesInvoice[]
  if (raw.proformaInvoices) out.proformaInvoices = (raw.proformaInvoices as Row[]).map(r => ({
    ...r,
    piNo:          String(r.piNo ?? r.docNo ?? ''),
    customerId:    (r.customerId ?? r.partyId ?? null) as number,
    date:          d(r.date),
    subtotal:      n(r.subtotal), totalDiscount: n(r.totalDiscount), totalTax: n(r.totalTax),
    grandTotal:    n(r.grandTotal ?? r.amount),
  })) as unknown as ProformaInvoice[]
  if (raw.creditNotes) out.creditNotes = (raw.creditNotes as Row[]).map(r => ({
    ...r,
    cnNo:          String(r.cnNo ?? r.docNo ?? ''),
    customerId:    (r.customerId ?? r.partyId ?? null) as number,
    date:          d(r.date),
    amount:        n(r.amount),
  })) as unknown as CreditNote[]
  if (raw.proposals) out.proposals = (raw.proposals as Row[]).map(r => ({ ...r, date: d(r.date) })) as unknown as Proposal[]
  if (raw.packingLists) out.packingLists = (raw.packingLists as Row[]).map(r => ({ ...r, date: d(r.date) })) as unknown as PackingList[]
  if (raw.deliveryVouchers) out.deliveryVouchers = (raw.deliveryVouchers as Row[]).map(r => ({ ...r, date: d(r.date) })) as unknown as DeliveryVoucher[]
  for (const k of ['invoices', 'proformaInvoices', 'creditNotes', 'proposals', 'packingLists', 'deliveryVouchers'] as const) rememberParties('customer', out[k])
  return out
}

/** The customer's name — on a document (doc), as it was then (party_snapshot); else the record, or a deleted customer's last name */
export function getCustomerName(customers: Customer[], id: number, doc?: unknown) {
  return docPartyName('customer', doc, customers, id)
}
