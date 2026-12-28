/**
 * Migration 0122 — sale proposals and packing lists had two "Internal Notes" boxes: the internal notes (never
 * printed) and a second one that saved to `notes` — which the document printed. The second box is gone; what was
 * typed in it moves to the internal notes, so it is kept and no longer printed.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  for (const t of ['proposals', 'packing_lists']) {
    const { rows: [c] } = await client.query(
      `SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name IN ('notes', 'internal_notes')`, [t])
    if (c.n < 2) continue
    const { rowCount } = await client.query(
      `UPDATE ${t} SET internal_notes = CASE WHEN TRIM(COALESCE(internal_notes, '')) = '' THEN TRIM(notes)
                                            ELSE internal_notes || E'\\n' || TRIM(notes) END,
                       notes = ''
        WHERE TRIM(COALESCE(notes, '')) <> ''`)
    if (rowCount) console.log(`  ${t}: ${rowCount} note(s) moved to the internal notes`)
  }
}

export async function down() {
  // Nothing to undo: the text is in the internal notes
}
