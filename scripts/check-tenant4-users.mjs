import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

// Users in tenant 4
const users = await pool.query(`SELECT id, name, email, role, status FROM app_users WHERE tenant_id = 4 ORDER BY id`);
console.log('=== TENANT 4 USERS ===');
console.table(users.rows);

await pool.end();
