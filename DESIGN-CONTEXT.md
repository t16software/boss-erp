# FreeRP — UI Design Context

> **Reference file for Copilot agents and developers.**
> Read this before building any new module or screen.
> Every new feature must match these patterns exactly — class names, CSS variables,
> layout structure, modal behaviour, form conventions, error handling and pagination.

---

## 1. Module Page Shell

Every module page is wrapped in `.coa-page`:

```tsx
<div className="coa-page">
  {/* optional: sub-tab nav */}
  {/* optional: status summary bar */}
  {/* toolbar */}
  {/* table */}
  {/* pagination */}
  {/* modals rendered last (portals stay inline for z-index) */}
</div>
```

```css
.coa-page {
  display: flex; flex-direction: column; gap: 0.75rem;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
  padding: 1.1rem 1.25rem;
}
```

Module pages receive `onError(msg)` and `onSuccess(msg)` props from App.tsx and
**must not** show inline alerts — they call those callbacks, which fire toast
notifications in the shell.

---

## 2. Sub-tab Navigation

Used when a module has multiple document types (Sales, Purchases, Accounts, etc.).

### DOM structure

```tsx
<div className="coa-tab-nav">
  {TABS.map(t => (
    <button
      key={t.key}
      className={`coa-tab-btn${activeTab === t.key ? ' active' : ''}`}
      onClick={() => onTabChange(t.key)}
    >
      {t.label}
      {/* optional count badge inside the button */}
      {count > 0 && <span className="tab-count-badge tab-count-green">{count}</span>}
    </button>
  ))}
  {/* optional right-aligned icon toggle (e.g. BarChart2 for summary) */}
  <span style={{ marginLeft: 'auto', cursor: 'pointer', … }}>
    <BarChart2 size={15}/>
  </span>
</div>
```

### CSS summary

| Class | Purpose |
|---|---|
| `.coa-tab-nav` | Flex row, `border-bottom: 2px solid #e2e8f0` |
| `.coa-tab-btn` | Inactive tab — transparent bg, grey text |
| `.coa-tab-btn.active` | White text on `var(--bp)` background |
| `.tab-count-badge` | Pill inside tab button, font-size 0.68rem |
| `.tab-count-green` | `#dcfce7` bg / `#166534` text |
| `.tab-count-blue` | `#dbeafe` bg / `#1d4ed8` text |
| `.tab-count-amber` | `#fef3c7` bg / `#b45309` text |

Active tabs invert badge colours to `rgba(255,255,255,0.25)` / `#fff`.

| `.tab-count-red` | `#fee2e2` bg / `#b91c1c` text |

---

## 2b. Status Summary Bar

A compact inline strip rendered **below the sub-tab nav** when summary data is
available. Matches the Sales Management pattern — do **not** use card-style columns.

```tsx
<div className={`ldg-summary${isBalanced ? ' balanced' : ' unbalanced'}`}>
  <span className="ldg-summary-head">Summary</span>
  <span className="ldg-summary-sep"/>
  <span className="ldg-summary-stat">
    <strong style={{ color: '#1e293b' }}>{count}</strong>
    <span style={{ color: '#6b7280', fontWeight: 400 }}> {count !== 1 ? 'entries' : 'entry'}</span>
  </span>
  <span className="ldg-summary-sep"/>
  {/* optional Dr/Cr inline stats */}
  <span className="ldg-summary-stat">
    <span className="ldg-summary-stat-lbl">Dr</span>
    <strong style={{ color: '#0369a1' }}>{INR(totalDr)}</strong>
  </span>
  <span className="ldg-summary-sep"/>
  <span className="ldg-summary-stat">
    <span className="ldg-summary-stat-lbl">Cr</span>
    <strong style={{ color: '#7c3aed' }}>{INR(totalCr)}</strong>
  </span>
  <span className="ldg-summary-sep"/>
  {/* status badge — green balanced / red unbalanced */}
  <span className={`tab-count-badge ${isBalanced ? 'tab-count-green' : 'tab-count-red'}`}>
    {isBalanced ? '✓ Balanced' : `Diff: ${INR(diff)}`}
  </span>
  {/* action buttons pushed right */}
  <div className="ldg-summary-actions">
    <button className="coa-btn-outline" onClick={exportExcel}><FileDown size={14}/> Excel</button>
    <button className="coa-btn-outline" onClick={exportPdf}><FileDown size={14}/> PDF</button>
    {canWrite && <button className="coa-btn-outline" onClick={importCsv}><Upload size={14}/> Import</button>}
  </div>
  {/* optional icon at far right */}
  <div className="ldg-summary-icon-wrap"><Scale size={18}/></div>
</div>
```

