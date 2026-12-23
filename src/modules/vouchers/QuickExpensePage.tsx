/**
 * Record Expense — a simple expense voucher on one phone-friendly page (/quick-expense, opened from
 * the topbar Quick Access menu). Amount, what it was for (an expense account), date, paid from
 * (cash / bank), who was paid, bill no and a note. Saved as an EXP-0001 voucher through
 * /api/expenses: Dr the expense account, Cr cash / bank — so the ledger, Day Book and P&L show it.
 * Below the form: recent expenses, with Cancel (a reversing entry, nothing is deleted).
 *
 * Each expense type gets an icon and its own example note (EXPENSE_KINDS), matched on the account name.
 * Looks like Quick GRN (its stylesheet): coloured header band, numbered step cards, floating save bar.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import {
  ArrowLeft, Check, ReceiptIndianRupee, Search, X, Home, Zap, Phone, Car, Fuel, Coffee, Wrench, Printer,
  Truck, Megaphone, Landmark, Shield, Users, Briefcase, Package, GraduationCap, HeartPulse, Scale, Laptop, Receipt, Wallet, Building2, CalendarDays,
} from 'lucide-react'
import { api } from '../../services/api'
import { localToday } from '../../services/dates'
import '../purchases/QuickGrnPage.css'   // same look as Quick GRN: header band, numbered steps, floating bar
import './QuickExpensePage.css'

type Account = { code: string; name: string; group: string }
type Expense = {
  id: number; voucherNo: string; date: string; partyName: string; reference: string; narration: string; amount: number
  status: 'Posted' | 'Cancelled'; createdBy: string; expenseAccount?: string; paidFrom?: string; cancelReason?: string
}

const inr = (n: number) => '₹ ' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const shortDate = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const REMEMBER = 'boss.quickExpense'   // last "what for" / "paid from", so the next expense starts there
const monthYear = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

/** Expense types by account name: an icon and an example note (first match wins) */
const EXPENSE_KINDS: { re: RegExp; icon: ReactNode; hint: string }[] = [
  { re: /rent|lease/i,                      icon: <Home size={18}/>,          hint: `e.g. Office rent for ${monthYear}` },
  { re: /electric|power|utilit|water/i,     icon: <Zap size={18}/>,           hint: 'e.g. EB bill for the shop — meter no, period' },
  { re: /phone|telephone|internet|mobile|broadband/i, icon: <Phone size={18}/>, hint: 'e.g. Office broadband recharge for the month' },
  { re: /fuel|petrol|diesel/i,              icon: <Fuel size={18}/>,          hint: 'e.g. Diesel for the delivery van (TN 01 AB 1234)' },
  { re: /travel|conveyance|transport|taxi|cab/i, icon: <Car size={18}/>,      hint: 'e.g. Auto fare to the client\'s office and back' },
  { re: /freight|courier|postage|delivery|shipping/i, icon: <Truck size={18}/>, hint: 'e.g. Courier of documents to the Chennai branch' },
  { re: /tea|food|refresh|meal|canteen|staff welfare|hospitality|entertain/i, icon: <Coffee size={18}/>, hint: 'e.g. Tea and snacks for the client meeting' },
  { re: /repair|maint/i,                    icon: <Wrench size={18}/>,        hint: 'e.g. AC servicing in the office' },
  { re: /print|stationery/i,                icon: <Printer size={18}/>,       hint: 'e.g. Printer paper, pens and files' },
  { re: /advert|marketing|promotion/i,      icon: <Megaphone size={18}/>,     hint: 'e.g. Facebook ads for the year-end sale' },
  { re: /bank charge|bank fee|interest|finance cost/i, icon: <Landmark size={18}/>, hint: 'e.g. Bank charges for NEFT payments' },
  { re: /insurance/i,                       icon: <Shield size={18}/>,        hint: 'e.g. Shop insurance premium for the year' },
  { re: /salary|wage|bonus|incentive/i,     icon: <Users size={18}/>,         hint: 'e.g. Daily wages for the loading helpers' },
  { re: /professional|legal|audit|consult|accounting/i, icon: <Scale size={18}/>, hint: 'e.g. CA fees for GST filing — November' },
  { re: /software|subscription|computer|it /i, icon: <Laptop size={18}/>,     hint: 'e.g. Annual subscription for the accounting software' },
  { re: /training|education|seminar/i,      icon: <GraduationCap size={18}/>, hint: 'e.g. Fire-safety training for the staff' },
  { re: /medical|health/i,                  icon: <HeartPulse size={18}/>,    hint: 'e.g. First-aid kit for the warehouse' },
  { re: /packing|packaging/i,               icon: <Package size={18}/>,       hint: 'e.g. Cartons and tape for dispatch' },
  { re: /office|general|misc|sundry/i,      icon: <Briefcase size={18}/>,     hint: 'e.g. Drinking water cans for the office' },
]
const prettyDate = (d: string) => { const t = new Date(`${d}T00:00:00`); return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) }

