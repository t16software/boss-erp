/**
 * PageSkeleton — animated shimmer placeholder used while API data loads.
 *
 * variant:
 *   'table'   — header + filter bar + table rows  (default, most module pages)
 *   'cards'   — KPI row + two charts              (dashboard)
 *   'form'    — section with labelled fields      (settings / config)
 *   'split'   — left list + right detail panel    (COA, warehouse, etc.)
 *   'workspace' — the module tile grid             (Workspace)
 */

type Variant = 'table' | 'cards' | 'form' | 'split' | 'workspace'

type Props = {
  variant?: Variant
  rows?: number      // number of skeleton rows/items (default: 7)
  title?: string     // optional real title to show while loading
}

function Bone({ w = '100%', h = 16, r = 6, className = '' }: { w?: string | number; h?: number; r?: number; className?: string }) {
  return (
    <div
      className={`ske-bone ${className}`}
      style={{ width: w, height: h, borderRadius: r }}
    />
  )
}

function TableSkeleton({ rows, title }: { rows: number; title?: string }) {
  return (
    <div className="ske-page">
      {/* Page header */}
      <div className="ske-page-header">
        <div className="ske-page-title-row">
          {title
            ? <span className="ske-real-title">{title}</span>
            : <Bone w={180} h={22} />
          }
          <div className="ske-header-actions">
            <Bone w={120} h={32} r={7} />
            <Bone w={90} h={32} r={7} />
          </div>
        </div>
        {/* Tab bar */}
        <div className="ske-tabs">
          {[80, 95, 70, 110].map((w, i) => <Bone key={i} w={w} h={28} r={6} />)}
        </div>
      </div>

      {/* Filter + search bar */}
      <div className="ske-filters">
        <Bone w={220} h={32} r={7} />
        <Bone w={120} h={32} r={7} />
        <Bone w={110} h={32} r={7} />
        <div style={{ flex: 1 }} />
        <Bone w={32} h={32} r={7} />
      </div>

      {/* Table header */}
      <div className="ske-table-head">
        {[30, 160, 120, 100, 90, 80, 70].map((w, i) => <Bone key={i} w={w} h={13} />)}
      </div>

      {/* Table rows */}
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="ske-table-row" style={{ opacity: 1 - i * (0.08) }}>
          <Bone w={20} h={14} r={4} />
          <Bone w={`${30 + (i * 7) % 20}%`} h={14} />
          <Bone w={`${14 + (i * 5) % 10}%`} h={14} />
          <Bone w={`${10 + (i * 3) % 8}%`} h={14} />
          <Bone w={68} h={22} r={99} />
          <div className="ske-row-actions">
            <Bone w={28} h={28} r={6} />
            <Bone w={28} h={28} r={6} />
          </div>
        </div>
      ))}

      {/* Pagination */}
      <div className="ske-pagination">
        <Bone w={160} h={13} />
        <div className="ske-page-btns">
          {[32, 32, 32, 32, 32].map((w, i) => <Bone key={i} w={w} h={32} r={6} />)}
        </div>
      </div>
    </div>
  )
}

function CardsSkeleton() {
  return (
    <div className="ske-page">
      <div className="ske-page-header">
        <div className="ske-page-title-row">
          <Bone w={200} h={22} />
          <div className="ske-header-actions"><Bone w={130} h={32} r={7} /></div>
        </div>
      </div>

      {/* KPI cards */}
      <div className="ske-kpi-row">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="ske-kpi-card">
            <div className="ske-kpi-top">
              <Bone w={32} h={32} r={8} />
              <Bone w={60} h={14} r={99} />
            </div>
            <Bone w={100} h={26} />
            <Bone w={80} h={13} />
            <Bone w={120} h={11} />
          </div>
        ))}
      </div>

      {/* Charts row */}
      <div className="ske-charts-row">
        <div className="ske-chart-wide">
          <div className="ske-chart-head">
            <Bone w={160} h={14} />
            <Bone w={70} h={20} r={99} />
          </div>
          <Bone w="100%" h={180} r={8} />
        </div>
        <div className="ske-chart-medium">
          <div className="ske-chart-head">
            <Bone w={130} h={14} />
            <Bone w={55} h={20} r={99} />
          </div>
          <Bone w="100%" h={180} r={8} />
        </div>
      </div>

      {/* Second row */}
      <div className="ske-charts-row">
        <div className="ske-chart-medium">
          <Bone w="100%" h={160} r={8} />
        </div>
        <div className="ske-chart-wide">
          <Bone w="100%" h={160} r={8} />
        </div>
      </div>
    </div>
  )
}

