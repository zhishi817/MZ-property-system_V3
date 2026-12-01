import assert from 'node:assert/strict'

function stub(path: string, exports: any) {
  const key = require.resolve(path)
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
}

const history: any[] = []
const events: any[] = []
const projection: any[] = []
const transaction: string[] = []
const worker = { sub: 'executor', username: 'Assigned worker', role: 'maintenance_staff' }
const rows: Record<string, any> = {
  int: { id: 'int', status: 'assigned', assignee_id: 'executor', property_id: 'property-fixture', details: 'Internal item', work_no: 'I-1', eta: '2026-11-22', completion_photo_urls: ['old'] },
  ext: { id: 'ext', status: 'in_progress', assignee_id: 'executor', site_address: 'Synthetic', details: 'External item', order_no: 'E-1', scheduled_date: '2026-11-22', started_at: '2026-11-22T00:00:00Z', completion_photo_urls: ['old'] },
}
const client = {
  query: async (query: string, params: any[] = []) => {
    if (['BEGIN','COMMIT','ROLLBACK'].includes(query)) { transaction.push(query); return { rows: [] } }
    if (/SELECT \* FROM (property_maintenance|external_maintenance_orders) WHERE id=\$1 FOR UPDATE/.test(query)) return { rows: [rows[params[0]]].filter(Boolean) }
    if (/UPDATE (property_maintenance|external_maintenance_orders)/.test(query)) {
      const row = rows[params.at(-1)]
      const keys = [...query.matchAll(/"([a-z_]+)" = \$(\d+)/g)]
      for (const [,key,index] of keys) row[key] = key === 'completion_photo_urls' ? JSON.parse(params[Number(index)-1]) : params[Number(index)-1]
      return { rows: [row] }
    }
    if (/INSERT INTO work_tasks/.test(query)) { projection.push(params); return { rows: [] } }
    if (/INSERT INTO maintenance_workflow_events/.test(query)) { history.push(params); return { rows: [] } }
    throw new Error(`Unexpected legacy route SQL (no IO): ${query}`)
  },
  release() { transaction.push('RELEASE') },
}
stub('../../src/dbAdapter', { hasPg: true, pgPool: { query: async (sql: string) => { assert.match(sql, /LIMIT 0/); return { rows: [] } }, connect: async () => client } })
stub('../../src/lib/maintenanceRuntimeSchema', { isMaintenanceRuntimeSchemaReady: () => true, MaintenanceRuntimeSchemaNotReady: class extends Error {} })
stub('../../src/auth', { requireAnyPerm: () => (_req: any,_res: any,next: any) => next(), userHasAnyPerm: async () => false })
stub('../../src/modules/crud', { syncInternalMaintenanceAutoExpenseWithClient: () => { throw new Error('Executor route must not invoke expense writer') } })
stub('../../src/services/workTaskEvents', { buildWorkTaskVisibilityHints: (row: any) => ({ user_ids: [row.assignee_id] }),
  emitWorkTaskEvent: async (event: any, executor: any) => { assert.equal(executor, client); events.push(event); return { eventId: 'synthetic' } } })

async function main() {
  const { router } = require('../../src/modules/maintenance')
  const route = router.stack.find((entry: any) => entry.route?.path === '/workflow/:domain/:id/:action').route.stack[0].handle
  const run = async (domain: string, id: string, body: any, user: any = worker) => {
    const out = { status: 200, body: undefined as any }
    await route({ params: { domain,id,action: 'executor_complete' }, body,user }, {
      status(code: number) { out.status = code; return this },
      json(result: any) { out.body = result; return this },
    })
    return out
  }
  assert.equal((await run('internal', 'int', { completion_photo_urls: [] })).status, 422)
  assert.equal((await run('external', 'ext', { completion_photo_urls: ['photo'] }, { ...worker,sub:'someone-else' })).status, 403)
  assert.equal(history.length, 0)
  assert.equal(events.length, 0)
  const internal = await run('internal', 'int', { completion_photo_urls: ['internal-after'], completion_note: '  Internal done  ' })
  const external = await run('external', 'ext', { completion_photo_urls: ['external-after'], note: '  External done  ' })
  assert.equal(internal.status,200,JSON.stringify(internal))
  assert.equal(external.status,200,JSON.stringify(external))
  assert.deepEqual([rows.int.status,rows.ext.status],['pending_review','pending_review'])
  assert.deepEqual([rows.int.repair_notes, rows.ext.completion_notes], ['Internal done','External done'])
  assert(rows.int.completed_at)
  assert.equal(rows.ext.completed_at,undefined)
  assert.equal(rows.ext.started_at,'2026-11-22T00:00:00Z')
  assert.deepEqual(history.map(e => e.slice(1,6)), [
    ['internal','int','started','assigned','in_progress'],
    ['internal','int','executor_completed','in_progress','pending_review'],
    ['external','ext','executor_completed','in_progress','pending_review'],
  ])
  assert.deepEqual(projection.map(p => [p[0],p[7],p[8]]), [['property_maintenance:int','executor','pending_review'],['external_maintenance_orders:ext','executor','pending_review']])
  assert.deepEqual(events.map(e => [e.taskId,e.eventType,e.patch.completion_photo_urls,e.patch.completion_note]), [
    ['work_task:property_maintenance:int','TASK_COMPLETED',['internal-after'],'Internal done'],
    ['work_task:external_maintenance_orders:ext','TASK_COMPLETED',['external-after'],'External done'],
  ])
  assert.deepEqual(transaction,['BEGIN','ROLLBACK','RELEASE','BEGIN','ROLLBACK','RELEASE','BEGIN','COMMIT','RELEASE','BEGIN','COMMIT','RELEASE'])
  assert.equal(internal.body.auto_expense_sync,undefined)
  assert.equal(external.body.auto_expense_sync,undefined)
  console.log('standalone maintenance executor route internal/external synthetic regression passed without network or database')
}

main().catch(e => { console.error(e); process.exitCode = 1 })
