/** snake_case → camelCase for DB rows going to the client */
export function toCamel(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
      v,
    ])
  )
}

/** camelCase → snake_case for request bodies going to DB */
export function toSnake(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [
      k.replace(/([A-Z])/g, c => '_' + c.toLowerCase()),
      v,
    ])
  )
}

/**
 * Apply a column alias map (DB col → frontend field) after toCamel.
 * e.g. { cust_group: 'group' } renames the camelCase 'custGroup' back to 'group'.
 * Pass the DB-column name as key (snake_case), frontend name as value.
 */
export function applyAliasToRow(
  row: Record<string, unknown>,
  columnMap: Record<string, string>,
): Record<string, unknown> {
  const camelMap: Record<string, string> = {}
  for (const [dbCol, frontendKey] of Object.entries(columnMap)) {
    const camelCol = dbCol.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    camelMap[camelCol] = frontendKey
  }
  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    result[camelMap[k] ?? k] = v
  }
  return result
}

/**
 * Reverse alias map for writes: frontend field → DB column (snake_case).
 * e.g. { cust_group: 'group' } means frontend 'group' → DB 'cust_group'.
 */
export function reverseAliasToSnake(
  obj: Record<string, unknown>,
  columnMap: Record<string, string>,
): Record<string, unknown> {
  // Build reverse map: frontend key → DB col
  const reverseMap: Record<string, string> = {}
  for (const [dbCol, frontendKey] of Object.entries(columnMap)) {
    reverseMap[frontendKey] = dbCol
  }
  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    result[reverseMap[k] ?? k] = v
  }
  return result
}
