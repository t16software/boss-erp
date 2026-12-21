/**
 * CRM — Lead capture: connect the ways a company collects leads (Facebook / Instagram lead ads,
 * Google Ads lead forms, LinkedIn / TikTok via Zapier or Make, a website form, any webhook, CSV
 * import), see how each source performs, and follow every submission in the capture log.
 */
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  X, Plus, Pencil, Trash2, Copy, Check, Globe, Webhook, FileSpreadsheet, Send, RefreshCw, PlugZap,
  CheckCircle2, AlertTriangle, CircleSlash, FlaskConical, GitMerge, ExternalLink, Upload, KeyRound, Settings2,
  Radio, BarChart3, ScrollText, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageSize, RowsSelect } from '../shared/tableUtils'
import { BrandIcon } from './brandIcons'
import { useLatest } from '../../services/useLatest'
import {
  type Lead, type LeadChannel, type ChannelKind, type CaptureEvent,
  SOURCES, BRAND_SOURCES, sourceStyle, errText, tint, day,
} from './crmShared'

// ── Source mark (brand colour + short mark) ───────────────────────────────────
export function SourceMark({ source, size = 22 }: { source: string; size?: number }) {
  if (BRAND_SOURCES.has(source)) return <span className="crm-srcmark brand" style={{ width: size, height: size }} title={source}><BrandIcon source={source} size={size}/></span>
  const st = sourceStyle(source)
  const icon = source === 'Website' ? <Globe size={size * 0.55}/> : source === 'Import' ? <FileSpreadsheet size={size * 0.55}/> : null
  return (
    <span className="crm-srcmark" style={{ width: size, height: size, fontSize: size * (st.mark.length > 2 ? 0.34 : 0.46), background: st.color }} aria-hidden>
      {icon ?? st.mark}
    </span>
  )
}

