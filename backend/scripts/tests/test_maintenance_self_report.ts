import assert from 'node:assert/strict'

function stub(path: string, exports: any) {
  const key = require.resolve(path)
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
}

const queries: Array<{ sql: string; params: any[] }> = []
const records = new Map<string, any>()
const receipts = new Map<string, any>()
let sourceAllowed = true
let failEvent = false
let matched: any[] = []
const db = { query: async (sql: string, params: any[] = []) => {
  queries.push({ sql, params })
  if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
  if (sql.includes('information_schema.columns')) return { rows: [{ data_type: 'jsonb' }] }
  if (sql.startsWith('SELECT id::text, area')) return { rows: [...records.values()].filter(row => row.property_id === params[0]
    && (row.assignee_id === params[1] || (!row.assignee_id && row.created_by_user_id === params[1] && row.source_task_id === params[2]))) }
  if (sql.startsWith('SELECT * FROM property_maintenance')) {
    if (sql.includes('regexp_replace')) return { rows: matched }
    const row = records.get(params[1])
    return { rows: row?.property_id === params[0] ? [row] : [] }
  }
  if (sql.startsWith('UPDATE property_maintenance')) {
    const [id, actor, name, before, after, note] = params
    const row = { ...records.get(id), status: 'pending_review', review_status: 'pending', assignee_id: actor,
      worker_name: name, photo_urls: JSON.parse(before), completion_photo_urls: JSON.parse(after), repair_notes: note }
    records.set(id, row)
    return { rows: [row] }
  }
  if (sql.startsWith('INSERT INTO property_maintenance')) {
    const [id, property, area, details, actor, name, no, before, after, note] = params
    const row = { id, property_id: property, area, details, status: 'pending_review', review_status: 'pending',
      assignee_id: actor, worker_name: name, work_no: no, photo_urls: JSON.parse(before),
      completion_photo_urls: JSON.parse(after), repair_notes: note }
    records.set(id, row)
    return { rows: [row] }
  }
  throw new Error('unexpected SQL: ' + sql)
} }
const projections: any[] = []
const auditEvents: any[] = []
const streamEvents: any[] = []

stub('../../src/dbAdapter', { pgPool: db, pgRunInTransaction: async (callback: any) => {
  const before = [...records.entries()]
  const counts = [projections.length, auditEvents.length, streamEvents.length]
  try { return await callback(db) } catch (e) {
    records.clear()
    before.forEach(([key, val]) => records.set(key, val))
    ;[projections.length, auditEvents.length, streamEvents.length] = counts
    throw e
  }
} })
stub('../../src/lib/fieldWorkSelfReport', {
  loadFieldWorkSelfReporter: async (_db: any, user: any, property: string, source: string) => sourceAllowed
    && user.sub === 'worker' && property === 'p1' && source === 'source1'
    ? { id: user.sub, name: 'Verified worker', sourceTaskId: source, sourceKind: 'cleaning', feedbackSource: 'inspection_feedback' } : null,
  isFieldSelfWorkPhoto: (value: string, actor: string, property: string, source: string) =>
    ['before1','after1','after2'].includes(value) && actor === 'worker' && property === 'p1' && source === 'source1',
})
stub('../../src/lib/maintenanceRuntimeSchema', { assertMaintenanceRuntimeSchemaReady() {} })
stub('../../src/lib/maintenanceWorkflowSchema', { async assertMaintenanceWorkflowSchemaReady() {} })
stub('../../src/lib/maintenanceWorkflowStore', {
  async insertMaintenanceWorkflowEvent(_db: any, event: any) { auditEvents.push(event) },
  async upsertMaintenanceWorkTask(_db: any, _domain: any, row: any) { projections.push(row) },
})
stub('../../src/lib/idempotentStepReceipts', {
  async assertIdempotentStepReceiptsReady() {},
  buildCanonicalIdempotencyPayloadHash: JSON.stringify,
  async loadIdempotentStepReceipt(_db: any, scope: any) { return receipts.get(JSON.stringify(scope)) },
  async saveIdempotentStepReceipt(_db: any, scope: any, hash: any, body: any) {
    receipts.set(JSON.stringify(scope), { payload_hash: hash, response_json: body })
  },
})
stub('../../src/services/workTaskEvents', {
  buildWorkTaskVisibilityHints: () => ({}),
  async emitWorkTaskEvent(event: any) { if (failEvent) return null; streamEvents.push(event); return { eventId: 'fixture' } },
})

