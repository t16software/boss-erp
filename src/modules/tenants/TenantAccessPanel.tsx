/**
 * Tenant Management → Access & flow: what one organisation can use, set by the Super Admin — a ceiling over its
 * own roles (its Admin included). Saved to PUT /api/tenants/:id/policy (server/lib/tenantPolicy.ts).
 *
 *   Modules           whole modules on / off (the tab's original grid, passed in)
 *   Pages & actions   each page on / off, and its actions (create, edit, delete, approve, export, print …)
 *   Flow              which documents of the sales / purchase chains are used, which must be made from the
 *                     previous one, and approval before posting
 *   Data              import / export, delete rules, back-dated entries, lock date, record and storage limits
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Boxes, Database, GitBranch, LayoutGrid, Lock, RefreshCw, Save, Search, ShieldCheck } from 'lucide-react'
import type { Tenant } from '../../types'
import { api } from '../../services/api'
import { EMPTY_POLICY, type LimitKey, type TenantPolicy } from '../../services/tenantPolicy'
import './TenantAccessPanel.css'

type CatPage = { key: string; label: string; events: string[] }
type CatModule = { key: string; label: string; group: string; pages: CatPage[] }
type Info = {
  policy: TenantPolicy
  catalog: CatModule[]
  events: Record<string, string>
  flow: { chains: { key: string; label: string; steps: string[] }[]; rules: { id: string; page: string; from: string; label: string }[]; approval: { page: string; label: string }[] }
  plan: { name: string | null; limits: Record<LimitKey, number> }
  usage: Record<LimitKey, number>
}
type Section = 'modules' | 'pages' | 'flow' | 'data'

const LIMITS: { key: LimitKey; label: string; unit?: string }[] = [
  { key: 'users', label: 'Active users' }, { key: 'branches', label: 'Branches' }, { key: 'warehouses', label: 'Warehouses' },
  { key: 'products', label: 'Products' }, { key: 'customers', label: 'Customers' }, { key: 'vendors', label: 'Vendors' },
  { key: 'invoices', label: 'Invoices (sales + purchase)' }, { key: 'storageMb', label: 'Document storage', unit: 'MB' },
]
const lim = (n: number | undefined) => n === undefined ? '—' : n === -1 ? 'Unlimited' : n.toLocaleString('en-IN')

/**
 * Accounts: BOSS or Tally — how the organisation's Accounts module looks and works (saved at once).
 * BOSS: Chart of Accounts, Journal Entries, Statement, the books. Tally: Ledgers & Groups under Tally's groups, Dr / Cr,
 * Day Book, Ledger Account, Trial Balance, Profit & Loss A/c, Balance Sheet, and the F4–F9 voucher keys. Same books either way.
 */
