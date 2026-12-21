/**
 * CRM "Assigned to": a search box over the organisation's active users (type a name, role or email; ↑ ↓ Enter).
 * Stores the user's name, as before — an older name that is not a user any more stays selectable, so editing an
 * old lead never drops it. The list is loaded once per page (server: GET /api/crm/…/assignees).
 */
import { useEffect, useState } from 'react'
import { api } from '../../services/api'
import SearchSelect from '../shared/SearchSelect'

export type Assignee = { id: number; name: string; email: string; role: string }

const cache = new Map<string, Promise<Assignee[]>>()
/** Users to assign to; `scope` picks the page whose permission the request goes under */
export function useAssignees(scope: 'leads' | 'deals' | 'channels' = 'leads'): Assignee[] {
  const path = scope === 'channels' ? '/crm/assignees' : `/crm/${scope}/assignees`
  const [list, setList] = useState<Assignee[]>([])
  useEffect(() => {
    let live = true
    if (!cache.has(path)) cache.set(path, api.get<Assignee[]>(path).catch(() => { cache.delete(path); return [] }))
    void cache.get(path)!.then(l => { if (live) setList(l) })
    return () => { live = false }
  }, [path])
  return list
}

export default function AssigneeSelect({ value, onChange, scope = 'leads', placeholder = 'Search user…', className = 'coa-input', ariaLabel = 'Assigned to' }: {
  value: string; onChange: (name: string) => void; scope?: 'leads' | 'deals' | 'channels'
  placeholder?: string; className?: string; ariaLabel?: string
}) {
  const users = useAssignees(scope)
  const seen = new Set<string>()
  const options = users.filter(u => !seen.has(u.name) && seen.add(u.name))
    .map(u => ({ value: u.name, label: u.name, hint: [u.role, u.email].filter(Boolean).join(' · ') }))
  if (value && !seen.has(value)) options.unshift({ value, label: value, hint: 'not a user' })
  return (
    <SearchSelect value={value} onChange={v => onChange(String(v ?? ''))} options={options}
      emptyLabel={placeholder} placeholder={placeholder} className={className} ariaLabel={ariaLabel}/>
  )
}
