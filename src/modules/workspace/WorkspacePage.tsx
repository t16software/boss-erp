import { useState, useMemo, useRef } from 'react'
import { useShell } from '../../contexts/ShellContext'
import { Building2, GripVertical, EyeOff, Eye, Settings2, Check, Pin, PinOff } from 'lucide-react'
import type { ModuleKey } from '../../types'
import { MODULE_ACCENTS, SCENE_CAPTIONS } from './workspaceTheme'
import { BC_ITEMS, BC_MODULES, useBusinessControl } from '../shared/businessControl'

const HIDDEN_KEYS: ModuleKey[] = [
  // Ledgers and Vouchers open from the Accounts tile (focused sidebar), not tiles of their own
  'ledgers', 'accounting-vouchers', 'purchase-flow', 'sales-flow', 'notifications',
  'config', 'workspace', 'website', 'tenants', 'support',
]

// Same group as the sidebar's Business Control — shown as one tile
const BC_KEYS: ModuleKey[] = BC_MODULES

const CATEGORY_ORDER = [
  'Core', 'Sales', 'Procurement', 'Inventory', 'Warehouse', 'Finance',
  'HR', 'Operations', 'Support', 'Reports', 'Administration', 'Config',
] as const

const CATEGORY_COLORS: Record<string, string> = {
  Core:           '#4f46e5',
  Sales:          '#0ea5e9',
  Procurement:    '#f59e0b',
  Inventory:      '#10b981',
  Warehouse:      '#6366f1',
  Finance:        '#7c3aed',
  HR:             '#ec4899',
  Operations:     '#f97316',
  Support:        '#06b6d4',
  Reports:        '#84cc16',
  Administration: '#64748b',
  Config:         '#94a3b8',
}

const LABEL_OVERRIDES: Partial<Record<string, string>> = {
  coa:       'Accounts',
  customers: 'Customers',
  purchases: 'Purchases',
  sales:     'Sales',
  products:  'Products',
  inventory: 'Inventory',
  reports:   'Reports',
  pos:       'POS',
}

type WsItem = { key: string; label: string; icon: React.ReactNode; accent: string }


