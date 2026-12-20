/**
 * File formats for the tenant config / data-file Import & Export: JSON (the native format),
 * Excel (.xlsx — one sheet per section) and CSV (one section per file).
 *
 * Everything converts to and from the JSON shape the server checks (server/lib/tenantConfig.ts),
 * so the server only ever sees JSON. Tabular layouts:
 *   lists (customers, products, …)  header row of field names, one row per record
 *   company                         field | value
 *   templates                       template | field | value
 * A blank cell is left out of the row, so on import that field keeps its current value.
 */
import type ExcelNS from 'exceljs'

export type FileFormat = 'json' | 'xlsx' | 'csv'

export const FORMATS: { key: FileFormat; label: string; ext: string }[] = [
  { key: 'xlsx', label: 'Excel (.xlsx)', ext: 'xlsx' },
  { key: 'csv', label: 'CSV', ext: 'csv' },
  { key: 'json', label: 'JSON', ext: 'json' },
]

/** For <input type="file" accept> */
export const IMPORT_ACCEPT = '.json,.xlsx,.csv,.tsv,.txt,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function formatOf(fileName: string): FileFormat | null {
  const ext = fileName.toLowerCase().split('.').pop()
  if (ext === 'json') return 'json'
  if (ext === 'xlsx') return 'xlsx'
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return 'csv'
  return null
}

/** Section key → label, e.g. customerGroups → 'Customer groups' */
export type SectionLabels = readonly (readonly [string, string])[]

/** Columns in their usual order — written first (and used for an empty section's header row) */
const COLUMNS: Record<string, string[]> = {
  branches: ['code', 'name', 'currency', 'status', 'main'],
  users: ['name', 'email', 'role', 'branch', 'status'],
  customerGroups: ['name', 'type', 'paymentTerms', 'creditLimit', 'minPurchaseValue', 'color', 'description'],
  customers: ['code', 'name', 'group', 'contact', 'email', 'phone', 'address', 'gstNo', 'paymentTerms', 'creditLimit', 'status'],
  vendorGroups: ['name', 'type', 'paymentTerms', 'creditLimit', 'minPurchaseValue', 'color', 'description'],
  vendors: ['code', 'name', 'group', 'contact', 'email', 'phone', 'address', 'gstNo', 'paymentTerms', 'status'],
  productCategories: ['name', 'color'],
  products: ['code', 'name', 'type', 'category', 'unit', 'hsn', 'taxPct', 'sellingPrice', 'purchasePrice', 'reorderLevel', 'description', 'status', 'openingStock'],
}
/** Fields that are true / false in the JSON */
const BOOLEAN_FIELDS = new Set(['main'])

export type Cell = string | number | boolean | null
type Table = Cell[][]

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// ── JSON ⇄ tables ─────────────────────────────────────────────────────────────

const cellOut = (v: unknown): Cell =>
  v === undefined || v === null ? null : typeof v === 'object' ? JSON.stringify(v) : (v as Cell)

/** One section of the JSON as a table (header row first) */
function sectionToTable(key: string, value: unknown): Table {
  if (key === 'company') {
    const c = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
    return [['field', 'value'], ...Object.entries(c).map(([k, v]) => [k, cellOut(v)])]
  }
  if (key === 'templates') {
    const rows: Table = [['template', 'field', 'value']]
    for (const [type, fields] of Object.entries((value && typeof value === 'object' ? value : {}) as Record<string, unknown>))
      for (const [f, v] of Object.entries((fields && typeof fields === 'object' ? fields : {}) as Record<string, unknown>)) rows.push([type, f, cellOut(v)])
    return rows
  }
  const list = (Array.isArray(value) ? value : []) as Record<string, unknown>[]
  const cols = [...(COLUMNS[key] ?? [])]
  for (const r of list) for (const k of Object.keys(r ?? {})) if (!cols.includes(k)) cols.push(k)
  return [cols, ...list.map(r => cols.map(c => cellOut(r?.[c])))]
}

/** A cell read back from a file: blank → undefined, 'TRUE' → true where the field is true / false */
function cellIn(field: string, v: Cell, anyBoolean = false): unknown {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'string') {
    let s = v.trim()
    if (!s) return undefined
    if (/^'[=+\-@]/.test(s)) s = s.slice(1)   // undo the CSV formula guard
    if ((anyBoolean || BOOLEAN_FIELDS.has(field)) && /^(true|false)$/i.test(s)) return s.toLowerCase() === 'true'
    return s
  }
  return v
}

