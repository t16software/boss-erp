import { useState } from 'react'
import { Plus, X, Search, Pencil, Trash2, KanbanSquare, Activity, CheckCircle2, DollarSign } from 'lucide-react'
import { useFieldErrors, FieldError } from '../shared/fieldErrors'
import type { Project, ProjectTask, ProjectStatus, TaskStatus } from '../../types'
import { usePagedRows } from '../shared/tableUtils'

type Props = {
  canWrite: boolean
  tenantId: number
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
}

const SEED_PROJECTS: Project[] = [
  { id: 1, name: 'ERP Implementation Phase 1', client: 'TechVision Ltd',    manager: 'Ravi Kumar',  status: 'Active',    startDate: '2026-01-15', dueDate: '2026-06-30', budget: 1200000, spent: 480000,  completion: 40, tenantId: 1 },
  { id: 2, name: 'Website Redesign',           client: 'InnoSoft Pvt Ltd', manager: 'Priya Nair',  status: 'Completed', startDate: '2025-10-01', dueDate: '2026-02-28', budget: 350000,  spent: 342000,  completion: 100, tenantId: 1 },
  { id: 3, name: 'Mobile App Development',     client: 'GlobalEdge Inc',   manager: 'Arjun Singh', status: 'Planning',  startDate: '2026-05-01', dueDate: '2026-12-31', budget: 800000,  spent: 25000,   completion: 3,  tenantId: 1 },
  { id: 4, name: 'Data Migration Project',     client: 'FutureMart Co',    manager: 'Meena Reddy', status: 'On Hold',   startDate: '2026-02-10', dueDate: '2026-04-30', budget: 180000,  spent: 95000,   completion: 52, tenantId: 1 },
  { id: 5, name: 'Security Audit 2026',        client: 'Internal',         manager: 'Suresh Patel',status: 'Active',    startDate: '2026-04-01', dueDate: '2026-04-30', budget: 90000,   spent: 62000,   completion: 68, tenantId: 1 },
]

const SEED_TASKS: ProjectTask[] = [
  { id: 1, projectId: 1, title: 'Requirement Gathering',    assignee: 'Ravi Kumar',  status: 'Done',        dueDate: '2026-01-31', priority: 'High',   tenantId: 1 },
  { id: 2, projectId: 1, title: 'Database Schema Design',   assignee: 'Arjun Singh', status: 'In Progress', dueDate: '2026-04-30', priority: 'High',   tenantId: 1 },
  { id: 3, projectId: 1, title: 'UI Wireframes',            assignee: 'Priya Nair',  status: 'Review',      dueDate: '2026-04-25', priority: 'Medium', tenantId: 1 },
  { id: 4, projectId: 3, title: 'App Architecture Design',  assignee: 'Arjun Singh', status: 'Todo',        dueDate: '2026-05-15', priority: 'High',   tenantId: 1 },
  { id: 5, projectId: 5, title: 'Vulnerability Assessment', assignee: 'Suresh Patel',status: 'In Progress', dueDate: '2026-04-20', priority: 'High',   tenantId: 1 },
  { id: 6, projectId: 5, title: 'Penetration Testing',      assignee: 'Suresh Patel',status: 'Todo',        dueDate: '2026-04-28', priority: 'Medium', tenantId: 1 },
]

const PROJECT_STATUSES: ProjectStatus[] = ['Planning', 'Active', 'On Hold', 'Completed', 'Cancelled']
const TASK_STATUSES: TaskStatus[] = ['Todo', 'In Progress', 'Review', 'Done']

const PROJECT_STATUS_COLORS: Record<ProjectStatus, string> = {
  Planning: '#3b82f6', Active: '#22c55e', 'On Hold': '#f59e0b', Completed: '#8b5cf6', Cancelled: '#ef4444',
}
const TASK_STATUS_COLORS: Record<TaskStatus, string> = {
  Todo: '#94a3b8', 'In Progress': '#3b82f6', Review: '#f59e0b', Done: '#22c55e',
}
const PRIORITY_COLORS: Record<'Low' | 'Medium' | 'High', string> = {
  Low: '#22c55e', Medium: '#f59e0b', High: '#ef4444',
}

type Tab = 'projects' | 'tasks'
let _id = 500
const nextId = () => ++_id

