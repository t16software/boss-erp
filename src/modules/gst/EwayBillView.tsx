/**
 * GST → E-way bill: Part A (document, from, to, goods) and Part B (transport) for a consignment — filled in from
 * a posted sales invoice or typed — checked, and saved as JSON in the e-way bill portal's bulk-upload layout
 * (e-Way Bill → Generate Bulk). An e-way bill is needed to move goods worth more than ₹50,000.
 */
import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, FileDown, Plus, Search, Trash2, Truck, X } from 'lucide-react'
import { api } from '../../services/api'
import { saveJson } from '../../services/dataFileFormats'
import { GST_STATES, STATE_OPTIONS, gstinProblem, normGstin, stateOfGstin } from '../../services/gstin'
import { usePageAccess } from '../../services/rolePermissions'
import { localToday } from '../../services/dates'
import { Panel } from './gstUi'
import { inr, fmtDate, errText, r2 } from './gstShared'
import { qtyProps } from '../../services/units'

type Item = { name: string; hsn: string; qty: number; unit: string; taxable: number; taxPct: number }
type Form = {
  supplyType: 'O' | 'I'; subSupplyType: number; docType: 'INV' | 'BIL' | 'CHL' | 'BOE' | 'OTH'; docNo: string; docDate: string
  fromGstin: string; fromTrdName: string; fromAddr1: string; fromPlace: string; fromPincode: string; fromStateCode: string
  toGstin: string; toTrdName: string; toAddr1: string; toPlace: string; toPincode: string; toStateCode: string
  transMode: '1' | '2' | '3' | '4'; transDistance: string; transporterId: string; transporterName: string; transDocNo: string; transDocDate: string
  vehicleNo: string; vehicleType: 'R' | 'O'
}
type Fill = {
  supplyType: 'O'; subSupplyType: number; docType: 'INV'; docNo: string; docDate: string; inter: boolean
  fromGstin: string; fromTrdName: string; fromAddr1: string; fromPlace: string; fromPincode: number; fromStateCode: number
  toGstin: string; toTrdName: string; toAddr1: string; toPlace: string; toPincode: number; toStateCode: number
  items: Item[]; value: number; tax: number; needed: boolean; services: number
}
type InvoicePick = { id: number; no: string; date: string; value: number; party: string }

const SUB_SUPPLY = [[1, 'Supply'], [2, 'Import'], [3, 'Export'], [4, 'Job work'], [5, 'For own use'], [6, 'Job work returns'], [7, 'Sales return'], [8, 'Others'], [9, 'SKD / CKD / lots'], [10, 'Line sales'], [11, 'Recipient not known'], [12, 'Exhibition or fairs']] as const
const UNITS = ['NOS', 'PCS', 'KGS', 'GMS', 'LTR', 'MTR', 'BOX', 'SET', 'PRS', 'DOZ', 'BAG', 'BTL', 'CTN', 'ROL', 'PAC', 'TON', 'QTL', 'SQF', 'SQM', 'BDL', 'OTH']
const VEHICLE_RE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$|^TM[A-Z0-9]{6}$/
const pad2 = (s: string | number) => String(s).padStart(2, '0')
const dmy = (iso: string) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : ''
const emptyItem = (): Item => ({ name: '', hsn: '', qty: 1, unit: 'NOS', taxable: 0, taxPct: 18 })

