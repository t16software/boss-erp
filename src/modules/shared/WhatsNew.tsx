/**
 * The app version and its release notes ("What's new").
 *   <VersionTag/>       "v1.4.0" — click to see what's new (sign-in page, sidebar)
 *   <WhatsNewOnUpdate/> opens the notes once after an update moved this browser to a newer version
 * Notes live in src/releases.ts; the version is package.json's (built in as __APP_VERSION__).
 */
import { useState } from 'react'
import { Sparkles, Wrench, Bug } from 'lucide-react'
import { RELEASES, type Release } from '../../releases'
import { Modal, fmtDate } from '../travel/travelUi'
import './WhatsNew.css'

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : (RELEASES[0]?.version ?? '')

const SEEN_KEY = 'boss.seenVersion'
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY) } catch { return null } }
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, APP_VERSION) } catch { /* private mode */ } }

/** Compare Major.Minor.Patch: < 0 when a is older than b */
const cmp = (a: string, b: string) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d }
  return 0
}

function ReleaseBlock({ r, current }: { r: Release; current: boolean }) {
  const list = (items: string[] | undefined, label: string, icon: React.ReactNode, cls: string) => items?.length ? (
    <div className={`wn-group ${cls}`}>
      <div className="wn-group-head">{icon} {label}</div>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  ) : null
  return (
    <section className={`wn-release${current ? ' is-current' : ''}`}>
      <header>
        <span className="wn-ver">v{r.version}</span>
        {current && <span className="wn-badge">This version</span>}
        <span className="wn-date">{fmtDate(r.date)}</span>
      </header>
      <h5>{r.title}</h5>
      {list(r.added, 'New', <Sparkles size={13}/>, 'is-added')}
      {list(r.improved, 'Improved', <Wrench size={13}/>, 'is-improved')}
      {list(r.fixed, 'Fixed', <Bug size={13}/>, 'is-fixed')}
    </section>
  )
}

/** The release notes; `since` shows only the versions newer than it (after an update) */
export function WhatsNewModal({ onClose, since }: { onClose: () => void; since?: string | null }) {
  const [all, setAll] = useState(!since)
  const shown = all || !since ? RELEASES : RELEASES.filter(r => cmp(r.version, since) > 0)
  const close = () => { markSeen(); onClose() }
  return (
    <Modal title={<>What's new in BOSS <span className="wn-title-ver">v{APP_VERSION}</span></>} width={640} onClose={close} zIndex={1300}
      footer={<>
        {!all && since && RELEASES.length > shown.length && <button className="coa-btn-outline" onClick={() => setAll(true)}>Show all versions</button>}
        <button className="coa-btn-primary" onClick={close}>Got it</button>
      </>}>
      <div className="wn-list">
        {shown.map(r => <ReleaseBlock key={r.version} r={r} current={r.version === APP_VERSION}/>)}
      </div>
    </Modal>
  )
}

/** "v1.4.0" — opens What's new; `icon` puts the BOSS emblem before it (inside the app) */
export function VersionTag({ className = '', prefix = '', icon = false }: { className?: string; prefix?: string; icon?: boolean }) {
  const [open, setOpen] = useState(false)
  if (!APP_VERSION) return null
  return (<>
    <button type="button" className={`wn-tag ${className}`} onClick={() => setOpen(true)} title="What's new in this version">
      {icon && <img src="/brand/boss-mark.png" className="wn-tag-icon" alt="" aria-hidden="true"/>}
      {prefix}v{APP_VERSION}
    </button>
    {open && <WhatsNewModal onClose={() => setOpen(false)}/>}
  </>)
}

/**
 * After an update: show what changed, once. A browser that has never recorded a version (a new user, a new
 * device) just records this one — the notes are not pushed on someone seeing BOSS for the first time.
 */
export function WhatsNewOnUpdate() {
  const [since] = useState(() => {
    const seen = readSeen()
    if (!seen) { markSeen(); return null }
    return cmp(seen, APP_VERSION) < 0 ? seen : null
  })
  const [open, setOpen] = useState(!!since)
  if (!open || !since) return null
  return <WhatsNewModal since={since} onClose={() => setOpen(false)}/>
}
