/** Shapes returned by /api/hrm and /api/payroll */
export type Employee = {
  id: number; empCode: string; name: string; email: string; phone: string; gender: string; dob: string | null; doj: string; exitDate: string | null
  status: 'Active' | 'On Notice' | 'Exited'; departmentId: number | null; departmentName: string | null; designation: string
  employmentType: 'Full-time' | 'Part-time' | 'Contract' | 'Intern'; branchCode: string; workState: string; managerId: number | null; managerName: string | null
  userId: number | null; userEmail: string | null; pan: string; aadhaarLast4: string; uan: string; esiNo: string
  bankName: string; accountHolder: string; accountNo: string; ifsc: string; taxRegime: 'new' | 'old'; declaredDeductions: number | string
  pfApplicable: boolean; esiApplicable: boolean; ptApplicable: boolean; address: string; emergencyContact: string; notes: string
  basic: string | null; hra: string | null; conveyance: string | null; special: string | null; otherAllowance: string | null; salaryFrom: string | null; monthlyGross: string | number | null
}
export type Salary = { id: number; effectiveFrom: string; basic: string; hra: string; conveyance: string; special: string; otherAllowance: string; notes: string }
export type LeaveType = { id: number; code: string; name: string; annualQuota: string | number; paid: boolean; carryForwardMax: string | number; active: boolean }
export type Leave = {
  id: number; employeeId: number; empCode: string; employeeName: string; leaveTypeId: number; typeCode: string; typeName: string; paid: boolean
  fromDate: string; toDate: string; halfDay: boolean; days: number; reason: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'
  appliedBy: string; decidedBy: string; decisionNote: string; createdAt: string
}
export type Balance = { leaveTypeId: number; code: string; name: string; paid: boolean; quota: number; carried: number; adjusted: number; used: number; pending: number; available: number }
export type AttCode = 'P' | 'A' | 'HD' | 'L' | 'LOP' | 'H' | 'WO'
export type DayCell = { date: string; code: AttCode | '-'; marked: boolean; note?: string }

export const ATT_LABEL: Record<string, string> = { P: 'Present', A: 'Absent', HD: 'Half day', L: 'Paid leave', LOP: 'Unpaid leave', H: 'Holiday', WO: 'Weekly off', '-': 'Not employed' }
export const ATT_STYLE: Record<string, { bg: string; fg: string }> = {
  P: { bg: '#dcfce7', fg: '#166534' }, A: { bg: '#fee2e2', fg: '#b91c1c' }, HD: { bg: '#fef3c7', fg: '#92400e' }, L: { bg: '#dbeafe', fg: '#1d4ed8' },
  LOP: { bg: '#fce7f3', fg: '#9d174d' }, H: { bg: '#ede9fe', fg: '#6d28d9' }, WO: { bg: '#f1f5f9', fg: '#64748b' }, '-': { bg: '#fafafa', fg: '#cbd5e1' },
}
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
export const shiftMonth = (m: string, by: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + by, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
export const num = (v: unknown) => Number(v) || 0