### Summary bar CSS tokens

| Class | Role |
|---|---|
| `.ldg-summary` | `flex; align-items: center; gap: 8px; padding: 5px 12px; background: #f8fafc; border; border-radius: 6px` |
| `.ldg-summary.balanced` | Green border `#86efac` |
| `.ldg-summary.unbalanced` | Red border `#fca5a5` |
| `.ldg-summary-head` | Uppercase muted label, `0.7rem` |
| `.ldg-summary-sep` | `1px × 12px` vertical divider |
| `.ldg-summary-stat` | Inline flex stat (label + value) |
| `.ldg-summary-stat-lbl` | Small uppercase label within stat |
| `.ldg-summary-actions` | `margin-left: auto` action button group |
| `.ldg-summary-icon-wrap` | Right-border icon cell, colour inherits balanced state |

---

## 3. Toolbar

Rendered above the table. A horizontal flex strip with search, date range, filters
and action buttons. Always inside `.coa-page`.

```tsx
<div className="coa-toolbar">

  {/* 1. Search input */}
  <div className="coa-search-wrap" style={{ flex: '1 1 180px', minWidth: 140 }}>
    <Search size={14} className="coa-search-icon"/>
    <input className="coa-search" placeholder="Search…"
      value={search} onChange={e => { setSearch(e.target.value); setPage(1) }}/>
  </div>

  {/* 2. Date range */}
  <div className="coa-date-range">
    <CalendarDays size={13} style={{ color: '#94a3b8', flexShrink: 0 }}/>
    <input type="date" className="coa-date-range-input" value={dateFrom}
      onChange={e => { setDateFrom(e.target.value); setPage(1) }}/>
    <span className="coa-date-range-sep">–</span>
    <input type="date" className="coa-date-range-input" value={dateTo}
      onChange={e => { setDateTo(e.target.value); setPage(1) }}/>
    {(dateFrom || dateTo) && (
      <button className="coa-date-range-clear"
        onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }}>
        <X size={11}/>
      </button>
    )}
  </div>

  {/* 3. Status filter */}
  <select className="coa-filter-select" value={statusFilter}
    onChange={e => { setStatus(e.target.value); setPage(1) }}>
    <option value="All">All Statuses</option>
    {STATUSES.map(s => <option key={s}>{s}</option>)}
  </select>

  {/* 4. Entity filter (optional, e.g. vendor/customer) */}
  <select className="coa-filter-select" value={entityFilter} …/>

  {/* 5. Show Deleted toggle */}
  <button
    className="coa-btn-outline"
    style={showDeleted ? { color: '#dc2626', borderColor: '#fca5a5', background: '#fef2f2' } : {}}
    onClick={() => { setShowDeleted(v => !v); setPage(1) }}>
    <Trash2 size={13}/> {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
  </button>

  {/* 6. New record button — RBAC-gated */}
  {canWrite && (
    <button className="coa-btn-primary" style={{ flexShrink: 0 }} onClick={openAdd}>
      <Plus size={14}/> New {label}
    </button>
  )}
</div>
```

### Toolbar CSS tokens

