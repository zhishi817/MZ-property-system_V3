import assert from 'node:assert/strict'
function stub(path: string, exports: any) {
  const key = require.resolve(path)
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
}
let unrelatedWork = 0
const unexpected = async () => { unrelatedWork++; throw new Error('unverified request must not reach DB or storage') }
stub('../../src/dbAdapter', { pgPool: { query: unexpected }, pgRunInTransaction: unexpected })
stub('../../src/r2', { hasR2: true, r2UploadImmutable: unexpected, r2ExistsByKey: unexpected })
stub('../../src/lib/maintenanceRuntimeSchema', { isMaintenanceRuntimeSchemaReady: () => true })
const { appendWorkerRepairBeforePhoto, canReadWorkerRepairBeforePhoto, workerRepairBeforePhotoKey, workerRepairBeforePhotosRouter } =
  require('../../src/modules/workerRepairBeforePhotos') as typeof import('../../src/modules/workerRepairBeforePhotos')
const { workerTaskCorrectionRouter } =
  require('../../src/modules/workerTaskCorrection') as typeof import('../../src/modules/workerTaskCorrection')

const id = '11111111-1111-4111-8111-111111111111'
const worker = { sub: 'w1', role: 'maintenance_staff' }
const otherWorker = { sub: 'w2', role: 'maintenance_staff' }
const admin = { sub: 'admin1', role: 'admin' }

async function test(internal: boolean) {
  const domain = internal ? 'property_maintenance' : 'external_maintenance_orders'
  const taskId = `${domain}:r1`
  const key = workerRepairBeforePhotoKey(taskId, 'w1', id)
  const source: any = { id: 'r1', assignee_id: 'w1', status: 'assigned', review_status: null, property_id: internal ? 'p1' : null, photo_urls: ['old'] }
  const projection: any = { id: taskId, assignee_id: 'w1', status: 'assigned', property_id: source.property_id, photo_urls: ['old-projection'] }
  const timeline: string[] = []
  const db = { query: async (sql: string, args?: any[]) => {
    timeline.push(sql)
    if (sql.startsWith('UPDATE')) {
      const expected = internal ? source : projection
      assert.match(sql, internal ? /^UPDATE property_maintenance SET photo_urls/ : /^UPDATE work_tasks SET photo_urls/)
      assert.doesNotMatch(sql, /\bcompletion_photo_urls\b|\bstatus\s*=/)
      assert.deepEqual(args, [internal ? 'r1' : taskId, key])
      expected.photo_urls.push(key)
      return { rows: [{ photo_urls: expected.photo_urls }] }
    }
    if (sql.includes('FROM work_tasks WHERE id::text=$1 AND source_type=$2')) {
      assert.deepEqual(args, [taskId, domain, 'r1'])
      return { rows: [projection] }
    }
    if (sql.includes('SELECT source_type, source_id FROM work_tasks')) return { rows: [] } // no correction evidence
    assert.deepEqual(args, ['r1'])
    return { rows: [source] }
  } }
  const already = internal ? 'old' : 'old-projection'
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, worker, key), false)
  timeline.length = 0
  assert.deepEqual(await appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), { reference: key, before_photo_urls: [already, key] })
  assert.match(timeline[0], /FOR UPDATE$/)
  assert.match(timeline[1], /FOR UPDATE$/)
  assert.deepEqual(await appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), { reference: key, before_photo_urls: [already, key] })
  assert.equal(timeline.filter(sql => sql.startsWith('UPDATE')).length, 1)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, worker, key), true)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, admin, key), true)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, otherWorker, key), false)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, { ...worker, role: 'cleaner' }, key), false)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, `${domain}:r2`, worker, key), false)
  for (const status of ['pending_review', 'closed', 'cancelled']) {
    source.status = status
    await assert.rejects(appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), /repair_before_unavailable/)
  }
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, worker, key), true)
  source.status = 'assigned'; source.review_status = 'approved'
  await assert.rejects(appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), /repair_before_unavailable/)
  source.review_status = null; projection.assignee_id = 'w2'
  await assert.rejects(appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), /repair_before_unavailable/)
  projection.assignee_id = 'w1'; projection.property_id = 'wrong'
  await assert.rejects(appendWorkerRepairBeforePhoto(db, taskId, 'w1', id), /repair_before_unavailable/)
  assert.equal(await canReadWorkerRepairBeforePhoto(db, taskId, worker, key), false)
}

async function assertUnverifiedRoute(router: any, path: string, method: string, code: string) {
  const route = router.stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method])?.route
  assert.ok(route, path)
  const result: { status: number; body?: any } = { status: 200 }
  const res = {
    setHeader() {},
    status(value: number) { result.status = value; return this },
    json(value: any) { result.body = value; return this },
  }
  const req = {
    user: worker, session_unverified: true,
    params: { id: 'external_maintenance_orders:r1' },
    body: {},
  }
  await route.stack[0].handle(req, res, () => { unrelatedWork++; throw new Error('must not start multipart') })
  assert.deepEqual(result, { status: 503, body: { code } })
  assert.equal(unrelatedWork, 0, 'session could not be verified; no DB, transaction, upload, or parser')
}

async function testUnverifiedRoutes() {
  for (const method of ['get', 'post']) {
    await assertUnverifiedRoute(workerRepairBeforePhotosRouter, '/work-tasks/:id/repair-before-photos', method, 'repair_before_unavailable')
  }
  for (const method of ['get', 'patch']) {
    await assertUnverifiedRoute(workerTaskCorrectionRouter, '/work-tasks/:id/worker-correction', method, 'worker_correction_unavailable')
  }
  await assertUnverifiedRoute(workerTaskCorrectionRouter, '/work-tasks/:id/worker-correction/photos', 'post', 'worker_correction_unavailable')
}

Promise.all([test(true), test(false), testUnverifiedRoutes()]).then(
  () => console.log('worker repair before photo contract passed'),
  error => { console.error(error); process.exitCode = 1 },
)
