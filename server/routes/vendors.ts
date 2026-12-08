import { Router } from 'express'
import { crudRouter } from '../lib/crud.js'
import { limitVendors } from '../middleware/planLimits.js'

const groupsRouter = crudRouter({
  table: 'vendor_groups',
  orderBy: 'name',
  searchColumns: ['name'],
})

const vendorsRouter = crudRouter({
  table: 'vendors',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'email', 'phone'],
  columnMap: { vendor_group: 'group', auto_group: 'autoGroup' },
  preCreate: limitVendors(),
})

const router = Router()
router.use('/groups', groupsRouter)
router.use(vendorsRouter)

export default router
