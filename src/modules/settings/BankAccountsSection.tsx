/**
 * Settings → Finance → Bank Accounts — the organisation's bank accounts (any number).
 * The default account is printed as "Bank Details" on invoices and quotations; Quick Invoice
 * can pick another. An account can be linked to its ledger account in the Chart of Accounts.
 */
import { useEffect, useState } from 'react'
import { Landmark, Plus, Pencil, Trash2, Star, X } from 'lucide-react'
import { api } from '../../services/api'
import { listBankAccounts, emptyBankAccount, formatBankAccount, bankAccountName, type BankAccount, type BankAccountDraft } from '../../services/bankAccounts'
import { clearTemplateCache } from '../../services/docTemplates'
import { clearInvoiceBranding } from '../print/InvoiceSheet'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'

type Ledger = { code: string; name: string; type: string; group?: string; status?: string }

const TYPES = ['Current', 'Savings', 'OD', 'CC', 'Other'] as const

/** Documents (and other open tabs) pick up the new default account */
function refreshDocuments() {
  clearTemplateCache(); clearInvoiceBranding()
  try { localStorage.setItem('boss_tpl_saved', String(Date.now())) } catch { /* ignore */ }
}

export default function BankAccountsSection({ canEdit, onSuccess, onError }: { canEdit: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [rows, setRows] = useState<BankAccount[] | null>(null)
  const [ledgers, setLedgers] = useState<Ledger[]>([])
  const [editing, setEditing] = useState<{ id: number | null; draft: BankAccountDraft } | null>(null)
  const [removing, setRemoving] = useState<BankAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(editing?.draft ?? null)

  const load = () => listBankAccounts().then(setRows).catch(e => { setRows([]); onError(e instanceof Error ? e.message : 'Could not load bank accounts') })
  useEffect(() => {
    void load()
    // Ledger accounts a bank account can be linked to: Cash & Bank, and bank loans / overdrafts
    api.get<Ledger[]>('/coa').then(list => setLedgers((list ?? []).filter(a =>
      a.status !== 'Inactive' && (/bank|cash/i.test(a.group ?? '') || /bank|overdraft/i.test(a.name))))).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const set = <K extends keyof BankAccountDraft>(k: K, v: BankAccountDraft[K]) =>
    setEditing(e => e && { ...e, draft: { ...e.draft, [k]: v } })

  const save = async () => {
    if (!editing) return
    const d = editing.draft
    const no = d.accountNo.replace(/\s+/g, '').toUpperCase()
    if (!fe.validate({
      bankName: !d.bankName.trim() && 'Bank name is required.',
      accountNo: !/^[0-9A-Z]{6,34}$/.test(no) && 'Account number must be 6 to 34 letters or digits.',
      ifsc: !!d.ifsc.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.ifsc.trim().toUpperCase()) && 'IFSC must be 11 characters, e.g. HDFC0001234.',
      upiId: !!d.upiId.trim() && !/^[\w.-]{2,}@[a-zA-Z][\w.-]*$/.test(d.upiId.trim()) && 'UPI ID must look like name@bank.',
      swiftCode: !!d.swiftCode.trim() && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(d.swiftCode.trim().toUpperCase()) && 'SWIFT / BIC must be 8 or 11 characters.',
    })) return
    setBusy(true)
    try {
      const body = { ...d, accountNo: no }
      if (editing.id === null) await api.post('/bank-accounts', body)
      else await api.put(`/bank-accounts/${editing.id}`, body)
      onSuccess(editing.id === null ? 'Bank account added' : 'Bank account updated')
      setEditing(null); refreshDocuments(); await load()
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save the bank account') }
    finally { setBusy(false) }
  }

  const makeDefault = async (a: BankAccount) => {
    try {
      setRows(await api.put<BankAccount[]>(`/bank-accounts/${a.id}/default`, {}))
      refreshDocuments()
      onSuccess(`${bankAccountName(a)} is now printed on documents`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not change the default account') }
  }

  const remove = async () => {
    if (!removing) return
    try {
      await api.delete(`/bank-accounts/${removing.id}`)
      onSuccess('Bank account removed'); setRemoving(null); refreshDocuments(); await load()
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not remove the bank account') }
  }

  const ledgerName = (code: string) => { const l = ledgers.find(x => x.code === code); return l ? `${l.code} · ${l.name}` : code }

  return (
    <section className="settings-section">
      <div className="settings-section-header">
        <Landmark size={15}/>
        <span>Bank Accounts</span>
        {canEdit && (
          <button type="button" className="coa-btn-primary" style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            onClick={() => { fe.reset(); setEditing({ id: null, draft: emptyBankAccount() }) }}>
            <Plus size={13}/> Add Bank Account
          </button>
        )}
      </div>
      <p className="ba-hint">The <b>default</b> account is printed as Bank Details on invoices and quotations. Quick Invoice can choose another.</p>

      {rows === null ? <p className="ba-hint">Loading…</p> : rows.length === 0 ? (
        <div className="ba-empty">
          <Landmark size={22}/>
          <span>No bank accounts yet.{canEdit ? ' Add one to print it on your documents.' : ''}</span>
        </div>
      ) : (
        <div className="ba-list">
          {rows.map(a => (
            <div key={a.id} className={`ba-card${a.isDefault ? ' is-default' : ''}${a.status === 'Inactive' ? ' is-off' : ''}`}>
              <div className="ba-card-head">
                <b>{bankAccountName(a)}</b>
                {a.isDefault && <span className="ba-badge"><Star size={10}/> Default</span>}
                {a.status === 'Inactive' && <span className="ba-badge ba-badge--off">Inactive</span>}
              </div>
              <pre className="ba-lines">{formatBankAccount(a)}</pre>
              {a.coaCode && <div className="ba-ledger">Ledger: {ledgerName(a.coaCode)}</div>}
              {canEdit && (
                <div className="ba-actions">
                  {!a.isDefault && a.status === 'Active' && <button type="button" className="coa-btn-outline" onClick={() => void makeDefault(a)}><Star size={12}/> Make default</button>}
                  <button type="button" className="coa-btn-edit" title="Edit" onClick={() => { fe.reset(); const { id, ...draft } = a; setEditing({ id, draft }) }}><Pencil size={13}/></button>
                  <button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} title="Remove" onClick={() => setRemoving(a)}><Trash2 size={13}/></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(640px, 95vw)' }} role="dialog" aria-modal="true" aria-label="Bank account" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title">{editing.id === null ? 'Add Bank Account' : 'Edit Bank Account'}</span>
              <button type="button" className="coa-modal-close" onClick={() => setEditing(null)} aria-label="Close"><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                <label className="coa-label">Bank name <span className="req">*</span>
                  <input className={fe.cls('bankName', 'coa-input')} maxLength={120} value={editing.draft.bankName} onChange={e => set('bankName', e.target.value)} placeholder="e.g. HDFC Bank"/>
                  <FieldError msg={fe.errors.bankName}/></label>
                <label className="coa-label">Branch
                  <input className="coa-input" maxLength={120} value={editing.draft.branchName} onChange={e => set('branchName', e.target.value)} placeholder="e.g. Anna Salai, Chennai"/></label>
                <label className="coa-label">Account holder name
                  <input className="coa-input" maxLength={120} value={editing.draft.accountName} onChange={e => set('accountName', e.target.value)} placeholder="As in the bank's records"/></label>
                <label className="coa-label">Account number <span className="req">*</span>
                  <input className={fe.cls('accountNo', 'coa-input')} maxLength={40} value={editing.draft.accountNo} onChange={e => set('accountNo', e.target.value.toUpperCase())} placeholder="e.g. 50100123456789" inputMode="numeric"/>
                  <FieldError msg={fe.errors.accountNo}/></label>
                <label className="coa-label">IFSC
                  <input className={fe.cls('ifsc', 'coa-input')} maxLength={11} value={editing.draft.ifsc} onChange={e => set('ifsc', e.target.value.toUpperCase())} placeholder="e.g. HDFC0001234"/>
                  <FieldError msg={fe.errors.ifsc}/></label>
                <label className="coa-label">Account type
                  <select className="coa-input" value={editing.draft.accountType} onChange={e => set('accountType', e.target.value as BankAccountDraft['accountType'])}>
                    {TYPES.map(t => <option key={t} value={t}>{t === 'OD' ? 'Overdraft (OD)' : t === 'CC' ? 'Cash Credit (CC)' : t}</option>)}
                  </select></label>
                <label className="coa-label">UPI ID
                  <input className={fe.cls('upiId', 'coa-input')} maxLength={100} value={editing.draft.upiId} onChange={e => set('upiId', e.target.value.trim())} placeholder="e.g. company@hdfcbank"/>
                  <FieldError msg={fe.errors.upiId}/></label>
                <label className="coa-label">SWIFT / BIC <small style={{ fontWeight: 400, color: '#94a3b8' }}>(for foreign payments)</small>
                  <input className={fe.cls('swiftCode', 'coa-input')} maxLength={11} value={editing.draft.swiftCode} onChange={e => set('swiftCode', e.target.value.toUpperCase())} placeholder="e.g. HDFCINBBXXX"/>
                  <FieldError msg={fe.errors.swiftCode}/></label>
                <label className="coa-label">Short name <small style={{ fontWeight: 400, color: '#94a3b8' }}>(optional)</small>
                  <input className="coa-input" maxLength={60} value={editing.draft.label} onChange={e => set('label', e.target.value)} placeholder="e.g. HDFC Main"/></label>
                <label className="coa-label">Ledger account <small style={{ fontWeight: 400, color: '#94a3b8' }}>(optional)</small>
                  <select className="coa-input" value={editing.draft.coaCode} onChange={e => set('coaCode', e.target.value)}>
                    <option value="">Not linked</option>
                    {editing.draft.coaCode && !ledgers.some(l => l.code === editing.draft.coaCode) && <option value={editing.draft.coaCode}>{editing.draft.coaCode}</option>}
                    {ledgers.map(l => <option key={l.code} value={l.code}>{l.code} · {l.name}</option>)}
                  </select></label>
                <label className="coa-label">Status
                  <select className="coa-input" value={editing.draft.status} disabled={editing.draft.isDefault && editing.id !== null}
                    onChange={e => set('status', e.target.value as BankAccountDraft['status'])}>
                    <option>Active</option><option>Inactive</option>
                  </select></label>
                {editing.id === null && (
                  <label className="coa-label" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem', alignSelf: 'end' }}>
                    <input type="checkbox" checked={editing.draft.isDefault} onChange={e => set('isDefault', e.target.checked)}/> Print this account on documents (default)
                  </label>
                )}
              </div>
              <div className="ba-preview">
                <span>Printed on documents as</span>
                <pre>{formatBankAccount({ ...editing.draft, bankName: editing.draft.bankName || 'Bank name', accountNo: editing.draft.accountNo || '—' })}</pre>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button type="button" className="coa-btn-outline" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
              <button type="button" className="coa-btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}

      {removing && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px, 95vw)' }} role="dialog" aria-modal="true" aria-label="Remove bank account" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Remove bank account</span><button type="button" className="coa-modal-close" onClick={() => setRemoving(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p style={{ margin: 0 }}>Remove <b>{bankAccountName(removing)}</b>? Documents already printed keep their bank details.</p></div>
            <div className="coa-modal-footer">
              <button type="button" className="coa-btn-outline" onClick={() => setRemoving(null)}>Cancel</button>
              <button type="button" className="coa-btn-danger" onClick={() => void remove()}><Trash2 size={13}/> Remove</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
