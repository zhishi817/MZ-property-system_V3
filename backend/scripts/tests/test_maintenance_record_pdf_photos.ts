import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import type { R2ObjectReadResult } from '../../src/r2'

// This process never creates a real database pool or R2 client.
process.env.DATABASE_URL = ''
process.env.R2_ENDPOINT = ''
process.env.R2_STORAGE_NAMESPACE = 'fixture-maintenance'
process.env.API_BASE = 'https://api.fixture.test'
process.env.FRONTEND_BASE_URL = 'https://web.fixture.test'
process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex')

const db = require('../../src/dbAdapter')
const r2 = require('../../src/r2')
const { openMaintenancePdfArtifact, maintenancePdfArtifactCacheVersion } = require('../../src/lib/maintenanceRecordPdfArtifact')
const images = new Map<string, Buffer>()
const reads: string[] = []
const uploads: Buffer[] = []
const writes: { state: string; args: any[] }[] = []
let storedArtifact: { key: string; original: Buffer; body: Buffer; contentType: string } | null = null
let persistedFiles: any[] = []
let insertedJobParams: any
let lookedUpTemplate = ''

const v6Kind = 'maintenance_record_pdf_v6'
let mismatchedWorkKey = ''
let mismatchedRepairKey = ''
let lastClaimSql = ''
let lastQueuedRetrySql = ''
const jpegWidths = [1101, 1102, 1103, 1104, 1105, 1106, 1107]
const rawKeys = [
  'cleaning/media/fixture-task/fixture-photo',
  'mzapp/1796000000001-aaaaaa.jpg',
  'mzapp/1796000000002-bbbbbb.jpg',
  'mzapp/1796000000003-cccccc.jpg',
  'mzapp/1796000000004-dddddd.jpg',
  'maintenance/1796000000005-eeeeee.jpg',
  'cleaning/1796000000006-ffffff.jpg',
]
let row: any
let kind = v6Kind
let attempt = 1
let missingKey = ''
let unavailableKey = ''
let corruptKey = ''
let failPrintImage = false

const query = async (sql: string, args: any[] = []): Promise<any> => {
  if (sql.includes('to_regclass')) return { rows: [{ t: 'pdf_jobs' }] }
  if (sql.includes('schema_migrations')) return { rowCount: 1 }
  if (/^\s*(?:BEGIN|COMMIT|ROLLBACK|SET LOCAL)\b/.test(sql)) return { rows: [] }
  if (sql.includes('WITH picked')) {
    assert.equal(args[3], true)
    lastClaimSql = sql
    return { rows: [{ id: 'fixture-job', kind, params: { record_id: row.id, quality_mode: 'compressed', requested_by: 'fixture-admin' }, attempts: attempt, max_attempts: 3 }] }
  }
  if (/FROM (property_maintenance|external_maintenance_orders|maintenance_workflow_events|work_tasks)\s+LIMIT 0/.test(sql)) return { rows: [] }
  if (sql.includes('SELECT id FROM property_maintenance')) return { rowCount: 1 }
  if (sql.includes("params->>'template_version'")) {
    lookedUpTemplate = args[2]
    return { rows: [] }
  }
  if (sql.includes('INSERT INTO pdf_jobs')) {
    assert.equal(args[2], v6Kind)
    assert.match(sql, /'infinity'::timestamptz/)
    insertedJobParams = JSON.parse(args[1])
    return { rowCount: 1 }
  }
  if (sql.includes('SELECT id, status, stage, result_files, kind FROM pdf_jobs')) {
    assert.equal(args[2], v6Kind)
    return { rows: args[3] === 'fixture-admin' ? [{ id: 'fixture-job', kind: v6Kind, status: 'success', stage: 'done', result_files: persistedFiles }] : [] }
  }
  if (sql.includes('FROM users u LEFT JOIN user_roles')) {
    return { rows: args[0] === 'fixture-admin' ? [{ role: 'admin', roles: ['admin'] }] : [] }
  }
  if (sql.includes('work_record_photo_references') && sql.includes('cleaning_offline_tasks')) return { rows: [] }
  if (sql.includes('SELECT candidate.reference')) return { rows: args[0] === mismatchedWorkKey ? [{ reference: `r2://fixture-maintenance/${mismatchedWorkKey}` }] : [] }
  if (sql.includes("'property_maintenance'::text AS feedback_source_type")) {
    const candidate = { feedback_source_type: 'property_maintenance', feedback_source_id: row.id, property_id: row.property_id,
      source_task_id: row.source_task_id, photo_urls: row.photo_urls, completion_photo_urls: row.completion_photo_urls, repair_photo_urls: row.repair_photo_urls }
    return { rows: args[0] === `%${mismatchedRepairKey}%`
      ? [candidate, { ...candidate, feedback_source_id: 'other-repair', property_id: 'other-property' }]
      : [candidate] }
  }
  if (sql.includes('FROM cleaning_tasks t') && sql.includes('has_execution_evidence')) {
    return { rows: args[0] === row.source_task_id && args[1] === row.property_id ? [{ id: row.source_task_id }] : [] }
  }
  if (sql.includes('JOIN pdf_jobs job')) return { rows: [{ property_id: row.property_id, source_task_id: row.source_task_id }] }
  if (sql.includes('FROM property_maintenance m') || sql.includes('FROM property_deep_cleaning d')) return { rows: [row] }
  if (sql.includes('property_deep_cleaning') && kind === 'deep_cleaning_record_pdf' && /(?:CREATE|ALTER) TABLE/.test(sql)) return { rows: [] }
  if (sql.startsWith('UPDATE pdf_jobs')) {
    if (sql.includes("last_error_code='lease_reclaimed'")) return { rowCount: 0 }
    const state = sql.includes("status='failed'") ? 'failed'
      : sql.includes("status='queued'") ? 'queued'
        : sql.includes('status=$2') ? args[1] : ''
    if (state) writes.push({ state, args })
    if (state === 'queued') lastQueuedRetrySql = sql
    if (state === 'success') persistedFiles = JSON.parse(args.find(value => typeof value === 'string' && value.startsWith('[{')))
    return { rowCount: 1 }
  }
  throw new Error(`Unexpected SQL in isolated worker fixture: ${sql}`)
}
db.hasPg = true
db.pgPool = { query, connect: async () => ({ query, release() {} }) }
r2.hasR2 = true
r2.r2KeyFromUrl = (url: string) => url.startsWith('https://media.fixture.test/')
  ? new URL(url).pathname.slice(1) : null
