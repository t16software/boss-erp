import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, Briefcase, Users, CalendarCheck, Star } from 'lucide-react'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { JobOpening, Applicant, JobStatus, ApplicantStage } from '../../types'
import { localToday } from '../../services/dates'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_JOBS: JobOpening[] = [
  { id: 1, title: 'Senior React Developer',   department: 'Engineering', location: 'Bangalore', type: 'Full-time', status: 'Open',   postedAt: '2026-04-01', tenantId: 1 },
  { id: 2, title: 'Marketing Manager',         department: 'Marketing',   location: 'Chennai',   type: 'Full-time', status: 'Open',   postedAt: '2026-04-05', tenantId: 1 },
  { id: 3, title: 'DevOps Engineer',           department: 'Engineering', location: 'Remote',    type: 'Full-time', status: 'Open',   postedAt: '2026-04-10', tenantId: 1 },
  { id: 4, title: 'Content Writer (Intern)',   department: 'Marketing',   location: 'Remote',    type: 'Internship', status: 'Closed', postedAt: '2026-03-01', tenantId: 1 },
]

const SEED_APPLICANTS: Applicant[] = [
  { id: 1, name: 'Aarav Singh',     email: 'aarav@gmail.com',    jobId: 1, stage: 'Offer',      appliedAt: '2026-04-07', tenantId: 1 },
  { id: 2, name: 'Bhavna Patil',    email: 'bhavna@outlook.com', jobId: 1, stage: 'Interview',  appliedAt: '2026-04-08', tenantId: 1 },
  { id: 3, name: 'Chirag Joshi',    email: 'chirag@yahoo.com',   jobId: 2, stage: 'Screening',  appliedAt: '2026-04-10', tenantId: 1 },
  { id: 4, name: 'Divya Narayan',   email: 'divya@gmail.com',    jobId: 3, stage: 'Applied',    appliedAt: '2026-04-12', tenantId: 1 },
  { id: 5, name: 'Eshan Kumar',     email: 'eshan@gmail.com',    jobId: 2, stage: 'Rejected',   appliedAt: '2026-04-06', tenantId: 1 },
  { id: 6, name: 'Fatima Sheikh',   email: 'fatima@gmail.com',   jobId: 3, stage: 'Interview',  appliedAt: '2026-04-13', tenantId: 1 },
]

const JOB_STATUSES: JobStatus[] = ['Open', 'Closed', 'On Hold']
const APPLICANT_STAGES: ApplicantStage[] = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected']
const STAGE_COLORS: Record<ApplicantStage, string> = {
  Applied: '#94a3b8', Screening: '#3b82f6', Interview: '#f59e0b',
  Offer: '#8b5cf6', Hired: '#22c55e', Rejected: '#ef4444',
}

type Tab = 'jobs' | 'applicants'
let _id = 1000
const nextId = () => ++_id

const blankJob = (tenantId: number): Omit<JobOpening, 'id'> => ({ title: '', department: '', location: '', type: 'Full-time', status: 'Open', postedAt: localToday(), tenantId })
const blankApp = (tenantId: number): Omit<Applicant, 'id'> => ({ name: '', email: '', jobId: 1, stage: 'Applied', appliedAt: localToday(), tenantId })

