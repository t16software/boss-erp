import { crudRouter } from '../lib/crud.js'
export default crudRouter({ table: 'notifications', orderBy: 'sent_at DESC', searchColumns: ['subject','recipient'] })
