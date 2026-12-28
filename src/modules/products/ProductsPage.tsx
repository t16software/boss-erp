import { Fragment, useState, useMemo, useEffect, useRef } from 'react'
import { Plus, Search, Pencil, Trash2, ChevronLeft, ChevronRight, X, Package, Tag, Maximize2, Minimize2, ArrowLeft, RotateCcw, CalendarDays, Clock, Download, Upload, AlertCircle, CheckCircle2, ArrowRightLeft, Barcode } from 'lucide-react'
import type { Product, ProductCategory, ProductType, StockMovement } from '../../types'
import StockLedger from '../shared/StockLedger'
import type { GstRate } from '../../types'
import * as ProductService from '../../services/product.service'
import { api } from '../../services/api'
import { nextInSeries } from '../../services/autoCode'
import { logActivity, buildSummary, buildDiff } from '../../services/activity-log'
import ActivityLogViewer from '../shared/ActivityLogViewer'
import { useTableSort, applySortFilter, SortTh, usePageSize, RowsSelect } from '../shared/tableUtils'
import DataFileButton from '../shared/DataFileDialog'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import DeletedRecords, { ShowDeletedToggle } from '../shared/DeletedRecords'
import BranchTag, { branchOf } from '../shared/BranchTag'
import { fromMax, clampFrom, clampTo, localToday } from '../../services/dates'
import { csvRow } from '../../services/csv'
import ColumnPicker, { useColumns } from '../shared/ColumnPicker'
import { failed, type SyncResult } from '../../services/syncResult'
import { RecordInternalNotes } from '../shared/InternalNotes'
import { binLabel } from '../../services/binStock'
import { qtyProps } from '../../services/units'
import { UnitSelect } from '../shared/UnitSelect'


const PRODUCT_TYPES: ProductType[] = ['Goods', 'Service', 'Raw Material', 'Finished Goods']
const PRESET_COLORS = ['#3b82f6','#8b5cf6','#f59e0b','#10b981','#ef4444','#6366f1','#f97316','#0ea5e9','#009970','#ec4899']
const INR = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2 })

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

type FormDraft = Omit<Product, 'id' | 'deletedAt'>
const EMPTY_FORM: FormDraft = {
  code: '', name: '', type: 'Goods', categoryId: null, unit: 'Nos',
  purchasePrice: 0, sellingPrice: 0, taxPct: 18, hsn: '',
  stockQty: 0, reorderLevel: 0, description: '',
  status: 'Active', tenantId: 0, binId: null,
}

type Props = {
  products: Product[]
  categories: ProductCategory[]
  onUpdate: (products: Product[]) => void | Promise<SyncResult>
  onUpdateCategories: (categories: ProductCategory[]) => void | Promise<SyncResult>
  /** Re-read the live lists from the server (after a restore) */
  onReload?: () => void
  onReloadCategories?: () => void
  canWrite: boolean
  /** Admins can import the JSON file (everyone can export) */
  canImport?: boolean
  /** Admins: select several products / categories (or all) and delete them together */
  canBulkDelete?: boolean
  tenantId: number
  onError: (msg: string) => void
  onSuccess: (msg: string) => void
  activeTab?: 'products' | 'category'
  onTabChange?: (tab: string) => void
  gstRates?: GstRate[]
  /** Stock movements (Inventory) — shown as the product's stock ledger in its view. Omitted without inventory access. */
  movements?: StockMovement[]
  /** Open the product's stock detail on the Inventory page */
  onOpenInventory?: (productId: number) => void
}