function FormSkeleton({ rows }: { rows: number }) {
  return (
    <div className="ske-page">
      <div className="ske-page-header">
        <div className="ske-page-title-row">
          <Bone w={200} h={22} />
        </div>
        <div className="ske-tabs">
          {[90, 110, 100, 80].map((w, i) => <Bone key={i} w={w} h={28} r={6} />)}
        </div>
      </div>
      <div className="ske-form-body">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="ske-form-row">
            <div className="ske-form-field">
              <Bone w={100} h={12} />
              <Bone w="100%" h={36} r={7} />
            </div>
            <div className="ske-form-field">
              <Bone w={80} h={12} />
              <Bone w="100%" h={36} r={7} />
            </div>
          </div>
        ))}
        <div className="ske-form-actions">
          <Bone w={100} h={36} r={7} />
          <Bone w={120} h={36} r={7} />
        </div>
      </div>
    </div>
  )
}

function SplitSkeleton({ rows }: { rows: number }) {
  return (
    <div className="ske-page">
      <div className="ske-page-header">
        <div className="ske-page-title-row">
          <Bone w={180} h={22} />
          <div className="ske-header-actions">
            <Bone w={100} h={32} r={7} />
          </div>
        </div>
      </div>
      <div className="ske-split-body">
        {/* Left list */}
        <div className="ske-split-left">
          <Bone w="100%" h={32} r={7} className="ske-mb" />
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="ske-split-item" style={{ opacity: 1 - i * 0.09 }}>
              <Bone w={24} h={24} r={6} />
              <div className="ske-split-item-lines">
                <Bone w={`${60 + (i * 7) % 30}%`} h={13} />
                <Bone w={`${35 + (i * 5) % 20}%`} h={11} />
              </div>
            </div>
          ))}
        </div>
        {/* Right detail */}
        <div className="ske-split-right">
          <Bone w={200} h={20} className="ske-mb" />
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="ske-form-row">
              <div className="ske-form-field">
                <Bone w={90} h={12} />
                <Bone w="100%" h={34} r={7} />
              </div>
              <div className="ske-form-field">
                <Bone w={70} h={12} />
                <Bone w="100%" h={34} r={7} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Same layout classes as WorkspacePage, so the tiles sit exactly where the real ones appear */
function WorkspaceSkeleton({ tiles }: { tiles: number }) {
  return (
    <div className="ws-page ske-ws">
      <div className="ws-toolbar"><Bone w={96} h={28} r={6} /></div>
      <div className="ws-grid">
        {Array.from({ length: tiles }).map((_, i) => (
          <div key={i} className="ske-ws-tile" style={{ animationDelay: `${i * 25}ms` }}>
            <Bone w="46%" h={0} r={14} className="ske-ws-icon" />
            <div className="ske-ws-lines">
              <Bone w="62%" h={12} r={4} />
              <Bone w="44%" h={9} r={4} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PageSkeleton({ variant = 'table', rows = 7, title }: Props) {
  return (
    <div className="ske-root" aria-busy="true" aria-label="Loading…">
      {variant === 'cards' && <CardsSkeleton />}
      {variant === 'table' && <TableSkeleton rows={rows} title={title} />}
      {variant === 'form'  && <FormSkeleton  rows={rows} />}
      {variant === 'split' && <SplitSkeleton rows={rows} />}
      {variant === 'workspace' && <WorkspaceSkeleton tiles={18} />}
    </div>
  )
}

/** Map a ModuleKey to the best skeleton variant */
export function skeletonVariant(moduleKey: string): Variant {
  if (moduleKey === 'workspace') return 'workspace'
  if (moduleKey === 'dashboard') return 'cards'
  if (['coa', 'warehouse', 'settings', 'config', 'localization', 'email', 'extensions'].includes(moduleKey)) return 'split'
  if (['users', 'roles', 'config', 'tenants', 'plans'].includes(moduleKey)) return 'form'
  return 'table'
}
