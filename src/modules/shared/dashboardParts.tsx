/**
 * Dashboard building blocks — the app standard for overview pages (main Dashboard, POS dashboard…).
 * Stat cards, section cards, change badges, sparklines, legends, status pills and number formats.
 */
import type React from 'react'
import { TrendingUp, TrendingDown } from 'lucide-react'
import { ResponsiveContainer, AreaChart, Area } from 'recharts'
import './DashboardPage.css'

// ─── Small building blocks ─────────────────────────────────────────────────────
export function Delta({ value, label, invert = false }: { value: number | null; label: string; invert?: boolean }) {
  if (value === null) return <span className="db-delta neutral">New vs {label}</span>
  const up = value >= 0
  const good = invert ? !up : up
  return (
    <span className={`db-delta ${value === 0 ? 'neutral' : good ? 'good' : 'bad'}`}>
      {up ? <TrendingUp size={12}/> : <TrendingDown size={12}/>}
      {Math.abs(value).toFixed(1)}% <span className="db-delta-label">vs {label}</span>
    </span>
  )
}

export function Sparkline({ data, color, id }: { data: number[]; color: string; id: string }) {
  const series = data.map((v, i) => ({ i, v }))
  return (
    <div className="db-spark" aria-hidden>
      <ResponsiveContainer width="100%" height={36}>
        <AreaChart data={series} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={color} stopOpacity={0.25}/>
              <stop offset="100%" stopColor={color} stopOpacity={0}/>
            </linearGradient>
          </defs>
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.6} fill={`url(#${id})`} dot={false} isAnimationActive={false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface StatCardProps {
  icon: React.ReactNode
  tone: 'indigo' | 'amber' | 'green' | 'violet' | 'rose'
  label: string
  value: string
  sub: React.ReactNode
  delta?: React.ReactNode
  spark?: React.ReactNode
}
/** Summary card — display only */
export function StatCard({ icon, tone, label, value, sub, delta, spark }: StatCardProps) {
  return (
    <div className={`db-stat tone-${tone}`}>
      <div className="db-stat-head">
        <span className="db-stat-icon">{icon}</span>
        <span className="db-stat-label">{label}</span>
      </div>
      <div className="db-stat-value">{value}</div>
      <div className="db-stat-foot">
        <div className="db-stat-meta">
          {delta}
          <span className="db-stat-sub">{sub}</span>
        </div>
        {spark}
      </div>
    </div>
  )
}

export function Card({ title, subtitle, action, children, className = '' }: {
  title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string
}) {
  return (
    <section className={`db-card ${className}`}>
      <header className="db-card-head">
        <div>
          <h3 className="db-card-title">{title}</h3>
          {subtitle && <p className="db-card-sub">{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

export function LegendDot({ color, label }: { color: string; label: string }) {
  return <span className="db-legend-item"><span className="db-legend-dot" style={{ background: color }}/>{label}</span>
}

const STATUS_TONE: Record<string, string> = {
  Paid: 'green', Overdue: 'red', Void: 'red', Posted: 'indigo', Draft: 'gray', Cancelled: 'gray',
}
export function StatusPill({ status }: { status: string }) {
  return <span className={`db-pill ${STATUS_TONE[status] ?? 'gray'}`}>{status}</span>
}

