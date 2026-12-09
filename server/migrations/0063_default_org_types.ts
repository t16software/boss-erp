/**
 * Migration 0063 — default organisation types (master database only)
 *
 * The signup page asks "What type of organisation?" from org_types, which no migration
 * filled — on a fresh database the list was empty. Adds a starter set when the table has
 * no rows at all; a Super Admin manages them afterwards under Settings → Organisation Types.
 * Icons are names from the signup page's icon map.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

const ORG_TYPES: [name: string, description: string, icon: string][] = [
  ['Retail',                   'Shops and showrooms selling to walk-in customers',     'Store'],
  ['Wholesale & Distribution', 'Bulk trading, distributors and stockists',             'Truck'],
  ['Manufacturing',            'Production with raw materials and finished goods',     'Factory'],
  ['Services',                 'Consulting, agencies and professional services',       'Briefcase'],
  ['Restaurant & Food',        'Restaurants, cafes, bakeries and food outlets',        'Utensils'],
  ['Healthcare',               'Clinics, pharmacies and diagnostic centres',           'Stethoscope'],
  ['Education',                'Schools, colleges and training institutes',            'GraduationCap'],
  ['Other',                    'Any other kind of business',                           'Building2'],
]

async function isMaster(client: pg.PoolClient) {
  const { rows: [r] } = await client.query('SELECT current_database() AS db')
  return r.db === MASTER_DB_NAME
}

export async function up(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  const { rows } = await client.query('SELECT 1 FROM org_types LIMIT 1')
  if (rows.length > 0) return
  for (const [i, [name, description, icon]] of ORG_TYPES.entries()) {
    await client.query(
      'INSERT INTO org_types (name, description, icon, sort_order) VALUES ($1, $2, $3, $4)',
      [name, description, icon, i + 1]
    )
  }
}

export async function down(client: pg.PoolClient) {
  if (!(await isMaster(client))) return
  await client.query('DELETE FROM org_types WHERE name = ANY($1)', [ORG_TYPES.map(t => t[0])])
}
