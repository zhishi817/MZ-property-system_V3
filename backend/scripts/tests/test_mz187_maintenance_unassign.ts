import assert from 'node:assert/strict'
import express from 'express'

type JsonResponse = { status: number; body: any }

async function main() {
  // Import after forcing the existing no-PostgreSQL runtime. This exercises the
  // real shared HTTP route while keeping this focused regression self-contained.
  process.env.DATABASE_URL = ''
  const [{ router }, { db }] = await Promise.all([
    import('../../src/modules/task_center'),
    import('../../src/store'),
  ])

  const date = '2026-12-21'
  const memoryDb = db as any
  const original = {
    properties: memoryDb.properties,
    cleaningTasks: memoryDb.cleaningTasks,
    workTasks: memoryDb.workTasks,
    propertyMaintenance: memoryDb.propertyMaintenance,
    propertyDeepCleaning: memoryDb.propertyDeepCleaning,
    propertyDailyNecessities: memoryDb.propertyDailyNecessities,
  }

  memoryDb.properties = [{ id: 'test-property', code: 'TEST-PROPERTY', region: 'TEST' }]
  memoryDb.cleaningTasks = []
  memoryDb.propertyMaintenance = [
    {
      id: 'mz187-ordinary', property_id: 'test-property', work_no: 'TEST-MZ187-ETA',
      details: '[{"content":"TEST ordinary maintenance"}]', status: 'assigned', review_status: null,
      assignee_id: 'test-worker', assigned_at: '2026-12-21T01:00:00Z', assigned_by: 'test-scheduler', eta: date,
    },
    {
      id: 'mz187-projection-only', property_id: 'test-property', work_no: 'TEST-MZ187-PROJECTION',
      details: '[{"content":"TEST projection-only maintenance"}]', status: 'assigned', review_status: null,
      assignee_id: 'test-worker', assigned_at: '2026-12-21T01:00:00Z', assigned_by: 'test-scheduler', eta: null,
    },
    { id: 'mz187-completed', property_id: 'test-property', work_no: 'TEST-DONE', status: 'completed', assignee_id: 'test-worker', eta: date },
    { id: 'mz187-review', property_id: 'test-property', work_no: 'TEST-REVIEW', status: 'pending_review', assignee_id: 'test-worker', eta: date },
  ]
  memoryDb.workTasks = [
    { id: 'property_maintenance:mz187-ordinary', task_kind: 'maintenance', source_type: 'property_maintenance', source_id: 'mz187-ordinary', property_id: 'test-property', title: 'TEST-MZ187-ETA', scheduled_date: date, assignee_id: 'test-worker', status: 'assigned', urgency: 'medium' },
    { id: 'property_maintenance:mz187-projection-only', task_kind: 'maintenance', source_type: 'property_maintenance', source_id: 'mz187-projection-only', property_id: 'test-property', title: 'TEST-MZ187-PROJECTION', scheduled_date: date, assignee_id: 'test-worker', status: 'assigned', urgency: 'medium' },
    { id: 'property_maintenance:mz187-completed', task_kind: 'maintenance', source_type: 'property_maintenance', source_id: 'mz187-completed', property_id: 'test-property', scheduled_date: date, assignee_id: 'test-worker', status: 'done' },
    { id: 'property_maintenance:mz187-review', task_kind: 'maintenance', source_type: 'property_maintenance', source_id: 'mz187-review', property_id: 'test-property', scheduled_date: date, assignee_id: 'test-worker', status: 'pending_review' },
  ]
  memoryDb.propertyDeepCleaning = [{ id: 'mz187-external-sentinel', property_id: 'test-property', status: 'assigned', assignee_id: 'other-worker', eta: date }]
  memoryDb.propertyDailyNecessities = []

  const app = express()
  app.use(express.json())
  app.use((req: any, _res, next) => {
    req.user = { sub: 'test-scheduler', username: 'TEST Scheduler', role: 'admin', roles: ['admin'] }
    next()
  })
  app.use('/task-center', router)
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  const requestJson = async (path: string, init?: RequestInit): Promise<JsonResponse> => {
    const response = await fetch(`${base}${path}`, init)
    return { status: response.status, body: await response.json() }
  }
  const savePayload = {
    date,
    mode: 'board',
    rows: [{ row_key: 'region:test', row_type: 'region', row_title: 'TEST', row_order: 1 }],
    subrows: [],
    items: [],
    row_assignments: [],
    cleaning_assignments: [],
    work_assignments: memoryDb.workTasks.slice(0, 2).map((task: any) => ({
      task_id: task.id,
      assignee_id: null,
      assignee_assignment_action: 'unassign',
      title: task.title,
      summary: null,
      scheduled_date: date,
      status: 'todo',
      urgency: 'medium',
    })),
    task_flags: [],
  }

  try {
    process.stdout.write('CASE 1/4 actual save-board unassigns ordinary ETA and projection-only maintenance\n')
    const first = await requestJson('/task-center/save-board', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(savePayload),
    })
    assert.equal(first.status, 200, `save-board rejected the authorized maintenance unassign: ${JSON.stringify(first.body)}`)
    assert.equal(first.body?.ok, true)

    for (const source of memoryDb.propertyMaintenance.slice(0, 2)) {
      const projection = memoryDb.workTasks.find((item: any) => item.source_id === source.id)
      assert.equal(source.status, 'pending_assignment')
      assert.equal(source.assignee_id, null)
      assert.equal(source.eta, date, `${source.id} keeps the selected date on its authoritative source`)
      assert.equal(projection.assignee_id, null)
      assert.equal(projection.status, 'todo')
      assert.equal(projection.scheduled_date, date)
    }

    process.stdout.write('CASE 2/4 actual day route reads both IDs back on their original date\n')
    const day = await requestJson(`/task-center/day?date=${date}&include_unscheduled=0`)
    assert.equal(day.status, 200, JSON.stringify(day.body))
    assert.deepEqual(
      (day.body?.property_followups || [])
        .filter((item: any) => item.source_type === 'property_maintenance')
        .map((item: any) => String(item.source_id || ''))
        .filter((id: string) => id.startsWith('mz187-'))
        .sort(),
      ['mz187-ordinary', 'mz187-projection-only'],
      'cleared maintenance remains on the original date with the same source IDs',
    )

    process.stdout.write('CASE 3/4 replay is accepted without changing the cleared state\n')
    const repeated = await requestJson('/task-center/save-board', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(savePayload),
    })
    assert.equal(repeated.status, 200, JSON.stringify(repeated.body))
    assert.deepEqual(
      memoryDb.propertyMaintenance.slice(0, 2).map((source: any) => [source.id, source.status, source.assignee_id, source.eta]),
      [
        ['mz187-ordinary', 'pending_assignment', null, date],
        ['mz187-projection-only', 'pending_assignment', null, date],
      ],
    )

    process.stdout.write('CASE 4/4 completed, review-pending, and other work types are untouched\n')
    assert.equal(memoryDb.propertyMaintenance[2].assignee_id, 'test-worker')
    assert.equal(memoryDb.propertyMaintenance[3].assignee_id, 'test-worker')
    assert.equal(memoryDb.propertyDeepCleaning[0].assignee_id, 'other-worker')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    Object.assign(memoryDb, original)
  }
}

main()
  .then(() => process.stdout.write('test_mz187_maintenance_unassign: ok (4 HTTP route/readback cases)\n'))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
