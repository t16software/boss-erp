import { useEffect, useState } from 'react'
import { api, getWorkingBranch, setWorkingBranch } from '../../services/api'
import { loadBranchScope, type BranchScopeInfo } from '../../services/branchScope'
import type { Branch } from '../../types'

/**
 * Top-bar branch indicator.
 *   Admins      pick the branch they work in ("All branches" = see every branch; new records
 *               then go to their own branch). Switching reloads so every list follows it.
 *   Branch users see their branch — the server only ever shows them that branch's records.
 */
export default function BranchSwitcher() {
  const [scope, setScope] = useState<BranchScopeInfo | null>(null)
  const [branches, setBranches] = useState<Branch[]>([])

  useEffect(() => {
    void loadBranchScope().then(s => {
      setScope(s)
      if (s.allBranches) api.get<Branch[]>('/branches').then(setBranches).catch(() => {})
    })
  }, [])

  if (!scope) return null
  if (!scope.allBranches) {
    return scope.branchCode ? (
      <div className="topbar-fy-wrap" title="You work in this branch — you see its records only">
        <span className="topbar-fy-label">Branch</span>
        <span className="topbar-fy-value">{scope.branchCode}</span>
      </div>
    ) : null
  }

  const active = branches.filter(b => b.status === 'Active' || b.code === getWorkingBranch())
  if (active.length < 2 && !getWorkingBranch()) return null   // one branch: nothing to switch
  const change = (code: string) => {
    setWorkingBranch(code)
    window.location.reload()
  }
  return (
    <div className="topbar-fy-wrap" title="Branch you are working in — limits what you see and where new records go">
      <span className="topbar-fy-label">Branch</span>
      <select className="topbar-fy-select" value={getWorkingBranch()} onChange={e => change(e.target.value)}>
        <option value="">All branches</option>
        {active.map(b => <option key={b.code} value={b.code}>{b.code}{b.isMain ? ' (Main)' : ''}</option>)}
      </select>
    </div>
  )
}