/** The kinds of channel, how they look and how they connect */
const KINDS: Record<ChannelKind, { label: string; source: string; blurb: string; via: string }> = {
  meta:     { label: 'Facebook & Instagram Lead Ads', source: 'Facebook Ads', blurb: 'Instant forms on Facebook and Instagram ads', via: 'Direct · Meta webhook' },
  google:   { label: 'Google Ads lead forms', source: 'Google Ads', blurb: 'Lead form assets on Search, YouTube & Discovery', via: 'Direct · Google webhook' },
  linkedin: { label: 'LinkedIn Lead Gen Forms', source: 'LinkedIn Ads', blurb: 'Sponsored content lead forms', via: 'Via Zapier / Make' },
  tiktok:   { label: 'TikTok Lead Ads', source: 'TikTok Ads', blurb: 'Instant forms on TikTok ads', via: 'Via Zapier / Make' },
  website:  { label: 'Website form', source: 'Website', blurb: 'Contact / enquiry form on your site', via: 'Copy-paste form code' },
  webhook:  { label: 'Other apps (webhook)', source: 'Other', blurb: 'WhatsApp, email parsers, IndiaMART, JustDial…', via: 'Any app that can POST' },
}
const KIND_ORDER: ChannelKind[] = ['meta', 'google', 'linkedin', 'tiktok', 'website', 'webhook']
const STATUS_STYLE: Record<CaptureEvent['status'], { color: string; label: string; icon: ReactNode }> = {
  created:   { color: '#16a34a', label: 'New lead', icon: <CheckCircle2 size={12}/> },
  duplicate: { color: '#7c3aed', label: 'Merged', icon: <GitMerge size={12}/> },
  test:      { color: '#0891b2', label: 'Test', icon: <FlaskConical size={12}/> },
  rejected:  { color: '#d97706', label: 'Rejected', icon: <CircleSlash size={12}/> },
  error:     { color: '#dc2626', label: 'Error', icon: <AlertTriangle size={12}/> },
}
type View = 'channels' | 'performance' | 'log'
const VIEW_KEY = 'crm.capture.view'
const savedView = (): View => {
  try { const v = localStorage.getItem(VIEW_KEY); return v === 'performance' || v === 'log' ? v : 'channels' } catch { return 'channels' }
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')

function useCopy() {
  const [copied, setCopied] = useState('')
  const copy = (key: string, text: string) => {
    const done = () => { setCopied(key); setTimeout(() => setCopied(c => (c === key ? '' : c)), 1600) }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallback())
    else fallback()
    function fallback() {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select()
      try { document.execCommand('copy'); done() } finally { t.remove() }
    }
  }
  return { copied, copy }
}
function CopyField({ label, value, k, copy, copied, mono = true }: { label: string; value: string; k: string; copy: (k: string, v: string) => void; copied: string; mono?: boolean }) {
  return (
    <div className="crm-copy">
      <span className="crm-copy-label">{label}</span>
      <div className="crm-copy-row">
        <code className={mono ? '' : 'plain'}>{value}</code>
        <button type="button" className={copied === k ? 'done' : ''} onClick={() => copy(k, value)}>{copied === k ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}</button>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Panel
// ═════════════════════════════════════════════════════════════════════════════
export function LeadCapturePanel({ canWrite, channels, setChannels, leads, owners, onLeadsChanged, onSuccess, onError }: {
  canWrite: boolean
  channels: LeadChannel[]
  setChannels: (fn: (p: LeadChannel[]) => LeadChannel[]) => void
  leads: Lead[]
  owners: string[]
  onLeadsChanged: () => void
  onSuccess: (m: string) => void
  onError: (m: string) => void
}) {
  const [log, setLog] = useState<CaptureEvent[]>([])
  const [logLoading, setLogLoading] = useState(true)
  const [logStatus, setLogStatus] = useState('')
  const [logChannel, setLogChannel] = useState('')
  const [form, setForm] = useState<{ kind: ChannelKind; ch?: LeadChannel } | null>(null)
  const [setupId, setSetupId] = useState<number | null>(null)
  const [delCh, setDelCh] = useState<LeadChannel | null>(null)
  const [importing, setImporting] = useState(false)
  const [openEvent, setOpenEvent] = useState<number | null>(null)
  const [view, setViewState] = useState<View>(savedView)
  const [logPage, setLogPage] = useState(1)
  const [logSize, setLogSize] = usePageSize()
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode */ } }

  // A failed load must not loop: onError changes on every render, so it is read through a ref
  const onErrorRef = useLatest(onError)
  const loadLog = useCallback(async () => {
    setLogLoading(true)
    try { setLog(await api.get<CaptureEvent[]>('/crm/capture-log')) } catch (e) { onErrorRef.current(errText(e)) }
    finally { setLogLoading(false) }
  }, [onErrorRef])
  useEffect(() => { void loadLog() }, [loadLog])

  // ── Performance by source and campaign ──
  const month = new Date().toISOString().slice(0, 7)
  const bySource = useMemo(() => {
    const m = new Map<string, { source: string; total: number; month: number; qualified: number; converted: number; last: string }>()
    for (const l of leads) {
      const r = m.get(l.source) ?? { source: l.source, total: 0, month: 0, qualified: 0, converted: 0, last: '' }
      r.total++
      if (l.createdAt?.slice(0, 7) === month) r.month++
      if (l.status === 'Qualified') r.qualified++
      if (l.status === 'Converted') r.converted++
      if (l.createdAt > r.last) r.last = l.createdAt
      m.set(l.source, r)
    }
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [leads, month])
  const maxSource = Math.max(1, ...bySource.map(s => s.total))
  const campaigns = useMemo(() => {
    const m = new Map<string, { campaign: string; source: string; total: number; converted: number }>()
    for (const l of leads) {
      if (!l.campaign) continue
      const k = `${l.source}|${l.campaign}`
      const r = m.get(k) ?? { campaign: l.campaign, source: l.source, total: 0, converted: 0 }
      r.total++; if (l.status === 'Converted') r.converted++
      m.set(k, r)
    }
    return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 8)
  }, [leads])

  const shownLog = log.filter(e => (!logStatus || e.status === logStatus) && (!logChannel || String(e.channelId ?? '') === logChannel))
  const setup = channels.find(c => c.id === setupId) ?? null
  const logPages = Math.max(1, Math.ceil(shownLog.length / logSize))
  const curLog = Math.min(logPage, logPages)

  async function toggle(ch: LeadChannel) {
    try {
      const r = await api.put<LeadChannel>(`/crm/channels/${ch.id}`, { active: !ch.active })
      setChannels(p => p.map(c => (c.id === r.id ? r : c)))
      onSuccess(`${r.name} ${r.active ? 'is live again' : 'paused — new leads are refused'}.`)
    } catch (e) { onError(errText(e)) }
  }
  async function remove() {
    if (!delCh) return
    try {
      await api.delete(`/crm/channels/${delCh.id}`)
      setChannels(p => p.filter(c => c.id !== delCh.id)); onSuccess(`${delCh.name} removed.`); setDelCh(null)
    } catch (e) { onError(errText(e)) }
  }

  return (
    <div className="crm-capture">
      {/* Sub-pages */}
      <div className="crm-subnav" role="tablist" aria-label="Lead capture">
        {([
          ['channels', <Radio size={14}/>, 'Channels', channels.length],
          ['performance', <BarChart3 size={14}/>, 'Performance', bySource.length],
          ['log', <ScrollText size={14}/>, 'Capture log', log.length],
        ] as [View, ReactNode, string, number][]).map(([k, icon, label, n]) => (
          <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'active' : ''} onClick={() => setView(k)}>
            {icon} {label} <em>{n}</em>
          </button>
        ))}
      </div>

      {view === 'channels' && (<>
      {channels.length > 0 && (<>
      {/* Channels */}
      <section className="crm-cap-section">
        <div className="crm-cap-head"><div><h3>Connected channels</h3><p>Each channel has its own private link. Pause it to stop new leads; renew the link if it leaks.</p></div></div>
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead><tr>
              <th style={{ width: '30%' }}>Channel</th><th style={{ width: '12%', textAlign: 'center' }}>Status</th><th style={{ width: '15%' }}>Assign to</th>
              <th style={{ width: '9%', textAlign: 'right' }}>Leads</th><th style={{ width: '14%' }}>Last lead</th><th style={{ width: '20%', textAlign: 'center' }}>Actions</th>
            </tr></thead>
            <tbody>
              {channels.length === 0 && <tr><td colSpan={6} className="coa-empty-row">No channels yet — pick a source above to start collecting leads.</td></tr>}
              {channels.map(ch => (
                <tr key={ch.id}>
                  <td><div className="crm-chan-cell">
                    {ch.kind === 'meta' ? <SourceMark source="Facebook Ads"/> : ch.kind === 'webhook' ? <span className="crm-srcmark" style={{ width: 22, height: 22, background: '#475569' }}><Webhook size={12}/></span> : <SourceMark source={KINDS[ch.kind].source}/>}
                    <div className="crm-cell-2"><span className="crm-strong">{ch.name}</span><span className="crm-sub">{KINDS[ch.kind].label}{ch.defaultCampaign && <> · {ch.defaultCampaign}</>}{ch.kind === 'google' && Object.keys(ch.campaignNames ?? {}).length > 0 && <> · {Object.keys(ch.campaignNames).length} campaign name{Object.keys(ch.campaignNames).length === 1 ? '' : 's'}</>}{ch.kind === 'meta' && !ch.hasPageToken && <b className="crm-warn"> · Page token missing</b>}</span></div>
                  </div></td>
                  <td style={{ textAlign: 'center' }}>
                    <button className={`crm-live${ch.active ? ' on' : ''}`} disabled={!canWrite} onClick={() => void toggle(ch)} title={ch.active ? 'Pause this channel' : 'Turn this channel on'}>
                      <i/>{ch.active ? 'Live' : 'Paused'}
                    </button>
                  </td>
                  <td className="crm-muted">{ch.assignTo || '—'}{ch.autoTask && <span className="crm-sub"> · auto call task</span>}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{ch.leadCount}</td>
                  <td className="crm-muted">{when(ch.lastLeadAt)}</td>
                  <td><div className="coa-actions crm-actions">
                    <button className="coa-btn-outline crm-btn-sm" onClick={() => setSetupId(ch.id)}><Settings2 size={13}/> Setup &amp; test</button>
                    {canWrite && <button className="coa-btn-edit" title="Edit" onClick={() => setForm({ kind: ch.kind, ch })}><Pencil size={13}/></button>}
                    {canWrite && <button className="coa-btn-edit" style={{ color: '#dc2626' }} title="Delete" onClick={() => setDelCh(ch)}><Trash2 size={13}/></button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      </>)}
      {/* Connect a source */}
      <section className="crm-cap-section">
        <div className="crm-cap-head">
          <div><h3>{channels.length ? 'Add another source' : 'Connect a lead source'}</h3><p>Leads from ads, your website and other apps arrive in Leads automatically — with source, campaign and owner.</p></div>
        </div>
        <div className="crm-kind-grid">
          {KIND_ORDER.map(k => {
            const count = channels.filter(c => c.kind === k).length
            return (
              <button key={k} className="crm-kind" disabled={!canWrite} onClick={() => setForm({ kind: k })}>
                <span className="crm-kind-top">
                  {k === 'meta' ? <span className="crm-kind-pair"><SourceMark source="Facebook Ads" size={26}/><SourceMark source="Instagram Ads" size={26}/></span>
                    : k === 'webhook' ? <span className="crm-srcmark" style={{ width: 26, height: 26, background: '#475569' }}><Webhook size={14}/></span>
                    : <SourceMark source={KINDS[k].source} size={26}/>}
                  {count > 0 && <span className="crm-kind-count">{count} connected</span>}
                </span>
                <b>{KINDS[k].label}</b>
                <small>{KINDS[k].blurb}</small>
                <em>{KINDS[k].via}</em>
              </button>
            )
          })}
          <button className="crm-kind" disabled={!canWrite} onClick={() => setImporting(true)}>
            <span className="crm-kind-top"><SourceMark source="Import" size={26}/></span>
            <b>Import a CSV file</b>
            <small>Ads Manager, LinkedIn or trade-show exports</small>
            <em>Upload · match columns</em>
          </button>
        </div>
      </section>

      </>)}

      {/* Performance */}
      {view === 'performance' && <div className="crm-cap-two">
        <section className="crm-cap-section db-card crm-cap-card">
          <div className="crm-cap-head"><div><h3>Leads by source</h3><p>All leads, with how many turned into customers.</p></div></div>
          {bySource.length === 0 ? <p className="crm-muted">No leads yet.</p> : (
            <div className="crm-srcperf">
              {bySource.map(s => {
                const conv = s.total ? Math.round((s.converted / s.total) * 100) : 0
                return (
                  <div key={s.source} className="crm-srcperf-row">
                    <SourceMark source={s.source}/>
                    <div className="crm-srcperf-main">
                      <div className="crm-srcperf-top"><b>{s.source}</b><span>{s.total} lead{s.total === 1 ? '' : 's'}{s.month ? ` · ${s.month} this month` : ''}</span></div>
                      <span className="crm-srcperf-bar"><i style={{ width: `${(s.total / maxSource) * 100}%`, background: sourceStyle(s.source).color }}/></span>
                    </div>
                    <span className="crm-srcperf-conv" title={`${s.converted} converted · ${s.qualified} qualified`}><b>{conv}%</b><small>converted</small></span>
                  </div>
                )
              })}
            </div>
          )}
        </section>
        <section className="crm-cap-section db-card crm-cap-card">
          <div className="crm-cap-head"><div><h3>Top campaigns</h3><p>Campaign names sent by the ad platforms or UTM tags.</p></div></div>
          {campaigns.length === 0 ? <p className="crm-muted">No campaign data yet. Ad leads and website forms with <code>utm_campaign</code> show here.</p> : (
            <table className="coa-table crm-camp-table">
              <thead><tr><th>Campaign</th><th style={{ textAlign: 'right' }}>Leads</th><th style={{ textAlign: 'right' }}>Converted</th></tr></thead>
              <tbody>{campaigns.map(c => (
                <tr key={c.source + c.campaign}>
                  <td><div className="crm-chan-cell"><SourceMark source={c.source} size={18}/><span className="crm-strong">{c.campaign}</span></div></td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{c.total}</td>
                  <td style={{ textAlign: 'right' }}>{c.converted} <span className="crm-sub">({c.total ? Math.round((c.converted / c.total) * 100) : 0}%)</span></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </section>
      </div>}

      {/* Capture log */}
      {view === 'log' && <section className="crm-cap-section">
        <div className="crm-cap-head">
          <div><h3>Capture log</h3><p>Every submission received, and what happened to it.</p></div>
          <div className="crm-cap-tools">
            <select className="coa-filter-select" value={logChannel} onChange={e => { setLogChannel(e.target.value); setLogPage(1) }} aria-label="Channel">
              <option value="">All channels</option>{channels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="coa-filter-select" value={logStatus} onChange={e => { setLogStatus(e.target.value); setLogPage(1) }} aria-label="Result">
              <option value="">All results</option>{Object.entries(STATUS_STYLE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <button className="coa-btn-outline" onClick={() => void loadLog()}><RefreshCw size={13}/> Refresh</button>
          </div>
        </div>
        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead><tr>
              <th style={{ width: '14%' }}>Received</th><th style={{ width: '20%' }}>Channel · source</th><th style={{ width: '11%', textAlign: 'center' }}>Result</th>
              <th style={{ width: '40%' }}>Details</th><th style={{ width: '15%' }}>Lead</th>
            </tr></thead>
            <tbody>
              {logLoading && <tr><td colSpan={5} className="coa-empty-row">Loading…</td></tr>}
              {!logLoading && shownLog.length === 0 && <tr><td colSpan={5} className="coa-empty-row">{log.length ? 'Nothing matches these filters.' : 'Nothing received yet. Use "Setup & test" on a channel to send a test lead.'}</td></tr>}
              {!logLoading && shownLog.slice((curLog - 1) * logSize, curLog * logSize).map(e => {
                const st = STATUS_STYLE[e.status]
                const fields = (e.payload?.fields ?? (e.payload?.parsed as Record<string, unknown>)) as Record<string, unknown> | undefined
                return (<Fragment key={e.id}>
                  <tr className="crm-log-row" onClick={() => setOpenEvent(openEvent === e.id ? null : e.id)}>
                    <td className="crm-muted">{when(e.receivedAt)}</td>
                    <td><div className="crm-chan-cell"><SourceMark source={e.source || 'Other'} size={18}/><div className="crm-cell-2"><span className="crm-strong">{e.channelName ?? (e.source === 'Import' || /CSV/.test(e.message) ? 'CSV import' : 'Removed channel')}</span><span className="crm-sub">{e.source}</span></div></div></td>
                    <td style={{ textAlign: 'center' }}><span className="badge crm-st" style={tint(st.color)}>{st.icon} {st.label}</span></td>
                    <td className="crm-log-msg">{e.message}</td>
                    <td className="crm-muted">{e.leadName ?? '—'}</td>
                  </tr>
                  {openEvent === e.id && fields && (
                    <tr className="crm-log-detail"><td colSpan={5}>
                      <dl>{Object.entries(fields).filter(([, v]) => v !== '' && v !== null && typeof v !== 'object').slice(0, 30).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
                    </td></tr>
                  )}
                </Fragment>)
              })}
            </tbody>
          </table>
        </div>
        {shownLog.length > 0 && (
          <div className="coa-pagination">
            <RowsSelect value={logSize} onChange={n => { setLogSize(n); setLogPage(1) }}/>
            <span className="coa-pagination-info">Page {curLog} of {logPages} · {shownLog.length} submission{shownLog.length === 1 ? '' : 's'}</span>
            <div className="coa-pagination-controls">
              <button className="coa-pg-btn" onClick={() => setLogPage(1)} disabled={curLog === 1} title="First">«</button>
              <button className="coa-pg-btn" onClick={() => setLogPage(curLog - 1)} disabled={curLog === 1}><ChevronLeft size={14}/></button>
              {Array.from({ length: logPages }, (_, i) => i + 1).filter(n => n === 1 || n === logPages || Math.abs(n - curLog) <= 1).map((n, i, arr) => (
                <span key={n} style={{ display: 'contents' }}>
                  {i > 0 && n - arr[i - 1]! > 1 && <span className="coa-pg-ellipsis">…</span>}
                  <button className={'coa-pg-btn' + (n === curLog ? ' active' : '')} onClick={() => setLogPage(n)}>{n}</button>
                </span>
              ))}
              <button className="coa-pg-btn" onClick={() => setLogPage(curLog + 1)} disabled={curLog === logPages}><ChevronRight size={14}/></button>
              <button className="coa-pg-btn" onClick={() => setLogPage(logPages)} disabled={curLog === logPages} title="Last">»</button>
            </div>
          </div>
        )}
      </section>}

      {form && <ChannelForm kind={form.kind} ch={form.ch} owners={owners} onClose={() => setForm(null)} onError={onError}
        onSaved={(c, isNew) => { setView('channels'); setChannels(p => (isNew ? [...p, c] : p.map(x => (x.id === c.id ? c : x)))); setForm(null); onSuccess(`${c.name} ${isNew ? 'connected' : 'saved'}.`); if (isNew) setSetupId(c.id) }}/>}
      {setup && <SetupGuide ch={setup} canWrite={canWrite} log={log.filter(e => e.channelId === setup.id)} onClose={() => setSetupId(null)} onError={onError} onSuccess={onSuccess}
        onChanged={c => setChannels(p => p.map(x => (x.id === c.id ? c : x)))} onTested={() => void loadLog()}/>}
      {importing && <ImportCsv owners={owners} onClose={() => setImporting(false)} onError={onError}
        onDone={msg => { onSuccess(msg); onLeadsChanged(); void loadLog() }}/>}
      {delCh && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(460px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Remove channel</span><button className="coa-modal-close" onClick={() => setDelCh(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p>Remove <strong>{delCh.name}</strong>? Its link stops working at once. Leads it already brought in are kept.</p></div>
            <div className="coa-modal-footer"><button className="coa-btn-outline" onClick={() => setDelCh(null)}>Cancel</button><button className="coa-btn-danger" onClick={() => void remove()}>Remove</button></div>
          </div>
        </div>
      )}
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Add / edit a channel
// ═════════════════════════════════════════════════════════════════════════════
function ChannelForm({ kind, ch, owners, onClose, onSaved, onError }: {
  kind: ChannelKind; ch?: LeadChannel; owners: string[]; onClose: () => void; onSaved: (c: LeadChannel, isNew: boolean) => void; onError: (m: string) => void
}) {
  const [f, setF] = useState({ name: ch?.name ?? KINDS[kind].label, assignTo: ch?.assignTo ?? '', autoTask: ch?.autoTask ?? true, pageAccessToken: '', appSecret: '', defaultCampaign: ch?.defaultCampaign ?? '' })
  const [names, setNames] = useState<{ id: string; name: string }[]>(() => Object.entries(ch?.campaignNames ?? {}).map(([id, name]) => ({ id, name })))
  const [saving, setSaving] = useState(false)
  const fe = useFieldErrors(f)
  const setName = (i: number, patch: Partial<{ id: string; name: string }>) => setNames(p => p.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  async function save() {
    if (!fe.validate({ name: !f.name.trim() && 'Channel name is required.' })) return
    setSaving(true)
    try {
      const body = { ...f, kind, ...(kind === 'google' ? { campaignNames: names.filter(r => r.id.trim() || r.name.trim()) } : {}) }
      const c = ch ? await api.put<LeadChannel>(`/crm/channels/${ch.id}`, body) : await api.post<LeadChannel>('/crm/channels', body)
      onSaved(c, !ch)
    } catch (e) { onError(errText(e)) }
    finally { setSaving(false) }
  }
  return (
    <div className="coa-modal-overlay">
      <div className="coa-modal" style={{ width: 'min(560px,95vw)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="coa-modal-header"><span>{ch ? 'Edit channel' : `Connect ${KINDS[kind].label}`}</span><button className="coa-modal-close" onClick={onClose} disabled={saving}><X size={16}/></button></div>
        <form className="coa-modal-body" onSubmit={e => { e.preventDefault(); void save() }}>
          <div className="coa-form-grid crm-form" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            <label className="coa-label full">Channel name <span className="req">*</span><input maxLength={120} className={fe.cls('name', 'coa-input')} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Diwali sale – Instagram" autoFocus/><FieldError msg={fe.errors.name}/></label>
            <label className="coa-label">Assign new leads to<input maxLength={120} className="coa-input" list="crm-owners" value={f.assignTo} onChange={e => setF({ ...f, assignTo: e.target.value })} placeholder="Sales person (optional)"/></label>
            <label className="crm-checkline" style={{ alignSelf: 'end', paddingBottom: '0.55rem' }}><input type="checkbox" checked={f.autoTask} onChange={e => setF({ ...f, autoTask: e.target.checked })}/> Create a "call this lead" task</label>
            <label className="coa-label full">Default campaign <span className="crm-sub">— used when a lead arrives without one</span>
              <input className="coa-input" value={f.defaultCampaign} onChange={e => setF({ ...f, defaultCampaign: e.target.value })} maxLength={160}
                placeholder={kind === 'website' ? 'e.g. Website enquiries (UTM campaign in the page link wins)' : kind === 'google' ? 'e.g. Google Ads (used only if Google sends no campaign)' : 'e.g. Diwali sale 2026'}/></label>
            {kind === 'google' && (
              <div className="coa-label full">Campaign names <span className="crm-sub">— Google sends only the campaign ID; add the name to show on leads</span>
                <div className="crm-names">
                  {names.length === 0 && <p className="crm-note">No names yet — leads show as "Campaign 12345". Find the ID in Google Ads → Campaigns (add the "Campaign ID" column).</p>}
                  {names.map((r, i) => (
                    <div key={i} className="crm-names-row">
                      <input maxLength={255} className="coa-input" value={r.id} onChange={e => setName(i, { id: e.target.value.replace(/\s/g, '') })} placeholder="Campaign ID" inputMode="numeric" aria-label="Campaign ID"/>
                      <input className="coa-input" value={r.name} onChange={e => setName(i, { name: e.target.value })} placeholder="Campaign name, e.g. Billing software – Search" aria-label="Campaign name" maxLength={160}/>
                      <button type="button" className="coa-btn-edit" style={{ color: '#dc2626' }} title="Remove" onClick={() => setNames(p => p.filter((_, j) => j !== i))}><Trash2 size={13}/></button>
                    </div>
                  ))}
                  <button type="button" className="coa-btn-outline crm-btn-sm" onClick={() => setNames(p => [...p, { id: '', name: '' }])}><Plus size={13}/> Add campaign name</button>
                </div>
                {ch && <span className="crm-sub">Leads already received with these IDs are renamed when you save.</span>}
              </div>
            )}
            {kind === 'meta' && <>
              <label className="coa-label full">Page access token {ch?.hasPageToken && <span className="crm-sub"> · saved — leave blank to keep</span>}
                <input maxLength={255} className="coa-input" type="password" autoComplete="off" value={f.pageAccessToken} onChange={e => setF({ ...f, pageAccessToken: e.target.value })} placeholder="EAAG… (needs leads_retrieval permission)"/></label>
              <label className="coa-label full">App secret <span className="crm-sub">(recommended — verifies the message really came from Meta)</span>{ch?.hasAppSecret && <span className="crm-sub"> · saved</span>}
                <input maxLength={255} className="coa-input" type="password" autoComplete="off" value={f.appSecret} onChange={e => setF({ ...f, appSecret: e.target.value })} placeholder="From your Meta app → Settings → Basic"/></label>
              <p className="crm-note full"><KeyRound size={12}/> Tokens are stored encrypted and never shown again. You can add them later from Edit.</p>
            </>}
            <datalist id="crm-owners">{owners.map(o => <option key={o} value={o}/>)}</datalist>
          </div>
          <button type="submit" style={{ display: 'none' }} aria-hidden tabIndex={-1}/>
        </form>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="coa-btn-primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : ch ? 'Save' : 'Connect'}</button>
        </div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// Setup guide + test
// ═════════════════════════════════════════════════════════════════════════════
const SAMPLE = { name: 'Test Lead', email: 'test.lead@example.com', phone: '+91 90000 00000', company: 'Example Traders', message: 'This is a test enquiry', campaign: 'Test campaign' }

function formSnippet(endpoint: string) {
  return `<form id="lead-form">
  <input name="name" placeholder="Your name" required>
  <input name="phone" placeholder="Phone" required>
  <input name="email" type="email" placeholder="Email">
  <input name="company" placeholder="Company">
  <textarea name="message" placeholder="How can we help?"></textarea>
  <input name="_hp" style="display:none" tabindex="-1" autocomplete="off">
  <button type="submit">Send enquiry</button>
  <p id="lead-form-msg"></p>
</form>
<script>
document.getElementById('lead-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  var form = this, data = Object.fromEntries(new FormData(form));
  var q = new URLSearchParams(location.search);
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { if (q.get(k)) data[k] = q.get(k); });
  data.page = location.href;
  var r = await fetch('${endpoint}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  var j = await r.json().catch(function () { return {}; });
  document.getElementById('lead-form-msg').textContent = j.message || (r.ok ? 'Thank you!' : 'Please try again.');
  if (r.ok) form.reset();
});
</script>`
}

function SetupGuide({ ch, canWrite, log, onClose, onChanged, onTested, onError, onSuccess }: {
  ch: LeadChannel; canWrite: boolean; log: CaptureEvent[]; onClose: () => void; onChanged: (c: LeadChannel) => void; onTested: () => void; onError: (m: string) => void; onSuccess: (m: string) => void
}) {
  const { copied, copy } = useCopy()
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const isLocal = /\/\/(localhost|127\.0\.0\.1)/.test(ch.endpoint)

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  async function sendTest() {
    setBusy('test'); setResult(null)
    try {
      const body = ch.kind === 'google'
        ? { google_key: ch.googleKey, is_test: true, lead_id: 'TEST', user_column_data: [{ column_id: 'FULL_NAME', string_value: SAMPLE.name }, { column_id: 'EMAIL', string_value: SAMPLE.email }, { column_id: 'PHONE_NUMBER', string_value: SAMPLE.phone }] }
        : { ...SAMPLE, _test: true }
      const r = await fetch(ch.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({})) as { error?: string }
      setResult(r.ok ? { ok: true, text: 'Test received — the link works. It is in the capture log and was not added to your leads.' } : { ok: false, text: j.error ?? `The link answered ${r.status}.` })
      onTested()
    } catch { setResult({ ok: false, text: 'Could not reach the link from this browser.' }) }
    finally { setBusy('') }
  }
  async function check() {
    setBusy('check'); setResult(null)
    try { const r = await api.post<{ message: string }>(`/crm/channels/${ch.id}/check`, {}); setResult({ ok: true, text: r.message }) }
    catch (e) { setResult({ ok: false, text: errText(e) }) }
    finally { setBusy('') }
  }
  async function rotate() {
    if (!window.confirm('Create a new private link? The current link stops working straight away and must be replaced everywhere it is used.')) return
    setBusy('rotate')
    try { const c = await api.post<LeadChannel>(`/crm/channels/${ch.id}/rotate`, {}); onChanged(c); onSuccess('New link created — update it where the old one was used.') }
    catch (e) { onError(errText(e)) }
    finally { setBusy('') }
  }

  const steps: ReactNode[] = ch.kind === 'meta' ? [
    <>In <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">Meta for Developers <ExternalLink size={11}/></a>, open your app → <b>Webhooks</b> → choose <b>Page</b> → <b>Subscribe to this object</b>.</>,
    <>Paste the <b>Callback URL</b> and <b>Verify token</b> below, click <b>Verify and save</b>, then subscribe to the <b>leadgen</b> field.</>,
    <>Create a <b>Page access token</b> with <code>leads_retrieval</code>, <code>pages_manage_metadata</code>, <code>pages_show_list</code> and <code>pages_read_engagement</code>, and add it with <b>Edit</b> (also the App secret).</>,
    <>Subscribe the app to your Page and test with Meta's <a href="https://developers.facebook.com/tools/lead-ads-testing" target="_blank" rel="noreferrer">Lead Ads Testing Tool <ExternalLink size={11}/></a>. Leads from Instagram ads are labelled <b>Instagram Ads</b> automatically.</>,
  ] : ch.kind === 'google' ? [
    <>In Google Ads, open the campaign → <b>Assets</b> → your <b>Lead form</b> → <b>Lead delivery options</b>.</>,
    <>Under <b>Webhook integration</b>, paste the <b>Webhook URL</b> and <b>Key</b> below.</>,
    <>Click <b>Send test data</b> in Google Ads — it shows up in the capture log as a test.</>,
    <>Google sends the campaign <b>ID</b>, not its name. Add names under <b>Edit → Campaign names</b> so leads show "Billing software – Search" instead of "Campaign 12345".</>,
  ] : ch.kind === 'linkedin' || ch.kind === 'tiktok' ? [
    <>In <b>Zapier</b> (or Make / Pabbly), create a Zap with the trigger <b>{ch.kind === 'linkedin' ? 'LinkedIn Ads → New Lead Gen Form Response' : 'TikTok Lead Generation → New Lead'}</b>.</>,
    <>Add the action <b>Webhooks by Zapier → POST</b>, paste the URL below and choose <b>JSON</b>.</>,
    <>Map the fields: <code>name</code> (or <code>first_name</code> + <code>last_name</code>), <code>email</code>, <code>phone</code>, <code>company</code>, <code>campaign</code>, <code>ad_name</code>. Extra questions can be sent as they are — they are kept on the lead.</>,
    <>No Zapier? Download leads from {ch.kind === 'linkedin' ? 'Campaign Manager' : 'TikTok Ads Manager'} as CSV and use <b>Import a CSV file</b>.</>,
  ] : ch.kind === 'website' ? [
    <>Copy the form below into your website (any page builder that accepts HTML: WordPress, Wix, Shopify, plain HTML).</>,
    <>Style it like the rest of your site — keep the field names. UTM tags in the page address (<code>?utm_campaign=…</code>) are captured automatically.</>,
    <>Already have a form? Point it to the URL below (JSON or normal form post). Add a hidden <code>_redirect</code> field to send visitors to your thank-you page.</>,
  ] : [
    <>Send a <b>POST</b> request with JSON (or a normal form post) to the URL below — from WhatsApp tools, email parsers, IndiaMART / JustDial forwarders, or your own software.</>,
    <>Fields understood: <code>name</code>, <code>first_name</code>, <code>last_name</code>, <code>email</code>, <code>phone</code>, <code>company</code>, <code>message</code>, <code>campaign</code>, <code>ad_name</code>, <code>utm_*</code>, and <code>source</code> (e.g. "WhatsApp"). Anything else is kept on the lead's notes.</>,
    <>Send an array to deliver up to 50 leads in one request.</>,
  ]

  const curl = `curl -X POST '${ch.endpoint}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name":"Ravi Kumar","phone":"+91 98400 00000","email":"ravi@example.com","source":"WhatsApp","message":"Need a quote"}'`

  return (
    <div className="coa-modal-overlay">
      <div className="coa-modal crm-setup" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Set up ${ch.name}`}>
        <div className="coa-modal-header"><span>Set up · {ch.name}</span><button className="coa-modal-close" onClick={onClose}><X size={16}/></button></div>
        <div className="coa-modal-body crm-setup-body">
          <div className="crm-setup-main">
            <div className="crm-setup-title">
              {ch.kind === 'meta' ? <span className="crm-kind-pair"><SourceMark source="Facebook Ads" size={34}/><SourceMark source="Instagram Ads" size={34}/></span> : ch.kind === 'webhook' ? <span className="crm-srcmark" style={{ width: 34, height: 34, background: '#475569' }}><Webhook size={18}/></span> : <SourceMark source={KINDS[ch.kind].source} size={34}/>}
              <div><b>{KINDS[ch.kind].label}</b><small>{KINDS[ch.kind].via} · {ch.active ? <span style={{ color: '#16a34a' }}>Live</span> : <span style={{ color: '#d97706' }}>Paused</span>}</small></div>
            </div>
            {isLocal && <div className="crm-setup-warn"><AlertTriangle size={14}/> This link points to this computer (localhost). Ad platforms can reach it only once the app runs on your public domain — set <code>PUBLIC_API_URL</code> on the server.</div>}
            <ol className="crm-steps">{steps.map((s, i) => <li key={i}><span>{i + 1}</span><div>{s}</div></li>)}</ol>
            <CopyField label={ch.kind === 'meta' ? 'Callback URL' : ch.kind === 'google' ? 'Webhook URL' : 'Lead URL'} value={ch.endpoint} k="url" copy={copy} copied={copied}/>
            {ch.kind === 'meta' && <CopyField label="Verify token" value={ch.verifyToken} k="verify" copy={copy} copied={copied}/>}
            {ch.kind === 'google' && <CopyField label="Key" value={ch.googleKey} k="gkey" copy={copy} copied={copied}/>}
            {ch.kind === 'website' && <CopyField label="Form code" value={formSnippet(ch.endpoint)} k="snippet" copy={copy} copied={copied}/>}
            {ch.kind === 'webhook' && <CopyField label="Example request" value={curl} k="curl" copy={copy} copied={copied}/>}
            {ch.kind === 'meta' && (
              <div className="crm-setup-secrets">
                <span className={ch.hasPageToken ? 'ok' : 'bad'}>{ch.hasPageToken ? <CheckCircle2 size={13}/> : <AlertTriangle size={13}/>} Page access token {ch.hasPageToken ? 'saved' : 'not added yet'}</span>
                <span className={ch.hasAppSecret ? 'ok' : 'warn'}>{ch.hasAppSecret ? <CheckCircle2 size={13}/> : <AlertTriangle size={13}/>} App secret {ch.hasAppSecret ? 'saved' : 'not added (recommended)'}</span>
              </div>
            )}
          </div>

          <aside className="crm-setup-side">
            <div className="crm-section-title">Test the connection</div>
            <p className="crm-note">{ch.kind === 'meta' ? 'Check that the saved Page token works, then send a lead with Meta\'s testing tool.' : 'Sends a sample lead to the link. It is logged as a test and not added to your leads.'}</p>
            <div className="crm-setup-actions">
              {ch.kind === 'meta'
                ? <button className="coa-btn-primary" disabled={!!busy || !canWrite} onClick={() => void check()}><PlugZap size={13}/> {busy === 'check' ? 'Checking…' : 'Check connection'}</button>
                : <button className="coa-btn-primary" disabled={!!busy || !ch.active} onClick={() => void sendTest()}><Send size={13}/> {busy === 'test' ? 'Sending…' : 'Send test lead'}</button>}
              {canWrite && <button className="coa-btn-outline" disabled={!!busy} onClick={() => void rotate()}><RefreshCw size={13}/> New link</button>}
            </div>
            {!ch.active && ch.kind !== 'meta' && <p className="crm-note" style={{ color: '#d97706' }}>The channel is paused — turn it on to test.</p>}
            {result && <div className={`crm-setup-result ${result.ok ? 'ok' : 'bad'}`}>{result.ok ? <CheckCircle2 size={14}/> : <AlertTriangle size={14}/>} {result.text}</div>}

            <div className="crm-section-title" style={{ marginTop: '0.6rem' }}>Recent activity</div>
            {log.length === 0 ? <p className="crm-muted">Nothing received on this channel yet.</p> : (
              <ul className="crm-setup-log">
                {log.slice(0, 8).map(e => {
                  const st = STATUS_STYLE[e.status]
                  return <li key={e.id}><span className="badge crm-st" style={tint(st.color)}>{st.icon} {st.label}</span><div><b>{e.leadName ?? e.message}</b><small>{when(e.receivedAt)}</small></div></li>
                })}
              </ul>
            )}
            <div className="crm-setup-stats"><div><b>{ch.leadCount}</b><small>leads received</small></div><div><b>{ch.lastLeadAt ? day(ch.lastLeadAt) : '—'}</b><small>last lead</small></div></div>
          </aside>
        </div>
        <div className="coa-modal-footer"><button className="coa-btn-primary" onClick={onClose}>Done</button></div>
      </div>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════════════════
// CSV import
// ═════════════════════════════════════════════════════════════════════════════
/** RFC 4180-ish CSV parser (quoted fields, "" escapes, CRLF / LF, comma / semicolon / tab) */
function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const head = src.split(/\r?\n/, 1)[0] ?? ''
  const delim = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0]!
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++ } else q = false }
      else cur += c
    } else if (c === '"') q = true
    else if (c === delim) { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some(v => v.trim())) rows.push(row)
      row = []
    } else cur += c
  }
  row.push(cur)
  if (row.some(v => v.trim())) rows.push(row)
  return rows
}
const FIELDS: { key: string; label: string; guess: RegExp }[] = [
  { key: 'name', label: 'Full name', guess: /^(full[\s_]?name|name|contact[\s_]?name|lead[\s_]?name)$/i },
  { key: 'first_name', label: 'First name', guess: /^first[\s_]?name$/i },
  { key: 'last_name', label: 'Last name', guess: /^(last[\s_]?name|surname)$/i },
  { key: 'email', label: 'Email', guess: /e-?mail/i },
  { key: 'phone', label: 'Phone', guess: /(phone|mobile|whats ?app|contact[\s_]?no)/i },
  { key: 'company', label: 'Company', guess: /(company|organi[sz]ation|business)/i },
  { key: 'campaign', label: 'Campaign', guess: /campaign/i },
  { key: 'ad_name', label: 'Ad', guess: /^(ad[\s_]?name|ad|creative|ad[\s_]?set[\s_]?name)$/i },
  { key: 'message', label: 'Message', guess: /(message|comment|note|enquiry|inquiry|requirement)/i },
]

function ImportCsv({ owners, onClose, onDone, onError }: { owners: string[]; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<string[][]>([])
  const [map, setMap] = useState<Record<string, number>>({})
  const [source, setSource] = useState('Facebook Ads')
  const [campaign, setCampaign] = useState('')
  const [assignTo, setAssignTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ created: number; duplicates: number; skipped: number; problems: string[] } | null>(null)
  const header = rows[0] ?? []
  const data = rows.slice(1)

  function load(f: File) {
    if (f.size > 3 * 1024 * 1024) { onError('Choose a CSV file under 3 MB.'); return }
    const r = new FileReader()
    r.onload = () => {
      const parsed = parseCsv(String(r.result ?? ''))
      if (parsed.length < 2) { onError('The file has no rows under the header.'); return }
      const h = parsed[0]!.map(x => x.trim())
      const m: Record<string, number> = {}
      for (const fd of FIELDS) { const i = h.findIndex((x, idx) => fd.guess.test(x) && !Object.values(m).includes(idx)); if (i >= 0) m[fd.key] = i }
      if (m.name !== undefined && (m.first_name !== undefined || m.last_name !== undefined)) delete m.name
      // Ads Manager exports say which platform each lead came from
      const plat = h.findIndex(x => /^platform$/i.test(x))
      if (plat >= 0 && parsed.slice(1).some(r2 => /^(ig|instagram)$/i.test(r2[plat] ?? ''))) setSource('Instagram Ads')
      setRows(parsed.map(r2 => r2.map(x => x.trim()))); setMap(m); setFile(f.name); setResult(null)
    }
    r.readAsText(f)
  }
  const mapped = data.map(r2 => {
    const o: Record<string, string> = {}
    const used = new Set(Object.values(map))
    for (const [k, i] of Object.entries(map)) if (r2[i]) o[k] = r2[i]!
    header.forEach((h, i) => { if (!used.has(i) && r2[i] && h && !/^(id|created_time|platform|is_organic|form_id|form_name|ad_id|adset_id|campaign_id)$/i.test(h)) o[h] = r2[i]! })
    return o
  })
  const usable = mapped.filter(o => o.email || o.phone).length

  async function run() {
    if (data.length > 2000) { onError('Import up to 2,000 rows at a time — split the file.'); return }
    setBusy(true)
    try {
      const r = await api.post<{ created: number; duplicates: number; skipped: number; problems: string[] }>('/crm/leads/import', { source, campaign, assignTo, rows: mapped })
      setResult(r)
      if (r.created) onDone(`${r.created} lead${r.created === 1 ? '' : 's'} imported${r.duplicates ? `, ${r.duplicates} already known` : ''}.`)
    } catch (e) { onError(errText(e)) }
    finally { setBusy(false) }
  }

  return (
    <div className="coa-modal-overlay">
      <div className="coa-modal crm-import" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Import leads">
        <div className="coa-modal-header"><span>Import leads from CSV</span><button className="coa-modal-close" onClick={onClose} disabled={busy}><X size={16}/></button></div>
        <div className="coa-modal-body">
          <label className={`crm-drop${file ? ' has' : ''}`}>
            <input type="file" accept=".csv,text/csv" onChange={e => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = '' }}/>
            <Upload size={20}/>
            {file ? <span><b>{file}</b> · {data.length} row{data.length === 1 ? '' : 's'} · <u>choose another file</u></span> : <span><b>Choose a CSV file</b> — exports from Meta Ads Manager, LinkedIn Campaign Manager, Google Ads, TikTok or a spreadsheet</span>}
          </label>
          {file && <>
            <div className="coa-form-grid crm-form" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: '0.9rem' }}>
              <label className="coa-label">Source<select className="coa-input" value={source} onChange={e => setSource(e.target.value)}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
              <label className="coa-label">Campaign <span className="crm-sub">(if not in the file)</span><input maxLength={160} className="coa-input" value={campaign} onChange={e => setCampaign(e.target.value)} placeholder="e.g. Diwali sale"/></label>
              <label className="coa-label">Assign to<input maxLength={120} className="coa-input" list="crm-owners-imp" value={assignTo} onChange={e => setAssignTo(e.target.value)} placeholder="Optional"/></label>
              <datalist id="crm-owners-imp">{owners.map(o => <option key={o} value={o}/>)}</datalist>
            </div>
            <div className="crm-section-title" style={{ margin: '0.9rem 0 0.5rem' }}>Match columns</div>
            <div className="crm-map-grid">
              {FIELDS.map(fd => (
                <label key={fd.key} className="coa-label">{fd.label}
                  <select className="coa-input" value={map[fd.key] ?? ''} onChange={e => { const m = { ...map }; if (e.target.value === '') delete m[fd.key]; else m[fd.key] = Number(e.target.value); setMap(m) }}>
                    <option value="">— not in file —</option>
                    {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <p className="crm-note" style={{ marginTop: '0.5rem' }}>Other columns (e.g. answers to your form questions) are kept on each lead's notes. Rows without an email or phone are skipped; people already in your leads are merged, not duplicated.</p>
            <div className="crm-section-title" style={{ margin: '0.9rem 0 0.5rem' }}>Preview · {usable} of {data.length} rows can be imported</div>
            <div className="coa-table-wrap crm-preview">
              <table className="coa-table">
                <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Company</th><th>Campaign</th></tr></thead>
                <tbody>{mapped.slice(0, 5).map((o, i) => (
                  <tr key={i}><td>{o.name || [o.first_name, o.last_name].filter(Boolean).join(' ') || '—'}</td><td>{o.email || '—'}</td><td>{o.phone || '—'}</td><td>{o.company || '—'}</td><td>{o.campaign || campaign || '—'}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </>}
          {result && (
            <div className="crm-import-result">
              <div><b style={{ color: '#16a34a' }}>{result.created}</b><small>new leads</small></div>
              <div><b style={{ color: '#7c3aed' }}>{result.duplicates}</b><small>already known (merged)</small></div>
              <div><b style={{ color: '#d97706' }}>{result.skipped}</b><small>skipped</small></div>
              {result.problems.length > 0 && <ul>{result.problems.map(p => <li key={p}>{p}</li>)}</ul>}
            </div>
          )}
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={busy}>{result ? 'Close' : 'Cancel'}</button>
          {!result && <button className="coa-btn-primary" onClick={() => void run()} disabled={busy || !usable}><Plus size={13}/> {busy ? 'Importing…' : `Import ${usable} lead${usable === 1 ? '' : 's'}`}</button>}
        </div>
      </div>
    </div>
  )
}
