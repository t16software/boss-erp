import pg from 'pg';
const pool = new pg.Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' });

const ENTRY_PLAN_ID = 4;
const TENANT_ID = 4;

// Entry plan included_modules
const { rows: [plan] } = await pool.query(`SELECT included_modules FROM plans WHERE id = $1`, [ENTRY_PLAN_ID]);
const entryModules = new Set(plan.included_modules);
console.log('Entry plan modules:', [...entryModules].join(', '));

// 1. Update tenant plan_id
await pool.query(`UPDATE tenants SET plan_id = $1 WHERE id = $2`, [ENTRY_PLAN_ID, TENANT_ID]);
console.log(`✓ tenant ${TENANT_ID} plan_id → ${ENTRY_PLAN_ID} (Entry)`);

// 2. Sync feature_flags: set enabled=true for Entry modules, false for others
const { rows: flags } = await pool.query(`SELECT key FROM feature_flags WHERE tenant_id = $1`, [TENANT_ID]);
for (const { key } of flags) {
  const shouldEnable = entryModules.has(key);
  await pool.query(
    `UPDATE feature_flags SET enabled = $1 WHERE tenant_id = $2 AND key = $3`,
    [shouldEnable, TENANT_ID, key]
  );
  console.log(`  flag "${key}" → ${shouldEnable ? 'enabled' : 'disabled'}`);
}

// 3. Insert any Entry modules not yet in feature_flags
const existingKeys = new Set(flags.map(f => f.key));
for (const mod of entryModules) {
  if (!existingKeys.has(mod)) {
    await pool.query(
      `INSERT INTO feature_flags (tenant_id, key, enabled) VALUES ($1, $2, true)`,
      [TENANT_ID, mod]
    );
    console.log(`  flag "${mod}" → inserted (enabled)`);
  }
}

console.log('\n✅ Done. Tenant 4 is now on Entry plan.');
await pool.end();
