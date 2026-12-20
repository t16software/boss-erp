/** Payroll → Pay Runs: list of months, a new run, and one run's payslips with every action */
import { useEffect, useMemo, useState } from 'react'
import { Plus, ArrowLeft, RefreshCw, CheckCircle2, Banknote, RotateCcw, Download, Mail, MessageCircle, FileText, Pencil, Trash2, AlertTriangle, Search } from 'lucide-react'
import { api, downloadFile } from '../../services/api'
import { Badge, INR, Modal, errMsg, fmtDate } from '../travel/travelUi'
import { monthLabel, shiftMonth, thisMonth } from '../hrm/hrTypes'
import { lineAmt, type Adjustments, type Payslip, type Run } from './payTypes'
import { usePagedRows } from '../shared/tableUtils'
import SearchSelect from '../shared/SearchSelect'

type Props = { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }

export default function PayRuns({ canWrite, onSuccess, onError }: Props) {
  const [runs, setRuns] = useState<Run[]>([])
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState<number | null>(null)
  const [newRun, setNewRun] = useState(false)
  const load = () => api.get<Run[]>('/payroll/runs').then(setRuns).catch(e => onError(errMsg(e, 'Could not load pay runs'))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [])

  const { paged, pager } = usePagedRows(runs, 'pay run')

  if (openId) return <RunDetail runId={openId} canWrite={canWrite} onBack={() => { setOpenId(null); void load() }} onSuccess={onSuccess} onError={onError}/>

  return (<>
    <div className="coa-toolbar">
      <p className="trv-help" style={{ flex: 1 }}>One run per month. Draft runs can be recalculated and adjusted; finalising posts salaries to the accounts.</p>
      {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={() => setNewRun(true)}><Plus size={14}/> New Pay Run</button>}
    </div>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead><tr><th>Month</th><th style={{ textAlign: 'right' }}>Employees</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>Deductions</th><th style={{ textAlign: 'right' }}>Net Pay</th><th style={{ textAlign: 'right' }}>Employer Cost</th><th>Voucher</th><th style={{ textAlign: 'center' }}>Status</th></tr></thead>
        <tbody>
          {runs.length === 0 && <tr><td colSpan={8} className="coa-empty-row">{loading ? 'Loading…' : 'No pay runs yet — start with this month.'}</td></tr>}
          {paged.map(r => (
            <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
              <td><b>{monthLabel(r.month)}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{r.runNo}{r.payDate ? ` · paid ${fmtDate(r.payDate)}` : ''}</div></td>
              <td style={{ textAlign: 'right' }}>{r.employees ?? '—'}</td>
              <td style={{ textAlign: 'right' }}>{INR(r.gross)}</td><td style={{ textAlign: 'right', color: '#b91c1c' }}>{INR(r.deductions)}</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{INR(r.net)}</td><td style={{ textAlign: 'right', color: '#64748b' }}>{INR(r.employerCost)}</td>
              <td style={{ fontSize: '0.76rem' }}>{r.voucherNo || '—'}{r.paymentVoucherNo && <div style={{ color: '#64748b' }}>{r.paymentVoucherNo}</div>}</td>
              <td style={{ textAlign: 'center' }}><Badge s={r.status}/></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}
    {newRun && <NewRun runs={runs} onClose={() => setNewRun(false)} onCreated={async (id, msg) => { setNewRun(false); await load(); onSuccess(msg); setOpenId(id) }} onError={onError}/>}
  </>)
}

function NewRun({ runs, onClose, onCreated, onError }: { runs: Run[]; onClose: () => void; onCreated: (id: number, msg: string) => Promise<void>; onError: (m: string) => void }) {
  const latest = runs[0]?.month
  const [month, setMonth] = useState(latest && latest < thisMonth() ? shiftMonth(latest, 1) : thisMonth())
  const [preview, setPreview] = useState<{ employees: number; missingSalary: { id: number; code: string; name: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setPreview(null); api.get<typeof preview>(`/payroll/preview?month=${month}`).then(setPreview).catch(() => setPreview(null)) }, [month])
  const create = async () => {
    setBusy(true)
    try {
      const r = await api.post<{ id: number; missingSalary: unknown[]; problems: string[] }>('/payroll/runs', { month })
      await onCreated(r.id, `Pay run for ${monthLabel(month)} created${r.problems.length ? ` — ${r.problems.length} payslip(s) need attention` : ''}`)
    } catch (e) { onError(errMsg(e, 'Could not create the run')) } finally { setBusy(false) }
  }
  return (
    <Modal title="New Pay Run" width={480} onClose={() => !busy && onClose()} footer={<>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="coa-btn-primary" disabled={busy || !preview?.employees} onClick={() => void create()}>{busy ? 'Working out payslips…' : `Create for ${preview?.employees ?? 0} employee(s)`}</button>
    </>}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.8rem', color: '#475569' }}>Month
        <input type="month" className="coa-search" style={{ paddingLeft: 10 }} value={month} max={thisMonth()} onChange={e => setMonth(e.target.value)}/>
      </label>
      {preview && <p className="trv-help" style={{ marginTop: 10 }}><b>{preview.employees}</b> employee(s) will be paid, from their salary structure and {monthLabel(month)} attendance.</p>}
      {preview && preview.missingSalary.length > 0 && <div className="hr-note warn" style={{ marginTop: 8 }}><AlertTriangle size={13}/> No salary set for {preview.missingSalary.map(m => m.name).join(', ')} — they are left out until you add one (HRMS → Employees → Salary).</div>}
    </Modal>
  )
}

function RunDetail({ runId, canWrite, onBack, onSuccess, onError }: { runId: number; canWrite: boolean; onBack: () => void; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [run, setRun] = useState<Run | null>(null)
  const [slips, setSlips] = useState<Payslip[]>([])
  const [busy, setBusy] = useState('')
  const [search, setSearch] = useState('')
  const load = () => api.get<{ run: Run; payslips: Payslip[] }>(`/payroll/runs/${runId}`).then(r => { setRun(r.run); setSlips(r.payslips) }).catch(e => onError(errMsg(e, 'Could not load the run')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [runId])
  const list = useMemo(() => { const q = search.trim().toLowerCase(); return slips.filter(p => !q || p.employee.name.toLowerCase().includes(q) || p.employee.code.toLowerCase().includes(q)) }, [slips, search])
  const { paged: pagedSlips, pager: pagerSlips } = usePagedRows(list, 'payslip')

  const doAction = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key)
    try { const msg = await fn(); await load(); if (msg) onSuccess(msg) } catch (e) { onError(errMsg(e, 'Something went wrong')) } finally { setBusy('') }
  }
  const [confirm, setConfirm] = useState<'finalise' | 'reopen' | 'delete' | null>(null)
  const [pay, setPay] = useState<{ date: string; accountCode: string; accounts: { code: string; name: string }[] } | null>(null)
  const [edit, setEdit] = useState<Payslip | null>(null)

  if (!run) return <p className="trv-help">Loading…</p>
  const draft = run.status === 'Draft'
  const send = (channel: 'email' | 'whatsapp') => doAction(channel, async () => {
    const r = await api.post<{ sent: number; failed: string[]; skipped: string[] }>(`/payroll/runs/${runId}/${channel}`, {})
    if (r.failed.length) onError(`Not sent: ${r.failed.slice(0, 3).join('; ')}${r.failed.length > 3 ? ` … and ${r.failed.length - 3} more` : ''}`)
    return `${r.sent} payslip(s) sent by ${channel === 'email' ? 'email' : 'WhatsApp'}${r.skipped.length ? ` · skipped: ${r.skipped.join(', ')}` : ''}`
  })
  const bankFile = () => doAction('bank', async () => {
    const h = await downloadFile(`/payroll/runs/${runId}/bank-file`, `salary-${run.month}.csv`)
    const missing = h.get('X-Missing-Bank')
    if (missing) onError(`No bank details for: ${decodeURIComponent(missing)} — they are in the file with blanks; add the details in HRMS.`)
    return 'Bank file downloaded'
  })

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <button className="coa-btn-outline" onClick={onBack}><ArrowLeft size={14}/> All runs</button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 200 }}>
        <b style={{ fontSize: '1rem' }}>{monthLabel(run.month)}</b><Badge s={run.status}/>
        <span style={{ fontSize: '0.76rem', color: '#64748b' }}>{run.voucherNo}{run.paymentVoucherNo ? ` · ${run.paymentVoucherNo}` : ''}{run.payDate ? ` · paid ${fmtDate(run.payDate)}` : ''}</span>
      </div>
      {canWrite && draft && <>
        <button className="coa-btn-outline" disabled={!!busy} onClick={() => void doAction('recalc', async () => { const r = await api.post<{ missingSalary: unknown[]; problems: string[] }>(`/payroll/runs/${runId}/recalculate`, {}); return `Recalculated${r.problems.length ? ` — ${r.problems.join('; ')}` : ''}` })}><RefreshCw size={14}/> {busy === 'recalc' ? 'Working…' : 'Recalculate'}</button>
        <button className="coa-btn-outline" style={{ color: '#dc2626' }} disabled={!!busy} onClick={() => setConfirm('delete')}><Trash2 size={14}/> Delete</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => setConfirm('finalise')}><CheckCircle2 size={14}/> Finalise</button>
      </>}
      {canWrite && run.status === 'Finalised' && <button className="coa-btn-primary" disabled={!!busy} onClick={() => void api.get<{ code: string; name: string }[]>('/payroll/pay-accounts').then(a => setPay({ date: new Date().toISOString().slice(0, 10), accountCode: a[0]?.code ?? '', accounts: a })).catch(e => onError(errMsg(e, 'Could not load accounts')))}><Banknote size={14}/> Mark Paid</button>}
      {canWrite && !draft && <button className="coa-btn-outline" disabled={!!busy} onClick={() => setConfirm('reopen')}><RotateCcw size={14}/> {run.status === 'Paid' ? 'Undo Payment' : 'Reopen'}</button>}
    </div>

    <div className="pr-sum">
      <div><span>Gross pay</span><b>{INR(run.gross)}</b></div>
      <div><span>Deductions</span><b style={{ color: '#b91c1c' }}>{INR(run.deductions)}</b></div>
      <div className="main"><span>Net pay</span><b>{INR(run.net)}</b></div>
      <div><span>Employer PF / ESI</span><b>{INR(run.employerCost)}</b></div>
      <div><span>Cost to company</span><b>{INR(run.gross + run.employerCost)}</b></div>
    </div>

    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}><Search size={14} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Search employee…" value={search} onChange={e => setSearch(e.target.value)}/></div>
      {!draft && <>
        <button className="coa-btn-outline" disabled={!!busy} onClick={() => void bankFile()}><Download size={14}/> Bank File</button>
        {canWrite && <button className="coa-btn-outline" disabled={!!busy} onClick={() => void send('email')}><Mail size={14}/> {busy === 'email' ? 'Sending…' : 'Email Payslips'}</button>}
        {canWrite && <button className="coa-btn-outline" disabled={!!busy} onClick={() => void send('whatsapp')}><MessageCircle size={14}/> {busy === 'whatsapp' ? 'Sending…' : 'WhatsApp Payslips'}</button>}
      </>}
      {draft && <span className="trv-help">Payslips, the bank file and sending are available once the run is finalised.</span>}
    </div>

    <div className="coa-table-wrap">
      <table className="coa-table pr-table">
        <thead><tr><th>Employee</th><th style={{ textAlign: 'right' }}>Days Paid</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>PF</th><th style={{ textAlign: 'right' }}>ESI</th><th style={{ textAlign: 'right' }}>PT</th><th style={{ textAlign: 'right' }}>TDS</th><th style={{ textAlign: 'right' }}>Other</th><th style={{ textAlign: 'right' }}>Net Pay</th><th style={{ textAlign: 'center' }}>Actions</th></tr></thead>
        <tbody>
          {pagedSlips.map(p => {
            const other = p.totalDeductions - ['PF', 'ESI', 'PT', 'TDS'].reduce((s, c) => s + lineAmt(p.deductions, c), 0)
            const adj = p.adjustments ?? {}
            return (
              <tr key={p.id}>
                <td><b style={{ fontSize: '0.84rem' }}>{p.employee.name}</b><div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{p.employee.code}{p.employee.designation ? ` · ${p.employee.designation}` : ''}{(adj.bonus || adj.otherEarning || adj.advanceRecovery || adj.otherDeduction || adj.tdsOverride != null) ? ' · adjusted' : ''}</div></td>
                <td style={{ textAlign: 'right' }}>{p.payableDays}<span style={{ color: '#94a3b8' }}>/{p.daysInMonth}</span>{p.lopDays > 0 && <div style={{ fontSize: '0.7rem', color: '#b91c1c' }}>{p.lopDays} LOP</div>}</td>
                <td style={{ textAlign: 'right' }}>{INR(p.gross)}</td>
                {['PF', 'ESI', 'PT', 'TDS'].map(c => <td key={c} style={{ textAlign: 'right', color: lineAmt(p.deductions, c) ? undefined : '#cbd5e1' }}>{lineAmt(p.deductions, c) ? INR(lineAmt(p.deductions, c)) : '—'}</td>)}
                <td style={{ textAlign: 'right', color: other ? undefined : '#cbd5e1' }}>{other ? INR(other) : '—'}</td>
                <td style={{ textAlign: 'right', fontWeight: 700, color: p.net < 0 ? '#b91c1c' : undefined }}>{INR(p.net)}</td>
                <td className="coa-actions" style={{ justifyContent: 'center' }}>
                  <button className="coa-btn-edit" title={draft && canWrite ? 'Details & adjustments' : 'Details'} onClick={() => setEdit(p)}>{draft && canWrite ? <Pencil size={13}/> : <FileText size={13}/>}</button>
                  {!draft && <button className="coa-btn-edit" title="Download payslip PDF" onClick={() => void downloadFile(`/payroll/payslips/${p.id}/pdf`, `Payslip-${p.employee.code}-${run.month}.pdf`).catch(e => onError(errMsg(e, 'Download failed')))}><Download size={13}/></button>}
                  {(p.emailedAt || p.whatsappAt) && <span title={`${p.emailedAt ? 'Emailed' : ''}${p.emailedAt && p.whatsappAt ? ' · ' : ''}${p.whatsappAt ? 'Sent on WhatsApp' : ''}`} style={{ color: '#047857', fontSize: '0.7rem' }}>✓</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    {pagerSlips}

    {confirm && (
      <Modal title={confirm === 'finalise' ? 'Finalise Pay Run' : confirm === 'delete' ? 'Delete Draft Run' : run.status === 'Paid' ? 'Undo Payment' : 'Reopen Pay Run'} width={480} onClose={() => !busy && setConfirm(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setConfirm(null)} disabled={!!busy}>Cancel</button>
        <button className={confirm === 'delete' ? 'coa-btn-danger' : 'coa-btn-primary'} disabled={!!busy} onClick={() => void doAction(confirm, async () => {
          if (confirm === 'finalise') { const r = await api.post<{ voucherNo: string }>(`/payroll/runs/${runId}/finalise`, {}); setConfirm(null); return `Finalised — posted ${r.voucherNo}` }
          if (confirm === 'delete') { await api.delete(`/payroll/runs/${runId}`); setConfirm(null); onBack(); return 'Draft run deleted' }
          const r = await api.post<{ status: string }>(`/payroll/runs/${runId}/reopen`, {}); setConfirm(null); return r.status === 'Draft' ? 'Run reopened — the salary voucher was reversed' : 'Payment undone — the payment voucher was reversed'
        })}>{busy ? 'Working…' : confirm === 'finalise' ? 'Finalise & Post' : confirm === 'delete' ? 'Delete' : 'Yes, continue'}</button>
      </>}>
        <p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 0 }}>
          {confirm === 'finalise' && <>Posts {monthLabel(run.month)} salaries to the accounts (net pay {INR(run.net)} to Salaries Payable, PF / ESI / PT / TDS to their payable accounts) and locks this month's attendance and leave.</>}
          {confirm === 'delete' && <>Delete the draft run for {monthLabel(run.month)} and its payslip adjustments?</>}
          {confirm === 'reopen' && (run.status === 'Paid' ? <>Reverses the salary payment voucher {run.paymentVoucherNo}. The run goes back to Finalised.</> : <>Reverses the salary voucher {run.voucherNo} and unlocks the month so you can change attendance and payslips.</>)}
        </p>
      </Modal>
    )}
    {pay && (
      <Modal title="Mark Salaries Paid" width={460} onClose={() => !busy && setPay(null)} footer={<>
        <button className="coa-btn-outline" onClick={() => setPay(null)} disabled={!!busy}>Cancel</button>
        <button className="coa-btn-primary" disabled={!!busy} onClick={() => void doAction('pay', async () => { const r = await api.post<{ voucherNo: string }>(`/payroll/runs/${runId}/pay`, { date: pay.date, accountCode: pay.accountCode }); setPay(null); return `Paid — posted ${r.voucherNo}` })}>{busy ? 'Posting…' : `Pay ${INR(run.net)}`}</button>
      </>}>
        <div className="coa-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label>Payment Date<input type="date" value={pay.date} onChange={e => setPay({ ...pay, date: e.target.value })}/></label>
          <label>Paid From<SearchSelect className="" value={pay.accountCode} emptyLabel={pay.accounts.length === 0 ? 'Bank (created automatically)' : undefined} placeholder="Search account…" ariaLabel="Paid from"
            onChange={v => setPay({ ...pay, accountCode: String(v) })} options={pay.accounts.map(a => ({ value: a.code, label: a.name, hint: a.code }))}/></label>
        </div>
        <p className="trv-help" style={{ marginTop: 8 }}>Posts Dr Salaries Payable, Cr the bank / cash account. Use the bank file to make the transfers.</p>
      </Modal>
    )}
    {edit && <SlipWindow slip={edit} month={run.month} editable={draft && canWrite} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await load(); onSuccess('Payslip updated') }} onError={onError}/>}
  </>)
}