| Class | Role |
|---|---|
| `.coa-toolbar` | `flex; nowrap; overflow-x: auto; border; border-radius var(--radius-sm); padding 0.5rem 0.75rem; box-shadow var(--shadow-sm)` |
| `.coa-search-wrap` | Relative container for icon + input |
| `.coa-search` | Text input, `flex: 1`, rounded 7px, focus ring `var(--bp)` |
| `.coa-filter-select` | `<select>` styled to match search height |
| `.coa-date-range` | Compound date-from–date-to component |
| `.coa-btn-primary` | Brand colour `var(--bp)`, white text |
| `.coa-btn-outline` | White bg, grey border |
| `.coa-btn-secondary` | Light slate bg |

All buttons `display: flex; align-items: center; gap: 0.3rem`.

---

## 4. Table

```tsx
<div className="coa-table-wrap">
  <table className="coa-table">
    <thead>
      <tr>
        <th style={{ width: '22%' }}>Doc No · Party</th>
        <th style={{ width: '9%' }}>Date</th>
        <th style={{ width: '14%', textAlign: 'center' }}>Status</th>
        {canWrite && <th style={{ width: '10%', textAlign: 'center' }}>Actions</th>}
      </tr>
    </thead>
    <tbody>
      {paged.length === 0 && (
        <tr>
          <td colSpan={colSpan} className="coa-empty-row">
            {loading ? 'Loading…' : 'No records found.'}
          </td>
        </tr>
      )}
      {paged.map(d => (
        <tr key={d.id}
          style={{ cursor: 'pointer' }}
          onClick={() => setShowDetail(d)}>

          {/* Doc No + name column */}
          <td>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
              <span className="coa-code">{d.docNo}</span>          {/* monospace, brand colour */}
              <span style={{ fontSize: '0.82rem', fontWeight: 500 }}>{partyName}</span>
            </div>
          </td>

          {/* Date */}
          <td style={{ fontSize: '0.8rem', color: '#475569' }}>
            {new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </td>

          {/* Status — inline <select> when canWrite, static badge otherwise */}
          <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
            {canWrite ? (
              <div style={{ position: 'relative', display: 'inline-block' }}>
                <select style={{ appearance: 'none', border: '1.5px solid', borderRadius: 99,
                  padding: '2px 22px 2px 8px', fontSize: '0.7rem', fontWeight: 700,
                  cursor: 'pointer', ...statusStyle(d.status) }}
                  value={d.status} onChange={e => handleStatusChange(d, e.target.value)}>
                  {STATUSES.map(s => <option key={s}>{s}</option>)}
                </select>
                <ChevronDown size={9} style={{ position: 'absolute', right: 6, top: '50%',
                  transform: 'translateY(-50%)', pointerEvents: 'none' }}/>
              </div>
            ) : (
              <span style={{ fontSize: '0.7rem', fontWeight: 700, borderRadius: 99,
                padding: '2px 10px', border: '1.5px solid', ...statusStyle(d.status) }}>
                {d.status}
              </span>
            )}
          </td>

          {/* Actions — stop row click propagation */}
          {canWrite && (
            <td className="coa-actions" style={{ justifyContent: 'center' }}
              onClick={e => e.stopPropagation()}>
              <button className="coa-btn-edit" onClick={() => openEdit(d)}><Pencil size={13}/></button>
              <button className="coa-btn-edit" style={{ color: '#7c3aed' }} onClick={() => setLogDoc(d)}><Clock size={13}/></button>
              <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(d)}><Trash2 size={13}/></button>
            </td>
          )}
        </tr>
      ))}
    </tbody>
  </table>
</div>
```

### Status colour helper — copy this exactly

```ts
function statusStyle(s: string): React.CSSProperties {
  const lo = s.toLowerCase()
  if (['approved','paid','received','executed','settled','delivered','posted'].some(x => lo === x))
    return { background: '#dcfce7', color: '#166534', borderColor: '#86efac' }
  if (['sent','issued','accepted','partial','in transit'].some(x => lo === x))
    return { background: '#dbeafe', color: '#1d4ed8', borderColor: '#93c5fd' }
  if (['cancelled','rejected','overdue'].some(x => lo === x))
    return { background: '#fef2f2', color: '#b91c1c', borderColor: '#fca5a5' }
  if (lo === 'pending approval')
    return { background: '#fef9c3', color: '#854d0e', borderColor: '#fde047' }
  // Draft / default
  return { background: '#f1f5f9', color: '#475569', borderColor: '#cbd5e1' }
}
```

