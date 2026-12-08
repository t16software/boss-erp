import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

const r = await pool.query(`
  SELECT u.id, u.name, u.email, u.role, u.status, u.tenant_id, t.name as tenant_name, t.plan_id
  FROM app_users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE u.id = 14
`);
console.log('=== USER ID 14 ===');
console.table(r.rows);

await pool.end();
