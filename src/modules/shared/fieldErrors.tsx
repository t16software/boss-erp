import { useEffect, useRef, useState } from 'react'

// ── Inline field validation (app standard) ───────────────────────────────────
// Mirrors the Customers form: invalid inputs get `input-error` (red border) and a
// `<FieldError>` message underneath. Errors clear as soon as the field changes,
// and when a nullable form (`useState<Form | null>`) opens or closes.
//
//   const fe = useFieldErrors(form)
//   if (!fe.validate({ name: !form.name.trim() && 'Name is required.' })) return
//   <input className={fe.cls('name')} …/>  <FieldError msg={fe.errors.name}/>

export type FieldErrorMap = Record<string, string>
type Check = string | false | null | undefined | 0 | ''

export function useFieldErrors<T extends object>(form?: T | null) {
  const [errors, setErrors] = useState<FieldErrorMap>({})

  // Drop the error for any form key whose value changed since the last render.
  // The updaters return the same object when nothing is stale, so React bails out
  // (callers may pass a fresh `{ a, b }` object on every render).
  const prev = useRef(form)
  useEffect(() => {
    const p = prev.current as Record<string, unknown> | undefined
    prev.current = form
    if (p === form) return
    // A nullable form (modal state) opening or closing starts fresh.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!p || !form) { setErrors(e => Object.keys(e).length ? {} : e); return }
    const f = form as Record<string, unknown>
    setErrors(e => {
      const stale = Object.keys(e).filter(k => k in f && f[k] !== p[k])
      if (!stale.length) return e
      const n = { ...e }
      stale.forEach(k => delete n[k])
      return n
    })
  }, [form])

  // After a failed validate, bring the first problem into view once React has drawn it.
  const [scrollTick, setScrollTick] = useState(0)
  useEffect(() => { if (scrollTick) scrollToFirstError() }, [scrollTick])

  /** Sets the errors from `checks` (truthy value = message). Returns true when the form is valid. */
  const validate = (checks: Record<string, Check>) => {
    const next: FieldErrorMap = {}
    for (const [k, m] of Object.entries(checks)) if (m) next[k] = m
    setErrors(next)
    const ok = Object.keys(next).length === 0
    if (!ok) setScrollTick(t => t + 1)
    return ok
  }

  /** Sets errors directly (e.g. a duplicate-code error from the server) and scrolls to them. */
  const show = (errs: FieldErrorMap) => {
    setErrors(errs)
    if (Object.keys(errs).length) setScrollTick(t => t + 1)
  }

  /** Clears the given keys (all keys when none given). */
  const clear = (...keys: string[]) => setErrors(e => {
    if (!keys.length) return Object.keys(e).length ? {} : e
    if (!keys.some(k => k in e)) return e
    const n = { ...e }
    keys.forEach(k => delete n[k])
    return n
  })

  /** className for a field: `base` plus `input-error` when the key has an error. */
  const cls = (key: string, base = '') =>
    [base, errors[key] ? 'input-error' : ''].filter(Boolean).join(' ') || undefined

  return { errors, setErrors: show, validate, clear, reset: () => clear(), cls }
}

const ERROR_SELECTOR = '.input-error, .field-error, .ob-field-error, .lp-input--error'
const FIELD_SELECTOR = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea'

/**
 * Scrolls the first visible error on the page into the middle of the view (works inside
 * scrolling modals and full-page forms) and puts the cursor in that field.
 */
export function scrollToFirstError() {
  requestAnimationFrame(() => {
    const el = [...document.querySelectorAll<HTMLElement>(ERROR_SELECTOR)]
      .find(e => e.offsetParent !== null || e.getClientRects().length > 0)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    // A message span → focus the field it belongs to (same label / wrapper)
    const field = el.matches(FIELD_SELECTOR) ? el
      : el.closest('label, .lp-field, .prof-field, .cfg-ot-field')?.querySelector<HTMLElement>(FIELD_SELECTOR)
    if (field && !(field as HTMLInputElement).disabled) field.focus({ preventScroll: true })
  })
}

export function FieldError({ msg }: { msg?: string }) {
  return msg ? <span className="field-error">{msg}</span> : null
}

// Same patterns as customer.service.ts
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Phone: exactly 10 digits (shown / saved with the +91 prefix) */
export { isPhone } from '../../services/phone'
export const GST_RE   = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/
