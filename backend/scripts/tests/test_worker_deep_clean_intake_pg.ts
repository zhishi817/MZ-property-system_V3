import assert from 'node:assert/strict'
import { Client } from 'pg'
import { discoverWorkerIssues, saveWorkerIssueSupplement, workerIssuePhotoKey } from '../../src/modules/workerIssueSupplements'
import { findWorkerDeepCleanOptions, submitWorkerDeepCleanVisit, workerDeepCleanPhotoKey, workerDeepCleanVisitSchema } from '../../src/modules/workerDeepCleanIntake'

const actor = 'worker-a'
const property = 'property-a'
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function visit(visitNumber: number, property = 'property-a') {
  const visit_id = uid(visitNumber)
  return workerDeepCleanVisitSchema.parse({
    property_id: property, visit_id,
    items: [1, 2].map(i => {
      const item_id = uid(100 + i)
      return {
        item_id, related_decision: 'new_work', area: i === 1 ? 'Kitchen' : 'Hall',
        description: i === 1 ? 'Clean oven' : 'Clean carpet', note: 'Work performed',
        before_photo_urls: [workerDeepCleanPhotoKey(actor, property, visit_id, item_id, 'before', uid(200 + i))],
        after_photo_urls: [workerDeepCleanPhotoKey(actor, property, visit_id, item_id, 'after', uid(300 + i))],
      }
    }),
  })
}

