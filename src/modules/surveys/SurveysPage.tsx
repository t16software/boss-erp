import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, ClipboardCheck, BarChart3, MessageSquare, Star } from 'lucide-react'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { Survey, SurveyResponse, SurveyStatus } from '../../types'
import { localToday } from '../../services/dates'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_SURVEYS: Survey[] = [
  { id: 1, title: 'Employee Satisfaction Q1-2026',  description: 'Quarterly employee satisfaction survey',    status: 'Active',   createdAt: '2026-04-01', tenantId: 1 },
  { id: 2, title: 'Customer NPS – April 2026',       description: 'Net Promoter Score survey for customers',   status: 'Active',   createdAt: '2026-04-10', tenantId: 1 },
  { id: 3, title: 'Product Feedback – v2.5',         description: 'Feature and UX feedback on latest release', status: 'Closed',   createdAt: '2026-03-15', tenantId: 1 },
  { id: 4, title: 'Vendor Performance Review',       description: 'Annual vendor rating survey',               status: 'Draft',    createdAt: '2026-04-18', tenantId: 1 },
]

const SEED_RESPONSES: SurveyResponse[] = [
  { id: 1, surveyId: 1, respondent: 'Arjun Mehta',    score: 4, comment: 'Good work environment overall.',          submittedAt: '2026-04-12', tenantId: 1 },
  { id: 2, surveyId: 1, respondent: 'Priya Sharma',   score: 5, comment: 'Excellent team collaboration.',           submittedAt: '2026-04-13', tenantId: 1 },
  { id: 3, surveyId: 2, respondent: 'Neha Iyer',      score: 4, comment: 'Happy with support response times.',      submittedAt: '2026-04-14', tenantId: 1 },
  { id: 4, surveyId: 2, respondent: 'Kiran Rao',      score: 3, comment: 'Billing could be more transparent.',      submittedAt: '2026-04-15', tenantId: 1 },
  { id: 5, surveyId: 3, respondent: 'Rahul Gupta',    score: 5, comment: 'Love the new dashboard.',                 submittedAt: '2026-03-20', tenantId: 1 },
  { id: 6, surveyId: 3, respondent: 'Divya Narayan',  score: 4, comment: 'Performance improved significantly.',     submittedAt: '2026-03-22', tenantId: 1 },
]

const SURVEY_STATUSES: SurveyStatus[] = ['Draft', 'Active', 'Closed']
const STATUS_COLORS: Record<SurveyStatus, string> = {
  Draft: '#94a3b8', Active: '#22c55e', Closed: '#ef4444',
}

type Tab = 'surveys' | 'responses'
let _id = 1200
const nextId = () => ++_id

const blankSurvey = (tenantId: number): Omit<Survey, 'id'> => ({
  title: '', description: '', status: 'Draft', createdAt: localToday(), tenantId,
})
const blankResponse = (tenantId: number): Omit<SurveyResponse, 'id'> => ({
  surveyId: 1, respondent: '', score: 5, comment: '', submittedAt: localToday(), tenantId,
})

function ScoreStars({ score }: { score: number }) {
  return (
    <span style={{ color: '#f59e0b', letterSpacing: 1 }}>
      {'★'.repeat(score)}{'☆'.repeat(5 - score)}
    </span>
  )
}