function AccountsStyle({ tenant, onSuccess, onError }: { tenant: Tenant; onSuccess: (m: string) => void; onError: (m: string) => void }) {
  const [style, setStyle] = useState<'boss' | 'tally' | null>(null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    setStyle(null); setErr('')
    api.get<{ style: 'boss' | 'tally' }>(`/tenants/${tenant.id}/accounting-style`).then(r => setStyle(r.style)).catch(e => setErr(e instanceof Error ? e.message : 'Could not load'))
  }, [tenant.id])
  const choose = async (next: 'boss' | 'tally') => {
    if (next === style || saving) return
    setSaving(true)
    try {
      const r = await api.put<{ style: 'boss' | 'tally' }>(`/tenants/${tenant.id}/accounting-style`, { style: next })
      setStyle(r.style)
      onSuccess(`"${tenant.name}" now uses ${r.style === 'tally' ? 'Tally' : 'BOSS'} accounts — its users see it on their next page load`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save') }
    finally { setSaving(false) }
  }
  const OPTS = [
    { key: 'boss' as const, title: 'BOSS Accounts', text: 'Chart of Accounts, Journal Entries, Statement of Account, Trial Balance, Day Book, Cash Flow and Bank Reconciliation.' },
    { key: 'tally' as const, title: 'Tally Accounts', text: 'Ledgers & Groups (Sundry Debtors, Duties & Taxes …), Dr / Cr, Day Book, Ledger Account, Trial Balance, Profit & Loss A/c, Balance Sheet, and F4–F9 voucher keys.' },
  ]
  return (
    <section className="tap-card tap-acct" aria-label="Accounts style">
      <header><h4><BookOpen size={14}/> Accounts</h4><span className="tap-sub">How the Accounts module looks and works. The books and balances are the same either way.</span></header>
      {err ? <p className="tap-note bad">{err}</p> : (
        <div className="tap-acct-opts" role="radiogroup" aria-label="Accounts">
          {OPTS.map(o => (
            <button key={o.key} type="button" role="radio" aria-checked={style === o.key} disabled={style === null || saving}
              className={style === o.key ? 'on' : ''} onClick={() => choose(o.key)}>
              <b>{o.title}</b><span>{o.text}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export default function TenantAccessPanel({ tenant, modules, modulesDirty, onSuccess, onError }: {
  tenant: Tenant; modules: ReactNode; modulesDirty: boolean
  onSuccess: (m: string) => void; onError: (m: string) => void
}) {
  const [section, setSection] = useState<Section>('modules')
  const [info, setInfo] = useState<Info | null>(null)
  const [draft, setDraft] = useState<TenantPolicy>(EMPTY_POLICY)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const isPlatform = tenant.id === 1

  const load = () => {
    setLoadError('')
    api.get<Info>(`/tenants/${tenant.id}/policy`).then(i => { setInfo(i); setDraft(i.policy) }).catch(e => setLoadError(e instanceof Error ? e.message : 'Could not load'))
  }
  useEffect(load, [tenant.id])

  const dirty = !!info && JSON.stringify(draft) !== JSON.stringify(info.policy)
  const save = async () => {
    setSaving(true)
    try {
      const saved = await api.put<TenantPolicy>(`/tenants/${tenant.id}/policy`, { policy: draft })
      setInfo(i => i ? { ...i, policy: saved } : i); setDraft(saved)
      onSuccess(`Access & flow for "${tenant.name}" saved — applies within a minute`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not save') }
    finally { setSaving(false) }
  }

  // ── Edit helpers ──
  const pageOff = (k: string) => !!draft.pages[k]?.off
  const eventOff = (k: string, ev: string) => !!draft.pages[k]?.events?.includes(ev)
  const setPage = (k: string, f: (p: { off?: boolean; events?: string[] }) => { off?: boolean; events?: string[] }) => setDraft(d => {
    const next = f(d.pages[k] ?? {})
    const pages = { ...d.pages }
    if (!next.off && !next.events?.length) delete pages[k]
    else pages[k] = { ...(next.off ? { off: true } : {}), ...(next.events?.length ? { events: next.events } : {}) }
    return { ...d, pages }
  })
  const togglePage = (k: string) => setPage(k, p => ({ ...p, off: !p.off }))
  const toggleEvent = (k: string, ev: string) => setPage(k, p => {
    const ev0 = p.events ?? []
    return { ...p, events: ev0.includes(ev) ? ev0.filter(e => e !== ev) : [...ev0, ev] }
  })
  const setData = <K extends keyof TenantPolicy['data']>(k: K, v: TenantPolicy['data'][K]) => setDraft(d => ({ ...d, data: { ...d.data, [k]: v } }))
  const setLimit = (k: LimitKey, raw: string) => setDraft(d => {
    const limits = { ...d.data.limits }
    if (raw.trim() === '') delete limits[k]
    else { const n = Math.floor(Number(raw)); if (Number.isFinite(n) && n >= -1) limits[k] = n }
    return { ...d, data: { ...d.data, limits } }
  })
  const toggleRule = (id: string) => setDraft(d => ({ ...d, flow: { ...d.flow, require: d.flow.require.includes(id) ? d.flow.require.filter(x => x !== id) : [...d.flow.require, id] } }))
  const setApproval = (patch: Partial<TenantPolicy['flow']['approval']>) => setDraft(d => ({ ...d, flow: { ...d.flow, approval: { ...d.flow.approval, ...patch } } }))

  const pageLabel = useMemo(() => new Map((info?.catalog ?? []).flatMap(m => m.pages.map(p => [p.key, p.label] as const))), [info])
  const counts = {
    pages: Object.values(draft.pages).filter(p => p.off).length,
    actions: Object.values(draft.pages).reduce((n, p) => n + (p.events?.length ?? 0), 0),
    flow: draft.flow.require.length + (draft.flow.approval.enabled ? 1 : 0),
    data: (['import', 'export', 'delete', 'deletePosted', 'bulkDelete', 'backDated'] as const).filter(k => !draft.data[k]).length + (draft.data.lockDate ? 1 : 0) + Object.keys(draft.data.limits).length,
  }
  const NAV: { key: Section; label: string; Icon: typeof LayoutGrid; badge?: number }[] = [
    { key: 'modules', label: 'Modules', Icon: LayoutGrid },
    { key: 'pages', label: 'Pages & actions', Icon: ShieldCheck, badge: counts.pages + counts.actions },
    { key: 'flow', label: 'Flow', Icon: GitBranch, badge: counts.flow },
    { key: 'data', label: 'Data', Icon: Database, badge: counts.data },
  ]

  return (
    <div className="cfg-tab-panel tap">
      <div className="tap-head">
        <div>
          <h3 className="cfg-panel-title">Access &amp; flow</h3>
          <p className="cfg-panel-desc">What <strong>{tenant.name}</strong> can use. Everything here is a ceiling for the whole organisation — its own roles (even its Admin) can only allow less.</p>
        </div>
      </div>
      <nav className="tap-nav" aria-label="Sections">
        {NAV.map(n => (
          <button key={n.key} type="button" className={section === n.key ? 'on' : ''} onClick={() => setSection(n.key)}>
            <n.Icon size={14}/> {n.label}{!!n.badge && <em>{n.badge}</em>}
            {n.key === 'modules' && modulesDirty && <i className="tap-dot" title="Unsaved changes"/>}
          </button>
        ))}
      </nav>

      {section === 'modules' && <AccountsStyle tenant={tenant} onSuccess={onSuccess} onError={onError}/>}
      {section === 'modules' && modules}

      {section !== 'modules' && isPlatform && <p className="tap-note">The platform organisation is never limited.</p>}
      {section !== 'modules' && !isPlatform && loadError && <p className="tap-note bad">{loadError} <button type="button" className="tap-link" onClick={load}>Try again</button></p>}
      {section !== 'modules' && !isPlatform && !info && !loadError && <p className="tap-note">Loading…</p>}

      {section === 'pages' && info && !isPlatform && (
        <PagesSection info={info} pageOff={pageOff} eventOff={eventOff} togglePage={togglePage} toggleEvent={toggleEvent}
          resetModule={keys => setDraft(d => { const pages = { ...d.pages }; keys.forEach(k => delete pages[k]); return { ...d, pages } })}/>
      )}

      {section === 'flow' && info && !isPlatform && (
        <div className="tap-flow">
          {info.flow.chains.map(ch => (
            <section key={ch.key} className="tap-card">
              <header><h4>{ch.label} flow</h4><span className="tap-muted">Switch a step off to stop using it — it disappears from the menu.</span></header>
              <div className="tap-chain">
                {ch.steps.map((st, i) => (
                  <div key={st} className="tap-step-wrap">
                    {i > 0 && <ArrowRight size={14} className="tap-arrow"/>}
                    <label className={`tap-step${pageOff(st) ? ' off' : ''}`}>
                      <span>{pageLabel.get(st) ?? st}</span>
                      <Switch on={!pageOff(st)} onChange={() => togglePage(st)} label={pageLabel.get(st) ?? st}/>
                    </label>
                  </div>
                ))}
              </div>
              <div className="tap-rules">
                <b>Must be made from the previous document</b>
                {info.flow.rules.filter(r => ch.steps.includes(r.page)).map(r => {
                  const na = pageOff(r.page) || pageOff(r.from)
                  return (
                    <label key={r.id} className={`tap-row${na ? ' na' : ''}`} title={na ? 'One of these steps is switched off' : ''}>
                      <Switch on={draft.flow.require.includes(r.id) && !na} disabled={na} onChange={() => toggleRule(r.id)} label={r.label}/>
                      <span>{r.label}</span>
                    </label>
                  )
                })}
              </div>
            </section>
          ))}
          <section className="tap-card">
            <header><h4>Approval before posting</h4><span className="tap-muted">Only Admins, Finance Managers and roles with “Approve” on the page can post these; others save a draft.</span></header>
            <label className="tap-row"><Switch on={draft.flow.approval.enabled} onChange={() => setApproval({ enabled: !draft.flow.approval.enabled })} label="Approval before posting"/><span>Require approval</span></label>
            <div className={`tap-approval${draft.flow.approval.enabled ? '' : ' na'}`}>
              <div className="tap-checks">
                {info.flow.approval.map(a => (
                  <label key={a.page} className="tap-check">
                    <input type="checkbox" disabled={!draft.flow.approval.enabled} checked={draft.flow.approval.pages.includes(a.page)}
                      onChange={e => setApproval({ pages: e.target.checked ? [...draft.flow.approval.pages, a.page] : draft.flow.approval.pages.filter(p => p !== a.page) })}/>
                    {a.label}
                  </label>
                ))}
              </div>
              <label className="tap-field">Amount from (₹)
                <input type="number" min={0} step={100} disabled={!draft.flow.approval.enabled} value={draft.flow.approval.above || ''} placeholder="0 = every document"
                  onChange={e => setApproval({ above: Math.max(0, Number(e.target.value) || 0) })}/>
              </label>
            </div>
          </section>
        </div>
      )}

      {section === 'data' && info && !isPlatform && (
        <div className="tap-flow">
          <section className="tap-card">
            <header><h4>Import, export &amp; delete</h4></header>
            <div className="tap-grid2">
              <Row on={draft.data.import} set={v => setData('import', v)} title="Import data" hint="Excel / CSV / JSON imports"/>
              <Row on={draft.data.export} set={v => setData('export', v)} title="Export data" hint="Excel / CSV downloads of lists and reports"/>
              <Row on={draft.data.delete} set={v => setData('delete', v)} title="Delete records" hint="Off: records can only be cancelled / made inactive"/>
              <Row on={draft.data.deletePosted && draft.data.delete} disabled={!draft.data.delete} set={v => setData('deletePosted', v)} title="Delete posted documents" hint="Off: posted invoices, notes, GRNs … must be cancelled instead"/>
              <Row on={draft.data.bulkDelete && draft.data.delete} disabled={!draft.data.delete} set={v => setData('bulkDelete', v)} title="Bulk delete" hint="Delete many products / categories at once"/>
            </div>
          </section>
          <section className="tap-card">
            <header><h4>Dates</h4><span className="tap-muted">On top of the organisation's own Settings — it can't change these.</span></header>
            <div className="tap-grid2">
              <Row on={draft.data.backDated} set={v => setData('backDated', v)} title="Back-dated entries" hint="Off: nothing can be posted with a date before today"/>
              <label className="tap-field">Books locked up to
                <span className="tap-inline">
                  <input type="date" value={draft.data.lockDate ?? ''} onChange={e => setData('lockDate', e.target.value || null)}/>
                  {draft.data.lockDate && <button type="button" className="tap-link" onClick={() => setData('lockDate', null)}>Clear</button>}
                </span>
                <small>Nothing dated on or before this can be posted</small>
              </label>
            </div>
          </section>
          <section className="tap-card">
            <header><h4>Limits</h4><span className="tap-muted">Leave empty to follow the plan ({info.plan.name ?? 'no plan'}); −1 = unlimited.</span></header>
            <div className="tap-limits">
              <div className="tap-limit head"><span>Records</span><span>In use</span><span>Plan</span><span>For this organisation</span></div>
              {LIMITS.map(l => {
                const own = draft.data.limits[l.key]
                const eff = own ?? info.plan.limits[l.key]
                const used = info.usage[l.key] ?? 0
                const pct = eff > 0 ? Math.min(100, Math.round(used / eff * 100)) : 0
                return (
                  <div key={l.key} className="tap-limit">
                    <span>{l.label}</span>
                    <span className="tap-usage">
                      <b>{used.toLocaleString('en-IN')}{l.unit ? ` ${l.unit}` : ''}</b>
                      {eff > 0 && <i><s style={{ width: `${pct}%` }} className={pct >= 90 ? 'hot' : ''}/></i>}
                    </span>
                    <span className="tap-muted">{lim(info.plan.limits[l.key])}</span>
                    <span><input type="number" min={-1} value={own ?? ''} placeholder="Plan's" onChange={e => setLimit(l.key, e.target.value)} aria-label={`${l.label} limit`}/></span>
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      )}

      {section !== 'modules' && !isPlatform && info && (
        <div className={`tma-savebar${dirty ? ' dirty' : ''}`}>
          <span>{dirty ? 'You have unsaved changes' : 'All changes saved'}</span>
          {dirty && <button className="coa-btn-outline" onClick={() => setDraft(info.policy)}>Discard</button>}
          <button className="coa-btn-outline" onClick={() => setDraft(EMPTY_POLICY)} disabled={JSON.stringify(draft) === JSON.stringify(EMPTY_POLICY)} title="Allow everything again">
            <RefreshCw size={13}/> No limits
          </button>
          <button className="coa-btn-primary" onClick={() => void save()} disabled={saving || !dirty}><Save size={14}/> {saving ? 'Saving…' : 'Save access & flow'}</button>
        </div>
      )}
    </div>
  )
}

function Switch({ on, onChange, disabled = false, label }: { on: boolean; onChange: () => void; disabled?: boolean; label: string }) {
  return (
    <span className="cfg-mod-switch">
      <input type="checkbox" checked={on} disabled={disabled} onChange={onChange} aria-label={label}/>
      <span className="cfg-mod-track"/>
    </span>
  )
}
function Row({ on, set, title, hint, disabled = false }: { on: boolean; set: (v: boolean) => void; title: string; hint: string; disabled?: boolean }) {
  return (
    <label className={`tap-row${disabled ? ' na' : ''}`}>
      <Switch on={on} disabled={disabled} onChange={() => set(!on)} label={title}/>
      <span><b>{title}</b><small>{hint}</small></span>
    </label>
  )
}

function PagesSection({ info, pageOff, eventOff, togglePage, toggleEvent, resetModule }: {
  info: Info; pageOff: (k: string) => boolean; eventOff: (k: string, ev: string) => boolean
  togglePage: (k: string) => void; toggleEvent: (k: string, ev: string) => void; resetModule: (keys: string[]) => void
}) {
  const [q, setQ] = useState('')
  const [changed, setChanged] = useState(false)
  const s = q.trim().toLowerCase()
  const mods = info.catalog.map(m => ({
    ...m,
    pages: m.pages.filter(p => (!s || p.label.toLowerCase().includes(s) || m.label.toLowerCase().includes(s)) &&
      (!changed || pageOff(p.key) || p.events.some(e => eventOff(p.key, e)))),
  })).filter(m => m.pages.length)
  return (
    <div className="tap-pages">
      <div className="tap-toolbar">
        <div className="tap-search"><Search size={14}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search pages…" maxLength={60}/></div>
        <label className="tap-check"><input type="checkbox" checked={changed} onChange={e => setChanged(e.target.checked)}/> Only changed</label>
        <span className="tap-muted">Click an action to turn it off (struck through) or on again.</span>
      </div>
      {mods.length === 0 && <p className="tap-note">Nothing matches.</p>}
      {mods.map(m => {
        const offs = m.pages.filter(p => pageOff(p.key) || p.events.some(e => eventOff(p.key, e)))
        return (
          <section key={m.key} className="tap-module">
            <header>
              <Boxes size={14}/><b>{m.label}</b><span className="tap-muted">{m.group}</span>
              {offs.length > 0 && <><em className="tap-changed">{offs.length} limited</em>
                <button type="button" className="tap-link" onClick={() => resetModule(m.pages.map(p => p.key))}>Allow all</button></>}
            </header>
            {m.pages.map(p => {
              const off = pageOff(p.key)
              return (
                <div key={p.key} className={`tap-page${off ? ' off' : ''}`}>
                  <Switch on={!off} onChange={() => togglePage(p.key)} label={p.label}/>
                  <span className="tap-page-name">{p.label}{off && <small><Lock size={10}/> Off for the organisation</small>}</span>
                  <span className="tap-events">
                    {p.events.filter(e => e !== 'view').map(e => (
                      <button key={e} type="button" disabled={off} className={eventOff(p.key, e) ? 'off' : ''} aria-pressed={!eventOff(p.key, e)}
                        title={eventOff(p.key, e) ? `${info.events[e] ?? e}: turned off — click to allow` : `${info.events[e] ?? e}: allowed — click to turn off`}
                        onClick={() => toggleEvent(p.key, e)}>{info.events[e] ?? e}</button>
                    ))}
                  </span>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