/** A table read from a file back into the JSON for that section */
function tableToSection(key: string, table: Table): unknown {
  const rows = table.filter(r => r.some(c => c !== null && String(c).trim() !== ''))
  if (!rows.length) return key === 'company' || key === 'templates' ? {} : []
  const header = rows[0].map(h => String(h ?? '').trim())
  const body = rows.slice(1)
  if (key === 'company') {
    const out: Record<string, unknown> = {}
    for (const [f, v] of body) { const k = String(f ?? '').trim(); const val = cellIn(k, v ?? null); if (k && val !== undefined) out[k] = val }
    return out
  }
  if (key === 'templates') {
    const out: Record<string, Record<string, unknown>> = {}
    for (const [t, f, v] of body) {
      const type = String(t ?? '').trim(), field = String(f ?? '').trim()
      if (!type || !field) continue
      const val = cellIn(field, v ?? null, true)
      out[type] ??= {}
      out[type][field] = val ?? ''
    }
    return out
  }
  return body.map(r => {
    const o: Record<string, unknown> = {}
    header.forEach((h, i) => { if (!h) return; const val = cellIn(h, r[i] ?? null); if (val !== undefined) o[h] = val })
    return o
  })
}

/** Which section a sheet / file name means — by key or label, the longest match wins */
function sectionByName(name: string, labels: SectionLabels, only?: readonly string[]): string | null {
  const n = norm(name)
  const hits = labels.filter(([k]) => !only || only.includes(k))
    .flatMap(([k, l]) => [[k, norm(k)], [k, norm(l)]] as const)
    .filter(([, s]) => n === s || n.includes(s))
    .sort((a, b) => b[1].length - a[1].length)
  return hits[0]?.[0] ?? null
}

/** Which section a CSV holds, from its header row — the one sharing the most column names */
function sectionByHeader(header: Cell[], only: readonly string[]): string | null {
  const h = new Set(header.map(c => String(c ?? '').trim()))
  if (h.has('template') && h.has('field') && only.includes('templates')) return 'templates'
  if (h.has('field') && h.has('value') && only.includes('company')) return 'company'
  let best: string | null = null, score = 0
  for (const k of only) {
    const cols = COLUMNS[k] ?? []
    const s = cols.filter(c => h.has(c)).length / Math.max(cols.length, 1)
    if (s > score) { best = k; score = s }
  }
  return score >= 0.3 ? best : null
}

// ── CSV ───────────────────────────────────────────────────────────────────────

