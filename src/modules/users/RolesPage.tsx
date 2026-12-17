/**
 * Business Control → Roles & Permissions.
 *
 * Built-in roles (Admin, Finance Manager, Branch Accountant, Auditor) and the organisation's own
 * roles for its teams (sales, production, accounts, QA, packing …). Each role is set page by page:
 * No access · Read only · Semi control · Full control · Custom — with each page's own events
 * (approve, payment, cancel, print, email, release, close shift …). Team templates and "copy from"
 * give a starting point. The server enforces it (server/lib/permissions.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, X, ShieldCheck, Lock, Search, Monitor, Copy, Sparkles } from 'lucide-react'
import type { Permission, RoleRecord } from '../../types'
import { api } from '../../services/api'
import {
  LEVELS, eventsForLevel, grantsOf, levelOf, toPermissions, templateGrants, TEMPLATES,
  type CatalogModule, type CatalogPage, type Grants, type Level,
} from '../../services/rolePermissions'

const FIXED = ['Super Admin', 'Admin', 'Finance Manager', 'Branch Accountant', 'Auditor']
const DESCRIPTIONS: Record<string, string> = {
  'Super Admin': 'Platform owner — full access everywhere',
  Admin: 'Organisation owner — full access to every page and to Business Control',
  'Finance Manager': 'Accounts, sales and purchases',
  'Branch Accountant': 'Day-to-day entries for their branch',
  Auditor: 'Reviews records',
}
const GROUP_ORDER = ['General', 'Sales', 'Purchases', 'Inventory & production', 'Finance', 'People', 'Operations', 'Support', 'Communication']

type Props = {
  canManage: boolean
  currentUserRole?: string
  roleRecords?: RoleRecord[]
  onRolesUpdate?: (roles: RoleRecord[]) => void
  /** Modules switched on for the organisation (the editor lists only these) */
  visibleModules?: string[]
}
type Draft = { id: number | null; name: string; description: string; builtIn: boolean; grants: Grants; original: string[] }

