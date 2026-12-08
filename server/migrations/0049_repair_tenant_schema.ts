/**
 * Migration 0049 — Repair tenant databases
 *
 * 0031, 0043 and 0044 used the global pool instead of the migration client, so
 * on tenant databases they ran against master and left the tenant unchanged
 * (notably sales_invoices.pos_order_id was missing, breaking every invoice save).
 * Re-apply them idempotently; on master this is a no-op.
 */
import type pg from 'pg'
import { up as orgTypes } from './0031_org_types.js'
import { up as posLink } from './0043_sinv_nullable_customer_pos_link.js'
import { up as renameCounter } from './0044_rename_default_counter.js'

export async function up(client: pg.PoolClient) {
  await orgTypes(client)
  await posLink(client)
  await renameCounter(client)
}

export async function down() {
  // Nothing to undo — these changes belong to 0031 / 0043 / 0044
}
