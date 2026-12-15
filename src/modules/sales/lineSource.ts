/**
 * Lines moved in from an earlier sales stage — proposal → packing list → delivery → invoice,
 * proposal / proforma → invoice, invoice → credit note — carry `src`, the source document's
 * number. Saved with the document, so the rule holds whenever it is opened again:
 *
 *   - every stage: the line's product name and unit can't be changed
 *   - invoices / credit notes: its tax % and the document's tax treatment are fixed as well;
 *     the GST type (intra / inter-state) is fixed too when the source set it (`srcGst`)
 */
export type GstType = 'cgst_sgst' | 'igst'
export type SourcedLine = { src?: string; srcGst?: GstType }

export const fromSource = (line: SourcedLine): boolean => !!line.src

/** Mark lines as coming from document `ref` (and, when known, the GST type it fixed) */
export function withSource<T extends object>(items: readonly T[], ref: string, gst?: GstType): (T & SourcedLine)[] {
  return items.map(i => {
    const prev = i as SourcedLine
    return { ...i, src: ref, ...(gst ?? prev.srcGst ? { srcGst: gst ?? prev.srcGst } : {}) }
  })
}

/** Fields a sourced line keeps from its source */
export const LOCKED_FIELDS = new Set(['productName', 'unit'])
export const LOCKED_TAX_FIELDS = new Set(['productName', 'unit', 'taxPct'])

/** Tooltip on a locked field */
export const lockedTip = (line: SourcedLine) => `From ${line.src} — carried from the earlier stage and can't be changed here`

/** Document-level tax lock: any sourced line fixes the tax treatment; srcGst fixes the GST type */
export const taxLocked = (items: readonly SourcedLine[]) => items.some(fromSource)
export const lockedGst = (items: readonly SourcedLine[]): GstType | undefined => items.find(i => i.srcGst)?.srcGst
