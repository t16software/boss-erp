/**
 * GSTIN lookup (server: routes/gstinLookup.ts) — a taxpayer's registered name, address and status from the GST
 * number, to fill a customer form. Available when the platform has set up the lookup (Sandbox.co.in key).
 */
import { api } from './api'

export type Taxpayer = {
  gstin: string; legalName: string; tradeName: string; status: string; active: boolean
  registeredOn: string; cancelledOn: string; constitution: string; taxpayerType: string
  address: string; pincode: string; stateCode: string; stateName: string
  cached: boolean; fetchedAt: string
}

let enabled: Promise<boolean> | null = null
/** Is the lookup set up? (asked once per session) */
export function gstLookupEnabled(): Promise<boolean> {
  enabled ??= api.get<{ enabled: boolean }>('/customers/gstin-lookup/status').then(r => !!r.enabled).catch(() => false)
  return enabled
}
export const forgetGstLookupStatus = () => { enabled = null }

export const lookupGstin = (gstin: string, refresh = false) =>
  api.post<Taxpayer>('/customers/gstin-lookup', { gstin, refresh })

export type PlatformGstLookup = {
  enabled: boolean; environment: 'live' | 'test'; apiKeyHint: string; hasKey: boolean; hasSecret: boolean
  usage: { api: number; cache: number; failed: number }
}
export const getPlatformGstLookup = () => api.get<PlatformGstLookup>('/platform/gst-lookup')
export const savePlatformGstLookup = (b: { enabled?: boolean; environment?: 'live' | 'test'; apiKey?: string; apiSecret?: string; clearKeys?: boolean }) =>
  api.put<PlatformGstLookup>('/platform/gst-lookup', b).then(r => { forgetGstLookupStatus(); return r })
export const testPlatformGstLookup = (gstin?: string) => api.post<Taxpayer>('/platform/gst-lookup/test', { gstin })
