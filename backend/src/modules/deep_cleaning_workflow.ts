import { Router } from 'express'
import { FIELD_WORK_ROLES, isFieldSelfWorkPhoto, loadFieldWorkSelfReporter } from '../lib/fieldWorkSelfReport'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { userHasAnyPerm } from '../auth'
import { deepCleaningMediaContexts, deepCleaningAvailableActions, deepCleaningStatus, deepCleaningIsAdmin, deepCleaningReviewPrice, deepCleaningWorkflowResponse } from '../lib/deepCleaningWorkflow'
import { assertMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { assertIdempotentStepReceiptsReady, buildCanonicalIdempotencyPayloadHash, loadIdempotentStepReceipt, saveIdempotentStepReceipt } from '../lib/idempotentStepReceipts'
import { isDeepCleaningExecutorEligibleRoleNames } from '../lib/deepCleaningWorkflow'
import { completeDeepCleaningRecord, projectDeepCleaningWorkTask, publishDeepCleaningWorkflowEvent, DeepCleaningWorkflowError as WorkflowError } from '../lib/deepCleaningCompletionStore'
import { syncDeepCleaningReviewedExpenseWithClient } from './crud'

export const deepCleaningWorkflowRouter = Router()
const manage = (user: any) => userHasAnyPerm(user, ['property_deep_cleaning.write'])
const isReportManager = (user: any) => [user?.role,...(Array.isArray(user?.roles) ? user.roles : [])].some(role => role === 'admin' || role === 'offline_manager')
const actorId = (user: any) => String(user?.sub || user?.id || '')
async function rolesFor(client: any, id: string, lock = true) {
  const suffix = lock ? ' FOR SHARE' : ''
  const users = await client.query('SELECT id, role, username, display_name FROM users WHERE id::text=$1' + suffix, [id])
  const row = users.rows?.[0]
  if (!row) return null
  const roles = await client.query('SELECT role_name FROM user_roles WHERE user_id::text=$1' + suffix, [id])
  return {...row, roles: [row.role,...(roles.rows || []).map((x:any) => x.role_name)]}
}
function fail(res: any, error: any) {
  if (['42P01','42703'].includes(String(error?.code))) return res.status(503).json({code:'deep_cleaning_schema_not_ready'})
  if (error instanceof WorkflowError) return res.status(error.status).json({code:error.message})
  if (/not_ready/.test(String(error?.message))) return res.status(503).json({code:error.message})
  if (/^deep_cleaning_/.test(String(error?.message))) return res.status(400).json({code:error.message})
  return res.status(500).json({code:'deep_cleaning_workflow_failed'})
}
deepCleaningWorkflowRouter.get('/executors', async (req,res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({code:'unauthorized'})
  if (!isReportManager(user) && !await manage(user)) return res.status(403).json({code:'forbidden'})
  if (!pgPool) return res.status(503).json({code:'pg_required'})
  try {
    const result = await pgPool.query(`SELECT u.id::text, u.role, u.username, u.display_name,
      COALESCE(array_agg(ur.role_name) FILTER (WHERE ur.role_name IS NOT NULL), '{}') AS roles
      FROM users u LEFT JOIN user_roles ur ON ur.user_id::text=u.id::text GROUP BY u.id ORDER BY u.username,u.id`)
    return res.json(result.rows.filter((u:any) => isDeepCleaningExecutorEligibleRoleNames([u.role,...u.roles]))
      .map((u:any) => ({id:u.id,name:u.display_name || u.username || u.id})))
  } catch (e) { return fail(res,e) }
})
// Check the existing record_complete policy before any client photo transfer.
deepCleaningWorkflowRouter.get('/record-completion-access', async (req,res) => {
  res.setHeader('Cache-Control', 'no-store')
  if ((req as any).session_unverified) return res.status(503).json({code:'deep_cleaning_workflow_unavailable'})
  const user = (req as any).user
  if (!user || !actorId(user)) return res.status(401).json({code:'unauthorized'})
  const propertyId = typeof req.query.property_id === 'string' ? req.query.property_id.trim() : ''
  const sourceTaskId = typeof req.query.source_task_id === 'string' ? req.query.source_task_id.trim() : ''
  if (!propertyId || !sourceTaskId) return res.status(400).json({code:'property_feedback_source_task_required'})
  if (!pgPool) return res.status(503).json({code:'pg_required'})
  try {
    const actor = await rolesFor(pgPool, actorId(user), false)
    if (actor && isReportManager(actor)) {
      const access = await require('./mzapp').propertyFeedbackSourceTaskAccess({...user,role:actor.role,roles:actor.roles}, propertyId, sourceTaskId)
      if (!access.exists || !access.canCreate) throw new WorkflowError(403,'property_feedback_source_task_forbidden')
      return res.json({can_record_completion:true})
    }
    // Old apps are not silently converted from manager registration to self-report.
    if (req.query.self_report === '1') {
      const reporter = await loadFieldWorkSelfReporter(pgPool,user,propertyId,sourceTaskId)
      if (reporter) {
        const chosen = typeof req.query.existing_record_id === 'string' ? req.query.existing_record_id.trim() : ''
        const existing = await pgPool.query(`SELECT id::text,project_desc,details
          FROM property_deep_cleaning WHERE property_id::text=$1 AND deleted_at IS NULL
            AND status IN ('pending','pending_assignment','assigned','in_progress','open','todo')
            AND COALESCE(review_status,'')<>'approved'
            AND (assignee_id::text=$2 OR (NULLIF(assignee_id::text,'') IS NULL AND source_task_id::text=$3))
            AND ($4='' OR id::text=$4)
          ORDER BY updated_at DESC NULLS LAST LIMIT 30`,[propertyId,reporter.id,sourceTaskId,chosen])
        if (chosen && !existing.rows.length) throw new WorkflowError(403,'deep_cleaning_action_forbidden')
        return res.json({can_record_completion:true,self_report:true,existing:existing.rows.map((item:any) => ({id:item.id,areas:String(item.project_desc || '').split('、'),detail:String(item.details || '').slice(0,1400)}))})
      }
    }
    throw new WorkflowError(403,'deep_cleaning_action_forbidden')
  } catch (e) { return fail(res,e) }
})
// Read-only recovery of an existing legacy queue checkpoint; never infer its owner.
deepCleaningWorkflowRouter.get('/records/:id/recovery-context', async (req,res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({code:'unauthorized'})
  if (!pgPool) return res.status(503).json({code:'pg_required'})
  try {
    const actor = await rolesFor(pgPool,actorId(user))
    if (!actor || !isReportManager(actor)) throw new WorkflowError(403,'forbidden')
    const row = (await pgPool.query('SELECT id,property_id,created_by_user_id,source_task_id,status,review_status,repair_photo_urls FROM property_deep_cleaning WHERE id=$1 AND deleted_at IS NULL',[req.params.id])).rows[0]
    if (!row || String(row.created_by_user_id || '') !== actorId(user)) throw new WorkflowError(404,'deep_cleaning_not_found')
    const source = String(req.query.source_task_id || '')
    if (!source || source !== String(row.source_task_id || '')) throw new WorkflowError(403,'property_feedback_source_task_forbidden')
    const access = await require('./mzapp').propertyFeedbackSourceTaskAccess({...actor,sub:actorId(user)},String(row.property_id),source)
    if (!access.exists || !access.canCreate) throw new WorkflowError(403,'property_feedback_source_task_forbidden')
    const status = deepCleaningStatus(row)
    return res.json({record_id:row.id,source_task_id:source,owner_user_id:row.created_by_user_id,workflow_status:status,can_resume:['pending','pending_assignment','assigned','in_progress','open','todo'].includes(status),completion_photo_urls:Array.isArray(row.repair_photo_urls) ? row.repair_photo_urls : []})
  } catch (e) { return fail(res,e) }
})
deepCleaningWorkflowRouter.post('/records/:id/workflow/:action', async (req,res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({code:'unauthorized'})
  const id = String(req.params.id || '')
  const action = String(req.params.action || '')
  const body = req.body || {}
  const self = action === 'record_complete' && body.self_report !== undefined
  if (self && (req as any).session_unverified) return res.status(503).json({code:'deep_cleaning_workflow_unavailable'})
  if (!['assign','complete','review','record_complete'].includes(action)) return res.status(400).json({code:'deep_cleaning_action_invalid'})
  if (typeof body.operation_id !== 'string' || !/^[a-zA-Z0-9_-]{8,120}$/.test(body.operation_id)) return res.status(400).json({code:'deep_cleaning_operation_id_required'})
  const allowed = new Set(['operation_id', ...(action === 'assign' ? ['assignee_id','scheduled_date'] : action === 'record_complete' ? ['assignee_id','initial_report','completion_photo_urls','completion_note','started_at','ended_at','self_report',...(body.self_report !== undefined ? ['before_photo_urls'] : [])] : action === 'complete' ? ['before_photo_urls','completion_photo_urls','completion_note','started_at','ended_at'] : ['assignee_id','pricing_mode','total_amount','price_items','pay_method','gst_type','review_notes'])])
  if (Object.keys(body).some(key => !allowed.has(key))) return res.status(400).json({code:'deep_cleaning_unexpected_field'})
  if (!pgPool) return res.status(503).json({code:'pg_required'})
  try {
    assertMaintenanceRuntimeSchemaReady()
    const canAssign = await manage(user)
    let committedNotice: any = null
    const response = await pgRunInTransaction(async client => {
      await assertIdempotentStepReceiptsReady(client)
      // Serialize a client-created report identity before insert/replay (including concurrent requests).
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deep_cleaning_workflow:${id}`])
      const actor = await rolesFor(client,actorId(user))
      if (!actor) throw new WorkflowError(403,'forbidden')
      const authenticatedActor = {...user,role:actor.role,roles:actor.roles}
      const result = await client.query('SELECT * FROM property_deep_cleaning WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id])
      let row = result.rows[0]
      let createdReport = false
      const scope = {scopeType:'deep_cleaning_workflow',scopeId:`${id}:${actorId(user)}`,submitId:body.operation_id,stepKey:action}
      const hash = buildCanonicalIdempotencyPayloadHash(body)
      let ownSource = ''
      if (self) {
        const scoped = body.self_report
        if (!scoped || typeof scoped !== 'object' || typeof scoped.property_id !== 'string' || typeof scoped.source_task_id !== 'string' ||
            Object.keys(scoped).some(key => !['property_id','source_task_id'].includes(key))) throw new WorkflowError(400,'deep_cleaning_self_scope_invalid')
        // Completing the selected original can itself retire the active visit
        // scope. A confirmed exact replay returns only its prior receipt, not
        // work details, and cannot write or re-open the completed work order.
        const freshRoles = actor.roles.map((name:string) => String(name || '').trim().toLowerCase())
        const canReadOwnReceipt = !freshRoles.includes('customer_service') && freshRoles.some((name:string) => FIELD_WORK_ROLES.has(name))
          && row && String(row.assignee_id || '') === actorId(user) && body.assignee_id === actorId(user)
          && String(row.property_id || '') === scoped.property_id
        if (canReadOwnReceipt) {
          const prior = await loadIdempotentStepReceipt(client,scope)
          if (prior) {
            if (prior.payload_hash !== hash) throw new WorkflowError(409,'deep_cleaning_operation_conflict')
            return {ok:true,id,workflow_status:'pending_review'}
          }
        }
        const reporter = await loadFieldWorkSelfReporter(client,authenticatedActor,scoped.property_id,scoped.source_task_id)
        if (!reporter || body.assignee_id !== reporter.id) throw new WorkflowError(403,'deep_cleaning_action_forbidden')
        ownSource = reporter.sourceTaskId
        if (row && (String(row.property_id) !== scoped.property_id ||
            (row.assignee_id ? String(row.assignee_id) !== reporter.id : String(row.source_task_id || '') !== ownSource))) {
          throw new WorkflowError(403,'deep_cleaning_action_forbidden')
        }
        if ((!row && !body.initial_report) || (body.initial_report && (body.initial_report.property_id !== scoped.property_id || body.initial_report.source_task_id !== ownSource))) {
          throw new WorkflowError(403,'property_feedback_source_task_forbidden')
        }
        const refs = [...(Array.isArray(body.initial_report?.photo_urls) ? body.initial_report.photo_urls : []),
          ...(Array.isArray(body.completion_photo_urls) ? body.completion_photo_urls : []), ...(Array.isArray(body.before_photo_urls) ? body.before_photo_urls : [])]
        if (!refs.length || refs.length > 60 || new Set(refs).size !== refs.length || refs.some(key => !isFieldSelfWorkPhoto(key,reporter.id,scoped.property_id,ownSource))) {
          throw new WorkflowError(400,'deep_cleaning_self_photo_invalid')
        }
      }
      if (action === 'record_complete' && !row) {
        if (!self && !isReportManager(authenticatedActor)) throw new WorkflowError(403,'deep_cleaning_action_forbidden')
        if (!/^[a-f0-9-]{36}$/i.test(id)) throw new WorkflowError(400,'deep_cleaning_record_id_invalid')
        const report = body.initial_report
        if (!report || typeof report.property_id !== 'string' || !Array.isArray(report.areas) || !report.areas.length || report.areas.some((x:any) => typeof x !== 'string' || !x.trim()) || typeof report.detail !== 'string' || !report.detail.trim() || !Array.isArray(report.photo_urls) || !report.photo_urls.length || report.photo_urls.some((x:any) => typeof x !== 'string' || !x.trim() || /^(file:|blob:|data:)/i.test(x))) throw new WorkflowError(400,'deep_cleaning_report_invalid')
        if (Object.keys(report).some(k => !['property_id','areas','detail','photo_urls','source_task_id','client_item_id'].includes(k))) throw new WorkflowError(400,'deep_cleaning_report_invalid')
        if (report.client_item_id != null && (typeof report.client_item_id !== 'string' || !report.client_item_id.trim())) throw new WorkflowError(400,'deep_cleaning_report_invalid')
        const clientItemId = report.client_item_id || id
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deep_cleaning_client:${report.property_id}:${clientItemId}`])
        const duplicate = await client.query('SELECT id FROM property_deep_cleaning WHERE property_id=$1 AND client_item_id=$2 LIMIT 1',[report.property_id,clientItemId])
        if (duplicate.rows.length) throw new WorkflowError(409,'deep_cleaning_client_item_exists')
        const sourceTaskId = typeof report.source_task_id === 'string' ? report.source_task_id.trim() : ''
        if (sourceTaskId && !self) {
          const access = await require('./mzapp').propertyFeedbackSourceTaskAccess(authenticatedActor, report.property_id, sourceTaskId)
          if (!access.exists || !access.canCreate) throw new WorkflowError(403,'property_feedback_source_task_forbidden')
        }
        if (self) {
          const area = report.areas.map((part:string) => part.trim()).join('、')
          const detail = report.detail.trim()
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`field-deep-match:${report.property_id}`])
          const existing = await client.query(`SELECT id FROM property_deep_cleaning
            WHERE property_id::text=$1 AND deleted_at IS NULL
              AND status IN ('pending','pending_assignment','assigned','in_progress','open','todo','pending_review')
              AND lower(btrim(project_desc))=lower($2) AND lower(btrim(details))=lower($3) LIMIT 1`,[report.property_id,area,detail])
          if (existing.rows.length) throw new WorkflowError(409,'deep_cleaning_existing_match')
        }
        const property = await client.query('SELECT id,code FROM properties WHERE id=$1 FOR SHARE',[report.property_id])
        if (!property.rows.length) throw new WorkflowError(400,'deep_cleaning_property_not_found')
        const assignee = await rolesFor(client,String(body.assignee_id || ''))
        if (!assignee || !isDeepCleaningExecutorEligibleRoleNames(assignee.roles)) throw new WorkflowError(400,'task_assignee_invalid')
        const columns = (await client.query(`SELECT column_name,data_type,udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='property_deep_cleaning' AND column_name IN ('photo_urls','attachment_urls')`)).rows
        const mediaCast = (name:string) => { const col = columns.find((x:any) => x.column_name === name); const cast = col?.udt_name === '_text' ? 'text[]' : col?.data_type === 'jsonb' ? 'jsonb' : null; if (!cast) throw new WorkflowError(503,'deep_cleaning_media_schema_not_ready'); return cast }
        const beforeCast = mediaCast('photo_urls'); const attachmentCast = mediaCast('attachment_urls')
        row = (await client.query(`INSERT INTO property_deep_cleaning(id,property_id,property_code,occurred_at,status,assignee_id,worker_name,photo_urls,attachment_urls,project_desc,details,created_by,created_by_user_id,submitter_name,submitted_at,created_at,updated_at,review_status,work_no,source_task_id,client_item_id)
          VALUES($1,$2,$3,(now() AT TIME ZONE 'Australia/Melbourne')::date,'assigned',$4,$5,$6::${beforeCast},${attachmentCast === 'jsonb' ? "'[]'::jsonb" : "ARRAY[]::text[]"},$7,$8,$9,$9,$10,now(),now(),now(),'pending',$11,$12,$13) RETURNING *`,
          [id,report.property_id,property.rows[0].code || null,body.assignee_id,assignee.display_name || assignee.username || assignee.id,beforeCast === 'jsonb' ? JSON.stringify(report.photo_urls) : report.photo_urls,report.areas.join('、'),report.detail.trim(),actorId(user),actor.display_name || actor.username || actorId(user),`DC-${id}`,sourceTaskId || null,report.client_item_id || id])).rows[0]
        createdReport = true
      }
      if (!row) throw new WorkflowError(404,'deep_cleaning_not_found')
      // Re-read authoritative roles in the transaction; manage permission alone never grants review.
      const authorizedActor = action === 'record_complete' ? (self || isReportManager(authenticatedActor)) : action === 'assign' ? canAssign : action === 'review' ? deepCleaningIsAdmin(authenticatedActor) : String(row.assignee_id || '') === actorId(user)
      if (!authorizedActor) throw new WorkflowError(403,'deep_cleaning_action_forbidden')
      const receipt = await loadIdempotentStepReceipt(client,scope)
      if (receipt) {
        if (receipt.payload_hash !== hash) throw new WorkflowError(409,'deep_cleaning_operation_conflict')
        const saved = typeof receipt.response_json === 'string' ? JSON.parse(receipt.response_json) : receipt.response_json
        return deepCleaningWorkflowResponse({...saved,media_access_work_task_id:(await deepCleaningMediaContexts(client,[row])).get(id) || null},authenticatedActor,canAssign)
      }
      if (self && ['pending_review','completed','cancelled','canceled'].includes(deepCleaningStatus(row))) throw new WorkflowError(409,'deep_cleaning_transition_invalid')
      if (action === 'record_complete' ? !['pending','pending_assignment','assigned','in_progress','open','todo'].includes(String(row.status)) : !deepCleaningAvailableActions(row,authenticatedActor,canAssign).includes(action)) throw new WorkflowError(409,'deep_cleaning_transition_invalid')
      let updated:any
      let price:any = null
      if (action === 'assign') {
        if (typeof body.assignee_id !== 'string' || !body.assignee_id.trim()) throw new WorkflowError(400,'deep_cleaning_assignee_required')
        const assignee = await rolesFor(client,body.assignee_id.trim())
        if (!assignee || !isDeepCleaningExecutorEligibleRoleNames(assignee.roles)) throw new WorkflowError(400,'task_assignee_invalid')
        const date = body.scheduled_date === undefined ? row.eta : body.scheduled_date
        if (date != null && date !== '' && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) throw new WorkflowError(400,'deep_cleaning_date_invalid')
        updated = (await client.query(`UPDATE property_deep_cleaning SET assignee_id=$2,worker_name=$3,eta=$4::date,status='assigned',updated_at=now() WHERE id=$1 RETURNING *`,[id,body.assignee_id.trim(),assignee.display_name || assignee.username || assignee.id,date || null])).rows[0]
      } else if (action === 'complete' || action === 'record_complete') {
        if (action === 'record_complete') {
          const assignee = await rolesFor(client,String(body.assignee_id || ''))
          if (!assignee || !isDeepCleaningExecutorEligibleRoleNames(assignee.roles)) throw new WorkflowError(400,'task_assignee_invalid')
          row = (await client.query('UPDATE property_deep_cleaning SET assignee_id=$2,worker_name=$3 WHERE id=$1 RETURNING *',[id,body.assignee_id,assignee.display_name || assignee.username || assignee.id])).rows[0]
        }
        updated = await completeDeepCleaningRecord(client, id, row, body)
      } else {
        price = deepCleaningReviewPrice(body)
        if (body.assignee_id !== undefined && row.assignee_id && body.assignee_id !== row.assignee_id) throw new WorkflowError(409,'deep_cleaning_assignee_conflict')
        if (!row.assignee_id) {
          const assignee = await rolesFor(client,String(body.assignee_id || ''))
          if (!assignee || !isDeepCleaningExecutorEligibleRoleNames(assignee.roles)) throw new WorkflowError(400,'task_assignee_invalid')
          row = (await client.query('UPDATE property_deep_cleaning SET assignee_id=$2,worker_name=$3 WHERE id=$1 RETURNING *',[id,body.assignee_id,assignee.display_name || assignee.username || assignee.id])).rows[0]
        }
        if (body.review_notes != null && (typeof body.review_notes !== 'string')) throw new WorkflowError(400,'deep_cleaning_note_invalid')
        updated = (await client.query(`UPDATE property_deep_cleaning SET status='completed',review_status='approved',total_cost=$2,pay_method=$3,gst_type=$4,reviewed_by=$5,reviewed_at=now(),review_notes=$6,updated_at=now() WHERE id=$1 RETURNING *`,[id,price.total_amount,price.pay_method,price.gst_type,actorId(user),body.review_notes?.trim() || null])).rows[0]
        // Expense failure rolls back status, price, event and receipt. No savepoint swallow.
        await syncDeepCleaningReviewedExpenseWithClient(client,updated)
      }
      if (price) await client.query(`INSERT INTO audit_logs(id,entity,entity_id,action,actor_id,before_json,after_json,created_at)
        VALUES($1,'property_deep_cleaning',$2,'deep_cleaning_review',$3,$4::jsonb,$5::jsonb,now())`,
        [require('uuid').v4(),id,actorId(user),JSON.stringify({status:row.status,review_status:row.review_status}),JSON.stringify({deep_cleaning_review:price})])
      const projectedStatus = action === 'review' ? 'done' : updated.status
      await projectDeepCleaningWorkTask(client, id, updated, projectedStatus)
      const output = deepCleaningWorkflowResponse({...updated,...(price || {}),media_access_work_task_id:(await deepCleaningMediaContexts(client,[updated])).get(id) || null},authenticatedActor,canAssign)
      await publishDeepCleaningWorkflowEvent(client, id, action, row, updated, projectedStatus, actorId(user))
      await saveIdempotentStepReceipt(client,scope,hash,output)
      if (createdReport) committedNotice = {kind:'report',row:updated}
      else if (action === 'assign') committedNotice = {kind:'assignment',before:row,row:updated}
      return output
    })
    // Notification failures never turn committed business success into a retryable save error.
    // Receipt replay does not schedule another notice. Existing notification writer dedupes event IDs.
    if (committedNotice) {
      try {
        const saved = committedNotice.row
        if (committedNotice.kind === 'report') {
          await require('./mzapp').notifyPropertyFeedbackCreated({id:saved.id,kind:'deep_cleaning',propertyId:saved.property_id,sourceTaskId:saved.source_task_id,photoUrls:saved.photo_urls,summary:saved.details || saved.project_desc,actorUserId:actorId(user)})
        } else {
          const workId = `property_deep_cleaning:${id}`
          const before = {...committedNotice.before,id:workId,task_kind:'deep_cleaning',scheduled_date:committedNotice.before.eta,title:committedNotice.before.work_no || id,summary:committedNotice.before.project_desc || committedNotice.before.details}
          const diff = require('./task_center').buildWorkSaveDiff(before,{task_id:workId,assignee_assignment_action:'assign',assignee_id:saved.assignee_id,scheduled_date:saved.eta,title:before.title,summary:before.summary,urgency:saved.urgency})
          if (diff?.pushChanges.length && diff.pushRecipientUserIds.length) await require('../services/notificationEvents').emitNotificationEvent({type:'WORK_TASK_UPDATED',policyKey:'work_task_updated',entity:'work_task',entityId:workId,eventId:`WORK_TASK_UPDATED_work_task_${id}_${body.operation_id}`,propertyId:saved.property_id,updatedAt:String(saved.updated_at),title:'任务安排已更新',body:`任务：${saved.work_no || id}`,changes:diff.pushChanges,data:{entity:'work_task',entityId:workId,action:'open_work_task',kind:'work_task_updated',task_id:workId,task_title:saved.work_no || id,task_summary:before.summary,task_date:saved.eta,assignee_id:saved.assignee_id,assignee_name:saved.worker_name,status:saved.status},priority:diff.priority,actorUserId:actorId(user),recipientUserIds:diff.pushRecipientUserIds},{operationId:body.operation_id})
        }
      } catch { /* Business state is committed; notification persistence/delivery remains best-effort, as in the existing producer. */ }
    }
    return res.json(response)
  } catch(e) { return fail(res,e) }
})
