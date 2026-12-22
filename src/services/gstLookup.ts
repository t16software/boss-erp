/**
 * GSTIN lookup (server: routes/gstinLookup.ts) — a taxpayer's registered name, address and status from the GST
 * number, to fill a customer or vendor form (asked under /customers or /vendors, so either page's rights are enough). Available when the platform has set up the lookup (Sandbox.co.in key).
 */
import { api } from './api'

export type Taxpayer = {
  gstin: string; legalName: string; tradeName: string; status: string; active: boolean
  registeredOn: string; cancelledOn: string; constitution: string; taxpayerType: string
  address: string; pincode: string; stateCode: string; stateName: string
  cached: boolean; fetchedAt: string
}

export type GstParty = 'customers' | 'vendors'
const enabled = new Map<GstParty, Promise<boolean>>()
/** Is the lookup set up? (asked once per session) */
export function gstLookupEnabled(party: GstParty = 'customers'): Promise<boolean> {
  if (!enabled.has(party)) enabled.set(party, api.get<{ enabled: boolean }>(`/${party}/gstin-lookup/status`).then(r => !!r.enabled).catch(() => false))
  return enabled.get(party)!
}
export const forgetGstLookupStatus = () => { enabled.clear() }

export const lookupGstin = (gstin: string, refresh = false, party: GstParty = 'customers') =>
  api.post<Taxpayer>(`/${party}/gstin-lookup`, { gstin, refresh })

export type PlatformGstLookup = {
  enabled: boolean; environment: 'live' | 'test'; apiKeyHint: string; hasKey: boolean; hasSecret: boolean
  usage: { api: number; cache: number; failed: number }
}
export const getPlatformGstLookup = () => api.get<PlatformGstLookup>('/platform/gst-lookup')
export const savePlatformGstLookup = (b: { enabled?: boolean; environment?: 'live' | 'test'; apiKey?: string; apiSecret?: string; clearKeys?: boolean }) =>
  api.put<PlatformGstLookup>('/platform/gst-lookup', b).then(r => { forgetGstLookupStatus(); return r })
export const testPlatformGstLookup = (gstin?: string) => api.post<Taxpayer>('/platform/gst-lookup/test', { gstin })
