/**
 * Modules that are not available yet. These screens are front-end prototypes with built-in
 * sample data and no server storage, so they are switched off for every organisation and
 * hidden from the sidebar, the Extensions marketplace and the module toggles.
 * Remove a key from this list once its tables and API exist.
 */
export const UNAVAILABLE_MODULES: readonly string[] = [
  'hrm', 'recruitment', 'payroll',
  'vehicle', 'assets', 'projects', 'maintenance', 'budget',
  'helpdesk', 'whatsapp', 'surveys',
]

/** Marketplace listings that have no feature behind them yet — shown as "Coming soon" */
export const UNBUILT_EXTENSIONS: readonly string[] = ['accounting-vouchers', 'direct-invoices']

export const isModuleAvailable = (key: string) => !UNAVAILABLE_MODULES.includes(key)
