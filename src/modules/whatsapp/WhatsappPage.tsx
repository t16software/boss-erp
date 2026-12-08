import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, MessageCircle, CheckCircle2, Eye, AlertCircle } from 'lucide-react'
import type { WaMessage, WaCampaign, WaMessageStatus, WaCampaignStatus } from '../../types'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_MESSAGES: WaMessage[] = [
  { id: 1, to: '+919876543210', name: 'Arjun Mehta',   message: 'Your invoice #INV-001 is ready. Please check your email.',  status: 'Read',      sentAt: '2026-04-20 10:15', tenantId: 1 },
  { id: 2, to: '+919123456789', name: 'Priya Sharma',  message: 'Payment reminder: 25,000 due on April 25.',               status: 'Delivered', sentAt: '2026-04-20 11:00', tenantId: 1 },
  { id: 3, to: '+919988776655', name: 'Kiran Rao',     message: 'Your order #ORD-045 has been dispatched.',                  status: 'Sent',      sentAt: '2026-04-21 09:30', tenantId: 1 },
  { id: 4, to: '+919001234567', name: 'Neha Iyer',     message: 'OTP for login: 847291. Valid for 10 minutes.',              status: 'Read',      sentAt: '2026-04-21 14:22', tenantId: 1 },
  { id: 5, to: '+919765432100', name: 'Rahul Gupta',   message: 'Service appointment confirmed for April 28.',              status: 'Failed',    sentAt: '2026-04-21 15:00', tenantId: 1 },
]

const SEED_CAMPAIGNS: WaCampaign[] = [
  { id: 1, name: 'April Sale Announcement',    template: 'PROMO_TEMPLATE_01', recipients: 1250, status: 'Sent',      scheduledAt: '2026-04-01 09:00', sentAt: '2026-04-01 09:05', tenantId: 1 },
  { id: 2, name: 'Invoice Due Reminder',       template: 'INVOICE_REMINDER',  recipients: 342,  status: 'Sent',      scheduledAt: '2026-04-15 10:00', sentAt: '2026-04-15 10:02', tenantId: 1 },
  { id: 3, name: 'New Feature Announcement',   template: 'FEATURE_LAUNCH',    recipients: 2800, status: 'Scheduled', scheduledAt: '2026-05-01 09:00', tenantId: 1 },
  { id: 4, name: 'Customer Satisfaction NPS',  template: 'NPS_SURVEY',        recipients: 500,  status: 'Draft',     scheduledAt: '2026-05-10 11:00', tenantId: 1 },
]

const MSG_STATUSES: WaMessageStatus[] = ['Sent', 'Delivered', 'Read', 'Failed']
const CAMPAIGN_STATUSES: WaCampaignStatus[] = ['Draft', 'Scheduled', 'Sent', 'Failed']

const MSG_STATUS_COLORS: Record<WaMessageStatus, string> = {
  Sent: '#3b82f6', Delivered: '#f59e0b', Read: '#22c55e', Failed: '#ef4444',
}
const CAMP_STATUS_COLORS: Record<WaCampaignStatus, string> = {
  Draft: '#94a3b8', Scheduled: '#3b82f6', Sent: '#22c55e', Failed: '#ef4444',
}

type Tab = 'messages' | 'campaigns'
let _id = 800
const nextId = () => ++_id

const blankMsg  = (tenantId: number): Omit<WaMessage,  'id'> => ({ to: '', name: '', message: '', status: 'Sent', sentAt: new Date().toISOString().slice(0, 16).replace('T', ' '), tenantId })
const blankCamp = (tenantId: number): Omit<WaCampaign, 'id'> => ({ name: '', template: '', recipients: 0, status: 'Draft', scheduledAt: '', tenantId })

