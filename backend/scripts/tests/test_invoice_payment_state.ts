import assert from 'assert'
import fs from 'fs'
import path from 'path'

process.env.DATABASE_URL = ''

async function main() {
  const { pendingStatusForPaidInvoice } = await import('../../src/modules/invoices')
  const { MAINTENANCE_ARCHIVE_METHOD } = await import('../../src/lib/maintenanceInvoiceDraft')

  assert.equal(pendingStatusForPaidInvoice({ status: 'paid' }), 'issued')
  assert.equal(pendingStatusForPaidInvoice({ status: 'paid', sent_at: '2026-08-03T10:00:00.000Z' }), 'sent')
  assert.throws(() => pendingStatusForPaidInvoice({ status: 'issued' }), /only_paid_can_restore_pending/)
  assert.throws(() => pendingStatusForPaidInvoice({ status: 'paid', invoice_type: 'receipt' }), /cannot_restore_pending_receipt/)

  assert.throws(() => pendingStatusForPaidInvoice({
    status: 'paid', invoice_type: 'invoice', primary_source_type: 'work_order', payment_method: MAINTENANCE_ARCHIVE_METHOD,
  }), /maintenance_archive_has_no_collection/)
  assert.equal(pendingStatusForPaidInvoice({
    status: 'paid', invoice_type: 'invoice', primary_source_type: 'work_order', payment_method: 'bank_transfer',
  }), 'issued')

  const source = fs.readFileSync(path.resolve(__dirname, '../../src/modules/invoices.ts'), 'utf8')
  const markPaid = source.slice(source.indexOf("router.post('/:id/mark-paid'"), source.indexOf("router.post('/:id/restore-pending'"))
  const restorePending = source.slice(source.indexOf("router.post('/:id/restore-pending'"), source.indexOf("router.post('/:id/record-payment'"))
  for (const route of [markPaid, restorePending]) {
    assert.match(route, /pgRunInTransaction\(async \(client\)/)
    assert.match(route, /await client\.query\(\s*`INSERT INTO invoice_payment_events/)
    assert.doesNotMatch(route, /await pgInsert\('invoice_payment_events'/)
  }

  const archiveStart = source.indexOf("router.post('/work-order/:id/archive-invoice'")
  assert.ok(archiveStart >= 0)
  const archiveEnd = source.indexOf('\nrouter.', archiveStart + 1)
  const archive = source.slice(archiveStart, archiveEnd < 0 ? undefined : archiveEnd)
  assert.match(archive.split('async (req')[0], /requirePerm\('property_maintenance.view'\).*requirePerm\('invoice.view'\).*requirePerm\('invoice.issue'\)/)
  assert.match(archive, /pgRunInTransaction\(async \(client\)/)
  assert.match(archive, /property_maintenance WHERE id=\$1 FOR UPDATE[\s\S]+assertMaintenanceArchiveEligible\(work\)[\s\S]+readLinkedMaintenanceInvoice\(client, id, true\)[\s\S]+isArchivedPaidMaintenanceInvoice\(existing\)[\s\S]+return \{ invoice_id: existing\.id[\s\S]+maintenanceArchiveReview\(client, work, existing\)[\s\S]+nextInvoiceNoByType/)
  const linked = source.slice(source.indexOf('async function readLinkedMaintenanceInvoice('), source.indexOf('async function maintenanceArchiveReview('))
  assert.match(linked, /SELECT i\.\* FROM invoices[\s\S]+FOR UPDATE OF i[\s\S]+rows\.length > 1/)
  const eligibility = source.slice(source.indexOf('function assertMaintenanceArchiveEligible('), source.indexOf('function sendMaintenanceArchiveError('))
  assert.match(eligibility, /work\.pay_method !== 'landlord_pay' \|\| work\.status !== 'closed'/)
  assert.match(restorePending, /FOR UPDATE[\s\S]+pendingStatusForPaidInvoice\(inv\)[\s\S]+INSERT INTO invoice_payment_events/)

  process.stdout.write('test_invoice_payment_state: ok\n')
}

main().catch((error) => {
  process.stderr.write(String((error as any)?.stack || (error as any)?.message || error) + '\n')
  process.exit(1)
})