### Table CSS tokens

| Class | Role |
|---|---|
| `.coa-table-wrap` | Outer border, `border-radius: 10px`, `overflow: auto` |
| `.coa-table th` | Sticky, `#f8fafc` bg, `0.74rem` uppercase |
| `.coa-table td` | `0.65rem 1rem` padding, `#f1f5f9` row separator |
| `.coa-table tbody tr:hover` | `background: var(--bp-tint)` |
| `.coa-code` | Monospace, `color: var(--bp)`, bold |
| `.coa-actions` | `display: flex; align-items: center; gap: 0.5rem` |
| `.coa-btn-edit` | Icon-sized inline button, `border: 1px solid #e2e8f0`, 5px radius |
| `.coa-empty-row` | Centred, `#94a3b8`, `2.5rem` padding |

### Deleted rows

```tsx
<tr style={{ opacity: 0.65, background: '#fff5f5', cursor: 'default' }}>
  <td>
    <span className="coa-code" style={{ textDecoration: 'line-through' }}>{d.docNo}</span>
    <span style={{ fontSize: '0.65rem', background: '#fef2f2', color: '#dc2626',
      borderRadius: 999, padding: '0 5px', fontWeight: 700, border: '1px solid #fca5a5',
      marginLeft: 6 }}>Deleted</span>
  </td>
```

Restore action: `<button className="coa-btn-edit" style={{ color: '#16a34a' }}><RotateCcw size={13}/></button>`

---

## 5. Pagination

Always below the table.

```tsx
<div className="coa-pagination">
  <span className="coa-pagination-info">
    Page {page} of {totalPages} · {filtered.length} record{filtered.length !== 1 ? 's' : ''}
  </span>
  <div className="coa-pagination-controls">
    <button className="coa-pg-btn" onClick={() => setPage(1)} disabled={page === 1} title="First">«</button>
    <button className="coa-pg-btn" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
      <ChevronLeft size={14}/>
    </button>
    {pageNums(page, totalPages).map((n, i) =>
      n === '…'
        ? <span key={`e${i}`} className="coa-pg-ellipsis">…</span>
        : <button key={n} className={`coa-pg-btn${n === page ? ' active' : ''}`}
            onClick={() => setPage(n as number)}>{n}</button>
    )}
    <button className="coa-pg-btn" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
      <ChevronRight size={14}/>
    </button>
    <button className="coa-pg-btn" onClick={() => setPage(totalPages)} disabled={page === totalPages} title="Last">»</button>
  </div>
</div>
```

### Page number helper — copy verbatim

```ts
const PAGE_SIZE = 10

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
```

**Reset to page 1** whenever search, filters or date range changes:

```ts
useEffect(() => { setPage(1) }, [search, statusFilter, entityFilter, dateFrom, dateTo])
```

---

## 6. Modal (popup overlay)

Used for: add/edit form, view detail, confirm delete.

```tsx
<div className="coa-modal-overlay" onClick={onClose}>
  <div className="coa-modal" style={{ width: 'min(700px,95vw)' }}
    onClick={e => e.stopPropagation()}>

    {/* Header — gradient background */}
    <div className="coa-modal-header">
      <h4 className="coa-form-title">{title}</h4>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        {/* Expand to full page */}
        <button className="coa-modal-close" title="Expand" onClick={() => setFullPage(true)}>
          <Maximize2 size={14}/>
        </button>
        <button className="coa-modal-close" onClick={onClose}><X size={15}/></button>
      </div>
    </div>

    {/* Body — scrollable */}
    <div className="coa-modal-body">
      {/* form or detail content */}
    </div>

    {/* Footer — action buttons */}
    <div className="coa-modal-footer">
      <button className="coa-btn-outline" onClick={onClose}>Cancel</button>
      <button className="coa-btn-primary" onClick={handleSubmit} disabled={saving}>
        {saving ? 'Saving…' : editId !== null ? 'Update' : 'Create'}
      </button>
    </div>

  </div>
</div>
```

