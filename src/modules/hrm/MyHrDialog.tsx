/** Employee self-service ("My HR" in the profile menu): profile, leave balance and requests, attendance, payslips */
import { useEffect, useState } from 'react'
import { Download, Plus } from 'lucide-react'
import { api, downloadFile } from '../../services/api'
import { Badge, INR, Modal, Segmented, errMsg, fmtDate } from '../travel/travelUi'
import { LeaveForm, leaveChecks, type LeaveFormValue } from './Leaves'
import { useFieldErrors } from '../shared/fieldErrors'
import { ATT_LABEL, ATT_STYLE, monthLabel, type Balance, type DayCell, type Leave, type LeaveType } from './hrTypes'

type Me = {
  employee: { id: number; empCode: string; name: string; email: string; phone: string; designation: string; departmentName: string | null; managerName: string | null; doj: string; status: string; pan: string; uan: string; bankName: string; accountNo: string; ifsc: string; taxRegime: string }
  year: number; balances: Balance[]; leaves: Leave[]; leaveTypes: LeaveType[]; month: string; attendance?: { days: DayCell[]; lopDays: number; payableDays: number; counts: Record<string, number> }
}
type Slip = { id: number; month: string; monthLabel: string; status: string; payDate: string | null; gross: number; deductions: number; net: number }

