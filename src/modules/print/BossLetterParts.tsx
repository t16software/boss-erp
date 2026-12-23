/**
 * BOSS letter design (Templates → Letter Pad → Design: BOSS). Shared by Create Letter and the
 * template preview, so both print the same page: a four-colour stripe on top, logo + name +
 * coloured tagline, contact chips on the right, a subject box, a sign-off with a "verify" QR and a
 * seal box, and a dark footer band with the registered office, GSTIN, footer note and website.
 * Styled in CreateLetterPage.css (.lt-sheet.is-boss).
 */
import type { ReactNode } from 'react'

const PhoneIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/></svg>
const MailIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg>
const GlobeIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>

/** Top stripe: the document colour, then amber, crimson and cobalt */
export const BossStripe = () => <div className="lt-boss-stripe" aria-hidden="true"><i/><i/><i/><i/></div>

/** "Build smarter. Transform faster. Grow digitally." — each sentence in its own colour */
export function BossTagline({ text }: { text: string }) {
  const parts = text.match(/[^.!?]+[.!?]*/g)?.map(x => x.trim()).filter(Boolean) ?? []
  if (!parts.length) return null
  return <p className="lt-boss-tagline">{parts.map((x, i) => <span key={i} className={`c${i % 3}`}>{x}</span>)}</p>
}

export function BossContact({ phone, email, website }: { phone?: string; email?: string; website?: string }) {
  const row = (v: string | undefined, icon: ReactNode, cls: string) => v ? <div className={cls}><span>{v}</span><i>{icon}</i></div> : null
  return (
    <div className="lt-boss-contact">
      {row(phone, <PhoneIcon/>, 'is-phone')}
      {row(email, <MailIcon/>, 'is-mail')}
      {row(website, <GlobeIcon/>, 'is-web')}
    </div>
  )
}

/** The logo, very faint, behind the letter body */
export const BossWatermark = ({ logoUrl }: { logoUrl?: string }) =>
  logoUrl ? <div className="lt-boss-mark" aria-hidden="true"><img src={logoUrl} alt=""/></div> : null

export const BossMeta = ({ refNo, date }: { refNo?: ReactNode; date?: ReactNode }) => (
  <div className="lt-boss-meta">
    <span>{refNo ? <><em>Ref No:</em> <b>{refNo}</b></> : null}</span>
    {date ? <span><em>Date:</em> <b>{date}</b></span> : null}
  </div>
)

export const BossTo = ({ children }: { children: ReactNode }) => (
  <div className="lt-boss-to"><em>To,</em>{children}</div>
)

export const BossSubject = ({ text }: { text: ReactNode }) => (
  <div className="lt-boss-subject"><em>Subject</em><b>{text}</b></div>
)

export function BossSign({ closing, company, signatoryName, signatoryTitle, signatureUrl, sealUrl, qrUrl, verifyText }: {
  closing?: string; company: string; signatoryName?: string; signatoryTitle?: string
  signatureUrl?: string; sealUrl?: string; qrUrl?: string
  /** printed under the QR, so the page can be typed in too */
  verifyText?: string
}) {
  return (
    <div className="lt-boss-sign">
      <div className="lt-boss-sign-who">
        {closing && <div className="lt-boss-closing">{closing}</div>}
        {company && <div className="lt-boss-for">For <span>{company}</span></div>}
        <div className="lt-boss-sig">
          {signatureUrl ? <img src={signatureUrl} alt="Signature"/> : <span>Authorized Signatory</span>}
        </div>
        <div className="lt-boss-sig-line">
          <b>{signatoryName || '[Authorized Signatory Name]'}</b>
          <small>{signatoryTitle || '[Designation]'}</small>
        </div>
      </div>
      {qrUrl ? (
        <div className="lt-boss-qr">
          <img src={qrUrl} alt="Verify QR code"/>
          <b>Verify with us</b>
          <small>{verifyText ? <>Scan or visit<br/>{verifyText}</> : 'Scan to verify authenticity'}</small>
        </div>
      ) : <span/>}
      <div className="lt-boss-seal">
        {sealUrl && <img src={sealUrl} alt="Company seal"/>}
        {company && <b>{company}</b>}
        <small>Official Corporate Correspondence</small>
      </div>
    </div>
  )
}

export function BossFooter({ address, gstNo, note, website }: { address?: string; gstNo?: string; note?: string; website?: string }) {
  return (
    <footer className="lt-boss-foot">
      <div className="lt-boss-foot-top">
        <div>{address && <><em>Registered Office</em> {address}</>}</div>
        <div className="r">
          {gstNo && <div><em>GSTIN</em> {gstNo}</div>}
        </div>
      </div>
      {(note || website) && (
        <div className="lt-boss-foot-bottom">
          <div>{note}</div>
          {website && <div className="lt-boss-web">{website}</div>}
        </div>
      )}
    </footer>
  )
}
