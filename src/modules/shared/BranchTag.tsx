/**
 * Which branch a record belongs to, for the people who see every branch (Admins / Super Admin).
 * Shown next to a record's number or code in lists — customers, vendors, products, sales and
 * purchase documents, POS bills. Branch users only ever see their own branch, so they don't get it.
 *
 *   <BranchTag code={row.branchCode}/>
 */
import { useEffect, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { api } from '../../services/api'
import { loadBranchScope, branchScope } from '../../services/branchScope'

type BranchRow = { code: string; name: string; isMain?: boolean }
let names: Promise<Map<string, BranchRow>> | null = null
const loadNames = () => {
  names ??= api.get<BranchRow[]>('/branches')
    .then(list => new Map((Array.isArray(list) ? list : []).map(b => [b.code, b])))
    .catch(() => { names = null; return new Map<string, BranchRow>() })
  return names
}

/** Whether this user sees branch tags (works across branches), and the branch names for their tooltip */
export function useBranchTags(always = false) {
  const [show, setShow] = useState(() => always || branchScope().allBranches)
  const [map, setMap] = useState<Map<string, BranchRow>>(new Map())
  useEffect(() => {
    let live = true
    void loadBranchScope().then(s => {
      if (!live) return
      setShow(always || s.allBranches)
      if (always || s.allBranches) void loadNames().then(m => { if (live) setMap(m) })
    })
    return () => { live = false }
  }, [always])
  return { show, map }
}

/**
 * `always`: shown to everyone — where the branch is the record's data (a user's branch, a ledger
 * entry, an asset's place, a document's details) rather than a hint for cross-branch users.
 */
export default function BranchTag({ code, always = false }: { code?: string | null; always?: boolean }) {
  const { show, map } = useBranchTags(always)
  if (!show || !code) return null
  const b = map.get(code)
  return (
    <span className="branch-tag" title={`Branch: ${b ? `${b.name} (${code})` : code}${b?.isMain ? ' — main branch' : ''}`}>
      <GitBranch size={9}/>{code}
    </span>
  )
}

/** Branch of any record from the API (branchCode, or branch_code on raw rows) */
export const branchOf = (r: unknown): string | undefined => {
  const o = r as { branchCode?: string | null; branch_code?: string | null }
  return o?.branchCode ?? o?.branch_code ?? undefined
}
