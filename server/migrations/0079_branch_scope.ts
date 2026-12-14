/**
 * Migration 0079 — Every business record belongs to a branch.
 *
 *   branches.is_main        one main branch per organisation (created on sign-up; existing
 *                           organisations get "MAIN", or their first branch is marked main)
 *   app_users.branch_code   the branch a user works in (defaults to the main branch)
 *   <business>.branch_code  stamped by trigger erp_branch_stamp():
 *                             branch-restricted user → always their own branch
 *                             admin / background job → the chosen branch, else the working
 *                             branch (app.branch_default), else the main branch
 *   Row-level security      policy branch_scope: when app.branch is set (a branch-restricted
 *                           user's request) only rows of that branch are visible / writable.
 *                           Admins, jobs and scripts run with app.branch = '' and see everything.
 *
 * The request context (app.branch, app.branch_default) is set per connection in server/db.ts.
 * Superusers bypass RLS, so restricted requests switch to role erp_branch_scope.
 */
import type pg from 'pg'

/** Records that are owned by a branch. Settings, classifications, logs and integrations stay org-wide. */
export const BRANCH_TABLES = [
  // masters
  'customers', 'vendors', 'products', 'employees', 'assets',
  'stock_locations', 'warehouse_zones', 'warehouse_aisles', 'warehouse_racks', 'warehouse_bins',
  'work_centres', 'boms', 'fleet_vehicles', 'fleet_drivers',
  'crm_leads', 'crm_contacts', 'crm_deals', 'crm_activities', 'crm_deal_history', 'crm_lead_events',
  'documents', 'letters', 'travel_packages', 'travel_tariffs', 'travel_bus_routes', 'travel_coupons',
  // transactions
  'proposals', 'packing_lists', 'delivery_vouchers', 'sales_invoices', 'credit_notes', 'proforma_invoices', 'sales_orders',
  'purchase_requests', 'purchase_quotations', 'purchase_flow_orders', 'purchase_orders', 'grns', 'purchase_invoices', 'debit_notes',
  'stock_movements', 'stock_adjustments', 'ledger_entries', 'vouchers',
  'pos_orders', 'pos_cash_sessions', 'work_orders', 'asset_maintenance', 'asset_transfers',
  'attendance', 'leave_requests', 'leave_adjustments', 'employee_documents',
  'fleet_trips', 'fleet_expenses', 'fleet_service_records', 'fleet_service_schedules',
  'travel_bookings', 'travel_package_bookings', 'travel_bus_trips', 'travel_seat_bookings',
  'ecom_orders', 'wa_campaigns',
]