function SlipWindow({ slip, month, editable, onClose, onSaved, onError }: { slip: Payslip; month: string; editable: boolean; onClose: () => void; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const a = slip.adjustments ?? {}
  const [f, setF] = useState({ bonus: a.bonus ? String(a.bonus) : '', otherEarning: a.otherEarning ? String(a.otherEarning) : '', otherEarningLabel: a.otherEarningLabel ?? '',
    advanceRecovery: a.advanceRecovery ? String(a.advanceRecovery) : '', otherDeduction: a.otherDeduction ? String(a.otherDeduction) : '', otherDeductionLabel: a.otherDeductionLabel ?? '',
    tdsOverride: a.tdsOverride !== null && a.tdsOverride !== undefined ? String(a.tdsOverride) : '', note: a.note ?? '' })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const adj: Adjustments = { bonus: Number(f.bonus) || 0, otherEarning: Number(f.otherEarning) || 0, otherEarningLabel: f.otherEarningLabel, advanceRecovery: Number(f.advanceRecovery) || 0,
        otherDeduction: Number(f.otherDeduction) || 0, otherDeductionLabel: f.otherDeductionLabel, tdsOverride: f.tdsOverride === '' ? null : Number(f.tdsOverride), note: f.note }
      await api.put(`/payroll/payslips/${slip.id}`, { adjustments: adj }); await onSaved()
    } catch (e) { onError(errMsg(e, 'Could not update the payslip')) } finally { setBusy(false) }
  }
  const tax = slip.info?.tax
  const lines = (title: string, l: { name: string; amount: number }[], total?: number) => (
    <div className="pr-lines"><div className="pr-lines-h">{title}</div>{l.length ? l.map((x, i) => <div key={i}><span>{x.name}</span><b>{INR(x.amount)}</b></div>) : <div><span style={{ color: '#94a3b8' }}>None</span></div>}{total !== undefined && <div className="tot"><span>Total</span><b>{INR(total)}</b></div>}</div>
  )
  return (
    <Modal title={`${slip.employee.name} · ${monthLabel(month)}`} width={760} expandable onClose={() => !busy && onClose()} footer={editable ? <>
      <button className="coa-btn-outline" onClick={onClose} disabled={busy}>Cancel</button><button className="coa-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Recalculating…' : 'Save & Recalculate'}</button>
    </> : <button className="coa-btn-outline" onClick={onClose}>Close</button>}>
      <p className="trv-help" style={{ marginTop: 0 }}>{slip.employee.code} · {slip.employee.designation || '—'} · paid for {slip.payableDays} of {slip.daysInMonth} days{slip.lopDays ? ` (${slip.lopDays} days loss of pay)` : ''}</p>
      <div className="pr-cols">
        {lines('Earnings', slip.earnings, slip.gross)}
        {lines('Deductions', slip.deductions, slip.totalDeductions)}
        {lines('Employer contributions', slip.employer)}
      </div>
      <div className="pr-net"><span>Net pay</span><b>{INR(slip.net)}</b></div>
      {tax && <p className="trv-help">Income tax ({tax.regime === 'old' ? 'old' : 'new'} regime, FY {tax.fy}): projected salary {INR(tax.projectedGross)}, taxable {INR(tax.taxable)}, tax for the year {INR(tax.yearTax)} → this month {INR(tax.thisMonth)}{a.tdsOverride != null ? ' (overridden)' : ''}.</p>}
      {editable && (<>
        <div className="hr-sec">Adjustments for this month</div>
        <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
          <label>Bonus<input type="number" min={0} value={f.bonus} onChange={e => setF({ ...f, bonus: e.target.value })}/></label>
          <label>Other Earning<input type="number" min={0} value={f.otherEarning} onChange={e => setF({ ...f, otherEarning: e.target.value })}/></label>
          <label className="span2">Earning Label<input maxLength={255} value={f.otherEarningLabel} onChange={e => setF({ ...f, otherEarningLabel: e.target.value })} placeholder="e.g. Overtime, Arrears"/></label>
          <label>Advance Recovery<input type="number" min={0} value={f.advanceRecovery} onChange={e => setF({ ...f, advanceRecovery: e.target.value })}/></label>
          <label>Other Deduction<input type="number" min={0} value={f.otherDeduction} onChange={e => setF({ ...f, otherDeduction: e.target.value })}/></label>
          <label className="span2">Deduction Label<input maxLength={255} value={f.otherDeductionLabel} onChange={e => setF({ ...f, otherDeductionLabel: e.target.value })} placeholder="e.g. Canteen, Insurance"/></label>
          <label>TDS Override<input type="number" min={0} value={f.tdsOverride} onChange={e => setF({ ...f, tdsOverride: e.target.value })} placeholder="auto"/></label>
          <label style={{ gridColumn: 'span 3' }}>Note<input maxLength={200} value={f.note} onChange={e => setF({ ...f, note: e.target.value })}/></label>
        </div>
        <p className="trv-help" style={{ marginTop: 6 }}>Advance recovery reduces Employee Advances in the accounts. Leave TDS Override empty to use the calculated amount.</p>
      </>)}
    </Modal>
  )
}