r2.r2GetObjectByKeyDetailed = async (key: string): Promise<R2ObjectReadResult> => {
  reads.push(key)
  if (key === unavailableKey) return { status: 'unavailable' }
  if (key === missingKey || !images.has(key)) return { status: 'not_found' }
  return { status: 'ok', object: { body: key === corruptKey ? Buffer.from('not an image') : images.get(key)!, contentType: 'image/jpeg' } }
}
r2.r2Upload = async (key: string, type: string, result: Buffer) => {
  if (kind === v6Kind) {
    assert.equal(type, 'application/octet-stream')
    assert.match(key, /\.bin$/)
    assert.notEqual(result.subarray(0, 4).toString(), '%PDF')
    assert.throws(() => openMaintenancePdfArtifact(result, 'other-job'))
    const corrupted = Buffer.from(result)
    corrupted[corrupted.length - 1] ^= 1
    assert.throws(() => openMaintenancePdfArtifact(corrupted, 'fixture-job'))
    const original = openMaintenancePdfArtifact(result, 'fixture-job')
    storedArtifact = { key, original, body: result, contentType: type }
    uploads.push(original)
  } else {
    assert.equal(type, 'application/pdf')
    assert.match(key, /\.pdf$/)
    uploads.push(result)
  }
  return 'https://media.fixture.test/generated'
}

r2.r2GetObjectByKey = async (key: string) => storedArtifact?.key === key ? storedArtifact : null

const browserModule = require('../../src/lib/playwright')
const originalBrowser = browserModule.getChromiumBrowser
browserModule.getChromiumBrowser = async () => {
  const browser = await originalBrowser()
  if (!failPrintImage && kind !== 'deep_cleaning_record_pdf') return browser
  return {
    newContext: async () => {
      const context = await browser.newContext()
      if (kind === 'deep_cleaning_record_pdf') {
        await context.route('https://media.fixture.test/**', (route: any) => route.fulfill({
          contentType: 'image/jpeg',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: images.get(rawKeys[0]),
        }))
      }
      const newPage = context.newPage.bind(context)
      context.newPage = async () => {
        const page = await newPage()
        if (failPrintImage) {
          const emulateMedia = page.emulateMedia.bind(page)
          page.emulateMedia = async (opts: any) => {
            await emulateMedia(opts)
            await page.locator('img').last().evaluate((img: HTMLImageElement) => {
              img.setAttribute('src', 'data:image/jpeg;base64,broken')
              img.removeAttribute('onerror')
              img.removeAttribute('data-fallback')
            })
          }
        }
        return page
      }
      return context
    },
  }
}
const { warmupMaintenanceRuntimeSchema } = require('../../src/lib/maintenanceRuntimeSchema')
const worker = require('../../src/services/pdfJobsWorker')
const { processPdfJobsOnce } = worker
worker.schedulePdfJobsKick = () => {}
const router = require('../../src/modules/maintenance').router

