import { Router } from 'express'
import { crudRouter } from '../lib/crud.js'
import { limitProducts } from '../middleware/planLimits.js'

const categoriesRouter = crudRouter({
  table: 'product_categories',
  orderBy: 'name',
  searchColumns: ['name'],
})

const productsRouter = crudRouter({
  table: 'products',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'hsn'],
  softDelete: true,
  preCreate: limitProducts(),
})

const router = Router()
router.use('/categories', categoriesRouter)
router.use(productsRouter)

export default router
