/**
 * CRM — record types, colours and small formatters shared by the CRM page and the pipeline board.
 */
import type { CrmLeadStatus, CrmDealStage, CrmActivityType } from '../../types'
import { localToday } from '../../services/dates'

export type DealPriority = 'Low' | 'Medium' | 'High' | 'Hot'
export type Lead = {
  id: number; name: string; company: string; email: string; phone: string; source: string; status: CrmLeadStatus; assignedTo: string; notes: string; createdAt: string
  /** Lead capture: where it came from and how often the same person submitted */
  channelId?: number | null; campaign?: string; adName?: string; message?: string; utm?: Record<string, string>; submissions?: number; lastSubmittedAt?: string | null
}
export type ChannelKind = 'meta' | 'google' | 'linkedin' | 'tiktok' | 'website' | 'webhook'
export type LeadChannel = {
  id: number; name: string; kind: ChannelKind; active: boolean; assignTo: string; autoTask: boolean; leadCount: number; lastLeadAt: string | null; createdAt: string
  endpoint: string; verifyToken: string; googleKey: string; hasPageToken: boolean; hasAppSecret: boolean
  /** Used when a lead arrives without a campaign; Google Ads campaign ID → name */
  defaultCampaign: string; campaignNames: Record<string, string>
}
export type CaptureEvent = {
  id: number; channelId: number | null; channelName: string | null; channelKind: ChannelKind | null; source: string
  status: 'created' | 'duplicate' | 'test' | 'rejected' | 'error'; message: string; leadId: number | null; leadName: string | null; payload: Record<string, unknown>; receivedAt: string
}
export type Deal = {
  id: number; title: string; contactName: string; company: string; value: number; stage: CrmDealStage; probability: number
  expectedCloseDate: string | null; assignedTo: string; createdAt: string; closedAt: string | null
  priority: DealPriority; description: string; lostReason: string; customerId: number | null
}
export type Contact = { id: number; name: string; company: string; position: string; email: string; phone: string; source: string; tags: string[]; createdAt: string }
export type Activity = { id: number; type: CrmActivityType; subject: string; description: string; relatedTo: string; dueDate: string | null; done: boolean; createdBy: string; dealId: number | null; createdAt: string }
export type StageMove = { id: number; dealId: number; fromStage: CrmDealStage | null; toStage: CrmDealStage; changedBy: string; changedAt: string }
/** The fields of a customer the CRM needs (a won deal is linked to one) */
export type CustomerRef = { id: number; code: string; name: string; phone?: string; email?: string }

export const LEAD_STATUSES: CrmLeadStatus[] = ['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted']
export const DEAL_STAGES: CrmDealStage[] = ['Prospecting', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']
export const OPEN_STAGES: CrmDealStage[] = ['Prospecting', 'Proposal', 'Negotiation']
export const ACTIVITY_TYPES: CrmActivityType[] = ['Call', 'Email', 'Meeting', 'Note', 'Task']
export const PRIORITIES: DealPriority[] = ['Hot', 'High', 'Medium', 'Low']
export const SOURCES = ['Facebook Ads', 'Instagram Ads', 'Google Ads', 'LinkedIn Ads', 'TikTok Ads', 'Website', 'WhatsApp', 'Email', 'Referral', 'Cold Call', 'LinkedIn', 'Event', 'Walk-in', 'Import', 'Other']
/** Sources that are paid ads (used for the "from ads" figures) */
export const AD_SOURCES = ['Facebook Ads', 'Instagram Ads', 'Google Ads', 'LinkedIn Ads', 'TikTok Ads']
/** Brand-ish colour + short mark for each source badge */
export const SOURCE_STYLE: Record<string, { color: string; mark: string }> = {
  'Facebook Ads': { color: '#1877f2', mark: 'f' }, 'Instagram Ads': { color: '#d62976', mark: 'IG' }, 'Google Ads': { color: '#ea4335', mark: 'G' },
  'LinkedIn Ads': { color: '#0a66c2', mark: 'in' }, LinkedIn: { color: '#0a66c2', mark: 'in' }, 'TikTok Ads': { color: '#111827', mark: 'TT' },
  Website: { color: '#0891b2', mark: 'W' }, WhatsApp: { color: '#16a34a', mark: 'WA' }, Email: { color: '#2563eb', mark: '@' },
  Referral: { color: '#7c3aed', mark: 'R' }, 'Cold Call': { color: '#d97706', mark: 'C' }, Event: { color: '#db2777', mark: 'E' },
  'Walk-in': { color: '#0d9488', mark: 'WI' }, Import: { color: '#475569', mark: 'CSV' }, Other: { color: '#64748b', mark: '•' },
}
/** Sources drawn with their real brand logo (brandIcons.tsx) */
export const BRAND_SOURCES = new Set(['Facebook Ads', 'Instagram Ads', 'Google Ads', 'LinkedIn Ads', 'LinkedIn', 'TikTok Ads', 'WhatsApp'])
export const sourceStyle = (s: string) => SOURCE_STYLE[s] ?? { color: '#64748b', mark: (s.trim()[0] ?? '•').toUpperCase() }
export const LOST_REASONS = ['Price too high', 'Went with a competitor', 'No budget', 'No response', 'Requirement changed', 'Timing not right']

export const STAGE_COLORS: Record<CrmDealStage, string> = { Prospecting: '#3b82f6', Proposal: '#f59e0b', Negotiation: '#8b5cf6', 'Closed Won': '#16a34a', 'Closed Lost': '#dc2626' }
export const PRIORITY_COLORS: Record<DealPriority, string> = { Hot: '#e11d48', High: '#f97316', Medium: '#3b82f6', Low: '#94a3b8' }
export const LEAD_COLORS: Record<CrmLeadStatus, string> = { New: '#3b82f6', Contacted: '#f59e0b', Qualified: '#16a34a', Unqualified: '#dc2626', Converted: '#7c3aed' }
export const TYPE_COLORS: Record<CrmActivityType, string> = { Call: '#0891b2', Email: '#2563eb', Meeting: '#7c3aed', Note: '#64748b', Task: '#d97706' }
/** Typical win chance for a stage, used when a deal is moved */
export const STAGE_PROBABILITY: Record<CrmDealStage, number> = { Prospecting: 25, Proposal: 50, Negotiation: 75, 'Closed Won': 100, 'Closed Lost': 0 }

export const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`
export function short(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}
export const day = (d?: string | null) => d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
export const dayShort = (d?: string | null) => d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—'
export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')
export const tint = (c: string) => ({ background: c + '1a', color: c, border: 'none', fontWeight: 600 })
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')
export const isOpen = (d: Deal) => d.stage !== 'Closed Won' && d.stage !== 'Closed Lost'
export const fixDeal = (d: Deal): Deal => ({ ...d, value: Number(d.value) || 0, priority: d.priority ?? 'Medium', description: d.description ?? '', lostReason: d.lostReason ?? '', customerId: d.customerId ?? null })

/** How close an open deal is to its expected close date */
export function closeState(d: Deal): 'overdue' | 'soon' | 'ok' | 'none' {
  if (!d.expectedCloseDate || !isOpen(d)) return 'none'
  const today = localToday()
  const due = d.expectedCloseDate.slice(0, 10)
  if (due < today) return 'overdue'
  const days = (Date.parse(`${due}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 864e5
  return days <= 7 ? 'soon' : 'ok'
}
