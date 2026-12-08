// ─── HR Domain Types ──────────────────────────────────────────────────────────

export type EmployeeStatus = 'Active' | 'On Leave' | 'Resigned' | 'Terminated'
export type Employee = {
  id: number; name: string; department: string; designation: string
  email: string; phone: string; joinDate: string; status: EmployeeStatus; tenantId: number
}
export type Department = { id: number; name: string; headId?: number; tenantId: number }
export type LeaveRequest = {
  id: number; employeeId: number; employeeName: string; type: string
  from: string; to: string; days: number
  status: 'Pending' | 'Approved' | 'Rejected'; tenantId: number
}

// ─── Payroll ──────────────────────────────────────────────────────────────────
export type PayrollStatus = 'Draft' | 'Processing' | 'Paid' | 'Held'
export type PayRun = {
  id: number; month: string; year: number; employees: number
  grossSalary: number; deductions: number; netSalary: number
  status: PayrollStatus; tenantId: number
}
export type Payslip = {
  id: number; payRunId: number; employeeName: string; department: string
  gross: number; tds: number; pf: number; esi: number; net: number; tenantId: number
}

// ─── Recruitment ──────────────────────────────────────────────────────────────
export type JobStatus = 'Open' | 'Closed' | 'On Hold'
export type ApplicantStage = 'Applied' | 'Screening' | 'Interview' | 'Offer' | 'Hired' | 'Rejected'
export type JobOpening = {
  id: number; title: string; department: string; location: string
  type: string; status: JobStatus; postedAt: string; tenantId: number
}
export type Applicant = {
  id: number; jobId: number; name: string; email: string
  stage: ApplicantStage; appliedAt: string; tenantId: number
}
