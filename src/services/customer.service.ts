// ─── Customer Service ─────────────────────────────────────────────────────────
import type { Customer, CustomerContact, CustomerGroupDef, ServiceResult } from '../types'

const PAYMENT_TERMS = ['Immediate', '7 days', '15 days', '30 days', '45 days', '60 days', '90 days']
export { PAYMENT_TERMS }

const GST_RE   = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_RE = /^[+]?[\d\s\-().]{7,20}$/

export type CustomerFormErrors = {
  code?: string; name?: string; group?: string; email?: string; phone?: string; gstNo?: string
  /** Per-row contact errors, keyed by row index */
  contacts?: Record<number, { name?: string; email?: string; phone?: string }>
}

export const emptyContact = (isPrimary = false): CustomerContact =>
  ({ name: '', designation: '', phone: '', email: '', isPrimary })

/** Contacts for a customer, falling back to the legacy single `contact` name */
export function contactsOf(c: Pick<Customer, 'contact' | 'contacts'>): CustomerContact[] {
  if (c.contacts && c.contacts.length) return c.contacts
  return c.contact ? [{ ...emptyContact(true), name: c.contact }] : []
}

/** Drop blank rows, trim values, guarantee exactly one primary, mirror its name into `contact` */
export function normalizeContacts<T extends Pick<Customer, 'contact' | 'contacts'>>(data: T): T {
  const list = (data.contacts ?? [])
    .map(k => ({ name: k.name.trim(), designation: k.designation.trim(), phone: k.phone.trim(), email: k.email.trim(), isPrimary: !!k.isPrimary }))
    .filter(k => k.name || k.phone || k.email || k.designation)
  const primaryIdx = Math.max(0, list.findIndex(k => k.isPrimary))
  const contacts = list.map((k, i) => ({ ...k, isPrimary: i === primaryIdx }))
  return { ...data, contacts, contact: contacts[primaryIdx]?.name ?? '' }
}

/** Generate the next customer code for a tenant (e.g. C001, C002, ...) */
export function nextCustomerCode(all: Customer[], tenantId: number): string {
  const existing = all
    .filter(c => c.tenantId === tenantId)
    .map(c => c.code.toUpperCase())
    .filter(c => /^C\d+$/.test(c))
    .map(c => parseInt(c.slice(1), 10))
    .filter(n => !isNaN(n))
  const max = existing.length > 0 ? Math.max(...existing) : 0
  return 'C' + String(max + 1).padStart(3, '0')
}

export function validateCustomer(data: Omit<Customer, 'id'>, requireCode = true): CustomerFormErrors {
  const errs: CustomerFormErrors = {}
  if (requireCode && !data.code.trim())  errs.code  = 'Code is required.'
  if (!data.name.trim())  errs.name  = 'Name is required.'
  if (!data.group?.trim()) errs.group = 'Select a customer group.'
  if (!data.phone.trim()) errs.phone = 'Phone is required.'
  else if (!PHONE_RE.test(data.phone.trim())) errs.phone = 'Enter a valid phone number.'
  if (data.email.trim() && !EMAIL_RE.test(data.email.trim()))
    errs.email = 'Enter a valid email address.'
  if (data.gstNo.trim() && !GST_RE.test(data.gstNo.trim().toUpperCase()))
    errs.gstNo = 'GST must be 15-char format (e.g. 33AABCS0001N1Z2).'
  const contactErrs: NonNullable<CustomerFormErrors['contacts']> = {}
  ;(data.contacts ?? []).forEach((k, i) => {
    const blank = !k.name.trim() && !k.phone.trim() && !k.email.trim() && !k.designation.trim()
    if (blank) return
    const e: { name?: string; email?: string; phone?: string } = {}
    if (!k.name.trim()) e.name = 'Name is required.'
    if (k.email.trim() && !EMAIL_RE.test(k.email.trim())) e.email = 'Invalid email.'
    if (k.phone.trim() && !PHONE_RE.test(k.phone.trim())) e.phone = 'Invalid phone.'
    if (Object.keys(e).length) contactErrs[i] = e
  })
  if (Object.keys(contactErrs).length) errs.contacts = contactErrs
  return errs
}

function firstError(errs: CustomerFormErrors): string {
  const { contacts, ...rest } = errs
  const msg = Object.values(rest).find(Boolean)
  if (msg) return msg
  const row = contacts && Object.entries(contacts)[0]
  return row ? `Contact ${Number(row[0]) + 1}: ${Object.values(row[1])[0]}` : 'Invalid customer.'
}

// ── Customer CRUD ─────────────────────────────────────────────────────────────
export function listCustomers(all: Customer[], tenantId: number): Customer[] {
  return all.filter(c => c.tenantId === tenantId)
}

export function addCustomer(
  all: Customer[],
  data: Omit<Customer, 'id'>,
): ServiceResult<Customer[]> {
  // Auto-generate code if not supplied
  const code = data.code.trim() ? data.code.trim().toUpperCase() : nextCustomerCode(all, data.tenantId)
  const errs = validateCustomer({ ...data, code }, false)  // code always present after auto-gen
  if (Object.keys(errs).length > 0) return { ok: false, error: firstError(errs) }
  if (all.some(c => c.code.toUpperCase() === code && c.tenantId === data.tenantId))
    return { ok: false, error: `Customer code "${code}" already exists.` }
  const entry: Customer = normalizeContacts({ id: Date.now(), ...data, code, name: data.name.trim(), gstNo: data.gstNo.trim().toUpperCase() })
  return { ok: true, data: [...all, entry] }
}

