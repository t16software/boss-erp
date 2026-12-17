// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseCsv, readDataFile, toCsv, toXlsx } from './dataFileFormats'

const LABELS = [
  ['company', 'Company profile'], ['branches', 'Branches'],
  ['customerGroups', 'Customer groups'], ['customers', 'Customers'],
  ['products', 'Products'], ['templates', 'Templates'],
] as const
const KEYS = LABELS.map(([k]) => k)

const DATA = {
  company: { name: 'Acme', phone: '+91 98400 00000' },
  branches: [{ code: 'HO', name: 'Head Office', currency: 'INR', main: true }, { code: 'BR2', name: 'Branch, "Two"', currency: 'INR' }],
  customerGroups: [{ name: 'Corporate', type: 'normal', creditLimit: 100000 }],
  customers: [{ code: 'C001', name: '=HYPERLINK("x")', group: 'Corporate', address: 'Line 1\nLine 2' }],
  products: [{ code: 'P001', name: 'Widget', taxPct: 18, sellingPrice: 12.5 }],
  templates: { sales: { termsText: 'Payment within 30 days.', showLogo: false } },
}

describe('data file formats', () => {
  it('reads an Excel workbook back to the same JSON', async () => {
    const blob = await toXlsx(DATA, KEYS, LABELS)
    const file = new File([await blob.arrayBuffer()], 'export.xlsx')
    const { data } = await readDataFile(file, LABELS, KEYS)
    expect(data).toEqual(DATA)
  }, 30_000)   // exceljs is large: loading it can take seconds when every suite runs at once

  it('reads a CSV back, guessing the section from the file name', async () => {
    const csv = toCsv([['code', 'name', 'group', 'address'], ['C001', '=HYPERLINK("x")', 'Corporate', 'Line 1\nLine 2'], ['C002', 'Beta', null, null]])
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)   // formula guard
    const { data, csv: info } = await readDataFile(new File([csv], 'acme-customers.csv'), LABELS, KEYS)
    expect(info?.section).toBe('customers')
    expect(data).toEqual({ customers: [DATA.customers[0], { code: 'C002', name: 'Beta' }] })
  })

  it('guesses a CSV section from its columns and handles ; separators and booleans', async () => {
    const { data } = await readDataFile(new File(['code;name;currency;main\r\nHO;Head Office;INR;TRUE\r\n'], 'upload.csv'), LABELS, KEYS)
    expect(data).toEqual({ branches: [{ code: 'HO', name: 'Head Office', currency: 'INR', main: true }] })
  })

  it('parses quoted fields', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']])
  })
})
