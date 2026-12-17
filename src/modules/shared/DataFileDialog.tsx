/**
 * Import / Export on the Customers, Vendors and Products pages — the page's records with their
 * groups / categories as Excel, CSV or JSON — the tenant config format (/api/data-file, server/routes/dataFile.ts;
 * Excel / CSV are converted in services/dataFileFormats.ts).
 * Export: tick sections → download. Import (Admins): upload → check → import; adds new rows and
 * updates matching ones (by code, else name; groups / categories by name). Nothing is deleted.
 *
 *   <DataFileButton title="Customers" sections={['customerGroups', 'customers']} canImport={…} onImported={reload}/>
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowDownUp, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react'
import { api } from '../../services/api'
import { usePageAccess } from '../../services/rolePermissions'
import {
  Contents, CsvSection, FileIcon, FormatPicker, Problems, SectionPicker, fileSections, readConfig, saveConfig, summaryText, CONFIG_FORMAT,
  type ConfigFile, type ImportSummary, type SectionKey,
} from '../tenants/TenantConfigFile'
import { IMPORT_ACCEPT, type FileFormat } from '../../services/dataFileFormats'

type Props = {
  /** e.g. 'Customers' — dialog title and file name */
  title: string
  /** The page's sections, e.g. ['customerGroups', 'customers'] */
  sections: SectionKey[]
  /** Import is for Admins; others only export */
  canImport: boolean
  /** After an import: reload the page's lists */
  onImported: () => void
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

/** Toolbar button + its dialog */
/** Section → the page whose import / export events decide it */
const SECTION_PAGE: Record<string, string> = {
  customers: 'customers.list', customerGroups: 'customers.groups', vendors: 'vendors.list', vendorGroups: 'vendors.groups',
  products: 'products.list', productCategories: 'products.categories',
}

export default function DataFileButton(props: Props) {
  const [open, setOpen] = useState(false)
  // Roles & Permissions: the main section's page needs Export to see the button, Import to import
  const canPage = usePageAccess()
  const main = SECTION_PAGE[props.sections[props.sections.length - 1]] ?? ''
  const canExport = !main || canPage(main, 'export')
  const canImportHere = props.canImport && (!main || canPage(main, 'import'))
  if (!canExport && !canImportHere) return null
  props = { ...props, canImport: canImportHere }
  return (
    <>
      <button type="button" className="coa-btn-outline" style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
        onClick={() => setOpen(true)} title={props.canImport ? `Import or export ${props.title.toLowerCase()} (Excel, CSV or JSON)` : `Export ${props.title.toLowerCase()} (Excel, CSV or JSON)`}>
        <ArrowDownUp size={13}/> {props.canImport ? 'Import / Export' : 'Export'}
      </button>
      {open && <DataFileDialog {...props} onClose={() => setOpen(false)}/>}
    </>
  )
}

