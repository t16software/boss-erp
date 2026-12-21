/** Shapes returned by /api/payroll */
export type Run = {
  id: number; runNo: string; month: string; status: 'Draft' | 'Finalised' | 'Paid'; payDate: string | null
  gross: number; deductions: number; net: number; employerCost: number; voucherNo: string; paymentVoucherNo: string; employees?: number; createdBy: string
  /** When the bank file went to the bank (Bank File → Send to bank) */
  bankSentAt?: string | null; bankSentTo?: string
}
export type Line = { code: string; name: string; amount: number }
export type Adjustments = { bonus?: number; otherEarning?: number; otherEarningLabel?: string; advanceRecovery?: number; otherDeduction?: number; otherDeductionLabel?: string; tdsOverride?: number | null; note?: string }
export type Payslip = {
  id: number; runId: number; employeeId: number
  employee: { code: string; name: string; designation: string; department: string; email: string; phone: string; pan: string; uan: string; bankName: string; accountNo: string; ifsc: string; taxRegime: string }
  currentEmail: string; currentPhone: string
  daysInMonth: number; payableDays: number; lopDays: number; earnings: Line[]; deductions: Line[]; employer: Line[]
  adjustments: Adjustments; info: { tax?: { regime: string; projectedGross: number; taxable: number; yearTax: number; thisMonth: number; fy: string }; esiCovered?: boolean } | null
  gross: number; totalDeductions: number; net: number; employerCost: number; emailedAt: string | null; whatsappAt: string | null
}
export const lineAmt = (lines: Line[], code: string) => lines.filter(l => l.code === code).reduce((s, l) => s + l.amount, 0)
