import { Router } from 'express'
import { crudRouter } from '../lib/crud.js'
import { limitVendors } from '../middleware/planLimits.js'
import { authenticate } from '../middleware/auth.js'
import { codeNotReused } from '../lib/codes.js'

const groupsRouter = crudRouter({
  table: 'vendor_groups',
  orderBy: 'name',
  searchColumns: ['name'],
  softDelete: true,
})

const vendorsRouter = crudRouter({
  table: 'vendors',
  orderBy: 'name',
  searchColumns: ['name', 'code', 'email', 'phone'],
  columnMap: { vendor_group: 'group', auto_group: 'autoGroup' },
  softDelete: true,
  preCreate: [limitVendors(), codeNotReused('vendors', 'code', 'code', 'vendor')],
})

const router = Router()
router.use('/groups', groupsRouter)
router.put('/:id', authenticate, codeNotReused('vendors', 'code', 'code', 'vendor'))
router.use(vendorsRouter)

export default router
