import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import express from 'express'
import sharp from 'sharp'

function stub(path: string, exports: any) {
  const key = require.resolve(path)
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
}
const taskId = 'property_maintenance:r1'
const deepId = 'property_deep_cleaning:d1'
const before = 'maintenance/1760000000000-original.jpg'
const after = 'maintenance/1760000000000-after.jpg'
const deepBefore = 'deep-cleaning/1760000000000-original.jpg'
const write = new Map<string, { bytes: Buffer; fingerprint: string }>()
const state = { role: 'maintenance_staff', archived: false, status: 'assigned', exists: true, mismatched: false, revokeOnRead: false, legacyDetails: false }
const reads: string[] = []
let transactions = 0
const rows: any[] = []
const audit = new Map<string, any>()
const receipts = new Map<string, any>()
const events: any[] = []
const keyOf = (scope: any) => [scope.scopeType, scope.scopeId, scope.submitId, scope.stepKey].join(':')
let jpeg: Buffer
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
function exifFromUtc(instant: Date) {
  const date = instant.toISOString().slice(0, 19).replace(/-/g, ':').replace('T', ' ')
  const b = Buffer.alloc(128)
  b.write('II', 0); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4); b.writeUInt16LE(1, 8)
  b.writeUInt16LE(0x8769, 10); b.writeUInt16LE(4, 12); b.writeUInt32LE(1, 14); b.writeUInt32LE(26, 18)
  b.writeUInt16LE(2, 26)
  for (const [tag, at, text, pos] of [[0x9003, 28, date, 70], [0x9011, 40, '+00:00', 100]] as const) {
    b.writeUInt16LE(tag, at); b.writeUInt16LE(2, at + 2); b.writeUInt32LE(text.length + 1, at + 4)
    b.writeUInt32LE(pos, at + 8); b.write(text, pos)
  }
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), b])
  const marker = Buffer.alloc(4); marker.writeUInt16BE(0xffe1); marker.writeUInt16BE(exif.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), marker, exif, jpeg.subarray(2)])
}
stub('../../src/r2', {
  hasR2: true, r2ExistsByKey: async (k: string) => write.has(k) ? 'exists' : 'not_found', r2GetObjectByKey: async (key: string) => {
    reads.push(key)
    if (state.revokeOnRead) state.role = 'cleaner'
    return { body: jpeg }
  },
  r2UploadImmutable: async (key: string, _: string, bytes: Buffer, fingerprint: string) => {
    const prior = write.get(key)
    if (prior && prior.fingerprint !== fingerprint) throw Object.assign(new Error(), { code: 'CLEANING_MEDIA_IDEMPOTENCY_CONFLICT' })
    if (!prior) write.set(key, { bytes, fingerprint })
  },
})
stub('../../src/auth', { userHasAnyPerm: async (user: any) => user.sub === 'manager' })
const actualReceipts = require('../../src/lib/idempotentStepReceipts')
stub('../../src/lib/idempotentStepReceipts', { ...actualReceipts,
  assertIdempotentStepReceiptsReady: async () => undefined,
  loadIdempotentStepReceipt: async (_: any, scope: any) => receipts.get(keyOf(scope)),
  saveIdempotentStepReceipt: async (_: any, scope: any, hash: string, response: any) => { receipts.set(keyOf(scope), { payload_hash: hash, response_json: response }) },
})
stub('../../src/lib/maintenanceWorkflowStore', { upsertMaintenanceWorkTask: async () => undefined, insertMaintenanceWorkflowEvent: async () => undefined })
stub('../../src/services/workTaskEvents', { buildWorkTaskVisibilityHints: () => ({}), emitWorkTaskEvent: async (event: any) => { events.push(event); return event } })
stub('../../src/lib/maintenanceRuntimeSchema', { isMaintenanceRuntimeSchemaReady: () => true })
stub('../../src/lib/r5RequestSchema', { assertR5TaskRuntimeSchemaReady: () => undefined })
stub('../../src/modules/maintenance', { MaintenanceWorkflowError: class MaintenanceWorkflowError extends Error {} })
const db = { query: async (sql: string, params: any[]) => {
  if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] }
  if (sql.includes('FROM information_schema.columns')) return { rows: ['property_maintenance','property_deep_cleaning'].flatMap(table_name =>
    ['photo_urls','repair_photo_urls','attachment_urls'].map(column_name => ({ table_name,column_name,data_type:'jsonb' }))) }
  if (/INSERT INTO property_(maintenance|deep_cleaning)/.test(sql)) {
    const row = { id:params[0], property_id:params[1], assignee_id:params[3], before:JSON.parse(params[7]), after:JSON.parse(params[8]), category:sql.includes('property_maintenance') ? 'maintenance' : 'deep_cleaning' }
    rows.push(row); return { rows:[row] }
  }
  if (sql.includes('INSERT INTO work_tasks')) return { rows: [] }
  if (sql.includes('INSERT INTO audit_logs')) {
    assert(!audit.has(params[0])); audit.set(params[0],{ id:params[0],entity_id:params[2],actor_id:params[3],created_at:'fixture',after_json:JSON.parse(params[4]) })
    return { rows: [] }
  }
  if (sql.includes('SELECT after_json FROM audit_logs')) return { rows: [audit.get(params[0])].filter(v=>v?.entity_id===params[2] && v?.actor_id===params[3]) }
  if (sql.includes('SELECT id,created_at,after_json FROM audit_logs')) return { rows: [...audit.values()].filter(v=>v.entity_id===params[1] && v.after_json.property_id===params[2]) }
  if (sql.includes('FROM users')) return { rows: [{ id: params[0], role: state.role, username: 'FixtureWorker' }] }
  if (sql.includes('FROM user_roles')) return { rows: [] }
  if (sql.includes('FROM properties')) return { rows: state.archived && sql.includes('AS id,p.code') ? [] : [{ id: 'p1', code: 'DEMO-2602', archived: state.archived }] }
  if (sql.includes('FROM property_maintenance') || sql.includes('FROM property_deep_cleaning')) {
    const repair = sql.includes('FROM property_maintenance'), id = repair ? 'r1' : 'd1'
    if (id !== params[0] || !state.exists) return { rows: [] }
    const plainDetails = '门锁松动。请检查合页。\nPassword:\nA1secret\nPhone: 0412 345 678\n12 Demo St\n客人叫测试\nShould replace hinge.'
    const details = state.legacyDetails ? JSON.stringify([{ content: plainDetails, internal: 'METADATA_ONLY' }]) : plainDetails
    return { rows: [{ id, property_id: 'p1', assignee_id: 'different-worker', status: state.status, details, photo_urls: [repair ? before : deepBefore, after, 'https://example.invalid/file.jpg', 'mzapp/profile-documents/foreign/licence/photo.jpg'], repair_photo_urls: JSON.stringify([after]) }] }
  }
  if (sql.includes('FROM work_tasks')) return { rows: state.mismatched ? [{ property_id: 'p999',source_type: 'property_maintenance',source_id:'r1' }] : [] }
  throw new Error('Unexpected SQL in fixture: ' + sql)
} }
stub('../../src/dbAdapter', { pgPool: db, pgRunInTransaction: async (run: Function) => {
  transactions++
  const oldRows=rows.length, oldEvents=events.length, oldAudit=new Map(audit), oldReceipts=new Map(receipts)
  try { return await run(db) }
  catch (e) {
    rows.length=oldRows; events.length=oldEvents; audit.clear(); receipts.clear()
    for (const item of oldAudit) audit.set(...item)
    for (const item of oldReceipts) receipts.set(...item)
    throw e
  }
} })
const { workerIssueSupplementsRouter, workerIssueOriginalDescription, workerIssueOriginalBeforePhotos } = require('../../src/modules/workerIssueSupplements')