### Modal CSS tokens

| Class | Value |
|---|---|
| `.coa-modal-overlay` | `position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(2px); z-index: 1000` |
| `.coa-modal` | `background: #fff; border-radius: var(--radius-lg); max-height: calc(92vh - 2rem); animation: coa-modal-in 0.18s` |
| `.coa-modal-header` | `background: linear-gradient(135deg, var(--bp) 0%, var(--bp-mid) 100%); border-radius top` |
| `.coa-modal-header text` | `color: #fff` |
| `.coa-modal-close` | Round button `30×30px`, `rgba(255,255,255,0.18)` bg |
| `.coa-modal-body` | `padding: 0.75rem 1.25rem; overflow-y: auto; flex: 1` |
| `.coa-modal-footer` | `display: flex; justify-content: flex-end; gap: 0.5rem; border-top: 1px solid #f1f5f9` |

### Confirm-delete modal

Width `min(400px,95vw)`. Body: plain prose message. Footer: `Cancel` + red `Delete` button.

```tsx
{confirmDelete && (
  <div className="coa-modal-overlay" onClick={() => setConfirmDelete(null)}>
    <div className="coa-modal" style={{ width: 'min(400px,95vw)' }} onClick={e => e.stopPropagation()}>
      <div className="coa-modal-header">
        <h4 className="coa-form-title">Delete {label}</h4>
        <button className="coa-modal-close" onClick={() => setConfirmDelete(null)}><X size={15}/></button>
      </div>
      <div className="coa-modal-body">
        <p style={{ fontSize: '0.88rem', color: '#475569' }}>
          Delete <strong>{confirmDelete.docNo}</strong>? This action cannot be undone.
        </p>
      </div>
      <div className="coa-modal-footer">
        <button className="coa-btn-outline" onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button className="coa-btn-danger" onClick={() => handleDelete(confirmDelete)}>Delete</button>
      </div>
    </div>
  </div>
)}
```

---

## 7. Full-Page Form / Detail View

When the user clicks `<Maximize2>` in the modal header, the form/detail expands to
cover the full viewport (`z-index: 1100`).

```tsx
if (formFullPage) {
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1100,
      background: 'var(--bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
    }}>
      {/* Fixed top bar */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: '0.6rem',
        padding: '0.6rem 1.2rem',
        background: 'var(--surface)', borderBottom: '1px solid var(--border)', flexShrink: 0,
      }}>
        <button className="coa-btn-outline"
          style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}
          onClick={() => { setShowForm(false); setFormFull(false) }}>
          <ArrowLeft size={14}/> Back
        </button>
        <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-primary)',
          fontWeight: 700, flex: 1 }}>{title}</h4>
        {/* Minimise back to modal */}
        <button style={{ background: 'transparent', border: 'none', cursor: 'pointer',
          color: '#64748b', padding: '0.25rem' }}
          onClick={() => setFormFull(false)}><Minimize2 size={14}/></button>
      </div>

      {/* Scrollable content — centred with max-width */}
      <div style={{
        flex: 1, overflowY: 'auto',
        padding: '1.2rem max(1.5rem, calc(50vw - 480px))',
      }}>
        {formBody}
      </div>

      {/* Fixed bottom footer */}
      <div style={{
        borderTop: '1px solid var(--border)', padding: '0.75rem 1.2rem',
        background: 'var(--surface)', flexShrink: 0,
      }}>
        {formFooter}
      </div>
    </div>
  )
}
```

The **same content variables** (`formBody`, `formFooter`) are shared between modal
and full-page layouts — define them as JSX variables, not separate components.

---

## 8. Form Design

Forms live in `.coa-modal-body` (modal) or the full-page scroll container.

### Grid layout

