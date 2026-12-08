const fs = require('fs')
const path = require('path')
const target = path.join('c:', 'Workspace', 'naga', 'freerp', 'src', 'modules', 'print', 'QuickInvoicePage.tsx')
const content = String.raw`
import { useState, useEffect, useMemo } from 'react'
import {
  Plus, Printer,
} from 'lucide-react'
import type { Product } from '../../types'

type InvoiceType = 'sales' | 'purchase'

type LineItem = {
  id: number
  name: string
  hsn: string
  qty: number
  unit: string
  rate: number
  discPct: number
  taxPct: number
}

type PartyInfo = { name: string; gstin: string; address: string }

type TenantInfo = {
  companyName: string; address: string; phone: string
  email: string; gstNumber: string; tagline: string
}

const TAX_OPTIONS = [0, 5, 12, 18, 28] as const
void TAX_OPTIONS

let _nextId = 1
function nextId() { return _nextId++ }

function blankLine(): LineItem {
  return { id: nextId(), name: '', hsn: '', qty: 1, unit: 'Nos', rate: 0, discPct: 0, taxPct: 18 }
}

function fmt(n: number) { return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }

function calcLine(l: LineItem) {
  const base = l.qty * l.rate
  const disc = base * l.discPct / 100
  const taxable = base - disc
  const tax = taxable * l.taxPct / 100
  return { base, disc, taxable, tax, amount: taxable + tax }
}

function InvoicePreview({
  type,
  tenant,
  party,
  lines,
  invoiceNo,
  invoiceDate,
  dueDate,
  primaryColor,
  accentColor,
  notes,
  search,
  showDrop,
  filteredProds,
  onPartyChange,
  onInvoiceNoChange,
  onInvoiceDateChange,
  onDueDateChange,
  onLineChange,
  onRemoveLine,
  onAddLine,
  onSearchChange,
  onPickProduct,
  onNotesChange,
}: {
  type: InvoiceType
  tenant: TenantInfo
  party: PartyInfo
  lines: LineItem[]
  invoiceNo: string
  invoiceDate: string
  dueDate: string
  primaryColor: string
  accentColor: string
  notes: string
  search: Record<number, string>
  showDrop: Record<number, boolean>
  filteredProds: (lineId: number) => Product[]
  onPartyChange: (field: keyof PartyInfo, value: string) => void
  onInvoiceNoChange: (value: string) => void
  onInvoiceDateChange: (value: string) => void
  onDueDateChange: (value: string) => void
  onLineChange: (id: number, field: keyof LineItem, value: string | number) => void
  onRemoveLine: (id: number) => void
  onAddLine: () => void
  onSearchChange: (lineId: number, value: string) => void
  onPickProduct: (lineId: number, product: Product) => void
  onNotesChange: (value: string) => void
}) {
  const totals = lines.map(calcLine)
  const subtotal = totals.reduce((s, t) => s + t.taxable, 0)
  const totalTax = totals.reduce((s, t) => s + t.tax, 0)
  const grandTotal = subtotal + totalTax

  const [editing, setEditing] = useState<{ field: string; lineId?: number } | null>(null)
  const isEditing = (field: string, lineId?: number) => !!editing && editing.field === field && editing.lineId === lineId

  return (
    <div style={{ fontFamily: 'system-ui,-apple-system,sans-serif', fontSize: 11, color: '#334155', flex: 1, display: 'flex', flexDirection: 'column' }}>
      <div style={{ background: primaryColor, padding: '20px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexShrink: 0 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 17, letterSpacing: '-0.3px', color: '#fff' }}>{tenant.companyName || 'Your Company'}</div>
          {tenant.tagline && <div style={{ fontSize: 10, opacity: 0.8, marginTop: 2, color: '#fff' }}>{tenant.tagline}</div>}
          <div style={{ fontSize: 10, marginTop: 5, lineHeight: 1.7, color: '#fff', opacity: 0.85 }}>
            {tenant.address && <div>{tenant.address}</div>}
            {(tenant.phone || tenant.email) && <div>{[tenant.phone, tenant.email].filter(Boolean).join('  |  ')}</div>}
            {tenant.gstNumber && <div style={{ fontWeight: 700, opacity: 1 }}>GSTIN: {tenant.gstNumber}</div>}
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontWeight: 900, fontSize: 17, letterSpacing: 1.5, color: '#fff' }}>TAX INVOICE</div>
          <div style={{ fontSize: 10, marginTop: 6, lineHeight: 1.9, color: '#fff', opacity: 0.9 }}>
            <div><span style={{ opacity: 0.6 }}>No. </span><strong>{invoiceNo || 'INV-0001'}</strong></div>
            <div><span style={{ opacity: 0.6 }}>Date </span><strong>{invoiceDate}</strong></div>
            {dueDate && <div style={{ color: '#fca5a5', opacity: 1 }}><span style={{ opacity: 0.6 }}>Due </span><strong>{dueDate}</strong></div>}
          </div>
        </div>
      </div>

      <div style={{ height: 4, background: `linear-gradient(90deg, \${accentColor} 0%, \${primaryColor} 100%)`, flexShrink: 0 }} />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', margin: '12px 24px', gap: 8, flexShrink: 0 }}>
          <div style={{ flex: 1, background: `${primaryColor}1a`, borderRadius: '6px 0 0 6px', padding: '8px 12px', borderLeft: `3px solid ${primaryColor}` }}>
            <div style={{ fontWeight: 700, fontSize: 9, color: primaryColor, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>Bill To</div>
            <div style={{ fontWeight: 600, fontSize: 11 }}>{party.name || 'Customer Name'}</div>
            <div style={{ color: '#64748b', fontSize: 9, lineHeight: 1.7 }}>
              GSTIN: {party.gstin || 'GSTIN'}
              <br />{party.address || '123 Street, City - 600001'}
            </div>
          </div>
          <div style={{ flex: 1, background: '#f8fafc', borderRadius: '0 6px 6px 0', padding: '8px 12px', borderLeft: '1px solid #e2e8f0' }}>
            <div style={{ fontWeight: 700, fontSize: 9, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>Ship To</div>
            <div style={{ color: '#64748b', fontSize: 11 }}>Same as billing address</div>
          </div>
        </div>

        <div style={{ flex: 1, margin: '0 24px', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 9.5, minWidth: 760 }}>
            <thead>
              <tr style={{ background: primaryColor }}>
                {['#', 'Item Description', 'HSN', 'Qty', 'Unit', 'Rate', 'Disc%', 'Tax%', 'Amount'].map((header, index) => (
                  <th key={header} style={{ padding: '7px 8px', textAlign: index === 0 || index >= 3 ? 'right' : 'left', color: '#fff', fontWeight: 700, fontSize: 9 }}>{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const summary = calcLine(line)
                const options = filteredProds(line.id)
                return (
                  <tr key={line.id} style={{ background: index % 2 === 0 ? '#fff' : `${primaryColor}05`, borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '8px 8px', textAlign: 'center', color: '#94a3b8' }}>{index + 1}</td>
                    <td style={{ padding: '8px 8px', position: 'relative' }}>
                      {isEditing('line.name', line.id) ? (
                        <input
                          autoFocus
                          value={search[line.id] ?? line.name}
                          onChange={e => onSearchChange(line.id, e.target.value)}
                          onBlur={() => setEditing(null)}
                          placeholder="Search product or type description"
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '8px 10px', fontSize: 11, color: '#0f172a' }}
                        />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '8px 10px', background: '#fff' }}
                          onClick={() => setEditing({ field: 'line.name', lineId: line.id })}
                        >
                          {line.name || <span style={{ color: '#cbd5e1' }}>Product/Description</span>}
                        </div>
                      )}
                      {showDrop[line.id] && options.length > 0 && isEditing('line.name', line.id) && (
                        <div style={{ position: 'absolute', top: 42, left: 0, right: 0, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 10px 24px rgba(15,23,42,.12)', zIndex: 100, maxHeight: 210, overflow: 'auto' }}>
                          {options.map(product => (
                            <button
                              key={product.id}
                              type="button"
                              onMouseDown={() => onPickProduct(line.id, product)}
                              style={{ width: '100%', textAlign: 'left', padding: '10px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: 11, color: '#0f172a' }}
                            >
                              <div style={{ fontWeight: 700 }}>{product.name}</div>
                              <div style={{ fontSize: 10, color: '#64748b' }}>HSN: {product.hsn || '—'} · {product.unit || 'Nos'} · ₹{Number(product.sellingPrice).toFixed(2)}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px' }}>
                      {isEditing('line.hsn', line.id) ? (
                        <input autoFocus value={line.hsn} onChange={e => onLineChange(line.id, 'hsn', e.target.value)} onBlur={() => setEditing(null)} placeholder="HSN"
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: '#0f172a' }} />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff' }}
                          onClick={() => setEditing({ field: 'line.hsn', lineId: line.id })}
                        >
                          {line.hsn || <span style={{ color: '#cbd5e1' }}>HSN</span>}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                      {isEditing('line.qty', line.id) ? (
                        <input
                          autoFocus
                          type="number"
                          value={line.qty}
                          min={0}
                          onChange={e => onLineChange(line.id, 'qty', e.target.value)}
                          onBlur={() => setEditing(null)}
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: '#0f172a', textAlign: 'center' }}
                        />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff', textAlign: 'center' }}
                          onClick={() => setEditing({ field: 'line.qty', lineId: line.id })}
                        >
                          {line.qty}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                      {isEditing('line.unit', line.id) ? (
                        <input autoFocus value={line.unit} onChange={e => onLineChange(line.id, 'unit', e.target.value)} onBlur={() => setEditing(null)}
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: '#0f172a', textAlign: 'center' }} />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff', textAlign: 'center' }}
                          onClick={() => setEditing({ field: 'line.unit', lineId: line.id })}
                        >
                          {line.unit}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px' }}>
                      {isEditing('line.rate', line.id) ? (
                        <input
                          autoFocus
                          type="number"
                          value={line.rate}
                          min={0}
                          onChange={e => onLineChange(line.id, 'rate', e.target.value)}
                          onBlur={() => setEditing(null)}
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: '#0f172a', textAlign: 'right' }}
                        />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff', textAlign: 'right' }}
                          onClick={() => setEditing({ field: 'line.rate', lineId: line.id })}
                        >
                          {line.rate}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                      {isEditing('line.discPct', line.id) ? (
                        <input
                          autoFocus
                          type="number"
                          value={line.discPct}
                          min={0}
                          max={100}
                          onChange={e => onLineChange(line.id, 'discPct', e.target.value)}
                          onBlur={() => setEditing(null)}
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: '#0f172a', textAlign: 'center' }}
                        />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff', textAlign: 'center' }}
                          onClick={() => setEditing({ field: 'line.discPct', lineId: line.id })}
                        >
                          {line.discPct}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '8px 8px', textAlign: 'center' }}>
                      {isEditing('line.taxPct', line.id) ? (
                        <input
                          autoFocus
                          type="number"
                          value={line.taxPct}
                          min={0}
                          onChange={e => onLineChange(line.id, 'taxPct', e.target.value)}
                          onBlur={() => setEditing(null)}
                          style={{ width: '100%', borderRadius: 8, border: '2px solid ' + accentColor, padding: '7px 9px', fontSize: 11, color: accentColor, textAlign: 'center' }}
                        />
                      ) : (
                        <div
                          style={{ cursor: 'pointer', minHeight: 28, borderRadius: 8, padding: '7px 9px', background: '#fff', textAlign: 'center', color: accentColor }}
                          onClick={() => setEditing({ field: 'line.taxPct', lineId: line.id })}
                        >
                          {line.taxPct}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '7px 8px', textAlign: 'right', color: '#0f172a', fontWeight: 500 }}>₹{fmt(summary.amount)}</td>
                  </tr>
                )
              })}
              {Array.from({ length: Math.max(0, 8 - lines.length) }).map((_, rowIndex) => (
                <tr key={`empty-${rowIndex}`} style={{ borderBottom: '1px solid #f8fafc' }}>
                  {Array.from({ length: 9 }).map((__, cellIndex) => (
                    <td key={cellIndex} style={{ padding: '9px 8px' }}>&nbsp;</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '8px 24px 0', flexShrink: 0 }}>
          <div style={{ minWidth: 240 }}>
            {[
              { label: 'Subtotal', value: `₹${fmt(subtotal)}` },
              { label: 'CGST (9%)', value: `₹${fmt(totalTax / 2)}` },
              { label: 'SGST (9%)', value: `₹${fmt(totalTax / 2)}` },
              { label: 'Round Off', value: '−₹0.00' },
            ].map(row => (
              <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', borderBottom: '1px dashed #f1f5f9', fontSize: 9.5, color: '#64748b' }}>
                <span>{row.label}</span>
                <span>{row.value}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 10px', marginTop: 4, background: primaryColor, color: '#fff', borderRadius: 6, fontWeight: 800, fontSize: 12 }}>
              <span>Grand Total</span>
              <span>₹{fmt(grandTotal)}</span>
            </div>
            <div style={{ fontSize: 8.5, color: '#94a3b8', marginTop: 4, fontStyle: 'italic' }}>
              In words: {grandTotal > 0 ? `\${Math.floor(grandTotal).toLocaleString('en-IN')} Rupees Only` : 'Zero Rupees Only'}
            </div>
          </div>
        </div>

        <div style={{ margin: '12px 24px 0', borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16 }}>
            <div style={{ flex: 1, fontSize: 9, color: '#64748b', lineHeight: 1.7 }}>
              {notes && (
                <div>
                  <strong style={{ color: '#475569' }}>Notes</strong>
                  <div>{notes}</div>
                </div>
              )}
            </div>
            <div style={{ textAlign: 'center', minWidth: 130 }}>
              <div style={{ borderTop: '1px solid #94a3b8', paddingTop: 4, fontSize: 9, color: '#64748b', marginTop: 28 }}>
                Authorised Signatory
              </div>
            </div>
          </div>
          <div style={{ marginTop: 10, paddingTop: 6, borderTop: '1px dashed #e2e8f0', textAlign: 'center', fontSize: 8, color: '#cbd5e1' }}>
            This is a computer-generated document — no physical signature required unless specified
          </div>
        </div>
      </div>
    </div>
  )
}

export default function QuickInvoicePage() {
  const initType = useMemo(() => {
    const p = new URLSearchParams(window.location.search).get('type') as InvoiceType
    return p === 'purchase' ? 'purchase' : 'sales'
  }, [])

  const [type] = useState<InvoiceType>(initType)
  const [lines, setLines] = useState<LineItem[]>([blankLine()])
  const [party, setParty] = useState<PartyInfo>({ name: '', gstin: '', address: '' })
  const [invoiceNo, setInvoiceNo] = useState('')
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10))
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [primaryColor] = useState('#025864')
  const [accentColor] = useState('#10b981')
  const [products, setProducts] = useState<Product[]>([])
  const [search, setSearch] = useState<Record<number, string>>({})
  const [showDrop, setShowDrop] = useState<Record<number, boolean>>({})
  const [tenant, setTenant] = useState<TenantInfo>({ companyName: '', address: '', phone: '', email: '', gstNumber: '', tagline: '' })

  useEffect(() => {
    const token = localStorage.getItem('freerp_jwt') ?? ''
    const headers = { Authorization: `Bearer ${token}` }

    Promise.all([
      fetch('/api/tenants', { headers }).then(r => r.ok ? r.json() : []),
      fetch('/api/products', { headers }).then(r => r.ok ? r.json() : []),
    ]).then(([tenants, prods]) => {
      const t = tenants[0]
      if (t) {
        setTenant({ companyName: t.name ?? '', address: t.address ?? '', phone: t.phone ?? '', email: t.email ?? '', gstNumber: t.gstNo ?? '', tagline: t.tagline ?? '' })
      }
      setProducts((prods as Product[]).filter(p => !p.deletedAt))
    }).catch(() => {})
  }, [])

  const updateLine = (id: number, field: keyof LineItem, value: string | number) => {
    setLines(prev => prev.map(line => line.id === id ? {
      ...line,
      [field]: typeof value === 'string' && field !== 'name' && field !== 'unit' && field !== 'hsn' ? Number(value) : value,
    } : line))
  }

  const addLine = () => setLines(prev => [...prev, blankLine()])
  const removeLine = (id: number) => setLines(prev => prev.filter(line => line.id !== id))

  const pickProduct = (lineId: number, product: Product) => {
    setLines(prev => prev.map(line => line.id === lineId ? {
      ...line,
      name: product.name,
      hsn: product.hsn || '',
      unit: product.unit || 'Nos',
      rate: Number(product.sellingPrice) || 0,
      taxPct: Number(product.taxPct) || 18,
    } : line))
    setSearch(prev => ({ ...prev, [lineId]: '' }))
    setShowDrop(prev => ({ ...prev, [lineId]: false }))
  }

  const filteredProds = (lineId: number) => {
    const q = (search[lineId] ?? '').toLowerCase()
    if (!q) return []
    return products.filter(p => p.name.toLowerCase().includes(q) || (p.code ?? '').toLowerCase().includes(q)).slice(0, 8)
  }

  const handlePrint = () => {
    const el = document.querySelector('.tpl-paper') as HTMLElement | null
    if (!el) return
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map(s => s.outerHTML).join('\n')
    const win = window.open('', '_blank', 'width=900,height=700')
    if (!win) return
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Invoice</title>${styles}
      <style>@page{margin:0;size:A4 portrait}body{margin:0;background:#fff}.tpl-paper{box-shadow:none!important;width:794px;min-height:1123px}</style>
    </head><body>${el.outerHTML}</body></html>`)
    win.document.close()
    win.focus()
    setTimeout(() => {
      win.print()
      win.close()
    }, 400)
  }

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100vh', background: '#f3f4f6', fontFamily: 'system-ui,-apple-system,sans-serif' }}>
      <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 10, display: 'flex', gap: 8, alignItems: 'center', background: 'rgba(255,255,255,0.95)', border: '1px solid #e5e7eb', borderRadius: 12, padding: '6px 10px', boxShadow: '0 10px 22px rgba(15,23,42,.08)' }}>
        <button onClick={handlePrint}
          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: primaryColor, color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          <Printer size={13} /> Print
        </button>
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: '8px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', background: '#f3f4f6' }}>
        <InvoicePreview
          type={type}
          tenant={tenant}
          party={party}
          lines={lines}
          invoiceNo={invoiceNo}
          invoiceDate={invoiceDate}
          dueDate={dueDate}
          primaryColor={primaryColor}
          accentColor={accentColor}
          notes={notes}
          search={search}
          showDrop={showDrop}
          filteredProds={filteredProds}
          onPartyChange={(field, value) => setParty(prev => ({ ...prev, [field]: value }))}
          onInvoiceNoChange={setInvoiceNo}
          onInvoiceDateChange={setInvoiceDate}
          onDueDateChange={setDueDate}
          onLineChange={updateLine}
          onRemoveLine={removeLine}
          onAddLine={addLine}
          onSearchChange={(lineId, value) => {
            setSearch(prev => ({ ...prev, [lineId]: value }))
            setShowDrop(prev => ({ ...prev, [lineId]: Boolean(value) }))
            if (!value) updateLine(lineId, 'name', '')
          }}
          onPickProduct={pickProduct}
          onNotesChange={setNotes}
        />
      </div>
    </div>
  )
}
`

fs.writeFileSync(target, content, 'utf8')
console.log('Written', target)