export default function MyHrDialog({ payrollOn, onClose, onSuccess, onError }: { payrollOn: boolean; onClose: () => void; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [me, setMe] = useState<Me | null>(null)
  const [slips, setSlips] = useState<Slip[]>([])
  const [tab, setTab] = useState<'leave' | 'payslips' | 'attendance' | 'profile'>('leave')
  const [apply, setApply] = useState<LeaveFormValue | null>(null)
  const [busy, setBusy] = useState(false)
  const fe = useFieldErrors(apply)
  const load = () => api.get<Me>('/hrm/me').then(setMe).catch(e => { onError(errMsg(e, 'Could not load your HR details')); onClose() })
  useEffect(() => {
    void load()
    if (payrollOn) api.get<Slip[]>('/payroll/me/payslips').then(setSlips).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!me) return null
  const e = me.employee
  const submit = async () => {
    if (!apply || !fe.validate(leaveChecks(apply, false))) return
    setBusy(true)
    try { await api.post('/hrm/me/leaves', { ...apply, leaveTypeId: Number(apply.leaveTypeId) }); setApply(null); await load(); onSuccess('Leave request sent for approval') }
    catch (err) { onError(errMsg(err, 'Could not apply')) } finally { setBusy(false) }
  }
  const cancel = async (l: Leave) => { try { await api.post(`/hrm/me/leaves/${l.id}/cancel`, {}); await load(); onSuccess('Request cancelled') } catch (err) { onError(errMsg(err, 'Could not cancel')) } }
  const today = new Date().toISOString().slice(0, 10)
  const tabs = [{ key: 'leave' as const, label: 'Leave' }, ...(payrollOn ? [{ key: 'payslips' as const, label: 'Payslips' }] : []), { key: 'attendance' as const, label: 'Attendance' }, { key: 'profile' as const, label: 'My details' }]

  return (
    <Modal title={`My HR · ${e.name}`} width={760} expandable onClose={onClose} footer={apply ? <>
      <button className="coa-btn-outline" onClick={() => setApply(null)} disabled={busy}>Back</button>
      <button className="coa-btn-primary" disabled={busy} onClick={() => void submit()}>{busy ? 'Sending…' : 'Send for Approval'}</button>
    </> : <button className="coa-btn-outline" onClick={onClose}>Close</button>}>
      <p className="trv-help" style={{ marginTop: 0 }}>{e.empCode} · {e.designation || '—'}{e.departmentName ? ` · ${e.departmentName}` : ''}{e.managerName ? ` · reports to ${e.managerName}` : ''}</p>
      {apply ? (
        <LeaveForm types={me.leaveTypes} balances={me.balances} value={apply} onChange={setApply} errors={fe.errors}/>
      ) : (<>
        <div style={{ margin: '4px 0 12px' }}><Segmented value={tab} options={tabs} onChange={setTab}/></div>

        {tab === 'leave' && (<>
          <div className="hr-bal-grid">
            {me.balances.filter(b => b.paid).map(b => (
              <div key={b.leaveTypeId} className="hr-bal"><div className="hr-bal-top"><b>{b.name}</b><span>{b.code}</span></div>
                <div className="hr-bal-num">{b.available}<small> days left</small></div><div className="hr-bal-sub">used {b.used}{b.pending ? ` · ${b.pending} pending` : ''}</div></div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '14px 0 8px' }}>
            <b style={{ fontSize: '0.86rem' }}>My requests</b>
            <button className="coa-btn-primary" onClick={() => setApply({ employeeId: '', leaveTypeId: String(me.leaveTypes[0]?.id ?? ''), fromDate: today, toDate: today, halfDay: false, reason: '' })}><Plus size={14}/> Apply for Leave</button>
          </div>
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead><tr><th>Leave</th><th>Dates</th><th style={{ textAlign: 'right' }}>Days</th><th style={{ textAlign: 'center' }}>Status</th><th/></tr></thead>
              <tbody>
                {me.leaves.length === 0 && <tr><td colSpan={5} className="coa-empty-row">No leave yet.</td></tr>}
                {me.leaves.map(l => (
                  <tr key={l.id}><td>{l.typeName}</td><td style={{ fontSize: '0.8rem' }}>{fmtDate(l.fromDate)}{l.toDate !== l.fromDate ? ` – ${fmtDate(l.toDate)}` : ''}{l.halfDay ? ' (½)' : ''}{l.decisionNote && <div style={{ fontSize: '0.72rem', color: '#64748b' }}>“{l.decisionNote}”</div>}</td>
                    <td style={{ textAlign: 'right' }}>{l.days}</td><td style={{ textAlign: 'center' }}><Badge s={l.status}/></td>
                    <td>{l.status === 'Pending' && <button className="coa-btn-outline" style={{ padding: '0.2rem 0.6rem', fontSize: '0.74rem' }} onClick={() => void cancel(l)}>Cancel</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>)}

        {tab === 'payslips' && (
          <div className="coa-table-wrap">
            <table className="coa-table">
              <thead><tr><th>Month</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>Deductions</th><th style={{ textAlign: 'right' }}>Net Pay</th><th style={{ textAlign: 'center' }}>Status</th><th/></tr></thead>
              <tbody>
                {slips.length === 0 && <tr><td colSpan={6} className="coa-empty-row">No payslips yet.</td></tr>}
                {slips.map(s => (
                  <tr key={s.id}><td><b>{s.monthLabel}</b>{s.payDate && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>paid {fmtDate(s.payDate)}</div>}</td>
                    <td style={{ textAlign: 'right' }}>{INR(s.gross)}</td><td style={{ textAlign: 'right', color: '#b91c1c' }}>{INR(s.deductions)}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{INR(s.net)}</td>
                    <td style={{ textAlign: 'center' }}><Badge s={s.status}/></td>
                    <td><button className="coa-btn-edit" title="Download PDF" onClick={() => void downloadFile(`/payroll/me/payslips/${s.id}/pdf`, `Payslip-${s.month}.pdf`).catch(err => onError(errMsg(err, 'Download failed')))}><Download size={13}/></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'attendance' && me.attendance && (<>
          <p className="trv-help">{monthLabel(me.month)} · {me.attendance.payableDays} paid day(s) so far{me.attendance.lopDays ? ` · ${me.attendance.lopDays} loss of pay` : ''}</p>
          <div className="hr-cal">
            {me.attendance.days.map(d => { const st = ATT_STYLE[d.code]; const dt = new Date(`${d.date}T00:00:00`); return (
              <div key={d.date} className="hr-cal-day" style={{ background: st.bg, color: st.fg, opacity: d.date > today ? 0.4 : 1 }} title={`${ATT_LABEL[d.code]}${d.note ? ` — ${d.note}` : ''}`}>
                <b>{dt.getDate()}</b><span>{d.code === '-' ? '' : d.code}</span>
              </div>) })}
          </div>
        </>)}

        {tab === 'profile' && (
          <div className="hr-profile">
            {([['Email', e.email], ['Mobile', e.phone], ['Joined', fmtDate(e.doj)], ['Status', e.status], ['PAN', e.pan], ['UAN', e.uan], ['Bank', `${e.bankName}${e.accountNo ? ` · ${e.accountNo}` : ''}`], ['IFSC', e.ifsc], ['Tax regime', e.taxRegime === 'old' ? 'Old regime' : 'New regime']] as const).map(([k, v]) => (
              <div key={k}><span>{k}</span><b>{v || '—'}</b></div>
            ))}
            <p className="trv-help" style={{ gridColumn: '1 / -1' }}>Something wrong? Ask HR to update your record.</p>
          </div>
        )}
      </>)}
    </Modal>
  )
}
