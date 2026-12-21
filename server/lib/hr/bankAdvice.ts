/**
 * Salary transfer request to the bank (Payroll → Pay Runs → Bank File → Send to bank): a one-page letter asking the
 * bank to debit the organisation's account and credit each employee — sent as a PDF with the bank file (CSV).
 */
import { monthLabel } from './payroll.js'

type J = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any

export type BankRow = { code: string; name: string; holder: string; accountNo: string; ifsc: string; bank: string; amount: number }
export type DebitAccount = { bankName: string; branchName: string; accountName: string; accountNo: string; ifsc: string; accountType: string }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Rows the bank pays: employees with net pay above zero, with their bank details from the payslip */
export function bankRows(slips: J[]): BankRow[] {
  return slips.filter(p => Number(p.net) > 0).map(p => {
    const e = p.employee as J
    return { code: String(e.code ?? ''), name: String(e.name ?? ''), holder: String(e.accountHolder || e.name || ''), accountNo: String(e.accountNo ?? ''), ifsc: String(e.ifsc ?? ''), bank: String(e.bankName ?? ''), amount: Math.round(Number(p.net) * 100) / 100 }
  })
}

/** Amount in words, Indian style (Rupees … and … Paise Only) */
export function rupeesInWords(n: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (x: number) => x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ` ${ones[x % 10]}` : ''}`
  const three = (x: number) => `${x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' : ''}` : ''}${x % 100 ? two(x % 100) : ''}`
  const words = (x: number): string => {
    if (x === 0) return 'Zero'
    const parts: string[] = []
    const crore = Math.floor(x / 1e7); x %= 1e7
    const lakh = Math.floor(x / 1e5); x %= 1e5
    const thousand = Math.floor(x / 1e3); x %= 1e3
    if (crore) parts.push(`${words(crore)} Crore`)
    if (lakh) parts.push(`${two(lakh)} Lakh`)
    if (thousand) parts.push(`${two(thousand)} Thousand`)
    if (x) parts.push(three(x))
    return parts.join(' ')
  }
  const rupees = Math.floor(n), paise = Math.round((n - rupees) * 100)
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

export function bankAdviceHtml(o: { company: J; month: string; date: string; account: DebitAccount; rows: BankRow[]; note?: string }): string {
  const { company: c, account: a, rows } = o
  const total = rows.reduce((s, r) => s + r.amount, 0)
  const label = monthLabel(o.month)
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #0f172a; }
  .hd { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 14px; }
  .hd h1 { margin: 0; font-size: 17px; } .hd p { margin: 2px 0 0; color: #475569; }
  .meta { display: flex; justify-content: space-between; margin-bottom: 12px; }
  .to p { margin: 1px 0; } .subj { font-weight: 700; margin: 12px 0 8px; }
  p { line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
  th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; letter-spacing: .03em; }
  td.r, th.r { text-align: right; white-space: nowrap; }
  tfoot td { font-weight: 700; background: #f8fafc; }
  .sig { margin-top: 36px; } .sig .line { margin-top: 38px; border-top: 1px solid #0f172a; width: 200px; padding-top: 3px; }
  </style></head><body>
  <div class="hd"><h1>${esc(c.name)}</h1>${c.address ? `<p>${esc(c.address)}</p>` : ''}${c.gstNumber ? `<p>GSTIN ${esc(c.gstNumber)}</p>` : ''}</div>
  <div class="meta"><div class="to"><p>To,</p><p><b>The Branch Manager</b></p><p>${esc(a.bankName)}${a.branchName ? `, ${esc(a.branchName)}` : ''}</p></div><div>Date: <b>${esc(o.date)}</b></div></div>
  <div class="subj">Sub: Salary transfer for ${esc(label)} — ${rows.length} employee(s), ₹${money(total)}</div>
  <p>Dear Sir / Madam,</p>
  <p>Please debit our ${esc(a.accountType || 'Current')} account <b>No. ${esc(a.accountNo)}</b>${a.accountName ? ` (${esc(a.accountName)})` : ''}${a.ifsc ? `, IFSC ${esc(a.ifsc)}` : ''},
  for <b>₹${money(total)}</b> (${esc(rupeesInWords(total))}) and credit the salary for ${esc(label)} to the accounts of our employees listed below.
  The same list is attached as a file (salary-${esc(o.month)}.csv) for upload.</p>
  ${o.note ? `<p>${esc(o.note)}</p>` : ''}
  <table><thead><tr><th>#</th><th>Employee</th><th>Account holder</th><th>Account number</th><th>IFSC</th><th>Bank</th><th class="r">Amount (₹)</th></tr></thead>
  <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.code)} ${esc(r.name)}</td><td>${esc(r.holder)}</td><td>${esc(r.accountNo)}</td><td>${esc(r.ifsc)}</td><td>${esc(r.bank)}</td><td class="r">${money(r.amount)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td colspan="6">Total — ${rows.length} employee(s)</td><td class="r">${money(total)}</td></tr></tfoot></table>
  <p>Kindly process the transfers and confirm. Thank you.</p>
  <div class="sig">Yours faithfully,<br>for <b>${esc(c.name)}</b><div class="line">Authorised Signatory</div></div>
  </body></html>`
}
