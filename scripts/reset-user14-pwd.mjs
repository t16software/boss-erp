import pg from 'pg';
import bcrypt from 'bcryptjs';

const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

const newPassword = 'Admin@123';
const hash = await bcrypt.hash(newPassword, 10);

await pool.query(`UPDATE app_users SET password_hash = $1 WHERE id = 14`, [hash]);
console.log(`✓ Password reset for user id 14 (nagarathinamr8@gmail.com)`);
console.log(`  New password: ${newPassword}`);

await pool.end();