async function main() {
  const host = process.env.MZ_WORKER_DEEP_CLEAN_FIXTURE_SOCKET || ''
  if (!/^\/tmp\/mz-worker-deep-clean\.[a-z0-9]+\/sock$/i.test(host) || process.env.DATABASE_URL) {
    throw new Error('Use a dedicated fresh fixture Unix socket; never pass a shared DATABASE_URL.')
  }
  const makeClient = () => new Client({ host, database: 'postgres', port: 5432 })
  const db = makeClient()
  let parallel: Client | undefined
  await db.connect()
  try {
    assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n, 0, 'require empty isolated public schema')
    await db.query(`
      CREATE TABLE users(id text PRIMARY KEY,role text,username text,display_name text);
      CREATE TABLE user_roles(user_id text,role_name text);
      CREATE TABLE properties(id text PRIMARY KEY,code text,archived boolean);
      CREATE TABLE property_maintenance(id text PRIMARY KEY,property_id text,property_code text,
        occurred_at date,assignee_id text,status text,review_status text,deleted_at timestamptz,worker_name text,area text,details text,
        photo_urls text[],repair_photo_urls jsonb,completion_photo_urls jsonb,repair_notes text,work_no text,feedback_source text,
        source_task_id text,client_item_id text,created_by text,created_by_user_id text,submitter_name text,eta date,urgency text,
        started_at timestamptz,submitted_at timestamptz,completed_at timestamptz,created_at timestamptz,updated_at timestamptz,project_items jsonb,total_amount numeric,pay_method text);
      CREATE TABLE maintenance_workflow_events(id text PRIMARY KEY,maintenance_domain text,record_id text,event_type text,
        from_status text,to_status text,actor_user_id text,actor_name text,reason text,payload jsonb,created_at timestamptz);
      CREATE TABLE property_deep_cleaning(id text PRIMARY KEY,property_id text,property_code text,occurred_at date,status text,review_status text,
        assignee_id text,worker_name text,project_desc text,details text,photo_urls jsonb,repair_photo_urls text[],attachment_urls jsonb,
        repair_notes text,work_no text,source_task_id text,client_item_id text,created_by text,created_by_user_id text,submitter_name text,eta date,
        submitted_at timestamptz,completed_at timestamptz,created_at timestamptz,updated_at timestamptz,deleted_at timestamptz,total_cost numeric,pay_method text,
        started_at timestamptz,ended_at timestamptz,duration_minutes smallint,urgency text,project_items jsonb);
      CREATE UNIQUE INDEX ON property_deep_cleaning(property_id,client_item_id) WHERE client_item_id IS NOT NULL;
      CREATE TABLE work_tasks(id text PRIMARY KEY,task_kind text,source_type text,source_id text,property_id text,title text,summary text,scheduled_date date,
        assignee_id text,status text,urgency text,photo_urls jsonb,completion_photo_urls jsonb,completion_note text,completion_reason text,created_by text,updated_by text,created_at timestamptz,updated_at timestamptz,
        UNIQUE(source_type,source_id));
      CREATE TABLE app_submit_receipts(id text PRIMARY KEY,scope_type text,scope_id text,submit_id text,step_key text,payload_hash text,response_json jsonb,created_at timestamptz,updated_at timestamptz,
        UNIQUE(scope_type,scope_id,submit_id,step_key));
      CREATE TABLE audit_logs(id text PRIMARY KEY,entity text,entity_id text,action text,actor_id text,after_json jsonb,created_at timestamptz);
      CREATE TABLE fixture_event_log(record_id text, actor text, type text, content jsonb);
      INSERT INTO users VALUES('worker-a','maintenance_staff','worker-a','Worker A'),('worker-b','maintenance_staff','worker-b','Worker B'),('worker-c','maintenance_staff','worker-c','Worker C'),('manager','offline_manager','manager','Manager');
      INSERT INTO user_roles VALUES('worker-b','customer_service');
      INSERT INTO properties VALUES('property-a','FAKE-A',false),('property-b','FAKE-B',false),('archived','FAKE-ARCHIVED',true);
      INSERT INTO property_maintenance(id,property_id,assignee_id,status,review_status,area)
        VALUES('maintenance-a','property-a','worker-a','assigned',NULL,'Bedroom');
      INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,assignee_id,status) VALUES('own-maintenance','maintenance','property_maintenance','maintenance-a','property-a','worker-a','assigned');
      INSERT INTO property_deep_cleaning(id,property_id,assignee_id,status,review_status,project_desc) VALUES('balcony-existing','property-a','worker-a','assigned','pending','Balcony');
      INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,assignee_id,status,title,summary,scheduled_date)
        VALUES('own-existing','deep_cleaning','property_deep_cleaning','balcony-existing','property-a','worker-a','assigned',
               'Balcony clean','Balcony clean',(now() AT TIME ZONE 'Australia/Melbourne')::date-20);
    `)
    let eventNumber = 0
    const save = async (db: Client, input: ReturnType<typeof visit>, as = actor, missing: string | null = null) => {
      await db.query('BEGIN')
      try {
        const result = await submitWorkerDeepCleanVisit(db, as, input, async value => value === missing ? 'not_found' : 'exists', async (event, client) => {
          assert(client)
          await client.query('INSERT INTO fixture_event_log VALUES($1,$2,$3,$4::jsonb)',
            [event.sourceRefIds![0], event.causedByUserId, event.eventType, JSON.stringify(event.payload)])
          return { eventId: String(++eventNumber), taskVersion: 1, sequenceNo: eventNumber }
        })
        await db.query('COMMIT')
        return result
      } catch (error) {
        await db.query('ROLLBACK')
        throw error
      }
    }
    const opts = await findWorkerDeepCleanOptions(db,actor,'fake')
    assert.deepEqual(opts.properties.map(p=>({ id:p.id, code:p.code })),[{id:property,code:'FAKE-A'},{id:'property-b',code:'FAKE-B'}])
    assert.deepEqual(opts.properties[0].assigned_tasks.map(({ date: _date,...p }: any)=>p),
      [{id:'property_deep_cleaning:balcony-existing',title:'深度清洁问题',area:'Balcony',status:'assigned',action:'supplement',category:'deep_cleaning',ownership:'mine'},
       {id:'property_maintenance:maintenance-a',title:'维修问题',area:'Bedroom',status:'assigned',action:'supplement',category:'maintenance',ownership:'mine'}])
    assert.deepEqual(opts.properties[1].assigned_tasks,[])
    assert.deepEqual((await findWorkerDeepCleanOptions(db,actor,'NO-SUCH-ROOM')).properties,[])
    await db.query('BEGIN')
    try {
      // Exercise a mixed-era projection table without its modern source constraint.
      await db.query('ALTER TABLE work_tasks DROP CONSTRAINT work_tasks_source_type_source_id_key')
      await db.query(`INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,assignee_id,status)
        VALUES('property_maintenance:maintenance-a','maintenance','property_maintenance','maintenance-a','property-a','worker-a','assigned')`)
      const dedup=(await findWorkerDeepCleanOptions(db,actor,'FAKE-A')).properties[0].assigned_tasks
      assert.equal(dedup.filter(item=>item.id==='property_maintenance:maintenance-a').length,1)
    } finally { await db.query('ROLLBACK') }

    await db.query('BEGIN')
    try {
      await db.query('UPDATE property_maintenance SET details=$1 WHERE id=$2',
        ['Bedroom blind cord snapped\nAccess code: 123456', 'maintenance-a'])
      await db.query('UPDATE property_deep_cleaning SET details=$1 WHERE id=$2',
        [JSON.stringify([{content: 'Oven grease buildup'}, {content: 'Contact: hidden@example.test'}]), 'balcony-existing'])
      const summary = () => discoverWorkerIssues(db, actor, property, true)
      let result = await summary()
      assert.equal(result.issues.find(x => x.id === 'property_maintenance:maintenance-a')?.description_preview, 'Bedroom blind cord snapped')
      assert.equal(result.issues.find(x => x.id === 'property_deep_cleaning:balcony-existing')?.description_preview, 'Oven grease buildup')
      assert.equal(result.issues.find(x => x.id === 'property_maintenance:maintenance-a')?.area, 'Bedroom')
      await db.query("UPDATE work_tasks SET id='property_maintenance:maintenance-a', property_id='property-b' WHERE id='own-maintenance'")
      await db.query("UPDATE property_deep_cleaning SET details='Balcony' WHERE id='balcony-existing'")
      result = await summary()
      assert.equal(result.issues.find(x => x.id === 'property_maintenance:maintenance-a')?.description_preview, null)
      assert.equal(result.issues.find(x => x.id === 'property_deep_cleaning:balcony-existing')?.description_preview, null)
      assert(!('description_preview' in (await discoverWorkerIssues(db, actor, property)).issues[0]))
    } finally { await db.query('ROLLBACK') }

    await assert.rejects(findWorkerDeepCleanOptions(db,'manager','fake'), /forbidden/)
    const payload = visit(1)
    assert(!workerDeepCleanVisitSchema.safeParse({ ...payload, items: [{ ...payload.items[0], related_decision: undefined }] }).success)
    assert(!workerDeepCleanVisitSchema.safeParse({ ...payload, price: 50 }).success)
    const original = await save(db, payload)
    assert.equal(original.items.length, 2)
    assert.deepEqual(await save(db, payload), original)
    const related = (await findWorkerDeepCleanOptions(db,actor,'fake')).properties[0].assigned_tasks
    assert.equal(related.length,4)
    assert(related.some((row:any)=>row.status==='pending_review' && row.action==='supplement' && row.area==='Kitchen'))
    assert.equal(Object.keys(related[0]).sort().join(','),'action,area,category,date,id,ownership,status,title')

    await assert.rejects(save(db,{ ...payload, items: [{ ...payload.items[0], description: 'different same id' }, payload.items[1]] }), /visit_conflict/)
    await assert.rejects(save(db,visit(2),'manager'), /forbidden/)
    await assert.rejects(save(db,visit(2),'worker-b'), /forbidden/)
    await assert.rejects(save(db,{ ...visit(2), property_id:'property-b' }), /photo_scope/)
    await assert.rejects(save(db,{ ...visit(2), property_id:'archived' }), /property_unavailable/)
    const wrong = visit(2)
    wrong.items[1].before_photo_urls = wrong.items[1].after_photo_urls
    await assert.rejects(save(db,wrong), /photo_scope/)
    const missing = visit(3)
    await assert.rejects(save(db,missing,actor,missing.items[1].after_photo_urls[0]), /photo_unavailable/)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM property_deep_cleaning WHERE id <> 'balcony-existing'")).rows[0].n, 2, 'later failed item rolls earlier item back')
    assert.equal((await db.query("SELECT count(*)::int AS n FROM app_submit_receipts")).rows[0].n, 1)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM fixture_event_log")).rows[0].n, 2)
    assert.deepEqual((await db.query("SELECT status,review_status,created_by_user_id,source_task_id,total_cost,pay_method FROM property_deep_cleaning WHERE id=$1",[original.items[0].record_id])).rows[0],
      {status:'pending_review',review_status:'pending',created_by_user_id:actor,source_task_id:null,total_cost:null,pay_method:null})
    assert.deepEqual((await db.query("SELECT status,project_desc FROM property_deep_cleaning WHERE id='balcony-existing'")).rows[0],{status:'assigned',project_desc:'Balcony'})
    const retransmit = visit(4)
    parallel = makeClient()
    await parallel.connect()
    const [a,b] = await Promise.all([save(db,retransmit),save(parallel,retransmit)])
    assert.deepEqual(a,b)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM property_deep_cleaning WHERE id <> 'balcony-existing'")).rows[0].n, 4)
    const mixed = visit(6)
    mixed.items[1].category = 'maintenance'
    mixed.items[1].description = 'Fixed hall faucet'
    const mixedReceipt = await save(db,mixed)
    assert.deepEqual(mixedReceipt.items.map(row => row.category), ['deep_cleaning','maintenance'])
    // QA-only: discard the first result from the caller perspective. A second
    // session independently sees each exact record and its photo before retry.
    assert(parallel)
    const fresh = await parallel.query(
      `SELECT 'deep_cleaning' AS category,id,status,to_jsonb(repair_photo_urls) AS photos
       FROM property_deep_cleaning WHERE id=$1 OR client_item_id=$3
       UNION ALL
       SELECT 'maintenance',id,status,repair_photo_urls FROM property_maintenance
       WHERE id=$2 OR client_item_id=$4 ORDER BY category`,
      [mixedReceipt.items[0].record_id,mixedReceipt.items[1].record_id,mixed.items[0].item_id,mixed.items[1].item_id],
    )
    assert.equal(fresh.rows.length,2)
    assert.deepEqual(fresh.rows.map((row:any) => [row.category,row.id,row.status,row.photos]),mixedReceipt.items.map((row,i) => [row.category,row.record_id,'pending_review',mixed.items[i].after_photo_urls]))
    assert.deepEqual(await save(parallel,mixed),mixedReceipt)
    const counts = await db.query(`SELECT
        (SELECT count(*)::int FROM property_deep_cleaning WHERE to_jsonb(repair_photo_urls)=$1::jsonb) AS deep,
        (SELECT count(*)::int FROM property_maintenance WHERE to_jsonb(repair_photo_urls)=$2::jsonb) AS maintenance`,
      [JSON.stringify(mixed.items[0].after_photo_urls),JSON.stringify(mixed.items[1].after_photo_urls)])
    assert.deepEqual(counts.rows,[{deep:1,maintenance:1}])
    console.log('QA mixed retry after committed response loss: same 2 IDs; exact after photos by category; pending review; second session verified')
    const maintenanceId = mixedReceipt.items[1].record_id
    const maintenanceSource = (await db.query(`SELECT status,review_status,created_by_user_id,source_task_id,total_amount,pay_method,feedback_source
      FROM property_maintenance WHERE id=$1`,[maintenanceId])).rows[0]
    assert.deepEqual(maintenanceSource,{status:'pending_review',review_status:'pending',created_by_user_id:actor,source_task_id:null,
      total_amount:null,pay_method:null,feedback_source:'worker_intake'})
    assert.equal((await db.query('SELECT event_type FROM maintenance_workflow_events WHERE record_id=$1',[maintenanceId])).rows[0].event_type,'executor_completed')
    const oldStatus = (await db.query("SELECT status FROM property_maintenance WHERE id='maintenance-a'")).rows[0].status
    assert.equal(oldStatus,'assigned')
    await db.query(`UPDATE property_maintenance SET status='pending_assignment',review_status='rejected',assignee_id=NULL,completed_at=NULL,submitted_at=now()-interval '20 days' WHERE id=$1`,[maintenanceId])
    await db.query("UPDATE work_tasks SET status='todo',assignee_id=NULL WHERE source_id=$1",[maintenanceId])
    await db.query("UPDATE maintenance_workflow_events SET created_at=now()-interval '20 days' WHERE record_id=$1",[maintenanceId])
    await db.query("INSERT INTO maintenance_workflow_events(id,maintenance_domain,record_id,event_type,actor_user_id,payload,created_at) VALUES($1,'internal',$2,'review_rejected','manager',$3::jsonb,now()+interval '1 second')",
      ['ret-id',maintenanceId,JSON.stringify({previous_assignee_id:actor})])
    const returned = (await findWorkerDeepCleanOptions(db,actor,'fake')).properties[0].assigned_tasks.find((x:any)=>x.id===mixedReceipt.items[1].task_id)
    assert.equal(returned?.status,'pending_assignment')
    assert.equal(returned?.category,'maintenance')
    // An assignment can retain the original submitted_at; active records
    // must still open on their current work-task day, not the old report day.
    await db.query("UPDATE property_maintenance SET status='assigned',review_status='pending',assignee_id=$2 WHERE id=$1",[maintenanceId,actor])
    await db.query("UPDATE work_tasks SET status='assigned',assignee_id=$2,scheduled_date=(now() AT TIME ZONE 'Australia/Melbourne')::date+2 WHERE source_id=$1",[maintenanceId,actor])
    const rebooked = (await findWorkerDeepCleanOptions(db,actor,'fake')).properties[0].assigned_tasks.find((x:any)=>x.id===mixedReceipt.items[1].task_id)
    assert.equal(rebooked?.action,'supplement')
    assert.notEqual(rebooked?.date,returned?.date)
    assert.equal(rebooked?.date,(await db.query("SELECT scheduled_date::text AS day FROM work_tasks WHERE source_id=$1",[maintenanceId])).rows[0].day)
    const mixedFailure = visit(7)
    mixedFailure.items[0].category = 'maintenance'
    await assert.rejects(save(db,mixedFailure,actor,mixedFailure.items[1].before_photo_urls[0]),/photo_unavailable/)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM property_maintenance WHERE feedback_source='worker_intake'")).rows[0].n,1)
    const originalDeepId = 'original-kitchen'
    const canonicalOriginal = 'property_deep_cleaning:' + originalDeepId
    await db.query(`INSERT INTO property_deep_cleaning(id,property_id,assignee_id,status,review_status,project_desc,details,photo_urls,repair_photo_urls,eta)
      VALUES($1,'property-a',$2,'assigned','pending','Kitchen','Keep original problem description','["legacy-before"]',ARRAY[]::text[],
        (now() AT TIME ZONE 'Australia/Melbourne')::date)`,[originalDeepId,actor])
    await db.query(`INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,assignee_id,status,scheduled_date,photo_urls)
      VALUES($1,'deep_cleaning','property_deep_cleaning',$2,'property-a',$3,'assigned',(now() AT TIME ZONE 'Australia/Melbourne')::date,'["legacy-before"]')`,[canonicalOriginal,originalDeepId,actor])
    const reusables = (await findWorkerDeepCleanOptions(db,actor,'FAKE-A')).properties[0].assigned_tasks
    assert.equal(reusables.find((r:any)=>r.id===canonicalOriginal).action,'supplement')
    const originalAndNew = visit(8)
    const together = workerDeepCleanVisitSchema.parse({
      ...originalAndNew,
      items: [{item_id:originalAndNew.items[0].item_id,category:'deep_cleaning',related_decision:'complete_original',
        work_task_id:canonicalOriginal,note:'Worker reporting original',before_photo_urls:originalAndNew.items[0].before_photo_urls,
        after_photo_urls:originalAndNew.items[0].after_photo_urls},originalAndNew.items[1]],
    })
    assert(!workerDeepCleanVisitSchema.safeParse({ ...together,items:[together.items[0],{...together.items[0],item_id:uid(999)}] }).success)
    await assert.rejects(save(db,together,actor,together.items[1].after_photo_urls[0]),/photo_unavailable/)
    assert.deepEqual((await db.query('SELECT status,photo_urls,details FROM property_deep_cleaning WHERE id=$1',[originalDeepId])).rows[0],
      {status:'assigned',photo_urls:['legacy-before'],details:'Keep original problem description'})
    const fulfilled = await save(db,together)
    assert.equal(fulfilled.items[0].record_id,originalDeepId)
    assert.equal(fulfilled.items[0].task_id,canonicalOriginal)
    assert.notEqual(fulfilled.items[1].record_id,originalDeepId)
    assert.deepEqual(await save(db,together),fulfilled)
    assert.deepEqual((await db.query('SELECT status,photo_urls,details FROM property_deep_cleaning WHERE id=$1',[originalDeepId])).rows[0],
      {status:'pending_review',photo_urls:['legacy-before',together.items[0].before_photo_urls![0]],details:'Keep original problem description'})
    const wrongOriginal = visit(9)
    const noChange = {...together.items[0],item_id:wrongOriginal.items[0].item_id,work_task_id:'property_deep_cleaning:no-other-actor',before_photo_urls:undefined,
      after_photo_urls:wrongOriginal.items[0].after_photo_urls}
    await assert.rejects(save(db,workerDeepCleanVisitSchema.parse({...wrongOriginal,items:[noChange,wrongOriginal.items[1]]})),/original_no_longer_available/)
    const nativeRepairId='existing-repair'
    const canonicalRepair='property_maintenance:'+nativeRepairId
    await db.query(`INSERT INTO property_maintenance(id,property_id,assignee_id,status,review_status,area,details,photo_urls,completion_photo_urls,eta)
      VALUES($1,'property-a',$2,'assigned','pending','Living room','Original latch',ARRAY['preserve-repair-before'],'[]',
       (now() AT TIME ZONE 'Australia/Melbourne')::date)`,[nativeRepairId,actor])
    await db.query(`INSERT INTO work_tasks(id,task_kind,source_type,source_id,property_id,assignee_id,status,scheduled_date,photo_urls)
      VALUES($1,'maintenance','property_maintenance',$2,'property-a',$3,'assigned',(now() AT TIME ZONE 'Australia/Melbourne')::date,'["preserve-repair-before"]')`,[canonicalRepair,nativeRepairId,actor])
    assert.equal((await findWorkerDeepCleanOptions(db,actor,'FAKE-A')).properties[0].assigned_tasks.find((x:any)=>x.id===canonicalRepair).action,'supplement')
    const repairPayload=visit(10)
    const linkedRepair={item_id:repairPayload.items[0].item_id,category:'maintenance',related_decision:'complete_original',
      work_task_id:canonicalRepair,note:'Fitted latch',after_photo_urls:repairPayload.items[0].after_photo_urls}
    assert(!workerDeepCleanVisitSchema.safeParse({...repairPayload,items:[{...linkedRepair,before_photo_urls:repairPayload.items[0].before_photo_urls}]}).success)
    const afterAndNew=workerDeepCleanVisitSchema.parse({...repairPayload,items:[linkedRepair,repairPayload.items[1]]})
    await db.query("UPDATE property_maintenance SET project_items=$2::jsonb WHERE id=$1",[nativeRepairId,JSON.stringify([{id:'different'}])])
    assert.equal((await findWorkerDeepCleanOptions(db,actor,'FAKE-A')).properties[0].assigned_tasks.find((x:any)=>x.id===canonicalRepair).action,'supplement')
    await assert.rejects(save(db,afterAndNew),/original_no_longer_available/)
    await db.query("UPDATE property_maintenance SET project_items=NULL WHERE id=$1",[nativeRepairId])
    await assert.rejects(save(db,afterAndNew,actor,afterAndNew.items[1].after_photo_urls[0]),/photo_unavailable/)
    assert.equal((await db.query('SELECT status FROM property_maintenance WHERE id=$1',[nativeRepairId])).rows[0].status,'assigned')
    assert.equal((await db.query('SELECT count(*)::int AS n FROM maintenance_workflow_events WHERE record_id=$1',[nativeRepairId])).rows[0].n,0)
    const appliedRepair=await save(db,afterAndNew)
    assert.equal(appliedRepair.items[0].record_id,nativeRepairId)
    assert.equal(appliedRepair.items[0].task_id,canonicalRepair)
    assert.deepEqual(await save(db,afterAndNew),appliedRepair)
    const checkedRepair=(await db.query(`SELECT status,details,assignee_id,photo_urls,completion_photo_urls,total_amount
      FROM property_maintenance WHERE id=$1`,[nativeRepairId])).rows[0]
    assert.deepEqual(checkedRepair,{status:'pending_review',details:'Original latch',assignee_id:actor,
      photo_urls:['preserve-repair-before'],completion_photo_urls:linkedRepair.after_photo_urls,total_amount:null})
    assert.deepEqual((await db.query('SELECT event_type FROM maintenance_workflow_events WHERE record_id=$1 ORDER BY event_type',[nativeRepairId])).rows.map(x=>x.event_type),
      ['executor_completed','started'])
    await db.query("UPDATE work_tasks SET assignee_id='worker-b' WHERE property_id='property-a'")
    // Broader room discovery does not change exact original completion authorization.
    assert.equal((await save(db,visit(14,'property-b'))).items.length,2)
    const taskId='property_maintenance:maintenance-a'
    const supplement={property_id:'property-a',supplement_id:uid(800),note:'Coworker note',after_photo_urls:[workerIssuePhotoKey(taskId,'property-a','worker-c',uid(800),uid(801))]}
    const actorC={sub:'worker-c',role:'maintenance_staff'}
    const doSupplement=async (body: typeof supplement) => {
      await db.query('BEGIN')
      try {
        const result=await saveWorkerIssueSupplement(db,taskId,actorC,body,async ()=>'exists')
        await db.query('COMMIT');return result
      } catch(e) { await db.query('ROLLBACK');throw e }
    }
    const saved=await doSupplement(supplement)
    assert.deepEqual(await doSupplement(supplement),saved)
    assert.equal((await db.query('SELECT count(*)::int n FROM audit_logs WHERE entity_id=$1',[taskId])).rows[0].n,1)
    assert.equal((await db.query("SELECT assignee_id FROM property_maintenance WHERE id='maintenance-a'")).rows[0].assignee_id,actor)
    await db.query("UPDATE property_maintenance SET status='closed',review_status='approved' WHERE id='maintenance-a'")
    await assert.rejects(doSupplement({...supplement,supplement_id:uid(802),after_photo_urls:[]}),/read_only/)
    assert.deepEqual(await doSupplement(supplement),saved)
    console.log('worker deep-clean isolated PostgreSQL passed: independent mixed native review, atomic original and new, original and returned selection, forbidden scopes, atomic rollback, receipt conflicts and concurrent replay')
  } finally {
    if (parallel) await parallel.end()
    await db.end()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
