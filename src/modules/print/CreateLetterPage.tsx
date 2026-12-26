/**
 * Create Letter — compose a business letter, memo or certificate on the company letterhead and
 * print it on A4. Opened from the topbar "Quick Access" menu (/create-letter, ?format=memo,
 * ?template=offer). Starts from a built-in template or one the organisation saved.
 * Letters are saved (Save, and automatically before Print / Email) with an LTR-0001 style
 * reference, listed under "Saved letters" and reopened later (?letter=<id>).
 */
import { useState, useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Mail, Printer, Bold, List, ListOrdered, Save, Trash2, X, Send, FolderOpen, FilePlus, Search } from 'lucide-react'
import { api } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { loadTemplateData, templateFor, peekTemplateData, peekTemplate, FONT_STACK, fontScale, type TemplateConfig } from '../../services/docTemplates'
import { BUILT_IN_TEMPLATES, LETTER_TOKENS, type LetterFormat, type LetterTemplate } from './letterTemplates'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import { documentHtml } from '../../services/mailDoc'
import './CreateLetterPage.css'
import { Watermark } from '../shared/DocTemplateParts'
import { BossStripe, BossTagline, BossContact, BossWatermark, BossMeta, BossTo, BossSubject, BossSign, BossFooter } from './BossLetterParts'
import { verifyQr, verifyPageUrl, verifyShortUrl, useVerifyCode } from '../../services/verifyLink'
import { RecordInternalNotes } from '../shared/InternalNotes'

type Company = {
  name: string; address: string; phone: string; email: string; gstNo: string; tagline: string
  logoUrl?: string; logoText?: string; primary: string; website?: string
}

type LetterData = {
  format: LetterFormat
  date: string; refNo: string
  toName: string; toDesignation: string; toAddress: string
  subject: string; salutation: string; body: string; closing: string
  signatoryName: string; signatoryTitle: string
}

type Party = { id: number; code: string; name: string; address?: string; status?: string; deletedAt?: string | null; kind: 'customer' | 'vendor' }

/** A row of /api/letters; opening one also returns `data` (the full LetterData) */
type SavedLetter = {
  id: number; refNo: string; format: LetterFormat; letterDate: string | null
  toName: string; subject: string; templateId: string; createdBy: string; updatedAt: string
  data?: Partial<LetterData>
}

/** Keep ?letter=<id> in the address bar so a refresh reopens the same letter */
const setUrlLetter = (id: number | null) => {
  const u = new URL(window.location.href)
  if (id) u.searchParams.set('letter', String(id)); else u.searchParams.delete('letter')
  window.history.replaceState(null, '', u)
}

const FORMATS: { key: LetterFormat; label: string }[] = [
  { key: 'plain', label: 'Letter' }, { key: 'formal', label: 'Formal' },
  { key: 'memo', label: 'Memo' },    { key: 'certificate', label: 'Certificate' },
]

const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 2026-12-07 → 7 December 2026 */
const longDate = (iso: string) => iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

const fromTemplate = (tpl: LetterTemplate, keep: Partial<LetterData>): LetterData => ({
  date: toIso(new Date()), refNo: '', toName: '', toDesignation: '', toAddress: '', signatoryName: '', signatoryTitle: '',
  ...keep,
  format: tpl.format, subject: tpl.subject, salutation: tpl.salutation, body: tpl.body, closing: tpl.closing,
})

/** Render body text: blank line = new paragraph, "• " / "- " / "1. " lines = lists, **bold** */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part)
}
function RichText({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/)
  return (
    <>
      {blocks.map((block, bi) => {
        const lines = block.split('\n')
        const bullet = lines.every(l => /^\s*[•\-*]\s+/.test(l))
        const numbered = lines.every(l => /^\s*\d+[.)]\s+/.test(l))
        if (bullet) return <ul key={bi}>{lines.map((l, i) => <li key={i}>{inline(l.replace(/^\s*[•\-*]\s+/, ''))}</li>)}</ul>
        if (numbered) return <ol key={bi}>{lines.map((l, i) => <li key={i}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>)}</ol>
        return <p key={bi}>{lines.map((l, i) => <span key={i}>{i > 0 && <br/>}{inline(l)}</span>)}</p>
      })}
    </>
  )
}

/* Form helpers — module level so inputs keep focus while typing */
function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="lt-section">
      <header><span>{title}</span>{action}</header>
      <div className="lt-section-body">{children}</div>
    </section>
  )
}
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="lt-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