```tsx
<div className="coa-modal-body">
  <div className="coa-form-grid" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>

    {/* Required field */}
    <label>
      Party Name <span className="req">*</span>
      <SearchCombo … hasError={errors.partyId}/>
    </label>

    {/* Standard field */}
    <label>
      Date <span className="req">*</span>
      <input type="date" value={form.date}
        onChange={e => setForm(p => ({ ...p, date: e.target.value }))}/>
    </label>

    {/* Select */}
    <label>
      Status
      <select value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value }))}>
        {STATUSES.map(s => <option key={s}>{s}</option>)}
      </select>
    </label>

    {/* Full-width text area */}
    <label className="coa-form-full">
      Notes
      <textarea rows={2} value={form.notes}
        onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}/>
    </label>

  </div>

  {/* Line items section — below the grid */}
  {itemsSection}
</div>
```

### Form CSS tokens

| Class | Purpose |
|---|---|
| `.coa-form-grid` | `display: grid; gap: 0.6rem 0.75rem` default 4-col, override with style |
| `.coa-form-full` | `grid-column: 1 / -1` — full width cell |
| `.coa-form-grid label` | `font-size: 0.76rem; font-weight: 600; color: #475569; display: block` |
| `label input/select/textarea` | `display: block; width: 100%; padding: 0.38rem 0.5rem; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.8rem` |
| `.req` | `color: #ef4444` — required asterisk |

### Form error state

```tsx
// 1. Track errors with a typed object
const [errors, setErrors] = useState<{ partyId?: boolean; items?: boolean }>({})

// 2. Validate on submit — before API call
const errs: typeof errors = {}
if (!form.partyId)                   errs.partyId = true
if (form.items.filter(i => i.name).length === 0) errs.items = true
if (Object.keys(errs).length > 0) {
  setErrors(errs)
  onError(errs.partyId ? 'Please select a party' : 'Add at least one line item')
  return
}
setErrors({})

// 3. Pass error flag to SearchCombo
<SearchCombo hasError={errors.partyId} …/>

// 4. Dashed border on empty items section
<p style={{
  border: `1px dashed ${errors.items ? '#fca5a5' : '#e2e8f0'}`,
  background: errors.items ? '#fef2f2' : undefined,
}}>No items yet.</p>

// 5. Inline error text next to section header
<strong>Line Items {errors.items &&
  <span style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: 400, marginLeft: 6 }}>
    — add at least one item
  </span>}
</strong>
```

**Never** use `alert()` or inline `<div class="error">` banners.
Errors route through `onError(msg)` → toast (App.tsx).

---

## 9. Messages & Toasts

Module pages **do not manage toast state**. They receive `onError` and `onSuccess`
callbacks from their parent:

```ts
// Props pattern
type Props = {
  onError:   (msg: string) => void
  onSuccess: (msg: string) => void
}

// Usage inside module
onSuccess(`${created.docNo} created`)
onError(e instanceof Error ? e.message : String(e))
```

App.tsx renders `<ToastStack>` (src/modules/shared/ToastStack.tsx).  
Toast types: `'success'` (green, 3 s) | `'error'` (red, 5 s) | `'info'` (blue, 3 s).

---

## 10. Status Badge (read-only)

```tsx
// Reusable badge pattern — no class, inline styles via statusStyle()
<span style={{
  fontSize: '0.7rem', fontWeight: 700,
  borderRadius: 99, padding: '2px 10px', border: '1.5px solid',
  ...statusStyle(doc.status),
}}>
  {doc.status}
</span>
```

Or use semantic badge classes for simple two-state badges:

```tsx
<span className="badge badge-ok">Active</span>
<span className="badge badge-off">Inactive</span>
<span className="badge badge-info">Pending</span>
<span className="badge badge-warn">Review</span>
```

| Class | Colours |
|---|---|
| `.badge` | Base: pill shape, `0.7rem`, `font-weight: 600` |
| `.badge-ok` | `#dcfce7` / `#166534` |
| `.badge-off` | `#fef2f2` / `#b91c1c` |
| `.badge-info` | `var(--bp-light)` / `var(--bp-hover)` |
| `.badge-warn` | `#fef3c7` / `#92400e` |
| `.badge-danger` | `#6d28d9` / `#fff` |

---

## 11. CSS Variables (design tokens)

