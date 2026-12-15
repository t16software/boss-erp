import { useState, useEffect, useMemo } from 'react'
import {
  Download, FileText, Search, CalendarDays, X, Tag, ChevronLeft, ChevronRight,
  Plus, Trash2, Star, BadgePercent, Truck, AlertCircle,
} from 'lucide-react'
import type { SystemConfig, GstRate } from '../../types'
import type { Product } from '../../types/trade'
import * as ProductService from '../../services/product.service'
import { api, authInit } from '../../services/api'
import {
  computeGstr3b, buildGstr1Json,
  validateEwayBill,
  type ApiInvoiceForGst, type EwayBillPayload,
} from '../../services/gst.service'
import { localToday, fromMax, clampFrom, clampTo, thisMonth, fromMonthMax, clampMonthFrom, clampMonthTo } from '../../services/dates'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePageSize, RowsSelect, usePagedRows } from '../shared/tableUtils'
import { csvCell } from '../../services/csv'

export type GstTab = 'settings' | 'report' | 'gstr1' | 'gstr2' | 'hsn' | 'slabs' | 'gstr3b' | 'itc' | 'ewb'

type Props = {
  activeTab: GstTab
  onTabChange: (tab: GstTab) => void
  sysConfig: SystemConfig
  onConfigChange: (c: SystemConfig) => void
  canWrite: boolean
  products?: Product[]
  onProductsUpdate?: (arr: Product[]) => void
  tenantId?: number
}

// Fallback slabs when no custom rates are configured
export const DEFAULT_GST_SLABS: GstRate[] = [
  { id: 'slab-0',  label: 'Exempt',   rate: 0,  isDefault: false },
  { id: 'slab-5',  label: 'Essential', rate: 5,  isDefault: false },
  { id: 'slab-12', label: 'Standard',  rate: 12, isDefault: false },
  { id: 'slab-18', label: 'Standard',  rate: 18, isDefault: true  },
  { id: 'slab-28', label: 'Luxury',    rate: 28, isDefault: false },
]