async function callRoute(path: string, user?: any, body?: any) {
  const route = router.stack.find((layer: any) => layer.route?.path === path).route
  const req = { params: { id: path.endsWith('/download') ? 'fixture-job' : row.id }, user, body }
  let status = 200
  let payload: any
  const headers = new Map()
  const res = {
    status: (value: number) => { status = value; return res },
    setHeader: (name: string, value: string) => headers.set(name, value),
    json: (value: unknown) => { payload = value; return res },
    send: (value: unknown) => { payload = value; return res },
  }
  let allowed = false
  await route.stack[0].handle(req, res, () => { allowed = true })
  if (allowed) await route.stack[1].handle(req, res)
  return { status, payload, headers }
}

function projectRow(count: 5 | 7) {
  const canonical = (key: string) => `r2://fixture-maintenance/${key}`
  return {
    id: 'fixture-repair', property_id: 'fixture-property', source_task_id: 'fixture-task', work_no: 'FIXTURE-3102', occurred_at: '2026-11-29',
    photo_urls: [rawKeys[0]],
    completion_photo_urls: rawKeys.slice(1, 5).map(canonical),
    repair_photo_urls: count === 5 ? null
      : [rawKeys[1], `https://media.fixture.test/${rawKeys[5]}`, rawKeys[6]],
  }
}

async function runCase(expected: string, expectedCode = '') {
  uploads.length = 0
  reads.length = 0
  writes.length = 0
  const result = await processPdfJobsOnce({ limit: 1, scheduleRetries: false })
  assert.equal(result.processed, 1)
  assert.equal(result.ok, expected === 'success' ? 1 : 0)
  assert.equal(uploads.length, expected === 'success' ? 1 : 0, 'partial bytes must not be uploaded')
  assert.deepEqual(writes.map(x => x.state), [expected])
  if (expectedCode) assert.ok(writes[0].args.includes(expectedCode))
  if (expected === 'success' && kind === v6Kind) {
    assert.match(writes[0].args.join(' '), /maintenance-aes256gcm-v1/)
    assert.match(writes[0].args.join(' '), /\/maintenance\/pdf-jobs\/fixture-job\/download/)
    assert.doesNotMatch(writes[0].args.join(' '), /media\.fixture\.test/)
  }
}

async function verifyPdf(pdf: Buffer, expectedWidths: number[], expectedHeights: number[]) {
  const doc = await PDFDocument.load(pdf)
  const drawnRefs = new Set<string>()
  const sizes: number[][] = []
  for (const page of doc.getPages()) {
    const contents = doc.context.lookup(page.node.Contents())
    const streams = contents instanceof PDFArray ? contents.asArray().map(ref => doc.context.lookup(ref)) : [contents]
    const operators = streams.map(stream => {
      assert.ok(stream instanceof PDFRawStream)
      return Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii')
    }).join(' ')
    const refs = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
    for (const [, name] of operators.matchAll(/\/([^\s/]+)\s+Do\b/g)) {
      const reference = refs?.get(PDFName.of(name))
      if (!reference) continue
      const image = doc.context.lookupMaybe(reference, PDFRawStream)
      if (!image || image.dict.get(PDFName.of('Subtype'))?.toString() !== '/Image') continue
      const token = reference.toString()
      if (drawnRefs.has(token)) continue
      drawnRefs.add(token)
      sizes.push([
        image.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber(),
        image.dict.lookup(PDFName.of('Height'), PDFNumber).asNumber(),
      ])
    }
  }
  assert.equal(sizes.length, expectedWidths.length)
  assert.deepEqual(sizes.map(x => x[0]), expectedWidths)
  assert.deepEqual(sizes.map(x => x[1]), expectedHeights)
}

