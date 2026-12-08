import { crudRouter } from '../lib/crud.js'
export default crudRouter({ table: 'documents', orderBy: 'uploaded_at DESC', searchColumns: ['name'] })