const { maintenanceSelfReportRouter } = require('../../src/modules/maintenanceSelfReport')
const access = '/workflow/internal/self-record-access'
const submit = '/workflow/internal/self-record'
const authority = { property_id: 'p1', source_task_id: 'source1' }
const base = { ...authority, operation_id: 'operation-001', area: '厨房', detail: '修把手', before_photo_urls: ['before1'], completion_photo_urls: ['after1'] }
const worker = { sub: 'worker', role: 'cleaning_inspector' }
async function request(path: string, method: 'get' | 'post', payload: any, user: any = worker, session_unverified = false) {
  const handler = maintenanceSelfReportRouter.stack.find((entry: any) => entry.route?.path === path && entry.route.methods[method])
    .route.stack[0].handle
  const res = {
    code: 200, body: null as any, headers: {} as any,
    setHeader(name: string, value: string) { this.headers[name] = value },
    status(code: number) { this.code = code; return this },
    json(body: any) { this.body = body; return this },
  }
  await handler({ user, session_unverified, [method === 'get' ? 'query' : 'body']: payload },res)
  return res
}

async function main() {
  const queryCount = queries.length
  assert.equal((await request(access,'get',authority,worker,true)).code,503)
  assert.equal((await request(submit,'post',base,worker,true)).code,503)
  assert.equal(queries.length,queryCount)
  assert.equal((await request(access,'get',authority,null)).code,401)
  assert.equal((await request(access,'get',authority,{sub:'other'})).code,403)
  assert.equal((await request(access,'get',{...authority,property_id:'wrong'})).code,403)
  const allowed = await request(access,'get',authority)
  assert.deepEqual(allowed.body,{can_record_completion:true,existing:[]})
  assert.equal(allowed.headers['Cache-Control'],'no-store')
  assert.equal((await request(submit,'post',{...base,assignee_id:'other'})).code,400)
  assert.equal((await request(submit,'post',{...base,pay_method:'company'})).code,400)
  assert.equal((await request(submit,'post',{...base,completion_photo_urls:['https://untrusted.invalid/photo.jpg']})).code,422)
  assert.equal((await request(submit,'post',{...base,completion_photo_urls:['before1']})).code,422)
  assert.equal(records.size,0)
  const created = await request(submit,'post',base)
  assert.equal(created.code,201)
  assert.equal(created.body.workflow_status,'pending_review')
  assert.equal(records.get(created.body.id)?.assignee_id,'worker')
  assert.equal(queries.find(q=>q.sql.startsWith('INSERT INTO property_maintenance'))?.params[11],'inspection_feedback')
  assert.deepEqual(streamEvents[0].payload.execution_evidence,{kind:'executor_completion',is_execution:true,actor_user_id:'worker'})
  sourceAllowed = false
  assert.equal((await request(submit,'post',base)).body.id,created.body.id)
  assert.equal((await request(submit,'post',{...base,completion_note:'changed'})).code,409)
  assert.equal((await request(submit,'post',{...base,operation_id:'operation-denied'})).code,403)
  assert.equal(records.size,1)
  assert.equal(streamEvents.length,1)
  sourceAllowed = true

  records.set('original', { id:'original', property_id:'p1', status:'assigned', assignee_id:'worker',
    photo_urls:['retained-before'], details:'原描述', total_cost:187, pay_method:'unchanged' })
  records.set('another-worker', { id:'another-worker', property_id:'p1', status:'assigned', assignee_id:'other', details:'redacted' })
  assert.deepEqual((await request(access,'get',authority)).body.existing,[{id:'original',area:'',detail:'原描述'}])
  matched = [records.get('original')]
  const existing = await request(submit,'post',{...base,operation_id:'operation-existing'})
  assert.equal(existing.code,200)
  assert.equal(existing.body.id,'original')
  assert.deepEqual(records.get('original')?.photo_urls,['retained-before','before1'])
  assert.equal(records.get('original')?.details,'原描述')
  assert.equal(records.get('original')?.total_cost,187)
  assert.equal(records.get('original')?.pay_method,'unchanged')
  assert.equal((await request(submit,'post',{...base,operation_id:'operation-closed',existing_record_id:'original'})).code,403)
  records.set('foreign', { id:'foreign', property_id:'p1', status:'assigned', assignee_id:'other' })
  assert.equal((await request(access,'get',{...authority,existing_record_id:'foreign'})).code,403)
  assert.equal((await request(submit,'post',{...base,operation_id:'operation-foreign',existing_record_id:'foreign'})).code,403)
  matched = [records.get('foreign')]
  assert.equal((await request(submit,'post',{...base,operation_id:'operation-match-foreign'})).code,409)
  matched = []

  failEvent = true
  const count = records.size
  const rolledBack = await request(submit,'post',{...base,operation_id:'operation-rollback',detail:'另外的事项'})
  assert.equal(rolledBack.code,503)
  assert.equal(records.size,count)
  assert.equal(streamEvents.length,2)
  assert.equal(receipts.size,2)
  for (const entry of queries.filter(q => /^(INSERT INTO|UPDATE) property_maintenance/.test(q.sql))) {
    assert.doesNotMatch(entry.sql,/total_cost|pay_method|settlement|expense/)
  }
  console.log('maintenance self-report fixture routes PASS')
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