export default function RecruitmentPage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab,       setTab]       = useState<Tab>('jobs')
  const [jobs,      setJobs]      = useState<JobOpening[]>(SEED_JOBS)
  const [applicants, setApplicants] = useState<Applicant[]>(SEED_APPLICANTS)
  const [search,    setSearch]    = useState('')
  const [jobModal,  setJobModal]  = useState<{ open: boolean; item: Omit<JobOpening, 'id'> & { id?: number } } | null>(null)
  const jobFe = useFieldErrors(jobModal?.item)
  const [appModal,  setAppModal]  = useState<{ open: boolean; item: Omit<Applicant,  'id'> & { id?: number } } | null>(null)
  const appFe = useFieldErrors(appModal?.item)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const openPositions  = jobs.filter(j => j.status === 'Open').length
  const totalApps      = applicants.length
  const interviews     = applicants.filter(a => a.stage === 'Interview').length
  const offers         = applicants.filter(a => a.stage === 'Offer' || a.stage === 'Hired').length

  function saveJob(item: NonNullable<typeof jobModal>['item']) {
    if (!jobFe.validate({
      title: !item.title.trim() && 'Job title is required.',
    })) return
    if (item.id) {
      setJobs(p => p.map(j => j.id === item.id ? { ...item, id: item.id! } : j))
      onSuccess('Job opening updated.')
    } else {
      setJobs(p => [...p, { ...item, id: nextId() }])
      onSuccess('Job opening created.')
    }
    setJobModal(null)
  }

  function saveApp(item: NonNullable<typeof appModal>['item']) {
    if (!appFe.validate({
      name: !item.name.trim() && 'Applicant name is required.',
    })) return
    if (item.id) {
      setApplicants(p => p.map(a => a.id === item.id ? { ...item, id: item.id! } : a))
      onSuccess('Applicant updated.')
    } else {
      setApplicants(p => [...p, { ...item, id: nextId() }])
      onSuccess('Applicant added.')
    }
    setAppModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'jobs')       { setJobs(p => p.filter(j => j.id !== id));       onSuccess('Job opening deleted.') }
    if (type === 'applicants') { setApplicants(p => p.filter(a => a.id !== id)); onSuccess('Applicant removed.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredJobs = jobs.filter(j => !q || j.title.toLowerCase().includes(q) || j.department.toLowerCase().includes(q))
  const filteredApps = applicants.filter(a => !q || a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q))
  const jobTitle = (id: number) => jobs.find(j => j.id === id)?.title ?? `Job #${id}`

  const { paged: pagedJobs, pager: pagerJobs } = usePagedRows(filteredJobs, 'job')

  const { paged: pagedApps, pager: pagerApps } = usePagedRows(filteredApps, 'application')

  return (
    <div className="module-card recruitment-shell">
      <div className="recruitment-kpi-row">
        <div className="recruitment-kpi"><div className="recruitment-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><Briefcase size={16}/></div><div><div className="recruitment-kpi-val">{openPositions}</div><div className="recruitment-kpi-lbl">Open Positions</div></div></div>
        <div className="recruitment-kpi"><div className="recruitment-kpi-icon" style={{ background: '#f3e8ff', color: '#7c3aed' }}><Users size={16}/></div><div><div className="recruitment-kpi-val">{totalApps}</div><div className="recruitment-kpi-lbl">Total Applications</div></div></div>
        <div className="recruitment-kpi"><div className="recruitment-kpi-icon" style={{ background: '#fef9c3', color: '#ca8a04' }}><CalendarCheck size={16}/></div><div><div className="recruitment-kpi-val">{interviews}</div><div className="recruitment-kpi-lbl">Interviews Scheduled</div></div></div>
        <div className="recruitment-kpi"><div className="recruitment-kpi-icon" style={{ background: '#f0fdf4', color: '#22c55e' }}><Star size={16}/></div><div><div className="recruitment-kpi-val">{offers}</div><div className="recruitment-kpi-lbl">Offers Made</div></div></div>
      </div>

      <div className="recruitment-toolbar">
        <div className="recruitment-tabs">
          {([['jobs', '💼 Job Openings'], ['applicants', '👤 Applicants']] as const).map(([k, l]) => (
            <button key={k} className={`recruitment-tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        <div className="recruitment-toolbar-right">
          <div className="recruitment-search">
            <Search size={13} className="recruitment-si"/>
            <input maxLength={100} className="recruitment-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="recruitment-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="recruitment-add-btn" onClick={() => {
              if (tab === 'jobs')       setJobModal({ open: true, item: blankJob(tenantId) })
              if (tab === 'applicants') setAppModal({ open: true, item: blankApp(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'jobs' ? 'Job' : 'Applicant'}
            </button>
          )}
        </div>
      </div>

      {tab === 'jobs' && (
        <>
        <div className="recruitment-table-wrap">
          <table className="recruitment-table">
            <thead><tr><th>Title</th><th>Department</th><th>Location</th><th>Type</th><th>Status</th><th>Posted</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedJobs.map(j => (
                <tr key={j.id}>
                  <td><strong>{j.title}</strong></td>
                  <td>{j.department}</td>
                  <td>{j.location}</td>
                  <td>{j.type}</td>
                  <td><span className="recruitment-badge" style={{ background: j.status === 'Open' ? '#dcfce720' : '#fee2e220', color: j.status === 'Open' ? '#22c55e' : '#ef4444' }}>{j.status}</span></td>
                  <td>{j.postedAt}</td>
                  {canWrite && (
                    <td className="recruitment-row-actions">
                      <button className="recruitment-icon-btn" onClick={() => setJobModal({ open: true, item: { ...j } })}><Pencil size={12}/></button>
                      <button className="recruitment-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'jobs', id: j.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredJobs.length === 0 && <tr><td colSpan={7} className="recruitment-empty">No job openings found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerJobs}
        </>
      )}

      {tab === 'applicants' && (
        <>
        <div className="recruitment-table-wrap">
          <table className="recruitment-table">
            <thead><tr><th>Name</th><th>Email</th><th>Applied For</th><th>Stage</th><th>Applied At</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedApps.map(a => (
                <tr key={a.id}>
                  <td><strong>{a.name}</strong></td>
                  <td>{a.email}</td>
                  <td>{jobTitle(a.jobId)}</td>
                  <td><span className="recruitment-badge" style={{ background: STAGE_COLORS[a.stage] + '20', color: STAGE_COLORS[a.stage] }}>{a.stage}</span></td>
                  <td>{a.appliedAt}</td>
                  {canWrite && (
                    <td className="recruitment-row-actions">
                      <button className="recruitment-icon-btn" onClick={() => setAppModal({ open: true, item: { ...a } })}><Pencil size={12}/></button>
                      <button className="recruitment-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'applicants', id: a.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredApps.length === 0 && <tr><td colSpan={6} className="recruitment-empty">No applicants found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerApps}
        </>
      )}

      {jobModal?.open && (
        <div className="recruitment-overlay" onClick={e => { if (e.target === e.currentTarget) setJobModal(null) }}>
          <div className="recruitment-modal">
            <div className="recruitment-modal-hd"><span>{jobModal.item.id ? 'Edit Job Opening' : 'New Job Opening'}</span><button className="coa-modal-close" onClick={() => setJobModal(null)}><X size={15}/></button></div>
            <div className="recruitment-modal-body">
              <div className="recruitment-form-grid">
                <label className="recruitment-form-full">Job Title <span className="req">*</span><input maxLength={255} className={jobFe.cls('title', 'recruitment-input')} value={jobModal.item.title} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, title: e.target.value } })} /><FieldError msg={jobFe.errors.title}/></label>
                <label>Department<input maxLength={255} className="recruitment-input" value={jobModal.item.department} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, department: e.target.value } })} /></label>
                <label>Location<input maxLength={255} className="recruitment-input" value={jobModal.item.location} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, location: e.target.value } })} /></label>
                <label>Type
                  <select className="recruitment-input" value={jobModal.item.type} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, type: e.target.value } })}>
                    {['Full-time', 'Part-time', 'Contract', 'Internship'].map(t => <option key={t}>{t}</option>)}
                  </select>
                </label>
                <label>Status
                  <select className="recruitment-input" value={jobModal.item.status} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, status: e.target.value as JobStatus } })}>
                    {JOB_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Posted At<input className="recruitment-input" type="date" value={jobModal.item.postedAt} onChange={e => setJobModal(p => p && { ...p, item: { ...p.item, postedAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="recruitment-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setJobModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveJob(jobModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {appModal?.open && (
        <div className="recruitment-overlay" onClick={e => { if (e.target === e.currentTarget) setAppModal(null) }}>
          <div className="recruitment-modal">
            <div className="recruitment-modal-hd"><span>{appModal.item.id ? 'Edit Applicant' : 'Add Applicant'}</span><button className="coa-modal-close" onClick={() => setAppModal(null)}><X size={15}/></button></div>
            <div className="recruitment-modal-body">
              <div className="recruitment-form-grid">
                <label>Name <span className="req">*</span><input maxLength={255} className={appFe.cls('name', 'recruitment-input')} value={appModal.item.name} onChange={e => setAppModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /><FieldError msg={appFe.errors.name}/></label>
                <label>Email<input maxLength={120} className="recruitment-input" type="email" value={appModal.item.email} onChange={e => setAppModal(p => p && { ...p, item: { ...p.item, email: e.target.value } })} /></label>
                <label>Applied For
                  <select className="recruitment-input" value={appModal.item.jobId} onChange={e => setAppModal(p => p && { ...p, item: { ...p.item, jobId: parseInt(e.target.value) } })}>
                    {jobs.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
                  </select>
                </label>
                <label>Stage
                  <select className="recruitment-input" value={appModal.item.stage} onChange={e => setAppModal(p => p && { ...p, item: { ...p.item, stage: e.target.value as ApplicantStage } })}>
                    {APPLICANT_STAGES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Applied At<input className="recruitment-input" type="date" value={appModal.item.appliedAt} onChange={e => setAppModal(p => p && { ...p, item: { ...p.item, appliedAt: e.target.value } })} /></label>
              </div>
            </div>
            <div className="recruitment-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setAppModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveApp(appModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="recruitment-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="recruitment-modal recruitment-modal-sm">
            <div className="recruitment-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="recruitment-modal-body"><p style={{ color: '#475569', margin: 0 }}>Delete this record?</p></div>
            <div className="recruitment-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="recruitment-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