All defined on `:root` and overridden per-tenant via `document.documentElement.style`:

| Variable | Default value | Usage |
|---|---|---|
| `--bp` | `#4f46e5` | Primary brand / active states |
| `--bp-dark` | `#4338ca` | Darker shade (hover) |
| `--bp-hover` | `#4338ca` | Button hover bg |
| `--bp-mid` | `#c7d2fe` | Mid tint (borders, gradients) |
| `--bp-light` | `#e0e7ff` | Light tint (selected rows, badge bg) |
| `--bp-tint` | `#f5f3ff` | Very light tint (hover bg, input focus bg) |
| `--ba` | `#8b5cf6` | Accent colour |
| `--bg` | `#f0f2f6` | App background |
| `--surface` | `#ffffff` | Card / modal surface |
| `--border` | `#e5e7eb` | Default border |
| `--border-mid` | `#d1d5db` | Slightly stronger border |
| `--radius-sm` | `8px` | Small radius (toolbar, filter) |
| `--radius-lg` | `14px` | Large radius (modal, card) |
| `--shadow-sm` | subtle box-shadow | Toolbar lift |
| `--shadow-lg` | deeper box-shadow | Modal elevation |
| `--text-primary` | `#0f172a` | Main text |
| `--text-muted` | `#64748b` | Secondary / label text |

---

## 12. Line Items Grid (inside forms)

```tsx
<div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 6 }}>
  {/* Header */}
  <div style={{
    display: 'flex', fontWeight: 600, fontSize: '0.73rem', color: '#64748b',
    background: '#f8fafc', padding: '0.35rem 0.5rem', gap: '0.4rem', minWidth: 520,
  }}>
    <span style={{ flex: '2 1 150px' }}>Product / Service</span>
    <span style={{ flex: '0 0 58px' }}>Qty</span>
    <span style={{ flex: '0 0 58px' }}>Unit</span>
    <span style={{ flex: '1 0 80px' }}>Unit Price</span>
    <span style={{ flex: '0 0 55px' }}>Tax %</span>
    <span style={{ flex: '0 0 76px', textAlign: 'right' }}>Total</span>
    <span style={{ width: 28 }}/>  {/* delete button column */}
  </div>
  {items.map((it, idx) => (
    <div key={it.id} className="po-item-row"
      style={{ flexWrap: 'nowrap', minWidth: 520, gap: '0.4rem', borderTop: '1px solid #f1f5f9' }}>
      <SearchCombo …/>
      <input className="po-item-input" type="number" value={it.qty} …/>
      …
      <span className="po-item-total">{INR(it.total)}</span>
      <button className="coa-btn-edit" style={{ color: '#dc2626' }} onClick={() => removeItem(idx)}>
        <X size={12}/>
      </button>
    </div>
  ))}
</div>

{/* Totals block */}
<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end',
  gap: '0.2rem', fontSize: '0.83rem', color: '#475569', marginTop: '0.6rem' }}>
  <span>Subtotal: {INR(subtotal)}</span>
  <span style={{ color: '#0891b2' }}>Tax: + {INR(totalTax)}</span>
  <strong style={{ fontSize: '0.9rem', color: '#1e293b',
    borderTop: '1px solid #e2e8f0', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
    Grand Total: {INR(grandTotal)}
  </strong>
</div>
```

Currency formatter (INR, always 2 decimal places):

```ts
const INR = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })
```

---

## 13. Activity Log & PDF Viewer

Every transactional document tab should include:

```tsx
{/* Activity log button in actions column */}
<button className="coa-btn-edit" style={{ color: '#7c3aed' }}
  onClick={() => setLogDoc(d)} title="Activity Log">
  <Clock size={13}/>
</button>

{/* PDF print button in detail footer */}
<button className="coa-btn-outline" style={{ color: '#0891b2', borderColor: '#0891b2' }}
  onClick={() => setPdfDoc(buildPdf(d))}>
  <Printer size={13}/> View PDF
</button>

{/* At the bottom of the panel JSX */}
{logDoc && (
  <ActivityLogViewer
    docType="purchase-order"
    docId={logDoc.id}
    docNo={logDoc.docNo}
    onClose={() => setLogDoc(null)}
  />
)}
{pdfDoc && (
  <PurchasePdfViewer doc={pdfDoc} brandName="FreeRP" onClose={() => setPdfDoc(null)}/>
)}
```

