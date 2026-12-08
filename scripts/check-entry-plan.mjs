import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

// Entry plan full details
const plan = await pool.query(`SELECT * FROM plans WHERE id = 4`);
console.log('=== ENTRY PLAN ===');
console.table(plan.rows);

// Current feature flags for tenant 4
const flags = await pool.query(`SELECT key, enabled FROM feature_flags WHERE tenant_id = 4 ORDER BY key`);
console.log('=== TENANT 4 FEATURE FLAGS ===');
console.table(flags.rows);

// Check plans table columns
const cols = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='plans' ORDER BY ordinal_position`);
console.log('=== PLANS COLUMNS ===');
console.log(cols.rows.map(r => r.column_name).join(', '));

await pool.end();
