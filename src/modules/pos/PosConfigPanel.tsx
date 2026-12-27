/**
 * POS → Config: how the register checks out, shows products, prints receipts and closes shifts.
 * Everything is a draft until Save. Store-wide settings go to /api/pos/config (pos_config.settings,
 * server/lib/posSettings.ts); the Hardware section belongs to this device only (browser storage).
 */
import { useMemo, useState, type ReactNode } from 'react'
import {
  Banknote, Bell, CreditCard, LayoutGrid, Monitor, Moon, Plus, Printer, Receipt, RotateCcw,
  Save, ShieldCheck, Smartphone, Sun, Trash2, Wallet, Check, Pencil, X,
} from 'lucide-react'
import type { PosConfig, PosCounter, PosPaymentMethod, PosSettings } from '../../types'
import { posSettingsOf, loadPosDevice, savePosDevice, type PosDevice } from '../../services/posSettings'
import { EMAIL_RE } from '../shared/fieldErrors'
import { ReceiptPaper, UpiQrCode, buildUpiUrl, printReceipt, sampleOrder, fmtCurrency, blockSignKeys } from './posShared'

type Section = 'checkout' | 'upi' | 'register' | 'receipt' | 'shift' | 'alerts' | 'counters' | 'device'
const SECTIONS: { key: Section; label: string; hint: string; Icon: typeof Banknote }[] = [
  { key: 'checkout', label: 'Checkout',        hint: 'Payment methods, hold, split',   Icon: Wallet },
  { key: 'upi',      label: 'UPI payments',    hint: 'VPA and QR code',                Icon: Smartphone },
  { key: 'register', label: 'Register display', hint: 'Theme, product cards, sound',   Icon: LayoutGrid },
  { key: 'receipt',  label: 'Receipt',          hint: 'Paper, content, printing',      Icon: Receipt },
  { key: 'shift',    label: 'Shift & cash',     hint: 'Closing count rules',           Icon: ShieldCheck },
  { key: 'alerts',   label: 'Email alerts',     hint: 'Shift open / close emails',     Icon: Bell },
  { key: 'counters', label: 'Counters',         hint: 'Billing stations',              Icon: Monitor },
  { key: 'device',   label: 'This device',      hint: 'Printer, drawer, scanner',      Icon: Printer },
]
const METHODS: { value: PosPaymentMethod; label: string; Icon: typeof Banknote }[] = [
  { value: 'Cash', label: 'Cash', Icon: Banknote },
  { value: 'Card', label: 'Card', Icon: CreditCard },
  { value: 'UPI',  label: 'UPI',  Icon: Smartphone },
]

type Draft = { upi: PosConfig['upi']; receiptFooter: string; requireCustomer: boolean; counters: PosCounter[]; settings: PosSettings }
const draftOf = (c: PosConfig): Draft => ({
  upi: { ...c.upi }, receiptFooter: c.receiptFooter, requireCustomer: c.requireCustomer,
  counters: (c.counters ?? []).map(x => ({ ...x })), settings: posSettingsOf(c),
})

type Props = {
  posConfig: PosConfig
  tenantId: number
  brandName: string
  cashierName: string
  /** May change the store's POS setup (POS setup → edit) */
  canEdit: boolean
  /** Discounts come from Business Control → Discounts — shown here, not set */
  discount: { enabled: boolean; maxLinePct: number; maxBillPct: number }
  onSave: (cfg: PosConfig) => void
  onSuccess: (msg: string) => void
}

