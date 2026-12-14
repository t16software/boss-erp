import { useState, useRef, useMemo, useEffect } from 'react'
import {
  Upload, FileText, Image as ImageIcon, Table2, File, Search,
  ChevronRight, Trash2, Link2, X, Folder, FolderPlus,
  LayoutGrid, List, Home, FolderOpen, HardDrive, Zap, Eye, Download, MoreVertical,
} from 'lucide-react'
import type { Document, DocFolder, DocLinkedModule } from '../../types'
import { authInit, downloadFile } from '../../services/api'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import { usePagedRows } from '../shared/tableUtils'

// ─── Types ────────────────────────────────────────────────────────────────────
/** What an upload sends to the server (the file itself goes as base64 in `data`) */
export type DocUpload = {
  name: string
  fileName: string
  folderId: number | null
  linkedModule?: DocLinkedModule
  linkedNo?: string
  description?: string
  data: string
}

type Props = {
  documents: Document[]
  onAdd: (d: DocUpload) => Promise<boolean>
  onDelete?: (id: number) => void | Promise<void>
  folders: DocFolder[]
  onAddFolder: (f: { name: string; parentId: number | null; color: string }) => void | Promise<void>
  onDeleteFolder?: (id: number) => void | Promise<void>
  canWrite: boolean
  currentUser: string
  tenantId: number
  moduleRefs?: Partial<Record<DocLinkedModule, { id: number; no: string }[]>>
}

type UploadForm = {
  name: string
  file: string            // chosen file's name — validation only; the File is kept in state
  linkedModule: DocLinkedModule | ''
  linkedNo: string
  description: string
}

type FolderForm = { name: string; color: string }

const EMPTY_UPLOAD: UploadForm = {
  name: '', file: '', linkedModule: '', linkedNo: '', description: '',
}

const MAX_UPLOAD = 5 * 1024 * 1024
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.csv,.xls,.xlsx,.txt,.doc,.docx,.ppt,.pptx'
const ACCEPT_EXT = new Set(ACCEPT.split(',').map(x => x.slice(1)))
const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''

