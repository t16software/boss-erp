import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

// Update by ID to be exact
const r = await pool.query(`UPDATE app_users SET role = 'Admin' WHERE id = 10 RETURNING id, name, email, role`);
console.log('✓ Updated:');
console.table(r.rows);

// Confirm Super Admin for root@freerp.io (already was, just confirm)
const r2 = await pool.query(`SELECT id, name, email, role FROM app_users WHERE email = 'root@freerp.io'`);
console.log('✓ Super Admin:');
console.table(r2.rows);

await pool.end();
