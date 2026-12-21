import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { api, getWorkingBranch, setWorkingBranch } from '../../services/api'
import { loadBranchScope, type BranchScopeInfo } from '../../services/branchScope'
import type { Branch } from '../../types'

/**
 * Top-bar branch indicator.
 *   Admins      pick the branch they work in ("All branches" = see every branch; new records
 *               then go to their own branch). Switching reloads so every list follows it.
 *   Branch users see their branch — the server only ever shows them that branch's records.
 */
type BranchChoice =
  | { mode: 'none' }
  | { mode: 'fixed'; code: string }
  | { mode: 'pick'; value: string; branches: Branch[]; change: (code: string) => void }

function useBranchChoice(): BranchChoice {
  const [scope, setScope] = useState<BranchScopeInfo | null>(null)
  const [branches, setBranches] = useState<Branch[]>([])
  useEffect(() => {
    void loadBranchScope().then(s => {
      setScope(s)
      if (s.allBranches) api.get<Branch[]>('/branches').then(setBranches).catch(() => {})
    })
  }, [])
  if (!scope) return { mode: 'none' }
  if (!scope.allBranches) return scope.branchCode ? { mode: 'fixed', code: scope.branchCode } : { mode: 'none' }
  const active = branches.filter(b => b.status === 'Active' || b.code === getWorkingBranch())
  if (active.length < 2 && !getWorkingBranch()) return { mode: 'none' }   // one branch: nothing to switch
  return { mode: 'pick', value: getWorkingBranch(), branches: active, change: code => { setWorkingBranch(code); window.location.reload() } }
}

export default function BranchSwitcher() {
  const b = useBranchChoice()
  if (b.mode === 'none') return null
  if (b.mode === 'fixed') return (
    <div className="topbar-fy-wrap" title="You work in this branch — you see its records only">
      <span className="topbar-fy-label">Branch</span>
      <span className="topbar-fy-value">{b.code}</span>
    </div>
  )
  return (
    <div className="topbar-fy-wrap topbar-branch" title="Branch you are working in — limits what you see and where new records go">
      <span className="topbar-fy-label">Branch</span>
      <select className="topbar-fy-select" value={b.value} onChange={e => b.change(e.target.value)} aria-label="Branch">
        <option value="">All branches</option>
        {b.branches.map(x => <option key={x.code} value={x.code}>{x.code}{x.isMain ? ' (Main)' : ''}</option>)}
      </select>
    </div>
  )
}

/**
 * Phones: branch and financial year in one small two-line chip ("HQ" over "FY 26-27");
 * a tap opens a card with both pickers at full size — the header stays one calm row with the logo on it.
 */
export function PhoneContextChip({ fiscalYear, fyOptions, canChangeFy, onFyChange }: {
  fiscalYear: string; fyOptions: string[]; canChangeFy: boolean; onFyChange: (fy: string) => void
}) {
  const b = useBranchChoice()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  const shortFy = fiscalYear.replace(/^20(\d\d)/, '$1')
  const branchText = b.mode === 'fixed' ? b.code : b.mode === 'pick' ? (b.value || 'All') : ''
  const branchName = b.mode === 'pick' && b.value ? b.branches.find(x => x.code === b.value)?.name : ''
  return (
    <div className="tb-ctx" ref={ref}>
      <button type="button" className={`tb-ctx-btn${open ? ' open' : ''}`} aria-expanded={open} aria-haspopup="dialog"
        aria-label={`${branchText ? `Branch ${branchText}, ` : ''}financial year ${fiscalYear}`} onClick={() => setOpen(o => !o)}>
        <span className="tb-ctx-text">
          {branchText ? <><b>{branchText}</b><small>FY {shortFy}</small></> : <><small>FY</small><b>{shortFy}</b></>}
        </span>
        <ChevronDown size={13} className="tb-ctx-chev"/>
      </button>
      {open && (
        <div className="tb-ctx-card" role="dialog" aria-label="Branch and financial year">
          {b.mode !== 'none' && (
            <label className="tb-ctx-field">
              <span>Branch</span>
              {b.mode === 'pick' ? (
                <select value={b.value} onChange={e => b.change(e.target.value)} aria-label="Branch">
                  <option value="">All branches</option>
                  {b.branches.map(x => <option key={x.code} value={x.code}>{x.code} — {x.name}{x.isMain ? ' (Main)' : ''}</option>)}
                </select>
              ) : <b className="tb-ctx-fixed">{b.code}</b>}
              <small>{b.mode === 'pick'
                ? (branchName ? `You see ${branchName} only` : 'You see every branch')
                : 'You see this branch’s records only'}</small>
            </label>
          )}
          <label className="tb-ctx-field">
            <span>Financial year</span>
            {canChangeFy ? (
              <select value={fiscalYear} onChange={e => { onFyChange(e.target.value); setOpen(false) }} aria-label="Financial year">
                {fyOptions.map(fy => <option key={fy} value={fy}>{fy}</option>)}
              </select>
            ) : <b className="tb-ctx-fixed">{fiscalYear}</b>}
          </label>
        </div>
      )}
    </div>
  )
}