export default function WorkspacePage() {
  const { groupedModules, moduleAccess, onModuleChange, openInWorkspace, activeUser } = useShell()
  const bc = useBusinessControl()
  const orderKey  = `freerp_ws_order_${activeUser.id}`
  const hiddenKey  = `freerp_ws_hidden_${activeUser.id}`
  const pinnedKey  = `freerp_ws_pinned_${activeUser.id}`

  const canonical = useMemo<WsItem[]>(() => {
    const sorted = groupedModules
      .slice()
      .sort((a, b) => {
        const ai = CATEGORY_ORDER.indexOf(a.cat as typeof CATEGORY_ORDER[number])
        const bi = CATEGORY_ORDER.indexOf(b.cat as typeof CATEGORY_ORDER[number])
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
      })
      .flatMap(g => g.items)

    const bcVisible = BC_KEYS.some(k => moduleAccess[k])
    let bcInserted = false
    const result: WsItem[] = []

    for (const m of sorted) {
      if (HIDDEN_KEYS.includes(m.key)) continue
      if (BC_KEYS.includes(m.key)) {
        if (!bcInserted && bcVisible) {
          bcInserted = true
          result.push({ key: '__bc__', label: 'Business Control', icon: <Building2 size={18} />, accent: MODULE_ACCENTS.__bc__ })
        }
        continue
      }
      if (!moduleAccess[m.key]) continue
      result.push({ key: m.key, label: LABEL_OVERRIDES[m.key] ?? m.label, icon: m.icon, accent: MODULE_ACCENTS[m.key] ?? CATEGORY_COLORS[m.category] ?? '#4f46e5' })
    }
    return result
  }, [groupedModules, moduleAccess])

  const [savedOrder, setSavedOrder] = useState<string[]>(() => {
    try { const r = localStorage.getItem(orderKey); if (r) return JSON.parse(r) as string[] } catch { /* ignore */ }
    return []
  })

  const [userHidden, setUserHidden] = useState<Set<string>>(() => {
    try { const r = localStorage.getItem(hiddenKey); if (r) return new Set(JSON.parse(r) as string[]) } catch { /* ignore */ }
    return new Set()
  })

  const [userPinned, setUserPinned] = useState<Set<string>>(() => {
    try { const r = localStorage.getItem(pinnedKey); if (r) return new Set(JSON.parse(r) as string[]) } catch { /* ignore */ }
    return new Set()
  })

  const [editMode, setEditMode] = useState(false)

  const saveHidden = (next: Set<string>) => {
    setUserHidden(next)
    try { localStorage.setItem(hiddenKey, JSON.stringify([...next])) } catch { /* ignore */ }
  }

  const toggleHidden = (key: string) => {
    const next = new Set(userHidden)
    if (next.has(key)) next.delete(key); else next.add(key)
    saveHidden(next)
  }

  const togglePinned = (key: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const next = new Set(userPinned)
    if (next.has(key)) next.delete(key); else next.add(key)
    setUserPinned(next)
    try { localStorage.setItem(pinnedKey, JSON.stringify([...next])) } catch { /* ignore */ }
  }

  const items = useMemo<WsItem[]>(() => {
    if (savedOrder.length === 0) return canonical
    const map = new Map(canonical.map(i => [i.key, i]))
    const ordered = savedOrder.map(k => map.get(k)).filter((x): x is WsItem => x !== undefined)
    const newItems = canonical.filter(i => !savedOrder.includes(i.key))
    return [...ordered, ...newItems]
  }, [canonical, savedOrder])

  const dragSrc = useRef<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  const handleDragStart = (i: number, e: React.DragEvent) => {
    dragSrc.current = i
    e.dataTransfer.effectAllowed = 'move'
  }
  const handleDragOver = (i: number, e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOver(i)
  }
  const handleDrop = (i: number) => {
    const src = dragSrc.current
    if (src === null || src === i) { setDragOver(null); return }
    const next = [...items]
    const [moved] = next.splice(src, 1)
    next.splice(i, 0, moved)
    const keys = next.map(x => x.key)
    setSavedOrder(keys)
    try { localStorage.setItem(orderKey, JSON.stringify(keys)) } catch { /* ignore */ }
    dragSrc.current = null
    setDragOver(null)
  }
  const handleDragEnd = () => { dragSrc.current = null; setDragOver(null) }

  // Pinned items always float to top (within pinned order, then rest)
  const sortedItems = useMemo<WsItem[]>(() => {
    const pinned = items.filter(m => userPinned.has(m.key))
    const rest   = items.filter(m => !userPinned.has(m.key))
    return [...pinned, ...rest]
  }, [items, userPinned])

  // In normal mode show only visible; in edit mode show all so user can toggle
  const visibleItems = editMode ? sortedItems : sortedItems.filter(m => !userHidden.has(m.key))

  return (
    <div className="ws-page">
      <div className="ws-toolbar">
        <button
          className={`ws-edit-btn${editMode ? ' active' : ''}`}
          onClick={() => setEditMode(e => !e)}
        >
          {editMode ? <><Check size={13}/> Done</> : <><Settings2 size={13}/> Customize</>}
        </button>
      </div>
      <div className="ws-grid">
        {visibleItems.map((m, i) => {
          const hidden = userHidden.has(m.key)
          return (
            <button
              key={m.key}
              className={`ws-card${dragOver === i ? ' ws-drag-over' : ''}${editMode && hidden ? ' ws-card-hidden' : ''}${userPinned.has(m.key) ? ' ws-card-pinned' : ''}`}
              draggable={editMode}
              onDragStart={e => handleDragStart(i, e)}
              onDragOver={e => handleDragOver(i, e)}
              onDrop={() => handleDrop(i)}
              onDragEnd={handleDragEnd}
              style={{ '--ws-accent': m.accent, '--i': i } as React.CSSProperties}
              title={m.label}
              onClick={() => {
                if (editMode) { toggleHidden(m.key); return }
                if (m.key === 'dashboard') openInWorkspace('dashboard')
                else if (m.key === '__bc__') { const first = BC_ITEMS.find(bc.isEnabled); if (first) bc.open(first) }
                else onModuleChange(m.key as ModuleKey)
              }}
            >
              {editMode && (
                <>
                  <span
                    className={`ws-pin-btn${userPinned.has(m.key) ? ' active' : ''}`}
                    onClick={e => togglePinned(m.key, e)}
                    title={userPinned.has(m.key) ? 'Unpin' : 'Pin to top'}
                  >
                    {userPinned.has(m.key) ? <PinOff size={11}/> : <Pin size={11}/>}
                  </span>
                  <span className="ws-visibility-btn">
                    {hidden ? <Eye size={12}/> : <EyeOff size={12}/>}
                  </span>
                </>
              )}
              {!editMode && <span className="ws-drag-handle"><GripVertical size={12} /></span>}
              {/* Glossy 3D app icon in the module colour */}
              <span className="ws-icon3d" aria-hidden>
                <span className="ws-icon3d-glyph">{m.icon}</span>
              </span>
              <span className="ws-card-body">
                <span className="ws-card-text">
                  <span className="ws-card-title">{m.label}</span>
                  {SCENE_CAPTIONS[m.key] && <span className="ws-card-caption">{SCENE_CAPTIONS[m.key]}</span>}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