const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function pageNums(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const left = Math.max(2, cur - 1), right = Math.min(total - 1, cur + 1)
  const pages: (number | '…')[] = [1]
  if (left > 2) pages.push('…')
  for (let i = left; i <= right; i++) pages.push(i)
  if (right < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

// Use the shared type from gst.service — aliased locally for backwards compat
type ApiInvoice = ApiInvoiceForGst

interface GstRow {
  month: string
  cgst: number
  sgst: number
  igst: number
  total: number
}

export default function GSTPage({ activeTab, sysConfig, onConfigChange, canWrite, products = [], onProductsUpdate, tenantId = 0 }: Props) {
  return (
    <div className="coa-page">
      {activeTab === 'settings' && <GstSettings sysConfig={sysConfig} onConfigChange={onConfigChange} canWrite={canWrite} />}
      {activeTab === 'slabs'    && <GstRateManager
        rates={sysConfig.gstRates ?? DEFAULT_GST_SLABS}
        canWrite={canWrite}
        onSave={async (rates) => {
          const updated = { ...sysConfig, gstRates: rates }
          await api.put('/config', updated)
          onConfigChange(updated)
        }}
      />}
      {activeTab === 'report'   && <GstReport gstEnabled={sysConfig.gstEnabled} />}
      {activeTab === 'gstr1'    && <Gstr1 gstEnabled={sysConfig.gstEnabled} gstin={sysConfig.gstin ?? ''} />}
      {activeTab === 'gstr3b'   && <Gstr3b gstEnabled={sysConfig.gstEnabled} />}
      {activeTab === 'gstr2'    && <Gstr2 gstEnabled={sysConfig.gstEnabled} />}
      {activeTab === 'itc'      && <ItcTracker gstEnabled={sysConfig.gstEnabled} />}
      {activeTab === 'hsn'      && <HsnRates products={products} onProductsUpdate={onProductsUpdate ?? (() => {})} tenantId={tenantId} canWrite={canWrite} gstRates={sysConfig.gstRates ?? DEFAULT_GST_SLABS} />}
      {activeTab === 'ewb'      && <EwayBill sysConfig={sysConfig} canWrite={canWrite} />}
    </div>
  )
}

/* ─── GST Rate Manager ──────────────────────────────────────────────────── */
function nanoid() { return Math.random().toString(36).slice(2, 10) }

function GstRateManager({ rates, onSave, canWrite }: {
  rates: GstRate[]
  onSave: (rates: GstRate[]) => Promise<void>
  canWrite: boolean
}) {
  const [list, setList] = useState<GstRate[]>(rates)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [newLabel, setNewLabel] = useState('')
  const [newRate, setNewRate] = useState<number | ''>(18)
  const rateFe = useFieldErrors({ newLabel, newRate })

  useEffect(() => { setList(rates) }, [rates])

  const handleAdd = () => {
    const label = newLabel.trim()
    if (!rateFe.validate({
      newLabel: !label ? 'Enter a label.' : list.some(r => r.label.toLowerCase() === label.toLowerCase()) && `"${label}" already exists.`,
      newRate:  newRate === '' ? 'Enter the rate.' : (newRate < 0 || newRate > 100) && 'Rate must be between 0 and 100.',
    }) || newRate === '') return
    setList(prev => [...prev, { id: nanoid(), label, rate: Number(newRate), isDefault: prev.length === 0 }])
    setNewLabel(''); setNewRate(18)
  }

  const handleDelete = (id: string) => setList(prev => prev.filter(r => r.id !== id))

  const handleToggleDefault = (id: string) =>
    setList(prev => prev.map(r => ({ ...r, isDefault: r.id === id })))

  const handleChangeLabel = (id: string, label: string) =>
    setList(prev => prev.map(r => r.id === id ? { ...r, label } : r))

  const handleChangeRate = (id: string, rate: number) =>
    setList(prev => prev.map(r => r.id === id ? { ...r, rate } : r))

  const handleSave = async () => {
    setSaving(true)
    await onSave(list)
    setSaving(false); setSaved(true); setTimeout(() => setSaved(false), 2000)
  }

  const { paged: pagedRates, pager: pagerRates } = usePagedRows(list, 'GST rate')

  return (
    <section className="settings-section">
      {/* Header */}
      <div className="settings-section-header">
        <Tag size={14} style={{ color: 'var(--bp)' }} />
        <span>GST Rate Slabs</span>
        <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 400 }}>— used in product create / edit forms</span>
        {canWrite && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
            {saved && <span style={{ fontSize: '0.75rem', color: '#16a34a' }}>✓ Saved</span>}
            <button className="coa-btn-primary" style={{ fontSize: '0.78rem', padding: '0.25rem 0.75rem' }}
              disabled={saving} onClick={handleSave}>
              {saving ? 'Saving…' : 'Save Rates'}
            </button>
          </div>
        )}
      </div>

      {/* Rate table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Label</th>
              <th style={{ width: 120 }}>Rate</th>
              <th style={{ width: 60, textAlign: 'center' }}>Default</th>
              {canWrite && <th style={{ width: 60, textAlign: 'center' }}>Remove</th>}
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr><td colSpan={canWrite ? 4 : 3} className="coa-empty-row">No rates configured. Add one below.</td></tr>
            )}
            {pagedRates.map(r => (
              <tr key={r.id}>
                <td>
                  {canWrite ? (
                    <input maxLength={255} className="coa-input"
                      style={{ fontSize: '0.8rem', padding: '0.2rem 0.5rem' }}
                      value={r.label}
                      onChange={e => handleChangeLabel(r.id, e.target.value)} />
                  ) : (
                    <span style={{ fontSize: '0.82rem', color: '#1e293b' }}>{r.label}</span>
                  )}
                </td>
                <td>
                  {canWrite ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input className="coa-input"
                        style={{ fontSize: '0.8rem', padding: '0.2rem 0.4rem', width: '100%' }}
                        type="number" min={0} max={100} value={r.rate}
                        onChange={e => handleChangeRate(r.id, Number(e.target.value))} />
                      <span style={{ fontSize: '0.75rem', color: '#64748b', flexShrink: 0 }}>%</span>
                    </div>
                  ) : (
                    <span style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 600 }}>{r.rate}%</span>
                  )}
                </td>
                <td style={{ textAlign: 'center' }}>
                  <button
                    title={r.isDefault ? 'Default rate' : 'Set as default'}
                    style={{ background: 'none', border: 'none', cursor: canWrite ? 'pointer' : 'default',
                      color: r.isDefault ? '#f59e0b' : '#cbd5e1', padding: '0.2rem', borderRadius: 4 }}
                    onClick={() => canWrite && handleToggleDefault(r.id)}>
                    <Star size={14} fill={r.isDefault ? 'currentColor' : 'none'} />
                  </button>
                </td>
                {canWrite && (
                  <td style={{ textAlign: 'center' }}>
                    <button
                      title="Remove rate"
                      style={{ background: 'none', border: 'none', cursor: 'pointer',
                        color: '#ef4444', padding: '0.2rem', borderRadius: 4 }}
                      onClick={() => handleDelete(r.id)}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagerRates}

      {/* Add new rate */}
      {canWrite && (
        <div className="coa-toolbar">
          <input maxLength={255} className={rateFe.cls('newLabel', 'coa-input')}
            style={{ flex: '1 1 150px', fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}
            placeholder="Label (e.g. Standard)"
            value={newLabel} onChange={e => setNewLabel(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAdd()} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input className={rateFe.cls('newRate', 'coa-input')}
              style={{ width: 70, fontSize: '0.8rem', padding: '0.25rem 0.4rem' }}
              type="number" min={0} max={100} placeholder="%"
              value={newRate} onChange={e => setNewRate(e.target.value === '' ? '' : Number(e.target.value))}
              onKeyDown={e => e.key === 'Enter' && handleAdd()} />
            <span style={{ fontSize: '0.75rem', color: '#64748b', flexShrink: 0 }}>%</span>
          </div>
          <button className="coa-btn-primary"
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', whiteSpace: 'nowrap' }}
            onClick={handleAdd}>
            <Plus size={13} /> Add Rate
          </button>
        </div>
      )}
      {canWrite && (
        <>
          <FieldError msg={rateFe.errors.newLabel}/>
          <FieldError msg={rateFe.errors.newRate}/>
        </>
      )}
    </section>
  )
}

/* ─── GST Settings ──────────────────────────────────────────────────────── */

function GstSettings({ sysConfig, onConfigChange, canWrite }: { sysConfig: SystemConfig; onConfigChange: (c: SystemConfig) => void; canWrite: boolean }) {
  const [draft, setDraft] = useState({
    gstBusinessType:      sysConfig.gstBusinessType ?? 'regular',
    gstFilingFrequency:   sysConfig.gstFilingFrequency ?? 'monthly',
    gstCompositionRate:   sysConfig.gstCompositionRate ?? 1,
    gstReverseCharge:     sysConfig.gstReverseCharge ?? false,
    gstEInvoicing:        sysConfig.gstEInvoicing ?? false,
    gstHsnMandatory:      sysConfig.gstHsnMandatory ?? false,
  })
  const [saving, setSaving] = useState(false)
  const [saved,  setSaved]  = useState(false)
  const [error,  setError]  = useState('')

  const isComposition  = draft.gstBusinessType === 'composition'
  const disabled       = !canWrite || !sysConfig.gstEnabled

  useEffect(() => {
    setDraft({
      gstBusinessType:       sysConfig.gstBusinessType ?? 'regular',
      gstFilingFrequency:    sysConfig.gstFilingFrequency ?? 'monthly',
      gstCompositionRate:    sysConfig.gstCompositionRate ?? 1,
      gstReverseCharge:      sysConfig.gstReverseCharge ?? false,
      gstEInvoicing:         sysConfig.gstEInvoicing ?? false,
      gstHsnMandatory:       sysConfig.gstHsnMandatory ?? false,
    })
  }, [sysConfig])

  const handleToggle = async (enabled: boolean) => {
    setSaving(true); setError('')
    try {
      await api.put('/config', { ...sysConfig, gstEnabled: enabled })
      onConfigChange({ ...sysConfig, gstEnabled: enabled })
    } catch { setError('Failed to save.') }
    finally { setSaving(false) }
  }

  const handleSave = async () => {
    setSaving(true); setError('')
    try {
      const updated: SystemConfig = {
        ...sysConfig,
        gstBusinessType:       draft.gstBusinessType as SystemConfig['gstBusinessType'],
        gstFilingFrequency:    draft.gstFilingFrequency as SystemConfig['gstFilingFrequency'],
        gstCompositionRate:    isComposition ? Number(draft.gstCompositionRate) : undefined,
        gstReverseCharge:      draft.gstReverseCharge,
        gstEInvoicing:         draft.gstEInvoicing,
        gstHsnMandatory:       draft.gstHsnMandatory,
      }
      await api.put('/config', updated)
      onConfigChange(updated)
      setSaved(true); setTimeout(() => setSaved(false), 2000)
    } catch { setError('Failed to save.') }
    finally { setSaving(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="settings-section">
        {/* Header */}
        <div className="settings-section-header">
          <BadgePercent size={14} style={{ color: 'var(--bp)' }} />
          <span>GST Configuration</span>
          {sysConfig.gstEnabled
            ? <span style={{ marginLeft: 'auto', fontSize: '0.72rem', fontWeight: 600, color: '#16a34a', background: '#dcfce7', border: '1px solid #bbf7d0', borderRadius: 20, padding: '1px 8px' }}>Active</span>
            : <span style={{ marginLeft: 'auto', fontSize: '0.72rem', fontWeight: 600, color: '#64748b', background: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: 20, padding: '1px 8px' }}>Disabled</span>
          }
        </div>

        {/* Enable GST */}
        <label className="settings-field">
          <span>GST Status</span>
          <div className="settings-toggle-row">
            <input type="checkbox" id="gst-enabled-toggle"
              checked={sysConfig.gstEnabled} disabled={!canWrite || saving}
              onChange={e => handleToggle(e.target.checked)} />
            <label htmlFor="gst-enabled-toggle" className="settings-toggle-label">
              {sysConfig.gstEnabled ? 'GST Enabled — tax fields appear on invoices' : 'GST Disabled'}
            </label>
          </div>
        </label>

        {/* Main grid */}
        <div className="settings-grid-2">
          {/* Business Type */}
          <label className="settings-field">
            <span>Business Type</span>
            <select value={draft.gstBusinessType} disabled={disabled}
              onChange={e => setDraft(d => ({ ...d, gstBusinessType: e.target.value as 'regular' | 'composition' | 'sez' | 'unregistered' }))}>
              <option value="regular">Regular</option>
              <option value="composition">Composition</option>
              <option value="sez">SEZ / Export</option>
              <option value="unregistered">Unregistered</option>
            </select>
          </label>

          {/* GSTIN — one value for the whole app, kept in the Company Profile */}
          <div className="settings-field">
            <span>GSTIN</span>
            <div className="gst-readonly">{sysConfig.gstin || <i>Not set</i>}</div>
            <small className="inv-def-hint">From <b>Business Control → Company Profile</b></small>
          </div>

          {/* Composition Rate — only when composition */}
          {isComposition && (
            <label className="settings-field">
              <span>Composition Rate (%)</span>
              <input type="number" min={0} max={10} step={0.5}
                value={draft.gstCompositionRate} disabled={disabled}
                onChange={e => setDraft(d => ({ ...d, gstCompositionRate: Number(e.target.value) }))} />
            </label>
          )}

          {/* Filing Frequency */}
          <label className="settings-field">
            <span>Filing Frequency</span>
            <select value={draft.gstFilingFrequency} disabled={disabled}
              onChange={e => setDraft(d => ({ ...d, gstFilingFrequency: e.target.value as 'monthly' | 'quarterly' }))}>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly (QRMP)</option>
            </select>
          </label>

          {/* Reverse Charge */}
          <label className="settings-field">
            <span>Reverse Charge (RCM)</span>
            <div className="settings-toggle-row">
              <input type="checkbox" id="gst-rcm"
                checked={draft.gstReverseCharge} disabled={disabled}
                onChange={e => setDraft(d => ({ ...d, gstReverseCharge: e.target.checked }))} />
              <label htmlFor="gst-rcm" className="settings-toggle-label">
                {draft.gstReverseCharge ? 'Enabled' : 'Disabled'}
              </label>
            </div>
          </label>

          {/* E-Invoicing */}
          <label className="settings-field">
            <span>E-Invoicing (IRN / QR Code)</span>
            <div className="settings-toggle-row">
              <input type="checkbox" id="gst-einv"
                checked={draft.gstEInvoicing} disabled={disabled}
                onChange={e => setDraft(d => ({ ...d, gstEInvoicing: e.target.checked }))} />
              <label htmlFor="gst-einv" className="settings-toggle-label">
                {draft.gstEInvoicing ? 'Enabled' : 'Disabled'}
              </label>
            </div>
          </label>

          {/* HSN Mandatory */}
          <label className="settings-field">
            <span>HSN / SAC Code Mandatory</span>
            <div className="settings-toggle-row">
              <input type="checkbox" id="gst-hsn"
                checked={draft.gstHsnMandatory} disabled={disabled}
                onChange={e => setDraft(d => ({ ...d, gstHsnMandatory: e.target.checked }))} />
              <label htmlFor="gst-hsn" className="settings-toggle-label">
                {draft.gstHsnMandatory ? 'Mandatory' : 'Optional'}
              </label>
            </div>
          </label>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', paddingTop: '0.25rem' }}>
          {canWrite && (
            <button className="coa-btn-primary" disabled={saving || !sysConfig.gstEnabled} onClick={handleSave}>
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          )}
          {saved && <span style={{ fontSize: '0.78rem', color: '#16a34a' }}>✓ Saved.</span>}
          {error && <span style={{ fontSize: '0.78rem', color: '#dc2626', fontWeight: 600 }}>{error}</span>}
          {!canWrite && <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>Config Manager access required.</span>}
          {!sysConfig.gstEnabled && canWrite && <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>Enable GST to edit.</span>}
        </div>
      </section>
    </div>
  )
}

/* ─── GST Report ────────────────────────────────────────────────────────── */
function GstReport({ gstEnabled }: { gstEnabled: boolean }) {
  const [allRows, setAllRows] = useState<GstRow[]>([])
  const [loading, setLoading] = useState(true)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')

  useEffect(() => {
    setLoading(true)
    if (!gstEnabled) { setLoading(false); return }
    let cancelled = false
    const load = async () => {
      try {
        const [sRes, pRes] = await Promise.all([
          fetch('/api/sales-flow/invoices', authInit()),
          fetch('/api/purchase-flow/invoices', authInit()),
        ])
        const sData: ApiInvoice[] = sRes.ok ? await sRes.json() : []
        const pData: ApiInvoice[] = pRes.ok ? await pRes.json() : []
        const all = [...sData, ...pData]
        const byMonth: Record<string, GstRow> = {}
        for (const inv of all) {
          if (inv.taxMode === 'exempt') continue
          const d = inv.invoiceDate ?? inv.createdAt ?? ''
          const key = d.slice(0, 7) || 'Unknown'
          if (!byMonth[key]) byMonth[key] = { month: key, cgst: 0, sgst: 0, igst: 0, total: 0 }
          const tax = inv.totalTax ?? 0
          if (inv.gstType === 'igst') { byMonth[key].igst += tax }
          else { byMonth[key].cgst += tax / 2; byMonth[key].sgst += tax / 2 }
          byMonth[key].total += tax
        }
        if (!cancelled) { setAllRows(Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month))); setLoading(false) }
      } catch { if (!cancelled) setLoading(false) }
    }
    load()
    return () => { cancelled = true }
  }, [gstEnabled])

  const rows = useMemo(() => allRows.filter(r => {
    if (dateFrom && r.month < dateFrom.slice(0, 7)) return false
    if (dateTo   && r.month > dateTo.slice(0, 7))   return false
    return true
  }), [allRows, dateFrom, dateTo])

  const summary = useMemo(() => rows.reduce(
    (acc, r) => ({ cgst: acc.cgst + r.cgst, sgst: acc.sgst + r.sgst, igst: acc.igst + r.igst, total: acc.total + r.total }),
    { cgst: 0, sgst: 0, igst: 0, total: 0 }
  ), [rows])

  if (!gstEnabled) return <GstDisabledBanner />

  const downloadCsv = () => {
    const header = 'Month,CGST,SGST,IGST,Total Tax'
    const lines = rows.map(r => `${r.month},${r.cgst.toFixed(2)},${r.sgst.toFixed(2)},${r.igst.toFixed(2)},${r.total.toFixed(2)}`)
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `gst-report-${localToday()}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  const downloadPdf = () => {
    const dateLabel = (dateFrom || dateTo)
      ? `${dateFrom || '—'} to ${dateTo || '—'}`
      : 'All months'
    const tableRows = rows.map(r => `
      <tr>
        <td>${r.month}</td>
        <td class="r">₹${INR(Math.round(r.cgst))}</td>
        <td class="r">₹${INR(Math.round(r.sgst))}</td>
        <td class="r">₹${INR(Math.round(r.igst))}</td>
        <td class="r bold">₹${INR(Math.round(r.total))}</td>
      </tr>`).join('')
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
      <title>GST Report</title>
      <style>
        body { font-family: Arial, sans-serif; font-size: 12px; color: #1e293b; margin: 32px; }
        h2 { font-size: 16px; margin-bottom: 4px; }
        .meta { font-size: 11px; color: #64748b; margin-bottom: 16px; }
        table { width: 100%; border-collapse: collapse; }
        th { background: #f1f5f9; text-align: left; padding: 6px 10px; font-size: 11px; font-weight: 700; border: 1px solid #e2e8f0; }
        td { padding: 6px 10px; border: 1px solid #e2e8f0; }
        .r { text-align: right; }
        .bold { font-weight: 700; }
        .total-row { background: #f8fafc; font-weight: 700; }
        .kpi { display: flex; gap: 24px; margin-bottom: 16px; }
        .kpi-item { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 16px; }
        .kpi-label { font-size: 10px; color: #64748b; }
        .kpi-value { font-size: 16px; font-weight: 700; color: #1e293b; }
        @media print { body { margin: 16px; } }
      </style>
    </head><body>
      <h2>GST Tax Report</h2>
      <div class="meta">Period: ${dateLabel} &nbsp;|&nbsp; Generated: ${new Date().toLocaleDateString('en-IN')}</div>
      <div class="kpi">
        <div class="kpi-item"><div class="kpi-label">CGST</div><div class="kpi-value">₹${INR(Math.round(summary.cgst))}</div></div>
        <div class="kpi-item"><div class="kpi-label">SGST</div><div class="kpi-value">₹${INR(Math.round(summary.sgst))}</div></div>
        <div class="kpi-item"><div class="kpi-label">IGST</div><div class="kpi-value">₹${INR(Math.round(summary.igst))}</div></div>
        <div class="kpi-item"><div class="kpi-label">Total GST</div><div class="kpi-value">₹${INR(Math.round(summary.total))}</div></div>
      </div>
      <table>
        <thead><tr>
          <th>Month</th><th>CGST (₹)</th><th>SGST (₹)</th><th>IGST (₹)</th><th>Total Tax (₹)</th>
        </tr></thead>
        <tbody>
          ${tableRows}
          <tr class="total-row">
            <td>Total</td>
            <td class="r">₹${INR(Math.round(summary.cgst))}</td>
            <td class="r">₹${INR(Math.round(summary.sgst))}</td>
            <td class="r">₹${INR(Math.round(summary.igst))}</td>
            <td class="r bold">₹${INR(Math.round(summary.total))}</td>
          </tr>
        </tbody>
      </table>
    </body></html>`
    const win = window.open('', '_blank', 'width=900,height=700')
    if (!win) return
    win.document.write(html)
    win.document.close()
    win.focus()
    win.print()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      {/* Toolbar */}
      <div className="coa-toolbar">
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input type="month" className="coa-date-range-input" value={dateFrom.slice(0, 7)} max={fromMonthMax(dateTo)} title="From month"
            onChange={e => setDateFrom(clampMonthFrom(e.target.value, dateTo))} />
          <span className="coa-date-range-sep">–</span>
          <input type="month" className="coa-date-range-input" value={dateTo.slice(0, 7)} min={dateFrom.slice(0, 7) || undefined} max={thisMonth()} title="To month"
            onChange={e => setDateTo(clampMonthTo(e.target.value, dateFrom))} />
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }}>
              <X size={11} />
            </button>
          )}
        </div>
        {rows.length > 0 && (
          <span className="tab-count-badge tab-count-blue" style={{ marginLeft: 4 }}>{rows.length} month{rows.length !== 1 ? 's' : ''}</span>
        )}
        <button className="coa-btn-outline" onClick={downloadCsv} style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Download size={13} /> CSV
        </button>
        <button className="coa-btn-outline" onClick={downloadPdf} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <FileText size={13} /> PDF
        </button>
      </div>

      {/* KPI row */}
      <div className="kpi-row">
        {([['CGST Collected', summary.cgst], ['SGST Collected', summary.sgst], ['IGST Collected', summary.igst], ['Total GST', summary.total]] as const).map(([label, val]) => (
          <div key={label} className="kpi-card">
            <span className="kpi-label">{label}</span>
            <span className="kpi-value">₹{INR(Math.round(val as number))}</span>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th style={{ width: '30%' }}>Month</th>
              <th style={{ textAlign: 'right' }}>CGST (₹)</th>
              <th style={{ textAlign: 'right' }}>SGST (₹)</th>
              <th style={{ textAlign: 'right' }}>IGST (₹)</th>
              <th style={{ textAlign: 'right' }}>Total Tax (₹)</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={5} className="coa-empty-row">Loading…</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={5} className="coa-empty-row">No GST data found.</td></tr>}
            {rows.map(r => (
              <tr key={r.month}>
                <td>{r.month}</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(r.cgst))}</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(r.sgst))}</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(r.igst))}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(Math.round(r.total))}</td>
              </tr>
            ))}
            {rows.length > 0 && (
              <tr style={{ background: '#f8fafc', fontWeight: 700 }}>
                <td>Total</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(summary.cgst))}</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(summary.sgst))}</td>
                <td style={{ textAlign: 'right' }}>{INR(Math.round(summary.igst))}</td>
                <td style={{ textAlign: 'right', color: 'var(--bp)' }}>{INR(Math.round(summary.total))}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ─── GSTR-1 (Outward Supplies — Sales) ───────────────────────────────── */
