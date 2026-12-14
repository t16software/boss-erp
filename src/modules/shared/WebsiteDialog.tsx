/**
 * Topbar "Website": open the organisation's saved website, save its address, or request a new
 * website from the BOSS ERP team. A request is raised as a Support ticket (category
 * "Website Request"), so the platform team answers it in the Support Portal.
 */
import { useEffect, useState } from 'react'
import { Globe, ExternalLink, Pencil, Sparkles, Link2, ArrowLeft, Check, X, Send } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError, EMAIL_RE, isPhone, scrollToFirstError } from './fieldErrors'
import PhoneInput from './PhoneInput'

type Props = {
  canEdit: boolean
  onClose: () => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  /** Open the Support Portal (to follow a request) */
  onOpenSupport: () => void
}

type Tenant = { id: number; name: string; website?: string | null; email?: string; phone?: string }
type View = 'loading' | 'home' | 'choose' | 'url' | 'request' | 'sent'

const PAGES = ['Home', 'About us', 'Products / Services', 'Gallery', 'Contact & map', 'Online store', 'Blog / News', 'Careers']
const BUDGETS = ['Under ₹15,000', '₹15,000 – ₹40,000', '₹40,000 – ₹1,00,000', 'Above ₹1,00,000', 'Not sure yet']

