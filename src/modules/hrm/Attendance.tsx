/** HRMS → Attendance: monthly register. Click a day to change it; mark one day for many people at once. */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Lock, Search, CheckCheck } from 'lucide-react'
import { api } from '../../services/api'
import { errMsg } from '../travel/travelUi'
import { ATT_LABEL, ATT_STYLE, WEEKDAYS, monthLabel, shiftMonth, thisMonth, type AttCode, type DayCell } from './hrTypes'
import { usePagedRows } from '../shared/tableUtils'

type Row = { id: number; empCode: string; name: string; designation: string; departmentName: string | null; days: DayCell[]; counts: Record<string, number>; lopDays: number; payableDays: number }
const CODES: AttCode[] = ['P', 'A', 'HD', 'L', 'LOP', 'H', 'WO']
const MARKABLE: AttCode[] = ['P', 'A', 'HD', 'LOP', 'H', 'WO']   // paid leave comes from approved leave requests

export default function Attendance({ canWrite, onSuccess, onError }: { canWrite: boolean; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [month, setMonth] = useState(thisMonth())
  const [rows, setRows] = useState<Row[]>([])
  const [locked, setLocked] = useState(false)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [pick, setPick] = useState<{ row: Row; cell: DayCell; x: number; y: number } | null>(null)
  const [bulk, setBulk] = useState({ date: new Date().toISOString().slice(0, 10), status: 'P' as AttCode | '' })

  const load = (m = month) => {
    setLoading(true)
    return api.get<{ employees: Row[]; locked: boolean }>(`/hrm/attendance?month=${m}`)
      .then(r => { setRows(r.employees); setLocked(r.locked) }).catch(e => onError(errMsg(e, 'Could not load attendance'))).finally(() => setLoading(false))
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(month); if (bulk.date.slice(0, 7) !== month) setBulk(b => ({ ...b, date: `${month}-01` })) }, [month])

  const list = useMemo(() => { const q = search.trim().toLowerCase(); return rows.filter(r => !q || r.name.toLowerCase().includes(q) || r.empCode.toLowerCase().includes(q)) }, [rows, search])
  const days = rows[0]?.days ?? []
  const editable = canWrite && !locked

  const setDay = async (row: Row, cell: DayCell, status: AttCode | null) => {
    setPick(null)
    try { await api.put('/hrm/attendance', { employeeId: row.id, date: cell.date, status }); await load() } catch (e) { onError(errMsg(e, 'Could not update')) }
  }
  const applyBulk = async () => {
    if (!list.length) return
    try {
      const r = await api.post<{ done: number; skipped: number }>('/hrm/attendance/bulk', { date: bulk.date, status: bulk.status || null, employeeIds: list.map(x => x.id) })
      await load(); onSuccess(`${ATT_LABEL[bulk.status] ?? 'Cleared'} marked for ${r.done} employee(s)${r.skipped ? ` · ${r.skipped} skipped (on leave or not employed that day)` : ''}`)
    } catch (e) { onError(errMsg(e, 'Could not mark attendance')) }
  }

  const { paged, pager } = usePagedRows(list, 'record')

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <div className="hr-month">
        <button className="coa-btn-edit" onClick={() => setMonth(shiftMonth(month, -1))} title="Previous month"><ChevronLeft size={14}/></button>
        <b>{monthLabel(month)}</b>
        <button className="coa-btn-edit" onClick={() => setMonth(shiftMonth(month, 1))} title="Next month" disabled={month >= shiftMonth(thisMonth(), 1)}><ChevronRight size={14}/></button>
      </div>
      <div className="coa-search-wrap" style={{ flex: '1 1 160px', minWidth: 140 }}>
        <Search size={14} className="coa-search-icon"/><input maxLength={100} className="coa-search" placeholder="Search employee…" value={search} onChange={e => setSearch(e.target.value)}/>
      </div>
      {editable && (
        <div className="hr-bulk">
          <span>Mark</span>
          <input type="date" value={bulk.date} min={`${month}-01`} max={days.at(-1)?.date} onChange={e => setBulk({ ...bulk, date: e.target.value })}/>
          <select value={bulk.status} onChange={e => setBulk({ ...bulk, status: e.target.value as AttCode | '' })}>{MARKABLE.map(c => <option key={c} value={c}>{ATT_LABEL[c]}</option>)}<option value="">Clear (back to default)</option></select>
          <button className="coa-btn-primary" onClick={() => void applyBulk()}><CheckCheck size={14}/> For {search ? `${list.length} shown` : 'everyone'}</button>
        </div>
      )}
    </div>
    {locked && <div className="hr-note"><Lock size={13}/> Payroll for {monthLabel(month)} is finalised, so its attendance is locked. Reopen the pay run to change it.</div>}
    <div className="hr-legend">{CODES.map(c => <span key={c}><i style={{ background: ATT_STYLE[c].bg, color: ATT_STYLE[c].fg }}>{c}</i>{ATT_LABEL[c]}</span>)}<span className="hr-legend-note">Faded = not marked yet (counts as shown)</span></div>

    <div className="coa-table-wrap hr-att-wrap">
      <table className="coa-table hr-att">
        <thead>
          <tr>
            <th className="hr-att-name">Employee</th>
            {days.map(d => { const dt = new Date(`${d.date}T00:00:00`); return <th key={d.date} className={dt.getDay() === 0 ? 'sun' : ''}><div>{dt.getDate()}</div><small>{WEEKDAYS[dt.getDay()][0]}</small></th> })}
            <th title="Present">P</th><th title="Absent + unpaid leave + half days">LOP</th><th title="Paid leave">L</th><th title="Days paid">Paid</th>
          </tr>
        </thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={days.length + 5} className="coa-empty-row">{loading ? 'Loading…' : 'No employees in this month.'}</td></tr>}
          {paged.map(r => (
            <tr key={r.id}>
              <td className="hr-att-name"><b>{r.name}</b><small>{r.empCode}{r.designation ? ` · ${r.designation}` : ''}</small></td>
              {r.days.map(c => {
                const st = ATT_STYLE[c.code]
                const canClick = editable && c.code !== '-'
                return (
                  <td key={c.date} className="hr-att-cell">
                    <button type="button" disabled={!canClick} title={`${ATT_LABEL[c.code]}${c.note ? ` — ${c.note}` : ''}${c.marked ? '' : c.code === '-' ? '' : ' (not marked)'}`}
                      style={{ background: st.bg, color: st.fg, opacity: c.marked || c.code === '-' ? 1 : 0.55 }}
                      onClick={e => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPick({ row: r, cell: c, x: b.left, y: b.bottom }) }}>
                      {c.code === '-' ? '' : c.code}
                    </button>
                  </td>
                )
              })}
              <td className="hr-att-sum">{r.counts.P ?? 0}</td>
              <td className="hr-att-sum" style={{ color: r.lopDays ? '#b91c1c' : undefined }}>{r.lopDays}</td>
              <td className="hr-att-sum">{r.counts.L ?? 0}</td>
              <td className="hr-att-sum"><b>{r.payableDays}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pager}

    {pick && (
      <>
        <div className="hr-pick-back" onClick={() => setPick(null)}/>
        <div className="hr-pick" style={{ left: Math.min(pick.x, window.innerWidth - 200), top: Math.min(pick.y + 4, window.innerHeight - 290) }}>
          <div className="hr-pick-head">{pick.row.name} · {new Date(`${pick.cell.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</div>
          {MARKABLE.map(c => (
            <button key={c} type="button" className={pick.cell.marked && pick.cell.code === c ? 'on' : ''} onClick={() => void setDay(pick.row, pick.cell, c)}>
              <i style={{ background: ATT_STYLE[c].bg, color: ATT_STYLE[c].fg }}>{c}</i>{ATT_LABEL[c]}
            </button>
          ))}
          {pick.cell.marked && <button type="button" onClick={() => void setDay(pick.row, pick.cell, null)}><i>↺</i>Clear (default)</button>}
          <p>Paid leave is added by approving a leave request.</p>
        </div>
      </>
    )}
  </>)
}
