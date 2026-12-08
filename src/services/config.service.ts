// ─── Config Service ───────────────────────────────────────────────────────────
import type { SystemConfig, ModuleKey, ServiceResult } from '../types'

export function updateConfig(
  current: SystemConfig,
  patch: Partial<SystemConfig>,
): ServiceResult<SystemConfig> {
  if (patch.fiscalYear !== undefined && !patch.fiscalYear.trim()) {
    return { ok: false, error: 'Fiscal year cannot be empty.' }
  }
  if (patch.baseCurrency !== undefined && !patch.baseCurrency.trim()) {
    return { ok: false, error: 'Base currency cannot be empty.' }
  }
  return { ok: true, data: { ...current, ...patch } }
}

export function toggleFeatureFlag(
  flags: Record<ModuleKey, boolean>,
  key: ModuleKey,
  lockedKeys: readonly ModuleKey[],
): ServiceResult<Record<ModuleKey, boolean>> {
  if (lockedKeys.includes(key)) {
    return { ok: false, error: `Module "${key}" is locked and cannot be toggled.` }
  }
  return { ok: true, data: { ...flags, [key]: !flags[key] } }
}
