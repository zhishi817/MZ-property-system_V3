import assert from 'node:assert/strict'
import { maintenanceInvoiceLine as line, maintenanceInvoiceIssueDate } from '../../src/lib/maintenanceInvoiceDraft'
assert.deepEqual(line({ maintenance_amount: '88', has_gst: true, maintenance_amount_includes_gst: true, invoice_description_en: 'Replaced damaged blind cord' }, 'MSQ4504E'), { description: 'Replaced damaged blind cord', quantity: 1, unit_price: 88, gst_type: 'GST_INCLUDED_10' })
assert.equal(line({ maintenance_amount: 60, parts_amount: 20, has_parts: true, has_gst: true }, '').unit_price, 80)
assert.equal(line({ maintenance_amount: 60, parts_amount: 20, has_parts: true, maintenance_amount_includes_parts: true }, '').unit_price, 60)
assert.equal(line({ maintenance_amount: 55, has_gst: false }, '').gst_type, 'GST_FREE')
assert.match(line({ maintenance_amount: 55, details: '[{"content":"浴室漏水打胶"}]' }, 'ROOM01').description, /bathroom.*water leak.*ROOM01/)
assert.equal(line({ maintenance_amount: 55, details: '请跟房东确认后再说' }, '').description, 'Maintenance service')
assert.throws(() => line({ maintenance_amount: 0 }, ''), /大于零/)
assert.throws(() => line({ maintenance_amount: 'n/a' }, ''), /不正确/)
assert.equal(maintenanceInvoiceIssueDate(new Date('2026-12-31T13:30:00Z')), '2027-01-01')
assert.equal(maintenanceInvoiceIssueDate(new Date('2026-06-30T13:30:00Z')), '2026-06-30')
console.log('Maintenance invoice input/GST mapping passed')
