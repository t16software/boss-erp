/**
 * Settings → General → Company profile: the one place an organisation edits the details printed on
 * every document (invoices, quotations, purchase orders, letters). Saved via PUT /api/tenants/me/profile.
 */
import { useEffect, useState } from 'react'
import { Building2, Save, RotateCcw } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone, GST_RE } from '../shared/fieldErrors'
import { clearTemplateCache } from '../../services/docTemplates'
import PhoneInput from '../shared/PhoneInput'
import { clearInvoiceBranding } from '../print/InvoiceSheet'
import type { Tenant } from '../../types'

type Profile = { name: string; tagline: string; address: string; phone: string; email: string; website: string; gstNo: string }
const fromTenant = (t?: Tenant): Profile => ({
  name: t?.name ?? '', tagline: t?.tagline ?? '', address: t?.address ?? '', phone: t?.phone ?? '',
  email: t?.email ?? '', website: t?.website ?? '', gstNo: t?.gstNo ?? '',
})

type Props = {
  tenant?: Tenant
  canEdit: boolean
  onSaved: (t: Tenant) => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

export default function CompanyProfileSection({ tenant, canEdit, onSaved, onSuccess, onError }: Props) {
  const [saved, setSaved] = useState<Profile>(() => fromTenant(tenant))
  const [draft, setDraft] = useState<Profile>(() => fromTenant(tenant))
  const [saving, setSaving] = useState(false)
  const fe = useFieldErrors(draft)
  useEffect(() => { const p = fromTenant(tenant); setSaved(p); setDraft(p) }, [tenant])

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const set = (k: keyof Profile, v: string) => setDraft(d => ({ ...d, [k]: v }))

  const save = async () => {
    if (!fe.validate({
      name:  !draft.name.trim() && 'Company name is required.',
      gstNo: !!draft.gstNo.trim() && !GST_RE.test(draft.gstNo.trim().toUpperCase()) && 'GST must be 15-char format (e.g. 33AABCS0001N1Z2).',
      phone: !!draft.phone.trim() && !isPhone(draft.phone.trim()) && 'Enter a 10-digit phone number.',
      email: !!draft.email.trim() && !EMAIL_RE.test(draft.email.trim()) && 'Enter a valid email address.',
    })) return
    setSaving(true)
    try {
      const t = await api.put<Tenant>('/tenants/me/profile', { ...draft, gstNo: draft.gstNo.trim().toUpperCase() })
      clearTemplateCache(); clearInvoiceBranding()   // documents pick up the new details
      onSaved(t)
      onSuccess('Company profile saved')
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save the company profile')
    } finally {
      setSaving(false)
    }
  }

  const field = (k: keyof Profile, label: string, opts: { placeholder?: string; max?: number; upper?: boolean; required?: boolean } = {}) => (
    <label className="settings-field">
      <span>{label}{opts.required && <> <span className="req">*</span></>}</span>
      <input className={fe.cls(k)} value={draft[k]} maxLength={opts.max ?? 120} disabled={!canEdit} placeholder={opts.placeholder}
        onChange={e => set(k, opts.upper ? e.target.value.toUpperCase() : e.target.value)}/>
      <FieldError msg={fe.errors[k]}/>
    </label>
  )

  return (
    <section className="settings-section">
      <div className="settings-section-header">
        <Building2 size={15}/>
        <span>Company Details</span>
      </div>
      <div className="settings-grid-2">
        {field('name', 'Company name', { placeholder: 'e.g. Demo Traders Pvt Ltd', required: true })}
        {field('tagline', 'Tagline', { placeholder: 'e.g. Quality you can trust' })}
        <label className="settings-field" style={{ gridColumn: '1 / -1' }}>
          <span>Address</span>
          <textarea rows={2} value={draft.address} maxLength={300} disabled={!canEdit} onChange={e => set('address', e.target.value)}
            placeholder="Street, City, State – PIN"/>
        </label>
        {field('gstNo', 'GSTIN', { placeholder: '33AAACD1234F1Z5', max: 15, upper: true })}
        <label className="settings-field">
          <span>Phone</span>
          <PhoneInput className={fe.cls('phone')} value={draft.phone} disabled={!canEdit} onChange={e => set('phone', e.target.value)}/>
          <FieldError msg={fe.errors.phone}/>
        </label>
        {field('email', 'Email', { placeholder: 'accounts@company.in' })}
        {field('website', 'Website', { placeholder: 'https://www.company.in', max: 200 })}
      </div>
      {canEdit ? (
        <div className="inv-def-actions">
          {dirty && <span className="inv-def-dirty">Unsaved changes</span>}
          <button type="button" className="coa-btn-outline" disabled={!dirty || saving} onClick={() => setDraft(saved)}>
            <RotateCcw size={13}/> Discard
          </button>
          <button type="button" className="coa-btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
            <Save size={13}/> {saving ? 'Saving…' : 'Save company profile'}
          </button>
        </div>
      ) : (
        <p className="inv-def-hint">Only an Admin can change the company profile.</p>
      )}
    </section>
  )
}