async function main() {
  jpeg = await sharp({ create: { width: 300, height: 220, channels: 3, background: 'gray' } }).jpeg().toBuffer()
  assert.equal(workerIssueOriginalDescription('门有问题。WiFi：秘密\nabc@example.invalid\nShould repair latch.'), '门有问题。\nShould repair latch.')
  assert.equal(workerIssueOriginalDescription('密码：\nKmdD1\n 0412 345 678'), null)
  assert.equal(workerIssueOriginalDescription('门禁按钮松动。门禁 PIN：A23Q'), '门禁按钮松动。')
  assert.equal(workerIssueOriginalDescription('Fix bracket;\nChange 2 screws.'), 'Fix bracket;\nChange 2 screws.')
  assert.equal(workerIssueOriginalDescription('[{"content":"下水道漏水"}]'), '下水道漏水')
  assert.equal(workerIssueOriginalDescription(JSON.stringify([
    { content: '下水道漏水。', internal: 'METADATA_ONLY' },
    { content: 'Password:\nFIXTURE-PRIVATE\n需要换垫圈。' },
    { content: { value: 'NESTED_METADATA' } },
    { note: 'NOT_DESCRIPTION' },
  ])), '下水道漏水。\n需要换垫圈。')
  assert.equal(workerIssueOriginalDescription('[厨房] 下水道漏水'), '[厨房] 下水道漏水')
  assert.equal(workerIssueOriginalDescription('[{"content":"unfinished"'), null)
  assert.equal(workerIssueOriginalDescription('{"note":"NOT_DESCRIPTION"}'), null)
  for (const prefix of ['null', '1', 'true', 'false', '-2.5']) {
    assert.equal(workerIssueOriginalDescription('[' + prefix + ',{"note":"INTERNAL_ONLY"'), null)
  }
  assert.equal(workerIssueOriginalDescription('[厨房] {"note":"INTERNAL_ONLY"'), null)
  for (const prefix of ['[厨房]: ', '[厨房] 维修说明 ', '[厨房]\n多行备注 ', '［厨房］：']) {
    for (const tail of ['{"note":"INTERNAL_ONLY"', '[null,{"note":"INTERNAL_ONLY"', '｛"note":"INTERNAL_ONLY"']) {
      assert.equal(workerIssueOriginalDescription(prefix + tail), null)
    }
  }
  assert.equal(workerIssueOriginalDescription('\u200b［null,｛"note":"INTERNAL_ONLY"'), null)
  assert.equal(workerIssueOriginalDescription('[厨房]: 下水道漏水'), '[厨房]: 下水道漏水')
  for (const fragment of ['note:"INTERNAL_ONLY"', 'note：＂INTERNAL_ONLY＂', 'note: \'INTERNAL_ONLY\'', '"note": INTERNAL_ONLY']) {
    assert.equal(workerIssueOriginalDescription('[厨房] ' + fragment), null)
  }
  for (const description of ['[厨房、水槽] 下水道漏水', '[Kitchen & Bath] leak', "[Owner's bathroom] check seal"]) {
    assert.equal(workerIssueOriginalDescription(description), description)
  }
  for (const description of ['[厨房][水槽] 下水道漏水', '[厨房] 检查 [左侧] 水槽', '[区域:厨房] 下水道漏水']) {
    assert.equal(workerIssueOriginalDescription(description), description)
    assert.equal(workerIssueOriginalDescription(description + '；{"note":"INTERNAL_ONLY"'), null)
  }
  assert.equal(workerIssueOriginalDescription('[1] 换垫圈。'), '[1] 换垫圈。')
  assert.equal(workerIssueOriginalDescription('[厨房]'), '[厨房]')
  const sc = '00000000-0000-4000-8000-000000000001'
  const visit = `mzapp/worker-deep-clean/${sha('worker')}/${sha('p1')}/${sc}/${sc}/before/${sc}`
  const wrongTask = `mzapp/worker-repair-before/${sha('property_maintenance:r2')}/${sha('worker')}/${sc}`
  const scoped = workerIssueOriginalBeforePhotos(taskId, 'p1', { photo_urls: [visit, wrongTask, visit.replace('/before/', '/after/')] })
  assert.deepEqual([...scoped.values()], [visit])
  assert.equal(workerIssueOriginalBeforePhotos(taskId, 'p2', { photo_urls: [visit] }).size, 0)

  const app = express()
  app.use((req: any, _, next) => { req.user = { sub: req.headers['x-fixture-actor'] || 'worker' }; req.session_unverified = req.headers['x-fixture-unverified'] === '1'; next() })
  app.use(express.json());
  app.use('/mzapp', workerIssueSupplementsRouter)
  app.use('/mzapp', require('../../src/modules/workerDeepCleanIntake').workerDeepCleanIntakeRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const base = 'http://127.0.0.1:' + (server.address() as any).port
  const path = (task: string) => '/mzapp/worker-deep-clean-intake/issues/' + encodeURIComponent(task)
  const detail = (task: string, property = 'p1') => path(task) + '/detail?property_id=' + property
  const send = (url: string, opts?: RequestInit) => fetch(base + url, opts)
  try {
    const one = await send(detail(taskId))
    assert.equal(one.status, 200)
    assert.match(one.headers.get('cache-control') || '', /private, no-store/)
    const result = await one.json() as any
    assert.deepEqual(Object.keys(result).sort(), ['before_photos', 'description', 'id'])
    assert.equal(result.description, '门锁松动。\n请检查合页。\nShould replace hinge.')
    state.legacyDetails = true
    const legacy = await send(detail(taskId))
    assert.equal(legacy.status, 200)
    assert.deepEqual(await legacy.json(), result, 'legacy content is filtered just like plain text and photo evidence is unchanged')
    state.legacyDetails = false
    assert.equal(result.before_photos.length, 1)
    const photo = result.before_photos[0].url as string
    assert(!photo.includes(before))
    const image = await send(photo)
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('content-type'), 'image/jpeg')
    assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format, 'jpeg')
    assert.deepEqual(reads, [before])
    assert.equal((await send(photo.replace('p1','other'))).status, 404)
    assert.equal((await send(photo.replace(encodeURIComponent(taskId), encodeURIComponent(deepId)))).status, 404)
    assert.equal((await send(photo.replace(result.before_photos[0].id, '0'.repeat(64)))).status, 404)
    assert.deepEqual(reads, [before], 'invalid IDs never fetch an object')
    assert.equal((await send(detail(deepId))).status, 200)
    state.mismatched = true
    assert.equal((await send(detail(taskId))).status, 404)
    state.mismatched = false; state.status = 'closed'
    assert.equal((await send(detail(taskId))).status, 200, 'closed exact selected detail remains read-only')
    assert.equal((await send(photo)).status, 200)
    state.status = 'cancelled'
    assert.equal((await send(detail(taskId))).status, 404)
    state.status = 'assigned'; state.archived = true
    assert.equal((await send(photo)).status, 404)
    state.archived = false
    assert.equal((await send(detail(taskId), { headers:{ 'x-fixture-unverified':'1' } })).status, 503)
    state.revokeOnRead = true
    assert.equal((await send(photo)).status, 403)
    assert.equal((await send(detail(taskId))).status, 403)
    state.revokeOnRead = false; state.role = 'maintenance_staff'

    const instant = new Date(Math.floor(Date.now() / 1000) * 1000 - 10000)
    const original = exifFromUtc(instant)
    const info = { captured_by_user_id:'worker', camera_launched_at: new Date(+instant-2500).toISOString(), camera_returned_at: new Date(+instant+2200).toISOString() }
    const upload = async (origin: 'camera'|'gallery', bytes: Buffer, id: string, metadata: Record<string,string> = {}) => {
      const form = new FormData()
      for (const [k,v] of Object.entries({ property_id:'p1', supplement_id:sc, media_id:id, origin, ...metadata })) form.set(k,v)
      form.set('file',new Blob([Uint8Array.from(bytes)],{type:'image/jpeg'}),'fixture.jpg')
      return await send(path(taskId) + '/photos',{method:'POST', body:form})
    }
    const camera = await upload('camera', original, sc, info)
    assert.equal(camera.status, 201)
    const { reference } = await camera.json() as any
    assert(!write.get(reference)?.bytes.equals(original), 'camera stores actual watermarked bytes')
    assert.equal((await upload('camera', original, sc, { ...info, captured_at: new Date(+instant+500).toISOString() })).status, 201)
    assert.equal((await upload('camera', jpeg, sc, info)).status, 422)
    assert.equal((await upload('camera', original, sc, { ...info, captured_by_user_id:'friend' })).status, 422)
    const wrong = await upload('camera', original, sc, { ...info, captured_at: new Date(+instant+2000).toISOString() })
    assert.equal((await wrong.json() as any).code, 'worker_issue_shutter_time_unverified')
    assert.equal((await upload('gallery', original, sc)).status, 409, 'cannot repurpose immutable camera slot as gallery')
    const gallery = await upload('gallery', original, sc.replace(/1$/, '2'))
    assert.equal(gallery.status, 201)
    assert(write.get((await gallery.json() as any).reference)?.bytes.equals(original), 'same EXIF gallery remains unwatermarked')
    state.status = 'closed'
    assert.equal((await upload('camera', original, sc, info)).status, 409)

    const uploadIntake = async (stage: 'before'|'after', origin: 'camera'|'gallery', bytes: Buffer, metadata: Record<string,string> = {}, unverified = false, media = sc) => {
      const form = new FormData()
      for (const [k,v] of Object.entries({ property_id:'p1', visit_id:sc, item_id:sc, media_id:media, stage, origin, ...metadata })) form.set(k,v)
      form.set('file',new Blob([Uint8Array.from(bytes)],{type:'image/jpeg'}),'fixture.jpg')
      return await send('/mzapp/worker-deep-clean-intake/photos',{method:'POST', body:form, headers: unverified ? { 'x-fixture-unverified':'1' } : undefined})
    }
    for (const stage of ['before','after'] as const) {
      const valid = await uploadIntake(stage, 'camera', original, info)
      assert.equal(valid.status, 201)
      const cameraRef = (await valid.json() as any).reference
      assert.match(cameraRef, new RegExp(`/${stage}/`))
      assert(!write.get(cameraRef)?.bytes.equals(original))
      assert.equal((await uploadIntake(stage, 'camera', original, info)).status, 201)
      assert.equal((await uploadIntake(stage, 'gallery', original)).status, 409)
    }
    const raw = await uploadIntake('after', 'gallery', original, {}, false, sc.replace(/1$/, '2'))
    const rawRef = (await raw.json() as any).reference
    assert(write.get(rawRef)?.bytes.equals(original))
    assert.equal(write.get(rawRef)?.fingerprint, createHash('sha256').update(rawRef).update(original).digest('hex'), 'legacy gallery fingerprint must remain identical')
    assert.equal((await uploadIntake('before', 'camera', jpeg, info)).status, 422)
    assert.equal((await uploadIntake('before', 'camera', original, { ...info, captured_by_user_id:'other' })).status, 422)
    assert.equal((await uploadIntake('before', 'camera', original, info, true)).status, 503)
    state.archived = true
    assert.equal((await uploadIntake('before', 'camera', original, info)).status, 404)
    state.archived = false; state.status = 'assigned'
    const jsonPost = (target: string, body: unknown, headers: Record<string,string> = {}) => send(target, { method:'POST',
      headers: { 'content-type':'application/json', ...headers }, body: JSON.stringify(body) })
    const { workerDeepCleanPhotoKey } = require('../../src/modules/workerDeepCleanIntake')
    const second = sc.replace(/1$/, '3')
    const makeItem = (item_id: string, category: string) => ({
      item_id, category, related_decision:'new_work', area:'前门', description:'isolated synthetic work',
      before_photo_urls:[workerDeepCleanPhotoKey('worker','p1',sc,item_id,'before',sc)],
      after_photo_urls:[workerDeepCleanPhotoKey('worker','p1',sc,item_id,'after',sc)],
    })
    const newBatch = {property_id:'p1', visit_id:sc, items:[makeItem(sc,'maintenance'), makeItem(second,'deep_cleaning')]}
    const batchPath = '/mzapp/worker-deep-clean-intake'
    assert.equal((await jsonPost(batchPath,newBatch,{'x-fixture-unverified':'1'})).status,503)
    assert.equal(transactions,0,'unverified visit must not open a transaction')
    assert.equal((await jsonPost(batchPath,newBatch)).status,422,'missing second-item media rolls first insert back')
    assert.deepEqual([rows.length,receipts.size,events.length],[0,0,0])
    for (const ref of [...newBatch.items[1].before_photo_urls,...newBatch.items[1].after_photo_urls]) write.set(ref,{bytes:jpeg,fingerprint:'fixture'})
    const batch = await jsonPost(batchPath,newBatch)
    assert.equal(batch.status,200)
    const resultBatch = await batch.json() as any
    assert.deepEqual(resultBatch.items.map((x: any) => [x.category,x.status]), [['maintenance','pending_review'],['deep_cleaning','pending_review']])
    assert.deepEqual(rows.map(x => [x.category,x.assignee_id,x.before,x.after]),newBatch.items.map(x=>[x.category,'worker',x.before_photo_urls,x.after_photo_urls]))
    assert.deepEqual(await (await jsonPost(batchPath,newBatch)).json(),resultBatch)
    assert.equal(rows.length,2)
    assert.equal((await jsonPost(batchPath,{...newBatch,items:[{...newBatch.items[0],description:'changed'},newBatch.items[1]]})).status,409)

    const supplementBody = {property_id:'p1', supplement_id:sc, note:'append only', after_photo_urls:[reference]}
    const supplementPath = path(taskId)+'/supplements'
    const privateRead = '/mzapp/work-tasks/'+encodeURIComponent(taskId)+'/repair-supplements'
    assert.equal((await jsonPost(supplementPath,supplementBody)).status,200)
    assert.deepEqual(await (await jsonPost(supplementPath,supplementBody)).json(),{ supplement_id:sc,task_id:taskId,status:'saved' })
    assert.equal(audit.size,1)
    assert.equal((await send(privateRead)).status,404)
    const managerView = await send(privateRead,{headers:{'x-fixture-actor':'manager'}})
    assert.equal(managerView.status,200)
    const details = await managerView.json() as any
    assert.deepEqual(details.issue_supplements.map((x: any) => [x.note,x.photo_urls]),[['append only',[reference]]])
    state.role='cleaner'
    assert.equal((await jsonPost(supplementPath,{...supplementBody,supplement_id:second,note:'blocked'})).status,403)
    assert.equal((await jsonPost(batchPath,{...newBatch,visit_id:second})).status,403)
    assert.deepEqual([rows.length,audit.size],[2,1])


  } finally { server.close() }
}
main().then(() => console.log('MZ-123 scoped existing issue detail + before image + camera upload route checks passed')).catch(error => { console.error(error); process.exitCode = 1 })
