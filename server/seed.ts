/**
 * Seed script — inserts initial tenant + Super Admin user.
 * Run once after migrations:  npm run seed
 *
 * ⚠️  CHANGE THE SUPER ADMIN PASSWORD IMMEDIATELY AFTER FIRST LOGIN.
 * Demo users are for development only — do not seed on production.
 */
import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { pool } from './db.js'

// Resets the Super Admin password and adds demo users — never on production
if (process.env.NODE_ENV === 'production') {
  console.error('server/seed.ts is for development only and must not run with NODE_ENV=production.')
  process.exit(1)
}

async function seed() {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // ── Tenant ────────────────────────────────────────────────────────────────
    const tenantRes = await client.query<{ id: number }>(`
      INSERT INTO tenants (code, name, currency, timezone, gst_no, status)
      VALUES ('ACME', 'BOSS Cloud', 'INR', 'Asia/Kolkata', '33AABCU9603R1ZU', 'Active')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `)
    const tenantId = tenantRes.rows[0].id
    console.log(`✓ Tenant "BOSS Cloud" — id=${tenantId}`)

    // ── Super Admin ───────────────────────────────────────────────────────────
    const passwordHash = await bcrypt.hash('Admin@123', 12)
    await client.query(`
      INSERT INTO app_users (tenant_id, name, email, password_hash, role, status)
      VALUES ($1, 'Super Root', 'root@freerp.io', $2, 'Super Admin', 'Active')
      ON CONFLICT (email) DO UPDATE
        SET password_hash = EXCLUDED.password_hash,
            role          = EXCLUDED.role,
            status        = EXCLUDED.status
    `, [tenantId, passwordHash])
    console.log('✓ Super Admin: root@freerp.io / Admin@123')
    console.log('  ⚠️  Change this password immediately after first login!')

    // ── Additional demo users (DEV ONLY — do not run on production) ──────────
    const demoHash = await bcrypt.hash('demo', 12)
    const demoUsers = [
      { name: 'Arun Kumar',  email: 'arun@acme.com',  role: 'Admin' },
      { name: 'Priya S',     email: 'priya@acme.com', role: 'Finance Manager' },
      { name: 'Meena R',     email: 'meena@acme.com', role: 'Branch Accountant' },
    ]
    for (const u of demoUsers) {
      await client.query(`
        INSERT INTO app_users (tenant_id, name, email, password_hash, role, status)
        VALUES ($1, $2, $3, $4, $5, 'Active')
        ON CONFLICT (email) DO UPDATE
          SET password_hash = EXCLUDED.password_hash,
              role          = EXCLUDED.role,
              status        = EXCLUDED.status
      `, [tenantId, u.name, u.email, demoHash, u.role])
      console.log(`✓ ${u.role}: ${u.email} / demo`)
    }

    // ── Main Branch (every record belongs to a branch; see migration 0079) ──────
    await client.query(`
      INSERT INTO branches (tenant_id, code, name, currency, status, is_main)
      SELECT $1, 'MAIN', 'Main Branch', 'INR', 'Active', TRUE
       WHERE NOT EXISTS (SELECT 1 FROM branches WHERE tenant_id = $1 AND is_main)
      ON CONFLICT (tenant_id, code) DO NOTHING
    `, [tenantId])
    await client.query(`
      UPDATE app_users SET branch_code = (SELECT code FROM branches WHERE tenant_id = $1 AND is_main)
       WHERE tenant_id = $1 AND branch_code = ''
    `, [tenantId])
    console.log('✓ Main branch')

    // ── Customer Groups ───────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO customer_groups (tenant_id, name, payment_terms, credit_limit, color, description) VALUES
        ($1, 'Retail',      'Immediate', 50000,   '#3b82f6', 'Walk-in and retail buyers'),
        ($1, 'Wholesale',   '30 days',   200000,  '#8b5cf6', 'Bulk purchase customers'),
        ($1, 'Corporate',   '45 days',   500000,  '#0D9488', 'Corporate accounts with contracts'),
        ($1, 'Government',  '60 days',   1000000, '#f59e0b', 'Government and PSU buyers'),
        ($1, 'Distributor', '30 days',   300000,  '#ec4899', 'Distribution channel partners'),
        ($1, 'Other',       '30 days',   100000,  '#94a3b8', 'Miscellaneous customer segment')
      ON CONFLICT (tenant_id, name) DO NOTHING
    `, [tenantId])
    console.log('✓ Customer groups (6)')

    // ── Vendors ───────────────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO vendors (tenant_id, code, name, contact, email, phone, address, gst_no, payment_terms, status) VALUES
        ($1, 'V001', 'Raw Materials Co',    'Siva Kumar',  'siva@rawmaterials.com',    '+91-9900112233', '23, Industrial Area, Pune - 411001',    '09AABCR1234A1Z0', '30 days', 'Active'),
        ($1, 'V002', 'Office Supplies Hub', 'Anita Desai', 'anita@officesupplies.com', '+91-9811223344', '56, Commercial St, Mumbai - 400001',    '',                '30 days', 'Active')
      ON CONFLICT (tenant_id, code) DO NOTHING
    `, [tenantId])
    console.log('✓ Vendors (2)')

    // ── Customers ─────────────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO customers (tenant_id, code, name, cust_group, contact, email, phone, address, gst_no, credit_limit, payment_terms, status) VALUES
        ($1, 'C001', 'Tech Solutions Pvt Ltd', 'Corporate', 'Raj Sharma',    'raj@techsolutions.com',  '+91-9876543210', '12, Anna Salai, Chennai - 600002',        '33AAUTS1234F1ZG', 50000,  '45 days',  'Active'),
        ($1, 'C002', 'Global Traders Ltd',     'Wholesale', 'Priya Menon',   'priya@globaltraders.com','+91-9944332211', '45, MG Road, Bangalore - 560001',         '29AABCG5678H2Z6', 75000,  '30 days',  'Active'),
        ($1, 'C003', 'Sunrise Enterprises',    'Retail',    'Karthik Rajan', 'karthik@sunrise.com',    '+91-9812345678', '7, Nehru Street, Coimbatore - 641001',    '',                25000,  'Immediate','Active')
      ON CONFLICT (tenant_id, code) DO NOTHING
    `, [tenantId])
    console.log('✓ Customers (3)')

    // ── Product Categories ────────────────────────────────────────────────────
    const catRes = await client.query<{ id: number; name: string }>(`
      INSERT INTO product_categories (tenant_id, name, color) VALUES
        ($1, 'Office Supplies',  '#3b82f6'),
        ($1, 'IT & Electronics', '#8b5cf6'),
        ($1, 'Steel & Metals',   '#f59e0b'),
        ($1, 'Packaging',        '#10b981'),
        ($1, 'Services',         '#6366f1'),
        ($1, 'Industrial',       '#ef4444')
      ON CONFLICT (tenant_id, name) DO UPDATE SET color = EXCLUDED.color
      RETURNING id, name
    `, [tenantId])
    const catMap: Record<string, number> = {}
    for (const r of catRes.rows) catMap[r.name] = r.id
    console.log('✓ Product categories (6)')

    // ── Products ──────────────────────────────────────────────────────────────
    const products = [
      { code:'P001', name:'Office Chair',          type:'Goods',          cat:'Office Supplies',  unit:'Nos', buy:3400,  sell:4200,  tax:18, hsn:'9401', qty:25,   reorder:5   },
      { code:'P002', name:'LED Monitor 24"',        type:'Goods',          cat:'IT & Electronics', unit:'Nos', buy:11800, sell:14500, tax:18, hsn:'8528', qty:12,   reorder:3   },
      { code:'P003', name:'Steel Rods (10mm)',      type:'Raw Material',   cat:'Steel & Metals',   unit:'Kg',  buy:800,   sell:950,   tax:18, hsn:'7214', qty:500,  reorder:100 },
      { code:'P004', name:'Cardboard Boxes (L)',    type:'Goods',          cat:'Packaging',        unit:'Nos', buy:45,    sell:65,    tax:12, hsn:'4819', qty:1000, reorder:200 },
      { code:'P005', name:'Assembly Service',       type:'Service',        cat:'Services',         unit:'Job', buy:0,     sell:8000,  tax:18, hsn:'9987', qty:0,    reorder:0   },
      { code:'P006', name:'USB-C Hub 7-port',       type:'Goods',          cat:'IT & Electronics', unit:'Nos', buy:1800,  sell:2400,  tax:18, hsn:'8473', qty:30,   reorder:10  },
      { code:'P007', name:'Laptop Stand',           type:'Goods',          cat:'IT & Electronics', unit:'Nos', buy:2500,  sell:3200,  tax:18, hsn:'8473', qty:18,   reorder:5   },
      { code:'P008', name:'Finished Steel Frames',  type:'Finished Goods', cat:'Steel & Metals',   unit:'Nos', buy:1800,  sell:2200,  tax:18, hsn:'7308', qty:45,   reorder:10  },
      { code:'P009', name:'Industrial Pumps',       type:'Goods',          cat:'Industrial',       unit:'Nos', buy:38000, sell:45000, tax:18, hsn:'8413', qty:8,    reorder:2   },
      { code:'P010', name:'Laptop Stand Pro',       type:'Goods',          cat:'IT & Electronics', unit:'Nos', buy:3200,  sell:4100,  tax:18, hsn:'8473', qty:0,    reorder:5,  status:'Inactive' },
    ]
    for (const p of products) {
      await client.query(`
        INSERT INTO products
          (tenant_id, code, name, type, category_id, unit, purchase_price, selling_price, tax_pct, hsn, stock_qty, reorder_level, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (tenant_id, code) DO NOTHING
      `, [tenantId, p.code, p.name, p.type, catMap[p.cat] ?? null, p.unit,
          p.buy, p.sell, p.tax, p.hsn, p.qty, p.reorder, (p as { status?: string }).status ?? 'Active'])
    }
    console.log('✓ Products (10)')

    // ── Purchase Orders ───────────────────────────────────────────────────────
    // Use vendor IDs 1 and 2 (seeded previously or already in DB)
    const vendorRes = await client.query<{ id: number }>(`SELECT id FROM vendors WHERE tenant_id=$1 ORDER BY id LIMIT 2`, [tenantId])
    if (vendorRes.rows.length >= 1) {
      const v1 = vendorRes.rows[0].id
      const v2 = vendorRes.rows.length >= 2 ? vendorRes.rows[1].id : v1

      const poCheck = await client.query(`SELECT COUNT(*) FROM purchase_orders WHERE tenant_id=$1`, [tenantId])
      if (Number((poCheck.rows[0] as Record<string,unknown>).count) === 0) {
        const po1 = await client.query<{ id: number }>(`
          INSERT INTO purchase_orders (tenant_id, po_no, date, vendor_id, status, branch_code, subtotal, total_tax, grand_total, notes)
          VALUES ($1,'PO-26001','2026-04-05',$2,'Received','HQ',70000,12600,82600,'Urgent steel delivery')
          RETURNING id
        `, [tenantId, v1])
        await client.query(`
          INSERT INTO purchase_order_items (po_id, product_name, qty, unit, unit_price, tax_pct, amount, tax_amount, total, sort_order) VALUES
            ($1,'Steel Rods (10mm)',50,'Kg',800,18,40000,7200,47200,1),
            ($1,'Steel Sheets',20,'Nos',1500,18,30000,5400,35400,2)
        `, [po1.rows[0].id])

        const po2 = await client.query<{ id: number }>(`
          INSERT INTO purchase_orders (tenant_id, po_no, date, vendor_id, status, branch_code, subtotal, total_tax, grand_total, notes)
          VALUES ($1,'PO-26002','2026-04-08',$2,'Ordered','HQ',52000,9360,61360,'')
          RETURNING id
        `, [tenantId, v2])
        await client.query(`
          INSERT INTO purchase_order_items (po_id, product_name, qty, unit, unit_price, tax_pct, amount, tax_amount, total, sort_order) VALUES
            ($1,'Laptop Stand',10,'Nos',2500,18,25000,4500,29500,1),
            ($1,'USB-C Hub 7-port',15,'Nos',1800,18,27000,4860,31860,2)
        `, [po2.rows[0].id])

        const po3 = await client.query<{ id: number }>(`
          INSERT INTO purchase_orders (tenant_id, po_no, date, vendor_id, status, branch_code, subtotal, total_tax, grand_total, notes)
          VALUES ($1,'PO-26003','2026-04-12',$2,'Draft','HQ',9000,1080,10080,'Monthly packing order')
          RETURNING id
        `, [tenantId, v1])
        await client.query(`
          INSERT INTO purchase_order_items (po_id, product_name, qty, unit, unit_price, tax_pct, amount, tax_amount, total, sort_order) VALUES
            ($1,'Cardboard Boxes (L)',200,'Nos',45,12,9000,1080,10080,1)
        `, [po3.rows[0].id])

        console.log('✓ Purchase orders (3)')
      } else {
        console.log('- Purchase orders already exist, skipping')
      }
    }

    // ── Sales Orders ──────────────────────────────────────────────────────────
    const custRes = await client.query<{ id: number }>(`SELECT id FROM customers WHERE tenant_id=$1 ORDER BY id LIMIT 4`, [tenantId])
    if (custRes.rows.length >= 1) {
      const c1 = custRes.rows[0].id
      const c2 = custRes.rows.length >= 2 ? custRes.rows[1].id : c1
      const c3 = custRes.rows.length >= 3 ? custRes.rows[2].id : c1

      const soCheck = await client.query(`SELECT COUNT(*) FROM sales_orders WHERE tenant_id=$1`, [tenantId])
      if (Number((soCheck.rows[0] as Record<string,unknown>).count) === 0) {
        const so1 = await client.query<{ id: number }>(`
          INSERT INTO sales_orders (tenant_id, so_no, date, customer_id, status, branch_code, subtotal, total_discount, total_tax, grand_total, notes)
          VALUES ($1,'SO-26001','2026-04-03',$2,'Invoiced','HQ',74000,3300,12726,83426,'Priority delivery')
          RETURNING id
        `, [tenantId, c1])
        await client.query(`
          INSERT INTO sales_order_items (so_id, product_name, qty, unit, unit_price, discount_pct, tax_pct, amount, discount_amount, tax_amount, total, sort_order) VALUES
            ($1,'Finished Steel Frames',30,'Nos',2200,5,18,66000,3300,11286,73986,1),
            ($1,'Assembly Service',1,'Job',8000,0,18,8000,0,1440,9440,2)
        `, [so1.rows[0].id])

        const so2 = await client.query<{ id: number }>(`
          INSERT INTO sales_orders (tenant_id, so_no, date, customer_id, status, branch_code, subtotal, total_discount, total_tax, grand_total, notes)
          VALUES ($1,'SO-26002','2026-04-07',$2,'Shipped','HQ',35000,700,4116,38416,'')
          RETURNING id
        `, [tenantId, c2])
        await client.query(`
          INSERT INTO sales_order_items (so_id, product_name, qty, unit, unit_price, discount_pct, tax_pct, amount, discount_amount, tax_amount, total, sort_order) VALUES
            ($1,'Concrete Mix (50Kg)',100,'Bags',350,2,12,35000,700,4116,38416,1)
        `, [so2.rows[0].id])

        const so3 = await client.query<{ id: number }>(`
          INSERT INTO sales_orders (tenant_id, so_no, date, customer_id, status, branch_code, subtotal, total_discount, total_tax, grand_total, notes)
          VALUES ($1,'SO-26003','2026-04-11',$2,'Confirmed','HQ',44925,4493,7277,47709,'Spring promotion')
          RETURNING id
        `, [tenantId, c3])
        await client.query(`
          INSERT INTO sales_order_items (so_id, product_name, qty, unit, unit_price, discount_pct, tax_pct, amount, discount_amount, tax_amount, total, sort_order) VALUES
            ($1,'Product Bundle A',50,'Nos',499,10,18,24950,2495,4041,26496,1),
            ($1,'Product Bundle B',25,'Nos',799,10,18,19975,1998,3236,21213,2)
        `, [so3.rows[0].id])

        console.log('✓ Sales orders (3)')
      } else {
        console.log('- Sales orders already exist, skipping')
      }
    }

    await client.query('COMMIT')
    console.log('\n✅ Seed complete.\n')
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Seed failed:', err)
    process.exit(1)
  } finally {
    client.release()
    await pool.end()
  }
}

seed()