export default function ProductsPage({
  products, categories, onUpdate, onUpdateCategories, onReload, onReloadCategories,
  canWrite, canImport = false, canBulkDelete = false, tenantId, onError, onSuccess, activeTab: activeTabProp, onTabChange, gstRates,
  movements, onOpenInventory,
}: Props) {
  const [pageSize, setPageSize] = usePageSize()
  const [activeTab, setActiveTabInternal] = useState<'products' | 'category'>(activeTabProp ?? 'products')
  const setActiveTab = (t: 'products' | 'category') => { setActiveTabInternal(t); onTabChange?.(t) }
  useEffect(() => { if (activeTabProp) setActiveTabInternal(activeTabProp) }, [activeTabProp])

  // ── Products tab state ───────────────────────────────────────────────────
  const [search, setSearch]               = useState('')
  const [typeFilter, setTypeFilter]       = useState<ProductType | 'All'>('All')
  const [catFilter, setCatFilter]         = useState<number | 'All'>('All')
  const [statusFilter, setStatusFilter]   = useState<Product['status'] | 'All'>('All')
  const [page, setPage]                   = useState(1)
  const [showForm, setShowForm]           = useState(false)
  const [formFullPage, setFormFullPage]   = useState(false)
  const [editId, setEditId]               = useState<number | null>(null)
  const [form, setForm]                   = useState<FormDraft>({ ...EMPTY_FORM, tenantId })
  const fe = useFieldErrors(form)
  const [showDetail, setShowDetail]       = useState<Product | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Product | null>(null)
  const [showDeleted, setShowDeleted]     = useState(false)
  const [showDeletedCats, setShowDeletedCats] = useState(false)
  const [deletedProds, setDeletedProds]   = useState<Product[]>([])
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo,   setDateTo]   = useState('')
  const [logDoc,   setLogDoc]   = useState<Product | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const [importResult, setImportResult] = useState<{ ok: number; errors: string[] } | null>(null)

  // ── Category tab state ───────────────────────────────────────────────────
  const [catSearch, setCatSearch]               = useState('')
  const [catPage, setCatPage]                   = useState(1)
  const [showCatForm, setShowCatForm]           = useState(false)
  const [catFormFullPage, setCatFormFullPage]   = useState(false)
  const [catForm, setCatForm]                   = useState({ name: '', color: PRESET_COLORS[0] })
  const catFe = useFieldErrors(catForm)
  const [editCatId, setEditCatId]               = useState<number | null>(null)
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<ProductCategory | null>(null)

  // ── Bulk delete (Admins) ─────────────────────────────────────────────────
  const [selProds, setSelProds] = useState<Set<number>>(new Set())
  const [selCats, setSelCats]   = useState<Set<number>>(new Set())
  const [bulk, setBulk] = useState<{ kind: 'products' | 'categories'; all: boolean; ids: number[] } | null>(null)
  const [bulkAlso, setBulkAlso] = useState(false)
  const [bulkTyped, setBulkTyped] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)

  useEffect(() => { setPage(1); setSelProds(new Set()) }, [search, typeFilter, catFilter, statusFilter, showDeleted, dateFrom, dateTo])
  useEffect(() => { setCatPage(1); setSelCats(new Set()) }, [catSearch])

  useEffect(() => {
    if (showDeleted) {
      api.get<Product[]>('/products?deleted=true')
        .then(data => setDeletedProds(data.filter(p => p.tenantId === tenantId)))
        .catch(() => setDeletedProds([]))
    }
  }, [showDeleted, tenantId])

  const tenantedProds = useMemo(() => ProductService.listProducts(products, tenantId), [products, tenantId])
  const tenantedCats  = useMemo(() => ProductService.listCategories(categories, tenantId), [categories, tenantId])
  const catById       = useMemo(() => Object.fromEntries(tenantedCats.map(c => [c.id, c])), [tenantedCats])

  const sourceList = showDeleted ? deletedProds : tenantedProds

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return sourceList.filter(p =>
      (typeFilter === 'All'   || p.type === typeFilter) &&
      (catFilter  === 'All'   || p.categoryId === catFilter) &&
      (statusFilter === 'All' || p.status === statusFilter) &&
      (!dateFrom || !p.createdAt || p.createdAt >= dateFrom) &&
      (!dateTo   || !p.createdAt || p.createdAt <= dateTo + 'T23:59:59') &&
      (q === '' || p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.hsn.toLowerCase().includes(q))
    ).sort((a, b) => a.code.localeCompare(b.code))
  }, [sourceList, search, typeFilter, catFilter, statusFilter, dateFrom, dateTo])

  // Columns the user shows (Columns button) — Code · Name always
  const cols = useColumns('products', [
    { key: 'name', label: 'Code · Name', locked: true }, { key: 'type', label: 'Type' }, { key: 'category', label: 'Category' },
    { key: 'unit', label: 'Unit' }, { key: 'purchase', label: 'Purchase ₹' }, { key: 'selling', label: 'Selling ₹' },
    { key: 'gst', label: 'GST' }, { key: 'hsn', label: 'HSN' }, { key: 'stock', label: 'Stock' }, { key: 'status', label: 'Status' },
    // More, off until chosen
    { key: 'priceInclGst', label: 'Selling incl. GST ₹', hidden: true }, { key: 'margin', label: 'Margin', hidden: true },
    { key: 'reorder', label: 'Reorder level', hidden: true }, { key: 'stockValue', label: 'Stock value ₹', hidden: true },
    { key: 'description', label: 'Description', hidden: true }, { key: 'branch', label: 'Branch', hidden: true },
    { key: 'added', label: 'Added on', hidden: true },
  ])
  const { sort: prodSort, onSort: onProdSort } = useTableSort<'code' | 'name' | 'type' | 'purchasePrice' | 'sellingPrice' | 'taxPct' | 'stockQty' | 'status'>('code', 'asc')
  const sorted = useMemo(() => applySortFilter(filtered, prodSort, (a, b) => a.code.localeCompare(b.code)), [filtered, prodSort])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const paged = sorted.slice((page - 1) * pageSize, page * pageSize)

  const filteredCats = useMemo(() => {
    const q = catSearch.toLowerCase()
    return tenantedCats.filter(c => !q || c.name.toLowerCase().includes(q))
  }, [tenantedCats, catSearch])

  const { sort: catSort, onSort: onCatSort } = useTableSort<'name' | 'count' | 'active' | 'stockQty' | 'stockValue'>('name', 'asc')
  /** Each category's products, active ones, stock on hand and its value (at purchase price) */
  const catsWithCount = useMemo(() =>
    filteredCats.map(c => {
      const items = tenantedProds.filter(p => p.categoryId === c.id)
      const goods = items.filter(p => p.type !== 'Service')
      return {
        ...c, count: items.length, active: items.filter(p => p.status === 'Active').length,
        stockQty: goods.reduce((n, p) => n + (Number(p.stockQty) || 0), 0),
        stockValue: goods.reduce((n, p) => n + (Number(p.stockQty) || 0) * (Number(p.purchasePrice) || 0), 0),
      }
    }),
  [filteredCats, tenantedProds])
  const uncategorised = useMemo(() => tenantedProds.filter(p => p.categoryId == null || !catById[p.categoryId]).length, [tenantedProds, catById])
  const showCatProducts = (id: number) => { setActiveTab('products'); setCatFilter(id); setSearch(''); setStatusFilter('All'); setTypeFilter('All'); setPage(1) }
  const sortedCats = useMemo(() => applySortFilter(catsWithCount, catSort as import('../shared/tableUtils').SortState<string>, (a, b) => a.name.localeCompare(b.name)), [catsWithCount, catSort])

  const catTotalPages = Math.max(1, Math.ceil(sortedCats.length / pageSize))
  const catPaged = sortedCats.slice((catPage - 1) * pageSize, catPage * pageSize)

  // ── Product CRUD ─────────────────────────────────────────────────────────
  // A new product starts with the next code (P001 …): at once from the list, then the server's (deleted ones count too)
  const openAdd = () => {
    const code = nextInSeries(products.map(p => p.code), 'P', 3)
    setEditId(null); setForm({ ...EMPTY_FORM, tenantId, code }); fe.reset(); setShowForm(true)
    api.get<{ code: string }>('/products/next-code').then(r => setForm(p => (p.code === code ? { ...p, code: r.code } : p))).catch(() => {})
  }
  const openEdit = (p: Product) => {
    setEditId(p.id)
    const { id: _id, deletedAt: _d, ...rest } = p as Product & { deletedAt?: string | null }
    setForm(rest)
    fe.reset()
    setShowForm(true)
    setShowDetail(null)
  }
  const closeForm = () => { setShowForm(false); setFormFullPage(false) }

  // Home bin choices: every bin with where it is (Warehouse); the main bin first
  const [binChoices, setBinChoices] = useState<{ id: number; path: string; isDefault: boolean }[]>([])
  useEffect(() => { api.get<{ id: number; path: string; isDefault: boolean }[]>('/inventory/bins/paths').then(setBinChoices).catch(() => {}) }, [])

  const handleSave = async () => {
    if (!fe.validate({
      code: !form.code.trim() && 'Code is required.',
      name: !form.name.trim() && 'Name is required.',
      purchasePrice: Number(form.purchasePrice) < 0 && 'Price cannot be negative.',
      sellingPrice:  Number(form.sellingPrice) < 0 && 'Price cannot be negative.',
    })) return
    const result = editId === null
      ? ProductService.addProduct(products, form)
      : ProductService.updateProduct(products, editId, form)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) fe.setErrors({ code: result.error })
      else onError(result.error)
      return
    }
    const res = await onUpdate(result.data)
    // Refused by the server: the form stays open with everything typed
    if (failed(res)) { if (/code/i.test(res)) fe.setErrors({ code: res }); return }
    if (editId === null) {
      const created = result.data.find(p => p.tenantId === tenantId && p.code === form.code)
      if (created) {
        void logActivity({ tenantId, docType: 'product', docId: created.id, docNo: created.code, action: 'created',
          notes: buildSummary([['Name', form.name], ['Type', form.type], ['Status', form.status]]) })
      }
    } else {
      const before = products.find(p => p.id === editId)
      void logActivity({ tenantId, docType: 'product', docId: editId, docNo: form.code, action: 'updated',
        notes: buildDiff([['Name', before?.name, form.name], ['Type', before?.type, form.type], ['Status', before?.status, form.status], ['Selling Price', before?.sellingPrice, form.sellingPrice]]) })
    }
    onSuccess(editId === null ? `Product "${form.name}" added` : `Product "${form.name}" updated`)
    closeForm()
  }

  const handleDelete = (p: Product) => {
    onUpdate(ProductService.deleteProduct(products, p.id))
    void logActivity({ tenantId, docType: 'product', docId: p.id, docNo: p.code, action: 'deleted',
      notes: buildSummary([['Name', p.name]]) })
    onSuccess(`"${p.name}" moved to deleted`)
    setConfirmDelete(null)
    setShowDetail(null)
  }

  const handleRestore = async (p: Product) => {
    try {
      await api.patch(`/products/${p.id}/restore`, {})
      void logActivity({ tenantId, docType: 'product', docId: p.id, docNo: p.code, action: 'restored' })
      setDeletedProds(prev => prev.filter(d => d.id !== p.id))
      onReload?.()
      onSuccess(`"${p.name}" restored`)
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Restore failed')
    }
  }

  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) => setForm(p => ({ ...p, [k]: v }))

  // ── Export CSV ──────────────────────────────────────────────────────────
  const handleExport = () => {
    const headers = ['code','name','type','category','unit','purchasePrice','sellingPrice','taxPct','hsn','stockQty','reorderLevel','status','description']
    const rows = filtered.map(p => [
      p.code, p.name, p.type,
      p.categoryId != null ? (catById[p.categoryId]?.name ?? '') : '',
      p.unit, p.purchasePrice, p.sellingPrice, p.taxPct,
      p.hsn, p.stockQty, p.reorderLevel, p.status,
      (p.description ?? '').replace(/,/g, ';'),
    ])
    const csv = [headers, ...rows].map(csvRow).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'products.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  // ── Download import template ───────────────────────────────────────────
  const handleDownloadTemplate = () => {
    const headers = ['code','name','type','category','unit','purchasePrice','sellingPrice','taxPct','hsn','stockQty','reorderLevel','status','description']
    const example = ['P001','Sample Product','Goods','','Nos','100','150','18','','0','5','Active','Sample description']
    const csv = [headers, example].map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'products_template.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  // ── Import CSV ──────────────────────────────────────────────────────────
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!importRef.current) return
    importRef.current.value = ''
    if (!file) return
    const text = await file.text()
    const [headerLine, ...dataLines] = text.trim().split('\n')
    const headers = headerLine.split(',').map(h => h.trim())
    const idx = (k: string) => headers.indexOf(k)
    const catByName = Object.fromEntries(tenantedCats.map(c => [c.name.toLowerCase(), c]))
    let ok = 0
    const errors: string[] = []
    for (let i = 0; i < dataLines.length; i++) {
      const cols = dataLines[i].split(',')
      const get = (k: string) => (cols[idx(k)] ?? '').trim()
      if (!get('code') && !get('name')) continue
      const catName = get('category').toLowerCase()
      const categoryId = catName ? (catByName[catName]?.id ?? null) : null
      const draft: FormDraft = {
        code: get('code'), name: get('name'),
        type: (get('type') || 'Goods') as ProductType,
        categoryId, unit: get('unit') || 'Nos',
        purchasePrice: Number(get('purchasePrice')) || 0,
        sellingPrice: Number(get('sellingPrice')) || 0,
        taxPct: Number(get('taxPct')) || 18,
        hsn: get('hsn'),
        stockQty: Number(get('stockQty')) || 0,
        reorderLevel: Number(get('reorderLevel')) || 0,
        status: (get('status') || 'Active') as Product['status'],
        description: get('description').replace(/;/g, ','),
        tenantId,
      }
      const result = ProductService.addProduct(products, draft)
      if (!result.ok) { errors.push(`Row ${i + 2}: ${result.error}`); continue }
      onUpdate(result.data)
      ok++
    }
    setImportResult({ ok, errors })
  }

  // ── Category CRUD ────────────────────────────────────────────────────────
  const openAddCat = () => { setEditCatId(null); setCatForm({ name: '', color: PRESET_COLORS[0] }); catFe.reset(); setShowCatForm(true) }
  const openEditCat = (c: ProductCategory) => { setEditCatId(c.id); setCatForm({ name: c.name, color: c.color }); catFe.reset(); setShowCatForm(true) }
  const closeCatForm = () => { setShowCatForm(false); setCatFormFullPage(false) }

  const handleSaveCat = async () => {
    if (!catFe.validate({ name: !catForm.name.trim() && 'Category name is required.' })) return
    const data = { ...catForm, tenantId }
    const result = editCatId === null
      ? ProductService.addCategory(categories, data)
      : ProductService.updateCategory(categories, editCatId, data)
    if (!result.ok) {
      if (/already exists/i.test(result.error)) catFe.setErrors({ name: result.error })
      else onError(result.error)
      return
    }
    const res = await onUpdateCategories(result.data)
    if (failed(res)) { if (/name|already/i.test(res)) catFe.setErrors({ name: res }); return }
    onSuccess(editCatId === null ? `Category "${catForm.name}" added` : `Category "${catForm.name}" updated`)
    closeCatForm()
  }

  const handleDeleteCat = (c: ProductCategory) => {
    // Soft delete: products keep their category link, so restoring the category brings them back
    onUpdateCategories(ProductService.deleteCategory(categories, c.id))
    onSuccess(`Category "${c.name}" deleted`)
    setConfirmDeleteCat(null)
  }

  // ── Bulk delete ──────────────────────────────────────────────────────────
  const bulkProdsOn = canBulkDelete && canWrite && !showDeleted
  const bulkCatsOn  = canBulkDelete && canWrite
  const toggleIn = (set: Set<number>, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n }
  const pageProdIds = paged.map(p => p.id)
  const allPageProds = pageProdIds.length > 0 && pageProdIds.every(id => selProds.has(id))
  const pageCatIds = catPaged.map(c => c.id)
  const allPageCats = pageCatIds.length > 0 && pageCatIds.every(id => selCats.has(id))
  const openBulk = (kind: 'products' | 'categories', all: boolean) => {
    setBulkAlso(false); setBulkTyped('')
    setBulk({ kind, all, ids: all ? [] : [...(kind === 'products' ? selProds : selCats)] })
  }
  const bulkCount = !bulk ? 0 : bulk.all ? (bulk.kind === 'products' ? tenantedProds.length : tenantedCats.length) : bulk.ids.length
  /** Products in the categories being deleted (offered to delete with them) */
  const bulkCatProducts = !bulk || bulk.kind !== 'categories' ? 0
    : tenantedProds.filter(p => p.categoryId != null && (bulk.all || bulk.ids.includes(p.categoryId))).length
  const runBulk = async () => {
    if (!bulk) return
    setBulkBusy(true)
    try {
      const target = bulk.all ? { all: true } : { ids: bulk.ids }
      const r = bulk.kind === 'products'
        ? await api.post<{ products: number; categories: number }>('/products/bulk-delete', { ...target, withCategories: bulk.all && bulkAlso })
        : await api.post<{ products: number; categories: number }>('/products/categories/bulk-delete', { ...target, withProducts: bulkAlso })
      onReload?.(); onReloadCategories?.()
      setSelProds(new Set()); setSelCats(new Set()); setBulk(null)
      const parts = [r.products ? `${r.products} product${r.products === 1 ? '' : 's'}` : '', r.categories ? `${r.categories} categor${r.categories === 1 ? 'y' : 'ies'}` : ''].filter(Boolean)
      onSuccess(parts.length ? `Deleted ${parts.join(' and ')} — restore from Show Deleted if needed.` : 'Nothing to delete.')
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not delete.')
    } finally { setBulkBusy(false) }
  }

  return (
    <div className="module-card">

      {/* ── Products tab ─────────────────────────────────────────────────── */}
      {activeTab === 'products' && (<>
      {tenantedProds.length === 0 && !showDeleted && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Package size={28} style={{ color: '#16a34a' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No products yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Add your first product to get started</div>
          </div>
          {canWrite && (
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="coa-btn-primary" onClick={openAdd} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Product</button>
              <button className="coa-btn-secondary" onClick={() => importRef.current?.click()} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Upload size={14}/> Import CSV</button>
              <button className="coa-btn-secondary" onClick={handleDownloadTemplate} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Download size={14}/> Download Template</button>
              <DataFileButton title="Products" sections={['productCategories', 'products']} canImport={canImport && canWrite}
                onImported={() => { onReload?.(); onReloadCategories?.() }} onSuccess={onSuccess} onError={onError}/>
              <input ref={importRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={handleImportFile}/>
            </div>
          )}
          {/* The list toolbar (with its Show Deleted toggle) is hidden while there are no active products */}
          <button className="coa-btn-outline" onClick={() => setShowDeleted(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Trash2 size={14}/> Show Deleted Products</button>
        </div>
      )}
      {(tenantedProds.length > 0 || showDeleted) && (<>
      {/* Summary strip */}
      <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#1e293b' }}>{tenantedProds.length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> total</span></span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#16a34a' }}>{tenantedProds.filter(p => p.status === 'Active').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> active</span></span>
        <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
        <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#6b7280' }}>{tenantedProds.filter(p => p.status === 'Inactive').length}</strong><span style={{ color: '#6b7280', fontWeight: 400 }}> inactive</span></span>
        {PRODUCT_TYPES.map(t => (
          <Fragment key={t}><span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span key={t} style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
            <strong style={{ color: '#1e293b' }}>{tenantedProds.filter(p => p.type === t).length}</strong>
            <span style={{ color: '#6b7280', fontWeight: 400 }}> {t}</span>
          </span></Fragment>
        ))}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.3rem', flexShrink: 0 }}>
          <button className="coa-btn-secondary" style={{ padding: '2px 10px', fontSize: '0.78rem', minHeight: 'unset', borderRadius: 6 }} onClick={handleExport} title="Export visible products as CSV"><Download size={12}/> Export</button>
          {canWrite && !showDeleted && (
            <>
              <button className="coa-btn-secondary" style={{ padding: '2px 10px', fontSize: '0.78rem', minHeight: 'unset', borderRadius: 6 }} onClick={() => importRef.current?.click()} title="Import products from CSV"><Upload size={12}/> Import</button>
              <input ref={importRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={handleImportFile}/>
            </>
          )}
        </div>
      </div>
        <div className="coa-toolbar">
          <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
            <Search size={14} className="coa-search-icon"/>
            <input maxLength={100} className="coa-search" placeholder="Search code, name, HSN…" value={search}
              onChange={e => { setSearch(e.target.value); setPage(1) }}/>
          </div>
          <select className="coa-filter-select" value={typeFilter} onChange={e => { setTypeFilter(e.target.value as typeof typeFilter); setPage(1) }}>
            <option value="All">All Types</option>
            {PRODUCT_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
          <select className="coa-filter-select"
            value={catFilter === 'All' ? 'All' : String(catFilter)}
            onChange={e => { setCatFilter(e.target.value === 'All' ? 'All' : Number(e.target.value)); setPage(1) }}>
            <option value="All">All Categories</option>
            {tenantedCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="coa-filter-select" value={statusFilter} onChange={e => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1) }}>
            <option value="All">All Status</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          <div className="coa-date-range">
            <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
            <input max={fromMax(dateTo)} type="date" className="coa-date-range-input" value={dateFrom}
              onChange={e => { setDateFrom(clampFrom(e.target.value, dateTo)); setPage(1) }} title="From date"/>
            <span className="coa-date-range-sep">–</span>
            <input min={dateFrom || undefined} max={localToday()} type="date" className="coa-date-range-input" value={dateTo}
              onChange={e => { setDateTo(clampTo(e.target.value, dateFrom)); setPage(1) }} title="To date"/>
            {(dateFrom || dateTo) && (
              <button className="coa-date-range-clear" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }} title="Clear">
                <X size={11}/>
              </button>
            )}
          </div>
          <ColumnPicker {...cols}/>
          <button
            className="coa-btn-outline"
            style={{ flexShrink: 0, ...(showDeleted ? { color: '#dc2626', borderColor: '#fca5a5', background: '#fef2f2' } : {}) }}
            onClick={() => { setShowDeleted(v => !v); setPage(1) }}
            title={showDeleted ? 'Showing deleted records' : 'Show deleted records'}
          >
            <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
          </button>
          {!showDeleted && <DataFileButton title="Products" sections={['productCategories', 'products']} canImport={canImport && canWrite}
            onImported={() => { onReload?.(); onReloadCategories?.() }} onSuccess={onSuccess} onError={onError}/>}
          {bulkProdsOn && tenantedProds.length > 0 && (
            <button className="coa-btn-outline prod-bulk-all" style={{ flexShrink: 0 }} onClick={() => openBulk('products', true)} title="Delete every product (Admins)"><Trash2 size={13}/> Delete all</button>
          )}
          {canWrite && !showDeleted && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}><Plus size={14}/> Add Product</button>}
        </div>

        {bulkProdsOn && selProds.size > 0 && (
          <div className="prod-bulk-bar" role="status">
            <span><strong>{selProds.size}</strong> selected</span>
            {selProds.size < sorted.length && (
              <button type="button" className="prod-bulk-link" onClick={() => setSelProds(new Set(sorted.map(p => p.id)))}>Select all {sorted.length} matching</button>
            )}
            <button type="button" className="prod-bulk-link" onClick={() => setSelProds(new Set())}>Clear</button>
            <button type="button" className="coa-btn-danger prod-bulk-del" onClick={() => openBulk('products', false)}><Trash2 size={13}/> Delete selected</button>
          </div>
        )}

        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead>
              <tr>
                {bulkProdsOn && (
                  <th className="prod-check-col">
                    <input type="checkbox" className="prod-check" aria-label="Select all on this page" checked={allPageProds}
                      ref={el => { if (el) el.indeterminate = !allPageProds && pageProdIds.some(id => selProds.has(id)) }}
                      onChange={() => setSelProds(prev => { const n = new Set(prev); for (const id of pageProdIds) { if (allPageProds) n.delete(id); else n.add(id) } return n })}/>
                  </th>
                )}
                <SortTh col="name"          label="Code · Name"  sort={prodSort} onSort={onProdSort} style={{ width: '24%' }}/>
                {cols.show('type')     && <SortTh col="type"          label="Type"          sort={prodSort} onSort={onProdSort} style={{ width: '10%' }}/>}
                {cols.show('category') && <th style={{ width: '12%' }}>Category</th>}
                {cols.show('unit')     && <th style={{ width: '6%' }}>Unit</th>}
                {cols.show('purchase') && <SortTh col="purchasePrice" label="Purchase ₹"    sort={prodSort} onSort={onProdSort} style={{ width: '9%' }} align="right"/>}
                {cols.show('selling')  && <SortTh col="sellingPrice"  label="Selling ₹"     sort={prodSort} onSort={onProdSort} style={{ width: '9%' }} align="right"/>}
                {cols.show('gst')      && <SortTh col="taxPct"        label="GST"           sort={prodSort} onSort={onProdSort} style={{ width: '5%' }} align="right"/>}
                {cols.show('hsn')      && <th style={{ width: '7%' }}>HSN</th>}
                {cols.show('stock')    && <SortTh col="stockQty"      label="Stock"         sort={prodSort} onSort={onProdSort} style={{ width: '7%' }} align="right"/>}
                {cols.show('status')   && <SortTh col="status"        label="Status"        sort={prodSort} onSort={onProdSort} style={{ width: '7%' }} align="center"/>}
                {cols.show('priceInclGst') && <th style={{ textAlign: 'right' }}>Selling incl. GST ₹</th>}
                {cols.show('margin')       && <th style={{ textAlign: 'right' }}>Margin</th>}
                {cols.show('reorder')      && <th style={{ textAlign: 'right' }}>Reorder level</th>}
                {cols.show('stockValue')   && <th style={{ textAlign: 'right' }}>Stock value ₹</th>}
                {cols.show('description')  && <th>Description</th>}
                {cols.show('branch')       && <th>Branch</th>}
                {cols.show('added')        && <th>Added on</th>}
                {canWrite && <th style={{ width: '8%', textAlign: 'center' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {paged.length === 0 && (
                <tr><td colSpan={cols.count + (canWrite ? 1 : 0) + (bulkProdsOn ? 1 : 0)} className="coa-empty-row">
                  {showDeleted ? 'No deleted products.' : 'No products found. Click "Add Product" to create one.'}
                </td></tr>
              )}
              {paged.map(p => {
                const isDeleted = !!p.deletedAt
                const cat = p.categoryId != null ? catById[p.categoryId] : null
                return (
                  <tr key={p.id}
                    style={{ cursor: isDeleted ? 'default' : 'pointer', opacity: isDeleted ? 0.65 : 1, background: isDeleted ? '#fff5f5' : undefined }}
                    onClick={() => !isDeleted && setShowDetail(p)}
                    className={selProds.has(p.id) ? 'prod-row-selected' : undefined}
                  >
                    {bulkProdsOn && (
                      <td className="prod-check-col" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" className="prod-check" aria-label={`Select ${p.name}`} checked={selProds.has(p.id)} onChange={() => setSelProds(prev => toggleIn(prev, p.id))}/>
                      </td>
                    )}
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span className="coa-code" style={{ fontSize: '0.72rem', textDecoration: isDeleted ? 'line-through' : undefined }}>{p.code}</span><BranchTag code={branchOf(p)}/>
                          {isDeleted && <span style={{ fontSize: '0.65rem', background: '#fef2f2', color: '#dc2626', borderRadius: 999, padding: '0 5px', fontWeight: 700, border: '1px solid #fca5a5' }}>Deleted</span>}
                        </div>
                        <span style={{ fontSize: '0.82rem', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220 }}>{p.name}</span>
                      </div>
                    </td>
                    {cols.show('type') && <td><span className="prod-type-badge">{p.type}</span></td>}
                    {cols.show('category') && <td>
                      {cat
                        ? <span className="prod-cat-badge" style={{ background: cat.color + '1a', color: cat.color }}>
                            <span className="prod-cat-badge-dot" style={{ background: cat.color }}/>{cat.name}
                          </span>
                        : <span style={{ color: '#94a3b8', fontSize: '0.76rem' }}>—</span>
                      }
                    </td>}
                    {cols.show('unit')     && <td style={{ fontSize: '0.79rem', color: '#475569' }}>{p.unit}</td>}
                    {cols.show('purchase') && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }}>₹{INR(p.purchasePrice)}</td>}
                    {cols.show('selling')  && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }}>₹{INR(p.sellingPrice)}</td>}
                    {cols.show('gst')      && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }}>{p.taxPct}%</td>}
                    {cols.show('hsn')      && <td style={{ fontSize: '0.79rem', color: '#475569' }}>{p.hsn || '—'}</td>}
                    {cols.show('stock')    && <td style={{ textAlign: 'right', fontSize: '0.79rem' }}>
                      <span style={{ color: p.stockQty <= p.reorderLevel && p.type !== 'Service' ? '#ef4444' : '#475569' }}>
                        {p.type === 'Service' ? '—' : p.stockQty.toLocaleString('en-IN')}
                      </span>
                    </td>}
                    {cols.show('status') && <td style={{ textAlign: 'center' }}>
                      <span className={`badge ${p.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{p.status}</span>
                    </td>}
                    {cols.show('priceInclGst') && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }}>₹{INR(p.sellingPrice * (1 + (Number(p.taxPct) || 0) / 100))}</td>}
                    {cols.show('margin') && (() => {
                      const m = p.sellingPrice - p.purchasePrice, pct = p.sellingPrice > 0 ? (m / p.sellingPrice) * 100 : 0
                      return <td style={{ textAlign: 'right', fontSize: '0.79rem', color: m < 0 ? '#dc2626' : '#047857' }} title="Selling − purchase (% of the selling price)">
                        ₹{INR(m)} <span style={{ color: '#94a3b8' }}>· {pct.toFixed(1)}%</span>
                      </td>
                    })()}
                    {cols.show('reorder') && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }}>{p.type === 'Service' ? '—' : Number(p.reorderLevel).toLocaleString('en-IN')}</td>}
                    {cols.show('stockValue') && <td style={{ textAlign: 'right', fontSize: '0.79rem', color: '#475569' }} title="Stock × purchase price">{p.type === 'Service' ? '—' : `₹${INR(Math.max(0, p.stockQty) * p.purchasePrice)}`}</td>}
                    {cols.show('description') && <td style={{ fontSize: '0.78rem', color: '#64748b', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.description ?? ''}>{p.description || '—'}</td>}
                    {cols.show('branch') && <td style={{ fontSize: '0.78rem', color: '#475569' }}>{branchOf(p) || 'All'}</td>}
                    {cols.show('added') && <td style={{ fontSize: '0.78rem', color: '#475569', whiteSpace: 'nowrap' }}>{p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</td>}
                    {canWrite && (
                      <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                        {isDeleted ? (
                          <button className="coa-btn-edit" style={{ color: '#16a34a' }} onClick={() => handleRestore(p)} title="Restore"><RotateCcw size={13}/></button>
                        ) : (
                          <>
                            <button className="coa-btn-edit" onClick={() => openEdit(p)} title="Edit"><Pencil size={13}/></button>
                            <button className="coa-btn-edit" style={{ color: '#0f766e' }} onClick={() => window.open(`/sticker-print?product=${p.id}`, '_blank', 'noopener,noreferrer')} title="Print stickers" aria-label={`Print stickers for ${p.name}`}><Barcode size={13}/></button>
                            <button className="coa-btn-edit" style={{ color: '#7c3aed' }} onClick={() => setLogDoc(p)} title="Activity Log"><Clock size={13}/></button>
                            <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(p)} title="Delete"><Trash2 size={13}/></button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setPage(1) }}/>
          <span className="coa-pagination-info">
                Page {page} of {totalPages} · {sorted.length} product{sorted.length !== 1 ? 's' : ''}
          </span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft size={14}/></button>
            {pageNums(page, totalPages).map((n, i) =>
              n === '…'
                ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={'coa-pg-btn' + (n === page ? ' active' : '')} onClick={() => setPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
          </div>
        </div>
      </>)}
      </>)}

      {/* ── Category tab ─────────────────────────────────────────────────── */}
      {activeTab === 'category' && (<>
      {tenantedCats.length === 0 && !showDeletedCats && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', gap: '1rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Tag size={28} style={{ color: '#3b82f6' }}/>
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#1e293b', marginBottom: '0.35rem' }}>No categories yet</div>
            <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Organise your products by creating a category first</div>
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            {canWrite && <button className="coa-btn-primary" onClick={openAddCat} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}><Plus size={14}/> Add First Category</button>}
            <ShowDeletedToggle on={false} onToggle={() => setShowDeletedCats(true)} noun="categories"/>
          </div>
        </div>
      )}
      {showDeletedCats && (<>
        <div className="coa-toolbar" style={{ justifyContent: 'flex-end' }}>
          <ShowDeletedToggle on onToggle={() => setShowDeletedCats(false)} noun="categories"/>
        </div>
        <DeletedRecords<ProductCategory>
          endpoint="/products/categories" tenantId={tenantId} noun="categories" canWrite={canWrite}
          label={c => c.name}
          columns={[
            { label: 'Category Name', render: c => <span style={{ fontWeight: 600 }}>{c.name}</span> },
            { label: 'Color', render: c => <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: c.color, verticalAlign: 'middle' }}/> },
          ]}
          onRestored={() => onReloadCategories?.()}
          onSuccess={onSuccess} onError={onError}
        />
      </>)}
      {tenantedCats.length > 0 && !showDeletedCats && (<>
        {/* Summary strip — as on the Products list */}
        <div className="summary-strip" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: '0.2rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>Summary</span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#1e293b' }}>{tenantedCats.length}</strong><span style={{ color: '#6b7280' }}> categor{tenantedCats.length !== 1 ? 'ies' : 'y'}</span></span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#1e293b' }}>{tenantedProds.length - uncategorised}</strong><span style={{ color: '#6b7280' }}> products in them</span></span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: uncategorised ? '#d97706' : '#1e293b' }}>{uncategorised}</strong><span style={{ color: '#6b7280' }}> uncategorised</span></span>
          <span style={{ width: 1, height: 12, background: '#e2e8f0', flexShrink: 0 }}/>
          <span style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}><strong style={{ color: '#6b7280' }}>{catsWithCount.filter(c => !c.count).length}</strong><span style={{ color: '#6b7280' }}> empty</span></span>
        </div>
        <div className="coa-toolbar">
          <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
            <Search size={14} className="coa-search-icon"/>
            <input maxLength={100} className="coa-search" placeholder="Search categories…" value={catSearch}
              onChange={e => { setCatSearch(e.target.value); setCatPage(1) }}/>
          </div>
          <ShowDeletedToggle on={false} onToggle={() => setShowDeletedCats(true)} noun="categories"/>
          {bulkCatsOn && (
            <button className="coa-btn-outline prod-bulk-all" style={{ flexShrink: 0 }} onClick={() => openBulk('categories', true)} title="Delete every category (Admins)"><Trash2 size={13}/> Delete all</button>
          )}
          {canWrite && <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAddCat}><Plus size={14}/> Add Category</button>}
        </div>

        {bulkCatsOn && selCats.size > 0 && (
          <div className="prod-bulk-bar" role="status">
            <span><strong>{selCats.size}</strong> selected</span>
            {selCats.size < sortedCats.length && (
              <button type="button" className="prod-bulk-link" onClick={() => setSelCats(new Set(sortedCats.map(c => c.id)))}>Select all {sortedCats.length}</button>
            )}
            <button type="button" className="prod-bulk-link" onClick={() => setSelCats(new Set())}>Clear</button>
            <button type="button" className="coa-btn-danger prod-bulk-del" onClick={() => openBulk('categories', false)}><Trash2 size={13}/> Delete selected</button>
          </div>
        )}

        <div className="coa-table-wrap">
          <table className="coa-table">
            <thead>
              <tr>
                {bulkCatsOn && (
                  <th className="prod-check-col">
                    <input type="checkbox" className="prod-check" aria-label="Select all on this page" checked={allPageCats}
                      ref={el => { if (el) el.indeterminate = !allPageCats && pageCatIds.some(id => selCats.has(id)) }}
                      onChange={() => setSelCats(prev => { const n = new Set(prev); for (const id of pageCatIds) { if (allPageCats) n.delete(id); else n.add(id) } return n })}/>
                  </th>
                )}
                <SortTh col="name"       label="Category"     sort={catSort} onSort={onCatSort}/>
                <SortTh col="count"      label="Products"     sort={catSort} onSort={onCatSort} style={{ width: 110 }} align="right"/>
                <SortTh col="active"     label="Active"       sort={catSort} onSort={onCatSort} style={{ width: 100 }} align="right"/>
                <SortTh col="stockQty"   label="Stock"        sort={catSort} onSort={onCatSort} style={{ width: 110 }} align="right"/>
                <SortTh col="stockValue" label="Stock value ₹" sort={catSort} onSort={onCatSort} style={{ width: 150 }} align="right"/>
                {canWrite && <th style={{ width: 110, textAlign: 'center' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {catPaged.length === 0 && (
                <tr><td colSpan={(canWrite ? 6 : 5) + (bulkCatsOn ? 1 : 0)} className="coa-empty-row">No categories found. Click "Add Category" to create one.</td></tr>
              )}
              {catPaged.map(c => {
                const count = c.count
                return (
                  <tr key={c.id} className={`prod-catlist-row${selCats.has(c.id) ? ' prod-row-selected' : ''}`}
                    onClick={() => showCatProducts(c.id)} title={`Show the products in ${c.name}`}>
                    {bulkCatsOn && (
                      <td className="prod-check-col" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" className="prod-check" aria-label={`Select ${c.name}`} checked={selCats.has(c.id)} onChange={() => setSelCats(prev => toggleIn(prev, c.id))}/>
                      </td>
                    )}
                    <td>
                      <div className="prod-cat-name">
                        <span className="prod-cat-swatch" style={{ background: c.color }}/>
                        <span>{c.name}</span>
                      </div>
                    </td>
                    <td className="prod-cat-num">
                      {count ? <span className="prod-cat-link">{count}</span> : <span className="prod-cat-zero">0</span>}
                    </td>
                    <td className="prod-cat-num">{c.active || <span className="prod-cat-zero">0</span>}</td>
                    <td className="prod-cat-num">{c.stockQty ? c.stockQty.toLocaleString('en-IN') : <span className="prod-cat-zero">0</span>}</td>
                    <td className="prod-cat-num">{c.stockValue ? `₹${INR(c.stockValue)}` : <span className="prod-cat-zero">—</span>}</td>
                    {canWrite && (
                      <td className="coa-actions" style={{ justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                        <button className="coa-btn-edit" onClick={() => openEditCat(c)} title="Edit"><Pencil size={13}/></button>
                        <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setConfirmDeleteCat(c)} title="Delete"><Trash2 size={13}/></button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="coa-pagination">
          <RowsSelect value={pageSize} onChange={n => { setPageSize(n); setCatPage(1) }}/>
          <span className="coa-pagination-info">
                Page {catPage} of {catTotalPages} · {sortedCats.length} categor{sortedCats.length !== 1 ? 'ies' : 'y'}
          </span>
          <div className="coa-pagination-controls">
            <button className="coa-pg-btn" onClick={() => setCatPage(1)} disabled={catPage === 1} title="First">«</button>
            <button className="coa-pg-btn" onClick={() => setCatPage(p => Math.max(1, p - 1))} disabled={catPage === 1}><ChevronLeft size={14}/></button>
            {pageNums(catPage, catTotalPages).map((n, i) =>
              n === '…'
                ? <span key={'e' + i} className="coa-pg-ellipsis">…</span>
                : <button key={n} className={'coa-pg-btn' + (n === catPage ? ' active' : '')} onClick={() => setCatPage(n as number)}>{n}</button>
            )}
            <button className="coa-pg-btn" onClick={() => setCatPage(p => Math.min(catTotalPages, p + 1))} disabled={catPage === catTotalPages}><ChevronRight size={14}/></button>
            <button className="coa-pg-btn" onClick={() => setCatPage(catTotalPages)} disabled={catPage === catTotalPages} title="Last">»</button>
          </div>
        </div>
      </>)}
      </>)}

      {/* Detail Modal */}
      {showDetail && (() => {
        const p = showDetail
        const cat = p.categoryId != null ? catById[p.categoryId] : null
        const showLedger = p.type !== 'Service' && !!movements
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: showLedger ? 'min(780px,95vw)' : 'min(580px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <h4 className="coa-form-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ width: 30, height: 30, borderRadius: '50%', background: 'rgba(255,255,255,0.22)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.85rem', flexShrink: 0 }}>
                    {p.name.charAt(0).toUpperCase()}
                  </span>
                  {p.name}
                </h4>
                <button className="coa-modal-close" onClick={() => setShowDetail(null)}><X size={16}/></button>
              </div>
              <div className="coa-modal-body">
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem', alignItems: 'center' }}>
                  <code style={{ fontSize: '0.75rem', background: '#f1f5f9', padding: '2px 8px', borderRadius: 4, color: '#475569' }}>{p.code}</code>
                  <span className="prod-type-badge">{p.type}</span>
                  {cat && <span className="prod-cat-badge" style={{ background: cat.color + '1a', color: cat.color }}><span className="prod-cat-badge-dot" style={{ background: cat.color }}/>{cat.name}</span>}
                  <span className={`badge ${p.status === 'Active' ? 'badge-ok' : 'badge-off'}`}>{p.status}</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem 1.2rem', fontSize: '0.83rem' }}>
                  {[
                    { label: 'Unit',           value: p.unit },
                    { label: 'HSN Code',       value: p.hsn || '—' },
                    { label: 'Purchase Price', value: `₹${INR(p.purchasePrice)}` },
                    { label: 'Selling Price',  value: `₹${INR(p.sellingPrice)}` },
                    { label: 'GST Rate',       value: `${p.taxPct}%` },
                    { label: 'Stock Qty',      value: p.type === 'Service' ? '—' : p.stockQty.toLocaleString('en-IN') },
                    { label: 'Reorder Level',  value: p.type === 'Service' ? '—' : p.reorderLevel.toLocaleString('en-IN') },
                    { label: 'Description',    value: p.description || '—', full: true },
                  ].map(row => (
                    <div key={row.label} style={{ gridColumn: row.full ? '1 / -1' : undefined }}>
                      <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2 }}>{row.label}</div>
                      <div style={{ color: '#1e293b', fontWeight: 500 }}>{row.value}</div>
                    </div>
                  ))}
                </div>
                {showLedger && (
                  <div style={{ marginTop: '1rem', paddingTop: '0.85rem', borderTop: '1px solid #e2e8f0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.5rem' }}>
                      <strong style={{ fontSize: '0.82rem', color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 6 }}><ArrowRightLeft size={14}/> Stock movements</strong>
                      {onOpenInventory && (
                        <button type="button" className="coa-btn-outline" style={{ fontSize: '0.75rem', padding: '0.25rem 0.6rem' }}
                          onClick={() => { setShowDetail(null); onOpenInventory(p.id) }}>
                          Open in Inventory
                        </button>
                      )}
                    </div>
                    <StockLedger movements={movements} product={p} maxHeight={300}/>
                  </div>
                )}
                <RecordInternalNotes path="products" id={p.id} party="customer or vendor" readOnly={!canWrite}/>
              </div>
              <div className="coa-modal-footer">
                <button className="coa-btn-outline" onClick={() => setShowDetail(null)}>Close</button>
                {canWrite && (
                  <>
                    <button className="coa-btn-outline" style={{ color: '#7c3aed', borderColor: '#7c3aed' }} onClick={() => { setShowDetail(null); setLogDoc(p) }}>
                      <Clock size={13} style={{ verticalAlign: 'middle', marginRight: 4 }}/>View Logs
                    </button>
                    <button className="coa-btn-outline" style={{ color: '#dc2626', borderColor: '#fca5a5' }} onClick={() => { setShowDetail(null); setConfirmDelete(p) }}>
                      <Trash2 size={13}/> Delete
                    </button>
                    <button className="coa-btn-primary" onClick={() => openEdit(p)}>
                      <Pencil size={13}/> Edit
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Add / Edit Product Form */}
      {showForm && (() => {
        const formTitle = editId === null ? 'Add Product' : 'Edit Product'
        const formBody = (
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            <label className="coa-label">Code <span className="req">*</span><input maxLength={40} className={fe.cls('code', 'coa-input')} value={form.code} onChange={e => set('code', e.target.value)} placeholder="e.g. P011"/><FieldError msg={fe.errors.code}/></label>
            <label className="coa-label" style={{ gridColumn: 'span 2' }}>Name <span className="req">*</span><input maxLength={120} className={fe.cls('name', 'coa-input')} value={form.name} onChange={e => set('name', e.target.value)} placeholder="Product name"/><FieldError msg={fe.errors.name}/></label>
            <label className="coa-label">Product Type
              <select className="coa-input" value={form.type} onChange={e => set('type', e.target.value as ProductType)}>
                {PRODUCT_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label className="coa-label">Category
              <select className="coa-input" value={form.categoryId ?? ''} onChange={e => set('categoryId', e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">— None —</option>
                {tenantedCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="coa-label">Unit
              <UnitSelect className="coa-input" value={form.unit} onChange={v => set('unit', v)}/>
            </label>
            <label className="coa-label">HSN / SAC Code<input maxLength={8} className="coa-input" value={form.hsn} onChange={e => set('hsn', e.target.value)} placeholder="e.g. 8471"/></label>
            <label className="coa-label">Purchase Price (₹)<input className={fe.cls('purchasePrice', 'coa-input')} type="number" min={0} value={form.purchasePrice} onChange={e => set('purchasePrice', Number(e.target.value))}/><FieldError msg={fe.errors.purchasePrice}/></label>
            <label className="coa-label">Selling Price (₹)<input className={fe.cls('sellingPrice', 'coa-input')} type="number" min={0} value={form.sellingPrice} onChange={e => set('sellingPrice', Number(e.target.value))}/><FieldError msg={fe.errors.sellingPrice}/></label>
            <label className="coa-label">GST Rate
              {gstRates && gstRates.length > 0 ? (
                <select
                  className="coa-input"
                  value={gstRates.find(r => r.rate === form.taxPct)?.id ?? 'custom'}
                  onChange={e => {
                    const found = gstRates.find(r => r.id === e.target.value)
                    if (found) set('taxPct', found.rate)
                  }}
                >
                  {gstRates.map(r => (
                    <option key={r.id} value={r.id}>{r.rate}% — {r.label}{r.isDefault ? ' ★' : ''}</option>
                  ))}
                  {!gstRates.find(r => r.rate === form.taxPct) && (
                    <option value="custom">{form.taxPct}% (Custom)</option>
                  )}
                </select>
              ) : (
                <select
                  className="coa-input"
                  value={[0, 5, 12, 18, 28].includes(form.taxPct) ? String(form.taxPct) : 'custom'}
                  onChange={e => { if (e.target.value !== 'custom') set('taxPct', Number(e.target.value)) }}
                >
                  {[0, 5, 12, 18, 28].map(r => <option key={r} value={r}>{r}% — {r === 0 ? 'Exempt' : r === 5 ? 'Essential' : r === 12 ? 'Standard' : r === 18 ? 'Standard' : 'Luxury'}</option>)}
                  <option value="custom">Custom…</option>
                </select>
              )}
              {(gstRates ? !gstRates.find(r => r.rate === form.taxPct) : ![0, 5, 12, 18, 28].includes(form.taxPct)) && (
                <input className="coa-input" style={{ marginTop: 4 }} type="number" min={0} max={100}
                  value={form.taxPct} onChange={e => set('taxPct', Number(e.target.value))} placeholder="Custom tax %" />
              )}
            </label>
            {editId === null
              ? <label className="coa-label">Opening Stock<input className="coa-input" type="number" {...qtyProps(form.unit)} value={form.stockQty} onChange={e => set('stockQty', Number(e.target.value))}/></label>
              : <label className="coa-label" title="Stock changes through purchases, sales, deliveries and Inventory → Stock Adjustment">Stock Qty<input className="coa-input" type="number" value={form.stockQty} readOnly disabled/></label>}
            {form.type !== 'Service' && (
              <label className="coa-label">Home Bin
                <select className="coa-input" value={form.binId ?? ''} onChange={e => set('binId', e.target.value ? Number(e.target.value) : null)} title="Where its stock goes in — goods go out from wherever they are">
                  {!form.binId && <option value="">Main bin (default)</option>}
                  {binChoices.map(b => <option key={b.id} value={b.id}>{binLabel(b.path)}{b.isDefault ? ' (default)' : ''}</option>)}
                </select>
              </label>
            )}
            <label className="coa-label">Reorder Level<input className="coa-input" type="number" min={0} value={form.reorderLevel} onChange={e => set('reorderLevel', Number(e.target.value))}/></label>
            <label className="coa-label">Status
              <select className="coa-input" value={form.status} onChange={e => set('status', e.target.value as Product['status'])}>
                <option>Active</option><option>Inactive</option>
              </select>
            </label>
            <label className="coa-label" style={{ gridColumn: '1 / -1' }}>Description<input maxLength={2000} className="coa-input" value={form.description ?? ''} onChange={e => set('description', e.target.value)} placeholder="Optional description"/></label>
          </div>
        )
        const formFooter = (
          <>
            <button className="coa-btn-outline" onClick={closeForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSave}>{editId === null ? 'Add Product' : 'Save Changes'}</button>
          </>
        )

        if (formFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{formTitle}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setFormFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem max(1.5rem, calc(50vw - 400px))' }}>{formBody}<RecordInternalNotes path="products" id={editId} party="customer or vendor" readOnly={!canWrite}/></div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0, display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>{formFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(720px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span>{formTitle}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <button className="coa-modal-close" title="Open full page" onClick={() => setFormFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeForm}><X size={16}/></button>
                </div>
              </div>
              <div className="coa-modal-body">{formBody}<RecordInternalNotes path="products" id={editId} party="customer or vendor" readOnly={!canWrite}/></div>
              <div className="coa-modal-footer">{formFooter}</div>
            </div>
          </div>
        )
      })()}

      {/* Add / Edit Category Form */}
      {showCatForm && (() => {
        const catFormTitle = editCatId === null ? 'Add Category' : 'Edit Category'
        const catFormBody = (
          <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
              Category Name <span className="req">*</span>
              <input maxLength={80} className={catFe.cls('name', 'coa-input')} value={catForm.name} onChange={e => setCatForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Electronics"/>
              <FieldError msg={catFe.errors.name}/>
            </label>
            <label className="coa-label" style={{ gridColumn: '1 / -1' }}>
              Badge Color
              <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.3rem', flexWrap: 'wrap', alignItems: 'center' }}>
                {PRESET_COLORS.map(col => (
                  <button key={col} onClick={() => setCatForm(p => ({ ...p, color: col }))}
                    style={{ width: 22, height: 22, minHeight: 0, borderRadius: '50%', background: col, border: catForm.color === col ? '2.5px solid #1e293b' : '2px solid transparent', cursor: 'pointer', padding: 0, flexShrink: 0 }}
                    title={col}
                  />
                ))}
                <input type="color" value={catForm.color} onChange={e => setCatForm(p => ({ ...p, color: e.target.value }))}
                  style={{ width: 28, height: 28, border: 'none', padding: 0, cursor: 'pointer', borderRadius: 4, background: 'none' }} title="Custom color"/>
                <span className="badge" style={{ background: catForm.color + '20', color: catForm.color, border: 'none', marginLeft: 4 }}>{catForm.name || 'Preview'}</span>
              </div>
            </label>
          </div>
        )
        const catFormFooter = (
          <>
            <button className="coa-btn-outline" onClick={closeCatForm}>Cancel</button>
            <button className="coa-btn-primary" onClick={handleSaveCat}>{editCatId === null ? 'Add Category' : 'Save Changes'}</button>
          </>
        )

        if (catFormFullPage) {
          return (
            <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 1.2rem', background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <button className="coa-btn-outline" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }} onClick={closeCatForm}><ArrowLeft size={14}/> Back</button>
                <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 700, flex: 1 }}>{catFormTitle}</h4>
                <button style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.25rem' }} title="Back to modal" onClick={() => setCatFormFullPage(false)}><Minimize2 size={14}/></button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem max(1.5rem, calc(50vw - 360px))' }}>{catFormBody}</div>
              <div style={{ borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem', background: 'var(--surface)', flexShrink: 0, display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>{catFormFooter}</div>
            </div>
          )
        }

        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(500px,95vw)' }} onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span>{catFormTitle}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <button className="coa-modal-close" title="Open full page" onClick={() => setCatFormFullPage(true)}><Maximize2 size={14}/></button>
                  <button className="coa-modal-close" onClick={closeCatForm}><X size={16}/></button>
                </div>
              </div>
              <div className="coa-modal-body">{catFormBody}</div>
              <div className="coa-modal-footer">{catFormFooter}</div>
            </div>
          </div>
        )
      })()}

      {/* Bulk delete confirm (Admins) */}
      {bulk && (() => {
        const isProds = bulk.kind === 'products'
        const noun = isProds ? (bulkCount === 1 ? 'product' : 'products') : (bulkCount === 1 ? 'category' : 'categories')
        const ready = !bulkBusy && bulkCount > 0 && (!bulk.all || bulkTyped.trim().toUpperCase() === 'DELETE')
        return (
          <div className="coa-modal-overlay">
            <div className="coa-modal" style={{ width: 'min(480px,95vw)' }} role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
              <div className="coa-modal-header">
                <span>{bulk.all ? `Delete all ${isProds ? 'products' : 'categories'}` : `Delete ${bulkCount} ${noun}`}</span>
                <button className="coa-modal-close" onClick={() => setBulk(null)} disabled={bulkBusy}><X size={16}/></button>
              </div>
              <div className="coa-modal-body prod-bulk-body">
                <p><strong>{bulkCount}</strong> {noun} will be deleted{bulk.all ? ' — every one in this organisation' : ''}.</p>
                <ul>
                  <li>They move to <b>Show Deleted</b> and can be restored.</li>
                  <li>Invoices, purchases and stock history that used them stay as they are.</li>
                  {isProds
                    ? <li>Uploading your product file again (<b>Import / Export</b>) brings products back by their code, updated from the file.</li>
                    : <li>Products in a deleted category show as uncategorised until it is restored or uploaded again.</li>}
                </ul>
                {isProds && bulk.all && tenantedCats.length > 0 && (
                  <label className="prod-bulk-opt">
                    <input type="checkbox" checked={bulkAlso} onChange={e => setBulkAlso(e.target.checked)}/>
                    Also delete all {tenantedCats.length} categor{tenantedCats.length === 1 ? 'y' : 'ies'}
                  </label>
                )}
                {!isProds && bulkCatProducts > 0 && (
                  <label className="prod-bulk-opt">
                    <input type="checkbox" checked={bulkAlso} onChange={e => setBulkAlso(e.target.checked)}/>
                    Also delete the {bulkCatProducts} product{bulkCatProducts === 1 ? '' : 's'} in {bulk.all || bulk.ids.length > 1 ? 'these categories' : 'this category'}
                  </label>
                )}
                {bulk.all && (
                  <label className="prod-bulk-type">
                    <span>Type <b>DELETE</b> to confirm</span>
                    <input className="coa-input" value={bulkTyped} onChange={e => setBulkTyped(e.target.value)} autoFocus placeholder="DELETE"
                      onKeyDown={e => { if (e.key === 'Enter' && ready) void runBulk() }}/>
                  </label>
                )}
              </div>
              <div className="coa-modal-footer">
                <button className="coa-btn-outline" onClick={() => setBulk(null)} disabled={bulkBusy}>Cancel</button>
                <button className="coa-btn-danger" disabled={!ready} onClick={() => void runBulk()} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Trash2 size={13}/> {bulkBusy ? 'Deleting…' : `Delete ${bulkCount} ${noun}`}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Delete Product Confirm */}
      {confirmDelete && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Delete Product</span>
              <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p>Delete <strong>{confirmDelete.name}</strong> ({confirmDelete.code})? You can restore it later from <b>Show Deleted</b>.</p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Category Confirm */}
      {confirmDeleteCat && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(420px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Delete Category</span>
              <button className="coa-modal-close" onClick={() => setConfirmDeleteCat(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <p>
                Delete category <strong>{confirmDeleteCat.name}</strong>?
                {' '}Its {tenantedProds.filter(p => p.categoryId === confirmDeleteCat.id).length} product(s) show as uncategorised until you restore it from <b>Show Deleted</b>.
              </p>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setConfirmDeleteCat(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => handleDeleteCat(confirmDeleteCat)}>Delete</button>
            </div>
          </div>
        </div>
      )}
      {/* Import Result Modal */}
      {importResult && (
        <div className="coa-modal-overlay">
          <div className="coa-modal" style={{ width: 'min(480px,95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Import Result</span>
              <button className="coa-modal-close" onClick={() => setImportResult(null)}><X size={16}/></button>
            </div>
            <div className="coa-modal-body">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', color: '#16a34a' }}>
                <CheckCircle2 size={18}/>
                <span style={{ fontWeight: 600 }}>{importResult.ok} product{importResult.ok !== 1 ? 's' : ''} imported successfully</span>
              </div>
              {importResult.errors.length > 0 && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#dc2626', marginBottom: '0.4rem' }}>
                    <AlertCircle size={15}/>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>{importResult.errors.length} row{importResult.errors.length !== 1 ? 's' : ''} had errors:</span>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.8rem', color: '#64748b', maxHeight: 160, overflowY: 'auto' }}>
                    {importResult.errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </>
              )}
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-primary" onClick={() => setImportResult(null)}>OK</button>
            </div>
          </div>
        </div>
      )}

      {/* Activity Log */}
      {logDoc && (
        <ActivityLogViewer
          docType="product"
          docId={logDoc.id}
          docNo={logDoc.code}
          onClose={() => setLogDoc(null)}
        />
      )}
    </div>
  )
}