function Gstr1({ gstEnabled, gstin }: { gstEnabled: boolean; gstin: string }) {
  const [pageSize, setPageSize] = usePageSize()
  const [allDocs, setAllDocs] = useState<ApiInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [search,   setSearch]   = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [page, setPage]         = useState(1)

  useEffect(() => { setPage(1) }, [search, dateFrom, dateTo])

  useEffect(() => {
    setLoading(true)
    if (!gstEnabled) { setLoading(false); return }
    let cancelled = false
    fetch('/api/sales-flow/invoices', authInit())
      .then(r => r.ok ? r.json() : [])
      .then((data: ApiInvoice[]) => {
        if (!cancelled) { setAllDocs(data.filter(d => d.taxMode !== 'exempt')); setLoading(false) }
      })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [gstEnabled])

  const docs = useMemo(() => allDocs.filter(d => {
    const date = (d.invoiceDate ?? d.createdAt ?? '').slice(0, 10)
    if (dateFrom && date < dateFrom) return false
    if (dateTo   && date > dateTo)   return false
    if (search) {
      const q = search.toLowerCase()
      if (!(d.partyName ?? '').toLowerCase().includes(q) && !(d.invoiceNumber ?? '').toLowerCase().includes(q)) return false
    }
    return true
  }), [allDocs, search, dateFrom, dateTo])

  const totalPages = Math.max(1, Math.ceil(docs.length / pageSize))
  const paged = docs.slice((page - 1) * pageSize, page * pageSize)

  const downloadCsv = () => {
    const header = 'Invoice No,Date,Party,Subtotal,CGST,SGST,IGST,Total'
    const lines = docs.map(d => {
      const tax = d.totalTax ?? 0
      const cgst = d.gstType === 'igst' ? 0 : tax / 2
      const sgst = d.gstType === 'igst' ? 0 : tax / 2
      const igst = d.gstType === 'igst' ? tax : 0
      return `${d.invoiceNumber ?? d.docNo ?? d.id ?? ''},${(d.invoiceDate ?? d.date ?? d.createdAt ?? '').slice(0, 10)},${csvCell(d.partyName ?? '')},${(d.subtotal ?? 0).toFixed(2)},${cgst.toFixed(2)},${sgst.toFixed(2)},${igst.toFixed(2)},${(d.amount ?? 0).toFixed(2)}`
    })
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `gstr1-${localToday()}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  const downloadJson = () => {
    const period = (docs[0]?.invoiceDate ?? docs[0]?.date ?? new Date().toISOString()).slice(0, 7)
    const payload = buildGstr1Json(docs, gstin || 'GSTIN_NOT_SET', period)
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `gstr1-${period}-portal.json`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  if (!gstEnabled) return <GstDisabledBanner />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100} className="coa-search" placeholder="Search party or invoice…"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => setDateFrom(clampFrom(e.target.value, dateTo))} />
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo}   onChange={e => setDateTo(clampTo(e.target.value, dateFrom))} />
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }}><X size={11} /></button>
          )}
        </div>
        {docs.length > 0 && (
          <span className="tab-count-badge tab-count-blue">{docs.length} invoice{docs.length !== 1 ? 's' : ''}</span>
        )}
        <button className="coa-btn-outline" onClick={downloadCsv} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Download size={13} /> CSV
        </button>
        <button className="coa-btn-outline" onClick={downloadJson} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <FileText size={13} /> JSON (Portal)
        </button>
      </div>
      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
        Outward Supplies (Sales) · All taxable sales invoices
      </div>
      <InvoiceTable docs={paged} loading={loading} />
      {totalPages > 1 && (
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">Page {page} of {totalPages} · {docs.length} record{docs.length !== 1 ? 's' : ''}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, i) =>
              n === '…' ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ─── GSTR-2 (Inward Supplies — Purchases) ────────────────────────────── */
function Gstr2({ gstEnabled }: { gstEnabled: boolean }) {
  const [pageSize, setPageSize] = usePageSize()
  const [allDocs, setAllDocs] = useState<ApiInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [search,   setSearch]   = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [page, setPage]         = useState(1)

  useEffect(() => { setPage(1) }, [search, dateFrom, dateTo])

  useEffect(() => {
    setLoading(true)
    if (!gstEnabled) { setLoading(false); return }
    let cancelled = false
    fetch('/api/purchase-flow/invoices', authInit())
      .then(r => r.ok ? r.json() : [])
      .then((data: ApiInvoice[]) => {
        if (!cancelled) { setAllDocs(data.filter(d => d.taxMode !== 'exempt')); setLoading(false) }
      })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [gstEnabled])

  const docs = useMemo(() => allDocs.filter(d => {
    const date = (d.invoiceDate ?? d.createdAt ?? '').slice(0, 10)
    if (dateFrom && date < dateFrom) return false
    if (dateTo   && date > dateTo)   return false
    if (search) {
      const q = search.toLowerCase()
      if (!(d.partyName ?? '').toLowerCase().includes(q) && !(d.invoiceNumber ?? '').toLowerCase().includes(q)) return false
    }
    return true
  }), [allDocs, search, dateFrom, dateTo])

  const totalPages = Math.max(1, Math.ceil(docs.length / pageSize))
  const paged = docs.slice((page - 1) * pageSize, page * pageSize)

  const downloadCsv = () => {
    const header = 'Invoice No,Date,Party,Subtotal,CGST,SGST,IGST,Total'
    const lines = docs.map(d => {
      const tax = d.totalTax ?? 0
      const cgst = d.gstType === 'igst' ? 0 : tax / 2
      const sgst = d.gstType === 'igst' ? 0 : tax / 2
      const igst = d.gstType === 'igst' ? tax : 0
      return `${d.invoiceNumber ?? d.id ?? ''},${(d.invoiceDate ?? d.createdAt ?? '').slice(0, 10)},${csvCell(d.partyName ?? '')},${(d.subtotal ?? 0).toFixed(2)},${cgst.toFixed(2)},${sgst.toFixed(2)},${igst.toFixed(2)},${(d.amount ?? 0).toFixed(2)}`
    })
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `gstr2-${localToday()}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  if (!gstEnabled) return <GstDisabledBanner />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100} className="coa-search" placeholder="Search party or invoice…"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => setDateFrom(clampFrom(e.target.value, dateTo))} />
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo}   onChange={e => setDateTo(clampTo(e.target.value, dateFrom))} />
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }}><X size={11} /></button>
          )}
        </div>
        {docs.length > 0 && (
          <span className="tab-count-badge tab-count-blue">{docs.length} invoice{docs.length !== 1 ? 's' : ''}</span>
        )}
        <button className="coa-btn-outline" onClick={downloadCsv} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Download size={13} /> Download CSV
        </button>
      </div>
      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
        Inward Supplies (Purchases) · All taxable purchase invoices
      </div>
      <InvoiceTable docs={paged} loading={loading} />
      {totalPages > 1 && (
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">Page {page} of {totalPages} · {docs.length} record{docs.length !== 1 ? 's' : ''}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, i) =>
              n === '…' ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ─── GSTR-3B (Summary Return) ───────────────────────────────────────────── */
function Gstr3b({ gstEnabled }: { gstEnabled: boolean }) {
  const [sales, setSales]         = useState<ApiInvoice[]>([])
  const [purchases, setPurchases] = useState<ApiInvoice[]>([])
  const [loading, setLoading]     = useState(true)

  useEffect(() => {
    setLoading(true)
    if (!gstEnabled) { setLoading(false); return }
    Promise.all([
      fetch('/api/sales-flow/invoices',    authInit()).then(r => r.ok ? r.json() : []),
      fetch('/api/purchase-flow/invoices', authInit()).then(r => r.ok ? r.json() : []),
    ]).then(([s, p]: [ApiInvoice[], ApiInvoice[]]) => {
      setSales(s.filter(d => d.taxMode !== 'exempt'))
      setPurchases(p.filter(d => d.taxMode !== 'exempt'))
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [gstEnabled])

  if (!gstEnabled) return <GstDisabledBanner />
  if (loading) return <div style={{ padding: '2rem', color: '#94a3b8', fontSize: '0.875rem' }}>Loading…</div>

  const r = computeGstr3b(sales, purchases)

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify({ gstr3b: r }, null, 2)], { type: 'application/json' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a'); a.href = url; a.download = `gstr3b-${new Date().toISOString().slice(0, 7)}.json`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  const downloadCsv = () => {
    const rows = [
      ['Field', 'CGST', 'SGST', 'IGST', 'Total'],
      ['3.1 Outward Taxable', r.cgstCollected.toFixed(2), r.sgstCollected.toFixed(2), r.igstCollected.toFixed(2), (r.cgstCollected + r.sgstCollected + r.igstCollected).toFixed(2)],
      ['4 ITC Available',     r.itcCgst.toFixed(2),      r.itcSgst.toFixed(2),       r.itcIgst.toFixed(2),       r.totalItc.toFixed(2)],
      ['6.1 Net Tax Payable', r.netCgst.toFixed(2),      r.netSgst.toFixed(2),       r.netIgst.toFixed(2),       r.netPayable.toFixed(2)],
    ]
    const blob = new Blob([rows.map(x => x.join(',')).join('\n')], { type: 'text/csv' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a'); a.href = url; a.download = `gstr3b-${new Date().toISOString().slice(0, 7)}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  const field = (label: string, val: number) => (
    <div className="settings-field" key={label}>
      <label>{label}</label>
      <span style={{ fontWeight: 600 }}>₹{INR(val)}</span>
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="coa-toolbar" style={{ justifyContent: 'flex-end' }}>
        <button className="coa-btn-outline" onClick={downloadCsv} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Download size={13} /> CSV
        </button>
        <button className="coa-btn-primary" onClick={downloadJson} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <FileText size={13} /> JSON (Portal)
        </button>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">3.1 — Details of Outward Supplies</div>
        <div className="settings-grid-2">
          {field('Taxable Turnover',       r.outwardTaxable)}
          {field('Exempt / Nil-rated',     r.outwardExempt)}
          {field('Total Tax Collected',    r.totalTaxCollected)}
          {field('CGST Collected',         r.cgstCollected)}
          {field('SGST Collected',         r.sgstCollected)}
          {field('IGST Collected',         r.igstCollected)}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">4 — Eligible ITC</div>
        <div className="settings-grid-2">
          {field('ITC on Purchases (CGST)', r.itcCgst)}
          {field('ITC on Purchases (SGST)', r.itcSgst)}
          {field('ITC on Purchases (IGST)', r.itcIgst)}
          {field('Total ITC Available',     r.totalItc)}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">6.1 — Net Tax Payable</div>
        <div className="settings-grid-2">
          {field('Net CGST Payable', r.netCgst)}
          {field('Net SGST Payable', r.netSgst)}
          {field('Net IGST Payable', r.netIgst)}
          {field('Total Payable',    r.netPayable)}
        </div>
      </div>
    </div>
  )
}

/* ─── ITC Tracker ─────────────────────────────────────────────────────────── */
function ItcTracker({ gstEnabled }: { gstEnabled: boolean }) {
  const [pageSize, setPageSize] = usePageSize()
  const [allDocs, setAllDocs] = useState<ApiInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [search,   setSearch]   = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [page, setPage] = useState(1)

  useEffect(() => { setPage(1) }, [search, dateFrom, dateTo])

  useEffect(() => {
    setLoading(true)
    if (!gstEnabled) { setLoading(false); return }
    let cancelled = false
    fetch('/api/purchase-flow/invoices', authInit())
      .then(r => r.ok ? r.json() : [])
      .then((data: ApiInvoice[]) => {
        if (!cancelled) { setAllDocs(data.filter(d => d.taxMode !== 'exempt')); setLoading(false) }
      })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [gstEnabled])

  const docs = useMemo(() => allDocs.filter(d => {
    const date = (d.invoiceDate ?? d.date ?? d.createdAt ?? '').slice(0, 10)
    if (dateFrom && date < dateFrom) return false
    if (dateTo   && date > dateTo)   return false
    if (search) {
      const q = search.toLowerCase()
      if (!(d.partyName ?? '').toLowerCase().includes(q) && !(d.invoiceNumber ?? d.docNo ?? '').toLowerCase().includes(q)) return false
    }
    return true
  }), [allDocs, search, dateFrom, dateTo])

  const totalPages = Math.max(1, Math.ceil(docs.length / pageSize))
  const paged = docs.slice((page - 1) * pageSize, page * pageSize)

  const totalCgst = docs.reduce((s, d) => s + (d.gstType === 'igst' ? 0 : (d.totalTax ?? 0) / 2), 0)
  const totalSgst = docs.reduce((s, d) => s + (d.gstType === 'igst' ? 0 : (d.totalTax ?? 0) / 2), 0)
  const totalIgst = docs.reduce((s, d) => s + (d.gstType === 'igst' ? (d.totalTax ?? 0) : 0), 0)

  if (!gstEnabled) return <GstDisabledBanner />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div className="kpi-row" style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <div className="kpi-card" style={{ flex: '1 1 160px' }}>
          <div className="kpi-label">CGST Credit</div>
          <div className="kpi-value">₹{INR(totalCgst)}</div>
        </div>
        <div className="kpi-card" style={{ flex: '1 1 160px' }}>
          <div className="kpi-label">SGST Credit</div>
          <div className="kpi-value">₹{INR(totalSgst)}</div>
        </div>
        <div className="kpi-card" style={{ flex: '1 1 160px' }}>
          <div className="kpi-label">IGST Credit</div>
          <div className="kpi-value">₹{INR(totalIgst)}</div>
        </div>
        <div className="kpi-card" style={{ flex: '1 1 160px' }}>
          <div className="kpi-label">Total ITC Available</div>
          <div className="kpi-value">₹{INR(totalCgst + totalSgst + totalIgst)}</div>
        </div>
      </div>

      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100} className="coa-search" placeholder="Search vendor or invoice…"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="coa-date-range">
          <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom} onChange={e => setDateFrom(clampFrom(e.target.value, dateTo))} />
          <span className="coa-date-range-sep">–</span>
          <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo}   onChange={e => setDateTo(clampTo(e.target.value, dateFrom))} />
          {(dateFrom || dateTo) && (
            <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo('') }}><X size={11} /></button>
          )}
        </div>
        {docs.length > 0 && (
          <span className="tab-count-badge tab-count-blue">{docs.length} purchase{docs.length !== 1 ? 's' : ''}</span>
        )}
      </div>

      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th>Invoice No</th><th>Date</th><th>Vendor</th>
              <th style={{ textAlign: 'right' }}>Taxable</th>
              <th style={{ textAlign: 'right' }}>CGST</th>
              <th style={{ textAlign: 'right' }}>SGST</th>
              <th style={{ textAlign: 'right' }}>IGST</th>
              <th style={{ textAlign: 'right' }}>Total ITC</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="coa-empty-row">Loading…</td></tr>
            ) : paged.length === 0 ? (
              <tr><td colSpan={8} className="coa-empty-row">No purchase invoices found</td></tr>
            ) : paged.map((d, i) => {
              const tax   = d.totalTax ?? 0
              const cgst  = d.gstType === 'igst' ? 0 : tax / 2
              const sgst  = d.gstType === 'igst' ? 0 : tax / 2
              const igst  = d.gstType === 'igst' ? tax : 0
              return (
                <tr key={d.id ?? i}>
                  <td><span className="coa-code">{d.invoiceNumber ?? d.docNo ?? d.id ?? '—'}</span></td>
                  <td>{(d.invoiceDate ?? d.date ?? d.createdAt ?? '').slice(0, 10)}</td>
                  <td>{d.partyName ?? '—'}</td>
                  <td style={{ textAlign: 'right' }}>{INR(d.subtotal ?? 0)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(cgst)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(sgst)}</td>
                  <td style={{ textAlign: 'right' }}>{INR(igst)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(tax)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">Page {page} of {totalPages} · {docs.length} record{docs.length !== 1 ? 's' : ''}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, idx) =>
              n === '…' ? <span key={`e${idx}`} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ─── E-way Bill Generator ───────────────────────────────────────────────── */
type EwbMode = '1' | '2' | '3' | '4'  // Road / Rail / Air / Ship
type EwbVehicleType = 'R' | 'O'        // Regular / Over-dimensional cargo
interface EwbItem { name: string; hsn: string; qty: number; unit: string; taxable: number; taxPct: number }

function EwayBill({ sysConfig, canWrite }: { sysConfig: SystemConfig; canWrite: boolean }) {
  const [form, setForm] = useState<EwayBillPayload>({
    supplyType: 'O', subSupplyType: 1, docType: 'INV', docNo: '', docDate: '',
    fromGstin: sysConfig.gstin ?? '', fromTrdName: '',
    fromAddr1: '', fromPlace: '', fromPincode: 0, fromStateCode: 0,
    toGstin: '', toTrdName: '', toAddr1: '', toPlace: '', toPincode: 0, toStateCode: 0,
    totalValue: 0, cgstValue: 0, sgstValue: 0, igstValue: 0, cessValue: 0,
    transMode: '1', transDistance: 0, vehicleNo: '', vehicleType: 'R', itemList: [],
  })
  const [items, setItems] = useState<EwbItem[]>([{ name: '', hsn: '', qty: 1, unit: 'NOS', taxable: 0, taxPct: 18 }])
  const [errors, setErrors] = useState<string[]>([])

  const set = <K extends keyof EwayBillPayload>(k: K, v: EwayBillPayload[K]) =>
    setForm(f => ({ ...f, [k]: v }))

  const setItem = (i: number, k: keyof EwbItem, v: string | number) =>
    setItems(rows => rows.map((r, idx) => idx === i ? { ...r, [k]: v } : r))

  const addItem = () =>
    setItems(rows => [...rows, { name: '', hsn: '', qty: 1, unit: 'NOS', taxable: 0, taxPct: 18 }])

  const removeItem = (i: number) =>
    setItems(rows => rows.filter((_, idx) => idx !== i))

  const generate = () => {
    const payload: EwayBillPayload = {
      ...form,
      itemList: items.map(it => ({
        productName: it.name, productDesc: it.name, hsnCode: it.hsn,
        quantity: it.qty, qtyUnit: it.unit, taxableAmount: it.taxable,
        sgstRate: form.fromStateCode === form.toStateCode ? it.taxPct / 2 : 0,
        cgstRate: form.fromStateCode === form.toStateCode ? it.taxPct / 2 : 0,
        igstRate: form.fromStateCode !== form.toStateCode ? it.taxPct : 0,
        cessRate: 0,
      })),
      totalValue: items.reduce((s, it) => s + it.taxable, 0),
      cgstValue:  items.reduce((s, it) => s + (form.fromStateCode === form.toStateCode ? it.taxable * it.taxPct / 200 : 0), 0),
      sgstValue:  items.reduce((s, it) => s + (form.fromStateCode === form.toStateCode ? it.taxable * it.taxPct / 200 : 0), 0),
      igstValue:  items.reduce((s, it) => s + (form.fromStateCode !== form.toStateCode ? it.taxable * it.taxPct / 100 : 0), 0),
      cessValue:  0,
    }
    const errs = validateEwayBill(payload)
    setErrors(errs)
    if (errs.length > 0) return
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a'); a.href = url; a.download = `ewb-${payload.docNo || 'draft'}.json`
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {errors.length > 0 && (
        <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '0.75rem 1rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {errors.map((e, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#dc2626', fontSize: '0.8rem' }}>
              <AlertCircle size={13} /> {e}
            </div>
          ))}
        </div>
      )}

      <div className="settings-section">
        <div className="settings-section-header">Document Details</div>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label>Supply Type</label>
            <select value={form.supplyType} onChange={e => set('supplyType', e.target.value as 'O' | 'I')}>
              <option value="O">Outward</option>
              <option value="I">Inward</option>
            </select>
          </div>
          <div className="settings-field">
            <label>Doc Type</label>
            <select value={form.docType} onChange={e => set('docType', e.target.value as 'INV' | 'CHL' | 'BIL')}>
              <option value="INV">Invoice</option>
              <option value="CHL">Delivery Challan</option>
              <option value="BIL">Bill of Supply</option>
            </select>
          </div>
          <div className="settings-field">
            <label>Doc No</label>
            <input maxLength={255} value={form.docNo} onChange={e => set('docNo', e.target.value)} placeholder="e.g. INV-2024-001" />
          </div>
          <div className="settings-field">
            <label>Doc Date</label>
            <input type="date" value={form.docDate} onChange={e => set('docDate', e.target.value)} />
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">From (Supplier)</div>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label>GSTIN</label>
            <input maxLength={15} value={form.fromGstin} onChange={e => set('fromGstin', e.target.value)} placeholder="15-char GSTIN" />
          </div>
          <div className="settings-field">
            <label>Trade Name</label>
            <input maxLength={255} value={form.fromTrdName} onChange={e => set('fromTrdName', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Address</label>
            <input maxLength={255} value={form.fromAddr1} onChange={e => set('fromAddr1', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Place</label>
            <input maxLength={255} value={form.fromPlace} onChange={e => set('fromPlace', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Pincode</label>
            <input type="number" value={form.fromPincode || ''} onChange={e => set('fromPincode', Number(e.target.value))} />
          </div>
          <div className="settings-field">
            <label>State Code</label>
            <input type="number" value={form.fromStateCode || ''} onChange={e => set('fromStateCode', Number(e.target.value))} placeholder="e.g. 33" />
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">To (Recipient)</div>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label>GSTIN</label>
            <input maxLength={15} value={form.toGstin} onChange={e => set('toGstin', e.target.value)} placeholder="15-char GSTIN" />
          </div>
          <div className="settings-field">
            <label>Trade Name</label>
            <input maxLength={255} value={form.toTrdName} onChange={e => set('toTrdName', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Address</label>
            <input maxLength={255} value={form.toAddr1} onChange={e => set('toAddr1', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Place</label>
            <input maxLength={255} value={form.toPlace} onChange={e => set('toPlace', e.target.value)} />
          </div>
          <div className="settings-field">
            <label>Pincode</label>
            <input type="number" value={form.toPincode || ''} onChange={e => set('toPincode', Number(e.target.value))} />
          </div>
          <div className="settings-field">
            <label>State Code</label>
            <input type="number" value={form.toStateCode || ''} onChange={e => set('toStateCode', Number(e.target.value))} placeholder="e.g. 27" />
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">Transport Details</div>
        <div className="settings-grid-2">
          <div className="settings-field">
            <label>Transport Mode</label>
            <select value={form.transMode} onChange={e => set('transMode', e.target.value as EwbMode)}>
              <option value="1">Road</option><option value="2">Rail</option><option value="3">Air</option><option value="4">Ship</option>
            </select>
          </div>
          <div className="settings-field">
            <label>Distance (km)</label>
            <input type="number" value={form.transDistance || ''} onChange={e => set('transDistance', Number(e.target.value))} />
          </div>
          <div className="settings-field">
            <label>Vehicle No</label>
            <input maxLength={255} value={form.vehicleNo ?? ''} onChange={e => set('vehicleNo', e.target.value)} placeholder="e.g. TN01AB1234" />
          </div>
          <div className="settings-field">
            <label>Vehicle Type</label>
            <select value={form.vehicleType} onChange={e => set('vehicleType', e.target.value as EwbVehicleType)}>
              <option value="R">Regular</option><option value="O">ODC</option>
            </select>
          </div>
          <div className="settings-field">
            <label>Transporter ID</label>
            <input maxLength={255} value={form.transporterId ?? ''} onChange={e => set('transporterId', e.target.value)} placeholder="Optional" />
          </div>
          <div className="settings-field">
            <label>Transporter Doc No</label>
            <input maxLength={255} value={form.transDocNo ?? ''} onChange={e => set('transDocNo', e.target.value)} placeholder="Optional" />
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Items</span>
          {canWrite && (
            <button className="coa-btn-outline" onClick={addItem} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 10px', fontSize: '0.78rem' }}>
              <Plus size={12} /> Add Item
            </button>
          )}
        </div>
        <div className="coa-table-wrap" style={{ marginTop: '0.5rem' }}>
          <table className="coa-table">
            <thead>
              <tr>
                <th>Product</th><th>HSN</th><th>Qty</th><th>Unit</th>
                <th style={{ textAlign: 'right' }}>Taxable (₹)</th>
                <th style={{ textAlign: 'right' }}>GST %</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i}>
                  <td><input maxLength={255} style={{ width: '100%', border: 'none', background: 'transparent', outline: 'none' }} value={it.name} onChange={e => setItem(i, 'name', e.target.value)} placeholder="Product name" /></td>
                  <td><input maxLength={8} style={{ width: 80, border: 'none', background: 'transparent', outline: 'none' }} value={it.hsn} onChange={e => setItem(i, 'hsn', e.target.value)} /></td>
                  <td><input type="number" style={{ width: 60, border: 'none', background: 'transparent', outline: 'none' }} value={it.qty} onChange={e => setItem(i, 'qty', Number(e.target.value))} /></td>
                  <td><input maxLength={255} style={{ width: 60, border: 'none', background: 'transparent', outline: 'none' }} value={it.unit} onChange={e => setItem(i, 'unit', e.target.value)} /></td>
                  <td style={{ textAlign: 'right' }}><input type="number" style={{ width: 100, border: 'none', background: 'transparent', outline: 'none', textAlign: 'right' }} value={it.taxable} onChange={e => setItem(i, 'taxable', Number(e.target.value))} /></td>
                  <td style={{ textAlign: 'right' }}>
                    <select value={it.taxPct} onChange={e => setItem(i, 'taxPct', Number(e.target.value))} style={{ border: 'none', background: 'transparent', outline: 'none' }}>
                      <option value={0}>0%</option><option value={5}>5%</option>
                      <option value={12}>12%</option><option value={18}>18%</option><option value={28}>28%</option>
                    </select>
                  </td>
                  <td>
                    {items.length > 1 && (
                      <button className="coa-btn-outline" onClick={() => removeItem(i)} style={{ padding: '2px 6px', fontSize: '0.7rem' }}>
                        <Trash2 size={11} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button
          className="coa-btn-primary"
          onClick={generate}
          disabled={!canWrite}
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <Truck size={14} /> Generate E-way Bill JSON
        </button>
      </div>
    </div>
  )
}

/* ─── Shared: Disabled Banner ───────────────────────────────────────────── */
function GstDisabledBanner() {
  return (
    <div style={{ padding: '2.5rem', textAlign: 'center', background: '#f8fafc', borderRadius: 10, border: '1px dashed #e2e8f0' }}>
      <p style={{ color: '#94a3b8', fontSize: '0.875rem', margin: 0 }}>
        GST is currently <strong>disabled</strong>. Enable it in <strong>GST Settings</strong> to view this data.
      </p>
    </div>
  )
}

function InvoiceTable({ docs, loading }: { docs: ApiInvoice[]; loading: boolean }) {
  const { paged: pagedDocs, pager: pagerDocs } = usePagedRows(docs, 'invoice')

  return (
    <>
    <div className="coa-table-wrap">
      <table className="coa-table">
        <thead>
          <tr>
            <th style={{ width: '14%' }}>Invoice No</th>
            <th style={{ width: '10%' }}>Date</th>
            <th>Party</th>
            <th style={{ textAlign: 'right', width: '12%' }}>Subtotal (₹)</th>
            <th style={{ textAlign: 'right', width: '10%' }}>CGST (₹)</th>
            <th style={{ textAlign: 'right', width: '10%' }}>SGST (₹)</th>
            <th style={{ textAlign: 'right', width: '10%' }}>IGST (₹)</th>
            <th style={{ textAlign: 'right', width: '12%' }}>Total (₹)</th>
          </tr>
        </thead>
        <tbody>
          {loading && <tr><td colSpan={8} className="coa-empty-row">Loading…</td></tr>}
          {!loading && docs.length === 0 && <tr><td colSpan={8} className="coa-empty-row">No taxable invoices found.</td></tr>}
          {pagedDocs.map((d, i) => {
            const tax  = d.totalTax ?? 0
            const cgst = d.gstType === 'igst' ? 0 : tax / 2
            const sgst = d.gstType === 'igst' ? 0 : tax / 2
            const igst = d.gstType === 'igst' ? tax : 0
            return (
              <tr key={d.id ?? i}>
                <td><span className="coa-code">{d.invoiceNumber ?? d.id ?? '—'}</span></td>
                <td style={{ fontSize: '0.8rem', color: '#475569' }}>{(d.invoiceDate ?? d.createdAt ?? '').slice(0, 10)}</td>
                <td>{d.partyName ?? '—'}</td>
                <td style={{ textAlign: 'right' }}>{INR(d.subtotal ?? 0)}</td>
                <td style={{ textAlign: 'right' }}>{INR(cgst)}</td>
                <td style={{ textAlign: 'right' }}>{INR(sgst)}</td>
                <td style={{ textAlign: 'right' }}>{INR(igst)}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{INR(d.amount ?? 0)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    {pagerDocs}
    </>
  )
}

/* ─── HSN / GST Rates Management ────────────────────────────────────────── */

function HsnRates({ products, onProductsUpdate, tenantId, canWrite, gstRates }: {
  products: Product[]
  onProductsUpdate: (arr: Product[]) => void
  tenantId: number
  canWrite: boolean
  gstRates: GstRate[]
}) {
  const [pageSize, setPageSize] = usePageSize()
  const [search,     setSearch]     = useState('')
  const [typeFilter, setTypeFilter] = useState('All')
  const [edits,  setEdits]  = useState<Record<number, { hsn: string; taxPct: number }>>({})
  const [saving, setSaving] = useState<Record<number, boolean>>({})
  const [saved,  setSaved]  = useState<Record<number, boolean>>({})
  const [page,   setPage]   = useState(1)

  useEffect(() => { setPage(1) }, [search, typeFilter])

  const tenantProds = useMemo(
    () => products.filter(p => p.tenantId === tenantId && !p.deletedAt),
    [products, tenantId]
  )

  const filtered = useMemo(() => tenantProds.filter(p => {
    if (typeFilter !== 'All' && p.type !== typeFilter) return false
    if (!search) return true
    const q = search.toLowerCase()
    return p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || (p.hsn ?? '').toLowerCase().includes(q)
  }).sort((a, b) => a.code.localeCompare(b.code)), [tenantProds, search, typeFilter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize)

  const getHsn  = (p: Product) => edits[p.id]?.hsn    ?? p.hsn
  const getTax  = (p: Product) => edits[p.id]?.taxPct ?? p.taxPct
  const isDirty = (p: Product) =>
    p.id in edits && (edits[p.id].hsn !== p.hsn || edits[p.id].taxPct !== p.taxPct)

  const dirtyCount = filtered.filter(isDirty).length

  const productTypes = useMemo(
    () => ['All', ...Array.from(new Set(tenantProds.map(p => p.type)))],
    [tenantProds]
  )

  const setEdit = (id: number, key: 'hsn' | 'taxPct', val: string | number, base: Product) => {
    setEdits(prev => ({
      ...prev,
      [id]: {
        hsn:    key === 'hsn'    ? String(val) : (prev[id]?.hsn    ?? base.hsn),
        taxPct: key === 'taxPct' ? Number(val) : (prev[id]?.taxPct ?? base.taxPct),
      },
    }))
  }

  const handleSave = async (p: Product) => {
    const edit = edits[p.id]
    if (!edit) return
    setSaving(prev => ({ ...prev, [p.id]: true }))
    try {
      const { id: _id, deletedAt: _d, ...rest } = p as Product & { deletedAt?: string | null }
      const result = ProductService.updateProduct(products, p.id, { ...rest, hsn: edit.hsn, taxPct: edit.taxPct })
      if (result.ok) {
        onProductsUpdate(result.data)
        setEdits(prev => { const n = { ...prev }; delete n[p.id]; return n })
        setSaved(prev => ({ ...prev, [p.id]: true }))
        setTimeout(() => setSaved(prev => { const n = { ...prev }; delete n[p.id]; return n }), 1500)
      }
    } finally {
      setSaving(prev => { const n = { ...prev }; delete n[p.id]; return n })
    }
  }

  const handleSaveAll = async () => {
    for (const p of filtered.filter(isDirty)) await handleSave(p)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="coa-toolbar">
        <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
          <Search size={14} className="coa-search-icon" />
          <input maxLength={100} className="coa-search" placeholder="Search code, name or HSN…"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="coa-filter-select" value={typeFilter}
          onChange={e => { setTypeFilter(e.target.value); setPage(1) }}>
          {productTypes.map(t => <option key={t}>{t}</option>)}
        </select>
        {filtered.length > 0 && (
          <span className="tab-count-badge tab-count-blue">{filtered.length} product{filtered.length !== 1 ? 's' : ''}</span>
        )}
        {canWrite && dirtyCount > 0 && (
          <button className="coa-btn-primary" style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            onClick={handleSaveAll}>
            Save All ({dirtyCount})
          </button>
        )}
      </div>
      <div className="coa-table-wrap">
        <table className="coa-table">
          <thead>
            <tr>
              <th style={{ width: '11%' }}>Code</th>
              <th style={{ width: '28%' }}>Name</th>
              <th style={{ width: '11%' }}>Type</th>
              <th style={{ width: '20%' }}>HSN / SAC Code</th>
              <th style={{ width: '20%' }}>GST Rate</th>
              {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Action</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><td colSpan={canWrite ? 6 : 5} className="coa-empty-row">No products found.</td></tr>
            )}
            {paged.map(p => {
              const dirty    = isDirty(p)
              const isSaving = saving[p.id] ?? false
              const isSaved  = saved[p.id]  ?? false
              const taxVal   = getTax(p)
              return (
                <tr key={p.id} style={{ background: dirty ? '#fffbeb' : undefined }}>
                  <td><span className="coa-code">{p.code}</span></td>
                  <td style={{ fontSize: '0.82rem' }}>{p.name}</td>
                  <td style={{ fontSize: '0.78rem', color: '#64748b' }}>{p.type}</td>
                  <td>
                    {canWrite ? (
                      <input maxLength={8}
                        className="coa-input"
                        style={{ padding: '0.2rem 0.4rem', fontSize: '0.78rem' }}
                        value={getHsn(p)}
                        placeholder="e.g. 8471"
                        onChange={e => setEdit(p.id, 'hsn', e.target.value, p)}
                      />
                    ) : (
                      <span style={{ fontSize: '0.78rem', color: '#475569' }}>{p.hsn || '—'}</span>
                    )}
                  </td>
                  <td>
                    {canWrite ? (
                      <select
                        className="coa-input"
                        style={{ padding: '0.2rem 0.4rem', fontSize: '0.78rem' }}
                        value={gstRates.find(r => r.rate === taxVal)?.id ?? 'custom'}
                        onChange={e => {
                          const found = gstRates.find(r => r.id === e.target.value)
                          if (found) setEdit(p.id, 'taxPct', found.rate, p)
                        }}
                      >
                        {gstRates.map(r => (
                          <option key={r.id} value={r.id}>{r.rate}% — {r.label}</option>
                        ))}
                        {!gstRates.find(r => r.rate === taxVal) && (
                          <option value="custom">{taxVal}% (Custom)</option>
                        )}
                      </select>
                    ) : (
                      <span style={{ fontSize: '0.78rem', color: '#475569' }}>{p.taxPct}%</span>
                    )}
                  </td>
                  {canWrite && (
                    <td style={{ textAlign: 'center' }}>
                      {isSaved && (
                        <span style={{ fontSize: '0.72rem', color: '#16a34a', fontWeight: 600 }}>✓ Saved</span>
                      )}
                      {!isSaved && dirty && (
                        <button
                          className="coa-btn-primary"
                          style={{ fontSize: '0.72rem', padding: '0.2rem 0.65rem' }}
                          disabled={isSaving}
                          onClick={() => handleSave(p)}
                        >
                          {isSaving ? '…' : 'Save'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && (
        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">Page {page} of {totalPages} · {filtered.length} product{filtered.length !== 1 ? 's' : ''}</span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, i) =>
              n === '…' ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`} onClick={() => setPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      )}
    </div>
  )
}