export function updateCustomer(
  all: Customer[],
  id: number,
  data: Omit<Customer, 'id'>,
): ServiceResult<Customer[]> {
  const errs = validateCustomer(data)
  if (Object.keys(errs).length > 0) return { ok: false, error: firstError(errs) }
  const code = data.code.trim().toUpperCase()
  if (all.some(c => c.id !== id && c.code.toUpperCase() === code && c.tenantId === data.tenantId))
    return { ok: false, error: `Customer code "${code}" already exists.` }
  return { ok: true, data: all.map(c => c.id === id ? normalizeContacts({ ...c, ...data, code, name: data.name.trim(), gstNo: data.gstNo.trim().toUpperCase() }) : c) }
}

export function deleteCustomer(all: Customer[], id: number): Customer[] {
  return all.filter(c => c.id !== id)
}

// ── CustomerGroup CRUD ────────────────────────────────────────────────────────
export function listGroups(all: CustomerGroupDef[], tenantId: number): CustomerGroupDef[] {
  return all.filter(g => g.tenantId === tenantId).sort((a, b) => a.name.localeCompare(b.name))
}

export function addGroup(
  all: CustomerGroupDef[],
  data: Omit<CustomerGroupDef, 'id'>,
): ServiceResult<CustomerGroupDef[]> {
  if (!data.name.trim()) return { ok: false, error: 'Group name is required.' }
  if (all.some(g => g.name.trim().toLowerCase() === data.name.trim().toLowerCase() && g.tenantId === data.tenantId))
    return { ok: false, error: `Group "${data.name}" already exists.` }
  const entry: CustomerGroupDef = { id: Date.now(), ...data, name: data.name.trim() }
  return { ok: true, data: [...all, entry] }
}

export function updateGroup(
  all: CustomerGroupDef[],
  id: number,
  data: Omit<CustomerGroupDef, 'id'>,
): ServiceResult<CustomerGroupDef[]> {
  if (!data.name.trim()) return { ok: false, error: 'Group name is required.' }
  if (all.some(g => g.id !== id && g.name.trim().toLowerCase() === data.name.trim().toLowerCase() && g.tenantId === data.tenantId))
    return { ok: false, error: `Group "${data.name}" already exists.` }
  return { ok: true, data: all.map(g => g.id === id ? { ...g, ...data, name: data.name.trim() } : g) }
}

export function deleteGroup(
  all: CustomerGroupDef[],
  id: number,
  customers: Customer[],
): ServiceResult<CustomerGroupDef[]> {
  const def = all.find(g => g.id === id)
  if (!def) return { ok: false, error: 'Group not found.' }
  if (customers.some(c => c.tenantId === def.tenantId && (c.group === def.name || c.autoGroup === def.name)))
    return { ok: false, error: `Cannot delete "${def.name}" — customers are assigned to this group.` }
  return { ok: true, data: all.filter(g => g.id !== id) }
}

/** Point customers at a renamed group so they are not left referencing the old name */
export function renameGroupOnCustomers(
  customers: Customer[],
  tenantId: number,
  oldName: string,
  newName: string,
): Customer[] {
  if (oldName === newName) return customers
  return customers.map(c => {
    if (c.tenantId !== tenantId) return c
    if (c.group !== oldName && c.autoGroup !== oldName) return c
    return {
      ...c,
      group: c.group === oldName ? newName : c.group,
      autoGroup: c.autoGroup === oldName ? newName : c.autoGroup,
    }
  })
}

/**
 * Recompute every customer's auto group from their non-cancelled invoice totals.
 * Clears the auto group when a customer no longer meets any threshold.
 * Returns the same array reference when nothing changed.
 */
export function recomputeAutoGroups(
  customers: Customer[],
  invoices: { customerId: number | null; tenantId: number; status: string; grandTotal: number }[],
  groups: CustomerGroupDef[],
  tenantId: number,
): Customer[] {
  const thresholdGroups = groups.filter(g => g.tenantId === tenantId)
  const totalByCustomer = new Map<number, number>()
  for (const inv of invoices) {
    if (inv.tenantId !== tenantId || inv.status === 'Cancelled' || inv.customerId == null) continue
    totalByCustomer.set(inv.customerId, (totalByCustomer.get(inv.customerId) ?? 0) + (Number(inv.grandTotal) || 0))
  }
  let changed = false
  const next = customers.map(c => {
    if (c.tenantId !== tenantId) return c
    const target = autoAssignGroup(thresholdGroups, totalByCustomer.get(c.id) ?? 0) ?? ''
    if (target === (c.autoGroup ?? '')) return c
    changed = true
    return { ...c, autoGroup: target }
  })
  return changed ? next : customers
}

/**
 * Returns the group name with the highest minPurchaseValue threshold that
 * the given totalValue meets or exceeds. Returns null if no threshold group
 * qualifies (caller should keep current group or use default).
 */
export function autoAssignGroup(
  groups: CustomerGroupDef[],
  totalValue: number,
): string | null {
  const eligible = groups
    .filter(g => (g.groupType ?? 'normal') === 'auto' && (g.minPurchaseValue ?? 0) > 0 && totalValue >= (g.minPurchaseValue ?? 0))
    .sort((a, b) => (b.minPurchaseValue ?? 0) - (a.minPurchaseValue ?? 0))
  return eligible[0]?.name ?? null
}