function csvField(v: Cell, sep: string): string {
  if (v === null) return ''
  let s = String(v)
  // Guard against spreadsheet formula injection; undone on import
  if (typeof v === 'string' && /^[=@\t\r]|^[+-][^\d\s.]/.test(s)) s = `'${s}`
  return /["\r\n]|^\s|\s$/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s
}

const BOM = String.fromCharCode(0xfeff)
export const toCsv = (t: Table) => BOM + t.map(r => r.map(c => csvField(c, ',')).join(',')).join('\r\n') + '\r\n'

/** Parses CSV (comma, semicolon or tab — whichever the header row uses) */
export function parseCsv(text: string): Table {
  if (text.startsWith(BOM)) text = text.slice(1)
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  const sep = [',', ';', '\t'].map(s => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: Table = []
  let row: Cell[] = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === sep) { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += ch
  }
  if (quoted) throw new Error('The CSV has an unclosed quote (").')
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

// ── Excel ─────────────────────────────────────────────────────────────────────

const loadExcel = async () => {
  const mod = await import('exceljs')
  return ((mod as unknown as { default?: typeof ExcelNS }).default ?? mod) as typeof ExcelNS
}

/** An exceljs cell value as a plain value (hyperlinks, rich text and formulas give their text / result) */
function excelCell(v: unknown): Cell {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  const o = v as { text?: unknown; richText?: { text: string }[]; result?: unknown; error?: string }
  if (o.richText) return o.richText.map(r => r.text).join('')
  if (o.text !== undefined) return excelCell(o.text)
  if ('result' in o) return excelCell(o.result)
  return null
}

export async function toXlsx(data: Record<string, unknown>, sections: string[], labels: SectionLabels): Promise<Blob> {
  const Excel = await loadExcel()
  const wb = new Excel.Workbook()
  wb.creator = 'BOSS Cloud'
  for (const key of sections) {
    const table = sectionToTable(key, data[key])
    const name = (labels.find(([k]) => k === key)?.[1] ?? key).slice(0, 31)
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    for (const r of table) ws.addRow(r)
    ws.getRow(1).font = { bold: true }
    table[0].forEach((_, i) => {
      const width = Math.max(...table.map(r => String(r[i] ?? '').length))
      ws.getColumn(i + 1).width = Math.min(Math.max(width + 2, 10), 60)
    })
  }
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

async function readXlsx(file: File, labels: SectionLabels): Promise<Record<string, unknown>> {
  const Excel = await loadExcel()
  const wb = new Excel.Workbook()
  try { await wb.xlsx.load(await file.arrayBuffer()) } catch { throw new Error('This is not a valid Excel (.xlsx) file.') }
  const data: Record<string, unknown> = {}
  const unknownSheets: string[] = []
  wb.eachSheet(ws => {
    const key = labels.find(([k, l]) => norm(ws.name) === norm(k) || norm(ws.name) === norm(l))?.[0]
    if (!key) {
      if (ws.actualRowCount) unknownSheets.push(ws.name)
      return
    }
    const table: Table = []
    ws.eachRow({ includeEmpty: false }, row => {
      const cells: Cell[] = []
      row.eachCell({ includeEmpty: true }, (cell, col) => { cells[col - 1] = excelCell(cell.value) })
      table.push(Array.from(cells, c => c ?? null))
    })
    data[key] = tableToSection(key, table)
  })
  if (!Object.keys(data).length) {
    throw new Error(`No sheet in this workbook is named after a section (${labels.map(([, l]) => l).join(', ')})${unknownSheets.length ? ` — found ${unknownSheets.join(', ')}` : ''}.`)
  }
  return data
}

// ── Public: save and read ─────────────────────────────────────────────────────

const download = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Saves exported data in the chosen format. `base` is the file name without extension.
 * CSV holds one section per file, so several sections download as several files.
 */
export async function saveDataFile(data: Record<string, unknown>, base: string, format: FileFormat, sections: string[], labels: SectionLabels) {
  const present = sections.filter(k => data[k] !== undefined)
  if (format === 'json') { download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${base}.json`); return }
  if (format === 'xlsx') { download(await toXlsx(data, present, labels), `${base}.xlsx`); return }
  for (const [i, key] of present.entries()) {
    if (i) await new Promise(r => setTimeout(r, 300))   // browsers drop downloads started in the same instant
    const name = present.length === 1 ? base : `${base}-${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`
    download(new Blob([toCsv(sectionToTable(key, data[key]))], { type: 'text/csv;charset=utf-8' }), `${name}.csv`)
  }
}

/** Saves a plain table (header row first) as one Excel sheet or a CSV file — e.g. a filtered list */
export async function saveTable(table: Cell[][], base: string, format: 'xlsx' | 'csv', sheet = 'Data') {
  if (format === 'csv') { download(new Blob([toCsv(table)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`); return }
  await saveWorkbook([{ name: sheet, table }], base)
}

/** Saves several tables (header row first) as the sheets of one Excel file — e.g. a GST return's sections */
export async function saveWorkbook(sheets: { name: string; table: Cell[][] }[], base: string) {
  const Excel = await loadExcel()
  const wb = new Excel.Workbook()
  wb.creator = 'BOSS Cloud'
  for (const { name, table } of sheets) {
    const ws = wb.addWorksheet(name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] })
    for (const r of table) ws.addRow(r)
    ws.getRow(1).font = { bold: true }
    if (table[0]) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table[0].length } }
    table[0]?.forEach((_, i) => {
      const width = Math.max(...table.slice(0, 500).map(r => String(r[i] ?? '').length))
      ws.getColumn(i + 1).width = Math.min(Math.max(width + 2, 10), 60)
    })
  }
  const buf = await wb.xlsx.writeBuffer()
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${base}.xlsx`)
}

/** Saves data as a .json file (e.g. a return for the GST portal) */
export function saveJson(data: unknown, filename: string) {
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), filename)
}

export type ReadResult = {
  data: Record<string, unknown>
  /** A CSV: its rows, the section it was read as, and the sections it could be */
  csv?: { table: Table; section: string; options: string[] }
}

/**
 * Reads a JSON, Excel or CSV file into the JSON shape. `sections` limits which sections a CSV can be
 * (it is matched by file name, else by its columns).
 */
export async function readDataFile(file: File, labels: SectionLabels, sections: readonly string[]): Promise<ReadResult> {
  const format = formatOf(file.name)
  if (!format) throw new Error('Choose a .xlsx, .csv or .json file.')
  if (format === 'json') {
    let data: unknown
    try { data = JSON.parse(await file.text()) } catch { throw new Error('This file is not valid JSON.') }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The file must contain one JSON object.')
    return { data: data as Record<string, unknown> }
  }
  if (format === 'xlsx') return { data: await readXlsx(file, labels) }
  const table = parseCsv(await file.text())
  if (!table.length) throw new Error('This CSV file is empty.')
  const options = [...sections]
  const section = sectionByName(file.name.replace(/\.[^.]+$/, ''), labels, options) ?? sectionByHeader(table[0], options) ?? options[options.length - 1]
  return { data: { [section]: tableToSection(section, table) }, csv: { table, section, options } }
}

/** Re-reads a CSV as another section (when the guess from its name / columns was wrong) */
export const csvAsSection = (table: Table, section: string) => ({ [section]: tableToSection(section, table) })