export default function SurveysPage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab,       setTab]       = useState<Tab>('surveys')
  const [surveys,   setSurveys]   = useState<Survey[]>(SEED_SURVEYS)
  const [responses, setResponses] = useState<SurveyResponse[]>(SEED_RESPONSES)
  const [search,    setSearch]    = useState('')
  const [survModal, setSurvModal] = useState<{ open: boolean; item: Omit<Survey, 'id'> & { id?: number } } | null>(null)
  const survFe = useFieldErrors(survModal?.item)
  const [respModal, setRespModal] = useState<{ open: boolean; item: Omit<SurveyResponse, 'id'> & { id?: number } } | null>(null)
  const respFe = useFieldErrors(respModal?.item)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const totalSurveys  = surveys.length
  const activeSurveys = surveys.filter(s => s.status === 'Active').length
  const totalResp     = responses.length
  const avgScore      = totalResp > 0 ? (responses.reduce((s, r) => s + r.score, 0) / totalResp).toFixed(1) : '—'

  function saveSurvey(item: NonNullable<typeof survModal>['item']) {
    if (!survFe.validate({
      title: !item.title.trim() && 'Survey title is required.',
    })) return
    if (item.id) {
      setSurveys(p => p.map(s => s.id === item.id ? { ...item, id: item.id! } : s))
      onSuccess('Survey updated.')
    } else {
      setSurveys(p => [...p, { ...item, id: nextId() }])
      onSuccess('Survey created.')
    }
    setSurvModal(null)
  }

  function saveResp(item: NonNullable<typeof respModal>['item']) {
    if (!respFe.validate({
      respondent: !item.respondent.trim() && 'Respondent name is required.',
    })) return
    if (item.id) {
      setResponses(p => p.map(r => r.id === item.id ? { ...item, id: item.id! } : r))
      onSuccess('Response updated.')
    } else {
      setResponses(p => [...p, { ...item, id: nextId() }])
      onSuccess('Response recorded.')
    }
    setRespModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'surveys')   { setSurveys(p => p.filter(s => s.id !== id));   onSuccess('Survey deleted.') }
    if (type === 'responses') { setResponses(p => p.filter(r => r.id !== id)); onSuccess('Response deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredSurveys   = surveys.filter(s => !q || s.title.toLowerCase().includes(q))
  const filteredResponses = responses.filter(r => !q || r.respondent.toLowerCase().includes(q) || r.comment?.toLowerCase().includes(q))
  const surveyTitle = (id: number) => surveys.find(s => s.id === id)?.title ?? `Survey #${id}`

  const { paged: pagedSurveys, pager: pagerSurveys } = usePagedRows(filteredSurveys, 'survey')

  const { paged: pagedResponses, pager: pagerResponses } = usePagedRows(filteredResponses, 'response')

  return (
    <div className="module-card surveys-shell">
      <div className="surveys-kpi-row">
        <div className="surveys-kpi"><div className="surveys-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><ClipboardCheck size={16}/></div><div><div className="surveys-kpi-val">{totalSurveys}</div><div className="surveys-kpi-lbl">Total Surveys</div></div></div>
        <div className="surveys-kpi"><div className="surveys-kpi-icon" style={{ background: '#f0fdf4', color: '#22c55e' }}><BarChart3 size={16}/></div><div><div className="surveys-kpi-val">{activeSurveys}</div><div className="surveys-kpi-lbl">Active</div></div></div>
        <div className="surveys-kpi"><div className="surveys-kpi-icon" style={{ background: '#f3e8ff', color: '#7c3aed' }}><MessageSquare size={16}/></div><div><div className="surveys-kpi-val">{totalResp}</div><div className="surveys-kpi-lbl">Total Responses</div></div></div>
        <div className="surveys-kpi"><div className="surveys-kpi-icon" style={{ background: '#fef9c3', color: '#ca8a04' }}><Star size={16}/></div><div><div className="surveys-kpi-val">{avgScore}</div><div className="surveys-kpi-lbl">Avg Score</div></div></div>
      </div>

      <div className="surveys-toolbar">
        <div className="surveys-tabs">
          {([['surveys', '📋 Surveys'], ['responses', '💬 Responses']] as const).map(([k, l]) => (
            <button key={k} className={`surveys-tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        <div className="surveys-toolbar-right">
          <div className="surveys-search">
            <Search size={13} className="surveys-si"/>
            <input maxLength={100} className="surveys-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="surveys-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="surveys-add-btn" onClick={() => {
              if (tab === 'surveys')   setSurvModal({ open: true, item: blankSurvey(tenantId) })
              if (tab === 'responses') setRespModal({ open: true, item: blankResponse(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'surveys' ? 'Survey' : 'Response'}
            </button>
          )}
        </div>
      </div>

      {tab === 'surveys' && (
        <>
        <div className="surveys-table-wrap">
          <table className="surveys-table">
            <thead><tr><th>Title</th><th>Description</th><th>Status</th><th>Responses</th><th>Created</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedSurveys.map(s => (
                <tr key={s.id}>
                  <td><strong>{s.title}</strong></td>
                  <td style={{ color: '#64748b', fontSize: 13 }}>{s.description}</td>
                  <td><span className="surveys-badge" style={{ background: STATUS_COLORS[s.status] + '20', color: STATUS_COLORS[s.status] }}>{s.status}</span></td>
                  <td>{responses.filter(r => r.surveyId === s.id).length}</td>
                  <td>{s.createdAt}</td>
                  {canWrite && (
                    <td className="surveys-row-actions">
                      <button className="surveys-icon-btn" onClick={() => setSurvModal({ open: true, item: { ...s } })}><Pencil size={12}/></button>
                      <button className="surveys-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'surveys', id: s.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredSurveys.length === 0 && <tr><td colSpan={6} className="surveys-empty">No surveys found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerSurveys}
        </>
      )}

      {tab === 'responses' && (
        <>
        <div className="surveys-table-wrap">
          <table className="surveys-table">
            <thead><tr><th>Respondent</th><th>Survey</th><th>Score</th><th>Comment</th><th>Submitted</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedResponses.map(r => (
                <tr key={r.id}>
                  <td><strong>{r.respondent}</strong></td>
                  <td style={{ fontSize: 13, color: '#475569' }}>{surveyTitle(r.surveyId)}</td>
                  <td><ScoreStars score={r.score} /></td>
                  <td style={{ color: '#64748b', fontSize: 13 }}>{r.comment ?? '—'}</td>
                  <td>{r.submittedAt}</td>
                  {canWrite && (
                    <td className="surveys-row-actions">
                      <button className="surveys-icon-btn" onClick={() => setRespModal({ open: true, item: { ...r } })}><Pencil size={12}/></button>
                      <button className="surveys-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'responses', id: r.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredResponses.length === 0 && <tr><td colSpan={6} className="surveys-empty">No responses found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerResponses}
        </>
      )}

      {survModal?.open && (
        <div className="surveys-overlay" onClick={e => { if (e.target === e.currentTarget) setSurvModal(null) }}>
          <div className="surveys-modal">
            <div className="surveys-modal-hd"><span>{survModal.item.id ? 'Edit Survey' : 'New Survey'}</span><button className="coa-modal-close" onClick={() => setSurvModal(null)}><X size={15}/></button></div>
            <div className="surveys-modal-body">
              <div className="surveys-form-grid">
                <label className="surveys-form-full">Title <span className="req">*</span><input maxLength={255} className={survFe.cls('title', 'surveys-input')} value={survModal.item.title} onChange={e => setSurvModal(p => p && { ...p, item: { ...p.item, title: e.target.value } })} /><FieldError msg={survFe.errors.title}/></label>
                <label className="surveys-form-full">Description<textarea maxLength={2000} className="surveys-input surveys-textarea" rows={2} value={survModal.item.description} onChange={e => setSurvModal(p => p && { ...p, item: { ...p.item, description: e.target.value } })} /></label>
                <label>Status
                  <select className="surveys-input" value={survModal.item.status} onChange={e => setSurvModal(p => p && { ...p, item: { ...p.item, status: e.target.value as SurveyStatus } })}>
                    {SURVEY_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Created At<input className="surveys-input" type="date" value={survModal.item.createdAt} onChange={e => setSurvModal(p => p && { ...p, item: { ...p.item, createdAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="surveys-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setSurvModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveSurvey(survModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {respModal?.open && (
        <div className="surveys-overlay" onClick={e => { if (e.target === e.currentTarget) setRespModal(null) }}>
          <div className="surveys-modal">
            <div className="surveys-modal-hd"><span>{respModal.item.id ? 'Edit Response' : 'Add Response'}</span><button className="coa-modal-close" onClick={() => setRespModal(null)}><X size={15}/></button></div>
            <div className="surveys-modal-body">
              <div className="surveys-form-grid">
                <label>Respondent <span className="req">*</span><input maxLength={255} className={respFe.cls('respondent', 'surveys-input')} value={respModal.item.respondent} onChange={e => setRespModal(p => p && { ...p, item: { ...p.item, respondent: e.target.value } })} /><FieldError msg={respFe.errors.respondent}/></label>
                <label>Survey
                  <select className="surveys-input" value={respModal.item.surveyId} onChange={e => setRespModal(p => p && { ...p, item: { ...p.item, surveyId: parseInt(e.target.value) } })}>
                    {surveys.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                </label>
                <label>Score (1-5)<input className="surveys-input" type="number" min={1} max={5} value={respModal.item.score} onChange={e => setRespModal(p => p && { ...p, item: { ...p.item, score: Math.min(5, Math.max(1, parseInt(e.target.value) || 1)) } })} /></label>
                <label>Submitted At<input className="surveys-input" type="date" value={respModal.item.submittedAt} onChange={e => setRespModal(p => p && { ...p, item: { ...p.item, submittedAt: e.target.value } })} /></label>
                <label className="surveys-form-full">Comment<textarea maxLength={2000} className="surveys-input surveys-textarea" rows={2} value={respModal.item.comment ?? ''} onChange={e => setRespModal(p => p && { ...p, item: { ...p.item, comment: e.target.value } })} /></label>
              </div>
            </div>
            <div className="surveys-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setRespModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveResp(respModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="surveys-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="surveys-modal surveys-modal-sm">
            <div className="surveys-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="surveys-modal-body"><p style={{ color: '#475569', margin: 0 }}>Delete this record?</p></div>
            <div className="surveys-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="surveys-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
