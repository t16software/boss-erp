/**
 * Tenant configuration file (JSON) — company profile, branches, users, customer / vendor groups,
 * customers, vendors, product categories, products and document templates in one file (format "boss-erp-tenant-config", server/lib/tenantConfig.ts).
 *
 *   <ConfigFilePicker>   in Add Tenant: pick a file; it is imported once the organisation is created
 *   <TenantConfigPanel>  in Configure → Config file: export chosen sections, check and import chosen sections of a file
 *
 * Importing adds what is new and updates what matches (by code, else name). Nothing is deleted.
 */
import { useRef, useState } from 'react'
import { Download, FileJson, Upload, CheckCircle2, AlertTriangle, X, FileDown, KeyRound } from 'lucide-react'
import type { Tenant } from '../../types'
import { api } from '../../services/api'

export const CONFIG_FORMAT = 'boss-erp-tenant-config'
const MAX_FILE = 6 * 1024 * 1024

export type ConfigFile = { name: string; data: Record<string, unknown> }
export type NewUserPassword = { name: string; email: string; tempPassword: string }
export type ImportSummary = {
  company: boolean
  branches: { created: number; updated: number }
  users: { created: number; updated: number; passwords: NewUserPassword[] }
  categories: { created: number; updated: number }
  /** openingStock: new products given their starting stock; stockSkipped: existing ones left as they are */
  products: { created: number; updated: number; openingStock?: number; stockSkipped?: number }
  customers: { created: number; updated: number }
  customerGroups?: { created: number; updated: number }
  vendorGroups?: { created: number; updated: number }
  vendors?: { created: number; updated: number }
  templates: string[]
}

/** Sections of the file, in the file's order */
export const SECTIONS = [
  ['company', 'Company profile'], ['branches', 'Branches'], ['users', 'Users'],
  ['customerGroups', 'Customer groups'], ['customers', 'Customers'],
  ['vendorGroups', 'Vendor groups'], ['vendors', 'Vendors'],
  ['productCategories', 'Product categories'], ['products', 'Products'],
  ['templates', 'Templates'],
] as const
export type SectionKey = (typeof SECTIONS)[number][0]
const ALL_SECTIONS = SECTIONS.map(([k]) => k) as SectionKey[]

/** An empty file in the right shape, with one example row in each list */
const TEMPLATE = {
  format: CONFIG_FORMAT, version: 1,
  company: { name: 'Company Name', tagline: '', address: '', phone: '', email: '', website: '', gstNo: '' },
  branches: [{ code: 'HO', name: 'Head Office', currency: 'INR', main: true }],
  users: [{ name: 'Admin Name', email: 'admin@company.com', role: 'Admin', branch: 'HO' }],
  customerGroups: [{ name: 'Corporate', type: 'normal', paymentTerms: '30 days', creditLimit: 100000, color: '#3b82f6', description: '' }],
  customers: [{ code: 'C001', name: 'Customer name', group: 'Corporate', contact: '', email: '', phone: '', address: '', gstNo: '' }],
  vendorGroups: [{ name: 'Raw Material', type: 'normal', paymentTerms: '30 days', color: '#16a34a', description: '' }],
  vendors: [{ code: 'V001', name: 'Vendor name', group: '', contact: '', email: '', phone: '', address: '', gstNo: '', paymentTerms: '30 days' }],
  productCategories: [{ name: 'Category', color: '#2563eb' }],
  products: [{ code: 'P001', name: 'Product name', type: 'Goods', category: 'Category', unit: 'Nos', hsn: '8537', taxPct: 18, sellingPrice: 0, purchasePrice: 0, description: '' }],
  templates: { sales: { termsText: 'Payment within 30 days.' } },
}

