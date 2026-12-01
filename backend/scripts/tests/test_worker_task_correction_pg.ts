import assert from 'node:assert/strict'
import { createHash } from 'crypto'
import { Client } from 'pg'
import { workerCorrectionMediaKey } from '../../src/lib/workerTaskCorrection'

async function run() {
  const host = process.env.MZ_WORKER_CORRECTION_FIXTURE_SOCKET || ''
  if (!/^\/tmp\/mz-worker-correction\.[a-z0-9]+\/sock$/i.test(host) || process.env.DATABASE_URL) {
    throw new Error('Use a dedicated fixture Unix socket; do not pass DATABASE_URL.')
  }
  const db = new Client({ host, database: 'postgres', port: 5432 })
  await db.connect()
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n, 0)
  const client = { query: db.query.bind(db), release() {} }
  const routeId = 'property_maintenance:r3'
  const routePhoto = workerCorrectionMediaKey(routeId, 'w1', 'before', 'gallery', '00000000-0000-4000-8000-000000000003')
  function stub(name: string, exports: any) {
    const key = require.resolve(name)
    require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
  }
  stub('../../src/dbAdapter', {
    hasPg: true, pgPool: { ...client, connect: async () => client },
    pgSelect: async (resource: string, columns: string, { id }: { id: string }) => {
      assert.equal(resource, 'property_maintenance')
      assert.equal(columns, '*')
      return (await client.query('SELECT * FROM property_maintenance WHERE id=$1', [id])).rows
    },
    pgRunInTransaction: async (fn: (executor: typeof client) => Promise<unknown>) => {
      await client.query('BEGIN')
      try { const result = await fn(client); await client.query('COMMIT'); return result }
      catch (err) { await client.query('ROLLBACK'); throw err }
    },
  })
  stub('../../src/auth', {
    requireAnyPerm: () => (_req: any, _res: any, next: any) => next(),
    requirePerm: () => (_req: any, _res: any, next: any) => next(),
    requireResourcePerm: () => (req: any, res: any, next: any) => req.user?.role === 'admin'
      ? next() : res.status(403).json({ code: 'fixture_forbidden' }),
    userHasAnyPerm: async (user: any) => user?.role === 'admin',
  })
  const runtime = require('../../src/lib/maintenanceRuntimeSchema')
  stub('../../src/lib/maintenanceRuntimeSchema', { ...runtime, isMaintenanceRuntimeSchemaReady: () => true,
    assertMaintenanceRuntimeSchemaReady: async () => {} })
  const workflowSchema = require('../../src/lib/maintenanceWorkflowSchema')
  stub('../../src/lib/maintenanceWorkflowSchema', { ...workflowSchema, assertMaintenanceWorkflowSchemaReady: async () => {} })
  stub('../../src/r2', { r2ExistsByKey: async (ref: string) => ref === routePhoto ? 'exists' : 'not_found' })
  const { workerTaskCorrectionRouter, loadWorkerDeepCleanCorrection, loadWorkerMaintenanceCorrection,
    saveWorkerMaintenanceCorrection } = require('../../src/modules/workerTaskCorrection') as typeof import('../../src/modules/workerTaskCorrection')
  try {
    await db.query(`
      CREATE TABLE property_maintenance(id text PRIMARY KEY, property_id text, status text, review_status text, assignee_id text,
        details text, photo_urls text[], repair_notes text, repair_photo_urls jsonb, completion_photo_urls jsonb,
        project_items jsonb, submitted_at timestamptz, deleted_at timestamptz, cancelled_at timestamptz, closed_at timestamptz, updated_at timestamptz);
      CREATE TEMP TABLE work_tasks(id text PRIMARY KEY, source_type text, source_id text, property_id text, assignee_id text, status text,
        summary text, photo_urls jsonb, completion_photo_urls jsonb, completion_note text, created_by text, updated_by text, updated_at timestamptz);
      CREATE TEMP TABLE maintenance_workflow_events(id text PRIMARY KEY, maintenance_domain text, record_id text, event_type text,
        from_status text, to_status text, actor_user_id text, actor_name text, reason text, payload jsonb, created_at timestamptz);
      CREATE TEMP TABLE audit_logs (id text, entity text, entity_id text, action text, actor_id text, before_json jsonb, after_json jsonb, created_at timestamptz);
      CREATE TEMP TABLE work_task_events (task_id text, sequence_no bigint, source_type text, source_ref_ids text[],
        event_type text, caused_by_user_id text, changed_fields text[], payload jsonb);
      CREATE TEMP TABLE property_deep_cleaning (id text PRIMARY KEY, property_id text, status text, review_status text, assignee_id text,
        created_by_user_id text, client_item_id text, source_task_id text, project_items jsonb, details text, repair_notes text,
        photo_urls jsonb, repair_photo_urls text[], submitted_at timestamptz, completed_at timestamptz, updated_at timestamptz,
        deleted_at timestamptz, reviewed_at timestamptz, reviewed_by text);
      CREATE TEMP TABLE property_expenses (ref_id text, ref_type text, generated_from text);
      CREATE TEMP TABLE company_expenses (ref_id text, ref_type text, generated_from text);
      INSERT INTO property_maintenance(id,property_id,status,review_status,assignee_id,details,photo_urls,repair_notes,repair_photo_urls,completion_photo_urls,submitted_at)
      VALUES ('r1','p1','pending_review','pending','w1','Kitchen',ARRAY['before1'],'Done','["after-legacy"]','["after1"]',now()),
             ('r2','p1','pending_review','pending','w1','Bathroom',ARRAY['before2'],'Untouched','[]','["after2"]',now());
      INSERT INTO work_tasks(id,source_type,source_id,property_id,assignee_id,status,summary,completion_note,photo_urls,completion_photo_urls)
      VALUES ('t1','property_maintenance','r1','p1','w1','pending_review','Kitchen','Done','["before1"]','["after1"]'),
             ('t2','property_maintenance','r2','p1','w1','pending_review','Bathroom','Untouched','["before2"]','["after2"]');
      INSERT INTO maintenance_workflow_events(id,maintenance_domain,record_id,event_type,to_status,actor_user_id,created_at)
      VALUES ('e1','internal','r1','executor_completed','pending_review','w1','2026-11-21T00:00:00Z'),
             ('e2','internal','r2','manager_completed','pending_review','mgr','2026-11-21T00:00:00Z');
    `)
    const user = { sub: 'w1', role: 'maintenance_staff', username: 'Worker 1' }
    const save = async (...args: Parameters<typeof saveWorkerMaintenanceCorrection> extends [any, ...infer Tail] ? Tail : never) => {
      await db.query('BEGIN')
      try { const saved = await saveWorkerMaintenanceCorrection(db, ...args); await db.query('COMMIT'); return saved }
      catch (error) { await db.query('ROLLBACK'); throw error }
    }
    const initial = await loadWorkerMaintenanceCorrection(db, 't1', 'w1', false)
    assert(initial)
    assert.deepEqual(initial.view.after_photo_urls, ['after1', 'after-legacy'])
    assert.equal(await loadWorkerMaintenanceCorrection(db, 't1', 'w2', false), null)
    assert.equal(await loadWorkerMaintenanceCorrection(db, 't2', 'w1', false), null)
    const ownAfter = workerCorrectionMediaKey('t1', 'w1', 'after', 'camera', '00000000-0000-0000-0000-000000000001')
    const ownBefore = workerCorrectionMediaKey('t1', 'w1', 'before', 'gallery', '00000000-0000-0000-0000-000000000002')
    await assert.rejects(save('t1', user, { revision: initial.view.revision, before_photo_urls: [ownAfter] }, async () => 'exists'), /photo_scope/)
    await assert.rejects(save('t1', user, { revision: initial.view.revision, after_photo_urls: [ownAfter] }, async () => 'not_found'), /photo_unavailable/)
    assert.deepEqual((await loadWorkerMaintenanceCorrection(db, 't1', 'w1', false))?.view, initial.view)
    const updated = await save('t1', user, { revision: initial.view.revision, description: 'Kitchen: new', note: 'Correct', before_photo_urls: [ownBefore], after_photo_urls: [ownAfter] }, async () => 'exists')
    assert.equal(updated.description, 'Kitchen: new')
    assert.deepEqual(updated.before_photo_urls, [ownBefore])
    assert.deepEqual(updated.after_photo_urls, [ownAfter])
    await assert.rejects(save('t1', user, { revision: initial.view.revision, note: 'stale' }), /correction_stale/)
    const rows = (await db.query(`SELECT details,status,review_status,assignee_id,photo_urls,repair_photo_urls,completion_photo_urls FROM property_maintenance ORDER BY id`)).rows
    assert.deepEqual(rows, [
      { details: 'Kitchen: new', status: 'pending_review', review_status: 'pending', assignee_id: 'w1', photo_urls: [ownBefore], repair_photo_urls: [ownAfter], completion_photo_urls: [ownAfter] },
      { details: 'Bathroom', status: 'pending_review', review_status: 'pending', assignee_id: 'w1', photo_urls: ['before2'], repair_photo_urls: [], completion_photo_urls: ['after2'] },
    ])
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM maintenance_workflow_events WHERE event_type='worker_record_corrected' AND from_status=to_status`)).rows[0].n, 1)
    await db.query(`INSERT INTO company_expenses(ref_id,ref_type) VALUES('r1','maintenance')`)
    assert.equal(await loadWorkerMaintenanceCorrection(db, 't1', 'w1', false), null)
    await db.query(`DELETE FROM company_expenses;
      UPDATE property_maintenance SET status='pending_assignment', review_status='rejected',assignee_id=NULL WHERE id='r1';
      UPDATE work_tasks SET status='todo', assignee_id=NULL WHERE id='t1';
      INSERT INTO maintenance_workflow_events(id,maintenance_domain,record_id,event_type,to_status,actor_user_id,payload,created_at)
      VALUES ('e3','internal','r1','review_rejected','pending_assignment','mgr','{"previous_assignee_id":"w1"}','2026-11-21T01:00:00Z');`)
    const returned = await loadWorkerMaintenanceCorrection(db, 't1', 'w1', false)
    assert(returned)
    await save('t1', user, { revision: returned.view.revision, note: 'Corrected after rejection' })
    assert.equal((await db.query(`SELECT review_status FROM property_maintenance WHERE id='r1'`)).rows[0].review_status, 'rejected')
    await db.query(`UPDATE property_maintenance SET status='closed',review_status='approved' WHERE id='r1'`)
    assert.equal(await loadWorkerMaintenanceCorrection(db, 't1', 'w1', false), null)
    const deepId = 'property_deep_cleaning:d1'
    const visit = '00000000-0000-0000-0000-000000000005'
    const item = '00000000-0000-0000-0000-000000000006'
    await db.query(`INSERT INTO property_deep_cleaning
      (id,property_id,status,review_status,assignee_id,created_by_user_id,client_item_id,details,repair_notes,photo_urls,repair_photo_urls,submitted_at,completed_at)
      VALUES ('d1','p1','pending_review','pending','w1','w1',$1,'Deep clean','Completed','["d-before"]',ARRAY['d-after'],now(),now()),
             ('d2','p1','pending_review','pending','w1','w1',NULL,'Legacy unchanged','Completed','[]',ARRAY['legacy-after'],now(),now())`,
    [`worker_deep_clean:${createHash('sha256').update(['w1', visit, item].join(':')).digest('hex')}`])
    await db.query(`INSERT INTO work_tasks(id,source_type,source_id,property_id,assignee_id,status,summary,created_by)
      VALUES ($1,'property_deep_cleaning','d1','p1','w1','pending_review','Balcony','w1'),
             ('property_deep_cleaning:d2','property_deep_cleaning','d2','p1','w1','pending_review','Living','w1')`, [deepId])
    const intakeEvidence = { deep_cleaning_action: 'worker_intake', worker_visit_id: visit, worker_item_id: item,
      execution_evidence: { is_execution: true, actor_user_id: 'w1' },
      patch: { status: 'pending_review', assignee_id: 'w1' } }
    await db.query(`INSERT INTO work_task_events(task_id,sequence_no,source_type,source_ref_ids,event_type,caused_by_user_id,changed_fields,payload)
      VALUES ($1,1,'property_deep_cleaning',ARRAY['d1'],'TASK_COMPLETED','w1',ARRAY['status','assignee_id'],$2::jsonb)`,
    [`work_task:${deepId}`, JSON.stringify(intakeEvidence)])
    assert.equal(await loadWorkerDeepCleanCorrection(db, deepId, 'stranger', false), null)
    assert.equal(await loadWorkerDeepCleanCorrection(db, 'property_deep_cleaning:d2', 'w1', false), null)
    const deep = await loadWorkerDeepCleanCorrection(db, deepId, 'w1', false)
    assert(deep)
    const deepBefore = workerCorrectionMediaKey(deepId, 'w1', 'before', 'gallery', '00000000-0000-0000-0000-000000000009')
    const deepAfter = workerCorrectionMediaKey(deepId, 'w1', 'after', 'camera', '00000000-0000-0000-0000-000000000010')
    await assert.rejects(save(deepId, user, { revision: deep.view.revision, before_photo_urls: [] }), /before_photo_required/)
    const newDeep = await save(deepId, user, { revision: deep.view.revision, description: 'Deep clean detail corrected',
      before_photo_urls: [deepBefore], after_photo_urls: [deepAfter] }, async () => 'exists')
    assert.deepEqual(newDeep.before_photo_urls, [deepBefore])
    assert.deepEqual(newDeep.after_photo_urls, [deepAfter])
    assert.deepEqual((await db.query(`SELECT details, status, review_status, photo_urls, repair_photo_urls FROM property_deep_cleaning WHERE id='d1'`)).rows[0], {
      details: 'Deep clean detail corrected', status: 'pending_review', review_status: 'pending', photo_urls: [deepBefore], repair_photo_urls: [deepAfter],
    })
    assert.equal((await db.query(`SELECT summary FROM work_tasks WHERE id=$1`, [deepId])).rows[0].summary, 'Balcony')
    assert.equal((await db.query(`SELECT action FROM audit_logs WHERE entity_id='d1'`)).rows[0].action, 'worker_record_corrected')
    assert.equal((await db.query(`SELECT details FROM property_deep_cleaning WHERE id='d2'`)).rows[0].details, 'Legacy unchanged')
    await db.query(`INSERT INTO property_expenses VALUES ('d1','deep_cleaning',NULL)`)
    assert.equal(await loadWorkerDeepCleanCorrection(db, deepId, 'w1', false), null)
    await db.query(`DELETE FROM property_expenses; UPDATE property_deep_cleaning SET reviewed_at=now() WHERE id='d1'`)
    assert.equal(await loadWorkerDeepCleanCorrection(db, deepId, 'w1', false), null)
    await db.query(`UPDATE property_deep_cleaning SET reviewed_at=NULL WHERE id='d1'`)
    await db.query(`INSERT INTO work_task_events(task_id,sequence_no,source_type,source_ref_ids,event_type,caused_by_user_id,changed_fields,payload)
       VALUES ($1,2,'property_deep_cleaning',ARRAY['d1'],'TASK_ASSIGNMENT_CHANGED','mgr',ARRAY['assignee_id'],'{}')`, [`work_task:${deepId}`])
    assert.equal(await loadWorkerDeepCleanCorrection(db, deepId, 'w1', false), null)
    await db.query(`
      ALTER TABLE property_maintenance ADD COLUMN eta date, ADD COLUMN work_no text,
        ADD COLUMN reviewed_at timestamptz, ADD COLUMN reviewed_by text,
        ADD COLUMN review_note text, ADD COLUMN closed_by text, ADD COLUMN urgency text, ADD COLUMN submitter_name text,
        ADD COLUMN completed_at timestamptz, ADD COLUMN maintenance_amount numeric, ADD COLUMN has_parts bool,
        ADD COLUMN parts_amount numeric, ADD COLUMN maintenance_amount_includes_parts bool, ADD COLUMN has_gst bool,
        ADD COLUMN maintenance_amount_includes_gst bool, ADD COLUMN total_amount numeric, ADD COLUMN pay_method text,
        ADD COLUMN pay_other_note text, ADD COLUMN invoice_description_en text, ADD COLUMN property_code text, ADD COLUMN area text;
      ALTER TABLE work_tasks ADD COLUMN task_kind text, ADD COLUMN scheduled_date date,
        ADD COLUMN urgency text, ADD COLUMN title text, ADD COLUMN completion_reason text, ADD COLUMN created_at timestamptz,
        ADD UNIQUE (source_type,source_id);
      INSERT INTO property_maintenance(id, property_id,status,review_status,assignee_id,details,photo_urls,repair_notes,
        completion_photo_urls,submitted_at) VALUES ('r3','p1','pending_review','pending','w1','Kitchen original',ARRAY['before-old'],
        'Done','["after-fixed"]',now());
      INSERT INTO work_tasks(id,source_type,source_id,property_id,assignee_id,status,photo_urls,completion_photo_urls)
        VALUES ('property_maintenance:r3','property_maintenance','r3','p1','w1','pending_review','["before-old"]','["after-fixed"]');
      INSERT INTO maintenance_workflow_events(id,maintenance_domain,record_id,event_type,to_status,actor_user_id,created_at)
        VALUES ('e4','internal','r3','executor_completed','pending_review','w1',now());`)
    const crud = require('../../src/modules/crud')
    let expenseCalls = 0
    crud.syncInternalMaintenanceAutoExpenseWithClient = async () => { expenseCalls++; return null }
    stub('../../src/services/workTaskEvents', {
      buildWorkTaskVisibilityHints: () => ({}),
      emitWorkTaskEvent: async () => ({ eventId: 'fixture' }),
    })
    const workflow = require('../../src/modules/maintenance').router
    const matching = (router: any, method: string, path: string) => router.stack.find((layer: any) =>
      layer.route?.path === path && layer.route?.methods?.[method]).route.stack.map((entry: any) => entry.handle)
    const admin = { sub: 'mgr', role: 'admin', username: 'Fixture manager' }
    const workerPath = '/work-tasks/:id/worker-correction'
    const get = matching(workerTaskCorrectionRouter, 'get', workerPath)
    const patch = matching(workerTaskCorrectionRouter, 'patch', workerPath)
    const readAdmin = matching(crud.default, 'get', '/:resource/:id')
    const approve = matching(workflow, 'post', '/workflow/:domain/:id/:action')
    async function invoke(handlers: any[], u: any, params: any, body: any = {}) {
      const result = { status: 200, body: undefined as any }
      const req = { user: u, params, body, query: {} }
      const res = { status(code: number) { result.status=code; return this },
        json(value: any) { result.body=value; return this }, setHeader() {} }
      let next: Promise<unknown> | undefined
      const index = (i: number): Promise<unknown> =>
        Promise.resolve(handlers[i](req,res,() => { next = index(i+1) }))
      await index(0)
      await next
      return result
    }
    const adminParams = { resource: 'property_maintenance', id: 'r3' }
    const workerParams = { id: routeId }
    const initialRoute = await invoke(get, user, workerParams)
    assert.equal(initialRoute.status, 200)
    const patchBody = {revision:initialRoute.body.revision, description:'Kitchen corrected', before_photo_urls:[routePhoto]}
    const workerAfter = await invoke(patch,user,workerParams,patchBody)
    assert.equal(workerAfter.status, 200, JSON.stringify(workerAfter))
    assert.equal((await invoke(readAdmin,user,adminParams)).status,403)
    const adminBefore = await invoke(readAdmin,admin,adminParams)
    assert.equal(adminBefore.status,200,JSON.stringify(adminBefore))
    assert.equal(adminBefore.body.status,'pending_review')
    assert.deepEqual([adminBefore.body.details,adminBefore.body.photo_urls,adminBefore.body.completion_photo_urls],
      ['Kitchen corrected',[routePhoto],['after-fixed']])
    const approvalParams = {domain:'internal',id:'r3',action:'review'}
    assert.equal((await invoke(approve,user,approvalParams,{decision:'approved'})).status,403)
    const decided = await invoke(approve,admin,approvalParams,{decision:'approved'})
    assert.equal(decided.status,200,JSON.stringify(decided))
    const approved = await invoke(readAdmin,admin,adminParams)
    assert.equal(approved.body.status,'closed')
    assert.equal(approved.body.review_status,'approved')
    assert.deepEqual([approved.body.details,approved.body.photo_urls,approved.body.completion_photo_urls],
      ['Kitchen corrected',[routePhoto],['after-fixed']])
    assert.equal((await invoke(get,user,workerParams)).status,404)
    assert.equal((await invoke(patch,user,workerParams,{...patchBody,revision:workerAfter.body.revision})).status,404)
    assert.equal((await invoke(patch,user,workerParams,patchBody)).status,404)
    assert.equal((await client.query('SELECT status FROM work_tasks WHERE id=$1',[routeId])).rows[0].status,'done')
    assert.equal((await invoke(readAdmin,admin,{...adminParams,id:'r2'})).body.details,'Bathroom')
    assert.equal(expenseCalls,1,'only the existing approval boundary runs; fixture does not write expenses')
    console.log('worker correction isolated PostgreSQL: ownership, stage refs, rollback, stale revision, item boundary, expense, rejection, and closed state passed')
  } finally { await db.end() }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
