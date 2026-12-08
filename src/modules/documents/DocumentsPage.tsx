import { useState, useRef, useMemo, useEffect } from 'react'
import {
  Upload, FileText, Image as ImageIcon, Table2, File, Search,
  ChevronRight, Trash2, Link2, X, Folder, FolderPlus,
  LayoutGrid, List, Home, FolderOpen, HardDrive, Zap,
} from 'lucide-react'
import type { Document, DocFolder, DocLinkedModule } from '../../types'
import { localToday } from '../../services/dates'

// ─── Types ────────────────────────────────────────────────────────────────────
type Props = {
  documents: Document[]
  onAdd: (d: Omit<Document, 'id'>) => void
  onDelete?: (id: number) => void
  folders: DocFolder[]
  onAddFolder: (f: Omit<DocFolder, 'id'>) => void
  onDeleteFolder?: (id: number) => void
  canWrite: boolean
  currentUser: string
  tenantId: number
  moduleRefs?: Partial<Record<DocLinkedModule, { id: number; no: string }[]>>
}

type UploadForm = {
  name: string
  type: Document['type']
  size: string
  linkedModule: DocLinkedModule | ''
  linkedNo: string
  description: string
}

type FolderForm = { name: string; color: string }

const EMPTY_UPLOAD: UploadForm = {
  name: '', type: 'PDF', size: '', linkedModule: '', linkedNo: '', description: '',
}

const MODULE_LABEL: Record<DocLinkedModule, string> = {
  'sales-order': 'Sales Order', 'sales-invoice': 'Sales Invoice',
  'purchase-order': 'Purchase Order', 'purchase-invoice': 'Purchase Invoice',
  'purchase-grn': 'GRN', 'sales-delivery': 'Delivery',
  'credit-note': 'Credit Note', 'debit-note': 'Debit Note',
  'proposal': 'Proposal', 'proforma': 'Proforma',
  'stock-movement': 'Stock Movement', 'stock-adjustment': 'Stock Adjustment',
  'customer': 'Customer', 'vendor': 'Vendor', 'product': 'Product', 'general': 'General',
}

const FOLDER_COLORS = ['#6366f1', '#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#a855f7', '#ec4899', '#06b6d4']

const FREE_STORAGE_BYTES = 500 * 1024 * 1024 // 500 MB