export const saveJson = (data: unknown, filename: string) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Read and lightly check a chosen file (the server checks every row on import) */
export async function readConfig(file: File): Promise<ConfigFile> {
  if (!/\.json$/i.test(file.name)) throw new Error('Choose a .json file.')
  if (file.size > MAX_FILE) throw new Error('The file is too large (max 6 MB).')
  let data: unknown
  try { data = JSON.parse(await file.text()) } catch { throw new Error('This file is not valid JSON.') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The file must contain one JSON object.')
  const d = data as Record<string, unknown>
  if (d.format !== undefined && d.format !== CONFIG_FORMAT) throw new Error(`This is not a tenant config file ("format" should be "${CONFIG_FORMAT}").`)
  return { name: file.name, data: d }
}

const count = (v: unknown) => (Array.isArray(v) ? v.length : 0)

/** Sections present in a file */
export const fileSections = (d: Record<string, unknown>) => ALL_SECTIONS.filter(k => d[k] !== undefined)

/** What a file section holds: a row count, the company name or the template names */
function sectionInfo(d: Record<string, unknown>, k: SectionKey): string {
  const v = d[k]
  if (k === 'company') return v && typeof v === 'object' ? String((v as Record<string, unknown>).name ?? 'profile') : '—'
  if (k === 'templates') return v && typeof v === 'object' ? Object.keys(v).join(', ') || '—' : '—'
  return String(count(v))
}

/**
 * What the file contains, one line per section. With `picked`, each line has a tick box and only
 * the ticked sections are imported.
 */
export function Contents({ file, picked, onPick, only }: {
  file: ConfigFile; picked?: Set<SectionKey>; onPick?: (s: Set<SectionKey>) => void
  /** Only these sections are listed (e.g. a page's own) */
  only?: readonly SectionKey[]
}) {
  const present = fileSections(file.data).filter(k => !only || only.includes(k))
  if (!present.length) return <p className="tcf-hint">This file has no sections to import.</p>
  return (
    <dl className="tcf-contents">
      {present.map(k => {
        const label = SECTIONS.find(([s]) => s === k)![1]
        return (
          <div key={k}>
            <dt>
              {picked && onPick ? (
                <label className="tcf-tick">
                  <input type="checkbox" checked={picked.has(k)} onChange={e => {
                    const n = new Set(picked); if (e.target.checked) n.add(k); else n.delete(k); onPick(n)
                  }}/> {label}
                </label>
              ) : label}
            </dt>
            <dd>{sectionInfo(file.data, k)}</dd>
          </div>
        )
      })}
    </dl>
  )
}

/** Tick boxes for choosing sections, with All / None */
export function SectionPicker({ value, onChange, options = ALL_SECTIONS }: { value: Set<SectionKey>; onChange: (s: Set<SectionKey>) => void; options?: readonly SectionKey[] }) {
  return (
    <div className="tcf-sections">
      <div className="tcf-sections-head">
        <span>Sections</span>
        <button type="button" className="tcf-link" onClick={() => onChange(new Set(options))}>All</button>
        <button type="button" className="tcf-link" onClick={() => onChange(new Set())}>None</button>
      </div>
      <div className="tcf-sections-grid">
        {SECTIONS.filter(([k]) => options.includes(k)).map(([k, label]) => (
          <label key={k} className="tcf-tick">
            <input type="checkbox" checked={value.has(k)} onChange={e => {
              const n = new Set(value); if (e.target.checked) n.add(k); else n.delete(k); onChange(n)
            }}/> {label}
          </label>
        ))}
      </div>
    </div>
  )
}

/** Temporary passwords of users the import created — shown once (also emailed) */
export function NewPasswords({ list }: { list: NewUserPassword[] }) {
  const [copied, setCopied] = useState('')
  if (!list.length) return null
  return (
    <div className="tcf-passwords">
      <b><KeyRound size={13}/> New users — temporary passwords (shown only once, also emailed)</b>
      <ul>
        {list.map(u => (
          <li key={u.email}>
            <span>{u.name} · {u.email}</span>
            <code>{u.tempPassword}</code>
            <button type="button" className="tcf-link" onClick={() => {
              navigator.clipboard?.writeText(u.tempPassword).then(() => { setCopied(u.email); setTimeout(() => setCopied(''), 1500) }).catch(() => {})
            }}>{copied === u.email ? 'Copied' : 'Copy'}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Problems({ message, details }: { message: string; details?: string[] }) {
  return (
    <div className="tcf-problems" role="alert">
      <b><AlertTriangle size={13}/> {message}</b>
      {details && details.length > 0 && <ul>{details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
    </div>
  )
}

/** "3 new, 2 updated" */
const changed = (x: { created: number; updated: number }) =>
  [x.created && `${x.created} new`, x.updated && `${x.updated} updated`].filter(Boolean).join(', ') || 'no change'

export function summaryText(s: ImportSummary) {
  return [
    s.company && 'company profile',
    s.branches && (s.branches.created || s.branches.updated) && `branches: ${changed(s.branches)}`,
    s.users && (s.users.created || s.users.updated) && `users: ${changed(s.users)}`,
    s.customerGroups && (s.customerGroups.created || s.customerGroups.updated) && `customer groups: ${changed(s.customerGroups)}`,
    (s.customers.created || s.customers.updated) && `customers: ${changed(s.customers)}`,
    s.vendorGroups && (s.vendorGroups.created || s.vendorGroups.updated) && `vendor groups: ${changed(s.vendorGroups)}`,
    s.vendors && (s.vendors.created || s.vendors.updated) && `vendors: ${changed(s.vendors)}`,
    (s.categories.created || s.categories.updated) && `categories: ${changed(s.categories)}`,
    (s.products.created || s.products.updated) && `products: ${changed(s.products)}`
      + (s.products.openingStock ? ` (opening stock for ${s.products.openingStock})` : '')
      + (s.products.stockSkipped ? ` — ${s.products.stockSkipped} already existed, their stock not changed` : ''),
    s.templates.length && `templates: ${s.templates.join(', ')}`,
  ].filter(Boolean).join(' · ')
}

/** Import a file into an organisation; throws with `details` (every problem) when the file is refused */
export const importConfig = (tenantId: number, data: unknown, dryRun = false) =>
  api.post<{ ok: true; summary?: ImportSummary }>(`/tenants/${tenantId}/config${dryRun ? '?dryRun=1' : ''}`, data)

const errorParts = (err: unknown) => ({
  message: err instanceof Error ? err.message : 'Import failed',
  details: (err as { details?: string[] })?.details,
})

// ── Add Tenant: choose a file to import after the organisation is created ──────
export function ConfigFilePicker({ value, onChange }: { value: ConfigFile | null; onChange: (f: ConfigFile | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const pick = async (file: File | undefined) => {
    setError('')
    if (!file) return
    try { onChange(await readConfig(file)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file'); onChange(null) }
  }
  return (
    <div className="tcf-picker">
      <div className="tcf-picker-head">
        <span><FileJson size={14}/> Configuration file <small>(optional)</small></span>
        <button type="button" className="tcf-link" onClick={() => saveJson(TEMPLATE, 'tenant-config-template.json')}><FileDown size={12}/> Template</button>
      </div>
      <p className="tcf-hint">Company profile, branches, users, customers, vendors, products (with their groups and categories) and document templates from a JSON file — imported as soon as the tenant is created.</p>
      {value ? (
        <div className="tcf-file">
          <span className="tcf-file-name"><FileJson size={13}/> {value.name}</span>
          <button type="button" className="tcf-icon" onClick={() => { onChange(null); if (input.current) input.current.value = '' }} aria-label="Remove file"><X size={13}/></button>
          <Contents file={value}/>
        </div>
      ) : (
        <button type="button" className="coa-btn-outline" onClick={() => input.current?.click()}><Upload size={13}/> Choose .json file</button>
      )}
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={e => void pick(e.target.files?.[0])}/>
      {error && <Problems message={error}/>}
    </div>
  )
}

// ── Configure → Config file ───────────────────────────────────────────────────
export function TenantConfigPanel({ tenant, onImported, onSuccess, onError }: {
  tenant: Tenant
  /** After an import (the company profile may have changed) */
  onImported: (s: ImportSummary) => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<ConfigFile | null>(null)
  const [busy, setBusy] = useState<'' | 'export' | 'check' | 'import'>('')
  const [problem, setProblem] = useState<{ message: string; details?: string[] } | null>(null)
  const [checked, setChecked] = useState(false)
  const [result, setResult] = useState<ImportSummary | null>(null)
  /** Sections to export, and the sections of the chosen file to import */
  const [exportPick, setExportPick] = useState<Set<SectionKey>>(() => new Set(ALL_SECTIONS))
  const [importPick, setImportPick] = useState<Set<SectionKey>>(new Set())

  const pick = async (f: File | undefined) => {
    setProblem(null); setChecked(false); setResult(null)
    if (!f) return
    try {
      const read = await readConfig(f)
      setFile(read); setImportPick(new Set(fileSections(read.data)))
    } catch (e) { setFile(null); setProblem({ message: e instanceof Error ? e.message : 'Could not read the file' }) }
    if (input.current) input.current.value = ''
  }

  const download = async () => {
    if (!exportPick.size) return
    setBusy('export')
    try {
      const all = exportPick.size === ALL_SECTIONS.length
      const chosen = ALL_SECTIONS.filter(k => exportPick.has(k))
      const data = await api.get<unknown>(`/tenants/${tenant.id}/config${all ? '' : `?sections=${chosen.join(',')}`}`)
      const part = all ? 'config' : chosen.length <= 3 ? chosen.join('-') : 'config-part'
      saveJson(data, `${tenant.code.toLowerCase()}-${part}-${new Date().toISOString().slice(0, 10)}.json`)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not download the configuration') }
    finally { setBusy('') }
  }

  const run = async (dryRun: boolean) => {
    if (!file || !importPick.size) return
    setBusy(dryRun ? 'check' : 'import'); setProblem(null); setResult(null)
    try {
      // Only the ticked sections are sent
      const data = Object.fromEntries(Object.entries(file.data).filter(([k]) => !ALL_SECTIONS.includes(k as SectionKey) || importPick.has(k as SectionKey)))
      const r = await importConfig(tenant.id, data, dryRun)
      if (dryRun) setChecked(true)
      else if (r.summary) {
        setResult(r.summary); setFile(null); setChecked(false)
        onImported(r.summary)
        onSuccess(`Config imported into ${tenant.name}`)
      }
    } catch (e) { setProblem(errorParts(e)); setChecked(false) }
    finally { setBusy('') }
  }

  return (
    <div className="cfg-tab-panel">
      <div className="cfg-panel-header">
        <h3 className="cfg-panel-title">Configuration File</h3>
      </div>
      <p className="tcf-hint" style={{ maxWidth: 680 }}>
        Set up or update <b>{tenant.name}</b> from one JSON file: company profile, branches, users, customers and vendors with their
        groups, products with their categories, and document templates. Importing adds what is new and updates what matches —
        branches by code, users by email, customers / vendors / products by code (else by name), groups and categories by name.
        Fields left out keep their current value; nothing is deleted. Opening stock is set only for products the file creates — existing stock is not changed. New users get a
        temporary password (emailed, shown once here).
      </p>

      <div className="tcf-box">
        <h4 className="tcf-box-title"><Download size={14}/> Export</h4>
        <SectionPicker value={exportPick} onChange={setExportPick}/>
        <div className="tcf-actions">
          <button type="button" className="coa-btn-outline" onClick={() => void download()} disabled={!!busy || !exportPick.size}>
            <Download size={13}/> {busy === 'export' ? 'Preparing…' : exportPick.size === ALL_SECTIONS.length ? 'Download full config' : `Download ${exportPick.size} section${exportPick.size === 1 ? '' : 's'}`}
          </button>
          <button type="button" className="coa-btn-outline" onClick={() => saveJson(TEMPLATE, 'tenant-config-template.json')}><FileDown size={13}/> Blank template</button>
        </div>
      </div>

      <div className="tcf-box">
        <h4 className="tcf-box-title"><Upload size={14}/> Import</h4>
        <div className="tcf-actions">
          <button type="button" className="coa-btn-primary" onClick={() => input.current?.click()} disabled={!!busy}><Upload size={13}/> Upload config (.json)</button>
          <input ref={input} type="file" accept=".json,application/json" hidden onChange={e => void pick(e.target.files?.[0])}/>
        </div>

      {file && (
        <div className="tcf-file tcf-file--panel">
          <span className="tcf-file-name"><FileJson size={13}/> {file.name}</span>
          <button type="button" className="tcf-icon" onClick={() => { setFile(null); setChecked(false); setProblem(null) }} aria-label="Remove file"><X size={13}/></button>
          <p className="tcf-hint" style={{ margin: '0.4rem 0 0' }}>Tick the sections to import:</p>
          <Contents file={file} picked={importPick} onPick={s => { setImportPick(s); setChecked(false) }}/>
          {checked && <p className="tcf-ok"><CheckCircle2 size={13}/> The ticked sections are valid — ready to import.</p>}
          <div className="tcf-actions">
            <button type="button" className="coa-btn-outline" onClick={() => void run(true)} disabled={!!busy || !importPick.size}>{busy === 'check' ? 'Checking…' : 'Check file'}</button>
            <button type="button" className="coa-btn-primary" onClick={() => void run(false)} disabled={!!busy || !importPick.size}>
              {busy === 'import' ? 'Importing…' : `Import ${importPick.size} section${importPick.size === 1 ? '' : 's'} into ${tenant.code}`}
            </button>
          </div>
        </div>
      )}
      </div>
      {problem && <Problems message={problem.message} details={problem.details}/>}
      {result && <p className="tcf-ok"><CheckCircle2 size={13}/> Imported — {summaryText(result)}.</p>}
      {result && <NewPasswords list={result.users?.passwords ?? []}/>}
    </div>
  )
}
