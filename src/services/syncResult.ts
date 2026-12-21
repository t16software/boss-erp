/**
 * What a list save (App's apiSync) tells the form that asked for it: true once the server has the change, or the
 * server's message when it refused (a code already used, a plan limit, a rule). The form stays open with what was
 * typed on a refusal — it closes and says "saved" only on true. A handler that returns nothing counts as saved.
 */
export type SyncResult = true | string

/** Did the save fail? (narrows to the server's message) */
export const failed = (r: void | SyncResult): r is string => typeof r === 'string'