export async function up(client: pg.PoolClient) {
  // ── Main branch per organisation ───────────────────────────────────────────
  await client.query(`ALTER TABLE branches ADD COLUMN IF NOT EXISTS is_main BOOLEAN NOT NULL DEFAULT FALSE`)
  const { rows: tenants } = await client.query<{ tenant_id: number }>(
    `SELECT DISTINCT tenant_id FROM app_users UNION SELECT DISTINCT tenant_id FROM branches`)
  for (const { tenant_id: t } of tenants) {
    const { rows: [has] } = await client.query(`SELECT 1 FROM branches WHERE tenant_id = $1 AND is_main`, [t])
    if (has) continue
    const { rows: [first] } = await client.query<{ id: number }>(
      `SELECT id FROM branches WHERE tenant_id = $1 ORDER BY (code = 'MAIN') DESC, id LIMIT 1`, [t])
    if (first) await client.query(`UPDATE branches SET is_main = TRUE WHERE id = $1`, [first.id])
    else await client.query(
      `INSERT INTO branches (tenant_id, code, name, currency, status, is_main)
       VALUES ($1, 'MAIN', 'Main Branch', COALESCE((SELECT currency FROM tenants WHERE id = $1), 'INR'), 'Active', TRUE)`, [t])
  }
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_branches_one_main ON branches(tenant_id) WHERE is_main`)

  // ── Users work in a branch ─────────────────────────────────────────────────
  await client.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS branch_code VARCHAR(20) NOT NULL DEFAULT ''`)
  await client.query(`
    UPDATE app_users u SET branch_code = b.code
      FROM branches b WHERE b.tenant_id = u.tenant_id AND b.is_main AND u.branch_code = ''`)

  // ── Helpers ────────────────────────────────────────────────────────────────
  await client.query(`
    CREATE OR REPLACE FUNCTION erp_branch_default() RETURNS VARCHAR LANGUAGE sql STABLE AS $f$
      SELECT COALESCE(
        NULLIF(current_setting('app.branch_default', true), ''),
        (SELECT code FROM branches WHERE is_main ORDER BY id LIMIT 1),
        'MAIN')
    $f$`)
  await client.query(`
    CREATE OR REPLACE FUNCTION erp_branch_visible(b VARCHAR) RETURNS BOOLEAN LANGUAGE sql STABLE AS $f$
      SELECT COALESCE(current_setting('app.branch', true), '') = '' OR b = current_setting('app.branch', true)
    $f$`)
  await client.query(`
    CREATE OR REPLACE FUNCTION erp_branch_stamp() RETURNS trigger LANGUAGE plpgsql AS $f$
    DECLARE scope TEXT := COALESCE(current_setting('app.branch', true), '');
    BEGIN
      IF scope <> '' THEN
        NEW.branch_code := scope;                         -- branch users can only write their own branch
      ELSIF NEW.branch_code IS NULL OR NEW.branch_code = '' THEN
        NEW.branch_code := CASE
          WHEN TG_OP = 'UPDATE' AND COALESCE(OLD.branch_code, '') <> '' THEN OLD.branch_code
          ELSE erp_branch_default() END;
      END IF;
      RETURN NEW;
    END $f$`)

  // Role used for branch-restricted requests when the app connects as a superuser
  await client.query(`
    DO $d$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_branch_scope') THEN
        BEGIN CREATE ROLE erp_branch_scope NOLOGIN; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      END IF;
    END $d$`)
  const { rows: [role] } = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'erp_branch_scope'`)
  if (role) {
    await client.query(`GRANT USAGE ON SCHEMA public TO erp_branch_scope`)
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_branch_scope`)
    await client.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO erp_branch_scope`)
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO erp_branch_scope`)
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_branch_scope`)
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO erp_branch_scope`)
  }

  // ── Branch-owned tables ────────────────────────────────────────────────────
  for (const t of BRANCH_TABLES) {
    const { rows: [exists] } = await client.query(`SELECT to_regclass($1) AS r`, [`public.${t}`])
    if (!exists?.r) continue
    await client.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS branch_code VARCHAR(20)`)
    await client.query(`
      UPDATE ${t} x SET branch_code = b.code
        FROM branches b WHERE b.tenant_id = x.tenant_id AND b.is_main AND COALESCE(x.branch_code, '') = ''`)
    await client.query(`CREATE INDEX IF NOT EXISTS ix_${t}_branch ON ${t}(branch_code)`)
    await client.query(`DROP TRIGGER IF EXISTS trg_${t}_branch ON ${t}`)
    await client.query(`CREATE TRIGGER trg_${t}_branch BEFORE INSERT OR UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION erp_branch_stamp()`)
    await client.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`)
    await client.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`)
    await client.query(`DROP POLICY IF EXISTS branch_scope ON ${t}`)
    await client.query(`CREATE POLICY branch_scope ON ${t} USING (erp_branch_visible(branch_code)) WITH CHECK (erp_branch_visible(branch_code))`)
  }
}

export async function down(client: pg.PoolClient) {
  for (const t of BRANCH_TABLES) {
    const { rows: [exists] } = await client.query(`SELECT to_regclass($1) AS r`, [`public.${t}`])
    if (!exists?.r) continue
    await client.query(`DROP POLICY IF EXISTS branch_scope ON ${t}`)
    await client.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`)
    await client.query(`ALTER TABLE ${t} DISABLE ROW LEVEL SECURITY`)
    await client.query(`DROP TRIGGER IF EXISTS trg_${t}_branch ON ${t}`)
    await client.query(`DROP INDEX IF EXISTS ix_${t}_branch`)
  }
  await client.query(`DROP FUNCTION IF EXISTS erp_branch_stamp()`)
  await client.query(`DROP FUNCTION IF EXISTS erp_branch_visible(VARCHAR)`)
  await client.query(`DROP FUNCTION IF EXISTS erp_branch_default()`)
  await client.query(`ALTER TABLE app_users DROP COLUMN IF EXISTS branch_code`)
  await client.query(`DROP INDEX IF EXISTS ux_branches_one_main`)
  await client.query(`ALTER TABLE branches DROP COLUMN IF EXISTS is_main`)
}