export default function WhatsappPage({ canWrite, tenantId, onSuccess, onError }: Props) {
  const [tab, setTab] = useState<Tab>('messages')
  const [messages,   setMessages]   = useState<WaMessage[]>(SEED_MESSAGES)
  const [campaigns,  setCampaigns]  = useState<WaCampaign[]>(SEED_CAMPAIGNS)
  const [search, setSearch]         = useState('')

  const [msgModal,  setMsgModal]  = useState<{ open: boolean; item: Omit<WaMessage,  'id'> & { id?: number } } | null>(null)
  const [campModal, setCampModal] = useState<{ open: boolean; item: Omit<WaCampaign, 'id'> & { id?: number } } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const sent      = messages.filter(m => m.status !== 'Failed').length
  const delivered = messages.filter(m => m.status === 'Delivered' || m.status === 'Read').length
  const readCount = messages.filter(m => m.status === 'Read').length
  const failed    = messages.filter(m => m.status === 'Failed').length

  function saveMsg(item: NonNullable<typeof msgModal>['item']) {
    if (!item.to.trim()) { onError('Phone number is required.'); return }
    if (item.id) {
      setMessages(p => p.map(m => m.id === item.id ? { ...item, id: item.id! } : m))
      onSuccess('Message updated.')
    } else {
      setMessages(p => [...p, { ...item, id: nextId() }])
      onSuccess('Message logged.')
    }
    setMsgModal(null)
  }

  function saveCamp(item: NonNullable<typeof campModal>['item']) {
    if (!item.name.trim()) { onError('Campaign name is required.'); return }
    if (item.id) {
      setCampaigns(p => p.map(c => c.id === item.id ? { ...item, id: item.id! } : c))
      onSuccess('Campaign updated.')
    } else {
      setCampaigns(p => [...p, { ...item, id: nextId() }])
      onSuccess('Campaign created.')
    }
    setCampModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'messages')  { setMessages(p => p.filter(m => m.id !== id));  onSuccess('Message deleted.') }
    if (type === 'campaigns') { setCampaigns(p => p.filter(c => c.id !== id)); onSuccess('Campaign deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredMsgs  = messages.filter(m => !q || m.name.toLowerCase().includes(q) || m.to.includes(q))
  const filteredCamps = campaigns.filter(c => !q || c.name.toLowerCase().includes(q) || c.template.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'messages',  label: '💬 Messages' },
    { key: 'campaigns', label: '📢 Campaigns' },
  ]

  return (
    <div className="module-card whatsapp-shell">
      <div className="whatsapp-kpi-row">
        <div className="whatsapp-kpi"><div className="whatsapp-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><MessageCircle size={16}/></div><div><div className="whatsapp-kpi-val">{sent}</div><div className="whatsapp-kpi-lbl">Messages Sent</div></div></div>
        <div className="whatsapp-kpi"><div className="whatsapp-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><CheckCircle2 size={16}/></div><div><div className="whatsapp-kpi-val">{delivered}</div><div className="whatsapp-kpi-lbl">Delivered</div></div></div>
        <div className="whatsapp-kpi"><div className="whatsapp-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Eye size={16}/></div><div><div className="whatsapp-kpi-val">{readCount}</div><div className="whatsapp-kpi-lbl">Read</div></div></div>
        <div className="whatsapp-kpi"><div className="whatsapp-kpi-icon" style={{ background: '#fee2e2', color: '#ef4444' }}><AlertCircle size={16}/></div><div><div className="whatsapp-kpi-val">{failed}</div><div className="whatsapp-kpi-lbl">Failed</div></div></div>
      </div>

      <div className="whatsapp-toolbar">
        <div className="whatsapp-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`whatsapp-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="whatsapp-toolbar-right">
          <div className="whatsapp-search">
            <Search size={13} className="whatsapp-si"/>
            <input className="whatsapp-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="whatsapp-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="whatsapp-add-btn" onClick={() => {
              if (tab === 'messages')  setMsgModal({ open: true, item: blankMsg(tenantId) })
              if (tab === 'campaigns') setCampModal({ open: true, item: blankCamp(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'messages' ? 'Message' : 'Campaign'}
            </button>
          )}
        </div>
      </div>

      {tab === 'messages' && (
        <div className="whatsapp-table-wrap">
          <table className="whatsapp-table">
            <thead><tr><th>To</th><th>Name</th><th>Message</th><th>Status</th><th>Sent At</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredMsgs.map(m => (
                <tr key={m.id}>
                  <td>{m.to}</td>
                  <td><strong>{m.name}</strong></td>
                  <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.message}>{m.message.slice(0, 60)}{m.message.length > 60 ? '…' : ''}</td>
                  <td><span className="whatsapp-badge" style={{ background: MSG_STATUS_COLORS[m.status] + '20', color: MSG_STATUS_COLORS[m.status] }}>{m.status}</span></td>
                  <td>{m.sentAt}</td>
                  {canWrite && (
                    <td className="whatsapp-row-actions">
                      <button className="whatsapp-icon-btn" onClick={() => setMsgModal({ open: true, item: { ...m } })}><Pencil size={12}/></button>
                      <button className="whatsapp-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'messages', id: m.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredMsgs.length === 0 && <tr><td colSpan={6} className="whatsapp-empty">No messages found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'campaigns' && (
        <div className="whatsapp-table-wrap">
          <table className="whatsapp-table">
            <thead><tr><th>Campaign</th><th>Template</th><th>Recipients</th><th>Status</th><th>Scheduled</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {filteredCamps.map(c => (
                <tr key={c.id}>
                  <td><strong>{c.name}</strong></td>
                  <td>{c.template}</td>
                  <td>{c.recipients.toLocaleString()}</td>
                  <td><span className="whatsapp-badge" style={{ background: CAMP_STATUS_COLORS[c.status] + '20', color: CAMP_STATUS_COLORS[c.status] }}>{c.status}</span></td>
                  <td>{c.scheduledAt}</td>
                  {canWrite && (
                    <td className="whatsapp-row-actions">
                      <button className="whatsapp-icon-btn" onClick={() => setCampModal({ open: true, item: { ...c } })}><Pencil size={12}/></button>
                      <button className="whatsapp-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'campaigns', id: c.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredCamps.length === 0 && <tr><td colSpan={6} className="whatsapp-empty">No campaigns found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {msgModal?.open && (
        <div className="whatsapp-overlay" onClick={e => { if (e.target === e.currentTarget) setMsgModal(null) }}>
          <div className="whatsapp-modal">
            <div className="whatsapp-modal-hd"><span>{msgModal.item.id ? 'Edit Message' : 'Log Message'}</span><button className="coa-modal-close" onClick={() => setMsgModal(null)}><X size={15}/></button></div>
            <div className="whatsapp-modal-body">
              <div className="whatsapp-form-grid">
                <label>Phone *<input className="whatsapp-input" value={msgModal.item.to} onChange={e => setMsgModal(p => p && { ...p, item: { ...p.item, to: e.target.value } })} /></label>
                <label>Name<input className="whatsapp-input" value={msgModal.item.name} onChange={e => setMsgModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /></label>
                <label className="whatsapp-form-full">Message<textarea className="whatsapp-input whatsapp-textarea" rows={3} value={msgModal.item.message} onChange={e => setMsgModal(p => p && { ...p, item: { ...p.item, message: e.target.value } })} /></label>
                <label>Status
                  <select className="whatsapp-input" value={msgModal.item.status} onChange={e => setMsgModal(p => p && { ...p, item: { ...p.item, status: e.target.value as WaMessageStatus } })}>
                    {MSG_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Sent At<input className="whatsapp-input" value={msgModal.item.sentAt} onChange={e => setMsgModal(p => p && { ...p, item: { ...p.item, sentAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="whatsapp-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setMsgModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveMsg(msgModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {campModal?.open && (
        <div className="whatsapp-overlay" onClick={e => { if (e.target === e.currentTarget) setCampModal(null) }}>
          <div className="whatsapp-modal">
            <div className="whatsapp-modal-hd"><span>{campModal.item.id ? 'Edit Campaign' : 'New Campaign'}</span><button className="coa-modal-close" onClick={() => setCampModal(null)}><X size={15}/></button></div>
            <div className="whatsapp-modal-body">
              <div className="whatsapp-form-grid">
                <label>Campaign Name *<input className="whatsapp-input" value={campModal.item.name} onChange={e => setCampModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /></label>
                <label>Template<input className="whatsapp-input" value={campModal.item.template} onChange={e => setCampModal(p => p && { ...p, item: { ...p.item, template: e.target.value } })} /></label>
                <label>Recipients<input className="whatsapp-input" type="number" min={0} value={campModal.item.recipients} onChange={e => setCampModal(p => p && { ...p, item: { ...p.item, recipients: parseInt(e.target.value) || 0 } })} /></label>
                <label>Status
                  <select className="whatsapp-input" value={campModal.item.status} onChange={e => setCampModal(p => p && { ...p, item: { ...p.item, status: e.target.value as WaCampaignStatus } })}>
                    {CAMPAIGN_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label className="whatsapp-form-full">Scheduled At<input className="whatsapp-input" value={campModal.item.scheduledAt} onChange={e => setCampModal(p => p && { ...p, item: { ...p.item, scheduledAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="whatsapp-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setCampModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveCamp(campModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="whatsapp-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="whatsapp-modal whatsapp-modal-sm">
            <div className="whatsapp-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="whatsapp-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this record?</p></div>
            <div className="whatsapp-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="whatsapp-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