function parseSizeToBytes(s: string): number {
  const m = s.trim().match(/^([\d.]+)\s*(B|KB|MB|GB)?$/i)
  if (!m) return 0
  const n = parseFloat(m[1])
  const unit = (m[2] ?? 'B').toUpperCase()
  if (unit === 'GB') return n * 1024 * 1024 * 1024
  if (unit === 'MB') return n * 1024 * 1024
  if (unit === 'KB') return n * 1024
  return n
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function getFileType(filename: string): Document['type'] {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'pdf') return 'PDF'
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'Image'
  if (['xlsx', 'xls', 'csv'].includes(ext)) return 'Spreadsheet'
  return 'Other'
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function DocumentsPage({
  documents, onAdd, onDelete, folders, onAddFolder, onDeleteFolder,
  canWrite, currentUser, tenantId, moduleRefs,
}: Props) {
  const [currentFolderId, setCurrentFolderId] = useState<number | null>(null)
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [search, setSearch] = useState('')
  const [contextDoc, setContextDoc] = useState<number | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  const [uploadForm, setUploadForm] = useState<UploadForm>(EMPTY_UPLOAD)
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [folderForm, setFolderForm] = useState<FolderForm>({ name: '', color: '#6366f1' })
  const [isDragging, setIsDragging] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (contextDoc === null) return
    const handler = () => setContextDoc(null)
    document.addEventListener('click', handler)
    return () => document.removeEventListener('click', handler)
  }, [contextDoc])

  const tenantDocs = useMemo(() => documents.filter(d => d.tenantId === tenantId), [documents, tenantId])
  const tenantFolders = useMemo(() => folders.filter(f => f.tenantId === tenantId), [folders, tenantId])

  const visibleFolders = useMemo(
    () => tenantFolders.filter(f => f.parentId === currentFolderId),
    [tenantFolders, currentFolderId]
  )

  const visibleFiles = useMemo(() => {
    if (search) {
      const q = search.toLowerCase()
      return tenantDocs.filter(d =>
        d.name.toLowerCase().includes(q) || d.description?.toLowerCase().includes(q)
      )
    }
    return tenantDocs.filter(d => (d.folderId ?? null) === currentFolderId)
  }, [tenantDocs, currentFolderId, search])

  const breadcrumb = useMemo(() => {
    const trail: DocFolder[] = []
    let id: number | null = currentFolderId
    while (id !== null) {
      const f = tenantFolders.find(x => x.id === id)
      if (!f) break
      trail.unshift(f)
      id = f.parentId
    }
    return trail
  }, [currentFolderId, tenantFolders])

  const countFiles = (folderId: number | null): number => {
    const direct = tenantDocs.filter(d => (d.folderId ?? null) === folderId).length
    const sub = tenantFolders
      .filter(f => f.parentId === folderId)
      .reduce((sum, f) => sum + countFiles(f.id), 0)
    return direct + sub
  }

  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDragging(true) }
  const handleDragLeave = () => setIsDragging(false)
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (!file) return
    setUploadForm({ ...EMPTY_UPLOAD, name: file.name, type: getFileType(file.name), size: formatSize(file.size) })
    setShowUpload(true)
  }

  const handleSaveUpload = () => {
    if (!uploadForm.name.trim()) return
    onAdd({
      name: uploadForm.name.trim(),
      type: uploadForm.type,
      size: uploadForm.size || '0 KB',
      uploadedBy: currentUser,
      uploadedAt: localToday(),
      tenantId,
      folderId: currentFolderId,
      linkedModule: uploadForm.linkedModule || undefined,
      linkedNo: uploadForm.linkedNo || undefined,
      description: uploadForm.description || undefined,
    })
    setUploadForm(EMPTY_UPLOAD)
    setShowUpload(false)
  }

  const handleCreateFolder = () => {
    if (!folderForm.name.trim()) return
    onAddFolder({
      name: folderForm.name.trim(),
      parentId: currentFolderId,
      tenantId,
      createdAt: localToday(),
      color: folderForm.color,
    })
    setFolderForm({ name: '', color: '#6366f1' })
    setShowNewFolder(false)
  }

  const usedBytes = useMemo(
    () => tenantDocs.reduce((sum, d) => sum + parseSizeToBytes(d.size), 0),
    [tenantDocs]
  )
  const usedPct = Math.min(100, (usedBytes / FREE_STORAGE_BYTES) * 100)
  const storageColor = usedPct >= 90 ? '#ef4444' : usedPct >= 70 ? '#f59e0b' : '#6366f1'

  const moduleOptions = Object.keys(MODULE_LABEL) as DocLinkedModule[]

  const handleFilePickerClick = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return
      setUploadForm(prev => ({ ...prev, name: file.name, type: getFileType(file.name), size: formatSize(file.size) }))
    }
    input.click()
  }

  return (
    <div className="drive-shell">
      {/* ── Sidebar ── */}
      <aside className="drive-sidebar">
        {canWrite && (
          <div style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button className="drive-new-btn" onClick={() => setShowUpload(true)}>
              <Upload size={14} /> Upload File
            </button>
            <button className="drive-new-btn drive-new-btn--outline" onClick={() => setShowNewFolder(true)}>
              <FolderPlus size={14} /> New Folder
            </button>
          </div>
        )}
        <nav className="drive-nav">
          <button
            className={`drive-nav-item${currentFolderId === null ? ' active' : ''}`}
            onClick={() => setCurrentFolderId(null)}
          >
            <Home size={15} /> My Drive
          </button>
          {tenantFolders.filter(f => f.parentId === null).map(f => (
            <button
              key={f.id}
              className={`drive-nav-item${currentFolderId === f.id ? ' active' : ''}`}
              onClick={() => setCurrentFolderId(f.id)}
            >
              <Folder size={14} style={{ color: f.color ?? '#94a3b8', flexShrink: 0 }} />
              <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {f.name}
              </span>
            </button>
          ))}
        </nav>

        {/* ── Storage meter ── */}
        <div className="drive-storage">
          <div className="drive-storage-header">
            <HardDrive size={13} />
            <span>Storage</span>
          </div>
          <div className="drive-storage-bar-bg">
            <div
              className="drive-storage-bar-fill"
              style={{ width: `${usedPct}%`, background: storageColor }}
            />
          </div>
          <div className="drive-storage-label">
            {formatSize(usedBytes)} of 500 MB used
          </div>
          <button className="drive-storage-upgrade">
            <Zap size={12} /> Buy Storage
          </button>
        </div>
      </aside>

      {/* ── Main ── */}
      <div className="drive-main">
        <div className="drive-topbar">
          <div className="drive-breadcrumb">
            <button className="drive-bc-btn" onClick={() => setCurrentFolderId(null)}>
              <Home size={13} /> My Drive
            </button>
            {breadcrumb.map(f => (
              <span key={f.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
                <ChevronRight size={13} style={{ color: '#cbd5e1' }} />
                <button className="drive-bc-btn" onClick={() => setCurrentFolderId(f.id)}>
                  {f.name}
                </button>
              </span>
            ))}
          </div>
          <div className="drive-search-wrap">
            <Search size={14} className="drive-search-icon" />
            <input
              className="drive-search"
              placeholder="Search files…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button className="drive-search-clear" onClick={() => setSearch('')}>
                <X size={12} />
              </button>
            )}
          </div>
          <button
            className={`drive-view-btn${viewMode === 'grid' ? ' active' : ''}`}
            onClick={() => setViewMode('grid')}
            title="Grid view"
          ><LayoutGrid size={15} /></button>
          <button
            className={`drive-view-btn${viewMode === 'list' ? ' active' : ''}`}
            onClick={() => setViewMode('list')}
            title="List view"
          ><List size={15} /></button>
        </div>

        <div
          className="drive-content"
          ref={contentRef}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className={`drive-drop-overlay${isDragging ? ' visible' : ''}`}>
            <Upload size={40} />
            <span>Drop files to upload</span>
          </div>

          {search ? (
            visibleFiles.length === 0 ? (
              <div className="drive-empty">
                <Search size={36} />
                <p>No files match &ldquo;{search}&rdquo;</p>
              </div>
            ) : (
              <div className="drive-section">
                <p className="drive-section-title">Search results ({visibleFiles.length})</p>
                <FileList files={visibleFiles} viewMode={viewMode} contextDoc={contextDoc}
                  setContextDoc={setContextDoc} onDelete={onDelete} canWrite={canWrite} />
              </div>
            )
          ) : (
            <>
              {visibleFolders.length > 0 && (
                <div className="drive-section">
                  <p className="drive-section-title">Folders</p>
                  <div className="drive-folder-grid">
                    {visibleFolders.map(f => (
                      <div
                        key={f.id}
                        className="drive-folder-card"
                        onClick={() => setCurrentFolderId(f.id)}
                        onDoubleClick={() => setCurrentFolderId(f.id)}
                      >
                        <div
                          className="drive-folder-icon"
                          style={{ background: (f.color ?? '#6366f1') + '22' }}
                        >
                          <FolderOpen size={24} style={{ color: f.color ?? '#6366f1' }} />
                        </div>
                        <div className="drive-folder-info">
                          <span className="drive-folder-name">{f.name}</span>
                          <span className="drive-folder-meta">{countFiles(f.id)} items</span>
                        </div>
                        {canWrite && onDeleteFolder && (
                          <button
                            className="drive-folder-del"
                            onClick={e => { e.stopPropagation(); onDeleteFolder(f.id) }}
                            title="Delete folder"
                          ><Trash2 size={12} /></button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {visibleFiles.length > 0 ? (
                <div className="drive-section">
                  <p className="drive-section-title">Files</p>
                  <FileList files={visibleFiles} viewMode={viewMode} contextDoc={contextDoc}
                    setContextDoc={setContextDoc} onDelete={onDelete} canWrite={canWrite} />
                </div>
              ) : visibleFolders.length === 0 ? (
                <div className="drive-empty">
                  <Folder size={44} />
                  <p>This folder is empty</p>
                  {canWrite && <p style={{ fontSize: '0.78rem' }}>Upload a file or create a subfolder</p>}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* ── Upload Modal ── */}
      {showUpload && (
        <div className="coa-modal-overlay" onClick={() => setShowUpload(false)}>
          <div className="coa-modal" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>Upload File</span>
              <button className="coa-modal-close" onClick={() => setShowUpload(false)}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <div
                className="drop-zone"
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  const file = e.dataTransfer.files[0]
                  if (!file) return
                  setUploadForm(prev => ({ ...prev, name: file.name, type: getFileType(file.name), size: formatSize(file.size) }))
                }}
                onClick={handleFilePickerClick}
              >
                <Upload size={28} />
                <span>{uploadForm.name ? uploadForm.name : 'Click or drag a file here'}</span>
              </div>
              <div className="coa-form-grid" style={{ marginTop: '1rem' }}>
                <label>File Name *
                  <input className="coa-input" value={uploadForm.name}
                    onChange={e => setUploadForm(p => ({ ...p, name: e.target.value }))} />
                </label>
                <label>Type
                  <select className="coa-select" value={uploadForm.type}
                    onChange={e => setUploadForm(p => ({ ...p, type: e.target.value as Document['type'] }))}>
                    <option>PDF</option>
                    <option>Image</option>
                    <option>Spreadsheet</option>
                    <option>Other</option>
                  </select>
                </label>
                <label>Size
                  <input className="coa-input" value={uploadForm.size}
                    onChange={e => setUploadForm(p => ({ ...p, size: e.target.value }))} placeholder="e.g. 120 KB" />
                </label>
                <label>Linked Module
                  <select className="coa-select" value={uploadForm.linkedModule}
                    onChange={e => setUploadForm(p => ({ ...p, linkedModule: e.target.value as DocLinkedModule | '', linkedNo: '' }))}>
                    <option value="">&#8212; None &#8212;</option>
                    {moduleOptions.map(m => <option key={m} value={m}>{MODULE_LABEL[m]}</option>)}
                  </select>
                </label>
                {uploadForm.linkedModule && (
                  <label>Reference No.
                    <select className="coa-select" value={uploadForm.linkedNo}
                      onChange={e => setUploadForm(p => ({ ...p, linkedNo: e.target.value }))}>
                      <option value="">&#8212; Select &#8212;</option>
                      {(moduleRefs?.[uploadForm.linkedModule as DocLinkedModule] ?? []).map(r => (
                        <option key={r.id} value={r.no}>{r.no}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label style={{ gridColumn: '1 / -1' }}>Description
                  <input className="coa-input" value={uploadForm.description}
                    onChange={e => setUploadForm(p => ({ ...p, description: e.target.value }))} />
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-secondary" onClick={() => setShowUpload(false)}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleSaveUpload} disabled={!uploadForm.name.trim()}>
                <Upload size={14} /> Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── New Folder Modal ── */}
      {showNewFolder && (
        <div className="coa-modal-overlay" onClick={() => setShowNewFolder(false)}>
          <div className="coa-modal" style={{ maxWidth: 400 }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header">
              <span>New Folder</span>
              <button className="coa-modal-close" onClick={() => setShowNewFolder(false)}><X size={16} /></button>
            </div>
            <div className="coa-modal-body">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div style={{
                  width: 52, height: 52, borderRadius: 12,
                  background: folderForm.color + '22',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <FolderOpen size={28} style={{ color: folderForm.color }} />
                </div>
                <input
                  className="coa-input"
                  placeholder="Folder name"
                  value={folderForm.name}
                  onChange={e => setFolderForm(p => ({ ...p, name: e.target.value }))}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder() }}
                  style={{ flex: 1 }}
                />
              </div>
              <p style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '0.5rem', fontWeight: 600 }}>COLOR</p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {FOLDER_COLORS.map(c => (
                  <button
                    key={c}
                    onClick={() => setFolderForm(p => ({ ...p, color: c }))}
                    style={{
                      width: 28, height: 28, borderRadius: '50%', background: c,
                      border: 'none', cursor: 'pointer',
                      outline: folderForm.color === c ? `3px solid ${c}` : 'none',
                      outlineOffset: 2,
                      boxShadow: folderForm.color === c ? '0 0 0 2px #fff inset' : 'none',
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-secondary" onClick={() => setShowNewFolder(false)}>Cancel</button>
              <button className="coa-btn-primary" onClick={handleCreateFolder} disabled={!folderForm.name.trim()}>
                <FolderPlus size={14} /> Create Folder
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── FileList sub-component ───────────────────────────────────────────────────
function FileList({
  files, viewMode, contextDoc, setContextDoc, onDelete, canWrite,
}: {
  files: Document[]
  viewMode: 'grid' | 'list'
  contextDoc: number | null
  setContextDoc: (id: number | null) => void
  onDelete?: (id: number) => void
  canWrite: boolean
}) {
  const modColors: Record<DocLinkedModule, string> = {
    'sales-order': '#3b82f6', 'sales-invoice': '#6366f1', 'purchase-order': '#f59e0b',
    'purchase-invoice': '#ef4444', 'purchase-grn': '#10b981', 'sales-delivery': '#06b6d4',
    'credit-note': '#a855f7', 'debit-note': '#ec4899', 'proposal': '#14b8a6',
    'proforma': '#8b5cf6', 'stock-movement': '#f97316', 'stock-adjustment': '#84cc16',
    'customer': '#0ea5e9', 'vendor': '#d946ef', 'product': '#22c55e', 'general': '#94a3b8',
  }
  const modLabels: Record<DocLinkedModule, string> = {
    'sales-order': 'Sales Order', 'sales-invoice': 'Sales Invoice',
    'purchase-order': 'Purchase Order', 'purchase-invoice': 'Purchase Invoice',
    'purchase-grn': 'GRN', 'sales-delivery': 'Delivery',
    'credit-note': 'Credit Note', 'debit-note': 'Debit Note',
    'proposal': 'Proposal', 'proforma': 'Proforma',
    'stock-movement': 'Stock Movement', 'stock-adjustment': 'Stock Adjustment',
    'customer': 'Customer', 'vendor': 'Vendor', 'product': 'Product', 'general': 'General',
  }
  const fileColors: Record<Document['type'], string> = {
    PDF: '#ef4444', Image: '#3b82f6', Spreadsheet: '#10b981', Other: '#94a3b8',
  }
  const fileIcons: Record<Document['type'], React.ReactNode> = {
    PDF: <FileText size={16} />, Image: <ImageIcon size={16} />,
    Spreadsheet: <Table2 size={16} />, Other: <File size={16} />,
  }
  const fileIconsLarge: Record<Document['type'], React.ReactNode> = {
    PDF: <FileText size={32} />, Image: <ImageIcon size={32} />,
    Spreadsheet: <Table2 size={32} />, Other: <File size={32} />,
  }

  if (viewMode === 'list') {
    return (
      <table className="drive-list-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Linked</th>
            <th>Size</th>
            <th>Uploaded By</th>
            <th>Date</th>
            {canWrite && <th></th>}
          </tr>
        </thead>
        <tbody>
          {files.map(doc => (
            <tr key={doc.id}>
              <td>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: fileColors[doc.type] }}>{fileIcons[doc.type]}</span>
                  {doc.name}
                </span>
              </td>
              <td>
                {doc.linkedModule && (
                  <span className="drive-file-tag" style={{
                    background: modColors[doc.linkedModule] + '22',
                    color: modColors[doc.linkedModule],
                  }}>
                    <Link2 size={10} /> {modLabels[doc.linkedModule]}
                    {doc.linkedNo ? ` \u00b7 ${doc.linkedNo}` : ''}
                  </span>
                )}
              </td>
              <td>{doc.size}</td>
              <td>{doc.uploadedBy}</td>
              <td>{doc.uploadedAt}</td>
              {canWrite && (
                <td>
                  <button className="drive-list-action" onClick={() => onDelete?.(doc.id)} title="Delete">
                    <Trash2 size={14} />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  return (
    <div className="drive-file-grid">
      {files.map(doc => (
        <div key={doc.id} className="drive-file-card" style={{ position: 'relative' }}>
          <div className="drive-file-thumb" style={{ background: fileColors[doc.type] + '15' }}>
            <span style={{ color: fileColors[doc.type] }}>{fileIconsLarge[doc.type]}</span>
            <span className="drive-file-ext">{doc.type}</span>
          </div>
          <div className="drive-file-info">
            <span className="drive-file-name">{doc.name}</span>
            <span className="drive-file-meta">{doc.size} &middot; {doc.uploadedAt}</span>
            {doc.linkedModule && (
              <span className="drive-file-tag" style={{
                background: modColors[doc.linkedModule] + '22',
                color: modColors[doc.linkedModule],
              }}>
                <Link2 size={9} /> {modLabels[doc.linkedModule]}
              </span>
            )}
          </div>
          {canWrite && (
            <div style={{ position: 'absolute', top: 6, right: 6 }}>
              <button
                className="drive-list-action"
                style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, opacity: 0.9 }}
                onClick={e => { e.stopPropagation(); setContextDoc(contextDoc === doc.id ? null : doc.id) }}
                title="Delete"
              >
                <Trash2 size={13} style={{ color: '#ef4444' }} />
              </button>
              {contextDoc === doc.id && (
                <div className="drive-context-menu" onClick={e => e.stopPropagation()}>
                  <button onClick={() => { onDelete?.(doc.id); setContextDoc(null) }}>
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
