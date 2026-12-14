/**
 * Branch scope of the signed-in user (see server migration 0079).
 *
 *   Branch users  see and create records of their own branch only — the server enforces it.
 *   Admins        work across branches; the top-bar switcher picks a working branch
 *                 (api.ts sends it as X-Branch) or "All branches".
 *
 * Loaded once at start-up by the top-bar BranchSwitcher; forms read it synchronously.
 */
import { api, getWorkingBranch } from './api'

export type BranchScopeInfo = {
  /** The user's own branch */
  branchCode: string
  /** Branch this session is limited to ('' = all branches) */
  branchScope: string
  /** May work across branches (Admin / Super Admin) */
  allBranches: boolean
  /** Active branches in the organisation */
  branchCount?: number
  /** The organisation's main branch */
  mainBranch?: string
}

let scope: BranchScopeInfo = { branchCode: '', branchScope: '', allBranches: false }
let loading: Promise<BranchScopeInfo> | null = null

export function loadBranchScope(): Promise<BranchScopeInfo> {
  loading ??= api.get<BranchScopeInfo>('/users/me/scope')
    .then(s => (scope = s))
    .catch(() => { loading = null; return scope })
  return loading
}

export const branchScope = (): BranchScopeInfo => scope

/**
 * Branch fields are shown only when the organisation has more than one active branch;
 * otherwise records simply go to the main branch (defaultBranch / server stamping).
 */
export const multiBranch = (): boolean => (scope.branchCount ?? 0) > 1

/** Only admins may put a record in a branch other than their own */
export const canPickBranch = (): boolean => scope.allBranches

/** Branch a new record starts in: the working branch, else the user's own, else the main branch */
export function defaultBranch(branches: { code: string; isMain?: boolean; status?: string }[] = []): string {
  return getWorkingBranch() || scope.branchScope || scope.branchCode || scope.mainBranch
    || branches.find(b => b.isMain)?.code || branches[0]?.code || ''
}

/** Re-read the scope after branches change (a branch added / deactivated changes multiBranch()) */
export function reloadBranchScope(): Promise<BranchScopeInfo> {
  loading = null
  return loadBranchScope()
}