/** "example.com" → "https://example.com"; null when it isn't a usable web address */
function normaliseUrl(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`)
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || /\s/.test(v)) return null
    return u.toString().replace(/\/$/, '')
  } catch { return null }
}

export default function WebsiteDialog({ canEdit, onClose, onSuccess, onError, onOpenSupport }: Props) {
  const [tenant, setTenant] = useState<Tenant | null>(null)
  const [view, setView] = useState<View>('loading')
  const [url, setUrl] = useState('')
  const [urlError, setUrlError] = useState('')
  const [saving, setSaving] = useState(false)
  const [ticketNo, setTicketNo] = useState('')
  const [req, setReq] = useState({
    business: '', pages: ['Home', 'About us', 'Products / Services', 'Contact & map'] as string[],
    domain: '', budget: BUDGETS[4], contactName: '', contactPhone: '', contactEmail: '', notes: '',
  })
  const fe = useFieldErrors(req)

  useEffect(() => {
    api.get<Tenant[]>('/tenants')
      .then(rows => {
        const t = rows[0] ?? null
        setTenant(t)
        setUrl(t?.website ?? '')
        setReq(r => ({ ...r, contactEmail: t?.email ?? '', contactPhone: t?.phone ?? '' }))
        setView(t?.website ? 'home' : 'choose')
      })
      .catch(() => { onError('Could not load your organisation details'); onClose() })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const saveUrl = async () => {
    const clean = normaliseUrl(url)
    if (!clean) { setUrlError('Enter a web address like www.yourbusiness.com'); scrollToFirstError(); return }
    setSaving(true)
    try {
      const t = await api.put<Tenant>('/tenants/me/profile', { website: clean })
      setTenant(t); setUrl(clean); setView('home')
      onSuccess('Website address saved')
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not save the website address') }
    finally { setSaving(false) }
  }

  const sendRequest = async () => {
    const phone = req.contactPhone.trim(), email = req.contactEmail.trim()
    if (!fe.validate({
      business:     !req.business.trim() && 'Tell us briefly what your business does.',
      contactPhone: !phone && !email ? 'Add a phone number or email so we can reach you.' : !!phone && !isPhone(phone) && 'Enter a 10-digit phone number.',
      contactEmail: !!email && !EMAIL_RE.test(email) && 'Enter a valid email address.',
    })) return
    setSaving(true)
    const description = [
      `Website request from ${tenant?.name ?? 'organisation'}`,
      '',
      `Business: ${req.business.trim()}`,
      `Pages wanted: ${req.pages.length ? req.pages.join(', ') : 'Not specified'}`,
      `Preferred domain: ${req.domain.trim() || 'Needs help choosing one'}`,
      `Budget: ${req.budget}`,
      tenant?.website ? `Current website: ${tenant.website}` : 'Current website: none',
      `Contact: ${[req.contactName.trim(), req.contactPhone.trim(), req.contactEmail.trim()].filter(Boolean).join(' · ')}`,
      req.notes.trim() ? `\nNotes:\n${req.notes.trim()}` : '',
    ].join('\n').trim()
    try {
      const t = await api.post<{ ticketNo: string }>('/support/tickets', {
        subject: `${tenant?.website ? 'Website redesign' : 'New website'} request — ${tenant?.name ?? ''}`.slice(0, 200),
        description, category: 'Website Request', priority: 'Medium',
      })
      setTicketNo(t.ticketNo); setView('sent')
      onSuccess(`Website request ${t.ticketNo} sent`)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not send the request') }
    finally { setSaving(false) }
  }

  const togglePage = (p: string) => setReq(r => ({ ...r, pages: r.pages.includes(p) ? r.pages.filter(x => x !== p) : [...r.pages, p] }))
  const back = () => { setUrlError(''); setView(tenant?.website ? 'home' : 'choose') }
  const host = (u?: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : '' } catch { return u ?? '' } }

  return (
    <div className="coa-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="coa-modal web-dlg" role="dialog" aria-modal="true" aria-label="Website">
        <div className="coa-modal-header">
          <h4 className="coa-form-title web-dlg-title">
            {view !== 'home' && view !== 'choose' && view !== 'loading' && view !== 'sent' && (
              <button type="button" className="web-dlg-back" onClick={back} aria-label="Back"><ArrowLeft size={15}/></button>
            )}
            <Globe size={16}/> {view === 'request' ? 'Request a new website' : view === 'url' ? 'Your website address' : 'Website'}
          </h4>
          <button className="coa-modal-close" onClick={onClose} aria-label="Close"><X size={15}/></button>
        </div>

        <div className="coa-modal-body">
          {view === 'loading' && <p className="web-dlg-muted">Loading…</p>}

          {view === 'home' && tenant?.website && (
            <>
              <div className="web-site-card">
                <span className="web-site-icon"><Globe size={22}/></span>
                <span className="web-site-text">
                  <b>{host(tenant.website)}</b>
                  <a href={tenant.website} target="_blank" rel="noopener noreferrer">{tenant.website}</a>
                </span>
              </div>
              <div className="web-dlg-actions">
                <a className="coa-btn-primary web-dlg-btn" href={tenant.website} target="_blank" rel="noopener noreferrer" onClick={onClose}>
                  <ExternalLink size={14}/> Open website
                </a>
                {canEdit && <button type="button" className="coa-btn-outline web-dlg-btn" onClick={() => setView('url')}><Pencil size={14}/> Change address</button>}
                {canEdit && <button type="button" className="coa-btn-outline web-dlg-btn" onClick={() => setView('request')}><Sparkles size={14}/> Request a redesign</button>}
              </div>
            </>
          )}

          {view === 'choose' && (
            <>
              <p className="web-dlg-lead">Your organisation doesn't have a website saved yet.</p>
              <div className="web-choice-grid">
                <button type="button" className="web-choice" disabled={!canEdit} onClick={() => setView('url')}>
                  <span className="web-choice-icon"><Link2 size={22}/></span>
                  <b>I already have a website</b>
                  <span>Save its address so everyone can open it from here.</span>
                </button>
                <button type="button" className="web-choice web-choice--accent" disabled={!canEdit} onClick={() => setView('request')}>
                  <span className="web-choice-icon"><Sparkles size={22}/></span>
                  <b>Request a new website</b>
                  <span>Tell us what you need — our team will design and set it up for you.</span>
                </button>
              </div>
              {!canEdit && <p className="web-dlg-muted">Ask your administrator to add the website or request one.</p>}
            </>
          )}

          {view === 'url' && (
            <>
              <label className="web-field">
                <span>Website address</span>
                <input maxLength={255} autoFocus className={urlError ? 'input-error' : undefined} value={url} placeholder="www.yourbusiness.com"
                  onChange={e => { setUrl(e.target.value); setUrlError('') }}
                  onKeyDown={e => { if (e.key === 'Enter') void saveUrl() }}/>
                {urlError ? <small className="web-err field-error">{urlError}</small> : <small>https:// is added automatically</small>}
              </label>
              {normaliseUrl(url) && <p className="web-dlg-muted">Will open: <b>{normaliseUrl(url)}</b></p>}
            </>
          )}

          {view === 'request' && (
            <div className="web-form">
              <label className="web-field web-span">
                <span>What does your business do? <i className="req">*</i></span>
                <input className={fe.cls('business')} value={req.business} maxLength={200} placeholder="e.g. Office furniture and IT equipment supplier in Chennai"
                  onChange={e => setReq(r => ({ ...r, business: e.target.value }))}/>
              <FieldError msg={fe.errors.business}/></label>
              <div className="web-field web-span">
                <span>Pages you want</span>
                <div className="web-chips">
                  {PAGES.map(p => (
                    <button key={p} type="button" className={`web-chip${req.pages.includes(p) ? ' on' : ''}`} onClick={() => togglePage(p)}>
                      {req.pages.includes(p) && <Check size={12}/>} {p}
                    </button>
                  ))}
                </div>
              </div>
              <label className="web-field">
                <span>Preferred domain</span>
                <input value={req.domain} maxLength={80} placeholder="e.g. demotraders.in (leave blank if unsure)" onChange={e => setReq(r => ({ ...r, domain: e.target.value }))}/>
              </label>
              <label className="web-field">
                <span>Budget</span>
                <select value={req.budget} onChange={e => setReq(r => ({ ...r, budget: e.target.value }))}>
                  {BUDGETS.map(b => <option key={b}>{b}</option>)}
                </select>
              </label>
              <label className="web-field">
                <span>Contact person</span>
                <input value={req.contactName} maxLength={80} placeholder="Name" onChange={e => setReq(r => ({ ...r, contactName: e.target.value }))}/>
              </label>
              <label className="web-field">
                <span>Phone <i className="req">*</i></span>
                <PhoneInput className={fe.cls('contactPhone')} value={req.contactPhone} onChange={e => setReq(r => ({ ...r, contactPhone: e.target.value }))}/>
              <FieldError msg={fe.errors.contactPhone}/></label>
              <label className="web-field web-span">
                <span>Email</span>
                <input className={fe.cls('contactEmail')} type="email" value={req.contactEmail} maxLength={120} onChange={e => setReq(r => ({ ...r, contactEmail: e.target.value }))}/>
              <FieldError msg={fe.errors.contactEmail}/></label>
              <label className="web-field web-span">
                <span>Anything else?</span>
                <textarea rows={3} value={req.notes} maxLength={1500} placeholder="Websites you like, colours, features, timeline…" onChange={e => setReq(r => ({ ...r, notes: e.target.value }))}/>
              </label>
            </div>
          )}

          {view === 'sent' && (
            <div className="web-sent">
              <span className="web-sent-icon"><Check size={26}/></span>
              <b>Request {ticketNo} sent</b>
              <p>Our team will contact you shortly. You can follow the request and reply in the Support Portal.</p>
            </div>
          )}
        </div>

        <div className="coa-modal-footer">
          {view === 'url' && <>
            <button className="coa-btn-outline" onClick={back}>Cancel</button>
            <button className="coa-btn-primary" disabled={saving} onClick={() => void saveUrl()}>{saving ? 'Saving…' : 'Save website'}</button>
          </>}
          {view === 'request' && <>
            <button className="coa-btn-outline" onClick={back}>Cancel</button>
            <button className="coa-btn-primary" disabled={saving} onClick={() => void sendRequest()}><Send size={14}/> {saving ? 'Sending…' : 'Send request'}</button>
          </>}
          {view === 'sent' && <>
            <button className="coa-btn-outline" onClick={onClose}>Close</button>
            <button className="coa-btn-primary" onClick={() => { onOpenSupport(); onClose() }}>Open Support Portal</button>
          </>}
          {(view === 'home' || view === 'choose') && <button className="coa-btn-outline" onClick={onClose}>Close</button>}
        </div>
      </div>
    </div>
  )
}