const blankProject = (tenantId: number): Omit<Project, 'id'> => ({ name: '', client: '', manager: '', status: 'Planning', startDate: '', dueDate: '', budget: 0, spent: 0, completion: 0, tenantId })
const blankTask    = (tenantId: number): Omit<ProjectTask, 'id'> => ({ projectId: 0, title: '', assignee: '', status: 'Todo', dueDate: '', priority: 'Medium', tenantId })

function fmtCur(n: number) {
  if (n >= 100000) return '' + (n / 100000).toFixed(1) + 'L'
  if (n >= 1000)   return '' + (n / 1000).toFixed(1) + 'K'
  return '' + n.toLocaleString('en-IN')
}

export default function ProjectsPage({ canWrite, tenantId, onSuccess }: Props) {
  const [tab, setTab] = useState<Tab>('projects')
  const [projects, setProjects] = useState<Project[]>(SEED_PROJECTS)
  const [tasks, setTasks]       = useState<ProjectTask[]>(SEED_TASKS)
  const [search, setSearch]     = useState('')

  const [projectModal, setProjectModal] = useState<{ open: boolean; item: Omit<Project, 'id'> & { id?: number } } | null>(null)
  const projectFe = useFieldErrors(projectModal?.item)
  const [taskModal,    setTaskModal]    = useState<{ open: boolean; item: Omit<ProjectTask, 'id'> & { id?: number } } | null>(null)
  const taskFe = useFieldErrors(taskModal?.item)
  const [deleteConfirm, setDeleteConfirm] = useState<{ type: Tab; id: number } | null>(null)

  const totalProjects = projects.length
  const activeProjects = projects.filter(p => p.status === 'Active').length
  const completed     = projects.filter(p => p.status === 'Completed').length
  const totalBudget   = projects.reduce((s, p) => s + p.budget, 0)
  const totalSpent    = projects.reduce((s, p) => s + p.spent, 0)
  const budgetPct     = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0

  function saveProject(item: NonNullable<typeof projectModal>['item']) {
    if (!projectFe.validate({
      name: !item.name.trim() && 'Project name is required.',
    })) return
    if (item.id) {
      setProjects(p => p.map(pr => pr.id === item.id ? { ...item, id: item.id! } : pr))
      onSuccess('Project updated.')
    } else {
      setProjects(p => [...p, { ...item, id: nextId() }])
      onSuccess('Project created.')
    }
    setProjectModal(null)
  }

  function saveTask(item: NonNullable<typeof taskModal>['item']) {
    if (!taskFe.validate({
      title: !item.title.trim() && 'Task title is required.',
    })) return
    if (item.id) {
      setTasks(p => p.map(t => t.id === item.id ? { ...item, id: item.id! } : t))
      onSuccess('Task updated.')
    } else {
      setTasks(p => [...p, { ...item, id: nextId() }])
      onSuccess('Task created.')
    }
    setTaskModal(null)
  }

  function confirmDelete() {
    if (!deleteConfirm) return
    const { type, id } = deleteConfirm
    if (type === 'projects') { setProjects(p => p.filter(pr => pr.id !== id)); onSuccess('Project deleted.') }
    if (type === 'tasks')    { setTasks(p => p.filter(t => t.id !== id));      onSuccess('Task deleted.') }
    setDeleteConfirm(null)
  }

  const q = search.toLowerCase()
  const filteredProjects = projects.filter(p => !q || p.name.toLowerCase().includes(q) || p.client.toLowerCase().includes(q))
  const filteredTasks    = tasks.filter(t => !q || t.title.toLowerCase().includes(q) || t.assignee.toLowerCase().includes(q))

  const TABS: { key: Tab; label: string }[] = [
    { key: 'projects', label: '📁 Projects' },
    { key: 'tasks',    label: '✅ Tasks' },
  ]

  const { paged: pagedProjects, pager: pagerProjects } = usePagedRows(filteredProjects, 'project')

  const { paged: pagedTasks, pager: pagerTasks } = usePagedRows(filteredTasks, 'task')

  return (
    <div className="module-card projects-shell">
      <div className="projects-kpi-row">
        <div className="projects-kpi"><div className="projects-kpi-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}><KanbanSquare size={16}/></div><div><div className="projects-kpi-val">{totalProjects}</div><div className="projects-kpi-lbl">Total Projects</div></div></div>
        <div className="projects-kpi"><div className="projects-kpi-icon" style={{ background: '#dcfce7', color: '#22c55e' }}><Activity size={16}/></div><div><div className="projects-kpi-val">{activeProjects}</div><div className="projects-kpi-lbl">Active</div></div></div>
        <div className="projects-kpi"><div className="projects-kpi-icon" style={{ background: '#f3e8ff', color: '#8b5cf6' }}><CheckCircle2 size={16}/></div><div><div className="projects-kpi-val">{completed}</div><div className="projects-kpi-lbl">Completed</div></div></div>
        <div className="projects-kpi"><div className="projects-kpi-icon" style={{ background: '#fef3c7', color: '#f59e0b' }}><DollarSign size={16}/></div><div><div className="projects-kpi-val">{budgetPct}%</div><div className="projects-kpi-lbl">Budget Utilisation</div></div></div>
      </div>

      <div className="projects-toolbar">
        <div className="projects-tabs">
          {TABS.map(t => (
            <button key={t.key} className={`projects-tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="projects-toolbar-right">
          <div className="projects-search">
            <Search size={13} className="projects-si"/>
            <input maxLength={100} className="projects-sinput" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="projects-sclear" onClick={() => setSearch('')}><X size={11}/></button>}
          </div>
          {canWrite && (
            <button className="projects-add-btn" onClick={() => {
              if (tab === 'projects') setProjectModal({ open: true, item: blankProject(tenantId) })
              if (tab === 'tasks')    setTaskModal({ open: true, item: blankTask(tenantId) })
            }}>
              <Plus size={14}/> Add {tab === 'projects' ? 'Project' : 'Task'}
            </button>
          )}
        </div>
      </div>

      {tab === 'projects' && (
        <>
        <div className="projects-table-wrap">
          <table className="projects-table">
            <thead><tr><th>Project</th><th>Client</th><th>Manager</th><th>Status</th><th>Start</th><th>Due</th><th>Budget</th><th>Spent</th><th>Progress</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedProjects.map(p => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td>{p.client}</td>
                  <td>{p.manager}</td>
                  <td><span className="projects-badge" style={{ background: PROJECT_STATUS_COLORS[p.status] + '20', color: PROJECT_STATUS_COLORS[p.status] }}>{p.status}</span></td>
                  <td>{p.startDate}</td>
                  <td>{p.dueDate}</td>
                  <td>{fmtCur(p.budget)}</td>
                  <td>{fmtCur(p.spent)}</td>
                  <td>
                    <div className="projects-progress-wrap">
                      <div className="projects-progress-bar" style={{ width: `${p.completion}%` }}></div>
                      <span className="projects-progress-lbl">{p.completion}%</span>
                    </div>
                  </td>
                  {canWrite && (
                    <td className="projects-row-actions">
                      <button className="projects-icon-btn" onClick={() => setProjectModal({ open: true, item: { ...p } })}><Pencil size={12}/></button>
                      <button className="projects-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'projects', id: p.id })}><Trash2 size={12}/></button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredProjects.length === 0 && <tr><td colSpan={10} className="projects-empty">No projects found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerProjects}
        </>
      )}

      {tab === 'tasks' && (
        <>
        <div className="projects-table-wrap">
          <table className="projects-table">
            <thead><tr><th>Task</th><th>Project</th><th>Assignee</th><th>Status</th><th>Priority</th><th>Due Date</th>{canWrite && <th></th>}</tr></thead>
            <tbody>
              {pagedTasks.map(t => {
                const proj = projects.find(p => p.id === t.projectId)
                return (
                  <tr key={t.id}>
                    <td><strong>{t.title}</strong></td>
                    <td>{proj?.name ?? '—'}</td>
                    <td>{t.assignee}</td>
                    <td><span className="projects-badge" style={{ background: TASK_STATUS_COLORS[t.status] + '20', color: TASK_STATUS_COLORS[t.status] }}>{t.status}</span></td>
                    <td><span className="projects-badge" style={{ background: PRIORITY_COLORS[t.priority] + '20', color: PRIORITY_COLORS[t.priority] }}>{t.priority}</span></td>
                    <td>{t.dueDate}</td>
                    {canWrite && (
                      <td className="projects-row-actions">
                        <button className="projects-icon-btn" onClick={() => setTaskModal({ open: true, item: { ...t } })}><Pencil size={12}/></button>
                        <button className="projects-icon-btn danger" onClick={() => setDeleteConfirm({ type: 'tasks', id: t.id })}><Trash2 size={12}/></button>
                      </td>
                    )}
                  </tr>
                )
              })}
              {filteredTasks.length === 0 && <tr><td colSpan={7} className="projects-empty">No tasks found.</td></tr>}
            </tbody>
          </table>
        </div>
        {pagerTasks}
        </>
      )}

      {projectModal?.open && (
        <div className="projects-overlay" onClick={e => { if (e.target === e.currentTarget) setProjectModal(null) }}>
          <div className="projects-modal">
            <div className="projects-modal-hd"><span>{projectModal.item.id ? 'Edit Project' : 'New Project'}</span><button className="coa-modal-close" onClick={() => setProjectModal(null)}><X size={15}/></button></div>
            <div className="projects-modal-body">
              <div className="projects-form-grid">
                <label className="projects-form-full">Project Name <span className="req">*</span><input maxLength={255} className={projectFe.cls('name', 'projects-input')} value={projectModal.item.name} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, name: e.target.value } })} /><FieldError msg={projectFe.errors.name}/></label>
                <label>Client<input maxLength={255} className="projects-input" value={projectModal.item.client} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, client: e.target.value } })} /></label>
                <label>Manager<input maxLength={255} className="projects-input" value={projectModal.item.manager} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, manager: e.target.value } })} /></label>
                <label>Status
                  <select className="projects-input" value={projectModal.item.status} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, status: e.target.value as ProjectStatus } })}>
                    {PROJECT_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Start Date<input className="projects-input" type="date" value={projectModal.item.startDate} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, startDate: e.target.value } })} /></label>
                <label>Due Date<input className="projects-input" type="date" value={projectModal.item.dueDate} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, dueDate: e.target.value } })} /></label>
                <label>Budget<input className="projects-input" type="number" min={0} value={projectModal.item.budget} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, budget: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Spent<input className="projects-input" type="number" min={0} value={projectModal.item.spent} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, spent: parseFloat(e.target.value) || 0 } })} /></label>
                <label>Completion (%)<input className="projects-input" type="number" min={0} max={100} value={projectModal.item.completion} onChange={e => setProjectModal(p => p && { ...p, item: { ...p.item, completion: Math.min(100, parseInt(e.target.value) || 0) } })} /></label>
              </div>
            </div>
            <div className="projects-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setProjectModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveProject(projectModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {taskModal?.open && (
        <div className="projects-overlay" onClick={e => { if (e.target === e.currentTarget) setTaskModal(null) }}>
          <div className="projects-modal">
            <div className="projects-modal-hd"><span>{taskModal.item.id ? 'Edit Task' : 'New Task'}</span><button className="coa-modal-close" onClick={() => setTaskModal(null)}><X size={15}/></button></div>
            <div className="projects-modal-body">
              <div className="projects-form-grid">
                <label className="projects-form-full">Title <span className="req">*</span><input maxLength={255} className={taskFe.cls('title', 'projects-input')} value={taskModal.item.title} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, title: e.target.value } })} /><FieldError msg={taskFe.errors.title}/></label>
                <label>Project ID<input className="projects-input" type="number" value={taskModal.item.projectId} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, projectId: parseInt(e.target.value) || 0 } })} /></label>
                <label>Assignee<input maxLength={255} className="projects-input" value={taskModal.item.assignee} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, assignee: e.target.value } })} /></label>
                <label>Status
                  <select className="projects-input" value={taskModal.item.status} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, status: e.target.value as TaskStatus } })}>
                    {TASK_STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Priority
                  <select className="projects-input" value={taskModal.item.priority} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, priority: e.target.value as 'Low' | 'Medium' | 'High' } })}>
                    <option>Low</option><option>Medium</option><option>High</option>
                  </select>
                </label>
                <label>Due Date<input className="projects-input" type="date" value={taskModal.item.dueDate} onChange={e => setTaskModal(p => p && { ...p, item: { ...p.item, dueDate: e.target.value } })} /></label>
              </div>
            </div>
            <div className="projects-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setTaskModal(null)}>Cancel</button>
              <button className="coa-btn-primary" onClick={() => saveTask(taskModal.item)}>Save</button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && (
        <div className="projects-overlay" onClick={e => { if (e.target === e.currentTarget) setDeleteConfirm(null) }}>
          <div className="projects-modal projects-modal-sm">
            <div className="projects-modal-hd"><span>Confirm Delete</span><button className="coa-modal-close" onClick={() => setDeleteConfirm(null)}><X size={15}/></button></div>
            <div className="projects-modal-body"><p style={{ color: '#475569', margin: 0 }}>Are you sure you want to delete this record?</p></div>
            <div className="projects-modal-ft">
              <button className="coa-btn-secondary" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="projects-delete-btn" onClick={confirmDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
