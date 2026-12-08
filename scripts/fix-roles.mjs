import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

const users = await pool.query(`
  SELECT u.id, u.name, u.email, u.role, u.status, u.tenant_id, t.name as tenant_name
  FROM app_users u JOIN tenants t ON t.id = u.tenant_id
  WHERE u.email IN ('root@freerp.io', 'nagarathinamr8@gmail.com')
  ORDER BY u.id
`);
console.log('=== BEFORE ===');
console.table(users.rows);

// Update roles
await pool.query(`UPDATE app_users SET role = 'Super Admin' WHERE email = 'root@freerp.io'`);
await pool.query(`UPDATE app_users SET role = 'Admin' WHERE email = 'nagarathinamr8@gmail.com'`);
console.log('✓ root@freerp.io → Super Admin');
console.log('✓ nagarathinamr8@gmail.com → Admin');

const after = await pool.query(`
  SELECT u.id, u.name, u.email, u.role, u.status, u.tenant_id, t.name as tenant_name
  FROM app_users u JOIN tenants t ON t.id = u.tenant_id
  WHERE u.email IN ('root@freerp.io', 'nagarathinamr8@gmail.com')
  ORDER BY u.id
`);
console.log('=== AFTER ===');
console.table(after.rows);

await pool.end();
