const { Pool } = require('pg')
const pool = new Pool({ connectionString: 'postgres://postgres:root@127.0.0.1:5432/freerp' })

pool.query(`SELECT id,email,tenant_id,role FROM app_users WHERE email = 'nagarathinamr8@gmail.com'`)
  .then(r => { console.log('user', JSON.stringify(r.rows)); return r.rows[0]?.tenant_id })
  .then(tenantId => {
    if (!tenantId) { console.log('no user found'); pool.end(); return }
    return pool.query(`
      INSERT INTO tenant_billing_invoices (tenant_id, invoice_no, period, due_date, amount, currency, status, paid_at) VALUES
      ($1, 'BILL-2026-004', 'May 2026', '2026-05-01', 599, 'INR', 'Due',  NULL),
      ($1, 'BILL-2026-003', 'Apr 2026', '2026-04-01', 599, 'INR', 'Paid', '2026-04-02'),
      ($1, 'BILL-2026-002', 'Mar 2026', '2026-03-01', 599, 'INR', 'Paid', '2026-03-01'),
      ($1, 'BILL-2026-001', 'Feb 2026', '2026-02-01', 599, 'INR', 'Paid', '2026-02-03')
    `, [tenantId]).then(r2 => { console.log('inserted', r2.rowCount); pool.end() })
  })
  .catch(e => { console.error(e.message); pool.end() })

