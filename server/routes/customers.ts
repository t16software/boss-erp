import { Router } from 'express'
import { crudRouter } from '../lib/crud.js'
import { limitCustomers } from '../middleware/planLimits.js'

const groupsRouter = crudRouter({
  table: 'customer_groups',
  orderBy: 'name',
  searchColumns: ['name'],
})

const customersRouter = crudRouter({
  table: 'customers',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'email', 'phone'],
  columnMap: { cust_group: 'group' },
  softDelete: true,
  preCreate: limitCustomers(),
})

const router = Router()
router.use('/groups', groupsRouter)
router.use(customersRouter)

export default router