function DataFileDialog({ title, sections, canImport, onImported, onSuccess, onError, onClose }: Props & { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [exportPick, setExportPick] = useState<Set<SectionKey>>(() => new Set(sections))
  const [file, setFile] = useState<ConfigFile | null>(null)
  const [importPick, setImportPick] = useState<Set<SectionKey>>(new Set())
  const [busy, setBusy] = useState<'' | 'export' | 'check' | 'import'>('')
  const [problem, setProblem] = useState<{ message: string; details?: string[] } | null>(null)
  const [checked, setChecked] = useState(false)
  const [result, setResult] = useState<ImportSummary | null>(null)
  const [format, setFormat] = useState<FileFormat>('xlsx')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const download = async () => {
    setBusy('export')
    try {
      const chosen = sections.filter(s => exportPick.has(s))
      const data = await api.get<Record<string, unknown>>(`/data-file?sections=${chosen.join(',')}`)
      await saveConfig(data, `${title.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 10)}`, format, chosen)
    } catch (e) { onError(e instanceof Error ? e.message : 'Could not export') }
    finally { setBusy('') }
  }

  const pick = async (f: File | undefined) => {
    setProblem(null); setChecked(false); setResult(null)
    if (!f) return
    try {
      const read = await readConfig(f, sections)
      const mine = fileSections(read.data).filter(k => sections.includes(k))
      if (!mine.length) throw new Error(`This file has no ${sections.map(s => s.replace(/([A-Z])/g, ' $1').toLowerCase()).join(' or ')} to import.`)
      setFile(read); setImportPick(new Set(mine))
    } catch (e) { setFile(null); setProblem({ message: e instanceof Error ? e.message : 'Could not read the file' }) }
    if (input.current) input.current.value = ''
  }

  const run = async (dryRun: boolean) => {
    if (!file || !importPick.size) return
    setBusy(dryRun ? 'check' : 'import'); setProblem(null); setResult(null)
    try {
      // Only this page's ticked sections are sent
      const data: Record<string, unknown> = { format: CONFIG_FORMAT, version: 1 }
      for (const k of sections) if (importPick.has(k) && file.data[k] !== undefined) data[k] = file.data[k]
      const r = await api.post<{ ok: true; summary?: ImportSummary }>(`/data-file${dryRun ? '?dryRun=1' : ''}`, data)
      if (dryRun) setChecked(true)
      else if (r.summary) {
        setResult(r.summary); setFile(null); setChecked(false)
        onImported()
        onSuccess(`${title} imported — ${summaryText(r.summary)}`)
      }
    } catch (e) {
      setProblem({ message: e instanceof Error ? e.message : 'Import failed', details: (e as { details?: string[] }).details })
      setChecked(false)
    } finally { setBusy('') }
  }

  return (
    <div className="coa-modal-overlay">
      <div className="coa-modal" style={{ width: 'min(620px, 95vw)' }} role="dialog" aria-modal="true" aria-label={`${title} import / export`} onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header">
          <span className="coa-form-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileSpreadsheet size={15}/> {title} — {canImport ? 'Import / Export' : 'Export'}</span>
          <button className="coa-modal-close" onClick={onClose} disabled={!!busy} aria-label="Close"><X size={16}/></button>
        </div>
        <div className="coa-modal-body">
          <div className="tcf-box" style={{ marginTop: 0 }}>
            <h4 className="tcf-box-title"><Download size={14}/> Export</h4>
            <SectionPicker value={exportPick} onChange={setExportPick} options={sections}/>
            <FormatPicker value={format} onChange={setFormat}/>
            <div className="tcf-actions">
              <button type="button" className="coa-btn-outline" onClick={() => void download()} disabled={!!busy || !exportPick.size}>
                <Download size={13}/> {busy === 'export' ? 'Preparing…' : `Download ${format === 'xlsx' ? 'Excel' : format.toUpperCase()}`}
              </button>
            </div>
          </div>

          {canImport && (
            <div className="tcf-box">
              <h4 className="tcf-box-title"><Upload size={14}/> Import</h4>
              <p className="tcf-hint" style={{ marginTop: 0 }}>
                Adds new records and updates matching ones — by code (else by name); groups and categories by name. Fields left out
                (or blank cells in Excel / CSV) keep their value; nothing is deleted{sections.includes('products') ? '; opening stock is set only for new products — existing stock is not changed' : ''}. The whole file is
                checked first: one bad row and nothing is saved.
              </p>
              <div className="tcf-actions">
                <button type="button" className="coa-btn-primary" onClick={() => input.current?.click()} disabled={!!busy}><Upload size={13}/> Choose file (.xlsx, .csv, .json)</button>
                <input ref={input} type="file" accept={IMPORT_ACCEPT} hidden onChange={e => void pick(e.target.files?.[0])}/>
              </div>
              {file && (
                <div className="tcf-file">
                  <span className="tcf-file-name"><FileIcon name={file.name} size={13}/> {file.name}</span>
                  <button type="button" className="tcf-icon" onClick={() => { setFile(null); setChecked(false); setProblem(null) }} aria-label="Remove file"><X size={13}/></button>
                  <CsvSection file={file} onChange={f => { setFile(f); setImportPick(new Set(fileSections(f.data).filter(k => sections.includes(k)))); setChecked(false) }}/>
                  <Contents file={file} only={sections} picked={importPick} onPick={s => { setImportPick(s); setChecked(false) }}/>
                  {checked && <p className="tcf-ok"><CheckCircle2 size={13}/> The file is valid — ready to import.</p>}
                  <div className="tcf-actions">
                    <button type="button" className="coa-btn-outline" onClick={() => void run(true)} disabled={!!busy || !importPick.size}>{busy === 'check' ? 'Checking…' : 'Check file'}</button>
                    <button type="button" className="coa-btn-primary" onClick={() => void run(false)} disabled={!!busy || !importPick.size}>{busy === 'import' ? 'Importing…' : 'Import'}</button>
                  </div>
                </div>
              )}
              {problem && <Problems message={problem.message} details={problem.details}/>}
              {result && <p className="tcf-ok"><CheckCircle2 size={13}/> Imported — {summaryText(result)}.</p>}
            </div>
          )}
        </div>
        <div className="coa-modal-footer">
          <button className="coa-btn-outline" onClick={onClose} disabled={!!busy}>Close</button>
        </div>
      </div>
    </div>
  )
}