/** Numbered step heading (as on Quick GRN); shows a tick once the step is complete */
function Step({ n, title, done, aside }: { n: number; title: string; done?: boolean; aside?: ReactNode }) {
  return (
    <div className="qg-step">
      <span className={`qg-step-n${done ? ' done' : ''}`}>{done ? <Check size={14} strokeWidth={3}/> : n}</span>
      <h2>{title}</h2>
      {aside && <span className="qg-step-aside">{aside}</span>}
    </div>
  )
}

const kindOf = (name = '') => EXPENSE_KINDS.find(k => k.re.test(name)) ?? { icon: <Receipt size={18}/>, hint: 'e.g. What was bought or paid for, and why' }

export default function QuickExpensePage() {
  const [accounts, setAccounts] = useState<{ expense: Account[]; paidFrom: Account[] } | null>(null)
  const [list, setList] = useState<Expense[]>([])
  const [loadError, setLoadError] = useState('')
  const remembered = useMemo(() => { try { return JSON.parse(localStorage.getItem(REMEMBER) ?? '{}') as { expense?: string; paidFrom?: string } } catch { return {} } }, [])
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(localToday())
  const [expense, setExpense] = useState(remembered.expense ?? '')
  const [paidFrom, setPaidFrom] = useState(remembered.paidFrom ?? '')
  const [paidTo, setPaidTo] = useState('')
  const [billNo, setBillNo] = useState('')
  const [notes, setNotes] = useState('')
  const [showMore, setShowMore] = useState(false)   // paid to / bill no are optional — shown on request
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<Expense | null>(null)
  const [q, setQ] = useState('')
  const amountRef = useRef<HTMLInputElement>(null)

  const loadList = () => api.get<Expense[]>('/expenses').then(setList).catch(() => {})
  useEffect(() => {
    document.title = 'Record Expense'
    api.get<{ expense: Account[]; paidFrom: Account[] }>('/expenses/accounts')
      .then(a => {
        setAccounts(a)
        // Keep the remembered choice only while the account still exists; else the first cash account
        setExpense(e => (a.expense.some(x => x.code === e) ? e : ''))
        setPaidFrom(p => (a.paidFrom.some(x => x.code === p) ? p : (a.paidFrom.find(x => /cash/i.test(x.name)) ?? a.paidFrom[0])?.code ?? ''))
      })
      .catch(e => setLoadError(e instanceof Error ? e.message : 'Could not load the accounts'))
    void loadList()
  }, [])

  // The accounts this organisation uses most for expenses come first as one-tap tiles
  const frequent = useMemo(() => {
    if (!accounts) return []
    const count = new Map<string, number>()
    for (const x of list) if (x.status === 'Posted' && x.expenseAccount) count.set(x.expenseAccount, (count.get(x.expenseAccount) ?? 0) + 1)
    const byUse = accounts.expense.filter(a => count.has(a.name)).sort((a, b) => (count.get(b.name) ?? 0) - (count.get(a.name) ?? 0))
    const top = [...byUse, ...accounts.expense.filter(a => !count.has(a.name))].slice(0, 6)
    // A choice from the full list joins the tiles, so it shows as picked
    const picked = accounts.expense.find(a => a.code === expense)
    return picked && !top.some(a => a.code === picked.code) ? [...top.slice(0, 5), picked] : top
  }, [accounts, list, expense])

  const today = localToday()
  const posted = list.filter(x => x.status === 'Posted')
  const todayTotal = posted.filter(x => x.date.slice(0, 10) === today).reduce((s, x) => s + Number(x.amount), 0)
  const monthTotal = posted.filter(x => x.date.slice(0, 7) === today.slice(0, 7)).reduce((s, x) => s + Number(x.amount), 0)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? list.filter(x => [x.voucherNo, x.narration, x.partyName, x.reference, x.expenseAccount].some(v => (v ?? '').toLowerCase().includes(s))) : list
  }, [list, q])

  const accountName = (code: string) => accounts?.expense.find(a => a.code === code)?.name ?? ''
  const picked = accountName(expense)
  const value = Number(amount) || 0
  const fewSources = (accounts?.paidFrom.length ?? 0) <= 3
  const paidFromName = accounts?.paidFrom.find(a => a.code === paidFrom)?.name ?? ''

  const submit = async (e: FormEvent | MouseEvent) => {
    e.preventDefault()
    setError(''); setSaved(null)
    if (!(value > 0)) { setError('Enter the amount paid.'); amountRef.current?.focus(); return }
    if (!expense) { setError('Choose what the expense was for.'); return }
    if (!notes.trim()) { setError('Add a short note — what was this expense?'); return }
    setBusy(true)
    try {
      const v = await api.post<Expense>('/expenses', { date, expenseAccount: expense, paidFrom, amount: value, paidTo, billNo, notes })
      try { localStorage.setItem(REMEMBER, JSON.stringify({ expense, paidFrom })) } catch { /* storage blocked */ }
      setSaved(v)
      setAmount(''); setPaidTo(''); setBillNo(''); setNotes(''); setShowMore(false)
      void loadList()
      amountRef.current?.focus()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the expense')
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (x: Expense) => {
    const reason = window.prompt(`Cancel ${x.voucherNo} (${inr(x.amount)})?\nA reversing entry is posted; nothing is deleted.\n\nReason:`)
    if (reason === null) return
    if (!reason.trim()) { window.alert('Give a reason for cancelling.'); return }
    try { await api.post(`/expenses/${x.id}/cancel`, { reason }); void loadList() } catch (err) { window.alert(err instanceof Error ? err.message : 'Could not cancel') }
  }

  return (
    <div className="qg qe">
      <header className="qg-hero">
        <div className="qg-hero-top">
          <button type="button" className="qg-hero-btn" aria-label="Close" onClick={() => (window.history.length > 1 ? window.history.back() : window.close())}><ArrowLeft size={20}/></button>
          <span className="qg-status">Today {inr(todayTotal)}</span>
        </div>
        <div className="qg-hero-in">
          <p className="qg-hero-kicker"><ReceiptIndianRupee size={15}/> Expense voucher</p>
          <h1>Record expense</h1>
          <p className="qg-hero-sub"><CalendarDays size={14}/> {prettyDate(date)}{paidFromName ? ` · ${paidFromName}` : ''}</p>
        </div>
      </header>

      <main className="qg-main qg-main-lift">
        {loadError && <p className="qg-alert" role="alert">{loadError}</p>}

        {/* 1 · Expense: amount and what it was for */}
        <section className="qg-card">
          <Step n={1} title="Expense" done={value > 0 && !!expense}/>
          <label className="qe-amount">
            <div><b>₹</b><input ref={amountRef} value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
              inputMode="decimal" placeholder="0.00" autoFocus aria-label="Amount paid"/></div>
          </label>
          <span className="qe-label">What was it for?</span>
          {frequent.length > 0 && (
            <div className="qe-chips" role="radiogroup" aria-label="Expense account">
              {frequent.map(a => (
                <button key={a.code} type="button" role="radio" aria-checked={expense === a.code} className={expense === a.code ? 'on' : ''} onClick={() => setExpense(a.code)}>
                  {kindOf(a.name).icon}<span>{a.name}</span>
                </button>
              ))}
            </div>
          )}
          <select className="qe-more" value={frequent.some(a => a.code === expense) ? '' : expense} onChange={e => setExpense(e.target.value)} aria-label="All expense accounts">
            <option value="">{frequent.length ? 'Other…' : 'Choose an expense account…'}</option>
            {accounts?.expense.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}
          </select>
        </section>

        {/* 2 · Details: paid from, date, note (paid to / bill no only when wanted) */}
        <section className="qg-card">
          <Step n={2} title="Details" done={!!notes.trim()}/>
          <div className="qe-paid-from">
            <span className="qe-label">Paid from</span>
            {fewSources ? (
              <div className="qe-seg" role="radiogroup" aria-label="Paid from">
                {accounts?.paidFrom.map(a => (
                  <button key={a.code} type="button" role="radio" aria-checked={paidFrom === a.code} className={paidFrom === a.code ? 'on' : ''} onClick={() => setPaidFrom(a.code)}>
                    {/cash/i.test(a.name) ? <Wallet size={16}/> : <Building2 size={16}/>}{a.name}
                  </button>
                ))}
              </div>
            ) : (
              <select className="qe-more" value={paidFrom} onChange={e => setPaidFrom(e.target.value)} aria-label="Paid from">
                {accounts?.paidFrom.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}
              </select>
            )}
          </div>
          <label className="qg-field"><span>Date</span><input type="date" value={date} max={today} onChange={e => setDate(e.target.value)}/></label>
          <label className="qg-field qg-notes">
            <span>Notes</span>
            <textarea rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} placeholder={kindOf(picked).hint}/>
          </label>
          {showMore ? (
            <div className="qg-grid qe-grid qe-extra">
              <label className="qg-field"><span>Paid to</span><input value={paidTo} onChange={e => setPaidTo(e.target.value)} maxLength={160} placeholder="Shop / person"/></label>
              <label className="qg-field"><span>Bill / receipt no.</span><input value={billNo} onChange={e => setBillNo(e.target.value)} maxLength={80} placeholder="Optional"/></label>
            </div>
          ) : (
            <button type="button" className="qe-add" onClick={() => setShowMore(true)}>+ Add paid to / bill no</button>
          )}
        </section>

        {error && <p className="qg-alert" role="alert">{error}</p>}
        {saved && <p className="qe-ok" role="status"><Check size={16}/> Saved <b>{saved.voucherNo}</b> — {inr(saved.amount)}. Ready for the next one.</p>}

        {/* Recent */}
        <section className="qg-card qe-list">
          <Step n={3} title="Recent expenses" done={false} aside={<>{monthYear}: <b>{inr(monthTotal)}</b></>}/>
          <label className="qe-search"><Search size={15}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search expenses" aria-label="Search expenses"/></label>
          {shown.length === 0 ? <p className="qe-empty">{list.length ? 'No expense matches your search.' : 'No expenses recorded yet — the first one will show here.'}</p> : (
            <ul>
              {shown.slice(0, 50).map(x => (
                <li key={x.id} className={x.status === 'Cancelled' ? 'is-cancelled' : ''}>
                  <i className="qe-li-icon">{kindOf(x.expenseAccount).icon}</i>
                  <div className="qe-li-main">
                    <b>{x.expenseAccount || 'Expense'}</b>
                    <span>{x.narration || '—'}</span>
                    <small>{x.voucherNo} · {shortDate(x.date)}{x.partyName && ` · ${x.partyName}`}{x.paidFrom && ` · ${x.paidFrom}`}{x.status === 'Cancelled' && ' · Cancelled'}</small>
                  </div>
                  <div className="qe-li-side">
                    <b>{inr(x.amount)}</b>
                    {x.status === 'Posted' && <button type="button" className="qe-cancel" onClick={() => void cancel(x)} title={`Cancel ${x.voucherNo}`}><X size={13}/> Cancel</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="qg-foot">
        <div className="qg-foot-in">
          <div className="qg-foot-sum">
            <span>{picked || 'Expense'}</span>
            <strong>{inr(value)}</strong>
          </div>
          <div className="qg-foot-actions">
            <button type="button" className="qg-btn qg-btn-primary qe-save" disabled={busy || !accounts} onClick={e => void submit(e)}>
              {busy ? <span className="qg-btn-spin" aria-hidden/> : <ReceiptIndianRupee size={19}/>} {busy ? 'Saving…' : 'Save expense'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
