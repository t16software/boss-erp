/**
 * Migration 0113 — documents keep the customer / vendor as they were (history never changes)
 *
 * Each sales and purchase document gets party_snapshot (JSONB): the party's id, code, name, GSTIN,
 * phone, email, address, state and contact at the time of the document. Screens and printed copies
 * read the name and details from it, so deleting a customer or vendor, or renaming / re-addressing
 * one later, never changes old invoices, GRNs and the rest.
 *
 * A trigger fills it on every path that writes documents (API, Quick Invoice, POS, imports …):
 *   - on insert, and whenever the document's party changes
 *   - while the document is still a Draft, on every save (a draft follows corrections to the party)
 * Once issued, the snapshot is never touched again. Existing documents are filled from the party
 * records (deleted parties are only soft-deleted, so their rows are still there).
 */
import type pg from 'pg'

const SALES = ['proposals', 'proforma_invoices', 'sales_orders', 'packing_lists', 'delivery_vouchers', 'sales_invoices', 'credit_notes', 'pos_orders']
const PURCHASE = ['purchase_quotations', 'purchase_flow_orders', 'purchase_orders', 'grns', 'purchase_invoices', 'debit_notes']

const snapshot = (alias: string) => `jsonb_build_object(
  'id', ${alias}.id, 'code', ${alias}.code, 'name', ${alias}.name, 'gstNo', COALESCE(${alias}.gst_no, ''), 'phone', COALESCE(${alias}.phone, ''),
  'email', COALESCE(${alias}.email, ''), 'address', COALESCE(${alias}.address, ''), 'stateCode', COALESCE(${alias}.state_code, ''),
  'contact', COALESCE(${alias}.contact, ''), 'at', NOW())`

export async function up(client: pg.PoolClient) {
  for (const [kind, partyTable, col] of [['customer', 'customers', 'customer_id'], ['vendor', 'vendors', 'vendor_id']] as const) {
    await client.query(`
      CREATE OR REPLACE FUNCTION erp_party_snapshot_${kind}() RETURNS trigger LANGUAGE plpgsql AS $fn$
      DECLARE p ${partyTable}%ROWTYPE;
      BEGIN
        IF NEW.${col} IS NULL THEN
          IF TG_OP = 'UPDATE' AND OLD.${col} IS NOT NULL THEN NEW.party_snapshot := '{}'::jsonb; END IF;
          RETURN NEW;
        END IF;
        IF TG_OP = 'INSERT'
           OR NEW.${col} IS DISTINCT FROM OLD.${col}
           OR COALESCE(NEW.party_snapshot, '{}'::jsonb) = '{}'::jsonb
           OR COALESCE(NEW.status, '') = 'Draft' THEN
          SELECT * INTO p FROM ${partyTable} WHERE id = NEW.${col} AND tenant_id = NEW.tenant_id;
          IF FOUND THEN NEW.party_snapshot := ${snapshot('p')}; END IF;
        ELSE
          NEW.party_snapshot := OLD.party_snapshot;   -- issued: the party as it was stays, whatever the request sent
        END IF;
        RETURN NEW;
      END $fn$`)
  }

  for (const [tables, kind, partyTable, col] of [[SALES, 'customer', 'customers', 'customer_id'], [PURCHASE, 'vendor', 'vendors', 'vendor_id']] as const) {
    for (const t of tables) {
      const { rows: [ok] } = await client.query(`SELECT to_regclass($1) IS NOT NULL AS has`, [t])
      if (!ok.has) continue
      await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS party_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb`)
      await client.query(`DROP TRIGGER IF EXISTS trg_${t}_party_snapshot ON ${t}`)
      await client.query(`CREATE TRIGGER trg_${t}_party_snapshot BEFORE INSERT OR UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION erp_party_snapshot_${kind}()`)
      // Existing documents: the party record as it is now (the best history there is)
      await client.query(`ALTER TABLE ${t} DISABLE TRIGGER trg_${t}_party_snapshot`)
      await client.query(`
        UPDATE ${t} d SET party_snapshot = ${snapshot('p')}
          FROM ${partyTable} p
         WHERE p.id = d.${col} AND p.tenant_id = d.tenant_id AND d.party_snapshot = '{}'::jsonb`)
      await client.query(`ALTER TABLE ${t} ENABLE TRIGGER trg_${t}_party_snapshot`)
    }
  }
  // POS walk-in sales keep the name typed at the counter
  await client.query(`
    UPDATE pos_orders SET party_snapshot = jsonb_build_object('name', customer_name)
     WHERE customer_id IS NULL AND COALESCE(customer_name, '') <> '' AND party_snapshot = '{}'::jsonb`).catch(() => {})
}

export async function down(client: pg.PoolClient) {
  for (const t of [...SALES, ...PURCHASE]) {
    const { rows: [ok] } = await client.query(`SELECT to_regclass($1) IS NOT NULL AS has`, [t])
    if (!ok.has) continue
    await client.query(`DROP TRIGGER IF EXISTS trg_${t}_party_snapshot ON ${t}`)
    await client.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS party_snapshot`)
  }
  await client.query(`DROP FUNCTION IF EXISTS erp_party_snapshot_customer(); DROP FUNCTION IF EXISTS erp_party_snapshot_vendor()`)
}
