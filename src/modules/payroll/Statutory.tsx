/** Payroll → PF / ESI / PT / TDS: a finalised month's statutory figures, with ECR / CSV downloads */
import { useEffect, useMemo, useState } from 'react'
import { Download, Info } from 'lucide-react'
import { api } from '../../services/api'
import { csvRow } from '../../services/csv'
import { INR, Segmented, errMsg } from '../travel/travelUi'
import { monthLabel } from '../hrm/hrTypes'
import type { Run } from './payTypes'
import { useLatest } from '../../services/useLatest'

type Row = {
  code: string; name: string; pan: string; uan: string; esiNo: string; gross: number; payableDays: number; lopDays: number
  pfWages: number; epsWages: number; pfEmployee: number; eps: number; epfEmployer: number; pfAdmin: number
  esiCovered: boolean; esiWages: number; esiEmployee: number; esiEmployer: number; pt: number; tds: number
}
type View = 'pf' | 'esi' | 'pt' | 'tds'

function save(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}
const csv = (head: string[], rows: (string | number)[][]) => [head, ...rows].map(csvRow).join('\r\n')

export default function Statutory({ onError }: { onError: (m: string) => void }) {
  const [runs, setRuns] = useState<Run[]>([])
  const [runId, setRunId] = useState<number | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [view, setView] = useState<View>('pf')
  useEffect(() => {
    api.get<Run[]>('/payroll/runs').then(r => { const done = r.filter(x => x.status !== 'Draft'); setRuns(done); if (done[0]) setRunId(done[0].id) }).catch(e => onError(errMsg(e, 'Could not load runs')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  useEffect(() => { if (runId) api.get<{ rows: Row[] }>(`/payroll/runs/${runId}/statutory`).then(r => setRows(r.rows)).catch(e => onErrorRef.current(errMsg(e, 'Could not load figures'))) }, [runId, onErrorRef])
  const run = runs.find(r => r.id === runId)
  const sum = (k: keyof Row, list = rows) => list.reduce((s, r) => s + (Number(r[k]) || 0), 0)
  const pfRows = useMemo(() => rows.filter(r => r.pfEmployee > 0), [rows])
  const esiRows = useMemo(() => rows.filter(r => r.esiCovered), [rows])
  const ptRows = useMemo(() => rows.filter(r => r.pt > 0), [rows])
  const tdsRows = useMemo(() => rows.filter(r => r.tds > 0), [rows])

  if (!runs.length) return <div className="hr-note"><Info size={13}/> Statutory figures appear here once a pay run is finalised.</div>
  const m = run?.month ?? ''

  const downloads: Record<View, () => void> = {
    // EPFO ECR 2.0 text file: UAN#~#Name#~#Gross#~#EPF wages#~#EPS wages#~#EDLI wages#~#EE share#~#EPS#~#ER diff#~#NCP days#~#Refund
    pf: () => save(`ECR-${m}.txt`, pfRows.map(r => [r.uan, r.name.toUpperCase(), Math.round(r.gross), r.pfWages, r.epsWages, r.epsWages, r.pfEmployee, r.eps, r.epfEmployer, Math.round(r.lopDays), 0].join('#~#')).join('\n'), 'text/plain;charset=utf-8'),
    esi: () => save(`ESI-${m}.csv`, csv(['IP Number', 'Name', 'Days Paid', 'Wages', 'Employee 0.75%', 'Employer 3.25%', 'Total'], esiRows.map(r => [r.esiNo, r.name, r.payableDays, r.esiWages, r.esiEmployee, r.esiEmployer, r.esiEmployee + r.esiEmployer]))),
    pt: () => save(`ProfessionalTax-${m}.csv`, csv(['Code', 'Name', 'Gross', 'Professional Tax'], ptRows.map(r => [r.code, r.name, r.gross, r.pt]))),
    tds: () => save(`TDS-Salary-${m}.csv`, csv(['Code', 'Name', 'PAN', 'Gross Salary', 'TDS'], tdsRows.map(r => [r.code, r.name, r.pan, r.gross, r.tds]))),
  }
  const missingUan = pfRows.filter(r => !r.uan).map(r => r.name)
  const missingPan = tdsRows.filter(r => !r.pan).map(r => r.name)

  return (<>
    <div className="coa-toolbar" style={{ flexWrap: 'wrap' }}>
      <select className="coa-filter-select" value={runId ?? ''} onChange={e => setRunId(Number(e.target.value))}>{runs.map(r => <option key={r.id} value={r.id}>{monthLabel(r.month)}</option>)}</select>
      <Segmented value={view} onChange={setView} options={[{ key: 'pf', label: 'PF', count: pfRows.length }, { key: 'esi', label: 'ESI', count: esiRows.length }, { key: 'pt', label: 'Professional Tax', count: ptRows.length }, { key: 'tds', label: 'TDS', count: tdsRows.length }]}/>
      <span style={{ flex: 1 }}/>
      <button className="coa-btn-primary" onClick={downloads[view]}><Download size={14}/> {view === 'pf' ? 'ECR File (.txt)' : 'Download CSV'}</button>
    </div>

    <div className="pr-sum">
      {view === 'pf' && <><div><span>Employee share (12%)</span><b>{INR(sum('pfEmployee', pfRows))}</b></div><div><span>Employer EPS (8.33%)</span><b>{INR(sum('eps', pfRows))}</b></div><div><span>Employer EPF (3.67%)</span><b>{INR(sum('epfEmployer', pfRows))}</b></div><div><span>Admin + EDLI</span><b>{INR(sum('pfAdmin', pfRows))}</b></div><div className="main"><span>Total PF to pay</span><b>{INR(sum('pfEmployee', pfRows) + sum('eps', pfRows) + sum('epfEmployer', pfRows) + sum('pfAdmin', pfRows))}</b></div></>}
      {view === 'esi' && <><div><span>ESI wages</span><b>{INR(sum('esiWages', esiRows))}</b></div><div><span>Employee (0.75%)</span><b>{INR(sum('esiEmployee', esiRows))}</b></div><div><span>Employer (3.25%)</span><b>{INR(sum('esiEmployer', esiRows))}</b></div><div className="main"><span>Total ESI to pay</span><b>{INR(sum('esiEmployee', esiRows) + sum('esiEmployer', esiRows))}</b></div></>}
      {view === 'pt' && <><div><span>Employees</span><b>{ptRows.length}</b></div><div className="main"><span>Professional Tax to pay</span><b>{INR(sum('pt', ptRows))}</b></div></>}
      {view === 'tds' && <><div><span>Employees with TDS</span><b>{tdsRows.length}</b></div><div className="main"><span>TDS to deposit (challan 281)</span><b>{INR(sum('tds', tdsRows))}</b></div></>}
    </div>
    {view === 'pf' && missingUan.length > 0 && <div className="hr-note warn"><Info size={13}/> No UAN for {missingUan.join(', ')} — add it in HRMS before uploading the ECR.</div>}
    {view === 'tds' && missingPan.length > 0 && <div className="hr-note warn"><Info size={13}/> No PAN for {missingPan.join(', ')} — without PAN, TDS is due at 20% (section 206AA).</div>}

    <div className="coa-table-wrap">
      <table className="coa-table">
        {view === 'pf' && <><thead><tr><th>Employee</th><th>UAN</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>EPF Wages</th><th style={{ textAlign: 'right' }}>EPS Wages</th><th style={{ textAlign: 'right' }}>Employee</th><th style={{ textAlign: 'right' }}>EPS</th><th style={{ textAlign: 'right' }}>EPF (ER)</th><th style={{ textAlign: 'right' }}>NCP Days</th></tr></thead>
          <tbody>{pfRows.map(r => <tr key={r.code}><td>{r.name}<div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{r.code}</div></td><td style={{ fontSize: '0.8rem', color: r.uan ? undefined : '#b45309' }}>{r.uan || 'missing'}</td><td style={{ textAlign: 'right' }}>{INR(r.gross)}</td><td style={{ textAlign: 'right' }}>{INR(r.pfWages)}</td><td style={{ textAlign: 'right' }}>{INR(r.epsWages)}</td><td style={{ textAlign: 'right' }}>{INR(r.pfEmployee)}</td><td style={{ textAlign: 'right' }}>{INR(r.eps)}</td><td style={{ textAlign: 'right' }}>{INR(r.epfEmployer)}</td><td style={{ textAlign: 'right' }}>{r.lopDays}</td></tr>)}</tbody></>}
        {view === 'esi' && <><thead><tr><th>Employee</th><th>IP Number</th><th style={{ textAlign: 'right' }}>Days Paid</th><th style={{ textAlign: 'right' }}>Wages</th><th style={{ textAlign: 'right' }}>Employee</th><th style={{ textAlign: 'right' }}>Employer</th></tr></thead>
          <tbody>{esiRows.length === 0 && <tr><td colSpan={6} className="coa-empty-row">No one was covered by ESI this month.</td></tr>}{esiRows.map(r => <tr key={r.code}><td>{r.name}</td><td style={{ fontSize: '0.8rem' }}>{r.esiNo || '—'}</td><td style={{ textAlign: 'right' }}>{r.payableDays}</td><td style={{ textAlign: 'right' }}>{INR(r.esiWages)}</td><td style={{ textAlign: 'right' }}>{INR(r.esiEmployee)}</td><td style={{ textAlign: 'right' }}>{INR(r.esiEmployer)}</td></tr>)}</tbody></>}
        {view === 'pt' && <><thead><tr><th>Employee</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>Professional Tax</th></tr></thead>
          <tbody>{ptRows.map(r => <tr key={r.code}><td>{r.name}</td><td style={{ textAlign: 'right' }}>{INR(r.gross)}</td><td style={{ textAlign: 'right' }}>{INR(r.pt)}</td></tr>)}</tbody></>}
        {view === 'tds' && <><thead><tr><th>Employee</th><th>PAN</th><th style={{ textAlign: 'right' }}>Gross</th><th style={{ textAlign: 'right' }}>TDS</th></tr></thead>
          <tbody>{tdsRows.length === 0 && <tr><td colSpan={4} className="coa-empty-row">No TDS this month.</td></tr>}{tdsRows.map(r => <tr key={r.code}><td>{r.name}</td><td style={{ fontSize: '0.8rem', color: r.pan ? undefined : '#b45309' }}>{r.pan || 'missing'}</td><td style={{ textAlign: 'right' }}>{INR(r.gross)}</td><td style={{ textAlign: 'right' }}>{INR(r.tds)}</td></tr>)}</tbody></>}
      </table>
    </div>
  </>)
}
