/**
 * Add a customer without leaving the document: the customer search offers "+ Add customer “…”" when the typed
 * name matches nobody; this short form (name, phone, email, GSTIN with Fetch details, address) saves the
 * customer, adds it to every list, and selects it in the document.
 *
 *   const quick = useQuickCustomer(tenantCustomers, id => handleCustomerChange(id))
 *   <SearchCombo … onCreate={quick.onCreate} createLabel={t => `Add customer “${t}”`}/>
 *   {quick.dialog}
 */
import { useEffect, useRef, useState } from 'react'
import { UserPlus } from 'lucide-react'
import type { Customer, Vendor } from '../../types/trade'
import { api } from '../../services/api'
import * as CustomerService from '../../services/customer.service'
import type { CustomerFormErrors } from '../../services/customer.service'
import { STATE_OPTIONS, stateOfGstin, stateName, gstinProblem } from '../../services/gstin'
import { EMAIL_RE, isPhone } from './fieldErrors'
import { logActivity, buildSummary } from '../../services/activity-log'
import { announceCustomer, customerCreateAllowed, announceVendor, vendorCreateAllowed } from '../../services/customerQuickAdd'
import { Modal, errMsg } from '../travel/travelUi'
import PhoneInput from './PhoneInput'
import GstinFetch from './GstinFetch'

type Draft = { name: string; phone: string; email: string; gstNo: string; address: string; stateCode: string }

/** Add a customer — or, with kind="vendor", a vendor (Quick GRN): the same short form */
export function QuickCustomerDialog({ name, tenantId, onClose, onCreated, kind = 'customer', from = 'a sales document' }: {
  name: string; tenantId: number; onClose: () => void; onCreated: (c: Customer) => void
  kind?: 'customer' | 'vendor'; from?: string
}) {
  const vendor = kind === 'vendor'
  const [f, setF] = useState<Draft>({ name, phone: '', email: '', gstNo: '', address: '', stateCode: '' })
  const [errors, setErrors] = useState<CustomerFormErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setF(p => ({ ...p, [k]: v }))
    if (k in errors) setErrors(e => { const n = { ...e }; delete n[k as keyof CustomerFormErrors]; return n })
  }

  const save = async () => {
    const data: Omit<Customer, 'id'> = {
      code: '', name: f.name.trim(), group: '', contact: '', contacts: [], email: f.email.trim(), phone: f.phone.trim(),
      address: f.address.trim(), gstNo: f.gstNo.trim(), stateCode: stateOfGstin(f.gstNo) ? null : (f.stateCode || null),
      creditLimit: 0, paymentTerms: '30 days', status: 'Active', tenantId,
    }
    // A vendor needs only a name (phone optional, as on the Vendors page); a customer also needs a phone
    const errs: CustomerFormErrors = vendor ? {
      ...(!data.name ? { name: 'Name is required.' } : {}),
      ...(data.phone && !isPhone(data.phone) ? { phone: 'Enter a 10-digit phone number.' } : {}),
      ...(data.email && !EMAIL_RE.test(data.email) ? { email: 'Enter a valid email address.' } : {}),
      ...(data.gstNo && gstinProblem(data.gstNo) ? { gstNo: gstinProblem(data.gstNo) } : {}),
    } : CustomerService.validateCustomer(data, false)
    if (Object.keys(errs).length) { setErrors(errs); return }
    setBusy(true); setError('')
    try {
      const base = vendor ? '/vendors' : '/customers'
      const { code } = await api.get<{ code: string }>(`${base}/next-code`)
      const body = vendor
        ? { code, name: data.name, group: '', contact: '', email: data.email, phone: data.phone, address: data.address, gstNo: data.gstNo, stateCode: data.stateCode, paymentTerms: '30 days', status: 'Active', tenantId } satisfies Omit<Vendor, 'id'>
        : { ...data, code }
      const created = await api.post<Customer>(base, body)
      void logActivity({ tenantId, docType: kind, docId: created.id, docNo: created.code, action: 'created',
        notes: buildSummary([['Name', created.name], ['Added from', from]]) })
      if (!vendor) announceCustomer({ ...created, creditLimit: Number(created.creditLimit) || 0 })
      else announceVendor(created as unknown as Vendor)
      onCreated(created)
    } catch (err) { setError(errMsg(err, `Could not add the ${kind}.`)) } finally { setBusy(false) }
  }

  const gstState = stateOfGstin(f.gstNo)
  return (
    <Modal title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><UserPlus size={17}/> Add {kind}</span>} width={560} zIndex={1300} onClose={onClose}
      footer={<>
        <button type="button" className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Add and use'}</button>
      </>}>
      <p className="trv-help" style={{ margin: '0 0 0.7rem' }}>{name ? <>No {kind} is called “{name}”. Add them now — </> : <>Add a {kind} — </>}they're selected on this document, and you can complete their details later in {vendor ? 'Vendors' : 'Customers'}.</p>
      <GstinFetch gstin={f.gstNo} onGstinChange={v => set('gstNo', v)} who={kind}
        onFill={(tp, n) => { setF(p => ({ ...p, gstNo: tp.gstin, name: n || p.name, address: tp.address || p.address, stateCode: tp.stateCode || p.stateCode })); setErrors({}) }}/>
      <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <label className="coa-form-full">{vendor ? 'Vendor' : 'Customer'} name <span className="req">*</span>
          <input maxLength={120} autoFocus className={errors.name ? 'input-error' : ''} value={f.name} onChange={e => set('name', e.target.value)} placeholder="Company or person name"/>
          {errors.name && <span className="field-error">{errors.name}</span>}
        </label>
        <label>Phone {!vendor && <span className="req">*</span>}
          <PhoneInput className={errors.phone ? 'input-error' : ''} value={f.phone} onChange={e => set('phone', e.target.value)}/>
          {errors.phone && <span className="field-error">{errors.phone}</span>}
        </label>
        <label>Email
          <input maxLength={120} type="email" className={errors.email ? 'input-error' : ''} value={f.email} onChange={e => set('email', e.target.value)} placeholder="accounts@company.com"/>
          {errors.email && <span className="field-error">{errors.email}</span>}
        </label>
        <label>GSTIN
          <input maxLength={15} className={`mono${errors.gstNo ? ' input-error' : ''}`} value={f.gstNo} onChange={e => set('gstNo', e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder="Optional"/>
          {errors.gstNo && <span className="field-error">{errors.gstNo}</span>}
        </label>
        <label>State (place of supply)
          {gstState
            ? <input value={stateName(gstState)} disabled title="From the GSTIN"/>
            : <select value={f.stateCode} onChange={e => set('stateCode', e.target.value)}>
                <option value="">— Same as ours / not set —</option>
                {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name} ({o.code})</option>)}
              </select>}
        </label>
        <label className="coa-form-full">Address
          <textarea maxLength={2000} rows={2} value={f.address} onChange={e => set('address', e.target.value)} placeholder="Billing address"/>
        </label>
      </div>
      {error && <p className="field-error" role="alert" style={{ marginTop: '0.6rem' }}>{error}</p>}
    </Modal>
  )
}

