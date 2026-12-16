/**
 * Quick Invoice — an editable A4 tax invoice in the classic boxed (ruled) format, printed exactly as shown.
 * Opened from the topbar "Quick Access" menu (/quick-invoice, ?type=purchase for a purchase bill,
 * ?type=quotation for a price quotation). Nothing is saved: it is a fast way to produce a printable document.
 */
import { useState, useEffect, useMemo, type CSSProperties } from 'react'
import { Plus, Printer, X, RotateCcw, Mail } from 'lucide-react'
import type { Product } from '../../types'
import { amountInWords, loadInvoiceBranding, peekInvoiceBranding, sheetVars, type InvoiceBranding } from './InvoiceSheet'
import { Watermark } from '../shared/DocTemplateParts'
import EmailDocumentDialog from '../shared/EmailDocumentDialog'
import { listBankAccounts, formatBankAccount, bankAccountName, type BankAccount } from '../../services/bankAccounts'
import { documentHtml } from '../../services/mailDoc'
import './QuickInvoicePage.css'
import PhoneInput from '../shared/PhoneInput'

type InvoiceType = 'sales' | 'purchase' | 'quotation'
/** intra = CGST + SGST · inter = IGST · lut = SEZ / export under LUT, zero-rated */
type TaxTreatment = 'intra' | 'inter' | 'lut'
type LineItem = {
  id: number
  name: string
  partNo: string
  hsn: string
  qty: number
  unit: string
  rate: number
  discPct: number
  taxPct: number
}

type PartyInfo = { name: string; gstin: string; address: string; phone: string }

type Company = {
  name: string; address: string; phone: string; email: string; gstNo: string; tagline: string
  logoUrl?: string; logoText?: string; primary: string
}

/** Settings → Invoice (GET /api/config/invoice-defaults): numbering, dates and tax */
type InvoiceDefaults = {
  invoicePrefix: string; dueDays: number; gstType: TaxTreatment; defaultTaxPct: number; defaultUnit: string
  placeOfSupply: string; lutNo: string; notes: string
}
const FALLBACK_DEFAULTS: InvoiceDefaults = {
  invoicePrefix: 'INV-', dueDays: 30, gstType: 'intra', defaultTaxPct: 18, defaultUnit: 'Nos', placeOfSupply: '', lutNo: '', notes: '',
}

/** A customer or vendor from the master list */
type Party = { id: number; code: string; name: string; address?: string; gstNo?: string; phone?: string; paymentTerms?: string; status?: string; deletedAt?: string | null }
/** For the Shipped To picker, which lists both customers and vendors */
type TaggedParty = Party & { kind: 'customer' | 'vendor' }

/** Optional rows in the details box — each can be removed from an invoice and added back */
type DetailKey = 'invoiceNo' | 'invoiceDate' | 'due' | 'po' | 'poDate' | 'dc' | 'dcDate' | 'vendorCode' | 'delivery' | 'place' | 'lut'
const DETAIL_FIELDS: { key: DetailKey; label: string }[] = [
  { key: 'due', label: 'Due Date' }, { key: 'po', label: 'PO No' }, { key: 'poDate', label: 'PO Date' },
  { key: 'dc', label: 'DC No' }, { key: 'dcDate', label: 'DC Date' }, { key: 'vendorCode', label: 'Vendor Code' },
  { key: 'delivery', label: 'Delivery' }, { key: 'place', label: 'Place of Supply' }, { key: 'lut', label: 'LUT No' },
]

const GST_RATES = [0, 5, 12, 18, 28]
/** A quotation is valid for this many days by default */
const QUOTE_VALID_DAYS = 15
const QUOTE_TERMS = [
  '1. Prices are valid until the date shown above.',
  '2. GST extra as applicable at the time of invoicing.',
  '3. Delivery: within 7–10 working days from the date of your purchase order.',
  '4. Payment: 50% advance with the order, balance before dispatch.',
].join('\n')
/** Terms from the Sales template; the quotation wording only when the template has none */
const startTerms = (b: InvoiceBranding, quote: boolean) => b.terms.trim() || (quote ? QUOTE_TERMS : '')
/** Fields a quotation does not need — hidden by default, can be added back */
const QUOTE_HIDDEN: DetailKey[] = ['dc', 'dcDate', 'vendorCode']
const COPY_LABELS = [
  'Original for Recipient',
  'Duplicate for Transporter',
  'Triplicate for Supplier',
  'Original for Recipient / Transporter / Supplier',
]

/** GSTIN state codes → state name (for place of supply) */
const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
}
const stateOf = (gstin?: string) => {
  const code = (gstin ?? '').slice(0, 2)
  return GST_STATES[code] ? { code, name: GST_STATES[code] } : null
}

let _nextId = 1
const blankLine = (d: Pick<InvoiceDefaults, 'defaultUnit' | 'defaultTaxPct'> = FALLBACK_DEFAULTS): LineItem =>
  ({ id: _nextId++, name: '', partNo: '', hsn: '', qty: 1, unit: d.defaultUnit || 'Nos', rate: 0, discPct: 0, taxPct: d.defaultTaxPct })
