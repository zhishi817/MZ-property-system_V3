import assert from 'assert'
import { once } from 'events'
import express from 'express'

async function main() {
  process.env.DATABASE_URL = 'postgres://read-only-test.invalid/mz'
  const dbAdapter = await import('../../src/dbAdapter')
  assert.ok(dbAdapter.pgPool, 'test requires the PostgreSQL code path')
  const statements: string[] = []
  let showFixture = false
  ;(dbAdapter.pgPool as any).query = async (sql0: unknown, values: string[] = []) => {
    const sql = String(sql0 || '')
    statements.push(sql)
    assert.equal(
      /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(sql),
      false,
      `GET projection attempted a mutating statement: ${sql.slice(0, 120)}`,
    )
    if (sql.includes('FROM schema_migrations')) return { rows: [{ '?column?': 1 }], rowCount: 1 }
    if (sql.includes("to_regclass('public.property_maintenance')")) {
      return {
        rows: [{ has_maintenance: true, has_deep_cleaning: true, has_daily_necessities: true }],
        rowCount: 1,
      }
    }
    if (showFixture && sql.includes('WITH active AS')) return { rows: [{
      source_type: 'property_daily_necessities', source_id: 'qa-supply', task_kind: 'daily_necessities',
      task_status: 'todo', property_code: 'QA01', scheduled_date: '2026-10-12',
      followup_submitted_at: new Date('2026-09-15T03:15:00.000Z'),
    }] }
    if (sql.includes('FROM role_permissions')) return { rows: [], rowCount: 0 }
    if (sql.includes('FROM property_daily_necessities') && sql.includes('WHERE id = $1')) {
      assert.match(sql, /WHERE id = \$1 AND deleted_at IS NULL/)
      if (values[0] === 'qa-unavailable') throw new Error('synthetic read failure')
      return { rows: values[0] === 'qa-supply' ? [{
        id: 'qa-supply', item_name: '枕头', quantity: 1, note: '更换',
        photo_urls: ['cleaning/fixture.jpg'], before_photo_urls: [], after_photo_urls: [],
        internal_only: 'not an allowed response field',
      }] : [] }
    }
    if (sql.includes('SELECT to_regclass($1) AS table_name')) return { rows: [{ table_name: null }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const { warmupMaintenanceRuntimeSchema } = await import('../../src/lib/maintenanceRuntimeSchema')
  const { shouldTouchSessionForRequest } = await import('../../src/auth')
  assert.equal(shouldTouchSessionForRequest('GET', '/task-center/day?date=2026-10-12'), false)
  assert.equal(shouldTouchSessionForRequest('GET', '/TASK-CENTER/DAY/?date=2026-10-12'), false)
  assert.equal(shouldTouchSessionForRequest('POST', '/task-center/save-board'), true)
  assert.equal(shouldTouchSessionForRequest('GET', '/task-center/day-extra'), true)
  await warmupMaintenanceRuntimeSchema()
  const { buildTaskCenterDay } = await import('../../src/modules/task_center')
  const day = await buildTaskCenterDay('2026-10-12', false, true, false, true)
  assert.deepEqual(day.property_followups, [])
  assert.ok(statements.length > 8, 'exercise all task-center day read loaders')
  const propertyProjectionSql = statements.find((sql) => sql.includes('WITH active AS') && sql.includes('property_deep_cleaning')) || ''
  assert.match(
    propertyProjectionSql,
    /WHEN a\.source_type = 'property_deep_cleaning'[\s\S]*WHEN w\.id IS NOT NULL THEN NULLIF\(BTRIM\(w\.assignee_id::text\), ''\)[\s\S]*ELSE a\.source_assignee_id/,
    'PostgreSQL GET projection must make an existing deep-cleaning work projection authoritative',
  )
  assert.equal(
    statements.some((sql) => sql.includes('FROM task_center_task_flags') || sql.includes('FROM task_center_board_rows') || sql.includes('FROM task_center_board_items')),
    false,
    'missing optional layout tables degrade to empty read projections without DDL or failing the day GET',
  )
  assert.doesNotMatch(propertyProjectionSql, /followup_preview_fields/, 'assignment-only viewers keep the original source projection')
  const startWithDetail = statements.length
  await buildTaskCenterDay('2026-10-12', false, true, false, true, false, true, new Set(['property_deep_cleaning']))
  const scopedSql = statements.slice(startWithDetail).find(sql => sql.includes('WITH active AS')) || ''
  assert.ok(scopedSql)
  assert.equal((scopedSql.match(/jsonb_build_object\(/g) || []).length, 1, 'only the permitted source kind supplies added details and photo references to the server projection')
  assert.equal((scopedSql.match(/NULL::jsonb AS followup_preview_fields/g) || []).length, 2)
  assert.match(scopedSql, /'project_desc', d\.project_desc, 'details', d\.details/)
  for (const alias of ['m', 'd', 'n']) {
    assert.ok(scopedSql.includes(`COALESCE(${alias}.submitted_at, ${alias}.created_at)::timestamptz AS followup_submitted_at`))
  }
  assert.match(scopedSql, /ORDER BY followup_submitted_at ASC NULLS LAST/)
  showFixture = true
  const withTimestamp = await buildTaskCenterDay('2026-10-12', false, true, false, true)
  assert.equal(withTimestamp.property_followups[0]?.followup_submitted_at, '2026-09-15T03:15:00.000Z')

  const url = '/crud/property_daily_necessities'
  assert.equal(shouldTouchSessionForRequest('GET', `${url}/qa-supply`), false)
  assert.equal(shouldTouchSessionForRequest('GET', url), true)
  assert.equal(shouldTouchSessionForRequest('PATCH', `${url}/qa-supply`), true)

  const { default: crud } = await import('../../src/modules/crud')
  const app = express()
  app.use((request, _response, next) => {
    ;(request as any).session_unverified = request.get('X-Test-Unverified') === '1'
    if (request.get('X-Test-Role')) (request as any).user = { role: request.get('X-Test-Role') }
    next()
  })
  app.use('/crud', crud)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const request = (path: string, role = 'admin', method = 'GET', unverified = false) => fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: role ? { 'X-Test-Role': role, ...(unverified ? { 'X-Test-Unverified': '1' } : {}) } : {},
    })
    const beforeUnverifiedRead = statements.length
    const denied = await request(`${url}/qa-supply`, 'admin', 'GET', true)
    assert.equal(denied.status, 503)
    assert.equal(denied.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await denied.json(), { code: 'daily_necessity_detail_unavailable' })
    assert.equal(statements.length, beforeUnverifiedRead, 'unverified detail cannot read roles or supply evidence')
    const found = await request(`${url}/qa-supply`)
    assert.equal(found.status, 200)
    assert.deepEqual(await found.json(), {
      id: 'qa-supply', item_name: '枕头', quantity: 1, note: '更换',
      photo_urls: ['cleaning/fixture.jpg'], before_photo_urls: [], after_photo_urls: [],
    })
    for (const id of ['qa-deleted', 'qa-missing']) {
      const absent = await request(`${url}/${id}`)
      assert.equal(absent.status, 404)
      assert.deepEqual(await absent.json(), { code: 'daily_necessity_not_found' })
    }
    assert.equal((await request(`${url}/qa-unavailable`)).status, 500)
    assert.equal((await request(`${url}/qa-supply`, '')).status, 401)
    assert.equal((await request(`${url}/qa-supply`, 'fixture_no_access')).status, 403)
    assert.equal((await request(url)).status, 404, 'single-record visibility does not open the generic list')
    for (const [method, path] of [['POST', url], ['PATCH', `${url}/qa-supply`], ['DELETE', `${url}/qa-supply`]]) {
      assert.equal((await request(path, 'admin', method)).status, 404, 'single-record visibility does not open generic writes')
    }
  } finally {
    server.close()
    await dbAdapter.pgPool?.end()
  }
}

main()
  .then(() => process.stdout.write('test_task_center_day_read_only: ok\n'))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