const readBase64 = (file: File) => new Promise<string>((res, rej) => {
  const r = new FileReader()
  r.onload = () => res(String(r.result).split(',')[1] ?? '')
  r.onerror = () => rej(new Error('Could not read the file'))
  r.readAsDataURL(file)
})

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
  canWrite, tenantId, moduleRefs,
}: Props) {
  const [currentFolderId, setCurrentFolderId] = useState<number | null>(null)
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [search, setSearch] = useState('')
  const [contextDoc, setContextDoc] = useState<number | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  const [uploadForm, setUploadForm] = useState<UploadForm>(EMPTY_UPLOAD)
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [folderForm, setFolderForm] = useState<FolderForm>({ name: '', color: '#6366f1' })
  const upFe = useFieldErrors(uploadForm), folderFe = useFieldErrors(folderForm)
  const [isDragging, setIsDragging] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState<Document | null>(null)
  const [delDoc, setDelDoc] = useState<Document | null>(null)
  const [delFolder, setDelFolder] = useState<DocFolder | null>(null)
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
  /** Take a picked / dropped file into the upload form (the name defaults to the file's name) */
  const chooseFile = (file: File) => {
    setPendingFile(file)
    setUploadForm(prev => ({ ...prev, file: file.name, name: prev.name && prev.file !== prev.name ? prev.name : file.name }))
  }

  const openUpload = () => { upFe.reset(); setUploadForm(EMPTY_UPLOAD); setPendingFile(null); setShowUpload(true) }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (!file || !canWrite) return
    openUpload()
    chooseFile(file)
  }

  const handleSaveUpload = async () => {
    if (uploading) return
    const f = pendingFile
    if (!upFe.validate({
      file: !f ? 'Choose a file to upload.'
        : !ACCEPT_EXT.has(extOf(f.name)) ? 'Upload a PDF, image, spreadsheet, Word, PowerPoint or text file.'
        : f.size > MAX_UPLOAD ? `Files can be up to 5 MB — this one is ${formatSize(f.size)}.`
        : f.size === 0 && 'This file is empty.',
      name: !uploadForm.name.trim() && 'File name is required.',
    }) || !f) return
    setUploading(true)
    try {
      // Keep the real extension on the saved name so the file opens with the right app
      let name = uploadForm.name.trim()
      if (extOf(name) !== extOf(f.name)) name = `${name}.${extOf(f.name)}`
      const ok = await onAdd({
        name, fileName: f.name, folderId: currentFolderId,
        linkedModule: uploadForm.linkedModule || undefined,
        linkedNo: uploadForm.linkedNo || undefined,
        description: uploadForm.description.trim() || undefined,
        data: await readBase64(f),
      })
      if (ok) { setUploadForm(EMPTY_UPLOAD); setPendingFile(null); setShowUpload(false) }
    } finally { setUploading(false) }
  }

  const handleCreateFolder = () => {
    if (!folderFe.validate({ name: !folderForm.name.trim() && 'Folder name is required.' })) return
    void onAddFolder({ name: folderForm.name.trim(), parentId: currentFolderId, color: folderForm.color })
    setFolderForm({ name: '', color: '#6366f1' })
    setShowNewFolder(false)
  }

  const download = (d: Document) => { void downloadFile(`/documents/${d.id}/file`, d.name).catch(() => undefined) }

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
    input.accept = ACCEPT
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) chooseFile(file)
    }
    input.click()
  }

  const fileListProps = {
    contextDoc, setContextDoc, canWrite: canWrite && !!onDelete,
    onOpen: setPreview, onDownload: download, onAskDelete: setDelDoc,
  }

  return (
    <div className="drive-shell">
      {/* ── Sidebar ── */}
      <aside className="drive-sidebar">
        {canWrite && (
          <div style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button className="drive-new-btn" onClick={openUpload}>
              <Upload size={14} /> Upload File
            </button>
            <button className="drive-new-btn drive-new-btn--outline" onClick={() => { folderFe.reset(); setShowNewFolder(true) }}>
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
            <input maxLength={100}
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
                <FileList files={visibleFiles} viewMode={viewMode} {...fileListProps} />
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
                            onClick={e => { e.stopPropagation(); setDelFolder(f) }}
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
                  <FileList files={visibleFiles} viewMode={viewMode} {...fileListProps} />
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
                className={`drop-zone${upFe.errors.file ? ' input-error' : ''}`}
                data-field="file"
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  const file = e.dataTransfer.files[0]
                  if (file) chooseFile(file)
                }}
                onClick={handleFilePickerClick}
              >
                <Upload size={28} />
                {pendingFile ? (
                  <span><b>{pendingFile.name}</b> · {getFileType(pendingFile.name)} · {formatSize(pendingFile.size)} — click to change</span>
                ) : (
                  <span>Click or drag a file here<br/><small style={{ color: '#94a3b8' }}>PDF, image, spreadsheet, Word, PowerPoint or text · up to 5 MB</small></span>
                )}
              </div>
              <FieldError msg={upFe.errors.file}/>
              <div className="coa-form-grid" style={{ marginTop: '1rem' }}>
                <label style={{ gridColumn: '1 / -1' }}>File Name <span className="req">*</span>
                  <input maxLength={200} className={upFe.cls('name', 'coa-input')} value={uploadForm.name}
                    onChange={e => setUploadForm(p => ({ ...p, name: e.target.value }))} />
                  <FieldError msg={upFe.errors.name}/>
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
                  <input maxLength={2000} className="coa-input" value={uploadForm.description}
                    onChange={e => setUploadForm(p => ({ ...p, description: e.target.value }))} />
                </label>
              </div>
            </div>
            <div className="coa-modal-footer">
              <button className="coa-btn-secondary" onClick={() => setShowUpload(false)} disabled={uploading}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => void handleSaveUpload()} disabled={uploading}>
                <Upload size={14} /> {uploading ? 'Uploading…' : 'Upload'}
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
                <input maxLength={200}
                  className={folderFe.cls('name', 'coa-input')}
                  placeholder="Folder name"
                  value={folderForm.name}
                  onChange={e => setFolderForm(p => ({ ...p, name: e.target.value }))}
                  autoFocus
                  onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder() }}
                  style={{ flex: 1 }}
                />
              </div>
              <FieldError msg={folderFe.errors.name}/>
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
              <button className="coa-btn-primary" onClick={handleCreateFolder}>
                <FolderPlus size={14} /> Create Folder
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── File preview ── */}
      {preview && (
        <DocPreview key={preview.id} doc={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)}
          canDelete={canWrite && !!onDelete} onDelete={() => { setDelDoc(preview); setPreview(null) }}/>
      )}

      {/* ── Confirm delete: file ── */}
      {delDoc && (
        <div className="coa-modal-overlay" onClick={() => setDelDoc(null)}>
          <div className="coa-modal" style={{ width: 'min(440px, 95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Delete file</span><button className="coa-modal-close" onClick={() => setDelDoc(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p>Permanently delete <b>{delDoc.name}</b>? The stored file is removed and cannot be recovered.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDelDoc(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => { void onDelete?.(delDoc.id); setDelDoc(null) }}><Trash2 size={14}/> Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirm delete: folder ── */}
      {delFolder && (
        <div className="coa-modal-overlay" onClick={() => setDelFolder(null)}>
          <div className="coa-modal" style={{ width: 'min(440px, 95vw)' }} onClick={e => e.stopPropagation()}>
            <div className="coa-modal-header"><span>Delete folder</span><button className="coa-modal-close" onClick={() => setDelFolder(null)}><X size={16}/></button></div>
            <div className="coa-modal-body"><p>Delete the folder <b>{delFolder.name}</b> and its sub-folders? The {countFiles(delFolder.id)} file(s) inside are kept and move to My Drive.</p></div>
            <div className="coa-modal-footer">
              <button className="coa-btn-outline" onClick={() => setDelFolder(null)}>Cancel</button>
              <button className="coa-btn-danger" onClick={() => {
                if (currentFolderId !== null && (currentFolderId === delFolder.id || breadcrumb.some(b => b.id === delFolder.id))) setCurrentFolderId(delFolder.parentId)
                void onDeleteFolder?.(delFolder.id); setDelFolder(null)
              }}><Trash2 size={14}/> Delete Folder</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── File preview (PDF, image, text / CSV in the app; other types download) ───
type PreviewKind = 'pdf' | 'image' | 'text' | 'csv' | null

function previewKind(d: Document): PreviewKind {
  const mime = d.mime ?? '', ext = extOf(d.name)
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image'
  if (mime === 'text/csv' || ext === 'csv') return 'csv'
  if (mime === 'text/plain' || ext === 'txt') return 'text'
  return null
}

/** Minimal CSV reader for the preview (quoted fields, commas and new lines inside quotes) */
function parseCsv(text: string, maxRows = 200): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if ((cell || row.length) && rows.length < maxRows) { row.push(cell); rows.push(row) }
  return rows
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'

function DocPreview({ doc, onClose, onDownload, canDelete, onDelete }: {
  doc: Document; onClose: () => void; onDownload: () => void; canDelete: boolean; onDelete: () => void
}) {
  const kind = doc.hasFile === false ? null : previewKind(doc)
  const [state, setState] = useState<{ loading: boolean; url?: string; text?: string; error?: string }>({ loading: kind !== null })

  useEffect(() => {
    if (!kind) return
    let live = true, url = ''
    fetch(`${API_BASE}/documents/${doc.id}/file?inline=1`, authInit())
      .then(async r => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'Could not open the file')
        if (kind === 'text' || kind === 'csv') {
          const text = await r.text()
          if (live) setState({ loading: false, text: text.slice(0, 300_000) })
          return
        }
        // Re-type the blob so only a PDF / image can render — never HTML from the same origin
        const blob = await r.blob()
        url = URL.createObjectURL(new Blob([blob], { type: kind === 'pdf' ? 'application/pdf' : (blob.type.startsWith('image/') ? blob.type : 'image/png') }))
        if (live) setState({ loading: false, url }); else URL.revokeObjectURL(url)
      })
      .catch(e => { if (live) setState({ loading: false, error: e instanceof Error ? e.message : 'Could not open the file' }) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [doc.id, kind])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const csv = kind === 'csv' && state.text !== undefined ? parseCsv(state.text) : null

  return (
    <div className="coa-modal-overlay" onClick={onClose}>
      <div className="coa-modal doc-preview-modal" onClick={e => e.stopPropagation()}>
        <div className="coa-modal-header">
          <span className="doc-preview-title" title={doc.name}>{doc.name}</span>
          <button className="coa-modal-close" onClick={onClose} aria-label="Close"><X size={16}/></button>
        </div>
        <div className="doc-preview-meta">
          <span>{doc.type}</span><span>{doc.size}</span><span>Uploaded {doc.uploadedAt}{doc.uploadedBy ? ` by ${doc.uploadedBy}` : ''}</span>
          {doc.linkedModule && <span><Link2 size={11}/> {MODULE_LABEL[doc.linkedModule]}{doc.linkedNo ? ` · ${doc.linkedNo}` : ''}</span>}
        </div>
        {doc.description && <p className="doc-preview-desc">{doc.description}</p>}
        <div className="doc-preview-body">
          {doc.hasFile === false ? (
            <div className="doc-preview-empty"><File size={40}/><p>This file was added before uploads were stored, so there is nothing to open.</p><p>Delete it and upload the file again.</p></div>
          ) : !kind ? (
            <div className="doc-preview-empty"><File size={40}/><p>Preview isn't available for this file type.</p>
              <button className="coa-btn-primary" onClick={onDownload}><Download size={14}/> Download to open</button></div>
          ) : state.loading ? (
            <div className="doc-preview-empty"><p>Opening…</p></div>
          ) : state.error ? (
            <div className="doc-preview-empty"><p style={{ color: '#dc2626' }}>{state.error}</p></div>
          ) : kind === 'pdf' ? (
            <iframe className="doc-preview-frame" src={state.url} title={doc.name}/>
          ) : kind === 'image' ? (
            <img className="doc-preview-img" src={state.url} alt={doc.name}/>
          ) : csv ? (
            <div className="doc-preview-csv">
              <table className="coa-table">
                <thead><tr>{(csv[0] ?? []).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
                <tbody>{csv.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
              </table>
              {csv.length >= 200 && <p className="trv-help" style={{ padding: '0.5rem' }}>Showing the first 199 rows — download for the full file.</p>}
            </div>
          ) : (
            <pre className="doc-preview-text">{state.text}</pre>
          )}
        </div>
        <div className="coa-modal-footer">
          {canDelete && <button className="coa-btn-outline" style={{ marginRight: 'auto', color: '#dc2626' }} onClick={onDelete}><Trash2 size={14}/> Delete</button>}
          <button className="coa-btn-outline" onClick={onClose}>Close</button>
          <button className="coa-btn-primary" onClick={onDownload} disabled={doc.hasFile === false}><Download size={14}/> Download</button>
        </div>
      </div>
    </div>
  )
}

// ─── FileList sub-component ───────────────────────────────────────────────────
function FileList({
  files, viewMode, contextDoc, setContextDoc, canWrite, onOpen, onDownload, onAskDelete,
}: {
  files: Document[]
  viewMode: 'grid' | 'list'
  contextDoc: number | null
  setContextDoc: (id: number | null) => void
  canWrite: boolean
  onOpen: (d: Document) => void
  onDownload: (d: Document) => void
  onAskDelete: (d: Document) => void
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

  const { paged, pager } = usePagedRows(files, 'file')

  if (viewMode === 'list') {
    return (
      <>
      <table className="drive-list-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Linked</th>
            <th>Size</th>
            <th>Uploaded By</th>
            <th>Date</th>
            <th style={{ width: canWrite ? 96 : 66, textAlign: 'center' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {paged.map(doc => (
            <tr key={doc.id} className="drive-list-row" onClick={() => onOpen(doc)} title="Open preview">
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
              <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                <button className="drive-list-action" onClick={() => onOpen(doc)} title="Preview"><Eye size={14} /></button>
                <button className="drive-list-action" onClick={() => onDownload(doc)} title="Download" disabled={doc.hasFile === false}><Download size={14} /></button>
                {canWrite && (
                  <button className="drive-list-action" style={{ color: '#ef4444' }} onClick={() => onAskDelete(doc)} title="Delete">
                    <Trash2 size={14} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pager}
      </>
    )
  }

  return (
    <div className="drive-file-grid">
      {files.map(doc => (
        <div key={doc.id} className="drive-file-card" style={{ position: 'relative' }} role="button" tabIndex={0}
          title="Open preview" onClick={() => onOpen(doc)} onKeyDown={e => { if (e.key === 'Enter') onOpen(doc) }}>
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
          <div style={{ position: 'absolute', top: 6, right: 6 }} onClick={e => e.stopPropagation()}>
            <button
              className="drive-list-action"
              style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, opacity: 0.9 }}
              onClick={e => { e.stopPropagation(); setContextDoc(contextDoc === doc.id ? null : doc.id) }}
              title="More actions" aria-label="More actions"
            >
              <MoreVertical size={13} />
            </button>
            {contextDoc === doc.id && (
              <div className="drive-context-menu">
                <button className="drive-menu-plain" onClick={() => { onOpen(doc); setContextDoc(null) }}><Eye size={13} /> Preview</button>
                <button className="drive-menu-plain" disabled={doc.hasFile === false} onClick={() => { onDownload(doc); setContextDoc(null) }}><Download size={13} /> Download</button>
                {canWrite && (
                  <button onClick={() => { onAskDelete(doc); setContextDoc(null) }}><Trash2 size={13} /> Delete</button>
                )}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