export default function PosConfigPanel({ posConfig, tenantId, brandName, cashierName, canEdit, discount, onSave, onSuccess }: Props) {
  const [section, setSection] = useState<Section>('checkout')
  const [saved, setSaved] = useState<Draft>(() => draftOf(posConfig))
  const [draft, setDraft] = useState<Draft>(() => draftOf(posConfig))
  const [device, setDevice] = useState<PosDevice>(loadPosDevice)
  const [savedDevice, setSavedDevice] = useState<PosDevice>(loadPosDevice)
  // A newer config from the server (another save) replaces an untouched draft
  const [lastCfg, setLastCfg] = useState(posConfig)
  if (lastCfg !== posConfig) {
    setLastCfg(posConfig)
    const next = draftOf(posConfig)
    if (JSON.stringify(draft) === JSON.stringify(saved)) setDraft(next)
    setSaved(next)
  }

  const s = draft.settings
  const set = <K extends keyof PosSettings>(k: K, v: PosSettings[K]) => setDraft(d => ({ ...d, settings: { ...d.settings, [k]: v } }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || JSON.stringify(device) !== JSON.stringify(savedDevice)

  // Text fields kept as typed; turned into lists on save
  const [notesText, setNotesText] = useState(() => s.quickCashNotes.join(', '))
  const [newEmail, setNewEmail] = useState('')
  const [newCounter, setNewCounter] = useState('')
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)

  const notesError = notesText.split(/[,\s]+/).filter(Boolean).some(t => !(Number(t) > 0)) ? 'Use amounts like 100, 200, 500.' : ''
  const emailError = newEmail.trim() && !EMAIL_RE.test(newEmail.trim()) ? 'Enter a valid email address.' : ''

  const save = () => {
    if (notesError) { setSection('checkout'); return }
    const methods = s.paymentMethods.length ? s.paymentMethods : ['Cash' as PosPaymentMethod]
    const settings: PosSettings = {
      ...s,
      paymentMethods: methods,
      defaultPaymentMethod: methods.includes(s.defaultPaymentMethod) ? s.defaultPaymentMethod : methods[0],
      allowSplit: s.allowSplit && methods.length > 1,
      quickCashNotes: [...new Set(notesText.split(/[,\s]+/).map(Number).filter(n => n > 0))].sort((a, b) => a - b).slice(0, 8),
      headerText: s.headerText.trim(),
    }
    const next: Draft = { ...draft, settings }
    onSave({ tenantId, allowCashDiscount: discount.enabled, ...next })
    savePosDevice(device)
    setDraft(next); setSaved(next); setSavedDevice(device)
    onSuccess('POS configuration saved.')
  }
  const discard = () => { setDraft(saved); setDevice(savedDevice); setNotesText(saved.settings.quickCashNotes.join(', ')) }

  const toggleMethod = (m: PosPaymentMethod) => {
    const has = s.paymentMethods.includes(m)
    if (has && s.paymentMethods.length === 1) return   // at least one way to pay
    set('paymentMethods', has ? s.paymentMethods.filter(x => x !== m) : METHODS.map(x => x.value).filter(x => x === m || s.paymentMethods.includes(x)))
  }
  const addEmail = () => {
    const e = newEmail.trim().toLowerCase()
    if (!e || emailError || s.extraEmails.includes(e) || s.extraEmails.length >= 5) return
    set('extraEmails', [...s.extraEmails, e]); setNewEmail('')
  }
  const addCounter = () => {
    const name = newCounter.trim()
    if (!name || draft.counters.some(c => c.name.toLowerCase() === name.toLowerCase())) return
    setDraft(d => ({ ...d, counters: [...d.counters, { id: Date.now(), name, tenantId }] })); setNewCounter('')
  }
  const previewOrder = useMemo(() => sampleOrder(), [])
  const quickPreview = useMemo(() => {
    const total = 367.5
    const notes = notesText.split(/[,\s]+/).map(Number).filter(n => n > 0)
    return notes.length ? [total, ...notes.filter(n => n > total)].slice(0, 5)
      : [...new Set([total, Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500])].slice(0, 5)
  }, [notesText])

  const ro = !canEdit
  return (
    <div className="pcf">
      <header className="pcf-head">
        <div className="pcf-head-text">
          <h2>POS configuration</h2>
          <p>How the register takes payments, shows products, prints receipts and closes shifts.</p>
        </div>
        <div className="pcf-head-actions">
          {dirty && <span className="pcf-dirty">Unsaved changes</span>}
          {canEdit && <>
            <button type="button" className="pcf-btn" onClick={discard} disabled={!dirty}><RotateCcw size={13}/> Discard</button>
            <button type="button" className="pcf-btn pcf-btn--primary" onClick={save} disabled={!dirty}><Save size={13}/> Save changes</button>
          </>}
          {!canEdit && <span className="pcf-readonly">View only</span>}
        </div>
      </header>

      <div className="pcf-layout">
        <nav className="pcf-nav" aria-label="POS configuration sections">
          {SECTIONS.map(({ key, label, hint, Icon }) => (
            <button key={key} type="button" className={`pcf-nav-btn${section === key ? ' on' : ''}`} onClick={() => setSection(key)}>
              <span className="pcf-nav-icon"><Icon size={15}/></span>
              <span className="pcf-nav-text"><b>{label}</b><small>{hint}</small></span>
            </button>
          ))}
        </nav>

        <div className="pcf-main">
          {section === 'checkout' && <>
            <Card title="Payment methods" text="What the register accepts. At least one must stay on — the server refuses the others.">
              <div className="pcf-methods">
                {METHODS.map(({ value, label, Icon }) => {
                  const on = s.paymentMethods.includes(value)
                  return (
                    <button key={value} type="button" disabled={ro} className={`pcf-method${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleMethod(value)}>
                      <Icon size={18}/><span>{label}</span>{on && <Check size={13} className="pcf-method-tick"/>}
                    </button>
                  )
                })}
              </div>
              <Row label="Selected first" hint="The method already picked when the payment window opens">
                <Segmented value={s.defaultPaymentMethod} disabled={ro} onChange={v => set('defaultPaymentMethod', v)}
                  options={METHODS.filter(m => s.paymentMethods.includes(m.value)).map(m => [m.value, m.label])}/>
              </Row>
              <Row label="Split payments" hint={s.paymentMethods.length > 1 ? 'Pay one bill with two methods (e.g. part cash, part UPI)' : 'Needs two or more payment methods'}>
                <Switch checked={s.allowSplit && s.paymentMethods.length > 1} disabled={ro || s.paymentMethods.length < 2} onChange={v => set('allowSplit', v)}/>
              </Row>
            </Card>
            <Card title="Billing rules">
              <Row label="Hold bills" hint="Park a bill and serve the next customer (F4)">
                <Switch checked={s.allowHold} disabled={ro} onChange={v => set('allowHold', v)}/>
              </Row>
              <Row label="Change prices" hint="The cashier can raise an item's price in the cart — never below the price list (use a discount to sell for less)">
                <Switch checked={s.allowPriceEdit} disabled={ro} onChange={v => set('allowPriceEdit', v)}/>
              </Row>
              <Row label="Customer required" hint="A customer must be picked before payment — off = walk-in sales allowed">
                <Switch checked={draft.requireCustomer} disabled={ro} onChange={v => setDraft(d => ({ ...d, requireCustomer: v }))}/>
              </Row>
              <Row label="Discounts" hint="Set by an Admin in Business Control → Discounts">
                <span className={`pcf-pill${discount.enabled ? ' ok' : ''}`}>
                  {discount.enabled ? `Up to ${discount.maxLinePct}% per item · ${discount.maxBillPct}% per bill` : 'Not allowed'}
                </span>
              </Row>
            </Card>
            <Card title="Quick cash buttons" text="Amounts shown under ‘Tendered’ for cash. Leave empty for smart round-ups of the bill.">
              <label className="pcf-field">
                <span>Note amounts</span>
                <input className="pcf-input" value={notesText} disabled={ro} placeholder="e.g. 100, 200, 500, 2000" maxLength={80}
                  onChange={e => setNotesText(e.target.value)}/>
                {notesError && <small className="pcf-err">{notesError}</small>}
              </label>
              <div className="pcf-quick-preview">
                <span>For a bill of {fmtCurrency(367.5)}:</span>
                {quickPreview.map(v => <span key={v} className="pcf-quick-chip">{fmtCurrency(v)}</span>)}
              </div>
            </Card>
          </>}

          {section === 'upi' && (
            <Card title="UPI payments" text="Customers scan the QR on the payment screen; the amount is filled in for them.">
              <div className="pcf-split">
                <div className="pcf-fields">
                  <label className="pcf-field"><span>UPI ID (VPA)</span>
                    <input className="pcf-input" value={draft.upi.vpa} disabled={ro} maxLength={80} placeholder="store@okbank"
                      onChange={e => setDraft(d => ({ ...d, upi: { ...d.upi, vpa: e.target.value.trim() } }))}/></label>
                  <label className="pcf-field"><span>Merchant name</span>
                    <input className="pcf-input" value={draft.upi.name} disabled={ro} maxLength={80} placeholder={brandName || 'My Store'}
                      onChange={e => setDraft(d => ({ ...d, upi: { ...d.upi, name: e.target.value } }))}/></label>
                  <label className="pcf-field"><span>Payment note</span>
                    <input className="pcf-input" value={draft.upi.description} disabled={ro} maxLength={160} placeholder="POS Payment"
                      onChange={e => setDraft(d => ({ ...d, upi: { ...d.upi, description: e.target.value } }))}/></label>
                  {!s.paymentMethods.includes('UPI') && <p className="pcf-note">UPI is turned off under Checkout — this QR is not shown until it is on.</p>}
                </div>
                <div className="pcf-qr">
                  {draft.upi.vpa
                    ? <><UpiQrCode upiUrl={buildUpiUrl(draft.upi.vpa, draft.upi.name, 0, draft.upi.description)} size={160}/><b>{draft.upi.vpa}</b><small>{draft.upi.name}</small></>
                    : <p className="pcf-empty">Enter a UPI ID to see the QR code.</p>}
                </div>
              </div>
            </Card>
          )}

          {section === 'register' && <>
            <Card title="Theme" text="The starting look of the register. Each cashier can switch light / dark any time from the top bar.">
              <div className="pcf-themes">
                {(['light', 'dark'] as const).map(t => (
                  <button key={t} type="button" disabled={ro} className={`pcf-theme pcf-theme--${t}${s.defaultTheme === t ? ' on' : ''}`} onClick={() => set('defaultTheme', t)}>
                    <span className="pcf-theme-art" aria-hidden><i/><i/><i/><i/></span>
                    <span className="pcf-theme-name">{t === 'light' ? <Sun size={13}/> : <Moon size={13}/>} {t === 'light' ? 'Light' : 'Dark'}</span>
                  </button>
                ))}
              </div>
            </Card>
            <Card title="Product cards">
              <Row label="Card size" hint="Compact fits more products; large is easier on touch screens">
                <Segmented value={s.gridDensity} disabled={ro} onChange={v => set('gridDensity', v)}
                  options={[['compact', 'Compact'], ['comfortable', 'Standard'], ['large', 'Large']]}/>
              </Row>
              <Row label="Products on phones" hint="List shows one product per row (more on screen); grid shows cards — 2 across, 3 with compact size">
                <Segmented value={s.mobileProductView} disabled={ro} onChange={v => set('mobileProductView', v)}
                  options={[['list', 'List'], ['grid', 'Grid']]}/>
              </Row>
              <Row label="Stock on cards" hint="Show “12 in stock” / “Low” on each card"><Switch checked={s.showStock} disabled={ro} onChange={v => set('showStock', v)}/></Row>
              <Row label="Product code" hint="Show the code and unit under the name"><Switch checked={s.showProductCode} disabled={ro} onChange={v => set('showProductCode', v)}/></Row>
              <Row label="Hide out-of-stock items" hint="Out-of-stock products are left out of the grid (services always show)"><Switch checked={s.hideOutOfStock} disabled={ro} onChange={v => set('hideOutOfStock', v)}/></Row>
              <Row label="Beep on add" hint="A short sound when an item goes into the cart — handy with a scanner"><Switch checked={s.beepOnAdd} disabled={ro} onChange={v => set('beepOnAdd', v)}/></Row>
            </Card>
          </>}

          {section === 'receipt' && (
            <div className="pcf-receipt">
              <div className="pcf-receipt-form">
                <Card title="Receipt design">
                  <Row label="GST on the receipt" hint={s.receiptStyle === 'inclusive'
                    ? 'Each item at its price with GST in it, no tax lines — the receipt says “Prices are inclusive of GST”'
                    : 'Items before tax, then the subtotal and CGST / SGST / IGST'}>
                    <Segmented value={s.receiptStyle} disabled={ro} onChange={v => set('receiptStyle', v)} options={[['standard', 'GST shown separately'], ['inclusive', 'Prices include GST']]}/>
                  </Row>
                </Card>
                <Card title="Paper & printing">
                  <Row label="Paper width" hint="Match your receipt roll">
                    <Segmented value={s.paperWidth} disabled={ro} onChange={v => set('paperWidth', v)} options={[['58mm', '58 mm'], ['80mm', '80 mm']]}/>
                  </Row>
                  <Row label="Print automatically" hint={device.printer === 'none' ? 'This device is set to “No printer”' : 'Print the receipt as soon as a bill is paid'}>
                    <Switch checked={s.autoPrint} disabled={ro} onChange={v => set('autoPrint', v)}/>
                  </Row>
                </Card>
                <Card title="What the receipt shows">
                  <Row label="Store name"><Switch checked={s.showStoreName} disabled={ro} onChange={v => set('showStoreName', v)}/></Row>
                  <label className="pcf-field"><span>Header line</span>
                    <input className="pcf-input" value={s.headerText} disabled={ro} maxLength={200} placeholder="e.g. GSTIN 33ABCDE1234F1Z7 · 044-2345 6789"
                      onChange={e => set('headerText', e.target.value)}/></label>
                  <Row label="Cashier name"><Switch checked={s.showCashier} disabled={ro} onChange={v => set('showCashier', v)}/></Row>
                  <Row label="Customer name"><Switch checked={s.showCustomer} disabled={ro} onChange={v => set('showCustomer', v)}/></Row>
                  {s.receiptStyle !== 'inclusive' && <Row label="Tax breakup" hint="CGST / SGST / IGST lines and tax per item"><Switch checked={s.showTaxBreakup} disabled={ro} onChange={v => set('showTaxBreakup', v)}/></Row>}
                  <Row label="Bill barcode" hint="Scan it later to find the bill"><Switch checked={s.showBarcode} disabled={ro} onChange={v => set('showBarcode', v)}/></Row>
                  <label className="pcf-field"><span>Footer</span>
                    <input className="pcf-input" value={draft.receiptFooter} disabled={ro} maxLength={255} placeholder="Thank you for your purchase!"
                      onChange={e => setDraft(d => ({ ...d, receiptFooter: e.target.value }))}/></label>
                </Card>
              </div>
              <aside className="pcf-receipt-preview">
                <div className="pcf-preview-head">
                  <span>Live preview · {s.paperWidth}</span>
                  <button type="button" className="pcf-btn" onClick={() => printReceipt(document.getElementById('pcf-receipt-sample'), 'Test receipt', s.paperWidth)}>
                    <Printer size={13}/> Test print
                  </button>
                </div>
                <div className="pcf-paper-wrap">
                  <div className={`pcf-paper-shadow pcf-paper-shadow--${s.paperWidth}`}>
                    <ReceiptPaper id="pcf-receipt-sample" order={previewOrder} storeName={brandName} cashierName={cashierName} footer={draft.receiptFooter} settings={s}/>
                  </div>
                </div>
              </aside>
            </div>
          )}

          {section === 'shift' && (
            <Card title="Closing the register" text="Rules for the cash count when a cashier closes a shift.">
              <Row label="Blind close" hint="Cashiers count the drawer without seeing the expected amount. Admins still see it.">
                <Switch checked={s.blindClose} disabled={ro} onChange={v => set('blindClose', v)}/>
              </Row>
              <Row label="Variance limit (₹)" hint="If the count is off by more than this, the cashier must add a note. 0 = no limit.">
                <input className="pcf-input pcf-input--num" type="number" min={0} step={1} disabled={ro} value={s.varianceLimit || ''} placeholder="0" onKeyDown={blockSignKeys}
                  onChange={e => set('varianceLimit', Math.max(0, Number(e.target.value) || 0))}/>
              </Row>
            </Card>
          )}
          {section === 'shift' && (
            <Card title="Close shifts automatically" text="A shift left open is closed at this time every day — even if the cashier signed out or closed the browser.">
              <Row label="Auto-close" hint="The cash is not counted: the shift is marked “closed automatically, not counted” and the closing email says so">
                <Switch checked={s.autoClose} disabled={ro} onChange={v => set('autoClose', v)}/>
              </Row>
              <Row label="Closing time" hint="In the organisation's time zone. A shift opened after this time stays open until the same time next day.">
                <input className="pcf-input pcf-input--time" type="time" disabled={ro || !s.autoClose} value={s.autoCloseTime}
                  onChange={e => e.target.value && set('autoCloseTime', e.target.value)}/>
              </Row>
            </Card>
          )}

          {section === 'alerts' && (
            <Card title="Shift emails" text="Sent to every Admin (and the addresses below) through Business Control → Email.">
              <Row label="Register opened" hint="Who opened which counter, with the opening cash"><Switch checked={s.emailOnOpen} disabled={ro} onChange={v => set('emailOnOpen', v)}/></Row>
              <Row label="Register closed" hint="Totals, cash count and a PDF of every bill"><Switch checked={s.emailOnClose} disabled={ro} onChange={v => set('emailOnClose', v)}/></Row>
              <div className="pcf-field">
                <span>Also send to</span>
                <div className="pcf-chips">
                  {s.extraEmails.map(e => (
                    <span key={e} className="pcf-chip">{e}{!ro && <button type="button" aria-label={`Remove ${e}`} onClick={() => set('extraEmails', s.extraEmails.filter(x => x !== e))}><X size={11}/></button>}</span>
                  ))}
                  {!s.extraEmails.length && <span className="pcf-muted">Only the Admins</span>}
                </div>
                {!ro && s.extraEmails.length < 5 && (
                  <div className="pcf-add-row">
                    <input className="pcf-input" type="email" value={newEmail} placeholder="manager@store.com" maxLength={120}
                      onChange={e => setNewEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addEmail() } }}/>
                    <button type="button" className="pcf-btn" onClick={addEmail} disabled={!newEmail.trim() || !!emailError}><Plus size={13}/> Add</button>
                  </div>
                )}
                {emailError && <small className="pcf-err">{emailError}</small>}
              </div>
            </Card>
          )}

          {section === 'counters' && (
            <Card title="Counters" text="Billing stations. With more than one, cashiers pick theirs when opening a shift.">
              <ul className="pcf-counters">
                {draft.counters.map((c, i) => (
                  <li key={c.id} className="pcf-counter">
                    <span className="pcf-counter-no">{i + 1}</span>
                    {renaming?.id === c.id ? (
                      <input className="pcf-input" autoFocus value={renaming.name} maxLength={60}
                        onChange={e => setRenaming({ id: c.id, name: e.target.value })}
                        onKeyDown={e => {
                          if (e.key === 'Escape') setRenaming(null)
                          if (e.key === 'Enter' && renaming.name.trim()) { setDraft(d => ({ ...d, counters: d.counters.map(x => x.id === c.id ? { ...x, name: renaming.name.trim() } : x) })); setRenaming(null) }
                        }}/>
                    ) : <span className="pcf-counter-name">{c.name}{i === 0 && <em>Default</em>}</span>}
                    {!ro && (renaming?.id === c.id ? (
                      <button type="button" className="pcf-icon" title="Done" disabled={!renaming.name.trim()}
                        onClick={() => { setDraft(d => ({ ...d, counters: d.counters.map(x => x.id === c.id ? { ...x, name: renaming.name.trim() } : x) })); setRenaming(null) }}><Check size={14}/></button>
                    ) : <>
                      <button type="button" className="pcf-icon" title="Rename" onClick={() => setRenaming({ id: c.id, name: c.name })}><Pencil size={13}/></button>
                      <button type="button" className="pcf-icon pcf-icon--danger" title={i === 0 ? 'The default counter stays' : 'Remove'} disabled={i === 0}
                        onClick={() => setDraft(d => ({ ...d, counters: d.counters.filter(x => x.id !== c.id) }))}><Trash2 size={13}/></button>
                    </>)}
                  </li>
                ))}
              </ul>
              {!ro && (
                <div className="pcf-add-row">
                  <input className="pcf-input" value={newCounter} placeholder="New counter, e.g. Counter 2" maxLength={60}
                    onChange={e => setNewCounter(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCounter() } }}/>
                  <button type="button" className="pcf-btn" onClick={addCounter} disabled={!newCounter.trim()}><Plus size={13}/> Add counter</button>
                </div>
              )}
            </Card>
          )}

          {section === 'device' && <>
            <p className="pcf-note pcf-note--info"><Monitor size={13}/> These settings are kept on this computer only — set them on each billing terminal.</p>
            <Card title="Receipt printer">
              <Row label="Printer" hint="Browser print works with any installed printer">
                <Segmented value={device.printer} onChange={v => setDevice(d => ({ ...d, printer: v }))}
                  options={[['browser', 'Browser'], ['thermal', 'Thermal (ESC/POS)'], ['none', 'No printer']]}/>
              </Row>
              {device.printer === 'thermal' && (
                <label className="pcf-field"><span>Printer address</span>
                  <input className="pcf-input" value={device.printerAddress} maxLength={120} placeholder="192.168.1.100:9100"
                    onChange={e => setDevice(d => ({ ...d, printerAddress: e.target.value.trim() }))}/></label>
              )}
              <Row label="Cash drawer" hint="Drawer connected to the receipt printer opens on cash payments">
                <Switch checked={device.cashDrawer} onChange={v => setDevice(d => ({ ...d, cashDrawer: v }))}/>
              </Row>
            </Card>
            <Card title="Barcode scanner">
              <Row label="Scanner" hint="USB scanners type like a keyboard — scan into the search box">
                <Segmented value={device.scanner} onChange={v => setDevice(d => ({ ...d, scanner: v }))}
                  options={[['usb', 'USB'], ['serial', 'Serial'], ['bluetooth', 'Bluetooth'], ['none', 'None']]}/>
              </Row>
              {device.scanner === 'serial' && (
                <label className="pcf-field"><span>COM port</span>
                  <input className="pcf-input" value={device.scannerPort} maxLength={60} placeholder="COM3 or /dev/ttyUSB0"
                    onChange={e => setDevice(d => ({ ...d, scannerPort: e.target.value.trim() }))}/></label>
              )}
            </Card>
          </>}
        </div>
      </div>
    </div>
  )
}

function Card({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <section className="pcf-card">
      <h3 className="pcf-card-title">{title}</h3>
      {text && <p className="pcf-card-text">{text}</p>}
      <div className="pcf-card-body">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="pcf-row">
      <div className="pcf-row-text"><span className="pcf-row-label">{label}</span>{hint && <span className="pcf-row-hint">{hint}</span>}</div>
      <div className="pcf-row-ctl">{children}</div>
    </div>
  )
}

function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled}
      className={`pcf-switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="pcf-switch-knob"/>
    </button>
  )
}

function Segmented<T extends string>({ value, options, onChange, disabled }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="pcf-seg" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled}
          className={`pcf-seg-btn${value === v ? ' on' : ''}`} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  )
}