Log activity on every create / update / delete / status change:

```ts
import { logActivity, buildDiff, buildSummary } from '../../services/activity-log'

// On create
void logActivity({ tenantId, docType: 'purchase-order', docId: created.id, docNo: created.docNo,
  action: 'created', notes: buildSummary([['Vendor', vendorName], ['Total', `₹${total}`]]) || undefined })

// On update
void logActivity({ tenantId, docType: 'purchase-order', docId: updated.id, docNo: updated.docNo,
  action: 'updated', notes: buildDiff([['Status', prev.status, next.status]]) || undefined })

// On status change
void logActivity({ …, action: 'status_changed', notes: `${prev} → ${next}` })
```

---

## 14. RBAC Gate Pattern

```tsx
// In module page props
type Props = { canWrite: boolean; … }

// Guard write actions
{canWrite && <button className="coa-btn-primary"><Plus size={14}/> New</button>}
{canWrite && <td className="coa-actions">…edit/delete buttons…</td>}

// Check in App.tsx
canWrite={userCan('module:write')}
```

Never hide the entire module — show read-only view when `!canWrite`.

---

## 15. Module Registration

New modules go in `MODULE_REGISTRY` (src/App.tsx):

```ts
{ key: 'mymodule', label: 'My Module', title: 'My Module Full Title',
  icon: <SomeIcon size={18}/>, category: 'Operations',
  requiredPermission: 'mymodule:read' }
```

Add the route:

```tsx
<Route path="/mymodule" element={
  !userCan('mymodule:read')
    ? <div className="module-card"><p className="notice">Permission required.</p></div>
    : <MyModulePage canWrite={userCan('mymodule:write')} … />
}/>
```

---

## 16. Quick Reference Checklist

When building a new module, confirm each item:

- [ ] Page root is `<div className="coa-page">`
- [ ] Sub-tabs use `.coa-tab-nav` / `.coa-tab-btn` with `.active`
- [ ] Toolbar with search + date range + status filter + entity filter + New button
- [ ] Table uses `.coa-table-wrap` > `.coa-table`, sticky `<th>`, row `onClick → detail`
- [ ] Status column: inline `<select>` with `statusStyle()` when `canWrite`, badge otherwise
- [ ] Actions column: `.coa-btn-edit` icons, `e.stopPropagation()`
- [ ] Deleted rows: `opacity: 0.65`, `#fff5f5` bg, line-through docNo, `RotateCcw` restore
- [ ] Pagination: `.coa-pagination` with `pageNums()` helper, `PAGE_SIZE = 10`
- [ ] Modal: `.coa-modal-overlay` > `.coa-modal`, gradient header, `Maximize2` toggle
- [ ] Full-page expand: `position: fixed; inset: 0; zIndex: 1100` with Back + Minimize2
- [ ] Form: `.coa-form-grid`, `label` wrapping input, `.coa-form-full` for textarea
- [ ] Required fields: `<span className="req">*</span>` next to label text
- [ ] Form errors: typed `errors` object, `hasError` prop on SearchCombo, dashed red border on items
- [ ] Messages: call `onError(msg)` / `onSuccess(msg)` — no inline banners
- [ ] Confirm delete: `min(400px,95vw)` modal with `coa-btn-danger`
- [ ] Activity log: `logActivity()` on create / update / delete / status change
- [ ] PDF viewer: `buildPdf(d)` → `<PurchasePdfViewer>` or `<SalesPdfViewer>`
- [ ] RBAC: `canWrite` gates all write actions, read-only view always visible
- [ ] Multi-tenant: filter all data by `tenantId`
- [ ] `MODULE_REGISTRY` entry + Route in App.tsx
- [ ] `npm run build` passes with 0 TypeScript errors