async function main() {
  for (const [index, key] of rawKeys.entries()) {
    images.set(key, await sharp({
      create: { width: jpegWidths[index], height: 480 + 30 * index, channels: 3,
        background: { r: 18 + 33 * index, g: 219 - 27 * index, b: 44 + 30 * index } },
    }).jpeg().toBuffer())
  }
  await warmupMaintenanceRuntimeSchema()
  const secret = process.env.JWT_SECRET
  const cacheVersion = maintenancePdfArtifactCacheVersion('fixture-version')
  process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex')
  assert.notEqual(maintenancePdfArtifactCacheVersion('fixture-version'), cacheVersion)
  process.env.JWT_SECRET = ''
  assert.throws(() => maintenancePdfArtifactCacheVersion('fixture-version'), { code: 'MAINTENANCE_PDF_STORAGE_NOT_CONFIGURED' })
  process.env.JWT_SECRET = secret
  row = projectRow(5)
  await runCase('success')
  assert.deepEqual(reads, rawKeys.slice(0, 5))
  assert.match(writes[0].args.join(' '), /compressed.*图片 5 张/)
  await verifyPdf(uploads[0], jpegWidths.slice(0, 5), [480, 510, 540, 570, 600])
  const admin = { sub: 'fixture-admin', role: 'admin' }
  assert.equal((await callRoute('/pdf-jobs/:id/download')).status, 401)
  assert.equal((await callRoute('/pdf-jobs/:id/download', { sub: 'fixture-other', role: 'fixture-forbidden' })).status, 403)
  const download = await callRoute('/pdf-jobs/:id/download', admin)
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('Content-Type'), 'application/pdf')
  assert.deepEqual(download.payload, uploads[0])
  const create = await callRoute('/pdf-jobs/:id', admin, { template_version: 'old-client' })
  assert.equal(create.status, 200)
  assert.match(lookedUpTemplate, /^maintenanceRecordPdf\.v6\.completePhotos:/)
  assert.equal(insertedJobParams.template_version, lookedUpTemplate)
  assert.equal(insertedJobParams.requested_by, 'fixture-admin')
  assert.match(lastClaimSql, /maintenance_due_at/)
  assert.match(lastClaimSql, /kind <> 'maintenance_record_pdf'/)
  assert.equal((await callRoute('/pdf-jobs/:id/download', { sub: 'other-manager', role: 'admin' })).status, 404)
  if (process.env.MZ132_LOCAL_PDF_EVIDENCE_DIR) await fs.writeFile(path.join(process.env.MZ132_LOCAL_PDF_EVIDENCE_DIR, 'five.pdf'), uploads[0])

  row = projectRow(7)
  await runCase('success')
  assert.deepEqual(reads, rawKeys, 'normalized legacy alias does not duplicate the canonical after image')
  assert.match(writes[0].args.join(' '), /thumbnail.*图片 7 张/)
  await verifyPdf(uploads[0], Array(7).fill(900), jpegWidths.map((w, i) => Math.round((480 + 30 * i) * 900 / w)))
  if (process.env.MZ132_LOCAL_PDF_EVIDENCE_DIR) await fs.writeFile(path.join(process.env.MZ132_LOCAL_PDF_EVIDENCE_DIR, 'seven.pdf'), uploads[0])

  missingKey = rawKeys[6]
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  missingKey = ''
  failPrintImage = true
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  failPrintImage = false
  corruptKey = rawKeys[3]
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  corruptKey = ''
  unavailableKey = rawKeys[3]
  await runCase('queued', 'MAINTENANCE_PHOTO_READ_TEMPORARY')
  assert.match(lastQueuedRetrySql, /THEN 'infinity'::timestamptz/)
  assert.match(lastQueuedRetrySql, /maintenance_due_at/)
  attempt = 3
  await runCase('failed', 'MAINTENANCE_PHOTO_READ_TEMPORARY')
  unavailableKey = ''
  attempt = 1
  await runCase('success')

  row = { ...projectRow(5), completion_photo_urls: ['r2://another-namespace/mzapp/1796000000001-aaaaaa.jpg'] }
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  assert.deepEqual(reads, [rawKeys[0]])
  // Present on the requested repair, but also independently bound to a
  // different record/task in the same bucket. Never call R2 for this object.
  row = projectRow(5)
  mismatchedRepairKey = rawKeys[2]
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  assert.ok(!reads.includes(mismatchedRepairKey))
  mismatchedRepairKey = ''
  mismatchedWorkKey = rawKeys[3]
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  assert.ok(!reads.includes(mismatchedWorkKey))
  mismatchedWorkKey = ''
  const unrelatedUpload = 'cleaning/media/another-task/fixture-photo'
  row = { ...projectRow(5), photo_urls: [unrelatedUpload] }
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  assert.ok(!reads.includes(unrelatedUpload))
  const syntheticNestedKey = 'mzapp/profile-documents/fixture-user/documents/example.jpg'
  row = { ...projectRow(5), completion_photo_urls: [`r2://fixture-maintenance/${syntheticNestedKey}`] }
  await runCase('failed', 'PHOTO_LOAD_INCOMPLETE')
  assert.ok(!reads.includes(syntheticNestedKey))
  row = { ...projectRow(5), photo_urls: [], completion_photo_urls: [] }
  await runCase('failed', 'NO_PHOTOS_TO_RENDER')
  assert.deepEqual(reads, [])

  kind = 'deep_cleaning_record_pdf'
  row = { ...projectRow(5), photo_urls: ['https://media.fixture.test/deep-cleaning/legacy.jpg'], repair_photo_urls: [] }
  await runCase('success')
  assert.match(writes[0].args.join(' '), /compressed.*图片 1 张/)
  assert.deepEqual(reads, [], 'deep cleaning still uses its existing URL-based path')
  console.log('Maintenance PDF worker: synthetic 5/7 complete artifacts, strict partial/invalid failures, bounded retry, namespace guard, deep-cleaning regression passed')
}

main().finally(() => browserModule.resetChromiumBrowser()).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