export default function EwayBillView({ company }: { company: { gstin: string; name: string } }) {
  const can = usePageAccess()
  const canMake = can('gst.ewb', 'create')
  const blank = (): Form => ({
    supplyType: 'O', subSupplyType: 1, docType: 'INV', docNo: '', docDate: localToday(),
    fromGstin: company.gstin, fromTrdName: company.name, fromAddr1: '', fromPlace: '', fromPincode: '', fromStateCode: stateOfGstin(company.gstin),
    toGstin: '', toTrdName: '', toAddr1: '', toPlace: '', toPincode: '', toStateCode: '',
    transMode: '1', transDistance: '', transporterId: '', transporterName: '', transDocNo: '', transDocDate: '', vehicleNo: '', vehicleType: 'R',
  })
  const [form, setForm] = useState<Form>(blank)
  const [items, setItems] = useState<Item[]>([emptyItem()])
  const [errors, setErrors] = useState<string[]>([])
  const [filledFrom, setFilledFrom] = useState<{ no: string; value: number; needed: boolean; services: number } | null>(null)
  const [notice, setNotice] = useState('')
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }))
  const setItem = (i: number, patch: Partial<Item>) => setItems(rows => rows.map((r, j) => j === i ? { ...r, ...patch } : r))

  const inter = !!form.fromStateCode && !!form.toStateCode && form.fromStateCode !== form.toStateCode
  const totals = useMemo(() => {
    const t = items.reduce((a, it) => {
      const tax = it.taxable * it.taxPct / 100
      return { taxable: a.taxable + it.taxable, igst: a.igst + (inter ? tax : 0), cgst: a.cgst + (inter ? 0 : tax / 2), sgst: a.sgst + (inter ? 0 : tax / 2) }
    }, { taxable: 0, igst: 0, cgst: 0, sgst: 0 })
    return { taxable: r2(t.taxable), igst: r2(t.igst), cgst: r2(t.cgst), sgst: r2(t.sgst), total: r2(t.taxable + t.igst + t.cgst + t.sgst) }
  }, [items, inter])

  const fillFrom = async (inv: InvoicePick) => {
    setNotice('')
    try {
      const f = await api.get<Fill>(`/gst/ewb/invoice/${inv.id}`)
      setForm(prev => ({
        ...prev, supplyType: 'O', subSupplyType: 1, docType: 'INV', docNo: f.docNo, docDate: f.docDate,
        fromGstin: f.fromGstin, fromTrdName: f.fromTrdName, fromAddr1: f.fromAddr1, fromPlace: f.fromPlace, fromPincode: f.fromPincode ? String(f.fromPincode) : '', fromStateCode: f.fromStateCode ? pad2(f.fromStateCode) : '',
        toGstin: f.toGstin, toTrdName: f.toTrdName, toAddr1: f.toAddr1, toPlace: f.toPlace, toPincode: f.toPincode ? String(f.toPincode) : '', toStateCode: f.toStateCode ? pad2(f.toStateCode) : '',
      }))
      setItems(f.items.length ? f.items.map(i => ({ ...i, hsn: i.hsn.replace(/\D/g, '') })) : [emptyItem()])
      setFilledFrom({ no: f.docNo, value: f.value, needed: f.needed, services: f.services })
      setErrors([])
    } catch (e) { setNotice(errText(e)) }
  }

  const check = (): string[] => {
    const e: string[] = []
    if (!form.docNo.trim()) e.push('Enter the document number.')
    if (form.docNo.length > 16) e.push('The document number can be at most 16 characters on an e-way bill.')
    if (!form.docDate) e.push('Enter the document date.')
    else if (form.docDate > localToday()) e.push('The document date cannot be in the future.')
    if (!form.fromGstin.trim()) e.push('Enter the supplier GSTIN (yours).')
    else if (gstinProblem(form.fromGstin)) e.push(`Supplier GSTIN: ${gstinProblem(form.fromGstin)}`)
    if (form.toGstin.trim() && normGstin(form.toGstin) !== 'URP' && gstinProblem(form.toGstin)) e.push(`Recipient GSTIN: ${gstinProblem(form.toGstin)} (use URP for an unregistered buyer)`)
    if (!/^[1-9]\d{5}$/.test(form.fromPincode)) e.push('Enter the 6-digit pincode the goods leave from.')
    if (!/^[1-9]\d{5}$/.test(form.toPincode)) e.push('Enter the 6-digit pincode of the destination.')
    if (!form.fromStateCode || !form.toStateCode) e.push('Choose both states.')
    const km = Number(form.transDistance)
    if (!Number.isInteger(km) || km < 0 || km > 4000) e.push('Distance must be a whole number of km between 0 and 4000 (0 lets the portal work it out from the pincodes).')
    if (form.transMode === '1' && form.vehicleNo.trim() && !VEHICLE_RE.test(form.vehicleNo.trim())) e.push('Vehicle number looks wrong — like TN01AB1234.')
    if (form.transporterId.trim() && gstinProblem(form.transporterId)) e.push(`Transporter ID: ${gstinProblem(form.transporterId)}`)
    if (form.transMode !== '1' && (!form.transDocNo.trim() || !form.transDocDate)) e.push('For rail, air or ship enter the transport document number and date.')
    const goods = items.filter(i => i.name.trim() || i.taxable)
    if (!goods.length) e.push('Add at least one item.')
    goods.forEach((it, i) => {
      if (!it.name.trim()) e.push(`Item ${i + 1}: enter the product name.`)
      if (!/^\d{4,8}$/.test(it.hsn)) e.push(`Item ${i + 1}: HSN must be 4 to 8 digits.`)
      if (!(it.qty > 0)) e.push(`Item ${i + 1}: quantity must be more than 0.`)
      if (!(it.taxable > 0)) e.push(`Item ${i + 1}: enter the taxable value.`)
    })
    return e
  }

  const download = () => {
    const errs = check()
    setErrors(errs)
    if (errs.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    const goods = items.filter(i => i.name.trim() || i.taxable)
    const main = [...goods].sort((a, b) => b.taxable - a.taxable)[0]
    const toGstin = normGstin(form.toGstin) || 'URP'
    const bill = {
      userGstin: normGstin(form.fromGstin), supplyType: form.supplyType, subSupplyType: form.subSupplyType, subSupplyDesc: '',
      docType: form.docType, docNo: form.docNo.trim(), docDate: dmy(form.docDate), transType: 1,
      fromGstin: normGstin(form.fromGstin), fromTrdName: form.fromTrdName.trim(), fromAddr1: form.fromAddr1.trim(), fromAddr2: '', fromPlace: form.fromPlace.trim(),
      fromPincode: Number(form.fromPincode), fromStateCode: Number(form.fromStateCode), actualFromStateCode: Number(form.fromStateCode),
      toGstin, toTrdName: form.toTrdName.trim(), toAddr1: form.toAddr1.trim(), toAddr2: '', toPlace: form.toPlace.trim(),
      toPincode: Number(form.toPincode), toStateCode: Number(form.toStateCode), actualToStateCode: Number(form.toStateCode),
      totalValue: totals.taxable, cgstValue: totals.cgst, sgstValue: totals.sgst, igstValue: totals.igst, cessValue: 0, TotNonAdvolVal: 0, OthValue: 0, totInvValue: totals.total,
      transMode: Number(form.transMode), transDistance: String(Number(form.transDistance) || 0),
      transporterName: form.transporterName.trim(), transporterId: normGstin(form.transporterId), transDocNo: form.transDocNo.trim(), transDocDate: dmy(form.transDocDate),
      vehicleNo: form.vehicleNo.trim().toUpperCase(), vehicleType: form.vehicleType, mainHsnCode: Number(main.hsn),
      itemList: goods.map((it, i) => ({
        itemNo: i + 1, productName: it.name.trim(), productDesc: it.name.trim(), hsnCode: Number(it.hsn), quantity: it.qty, qtyUnit: it.unit,
        taxableAmount: r2(it.taxable), sgstRate: inter ? 0 : it.taxPct / 2, cgstRate: inter ? 0 : it.taxPct / 2, igstRate: inter ? it.taxPct : 0, cessRate: 0, cessNonAdvol: 0,
      })),
    }
    saveJson({ version: '1.0.0621', billLists: [bill] }, `EWB_${form.docNo.trim().replace(/[^\w-]+/g, '_') || 'draft'}.json`)
  }
  const reset = () => { setForm(blank()); setItems([emptyItem()]); setErrors([]); setFilledFrom(null); setNotice('') }

  return (
    <div className="gst-view">
      <div className="gst-toolbar">
        <InvoicePicker onPick={inv => void fillFrom(inv)}/>
        <span className="gst-grow"/>
        <button type="button" className="coa-btn-outline gst-btn" onClick={reset}><X size={14}/> Clear</button>
      </div>
      {notice && <div className="gst-note error"><AlertCircle size={15}/><span>{notice}</span></div>}
      {filledFrom && (
        <div className={`gst-note ${filledFrom.needed ? 'info' : 'warn'}`}>
          <Truck size={15}/>
          <span>Filled in from <b>{filledFrom.no}</b> (₹{inr(filledFrom.value)}).{' '}
            {filledFrom.needed ? 'Goods worth over ₹50,000 need an e-way bill.' : 'This consignment is ₹50,000 or less — an e-way bill is usually not needed (some states differ within the state).'}
            {filledFrom.services > 0 && ` ${filledFrom.services} service line${filledFrom.services > 1 ? 's were' : ' was'} left out.`}
            {' '}Add the pincodes, distance and vehicle below.</span>
        </div>
      )}
      {errors.length > 0 && (
        <div className="gst-note error gst-errlist">
          <AlertCircle size={15}/>
          <ul>{errors.map(e => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <div className="gst-cols">
        <Panel title="Document">
          <div className="gst-form">
            <label>Supply<select value={form.supplyType} onChange={e => set('supplyType', e.target.value as Form['supplyType'])}><option value="O">Outward (we send)</option><option value="I">Inward (we receive)</option></select></label>
            <label>Reason<select value={form.subSupplyType} onChange={e => set('subSupplyType', Number(e.target.value))}>{SUB_SUPPLY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>Document type<select value={form.docType} onChange={e => set('docType', e.target.value as Form['docType'])}><option value="INV">Tax invoice</option><option value="BIL">Bill of supply</option><option value="CHL">Delivery challan</option><option value="BOE">Bill of entry</option><option value="OTH">Others</option></select></label>
            <label>Document no.<input maxLength={16} value={form.docNo} onChange={e => set('docNo', e.target.value)} placeholder="INV-001"/></label>
            <label>Document date<input type="date" value={form.docDate} max={localToday()} onChange={e => set('docDate', e.target.value)}/></label>
          </div>
        </Panel>
        <Panel title="Transport (Part B)">
          <div className="gst-form">
            <label>Mode<select value={form.transMode} onChange={e => set('transMode', e.target.value as Form['transMode'])}><option value="1">Road</option><option value="2">Rail</option><option value="3">Air</option><option value="4">Ship</option></select></label>
            <label>Distance (km)<input inputMode="numeric" value={form.transDistance} onChange={e => set('transDistance', e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="e.g. 250"/></label>
            {form.transMode === '1' ? <>
              <label>Vehicle no.<input className="mono" maxLength={15} value={form.vehicleNo} onChange={e => set('vehicleNo', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="TN01AB1234"/></label>
              <label>Vehicle type<select value={form.vehicleType} onChange={e => set('vehicleType', e.target.value as Form['vehicleType'])}><option value="R">Regular</option><option value="O">Over-dimensional cargo</option></select></label>
            </> : <>
              <label>Transport doc no.<input maxLength={15} value={form.transDocNo} onChange={e => set('transDocNo', e.target.value)} placeholder="RR / AWB / BL no."/></label>
              <label>Transport doc date<input type="date" value={form.transDocDate} onChange={e => set('transDocDate', e.target.value)}/></label>
            </>}
            <label>Transporter ID <span className="gst-optional">(GSTIN / TRANSIN)</span><input className="mono" maxLength={15} value={form.transporterId} onChange={e => set('transporterId', e.target.value.toUpperCase())} placeholder="Optional"/></label>
            <label>Transporter name<input maxLength={100} value={form.transporterName} onChange={e => set('transporterName', e.target.value)} placeholder="Optional"/></label>
          </div>
        </Panel>
      </div>

      <div className="gst-cols">
        <PartyPanel title="From (dispatch)" prefix="from" form={form} set={set}/>
        <PartyPanel title="To (ship to)" prefix="to" form={form} set={set}/>
      </div>

      <Panel title="Goods" flush extra={canMake && <button type="button" className="coa-btn-outline gst-btn" onClick={() => setItems(r => [...r, emptyItem()])}><Plus size={14}/> Add item</button>}>
        <div className="gst-table-wrap">
          <table className="gst-table gst-edit-table">
            <thead><tr><th>Product</th><th>HSN</th><th className="num">Qty</th><th>Unit</th><th className="num">Taxable value (₹)</th><th className="num">GST %</th><th/></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i}>
                  <td><input maxLength={100} value={it.name} onChange={e => setItem(i, { name: e.target.value })} placeholder="Product name"/></td>
                  <td><input className="mono w-hsn" inputMode="numeric" maxLength={8} value={it.hsn} onChange={e => setItem(i, { hsn: e.target.value.replace(/\D/g, '') })} placeholder="4011"/></td>
                  <td><input className="num w-qty" type="number" {...qtyProps(it.unit)} value={it.qty} onChange={e => setItem(i, { qty: Number(e.target.value) })}/></td>
                  <td><select value={UNITS.includes(it.unit) ? it.unit : 'OTH'} onChange={e => setItem(i, { unit: e.target.value })}>{UNITS.map(u => <option key={u}>{u}</option>)}</select></td>
                  <td><input className="num w-amt" type="number" min={0} step="0.01" value={it.taxable} onChange={e => setItem(i, { taxable: Number(e.target.value) })}/></td>
                  <td><select value={it.taxPct} onChange={e => setItem(i, { taxPct: Number(e.target.value) })}>{[0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40].map(r => <option key={r} value={r}>{r}%</option>)}</select></td>
                  <td>{items.length > 1 && <button type="button" className="gst-icon-btn gst-danger" onClick={() => setItems(r => r.filter((_, j) => j !== i))} aria-label="Remove item"><Trash2 size={14}/></button>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={4}>{inter ? 'Inter-state: IGST' : 'Within the state: CGST + SGST'}</td><td className="num">{inr(totals.taxable)}</td><td colSpan={2}/></tr>
            </tfoot>
          </table>
        </div>
        <div className="gst-ewb-total">
          {inter ? <span>IGST <b>₹{inr(totals.igst)}</b></span> : <><span>CGST <b>₹{inr(totals.cgst)}</b></span><span>SGST <b>₹{inr(totals.sgst)}</b></span></>}
          <span className="grand">Consignment value <b>₹{inr(totals.total)}</b></span>
        </div>
      </Panel>

      <div className="gst-actions">
        <p className="gst-muted">Upload the file on the e-way bill portal under <b>e-Way Bill → Generate Bulk</b>.{form.docDate && ` Document of ${fmtDate(form.docDate)}.`}</p>
        <button type="button" className="coa-btn-primary gst-btn" onClick={download} disabled={!canMake}><FileDown size={15}/> Download e-way bill JSON</button>
      </div>
    </div>
  )
}

function PartyPanel({ title, prefix, form, set }: { title: string; prefix: 'from' | 'to'; form: Form; set: <K extends keyof Form>(k: K, v: Form[K]) => void }) {
  const k = (s: string) => `${prefix}${s}` as keyof Form
  const val = (s: string) => String(form[k(s)] ?? '')
  const gstin = val('Gstin')
  const fixedState = stateOfGstin(gstin)
  return (
    <Panel title={title}>
      <div className="gst-form">
        <label>GSTIN<input className="mono" maxLength={15} value={gstin} placeholder={prefix === 'to' ? 'URP if unregistered' : ''}
          onChange={e => {
            const v = e.target.value.toUpperCase().replace(/\s+/g, '')
            set(k('Gstin'), v as never)
            const st = stateOfGstin(v)   // a GSTIN gives its state
            if (st) set(k('StateCode'), st as never)
          }}/></label>
        <label>Name<input maxLength={100} value={val('TrdName')} onChange={e => set(k('TrdName'), e.target.value as never)}/></label>
        <label className="wide">Address<input maxLength={120} value={val('Addr1')} onChange={e => set(k('Addr1'), e.target.value as never)}/></label>
        <label>Place<input maxLength={50} value={val('Place')} onChange={e => set(k('Place'), e.target.value as never)}/></label>
        <label>Pincode<input inputMode="numeric" maxLength={6} value={val('Pincode')} onChange={e => set(k('Pincode'), e.target.value.replace(/\D/g, '') as never)}/></label>
        <label>State
          <select value={val('StateCode')} disabled={!!fixedState} onChange={e => set(k('StateCode'), e.target.value as never)}>
            <option value="">— choose —</option>
            {fixedState && !STATE_OPTIONS.some(o => o.code === fixedState) && <option value={fixedState}>{GST_STATES[fixedState]}</option>}
            {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name} ({o.code})</option>)}
          </select>
        </label>
      </div>
    </Panel>
  )
}

/** Search posted invoices by number or customer, pick one to fill the form */
function InvoicePicker({ onPick }: { onPick: (inv: InvoicePick) => void }) {
  const [text, setText] = useState('')
  const [list, setList] = useState<InvoicePick[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    let alive = true
    const t = window.setTimeout(() => {
      api.get<InvoicePick[]>(`/gst/ewb/invoices?q=${encodeURIComponent(text.trim())}`).then(r => { if (alive) setList(r) }).catch(() => { if (alive) setList([]) })
    }, 200)
    return () => { alive = false; window.clearTimeout(t) }
  }, [text, open])
  return (
    <div className="gst-picker">
      <div className="coa-search-wrap gst-search">
        <Search size={14} className="coa-search-icon"/>
        <input className="coa-search" maxLength={60} placeholder="Fill from an invoice — number or customer…" value={text}
          onFocus={() => setOpen(true)} onChange={e => { setText(e.target.value); setOpen(true) }}/>
      </div>
      {open && <>
        <div className="gst-menu-backdrop" onClick={() => setOpen(false)}/>
        <div className="gst-menu gst-picker-menu" role="listbox">
          {list.length === 0 ? <span className="gst-muted gst-picker-empty">No posted invoices found</span> : list.map(inv => (
            <button key={inv.id} type="button" role="option" aria-selected={false} onClick={() => { setOpen(false); setText(inv.no); onPick(inv) }}>
              <span><b className="mono">{inv.no}</b> · {inv.party || 'Walk-in'}</span>
              <small>{fmtDate(inv.date)} · ₹{inr(inv.value)}{inv.value > 50000 ? ' · needs e-way bill' : ''}</small>
            </button>
          ))}
        </div>
      </>}
    </div>
  )
}
