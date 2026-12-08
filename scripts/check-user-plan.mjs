import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

const plans = await pool.query('SELECT id, name, max_users, max_branches, max_products, max_invoices, max_customers, max_vendors, max_warehouses FROM plans ORDER BY id');
console.log('=== PLANS ===');
console.table(plans.rows);

const user = await pool.query(`
  SELECT u.id, u.name, u.email, u.role, u.status, u.tenant_id, t.name as tenant_name, t.plan_id
  FROM app_users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.email = 'nagarathinamr8@gmail.com'
`);
console.log('=== USER ===');
console.table(user.rows);

await pool.end();
