/**
 * Migration 0084 — branch restriction that actually restricts, and nothing hidden by accident.
 *
 * Row policies are OR-ed unless RESTRICTIVE. Most business tables carry an older per-tenant policy
 * (tenant_id = app.current_tenant) next to 0079's branch_scope. Branch-restricted requests (Branch
 * Accountants; Admins with a branch picked) run as erp_branch_scope, where both apply:
 *   - app.current_tenant was never set → the tenant policy hid every row of tables without
 *     branch_scope (chart of accounts, groups, settings …: empty lists, "violates row-level
 *     security policy" when saving), and
 *   - with it set (server/db.ts now sets it), the permissive tenant policy would let every
 *     branch's rows through.
 * So branch_scope becomes RESTRICTIVE (always AND-ed). Tables whose only policy was branch_scope,
 * and tables with row security on but no policy at all (purchase line items), get a permissive
 * tenant_rows policy — each organisation has its own database, so every row in it is its own.
 *
 * New tables with a branch_code: add branch_scope AS RESTRICTIVE plus a permissive policy.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    DO $m$
    DECLARE r record;
    BEGIN
      -- Branch scope: always enforced on top of the other policies
      FOR r IN SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'branch_scope' AND permissive = 'PERMISSIVE' LOOP
        EXECUTE format('DROP POLICY branch_scope ON %I', r.tablename);
        EXECUTE format('CREATE POLICY branch_scope ON %I AS RESTRICTIVE USING (erp_branch_visible(branch_code)) WITH CHECK (erp_branch_visible(branch_code))', r.tablename);
      END LOOP;
      -- A restrictive policy alone admits nothing: give those tables (and tables with no policy) a permissive one
      FOR r IN
        SELECT c.relname AS tablename FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
           AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.permissive = 'PERMISSIVE')
      LOOP
        EXECUTE format('CREATE POLICY tenant_rows ON %I USING (true) WITH CHECK (true)', r.tablename);
      END LOOP;
    END $m$`)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DO $m$
    DECLARE r record;
    BEGIN
      FOR r IN SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_rows' LOOP
        EXECUTE format('DROP POLICY tenant_rows ON %I', r.tablename);
      END LOOP;
      FOR r IN SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'branch_scope' AND permissive = 'RESTRICTIVE' LOOP
        EXECUTE format('DROP POLICY branch_scope ON %I', r.tablename);
        EXECUTE format('CREATE POLICY branch_scope ON %I USING (erp_branch_visible(branch_code)) WITH CHECK (erp_branch_visible(branch_code))', r.tablename);
      END LOOP;
    END $m$`)
}