/** Letterhead company block and seal from the Letter Pad design */
const padCompany = (tpl: TemplateConfig): Company => ({
  name: tpl.companyName, address: tpl.address, phone: tpl.phone, email: tpl.email, gstNo: tpl.gstNumber, tagline: tpl.tagline, website: tpl.website,
  logoUrl: tpl.showLogo ? tpl.logoUrl || undefined : undefined, primary: tpl.primaryColor,
})
const padSeal = (tpl: TemplateConfig) => ({ sealUrl: tpl.showStamp ? tpl.stampUrl : '', signatureUrl: tpl.showSignature ? tpl.signatureUrl : '' })

/* ─── Page ──────────────────────────────────────────────────────────────── */
export default function CreateLetterPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const startTpl = useMemo(() => {
    const byId = BUILT_IN_TEMPLATES.find(x => x.id === params.get('template'))
    if (byId) return byId
    const fmt = params.get('format') as LetterFormat | null
    return (fmt && BUILT_IN_TEMPLATES.find(x => x.format === fmt && x.id !== 'blank')) || BUILT_IN_TEMPLATES[0]
  }, [params])

  // The organisation's remembered Letter Pad design at once (refreshed from the server below),
  // so the letterhead never shows the default design first
  const [startPad] = useState(() => peekTemplate('letterpad'))
  const [company, setCompany] = useState<Company>(() => padCompany(startPad))
  const [seal, setSeal]       = useState(() => padSeal(startPad))
  const [showSeal, setShowSeal] = useState(true)
  /** The organisation's saved Letter Pad template (Business Control → Templates), if any */
  const [pad, setPad] = useState<TemplateConfig | null>(() => peekTemplateData() ? startPad : null)
  const [parties, setParties] = useState<Party[]>([])
  const [saved, setSaved]     = useState<LetterTemplate[]>([])
  const [tplId, setTplId]     = useState(startTpl.id)
  /** No ?format / ?template / ?letter in the link: a new letter starts in the Letter Pad template's format */
  const padFormat = !params.has('format') && !params.has('template') && !params.has('letter')
  const [d, setD]             = useState<LetterData>(() => {
    const start = fromTemplate(startTpl, {})
    return padFormat ? { ...start, format: startPad.letterFormat } : start
  })
  const [pristine, setPristine] = useState(true)
  const [toSearch, setToSearch] = useState(false)
  const [saveName, setSaveName] = useState<string | null>(null)
  const nameFe = useFieldErrors({ saveName })
  const [notice, setNotice]   = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const [emailing, setEmailing] = useState(false)
  // Saved letters: this letter's id once saved, a snapshot of it as last saved, and the list panel
  const [letterId, setLetterId]   = useState<number | null>(null)
  const [savedSnap, setSavedSnap] = useState<string | null>(null)
  const [saving, setSaving]       = useState(false)
  const [showList, setShowList]   = useState(false)
  const [letters, setLetters]     = useState<SavedLetter[] | null>(null)
  const [listQuery, setListQuery] = useState('')
  const [nextRef, setNextRef]     = useState('')
  // Organisation code for the "Verify with us" QR (BOSS design): /verify/<code>?doc=<ref no>
  const orgCode = useVerifyCode()

  useEffect(() => {
    const get = <T,>(url: string) => api.get<T>(url).catch(() => null)
    // Company (Settings → General), logo (Settings → Branding), colour / font / seal / signature (Brand Kit)
    // and the Letter Pad options (Business Control → Templates)
    loadTemplateData().then(data => {
      const tpl = templateFor('letterpad', data)
      setPad(tpl)
      setSeal(padSeal(tpl))
      setCompany(padCompany(tpl))
      // The saved format may differ from the remembered one — move an untouched letter over to it
      if (padFormat) setD(p => (p.body.trim() || p.subject.trim() ? p : { ...p, format: tpl.letterFormat }))
    })
    get<LetterTemplate[]>('/config/letter-templates').then(x => Array.isArray(x) && setSaved(x))
    Promise.all([get<Party[]>('/customers'), get<Party[]>('/vendors')]).then(([c, v]) => {
      const live = (list: Party[] | null, kind: Party['kind']) =>
        (list ?? []).filter(p => !p.deletedAt && p.status !== 'Inactive').map(p => ({ ...p, kind }))
      setParties([...live(c, 'customer'), ...live(v, 'vendor')])
    })
  }, [padFormat])   // fixed for the page's life — runs once

  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(null), 3500); return () => clearTimeout(id) }, [notice])

  // ── Saved letters ─────────────────────────────────────────────────────────
  const hasContent = !!(d.body.trim() || d.subject.trim())
  const dirty = letterId ? savedSnap !== JSON.stringify(d) : !pristine && hasContent

  const refreshNextRef = () => { api.get<{ refNo: string }>('/letters/next-ref').then(r => setNextRef(r.refNo)).catch(() => {}) }
  const loadLetters = () => { api.get<SavedLetter[]>('/letters').then(setLetters).catch(() => setLetters([])) }

  const openLetter = async (id: number, ask = true) => {
    if (ask && dirty && !window.confirm('Discard the unsaved changes to this letter?')) return
    try {
      const l = await api.get<SavedLetter>(`/letters/${id}`)
      const data: LetterData = { ...fromTemplate(BUILT_IN_TEMPLATES[0], {}), ...l.data, refNo: l.refNo }
      setD(data); setLetterId(l.id); setSavedSnap(JSON.stringify(data)); setPristine(true)
      if (l.templateId) setTplId(l.templateId)
      setShowList(false); setUrlLetter(l.id)
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not open the letter' })
      if (!ask) setUrlLetter(null)
    }
  }

  useEffect(() => {
    refreshNextRef()
    const id = Number(params.get('letter'))
    if (id) void openLetter(id, false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Warn before closing the tab with unsaved changes
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  /** Save (create or update). The server fills in the next LTR-xxxx reference when Ref No is empty. */
  const saveLetter = async (): Promise<boolean> => {
    if (!hasContent) { setNotice({ kind: 'err', text: 'Write the letter before saving it' }); return false }
    setSaving(true)
    try {
      const body = { data: d, templateId: tplId }
      const out = letterId ? await api.put<SavedLetter>(`/letters/${letterId}`, body) : await api.post<SavedLetter>('/letters', body)
      const data = { ...d, refNo: out.refNo }
      // Commit now, so a print that follows shows the assigned reference
      flushSync(() => { setD(data); setLetterId(out.id); setSavedSnap(JSON.stringify(data)) })
      setUrlLetter(out.id)
      setNotice({ kind: 'ok', text: `Saved as ${out.refNo}` })
      refreshNextRef()
      if (letters) loadLetters()
      return true
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save the letter' })
      return false
    } finally {
      setSaving(false)
    }
  }
  /** Print and Email record the letter first, so everything sent out is in Saved letters */
  const saveIfNeeded = async () => { if (hasContent && (dirty || !letterId)) await saveLetter() }

  const deleteLetter = async (l: SavedLetter) => {
    if (!window.confirm(`Delete letter ${l.refNo}${l.subject ? ` — ${l.subject}` : ''}? This cannot be undone.`)) return
    try {
      await api.delete(`/letters/${l.id}`)
      setLetters(list => (list ?? []).filter(x => x.id !== l.id))
      if (l.id === letterId) { setLetterId(null); setSavedSnap(null); setUrlLetter(null); setD(p => ({ ...p, refNo: '' })) }
      setNotice({ kind: 'ok', text: `Deleted ${l.refNo}` })
      refreshNextRef()
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not delete the letter' })
    }
  }

  const listed = useMemo(() => {
    const q = listQuery.trim().toLowerCase()
    return (letters ?? []).filter(l => !q || [l.refNo, l.toName, l.subject].some(s => s.toLowerCase().includes(q)))
  }, [letters, listQuery])

  const upd = <K extends keyof LetterData>(k: K, v: LetterData[K]) => { setD(p => ({ ...p, [k]: v })); setPristine(false) }

  const allTemplates = useMemo(() => [...BUILT_IN_TEMPLATES, ...saved.map(s => ({ ...s, category: 'Saved templates' }))], [saved])
  const groups = useMemo(() => {
    const m = new Map<string, LetterTemplate[]>()
    allTemplates.forEach(x => m.set(x.category, [...(m.get(x.category) ?? []), x]))
    return [...m.entries()]
  }, [allTemplates])
  const currentTpl = allTemplates.find(x => x.id === tplId)

  const applyTemplate = (id: string) => {
    const tpl = allTemplates.find(x => x.id === id)
    if (!tpl) return
    if (!pristine && !window.confirm(`Replace the subject and body with the "${tpl.name}" template? Recipient and signatory are kept.`)) return
    setTplId(id)
    setD(p => fromTemplate(tpl, { date: p.date, refNo: p.refNo, toName: p.toName, toDesignation: p.toDesignation, toAddress: p.toAddress, signatoryName: p.signatoryName, signatoryTitle: p.signatoryTitle }))
    setPristine(true)
  }

  // {tokens} → this letter's values
  const fill = (text: string) => text
    .replace(/\{recipient\}/g, d.toName || '[Recipient name]')
    .replace(/\{company\}/g, company.name || 'our company')
    .replace(/\{date\}/g, longDate(d.date))
    .replace(/\{ref\}/g, d.refNo || '[Ref No]')
    .replace(/\{signatory\}/g, d.signatoryName || company.name)
    .replace(/\{designation\}/g, d.signatoryTitle || 'Authorised Signatory')

  // ── Body editing helpers ──────────────────────────────────────────────────
  const editBody = (fn: (text: string, start: number, end: number) => { text: string; caret: number }) => {
    const el = bodyRef.current
    if (!el) return
    const { text, caret } = fn(d.body, el.selectionStart, el.selectionEnd)
    upd('body', text)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret, caret) })
  }
  const insert = (s: string) => editBody((t, a, b) => ({ text: t.slice(0, a) + s + t.slice(b), caret: a + s.length }))
  const makeBold = () => editBody((t, a, b) => {
    const sel = t.slice(a, b) || 'bold text'
    return { text: `${t.slice(0, a)}**${sel}**${t.slice(b)}`, caret: a + sel.length + 4 }
  })
  const listItem = (numbered: boolean) => editBody((t, a) => {
    const lineStart = t.lastIndexOf('\n', a - 1) + 1
    const prefix = numbered ? '1. ' : '• '
    const atLineStart = lineStart === a && (a === 0 || t[a - 1] === '\n')
    const s = atLineStart ? prefix : `\n${prefix}`
    return { text: t.slice(0, a) + s + t.slice(a), caret: a + s.length }
  })

  // ── Recipient picker ──────────────────────────────────────────────────────
  const toMatches = useMemo(() => {
    const q = d.toName.trim().toLowerCase()
    return (q ? parties.filter(p => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : parties).slice(0, 8)
  }, [parties, d.toName])

  // ── Saved templates ───────────────────────────────────────────────────────
  const persist = async (list: LetterTemplate[], ok: string) => {
    try {
      const out = await api.put<LetterTemplate[]>('/config/letter-templates', list.map(({ builtIn: _b, ...x }) => x))
      setSaved(out); setNotice({ kind: 'ok', text: ok })
      return out
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save the template' })
      return null
    }
  }
  const saveTemplate = async () => {
    const name = (saveName ?? '').trim()
    if (!nameFe.validate({
      saveName: !name ? 'Give the template a name.' : saved.some(t => t.name.toLowerCase() === name.toLowerCase()) && `A template named "${name}" already exists.`,
    })) return
    const tpl: LetterTemplate = { id: `u-${Date.now().toString(36)}`, name, category: 'Saved templates', format: d.format, subject: d.subject, salutation: d.salutation, body: d.body, closing: d.closing }
    if (await persist([...saved, tpl], `Saved "${name}" for everyone in your organisation`)) { setTplId(tpl.id); setSaveName(null); setPristine(true) }
  }
  const deleteTemplate = async () => {
    if (!currentTpl || currentTpl.builtIn) return
    if (!window.confirm(`Delete the saved template "${currentTpl.name}"?`)) return
    if (await persist(saved.filter(x => x.id !== currentTpl.id), `Deleted "${currentTpl.name}"`)) setTplId('blank')
  }

  const newLetter = () => {
    if (dirty && !window.confirm('Start a new letter? Unsaved changes to this one will be lost.')) return
    const tpl = currentTpl ?? BUILT_IN_TEMPLATES[0]
    const fresh = fromTemplate(tpl, {})
    // A blank letter takes the Letter Pad template's format
    setD(tpl.id === 'blank' && pad ? { ...fresh, format: pad.letterFormat } : fresh); setPristine(true)
    setLetterId(null); setSavedSnap(null); setUrlLetter(null)
  }
  const print = async () => {
    await saveIfNeeded()
    const prev = document.title
    document.title = [d.subject ? fill(d.subject) : FORMATS.find(f => f.key === d.format)?.label, d.toName].filter(Boolean).join(' — ') || 'Letter'
    window.print()
    document.title = prev
  }

  const isMemo = d.format === 'memo', isCert = d.format === 'certificate'
  // Parts of a letter the Letter Pad template leaves off the page (letter / formal formats)
  const padHides = isMemo || isCert || !pad ? [] : [
    !pad.showLetterDate && 'the date', !pad.showToBlock && 'the "To" block', !pad.showSubjectLine && 'the subject line',
  ].filter((x): x is string => !!x)
  const initials = (company.logoText || company.name || 'CO').slice(0, 2).toUpperCase()
  const sealArt = showSeal && (seal.sealUrl || seal.signatureUrl)
  // BOSS design (Templates → Letter Pad → Design); memos and certificates keep their own body layout
  const boss = pad?.letterDesign === 'boss'
  const verifyUrl = boss && pad?.showVerifyQr && orgCode ? verifyPageUrl(orgCode, d.refNo ? fill(d.refNo) : '', 'letter') : ''
  const qrUrl = useMemo(() => (verifyUrl ? verifyQr(verifyUrl) : ''), [verifyUrl])
  const signBlock = boss && !isCert ? (
    <BossSign closing={fill(d.closing)} company={company.name} signatoryName={d.signatoryName} signatoryTitle={d.signatoryTitle}
      signatureUrl={sealArt ? seal.signatureUrl : ''} sealUrl={sealArt ? seal.sealUrl : ''} qrUrl={qrUrl} verifyText={verifyShortUrl(verifyUrl)}/>
  ) : (
    <div className="lt-sign">
      {!isCert && <div className="lt-closing">{fill(d.closing)}</div>}
      <div className="lt-sign-art">
        {sealArt && seal.sealUrl && <img className="lt-seal" src={seal.sealUrl} alt="Company seal"/>}
        {sealArt && seal.signatureUrl && <img className="lt-signature" src={seal.signatureUrl} alt="Signature"/>}
      </div>
      <div className="lt-sign-name">{d.signatoryName || company.name || 'Authorised Signatory'}</div>
      <div className="lt-sign-title">{d.signatoryTitle || 'Authorised Signatory'}{company.name && d.signatoryName ? `, ${company.name}` : ''}</div>
    </div>
  )

  return (
    <div className="lt" style={{ '--lt-primary': company.primary, ...(pad ? { '--lt-font': FONT_STACK[pad.fontFamily], '--lt-fs': String(fontScale(pad.fontSize)) } : {}) } as CSSProperties}>
      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <header className="lt-toolbar">
        <div className="lt-toolbar-title">
          <Mail size={16}/>
          <div>
            <strong>Create Letter</strong>
            <span>{letterId ? `${d.refNo} · ${dirty ? 'unsaved changes' : 'saved'}` : 'New letter · not saved yet'}</span>
          </div>
        </div>
        <div className="lt-toolbar-actions">
          <div className="lt-seg" role="radiogroup" aria-label="Format">
            {FORMATS.map(f => (
              <button key={f.key} type="button" role="radio" aria-checked={d.format === f.key} className={d.format === f.key ? 'on' : ''} onClick={() => upd('format', f.key)}>{f.label}</button>
            ))}
          </div>
          {(seal.sealUrl || seal.signatureUrl) && (
            <label className="lt-check" title="Seal and signature from Business Control → Templates (Brand Kit)">
              <input type="checkbox" checked={showSeal} onChange={e => setShowSeal(e.target.checked)}/> Seal &amp; signature
            </label>
          )}
          <button type="button" className="lt-btn" onClick={() => { setShowList(true); loadLetters() }}><FolderOpen size={14}/> Saved letters</button>
          <button type="button" className="lt-btn" onClick={newLetter}><FilePlus size={14}/> New</button>
          <button type="button" className="lt-btn" onClick={() => void saveLetter()} disabled={saving || !hasContent || (!!letterId && !dirty)}
            title={hasContent ? 'Save this letter to Saved letters' : 'Write the letter before saving it'}>
            <Save size={14}/> {saving ? 'Saving…' : letterId && !dirty ? 'Saved' : 'Save'}
          </button>
          <button type="button" className="lt-btn" onClick={() => { void saveIfNeeded().then(() => setEmailing(true)) }} disabled={!d.body.trim()}
            title={d.body.trim() ? 'Email this letter' : 'Write the letter before emailing it'}><Send size={14}/> Email</button>
          <button type="button" className="lt-btn lt-btn--primary" onClick={() => void print()}><Printer size={14}/> Print / Save PDF</button>
        </div>
      </header>

      <div className="lt-main">
        {/* ── Editor ─────────────────────────────────────────────────────── */}
        <aside className="lt-editor">
          <Section title="Template" action={currentTpl && !currentTpl.builtIn
            ? <button type="button" className="lt-link lt-link--danger" onClick={() => void deleteTemplate()}><Trash2 size={12}/> Delete</button>
            : null}>
            <select className="lt-input" value={tplId} onChange={e => applyTemplate(e.target.value)} aria-label="Template">
              {groups.map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                  {list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </optgroup>
              ))}
            </select>
            {saveName === null ? (
              <button type="button" className="lt-link" onClick={() => setSaveName(currentTpl && !currentTpl.builtIn ? `${currentTpl.name} (copy)` : '')}>
                <Save size={12}/> Save this letter as a template
              </button>
            ) : (<>
              <div className="lt-save">
                <input className={nameFe.cls('saveName', 'lt-input')} autoFocus value={saveName} maxLength={60} placeholder="Template name, e.g. Dealer appointment"
                  onChange={e => setSaveName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void saveTemplate(); if (e.key === 'Escape') setSaveName(null) }}/>
                <button type="button" className="lt-btn lt-btn--primary lt-btn--sm" onClick={() => void saveTemplate()}>Save</button>
                <button type="button" className="lt-icon" onClick={() => setSaveName(null)} aria-label="Cancel"><X size={14}/></button>
              </div>
              <FieldError msg={nameFe.errors.saveName}/>
            </>)}
          </Section>

          {padHides.length > 0 && (
            <p className="lt-pad-note">The Letter Pad template (Business Control → Templates) leaves {padHides.join(', ').replace(/, ([^,]*)$/, ' and $1')} off the printed letter.</p>
          )}
          <Section title={isCert ? 'Certificate' : 'Date & reference'}>
            <div className="lt-row">
              <Field label="Date"><input className="lt-input" type="date" value={d.date} onChange={e => upd('date', e.target.value)}/></Field>
              {!isCert && <Field label="Ref No"><input maxLength={60} className="lt-input" value={d.refNo} onChange={e => upd('refNo', e.target.value)}
                placeholder={letterId ? 'Required' : `Auto: ${nextRef || 'LTR-0001'} on save`}/></Field>}
            </div>
          </Section>

          <Section title={isMemo ? 'To' : isCert ? 'Awarded to' : 'Recipient'}>
            <Field label={isMemo ? 'Department / person' : 'Name'}>
              <div className="lt-pick">
                <input maxLength={200} className="lt-input" value={d.toName} placeholder={isMemo ? 'All Staff' : 'Search a customer or vendor, or type a name…'}
                  onChange={e => { upd('toName', e.target.value); setToSearch(true) }}
                  onFocus={() => setToSearch(true)} onBlur={() => setTimeout(() => setToSearch(false), 150)}/>
                {toSearch && !isMemo && !isCert && toMatches.length > 0 && (
                  <ul className="lt-suggest" role="listbox">
                    {toMatches.map(p => (
                      <li key={`${p.kind}-${p.id}`}>
                        <button type="button" onMouseDown={e => {
                          e.preventDefault()
                          setD(prev => ({ ...prev, toName: p.name, toAddress: p.address ?? prev.toAddress }))
                          setPristine(false); setToSearch(false)
                        }}>
                          <strong>{p.name} <em className={`lt-kind lt-kind--${p.kind}`}>{p.kind === 'customer' ? 'Customer' : 'Vendor'}</em></strong>
                          <span>{p.code}{p.address ? ` · ${p.address}` : ''}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Field>
            {!isMemo && !isCert && (
              <>
                <Field label="Designation / company"><input maxLength={120} className="lt-input" value={d.toDesignation} onChange={e => upd('toDesignation', e.target.value)} placeholder="e.g. Purchase Manager"/></Field>
                <Field label="Address"><textarea maxLength={1000} className="lt-input" rows={3} value={d.toAddress} onChange={e => upd('toAddress', e.target.value)} placeholder="Street, city, PIN"/></Field>
              </>
            )}
          </Section>

          <Section title="Content">
            <Field label={isCert ? 'Certificate of…' : 'Subject'}>
              <input maxLength={300} className="lt-input" value={d.subject} onChange={e => upd('subject', e.target.value)} placeholder={isCert ? 'Appreciation' : 'What the letter is about'}/>
            </Field>
            {!isMemo && !isCert && (
              <Field label="Salutation"><input maxLength={120} className="lt-input" value={d.salutation} onChange={e => upd('salutation', e.target.value)} placeholder="Dear Sir/Madam,"/></Field>
            )}
            <div className="lt-field">
              <span>{isCert ? 'Citation' : 'Body'}</span>
              <div className="lt-format">
                <button type="button" onClick={makeBold} title="Bold (wraps the selection in **)"><Bold size={13}/></button>
                <button type="button" onClick={() => listItem(false)} title="Bullet point"><List size={13}/></button>
                <button type="button" onClick={() => listItem(true)} title="Numbered point"><ListOrdered size={13}/></button>
                <span className="lt-format-sep"/>
                {LETTER_TOKENS.map(tok => (
                  <button key={tok} type="button" className="lt-token" onClick={() => insert(tok)} title={`Insert ${tok} — filled in automatically`}>{tok.slice(1, -1)}</button>
                ))}
              </div>
              <textarea maxLength={20000} ref={bodyRef} className="lt-input lt-body" rows={isCert ? 4 : 14} value={d.body} onChange={e => upd('body', e.target.value)}
                placeholder={isCert ? 'in recognition of…' : 'Write the letter here. Leave a blank line between paragraphs.'}/>
              <small>Blank line = new paragraph · <b>**bold**</b> · lines starting with • or 1. become lists · words in {'{braces}'} fill in automatically · replace the [square brackets]</small>
            </div>
            {!isMemo && !isCert && (
              <Field label="Closing"><input maxLength={120} className="lt-input" value={d.closing} onChange={e => upd('closing', e.target.value)} placeholder="Yours faithfully,"/></Field>
            )}
          </Section>

          <Section title="Signatory">
            <div className="lt-row">
              <Field label="Name"><input maxLength={120} className="lt-input" value={d.signatoryName} onChange={e => upd('signatoryName', e.target.value)} placeholder={company.name || 'Name'}/></Field>
              <Field label="Designation"><input maxLength={120} className="lt-input" value={d.signatoryTitle} onChange={e => upd('signatoryTitle', e.target.value)} placeholder="Managing Director"/></Field>
            </div>
          </Section>

          {letterId && (
            <Section title="Internal notes">
              <RecordInternalNotes path="letters" id={letterId} party="recipient"/>
            </Section>
          )}
        </aside>

        {/* ── A4 sheet ───────────────────────────────────────────────────── */}
        <main className="lt-desk">
          <article className={`lt-sheet is-${d.format}${boss ? ' is-boss' : ''}`} aria-label="Letter preview">
            {boss && <BossStripe/>}
            {boss && <BossWatermark logoUrl={company.logoUrl}/>}
            {/* Letterhead */}
            <header className="lt-head">
              {pad?.showLogo === false ? null : company.logoUrl ? <img className="lt-logo-img" src={company.logoUrl} alt={company.name}/> : <span className="lt-logo">{initials}</span>}
              <div className="lt-head-text">
                <h1>{company.name || 'Your Company'}</h1>
                {company.tagline && (boss ? <BossTagline text={company.tagline}/> : <p className="lt-tagline">{company.tagline}</p>)}
              </div>
              {boss ? <BossContact phone={company.phone} email={company.email} website={company.website}/> : (
                <div className="lt-head-contact">
                  {company.address && <span>{company.address}</span>}
                  {company.phone && <span>Ph: {company.phone}</span>}
                  {company.email && <span>{company.email}</span>}
                </div>
              )}
            </header>

            <div className="lt-content">
              {isCert ? (
                <div className="lt-cert">
                  <div className="lt-cert-kicker">Certificate of</div>
                  <div className="lt-cert-title">{fill(d.subject) || 'Achievement'}</div>
                  <div className="lt-cert-line">This is proudly presented to</div>
                  <div className="lt-cert-name">{d.toName || '[Recipient name]'}</div>
                  <div className="lt-cert-text"><RichText text={fill(d.body)}/></div>
                  <div className="lt-cert-foot">
                    <div><b>{longDate(d.date)}</b><span>Date</span></div>
                    {signBlock}
                  </div>
                </div>
              ) : (
                <>
                  {isMemo ? (
                    <>
                      <div className="lt-memo-title">Memorandum</div>
                      <table className="lt-memo">
                        <tbody>
                          <tr><th>To</th><td>{d.toName || 'All Staff'}</td><th>Date</th><td>{longDate(d.date)}</td></tr>
                          <tr><th>From</th><td>{d.signatoryName ? `${d.signatoryName}${d.signatoryTitle ? `, ${d.signatoryTitle}` : ''}` : company.name}</td><th>Ref</th><td>{d.refNo || '—'}</td></tr>
                          <tr><th>Subject</th><td colSpan={3}><b>{fill(d.subject) || '—'}</b></td></tr>
                        </tbody>
                      </table>
                    </>
                  ) : boss ? (
                    <>
                      <BossMeta refNo={d.refNo && fill(d.refNo)} date={pad?.showLetterDate !== false && longDate(d.date)}/>
                      {pad?.showToBlock !== false && (d.toName || d.toDesignation || d.toAddress) && (
                        <BossTo>
                          {d.toName && <b>{d.toName}</b>}
                          {d.toDesignation && <span>{d.toDesignation}</span>}
                          {d.toAddress && <span className="lt-pre">{d.toAddress}</span>}
                        </BossTo>
                      )}
                      {pad?.showSubjectLine !== false && d.subject && <BossSubject text={fill(d.subject)}/>}
                      {d.salutation && <div className="lt-salutation">{fill(d.salutation)}</div>}
                    </>
                  ) : (
                    <>
                      <div className="lt-meta">
                        <span>{d.refNo && <>Ref: <b>{fill(d.refNo)}</b></>}</span>
                        {pad?.showLetterDate !== false && <span>Date: <b>{longDate(d.date)}</b></span>}
                      </div>
                      {pad?.showToBlock !== false && (d.toName || d.toDesignation || d.toAddress) && (
                        <div className="lt-to">
                          <div className="lt-to-label">To</div>
                          {d.toName && <b>{d.toName}</b>}
                          {d.toDesignation && <span>{d.toDesignation}</span>}
                          {d.toAddress && <span className="lt-pre">{d.toAddress}</span>}
                        </div>
                      )}
                      {pad?.showSubjectLine !== false && d.subject && <div className="lt-subject">Sub: {fill(d.subject)}</div>}
                      {d.salutation && <div className="lt-salutation">{fill(d.salutation)}</div>}
                    </>
                  )}
                  <div className="lt-text">
                    {d.body ? <RichText text={fill(d.body)}/> : <p className="lt-muted">Start writing in the Body box, or pick a template.</p>}
                  </div>
                  {signBlock}
                </>
              )}
            </div>

            {pad?.showWatermark && <Watermark text={pad.watermarkText} color="var(--lt-primary)"/>}
            {boss ? <BossFooter address={company.address} gstNo={company.gstNo} note={pad?.footerNote} website={company.website}/> : (
              <footer className="lt-foot">
                {pad?.footerNote && <div className="lt-foot-note">{pad.footerNote}</div>}
                {[company.name, company.gstNo && `GSTIN: ${company.gstNo}`, company.phone, company.email].filter(Boolean).join('  ·  ')}
              </footer>
            )}
          </article>
        </main>
      </div>

      {showList && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(620px, 96vw)' }} role="dialog" aria-modal="true" aria-label="Saved letters">
            <div className="coa-modal-header">
              <h4 className="coa-form-title">Saved letters</h4>
              <button type="button" className="coa-modal-close" onClick={() => setShowList(false)} aria-label="Close"><X size={16}/></button>
            </div>
            <div className="coa-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <div className="lt-drawer-search">
              <Search size={14}/>
              <input maxLength={100} className="lt-input" autoFocus value={listQuery} onChange={e => setListQuery(e.target.value)} placeholder="Search ref, recipient or subject"/>
            </div>
            <div className="lt-drawer-list">
              {letters === null ? <p className="lt-drawer-empty">Loading…</p>
                : listed.length === 0 ? <p className="lt-drawer-empty">{letters.length ? 'No letters match your search.' : 'No saved letters yet. Write one and press Save.'}</p>
                : listed.map(l => (
                  <div key={l.id} className={`lt-drawer-item${l.id === letterId ? ' on' : ''}`}>
                    <button type="button" className="lt-drawer-open" onClick={() => void openLetter(l.id)}>
                      <span className="lt-drawer-top">
                        <b>{l.refNo}</b>
                        <em>{FORMATS.find(f => f.key === l.format)?.label ?? l.format}</em>
                        <span>{l.letterDate ? longDate(l.letterDate) : ''}</span>
                      </span>
                      <span className="lt-drawer-subject">{l.subject || '(no subject)'}</span>
                      <span className="lt-drawer-meta">{l.toName || '—'} · by {l.createdBy}</span>
                    </button>
                    <button type="button" className="lt-icon" title={`Delete ${l.refNo}`} aria-label={`Delete ${l.refNo}`} onClick={() => void deleteLetter(l)}><Trash2 size={14}/></button>
                  </div>
                ))}
            </div>
            </div>
            <div className="coa-modal-footer">
              <button type="button" className="coa-btn-outline" onClick={() => setShowList(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {notice && <div className={`lt-notice lt-notice--${notice.kind}`} role="status">{notice.text}</div>}
      {emailing && (() => {
        const recipient = parties.find(p => p.name === d.toName)
        const kindLabel = isMemo ? 'Memo' : isCert ? 'Certificate' : 'Letter'
        return (
          <EmailDocumentDialog
            title={fill(d.subject) || kindLabel} docType={`letter-${d.format}`} docNo={fill(d.refNo)}
            party={recipient ? { kind: recipient.kind, name: recipient.name } : undefined}
            companyName={company.name}
            getAttachmentHtml={() => {
              const sheet = document.querySelector<HTMLElement>('.lt-desk .lt-sheet')
              return sheet ? documentHtml(sheet, fill(d.subject) || kindLabel) : null
            }}
            onClose={() => setEmailing(false)}
            onSent={msg => setNotice({ kind: 'ok', text: msg })}
          />
        )
      })()}
    </div>
  )
}
