// ─── Extended Module Types (CRM, Vehicle, Assets, Projects, Support, etc.) ───

// ─── Helpdesk ─────────────────────────────────────────────────────────────────
export type TicketStatus   = 'Open' | 'In Progress' | 'Resolved' | 'Closed'
export type TicketPriority = 'Low' | 'Medium' | 'High' | 'Critical'
export type Ticket = {
  id: number; subject: string; customer: string; agent: string
  status: TicketStatus; priority: TicketPriority; category: string
  createdAt: string; resolvedAt?: string; slaHours: number; tenantId: number
}

// ─── Support Portal ───────────────────────────────────────────────────────────
export type TicketReply = {
  id: number; message: string; from: 'tenant' | 'support'
  author: string; createdAt: string
}
export type SupportTicket = {
  id: number; ticketNo: string; subject: string; description: string
  category: string; priority: TicketPriority; status: TicketStatus
  createdBy: string; createdAt: string; updatedAt: string; resolvedAt?: string
  tenantId: number; replies: TicketReply[]
}

// ─── CRM ─────────────────────────────────────────────────────────────────────
export type CrmLeadStatus   = 'New' | 'Contacted' | 'Qualified' | 'Unqualified' | 'Converted'
export type CrmDealStage    = 'Prospecting' | 'Proposal' | 'Negotiation' | 'Closed Won' | 'Closed Lost'
export type CrmActivityType = 'Call' | 'Email' | 'Meeting' | 'Note' | 'Task'

export type CrmLead = {
  id: number; name: string; company: string; email: string; phone: string
  source: string; status: CrmLeadStatus; assignedTo: string
  createdAt: string; tenantId: number
}
export type CrmDeal = {
  id: number; title: string; contactName: string; company: string
  value: number; currency: string; stage: CrmDealStage; probability: number
  expectedCloseDate: string; assignedTo: string; createdAt: string; tenantId: number
}
export type CrmContact = {
  id: number; name: string; email: string; phone: string; company: string
  position: string; source: string; tags: string[]; createdAt: string; tenantId: number
}
export type CrmActivity = {
  id: number; type: CrmActivityType; subject: string; description: string
  relatedTo: string; dueDate: string; done: boolean; createdBy: string; tenantId: number
}

// ─── Vehicle ──────────────────────────────────────────────────────────────────
export type VehicleStatus = 'Active' | 'In Service' | 'Out of Service'
export type Vehicle = {
  id: number; reg: string; make: string; model: string; year: number
  status: VehicleStatus; driver: string; lastService: string; nextService: string; tenantId: number
}
export type FuelLog = {
  id: number; vehicleId: number; vehicleReg: string; date: string
  litres: number; cost: number; odometer: number; tenantId: number
}
export type Trip = {
  id: number; vehicleId: number; vehicleReg: string; driver: string
  from: string; to: string; date: string; km: number; purpose: string; tenantId: number
}

// ─── Assets ───────────────────────────────────────────────────────────────────
export type AssetStatus = 'Active' | 'In Maintenance' | 'Disposed' | 'Transferred'
export type Asset = {
  id: number; name: string; category: string; location: string
  purchaseDate: string; purchaseValue: number; bookValue: number
  status: AssetStatus; serialNo: string; tenantId: number
}

// ─── Projects ─────────────────────────────────────────────────────────────────
export type ProjectStatus = 'Planning' | 'Active' | 'On Hold' | 'Completed' | 'Cancelled'
export type TaskStatus    = 'Todo' | 'In Progress' | 'Review' | 'Done'
export type Project = {
  id: number; name: string; client: string; manager: string; status: ProjectStatus
  startDate: string; dueDate: string; budget: number; spent: number
  completion: number; tenantId: number
}
export type ProjectTask = {
  id: number; projectId: number; title: string; assignee: string
  status: TaskStatus; dueDate: string; priority: 'Low' | 'Medium' | 'High'; tenantId: number
}

// ─── Budget ───────────────────────────────────────────────────────────────────
export type BudgetPeriod = 'FY2025' | 'FY2026' | 'FY2027' | 'Q1-2026' | 'Q2-2026' | 'Q3-2026' | 'Q4-2026'
export type BudgetEntry = {
  id: number; department: string; category: string; period: BudgetPeriod
  budgeted: number; actual: number; tenantId: number
}

// ─── Maintenance ──────────────────────────────────────────────────────────────
export type MaintenancePriority = 'Low' | 'Medium' | 'High' | 'Critical'
export type MaintenanceStatus   = 'Open' | 'In Progress' | 'Completed' | 'Cancelled'
export type MaintenanceRequest = {
  id: number; title: string; location: string; category: string
  priority: MaintenancePriority; status: MaintenanceStatus
  cost: number; reportedAt: string; tenantId: number
}

// ─── Surveys ──────────────────────────────────────────────────────────────────
export type SurveyStatus = 'Draft' | 'Active' | 'Closed'
export type Survey = {
  id: number; title: string; description: string
  status: SurveyStatus; createdAt: string; tenantId: number
}
export type SurveyResponse = {
  id: number; surveyId: number; respondent: string; score: number
  comment?: string; submittedAt: string; tenantId: number
}

// ─── WhatsApp ─────────────────────────────────────────────────────────────────
export type WaMessageStatus  = 'Sent' | 'Delivered' | 'Read' | 'Failed'
export type WaCampaignStatus = 'Draft' | 'Scheduled' | 'Sent' | 'Failed'
export type WaMessage = {
  id: number; to: string; name: string; message: string
  status: WaMessageStatus; sentAt: string; tenantId: number
}
export type WaCampaign = {
  id: number; name: string; template: string; recipients: number
  status: WaCampaignStatus; scheduledAt: string; sentAt?: string; tenantId: number
}