export default function RolesPage({ canManage, currentUserRole, roleRecords = [], onRolesUpdate, visibleModules }: Props) {
  const isSuperAdmin = currentUserRole === 'Super Admin'
  const [catalog, setCatalog] = useState<CatalogModule[]>([])
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [activeModule, setActiveModule] = useState('')
  const [pageQuery, setPageQuery] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState<RoleRecord | null>(null)

  useEffect(() => {
    if (!canManage) return
    api.get<CatalogModule[]>('/roles/catalog')
      .then(list => {
        const shown = visibleModules ? list.filter(m => visibleModules.includes(m.key)) : list
        setCatalog(shown.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)))
      })
      .catch(() => {})
  }, [canManage, visibleModules])
  const allPages = useMemo(() => catalog.flatMap(m => m.pages.map(p => ({ p, m }))), [catalog])

  const roles = useMemo(() => {
    const byName = new Map(roleRecords.map(r => [r.name, r]))
    const fixed = FIXED.filter(n => isSuperAdmin || n !== 'Super Admin').map(n => byName.get(n) ?? {
      id: 0, name: n, description: DESCRIPTIONS[n] ?? '', permissions: [] as Permission[], isCustom: false, tenantId: 0, createdAt: '',
    })
    const custom = roleRecords.filter(r => !FIXED.includes(r.name)).sort((a, b) => a.name.localeCompare(b.name))
    const q = search.trim().toLowerCase()
    return [...fixed, ...custom].filter(r => !q || r.name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q))
  }, [roleRecords, isSuperAdmin, search])

  /** "14 pages · 4 full, 6 semi, 4 read only" */
  const summary = (r: RoleRecord) => {
    if (r.name === 'Admin' || r.name === 'Super Admin') return 'Full control of every page'
    if (!catalog.length) return ''
    const g = grantsOf(r.permissions as string[], catalog)
    const counts: Partial<Record<Level, number>> = {}
    for (const { p } of allPages) { const l = levelOf(p, g.get(p.key)); if (l !== 'none') counts[l] = (counts[l] ?? 0) + 1 }
    const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0)
    if (!total) return 'No page access yet'
    const parts = (['full', 'semi', 'read', 'custom'] as const).filter(l => counts[l]).map(l => `${counts[l]} ${LEVELS.find(x => x.key === l)!.label.toLowerCase()}`)
    return `${total} page${total === 1 ? '' : 's'} · ${parts.join(', ')}`
  }

  const open = (d: Draft) => { setError(''); setPageQuery(''); setActiveModule(catalog[0]?.key ?? ''); setDraft(d) }
  const openNew = () => open({ id: null, name: '', description: '', builtIn: false, grants: new Map(), original: [] })
  const openEdit = (r: RoleRecord) => open({ id: r.id || null, name: r.name, description: r.description ?? '', builtIn: FIXED.includes(r.name), grants: grantsOf(r.permissions as string[], catalog), original: r.permissions as string[] })

  const setPage = (page: CatalogPage, events: string[]) => setDraft(d => {
    if (!d) return d
    const g = new Map(d.grants)
    const set = new Set(events)
    if (set.size) set.add('view')   // every event needs to see the page
    g.set(page.key, set)
    return { ...d, grants: g }
  })
  const toggle = (page: CatalogPage, ev: string) => {
    const cur = new Set(draft?.grants.get(page.key) ?? [])
    if (cur.has(ev)) { if (ev === 'view') cur.clear(); else cur.delete(ev) } else cur.add(ev)
    setPage(page, [...cur])
  }
  const setModule = (mod: CatalogModule, level: Level) => { if (level !== 'custom') for (const p of mod.pages) setPage(p, eventsForLevel(p, level)) }
  const setEverything = (level: Level) => { for (const m of catalog) setModule(m, level) }
  const applyTemplate = (key: string) => setDraft(d => d && { ...d, grants: templateGrants(key, catalog), description: d.description || (TEMPLATES.find(t => t.key === key)?.hint ?? '') })
  const copyFrom = (name: string) => { const r = roleRecords.find(x => x.name === name); if (r) setDraft(d => d && { ...d, grants: grantsOf(r.permissions as string[], catalog) }) }

  /** A module's state for the side list: level if all pages agree, else "Mixed", and how many pages are open */
  const moduleState = (mod: CatalogModule) => {
    const levels = mod.pages.map(p => levelOf(p, draft?.grants.get(p.key)))
    const on = levels.filter(l => l !== 'none').length
    const same = levels.every(l => l === levels[0]) ? levels[0] : null
    return { on, label: same ? LEVELS.find(l => l.key === same)!.label : 'Mixed', level: same ?? 'custom' as Level }
  }

  const save = async () => {
    if (!draft || saving) return
    const name = draft.name.trim()
    if (!name) { setError('Give the role a name.'); return }
    const permissions = toPermissions(draft.grants, draft.original, catalog)
    if (!permissions.some(p => p.endsWith('.view'))) { setError('Give the role access to at least one page.'); return }
    setSaving(true); setError('')
    try {
      const saved = draft.id
        ? await api.put<RoleRecord>(`/roles/${draft.id}`, { ...(draft.builtIn ? {} : { name }), description: draft.description, permissions })
        : await api.post<RoleRecord>('/roles', { name, description: draft.description, permissions })
      const before = roleRecords.find(r => r.id === draft.id)
      onRolesUpdate?.([...roleRecords.filter(r => r.id !== saved.id && r.name !== saved.name && r.name !== before?.name), saved])
      setNotice(`Role "${saved.name}" saved — its users get the new access when they next open or refresh the app.`)
      setDraft(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the role') }
    finally { setSaving(false) }
  }

  const remove = async () => {
    if (!removing) return
    try {
      await api.delete(`/roles/${removing.id}`)
      onRolesUpdate?.(roleRecords.filter(r => r.id !== removing.id))
      setNotice(`Role "${removing.name}" deleted.`); setError('')
    } catch (e) { setNotice(''); setError(e instanceof Error ? e.message : 'Could not delete the role') }
    finally { setRemoving(null) }
  }

  if (!canManage) return <div className="coa-page"><p className="notice">You need permission to manage roles to open this page.</p></div>

  // Pages shown on the right: the chosen module's, or every page matching the search
  const q = pageQuery.trim().toLowerCase()
  const shownModules = q
    ? catalog.map(m => ({ ...m, pages: m.pages.filter(p => `${m.label} ${p.label}`.toLowerCase().includes(q)) })).filter(m => m.pages.length)
    : catalog.filter(m => m.key === activeModule)

  return (
    <div className="coa-page">
      <div className="coa-toolbar">
        <div className="coa-search-wrap">
          <Search size={14} className="coa-search-icon"/>
          <input maxLength={100} className="coa-search" placeholder="Search roles…" value={search} onChange={e => setSearch(e.target.value)}/>
        </div>
        <button className="coa-btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }} onClick={openNew} disabled={!catalog.length}><Plus size={14}/> New Role</button>
      </div>
      <p className="rp-intro">
        Create a role for each team — sales, production, accounts, QA, packing… — and decide, page by page, what it can see and do:
        <b> Read only</b>, <b>Semi control</b>, <b>Full control</b>, or <b>Custom</b> events such as approve, record payment, cancel, print or email.
        The server enforces it. Give people a role in <b>Users</b>.
      </p>
      {notice && !draft && <p className="rp-notice">{notice}</p>}
      {error && !draft && <p className="notice" style={{ color: '#b91c1c' }}>{error}</p>}

      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead><tr><th>Role</th><th>Access</th><th style={{ width: 110 }}>Actions</th></tr></thead>
          <tbody>
            {roles.map(r => {
              const locked = r.name === 'Admin' || r.name === 'Super Admin'
              const custom = !FIXED.includes(r.name)
              return (
                <tr key={r.name}>
                  <td>
                    <div className="rp-role">
                      <span className={`badge ${custom ? 'badge-warn' : 'badge-info'}`}>{r.name}</span>
                      <span className="rp-kind">{custom ? 'Custom' : 'Built-in'}</span>
                    </div>
                    {(r.description || DESCRIPTIONS[r.name]) && <div className="rp-desc">{r.description || DESCRIPTIONS[r.name]}</div>}
                  </td>
                  <td className="rp-summary">{summary(r)}</td>
                  <td>
                    {locked ? <span className="rp-fixed"><Lock size={12}/> Fixed</span> : (
                      <div style={{ display: 'flex', gap: '0.35rem' }}>
                        <button className="coa-btn-edit" title="Edit permissions" onClick={() => openEdit(r)} disabled={!catalog.length}><Pencil size={13}/></button>
                        {custom && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete role" onClick={() => setRemoving(r)}><Trash2 size={13}/></button>}
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {draft && (
        <div className="coa-modal-overlay rp-overlay">
          <div className="coa-modal rp-modal" role="dialog" aria-modal="true" aria-label="Role permissions" onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span className="coa-form-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={15}/> {draft.id ? `Edit role — ${draft.name}` : 'New role'}
              </span>
              <button className="coa-modal-close" onClick={() => setDraft(null)} aria-label="Close"><X size={16}/></button>
            </div>

            <div className="rp-body">
              {error && <p className="notice" style={{ color: '#b91c1c', margin: 0 }}>{error}</p>}
              <div className="rp-head">
                <label className="coa-label"><span className="rp-lbl">Role name <span className="req">*</span></span>
                  <input className="coa-input" maxLength={40} value={draft.name} disabled={draft.builtIn} placeholder="e.g. Packing Team"
                    onChange={e => setDraft(d => d && { ...d, name: e.target.value })}/>
                </label>
                <label className="coa-label"><span className="rp-lbl">Description</span>
                  <input className="coa-input" maxLength={300} value={draft.description} placeholder="What this role is for"
                    onChange={e => setDraft(d => d && { ...d, description: e.target.value })}/>
                </label>
                <label className="coa-label"><span className="rp-lbl"><Sparkles size={12}/> Team template</span>
                  <select className="coa-input" value="" onChange={e => { if (e.target.value) applyTemplate(e.target.value) }}>
                    <option value="">Choose a template…</option>
                    {TEMPLATES.map(t => <option key={t.key} value={t.key} title={t.hint}>{t.label}</option>)}
                  </select>
                </label>
                <label className="coa-label"><span className="rp-lbl"><Copy size={12}/> Copy from role</span>
                  <select className="coa-input" value="" onChange={e => { if (e.target.value) copyFrom(e.target.value) }}>
                    <option value="">Choose a role…</option>
                    {roleRecords.filter(r => r.name !== draft.name && r.name !== 'Admin' && r.name !== 'Super Admin').map(r => <option key={r.id} value={r.name}>{r.name}</option>)}
                  </select>
                </label>
              </div>

              <div className="rp-bulk">
                <span>Every page:</span>
                {LEVELS.filter(l => l.key !== 'custom').map(l => (
                  <button key={l.key} type="button" className="coa-btn-outline" title={l.hint} onClick={() => setEverything(l.key)}>{l.label}</button>
                ))}
                <div className="rp-page-search">
                  <Search size={13}/>
                  <input value={pageQuery} onChange={e => setPageQuery(e.target.value)} placeholder="Find a page…" maxLength={60}/>
                </div>
              </div>

              <div className="rp-editor">
                {/* Modules */}
                <nav className="rp-mods" aria-label="Modules">
                  {catalog.map(m => {
                    const st = moduleState(m)
                    return (
                      <button key={m.key} type="button" className={`rp-mod-btn${!q && activeModule === m.key ? ' on' : ''}`} onClick={() => { setPageQuery(''); setActiveModule(m.key) }}>
                        <span className="rp-mod-name">{m.label}</span>
                        <span className={`rp-mod-state rp-tone--${st.on ? st.level : 'none'}`}>{st.on ? `${st.label} · ${st.on}/${m.pages.length}` : 'No access'}</span>
                      </button>
                    )
                  })}
                </nav>

                {/* Pages */}
                <section className="rp-pages">
                  {shownModules.length === 0 && <p className="rp-intro">No page matches “{pageQuery}”.</p>}
                  {shownModules.map(m => (
                    <div key={m.key} className="rp-module">
                      <div className="rp-module-head">
                        <h4>{m.label} <small>{m.group}</small></h4>
                        <label className="rp-module-level">Whole module
                          <select className="coa-input" value="" onChange={e => setModule(m, e.target.value as Level)}>
                            <option value="">Set all pages…</option>
                            {LEVELS.filter(l => l.key !== 'custom').map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
                          </select>
                        </label>
                      </div>
                      {m.pages.map(p => {
                        const evs = draft.grants.get(p.key) ?? new Set<string>()
                        const level = levelOf(p, evs)
                        return (
                          <div key={p.key} className={`rp-page${level === 'none' ? ' is-off' : ''}`}>
                            <div className="rp-page-head">
                              <span className="rp-page-name">{p.label}</span>
                              <select className={`coa-input rp-level rp-tone--${level}`} value={level}
                                onChange={e => { const l = e.target.value as Level; if (l !== 'custom') setPage(p, eventsForLevel(p, l)) }}>
                                {LEVELS.map(l => <option key={l.key} value={l.key} disabled={l.key === 'custom' && level !== 'custom'}>{l.label}</option>)}
                              </select>
                            </div>
                            <div className="rp-events">
                              {p.events.map(e => (
                                <label key={e.key} className={`rp-ev${evs.has(e.key) ? ' on' : ''}`} title={`${e.hint}${e.screen ? ' — controlled on screen' : ''}`}>
                                  <input type="checkbox" checked={evs.has(e.key)} onChange={() => toggle(p, e.key)}/>
                                  {e.label}{e.screen && <Monitor size={10} className="rp-ev-screen"/>}
                                </label>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ))}
                </section>
              </div>
              <p className="rp-foot">
                <b>Read only</b> = view, print, export · <b>Semi control</b> = + create, edit, email · <b>Full control</b> = every event.
                Ticking single events makes a page <b>Custom</b>; View is added whenever another event is given.
                <Monitor size={10}/> events are controlled on screen (the button is hidden). Roles never reach Business Control — that stays with Admins.
              </p>
            </div>

            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDraft(null)} disabled={saving}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : draft.id ? 'Save Changes' : 'Create Role'}</button>
            </div>
          </div>
        </div>
      )}

      {removing && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px, 95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Delete role</span><button className="coa-modal-close" onClick={() => setRemoving(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p style={{ margin: 0 }}>Delete the <b>{removing.name}</b> role? Users who have it must be given another role first.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setRemoving(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => void remove()}><Trash2 size={13}/> Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