/** The "+ Add customer" option for a customer search, and selecting the new customer once it is in the list */
export function useQuickCustomer(customers: readonly { id: number }[], select: (id: number) => void, tenantId: number) {
  const [draft, setDraft] = useState<string | null>(null)
  const pending = useRef<number | null>(null)
  const selectRef = useRef(select)
  useEffect(() => { selectRef.current = select })
  // The new customer reaches `customers` through App (announceCustomer) — select it once it is there
  useEffect(() => {
    const id = pending.current
    if (id != null && customers.some(c => c.id === id)) { pending.current = null; selectRef.current(id) }
  }, [customers])
  return {
    onCreate: customerCreateAllowed() ? (text: string) => setDraft(text.trim()) : undefined,
    dialog: draft !== null ? (
      <QuickCustomerDialog name={draft} tenantId={tenantId} onClose={() => setDraft(null)}
        onCreated={c => { pending.current = c.id; setDraft(null) }}/>
    ) : null,
  }
}

/**
 * The "+ Add vendor" option for a vendor search (Purchases, …): onCreate opens the short vendor form and resolves with
 * the new vendor's id (null if cancelled); SearchCombo / SearchSelect then pick it. Absent when the role may not create vendors.
 */
export function useQuickVendor(tenantId: number, from = 'a purchase document') {
  const [draft, setDraft] = useState<string | null>(null)
  const resolver = useRef<((id: number | null) => void) | null>(null)
  const finish = (id: number | null) => { resolver.current?.(id); resolver.current = null; setDraft(null) }
  return {
    onCreate: vendorCreateAllowed()
      ? (text: string) => new Promise<number | null>(resolve => { resolver.current?.(null); resolver.current = resolve; setDraft(text.trim()) })
      : undefined,
    dialog: draft !== null ? (
      <QuickCustomerDialog kind="vendor" from={from} name={draft} tenantId={tenantId} onClose={() => finish(null)} onCreated={v => finish(v.id)}/>
    ) : null,
  }
}
