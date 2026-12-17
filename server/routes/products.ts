import { Router, type Request, type Response, type NextFunction } from 'express'
import pool from '../db.js'
import { crudRouter } from '../lib/crud.js'
import { limitProducts } from '../middleware/planLimits.js'
import { authenticate } from '../middleware/auth.js'
import { todayStr } from '../lib/sales-rules.js'
import { codeNotReused } from '../lib/codes.js'

const categoriesRouter = crudRouter({
  table: 'product_categories',
  orderBy: 'name',
  searchColumns: ['name'],
  softDelete: true,
})

const productsRouter = crudRouter({
  table: 'products',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'hsn'],
  softDelete: true,
  preCreate: limitProducts(),
})

/**
 * Stock only changes through stock movements (opening stock, GRN, delivery / invoice, adjustment,
 * transfer, production), so the stock register always adds up to the product's stock.
 *   create  a starting quantity becomes an "Opening Stock" movement
 *   update  stock in the body is ignored — a product form saved with an old figure must not
 *           overwrite stock that sales or purchases changed meanwhile
 */
const stockKeys = ['stockQty', 'stock_qty'] as const
const openingStock = (req: Request, res: Response, next: NextFunction) => {
  const b = req.body as Record<string, unknown>
  const qty = Math.max(0, Number(b.stockQty ?? b.stock_qty) || 0)
  for (const k of stockKeys) delete b[k]
  if (!qty) { next(); return }
  // After the product row is created (stock 0), record the opening stock and set the quantity
  const json = res.json.bind(res)
  res.json = ((row: Record<string, unknown>) => {
    if (res.statusCode !== 201 || !row?.id) return json(row)
    const t = req.user!.tenantId
    void (async () => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const { rows: [p] } = await client.query('SELECT id, code, name, unit, type, purchase_price FROM products WHERE id = $1 AND tenant_id = $2', [row.id, t])
        if (p && p.type !== 'Service') {
          const cost = Number(p.purchase_price) || 0
          await client.query(
            `INSERT INTO stock_movements (tenant_id, mov_no, date, type, product_id, product_code, product_name, unit, qty, unit_cost, total_cost, reference_no, notes)
             VALUES ($1,$2,$3,'Opening Stock',$4,$5,$6,$7,$8,$9,$10,'Opening stock','Entered when the product was created')`,
            [t, `OPEN-${p.id}-${p.code}`.slice(0, 40), todayStr(), p.id, p.code, p.name, p.unit ?? 'Nos', qty, cost, Math.round(qty * cost * 100) / 100])
          await client.query('UPDATE products SET stock_qty = stock_qty + $1 WHERE id = $2', [qty, p.id])
          row.stockQty = qty
        }
        await client.query('COMMIT')
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {})
        console.error('[products] opening stock', (e as Error).message)
      } finally { client.release() }
      json(row)
    })()
    return res
  }) as typeof res.json
  next()
}
const ignoreStock = (req: Request, _res: Response, next: NextFunction) => {
  const b = req.body as Record<string, unknown>
  for (const k of stockKeys) delete b[k]
  next()
}

const router = Router()
router.use('/categories', categoriesRouter)
const productCode = codeNotReused('products', 'code', 'code', 'product')
router.post('/', authenticate, productCode, openingStock)
router.put('/:id', authenticate, productCode, ignoreStock)
router.use(productsRouter)

export default router
