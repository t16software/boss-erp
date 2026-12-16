/**
 * Discount policy (Business Control → Discounts, /api/config/discounts): whether discounts may be
 * given on sales documents and at the POS, and the most allowed. The server enforces it; forms use
 * it to hide the discount fields or cap them.
 */
import { useEffect, useState } from 'react'
import { api } from './api'

export type DiscountPolicy = {
  salesEnabled: boolean; salesMaxPct: number
  posEnabled: boolean; posMaxLinePct: number; posMaxBillPct: number
}
export const DISCOUNT_DEFAULTS: DiscountPolicy = { salesEnabled: true, salesMaxPct: 100, posEnabled: true, posMaxLinePct: 100, posMaxBillPct: 100 }

let cache: Promise<DiscountPolicy> | null = null
const listeners = new Set<(p: DiscountPolicy) => void>()

export function loadDiscountPolicy(): Promise<DiscountPolicy> {
  cache ??= api.get<DiscountPolicy>('/config/discounts').then(p => ({ ...DISCOUNT_DEFAULTS, ...p })).catch(() => { cache = null; return DISCOUNT_DEFAULTS })
  return cache
}

export async function saveDiscountPolicy(p: DiscountPolicy): Promise<DiscountPolicy> {
  const saved = { ...DISCOUNT_DEFAULTS, ...await api.put<DiscountPolicy>('/config/discounts', p) }
  cache = Promise.resolve(saved)
  listeners.forEach(l => l(saved))
  return saved
}

/** The policy for forms (defaults until it loads; updates when an Admin saves a new one) */
export function useDiscountPolicy(): DiscountPolicy {
  const [p, setP] = useState<DiscountPolicy>(DISCOUNT_DEFAULTS)
  useEffect(() => {
    let live = true
    void loadDiscountPolicy().then(x => { if (live) setP(x) })
    listeners.add(setP)
    return () => { live = false; listeners.delete(setP) }
  }, [])
  return p
}

/** A typed discount % held to 0…max */
export const capDiscount = (v: number, max: number) => Math.min(Math.max(0, Number(v) || 0), max)