const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const today = () => toIso(new Date())
const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + days); return toIso(d) }
const termsDays = (terms?: string) => { const m = (terms ?? '').match(/\d+/); return m ? Number(m[0]) : /immediate/i.test(terms ?? '') ? 0 : null }
const fmtDate = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB').replace(/\//g, '-') : ''

/* ─── Money ─────────────────────────────────────────────────────────────── */
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function calcLine(l: LineItem, zeroRated: boolean) {
  const base    = (Number(l.qty) || 0) * (Number(l.rate) || 0)
  const disc    = base * (Number(l.discPct) || 0) / 100
  const taxable = base - disc
  const tax     = zeroRated ? 0 : taxable * (Number(l.taxPct) || 0) / 100
  return { base, disc, taxable, tax }
}

/* ─── Page ──────────────────────────────────────────────────────────────── */
export default function QuickInvoicePage() {
  const type: InvoiceType = useMemo(() => {
    const t = new URLSearchParams(window.location.search).get('type')
    return t === 'purchase' || t === 'quotation' ? t : 'sales'
  }, [])
  const isQuote = type === 'quotation'
  /** Wording that changes between a tax invoice, a purchase bill and a quotation */
  const doc = isQuote
    ? { title: 'Quotation', noun: 'quotation', party: 'Quotation For', no: 'Quotation No', date: 'Quotation Date', due: 'Valid Until',
        po: 'Enquiry Ref', poDate: 'Enquiry Date', delivery: 'Delivery Period', words: 'Amount (in words)' }
    : { title: type === 'purchase' ? 'Purchase Invoice' : 'Tax Invoice', noun: 'invoice', party: type === 'purchase' ? 'Supplier (Billed From)' : 'Billed To',
        no: 'Invoice No', date: 'Invoice Date', due: 'Due Date', po: 'PO No', poDate: 'PO Date', delivery: 'Delivery', words: 'Amount Chargeable (in words)' }

  // The whole look follows Business Control → Templates (Sales template; Purchase template for a bill):
  // layout, colour, font, logo, seal, signature, bank details, terms and watermark. The organisation's
  // remembered design shows at once and is refreshed from the server below — never the default design first.
  const brandKind = type === 'purchase' ? 'purchase' : 'sales'
  const [initialBrand] = useState<InvoiceBranding>(() => peekInvoiceBranding(brandKind))
  const [company, setCompany] = useState<Company>(initialBrand.company)
  const [products, setProducts] = useState<Product[]>([])
  const [parties, setParties]   = useState<Party[]>([])
  const [defaults, setDefaults] = useState<InvoiceDefaults>(FALLBACK_DEFAULTS)
  const [nextNo, setNextNo]     = useState('')
  const [partySearch, setPartySearch] = useState(false)
  const [openSearch, setOpenSearch]   = useState<number | null>(null)

  // Document fields — replaced by the tenant's invoice defaults once they load (applyDefaults)
  const [copyLabel, setCopyLabel]     = useState(COPY_LABELS[0])
  const [invoiceNo, setInvoiceNo]     = useState('')
  const [invoiceDate, setInvoiceDate] = useState(today())
  const [dueDate, setDueDate]         = useState('')
  const [poNo, setPoNo]               = useState('')
  const [poDate, setPoDate]           = useState('')
  const [dcNo, setDcNo]               = useState('')
  const [dcDate, setDcDate]           = useState('')
  const [delivery, setDelivery]       = useState('')
  const [vendorCode, setVendorCode]   = useState('')
  const [lutNo, setLutNo]             = useState('')
  const [placeOfSupply, setPlace]     = useState('')
  const [treatment, setTreatment]     = useState<TaxTreatment>('intra')
  const [showSeal, setShowSeal]       = useState(true)
  const [billTo, setBillTo]           = useState<PartyInfo>({ name: '', gstin: '', address: '', phone: '' })
  const [shipSame, setShipSame]       = useState(true)
  const [shipTo, setShipTo]           = useState<PartyInfo>({ name: '', gstin: '', address: '', phone: '' })
  const [hiddenFields, setHiddenFields] = useState<Set<DetailKey>>(new Set())
  const [shipParties, setShipParties] = useState<TaggedParty[]>([])
  const [shipSearch, setShipSearch]   = useState(false)
  const [lines, setLines]             = useState<LineItem[]>([blankLine()])
  const [terms, setTerms]             = useState(startTerms(initialBrand, isQuote))
  const [notes, setNotes]             = useState('')
  const [bank, setBank]               = useState(type === 'purchase' ? '' : initialBrand.bank)
  /** Settings → Finance → Bank Accounts: the default prints; another can be picked for this document */
  const [banks, setBanks]             = useState<BankAccount[]>([])
  const [bankId, setBankId]           = useState<number | ''>('')
  useEffect(() => {
    if (type === 'purchase') return
    listBankAccounts().then(list => {
      const active = list.filter(b => b.status === 'Active')
      setBanks(active)
      const def = active.find(b => b.isDefault)
      // Selected only when the template prints bank details (Show bank details on)
      if (def && initialBrand.bank) setBankId(def.id)
    }).catch(() => {})
  }, [type, initialBrand.bank])
  const pickBank = (v: string) => {
    if (v === '') { setBankId(''); setBank(''); return }
    const a = banks.find(b => b.id === Number(v))
    if (a) { setBankId(a.id); setBank(formatBankAccount(a)) }
  }

  /** Start (or restart) the form from the tenant's invoice defaults */
  const [brand, setBrand] = useState<InvoiceBranding>(initialBrand)
  const applyDefaults = (d: InvoiceDefaults, number: string, b: InvoiceBranding = brand) => {
    const date = today()
    setInvoiceNo(number); setInvoiceDate(date); setDueDate(addDays(date, isQuote ? QUOTE_VALID_DAYS : d.dueDays))
    setPoNo(''); setPoDate(''); setDcNo(''); setDcDate(''); setDelivery(''); setVendorCode('')
    setLutNo(d.lutNo); setPlace(d.placeOfSupply); setTreatment(d.gstType)
    setTerms(startTerms(b, isQuote)); setNotes(d.notes); setBank(type === 'purchase' ? '' : b.bank)
    setBillTo({ name: '', gstin: '', address: '', phone: '' }); setShipTo({ name: '', gstin: '', address: '', phone: '' }); setShipSame(true)
    setHiddenFields(new Set(isQuote ? QUOTE_HIDDEN : []))
    setLines([blankLine(d)])
  }

  // Company, theme colour, logo, products, parties and invoice defaults for the signed-in tenant
  useEffect(() => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('freerp_jwt') ?? ''}` }
    const get = (url: string) => fetch(url, { headers }).then(r => r.ok ? r.json() : null).catch(() => null)
    Promise.all([
      get('/api/config/invoice-defaults'),
      get(type === 'purchase' ? '/api/vendors' : '/api/customers'),
      type === 'purchase' ? Promise.resolve(null) : get('/api/config/number-series'),
      loadInvoiceBranding(brandKind),
    ]).then(([defs, partyList, series, b]) => {
      const d: InvoiceDefaults = { ...FALLBACK_DEFAULTS, ...(defs ?? {}) }
      // Suggest the next number of the organisation's series (Business Control → Number Series)
      const key = isQuote ? 'proposal' : 'salesInvoice'
      const number = Array.isArray(series) ? String((series as { key: string; next: string }[]).find(s => s.key === key)?.next ?? '') : ''
      setDefaults(d); setNextNo(number); setBrand(b); setCompany(b.company)
      applyDefaults(d, number, b)
      if (Array.isArray(partyList)) setParties((partyList as Party[]).filter(p => !p.deletedAt && p.status !== 'Inactive'))
    })
    // Shipped To can be any customer or vendor (e.g. goods delivered to a vendor's site)
    Promise.all([get('/api/customers'), get('/api/vendors')]).then(([custs, vends]) => {
      const live = (list: unknown, kind: TaggedParty['kind']) =>
        (Array.isArray(list) ? list as Party[] : []).filter(p => !p.deletedAt && p.status !== 'Inactive').map(p => ({ ...p, kind }))
      setShipParties([...live(custs, 'customer'), ...live(vends, 'vendor')])
    })
    get('/api/products').then(prods => {
      if (Array.isArray(prods)) setProducts((prods as Product[]).filter(p => !p.deletedAt && p.status !== 'Inactive'))
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A template saved in another tab (Business Control → Templates) restyles this page at once;
  // what was typed — including the terms — is kept
  useEffect(() => {
    const onSaved = (e: StorageEvent) => {
      if (e.key !== 'boss_tpl_saved') return
      loadInvoiceBranding(brandKind).then(b => {
        setBrand(b); setCompany(b.company)
        if (type !== 'purchase') setBank(b.bank)
      })
    }
    window.addEventListener('storage', onSaved)
    return () => window.removeEventListener('storage', onSaved)
  }, [brandKind, type])

  // ── Party (customer / vendor) picker ─────────────────────────────────────
  const partyMatches = useMemo(() => {
    const q = billTo.name.trim().toLowerCase()
    const list = q ? parties.filter(p => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : parties
    return list.slice(0, 8)
  }, [parties, billTo.name])

  const shipMatches = useMemo(() => {
    const q = shipTo.name.trim().toLowerCase()
    const list = q ? shipParties.filter(p => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : shipParties
    return list.slice(0, 8)
  }, [shipParties, shipTo.name])

  const pickParty = (p: Party) => {
    setBillTo({ name: p.name, address: p.address ?? '', gstin: p.gstNo ?? '', phone: p.phone ?? '' })
    setPartySearch(false)
    // Due date from the party's payment terms ("30 days", "Immediate"), else the tenant default (a quotation keeps its validity date)
    if (!isQuote) setDueDate(addDays(invoiceDate, termsDays(p.paymentTerms) ?? defaults.dueDays))
    // Same state → CGST + SGST; other state → IGST (an LUT / SEZ invoice stays zero-rated)
    const ours = stateOf(company.gstNo), theirs = stateOf(p.gstNo)
    if (theirs) {
      setPlace(`${theirs.name} (${theirs.code})`)
      if (ours && treatment !== 'lut') setTreatment(ours.code === theirs.code ? 'intra' : 'inter')
    }
  }

  // ── Lines ────────────────────────────────────────────────────────────────
  const setLine = (id: number, patch: Partial<LineItem>) =>
    setLines(prev => prev.map(l => l.id === id ? { ...l, ...patch } : l))
  /** Add an item line and put the cursor in its description */
  const addLine = () => {
    setLines(prev => [...prev, blankLine(defaults)])
    setTimeout(() => {
      const boxes = document.querySelectorAll<HTMLTextAreaElement>('.qi-desc > textarea')
      boxes[boxes.length - 1]?.focus()
    }, 0)
  }
  const removeLine = (id: number) => setLines(prev => prev.length > 1 ? prev.filter(l => l.id !== id) : [blankLine(defaults)])
  const pickProduct = (id: number, p: Product) => {
    setLine(id, {
      name: p.name, hsn: p.hsn || '', unit: p.unit || 'Nos',
      rate: Number(type === 'purchase' ? p.purchasePrice : p.sellingPrice) || 0,
      taxPct: Number(p.taxPct) || 0,
    })
    setOpenSearch(null)
  }
  const matches = (q: string) => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return products.filter(p => p.name.toLowerCase().includes(s) || (p.code ?? '').toLowerCase().includes(s)).slice(0, 8)
  }

  // ── Totals ───────────────────────────────────────────────────────────────
  const zeroRated = treatment === 'lut'
  const totals = useMemo(() => {
    const rows = lines.map(l => calcLine(l, zeroRated))
    const gross    = rows.reduce((s, r) => s + r.base, 0)
    const discount = rows.reduce((s, r) => s + r.disc, 0)
    const taxable  = rows.reduce((s, r) => s + r.taxable, 0)
    const tax      = rows.reduce((s, r) => s + r.tax, 0)
    // GST per rate for the CGST/SGST or IGST rows
    const byRate = new Map<number, number>()
    lines.forEach((l, i) => { if (rows[i].tax) byRate.set(l.taxPct, (byRate.get(l.taxPct) ?? 0) + rows[i].tax) })
    const exact = taxable + tax
    const grand = Math.round(exact)
    return { rows, gross, discount, taxable, tax, byRate: [...byRate.entries()].sort((a, b) => a[0] - b[0]), roundOff: grand - exact, grand }
  }, [lines, zeroRated])

  const [showDisc, setShowDisc] = useState(false)
  const [emailing, setEmailing] = useState(false)
  const hasDiscount = showDisc || lines.some(l => Number(l.discPct) > 0)
  const rateList = [...new Set(lines.filter(l => l.name.trim() || l.rate).map(l => l.taxPct))]
  const singleRate = rateList.length === 1 ? rateList[0] : null

  const reset = () => {
    if (!window.confirm(`Clear this ${doc.noun} and start again from your invoice defaults?`)) return
    applyDefaults(defaults, nextNo)
  }
  const print = () => {
    const prev = document.title
    document.title = `${doc.title} ${invoiceNo || ''}`.trim()
    window.print()
    document.title = prev
  }

  const title = doc.title
  const partyLabel = doc.party
  const ship = shipSame ? billTo : shipTo
  // Columns: SL, Description, HSN, UOM, Qty, Rate, [Disc%], [GST% — not on a zero-rated LUT invoice], Amount
  const showGst = !zeroRated
  const colCount = 7 + (hasDiscount ? 1 : 0) + (showGst ? 1 : 0)

  /**
   * One "label : value" row in the details box (a plain function, not a component, so inputs keep focus).
   * Optional rows have a ✕ (screen only) that removes them from this invoice.
   */
  const row = (key: DetailKey, label: string, value: string, onChange: (v: string) => void,
               opts: { date?: boolean; placeholder?: string; fixed?: boolean } = {}) =>
    hiddenFields.has(key) ? null : (
      // An optional row left empty is not printed (screen keeps it so it can be filled in)
      <tr key={key} className={!opts.fixed && !value.trim() ? 'qi-empty' : undefined}>
        <th>
          <span className="qi-th-label">
            {label}
            {!opts.fixed && (
              <button type="button" className="qi-field-x qi-screen" title={`Remove ${label} from this invoice`} aria-label={`Remove ${label}`}
                onClick={() => setHiddenFields(s => new Set(s).add(key))}>
                <X size={10}/>
              </button>
            )}
          </span>
        </th>
        <td>
          {opts.date ? (
            <>
              <input className="qi-field qi-screen" type="date" value={value} onChange={e => onChange(e.target.value)}/>
              <span className="qi-print">{fmtDate(value)}</span>
            </>
          ) : (
            <input maxLength={15} className="qi-field" value={value} onChange={e => onChange(e.target.value)} placeholder={opts.placeholder ?? ''}/>
          )}
        </td>
      </tr>
    )

  return (
    <div className="qi" style={{ ...sheetVars(brand), '--qi-primary': company.primary } as CSSProperties}>
      {/* ── Toolbar (hidden when printing) ─────────────────────────────── */}
      <header className="qi-toolbar">
        <div className="qi-toolbar-title">
          <strong>Quick {title}</strong>
          <span>A4 portrait · design from Business Control → Templates</span>
        </div>
        <div className="qi-toolbar-actions">
          {!isQuote && (
            <select className="qi-select" value={copyLabel} onChange={e => setCopyLabel(e.target.value)} aria-label="Copy">
              {COPY_LABELS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          {banks.length > 0 && (
            <select className="qi-select" value={bankId} onChange={e => pickBank(e.target.value)} aria-label="Bank account printed"
              title="Bank account printed on this document (Settings → Finance → Bank Accounts)">
              {banks.map(b => <option key={b.id} value={b.id}>Bank: {bankAccountName(b)}{b.isDefault ? ' (default)' : ''}</option>)}
              <option value="">No bank details</option>
            </select>
          )}
          <div className="qi-seg" role="radiogroup" aria-label="Tax treatment">
            {([['intra', 'CGST + SGST'], ['inter', 'IGST'], ['lut', 'SEZ / Export (LUT)']] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={treatment === k} className={treatment === k ? 'on' : ''} onClick={() => setTreatment(k)}>{label}</button>
            ))}
          </div>
          {(brand.sealUrl || brand.signatureUrl) && (
            <label className="qi-check" title="Print the company seal and signature from Business Control → Templates (Brand Kit)">
              <input type="checkbox" checked={showSeal} onChange={e => setShowSeal(e.target.checked)}/> Seal &amp; signature
            </label>
          )}
          <button type="button" className="qi-btn" onClick={addLine}><Plus size={14}/> Add line</button>
          <button type="button" className="qi-btn" onClick={reset} title={`Clear the ${doc.noun}`}><RotateCcw size={14}/> Reset</button>
          <button type="button" className="qi-btn" onClick={() => setEmailing(true)} disabled={!lines.some(l => l.name.trim())}
            title={lines.some(l => l.name.trim()) ? `Email this ${doc.noun}` : `Add an item before emailing the ${doc.noun}`}><Mail size={14}/> Email</button>
          <button type="button" className="qi-btn qi-btn--primary" onClick={print}><Printer size={14}/> Print</button>
        </div>
      </header>

      {/* ── A4 sheet ───────────────────────────────────────────────────── */}
      <main className="qi-desk">
        <article className={`qi-sheet is-${brand.style}`} aria-label={title}>
          <div className="qi-frame">
            {/* Title strip */}
            <div className="qi-strip">
              <span/>
              <h2>{title}</h2>
              <span className="qi-copy">{isQuote ? '' : `(${copyLabel})`}</span>
            </div>

            {/* Company header */}
            <section className="qi-company">
              <div className="qi-logo-cell">
                {company.logoUrl
                  ? <img className="qi-logo-img" src={company.logoUrl} alt={company.name}/>
                  : <span className="qi-logo">{(company.logoText || company.name || 'BE').slice(0, 2).toUpperCase()}</span>}
              </div>
              <div className="qi-company-text">
                <h1>{company.name || 'Your Company'}</h1>
                {company.tagline && <p className="qi-tagline">{company.tagline}</p>}
                {company.address && <p>{company.address}</p>}
                <p>
                  {company.gstNo && <><b>GSTIN:</b> {company.gstNo}</>}
                  {company.phone && <><span className="qi-dot">|</span><b>Mobile:</b> {company.phone}</>}
                  {company.email && <><span className="qi-dot">|</span><b>Email:</b> {company.email}</>}
                </p>
              </div>
              <div className="qi-logo-cell" aria-hidden/>
            </section>

            {/* Parties + document details */}
            <section className="qi-mid">
              <div className="qi-party">
                <div className="qi-label">{partyLabel}</div>
                <div className="qi-party-pick">
                  <input maxLength={255}
                    className="qi-field qi-party-name"
                    value={billTo.name}
                    placeholder={type === 'purchase' ? 'Search a vendor or type a supplier name…' : 'Search a customer or type a name…'}
                    onChange={e => { setBillTo({ ...billTo, name: e.target.value }); setPartySearch(true) }}
                    onFocus={() => setPartySearch(true)}
                    onBlur={() => setTimeout(() => setPartySearch(false), 150)}
                  />
                  {partySearch && partyMatches.length > 0 && (
                    <ul className="qi-suggest" role="listbox">
                      {partyMatches.map(p => (
                        <li key={p.id}>
                          <button type="button" onMouseDown={e => { e.preventDefault(); pickParty(p) }}>
                            <strong>{p.name}</strong>
                            <span>{p.code}{p.gstNo ? ` · ${p.gstNo}` : ''}{stateOf(p.gstNo) ? ` · ${stateOf(p.gstNo)!.name}` : ''}{p.paymentTerms ? ` · ${p.paymentTerms}` : ''}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <textarea maxLength={2000} className="qi-field qi-addr qi-grow" rows={2} value={billTo.address} onChange={e => setBillTo({ ...billTo, address: e.target.value })} placeholder="Address"/>
                <div className="qi-kv">
                  <span className={billTo.gstin.trim() ? undefined : 'qi-empty'}>GSTIN</span><input maxLength={15} className={`qi-field qi-strong${billTo.gstin.trim() ? '' : ' qi-empty'}`} value={billTo.gstin} onChange={e => setBillTo({ ...billTo, gstin: e.target.value.toUpperCase() })} placeholder="—"/>
                  <span className={billTo.phone.trim() ? undefined : 'qi-empty'}>Phone</span><PhoneInput className={`qi-field${billTo.phone.trim() ? '' : ' qi-empty'}`} value={billTo.phone} onChange={e => setBillTo({ ...billTo, phone: e.target.value })}/>
                  {stateOf(billTo.gstin) && <><span>State</span><b>{stateOf(billTo.gstin)!.name} ({stateOf(billTo.gstin)!.code})</b></>}
                </div>

                <div className="qi-label qi-label--ship">
                  Shipped To
                  <label className="qi-same qi-screen"><input type="checkbox" checked={shipSame} onChange={e => setShipSame(e.target.checked)}/> Same as above</label>
                </div>
                {shipSame ? (
                  <div className="qi-static">{ship.name ? 'Same as billing address' : <span className="qi-muted">Same as billing address</span>}</div>
                ) : (
                  <>
                    <div className="qi-party-pick">
                      <input maxLength={255}
                        className="qi-field qi-strong"
                        value={shipTo.name}
                        placeholder="Search a customer or vendor, or type a consignee…"
                        onChange={e => { setShipTo({ ...shipTo, name: e.target.value }); setShipSearch(true) }}
                        onFocus={() => setShipSearch(true)}
                        onBlur={() => setTimeout(() => setShipSearch(false), 150)}
                      />
                      {shipSearch && shipMatches.length > 0 && (
                        <ul className="qi-suggest" role="listbox">
                          {shipMatches.map(p => (
                            <li key={`${p.kind}-${p.id}`}>
                              <button type="button" onMouseDown={e => {
                                e.preventDefault()
                                setShipTo({ name: p.name, address: p.address ?? '', gstin: p.gstNo ?? '', phone: p.phone ?? '' })
                                setShipSearch(false)
                              }}>
                                <strong>{p.name} <em className={`qi-kind qi-kind--${p.kind}`}>{p.kind === 'customer' ? 'Customer' : 'Vendor'}</em></strong>
                                <span>{p.code}{p.gstNo ? ` · ${p.gstNo}` : ''}{p.address ? ` · ${p.address}` : ''}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <textarea maxLength={2000} className="qi-field qi-addr qi-grow" rows={1} value={shipTo.address} onChange={e => setShipTo({ ...shipTo, address: e.target.value })} placeholder="Delivery address"/>
                    <div className="qi-kv">
                      <span className={shipTo.gstin.trim() ? undefined : 'qi-empty'}>GSTIN</span><input maxLength={15} className={`qi-field qi-strong${shipTo.gstin.trim() ? '' : ' qi-empty'}`} value={shipTo.gstin} onChange={e => setShipTo({ ...shipTo, gstin: e.target.value.toUpperCase() })} placeholder="—"/>
                      <span className={shipTo.phone.trim() ? undefined : 'qi-empty'}>Phone</span><PhoneInput className={`qi-field${shipTo.phone.trim() ? '' : ' qi-empty'}`} value={shipTo.phone} onChange={e => setShipTo({ ...shipTo, phone: e.target.value })}/>
                    </div>
                  </>
                )}
              </div>

              <div className="qi-details-wrap">
                <table className="qi-details">
                  <tbody>
                    {row('invoiceNo', doc.no, invoiceNo, setInvoiceNo, { placeholder: isQuote ? 'QT-0001' : 'INV-0001', fixed: true })}
                    {row('invoiceDate', doc.date, invoiceDate, setInvoiceDate, { date: true, fixed: true })}
                    {row('due', doc.due, dueDate, setDueDate, { date: true })}
                    {row('po', doc.po, poNo, setPoNo, { placeholder: '—' })}
                    {row('poDate', doc.poDate, poDate, setPoDate, { date: true })}
                    {row('dc', 'DC No', dcNo, setDcNo, { placeholder: '—' })}
                    {row('dcDate', 'DC Date', dcDate, setDcDate, { date: true })}
                    {row('vendorCode', 'Vendor Code', vendorCode, setVendorCode, { placeholder: '—' })}
                    {row('delivery', doc.delivery, delivery, setDelivery, { placeholder: isQuote ? 'e.g. 7–10 days from PO' : 'e.g. By road / Door delivery' })}
                    {row('place', 'Place of Supply', placeOfSupply, setPlace, { placeholder: 'e.g. Tamil Nadu (33)' })}
                    {(zeroRated || lutNo) && row('lut', 'LUT No', lutNo, setLutNo, { placeholder: 'ARN of the LUT' })}
                  </tbody>
                </table>
                {/* Removed fields can be added back (screen only) */}
                {hiddenFields.size > 0 && (
                  <div className="qi-restore qi-screen">
                    {DETAIL_FIELDS.filter(f => hiddenFields.has(f.key)).map(f => (
                      <button key={f.key} type="button" onClick={() => setHiddenFields(s => { const n = new Set(s); n.delete(f.key); return n })}>
                        <Plus size={10}/> {({ due: doc.due, po: doc.po, poDate: doc.poDate, delivery: doc.delivery } as Partial<Record<DetailKey, string>>)[f.key] ?? f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Items — column rules run down to the totals like a ruled invoice book */}
            <table className={`qi-items${hasDiscount ? ' has-disc' : ''}`}>
              <colgroup>
                <col className="w-sl"/><col/><col className="w-hsn"/><col className="w-uom"/><col className="w-qty"/>
                <col className="w-rate"/>{hasDiscount && <col className="w-disc"/>}{showGst && <col className="w-gst"/>}<col className="w-amt"/>
              </colgroup>
              <thead>
                <tr>
                  <th>Sl.No</th><th className="l">Description of Goods / Services</th><th>HSN / SAC</th><th>UOM</th><th className="r">Qty</th>
                  <th className="r">Rate</th>{hasDiscount && <th className="r">Disc %</th>}{showGst && <th className="r">GST %</th>}<th className="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const r = totals.rows[i]
                  const found = openSearch === l.id ? matches(l.name) : []
                  return (
                    <tr key={l.id}>
                      <td className="c">{i + 1}</td>
                      <td className="qi-desc">
                        <textarea maxLength={2000}
                          rows={1}
                          className="qi-field qi-strong qi-grow"
                          value={l.name}
                          placeholder="Type or search a product…"
                          onChange={e => { setLine(l.id, { name: e.target.value }); setOpenSearch(l.id) }}
                          onFocus={() => setOpenSearch(l.id)}
                          onBlur={() => setTimeout(() => setOpenSearch(o => o === l.id ? null : o), 150)}
                          onKeyDown={e => {
                            // Enter picks the first matching product, otherwise starts the next item (Shift+Enter = line break)
                            if (e.key !== 'Enter' || e.shiftKey) return
                            e.preventDefault()
                            if (found.length > 0) pickProduct(l.id, found[0])
                            else addLine()
                          }}
                        />
                        {found.length > 0 && (
                          <ul className="qi-suggest" role="listbox">
                            {found.map(p => (
                              <li key={p.id}>
                                <button type="button" onMouseDown={e => { e.preventDefault(); pickProduct(l.id, p) }}>
                                  <strong>{p.name}</strong>
                                  <span>{p.code} · HSN {p.hsn || '—'} · {p.unit || 'Nos'} · ₹{money(Number(type === 'purchase' ? p.purchasePrice : p.sellingPrice) || 0)} · GST {p.taxPct}%</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="qi-partno">
                          <span className={l.partNo ? '' : 'qi-screen'}>Part No:</span>
                          <input maxLength={255} className="qi-field" value={l.partNo} onChange={e => setLine(l.id, { partNo: e.target.value })} placeholder="optional"/>
                        </div>
                        <button type="button" className="qi-remove qi-screen" onClick={() => removeLine(l.id)} title="Remove line" aria-label={`Remove line ${i + 1}`}><X size={12}/></button>
                      </td>
                      <td><input maxLength={8} className="qi-field c" value={l.hsn} onChange={e => setLine(l.id, { hsn: e.target.value })} placeholder="—"/></td>
                      <td><input maxLength={255} className="qi-field c" value={l.unit} onChange={e => setLine(l.id, { unit: e.target.value })}/></td>
                      <td><input className="qi-field r" type="number" min={0} step="any" value={l.qty} onChange={e => setLine(l.id, { qty: Number(e.target.value) })}/></td>
                      <td>
                        <input className="qi-field r qi-screen" type="number" min={0} step="any" value={l.rate} onChange={e => setLine(l.id, { rate: Number(e.target.value) })}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addLine() } }}/>
                        {/* Printed with two decimals so rates line up with amounts */}
                        <span className="qi-print r qi-num">{money(Number(l.rate) || 0)}</span>
                      </td>
                      {hasDiscount && <td><input className="qi-field r" type="number" min={0} max={100} step="any" value={l.discPct} onChange={e => setLine(l.id, { discPct: Number(e.target.value) })}/></td>}
                      {showGst && <td>
                        <select className="qi-field r qi-screen" value={l.taxPct} onChange={e => setLine(l.id, { taxPct: Number(e.target.value) })}>
                          {[...new Set([...GST_RATES, l.taxPct])].map(t => <option key={t} value={t}>{t}%</option>)}
                        </select>
                        <span className="qi-print r">{l.taxPct}%</span>
                      </td>}
                      <td className="r qi-num">{money(r.taxable)}</td>
                    </tr>
                  )
                })}
                {/* One stretch row soaks up the sheet's spare height so the column lines run to the totals */}
                <tr className="qi-pad qi-stretch" onClick={addLine} title="Click to add an item">{Array.from({ length: colCount }).map((_, c) => <td key={c}/>)}</tr>
              </tbody>
            </table>
            <div className="qi-item-actions qi-screen">
              <button type="button" className="qi-additem" onClick={addLine}><Plus size={13}/> Add item</button>
              <span className="qi-item-hint">or press Enter in the last line</span>
              {!hasDiscount && (
                <button type="button" className="qi-addline" onClick={() => setShowDisc(true)} title="Show a discount column">+ Discount column</button>
              )}
            </div>

            {/* Amount in words + totals */}
            <section className="qi-sum">
              <div className="qi-words">
                <div className="qi-label">{doc.words}</div>
                <p className="qi-words-text">{amountInWords(totals.grand).toUpperCase()}</p>
                {zeroRated && (
                  <p className="qi-lut">
                    Supply meant for {type === 'purchase' ? 'SEZ' : 'export / SEZ unit'} under LUT{lutNo ? ` No. ${lutNo}` : ''} without payment of integrated tax (IGST).
                  </p>
                )}
                {bank && (
                  <div className="qi-bank">
                    <div className="qi-label">Bank Details</div>
                    <p>{bank}</p>
                  </div>
                )}
                {notes && <p className="qi-notes">{notes}</p>}
              </div>
              <table className="qi-totals">
                <tbody>
                  {hasDiscount && <tr><th>Gross Amount</th><td>{money(totals.gross)}</td></tr>}
                  {hasDiscount && <tr><th>Less: Discount</th><td>−{money(totals.discount)}</td></tr>}
                  <tr><th>Taxable Amount</th><td>{money(totals.taxable)}</td></tr>
                  {treatment === 'intra' && (totals.byRate.length ? totals.byRate.map(([rate, tax]) => (
                    <FragmentRows key={rate} rows={[[`CGST @ ${rate / 2}%`, money(tax / 2)], [`SGST @ ${rate / 2}%`, money(tax / 2)]]}/>
                  )) : <FragmentRows rows={[[`CGST${singleRate !== null ? ` @ ${singleRate / 2}%` : ''}`, money(0)], [`SGST${singleRate !== null ? ` @ ${singleRate / 2}%` : ''}`, money(0)]]}/>)}
                  {treatment === 'inter' && (totals.byRate.length ? totals.byRate.map(([rate, tax]) => (
                    <tr key={rate}><th>IGST @ {rate}%</th><td>{money(tax)}</td></tr>
                  )) : <tr><th>IGST</th><td>{money(0)}</td></tr>)}
                  {treatment === 'lut' && <tr><th>IGST (under LUT)</th><td>{money(0)}</td></tr>}
                  {Math.abs(totals.roundOff) >= 0.005 && <tr><th>Round Off</th><td>{totals.roundOff >= 0 ? '' : '−'}{money(Math.abs(totals.roundOff))}</td></tr>}
                  <tr className="qi-grand"><th>Total Amount</th><td>₹ {money(totals.grand)}</td></tr>
                </tbody>
              </table>
            </section>

            {/* Terms */}
            <section className="qi-terms">
              <div className="qi-label">Terms &amp; Conditions</div>
              <textarea maxLength={2000} className="qi-field qi-grow" rows={2} value={terms} onChange={e => setTerms(e.target.value)} placeholder="Terms and conditions"/>
            </section>

            {/* Signatures */}
            <section className="qi-sign">
              <div>
                <div className="qi-sign-for qi-sign-note">{isQuote ? 'We accept this quotation and its terms' : 'Received the above goods in good condition'}</div>
                <div className="qi-sign-space"/>
                <div className="qi-sign-label">{isQuote ? 'Accepted by (Customer Seal & Signature)' : 'Customer Seal & Signature'}</div>
              </div>
              <div className="r">
                <div className="qi-sign-for">For <b>{(company.name || 'Your Company').toUpperCase()}</b></div>
                {/* Default seal + signature from the Brand Kit (Business Control → Templates) */}
                <div className="qi-sign-space qi-sign-art">
                  {showSeal && brand.sealUrl && <img className="qi-seal" src={brand.sealUrl} alt="Company seal"/>}
                  {showSeal && brand.signatureUrl && <img className="qi-signature" src={brand.signatureUrl} alt="Authorised signature"/>}
                </div>
                <div className="qi-sign-label">{brand.signatureLabel}</div>
              </div>
            </section>
          </div>
          <Watermark text={brand.watermark} color="var(--qi-primary)"/>
          <p className="qi-generated">This is a computer-generated {doc.noun}.</p>
        </article>
      </main>
      {emailing && (
        <EmailDocumentDialog
          title={doc.title} docType={`quick-${type}`} docNo={invoiceNo}
          party={billTo.name.trim() ? { kind: type === 'purchase' ? 'vendor' : 'customer', name: billTo.name.trim() } : undefined}
          companyName={company.name} summary={`dated ${fmtDate(invoiceDate)} for ₹ ${money(totals.grand)}`}
          getAttachmentHtml={() => {
            const sheet = document.querySelector<HTMLElement>('.qi-desk .qi-sheet')
            return sheet ? documentHtml(sheet, `${doc.title} ${invoiceNo}`.trim()) : null
          }}
          onClose={() => setEmailing(false)}
        />
      )}
    </div>
  )
}

/** Two or more <tr> label/value rows without a wrapping element */
function FragmentRows({ rows }: { rows: [string, string][] }) {
  return <>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</>
}
