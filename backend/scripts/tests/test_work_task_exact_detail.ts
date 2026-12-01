import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'

async function main() {
  process.env.DATABASE_URL = 'postgres://read-only-test.invalid/mz'
  const { pgPool } = await import('../../src/dbAdapter')
  assert.ok(pgPool)
  const queries: string[] = []
  let maintenanceMarkerPresent = true
  const sources = ['property_deep_cleaning', 'property_maintenance', 'external_maintenance_orders', 'property_daily_necessities']
  ;(pgPool as any).query = async (statement: unknown, values: any[] = []) => {
    const sql = String(statement || '')
    queries.push(sql)
    assert.doesNotMatch(sql, /(^|\n)\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\s/i)
    if (sql.includes('schema_migrations')) {
      if (!maintenanceMarkerPresent && values[0] === '20260903_maintenance_runtime_schema') return { rows: [], rowCount: 0 }
      return { rows: [{}], rowCount: 1 }
    }
    if (!sql.includes('WITH work_pool AS')) return { rows: [], rowCount: 0 }
    const id = values.at(-2)
    assert.equal(values[0], null)
    assert.equal(values[1], null)
    assert.match(sql, /AND base\.id = \$\d+ AND base\.source_type = ANY/)
    assert.deepEqual(values.at(-1), sources)
    if (values[2] === 'wrong-user') {
      assert.match(sql, /w\.assignee_id = \$\d+/)
      assert.match(sql, /work_task_participants/)
      assert.match(sql, /prior_execution_event/)
      return { rows: [], rowCount: 0 }
    }
    const source = sources.find((kind) => id === `${kind}:fixture`)
    if (!source) return { rows: [], rowCount: 0 }
    return { rows: [{ id, source_id: 'fixture', source_type: source, title: 'Fixture', task_kind: 'deep_cleaning',
      assignee_id: 'assigned-user', status: 'assigned', scheduled_date: '2026-11-30', is_work_record: false,
      deep_cleaning_before_photo_urls: ['r2:fixture/before.jpg'], photo_urls: ['r2:fixture/before.jpg'],
    }], rowCount: 1 }
  }
  const { warmupMaintenanceRuntimeSchema } = await import('../../src/lib/maintenanceRuntimeSchema')
  const { warmupPasswordAuthoritySchema } = await import('../../src/lib/passwordAuthoritySchema')
  const { warmupR5TaskRuntimeSchema } = await import('../../src/lib/r5RequestSchema')
  const { shouldTouchSessionForRequest } = await import('../../src/auth')
  await Promise.all([warmupMaintenanceRuntimeSchema(), warmupPasswordAuthoritySchema(), warmupR5TaskRuntimeSchema()])
  const { router } = await import('../../src/modules/mzapp')
  const app = express()
  app.use((req, _res, next) => {
    const sub = req.get('X-Fixture-User')
    ;(req as any).session_unverified = req.get('X-Fixture-Unverified') === '1'
    if (sub) (req as any).user = { sub, role: req.get('X-Fixture-Role') || 'cleaner' }
    next()
  })
  app.use('/mzapp', router)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const path = '/mzapp/work-tasks/detail'
    const get = (id: string, user = 'assigned-user', role = 'cleaner', view = 'mine', unverified = false) =>
      fetch(`http://127.0.0.1:${address.port}${path}/${encodeURIComponent(id)}?view=${view}`, {
        headers: user ? { 'X-Fixture-User': user, 'X-Fixture-Role': role, ...(unverified ? { 'X-Fixture-Unverified': '1' } : {}) } : {},
      })
    assert.equal(shouldTouchSessionForRequest('GET', path + '/A?view=mine'), false)
    assert.equal(shouldTouchSessionForRequest('GET', '/mzapp/work-tasks'), true)
    assert.equal(shouldTouchSessionForRequest('POST', path + '/A'), true)
    assert.equal((await get('property_deep_cleaning:fixture', '')).status, 401)
    assert.equal((await get('wrong/id')).status, 400)
    const beforeUnverifiedRead = queries.length
    for (const [role, view] of [['cleaner', 'mine'], ['admin', 'all']]) {
      const denied = await get('property_deep_cleaning:fixture', 'assigned-user', role, view, true)
      assert.equal(denied.status, 503)
      assert.equal(denied.headers.get('cache-control'), 'private, no-store')
      assert.deepEqual(await denied.json(), { code: 'work_task_detail_unavailable' })
    }
    assert.equal(queries.length, beforeUnverifiedRead, 'unverified exact detail cannot read application data')
    for (const source of sources) {
      for (const [role, view] of [['cleaner', 'mine'], ['admin', 'all']]) {
        const response = await get(`${source}:fixture`, 'assigned-user', role, view)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'private, no-store')
        const body = await response.json() as any
        assert.equal(body.task.id, `${source}:fixture`)
        assert.equal(body.task.source_type, source)
        assert.doesNotMatch(response.headers.get('x-mzapp-work-tasks-steps') || '', /cleaning_candidate_query|rescheduled_records/)
      }
    }
    for (const id of ['property_deep_cleaning:fixture', 'missing']) {
      const res = await get(id, 'wrong-user', 'cleaner', 'all')
      assert.equal(res.status, 404)
      assert.deepEqual(await res.json(), { code: 'work_task_detail_not_found' })
    }
    await assert.rejects(async () => {
      maintenanceMarkerPresent = false
      await warmupMaintenanceRuntimeSchema()
    }, /maintenance_runtime_schema_not_ready/)
    const beforeMissingMarker = queries.length
    const missingMarkerRequests = [
      () => get('property_deep_cleaning:fixture'),
      () => fetch(`http://127.0.0.1:${address.port}/mzapp/work-tasks?date_from=2026-11-30&date_to=2026-11-30`, {
        headers: { 'X-Fixture-User': 'assigned-user', 'X-Fixture-Role': 'cleaner' },
      }),
    ]
    for (const request of missingMarkerRequests) {
      const denied = await request()
      assert.equal(denied.status, 503)
      assert.deepEqual(await denied.json(), { code: 'maintenance_runtime_schema_not_ready' })
    }
    assert.ok(!queries.slice(beforeMissingMarker).some(sql => sql.includes('WITH work_pool AS')), 'task reads must not run the projection query when the migration marker is missing')
    assert.equal(queries.filter(sql => sql.includes('WITH work_pool AS')).length, 10)
    assert.ok(!queries.some(sql => sql.includes('scheduled_match_ids') || sql.includes('WITH execution_evidence')))
    console.log('Single-task HTTP contract passed (four sources, manager + assigned executor, authenticated denial, no wide query)')
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await pgPool.end()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
