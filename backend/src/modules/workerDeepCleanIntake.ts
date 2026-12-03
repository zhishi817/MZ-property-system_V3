import { createHash, randomUUID } from 'crypto'
import { Router } from 'express'
import multer from 'multer'
import { prepareWorkerPhotoEvidence, WorkerPhotoEvidenceError } from '../lib/workerPhotoEvidence'
import { z } from 'zod'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { deepCleaningAvailableActions, isDeepCleaningExecutorEligibleRoleNames } from '../lib/deepCleaningWorkflow'
import { assertIdempotentStepReceiptsReady, buildCanonicalIdempotencyPayloadHash, loadIdempotentStepReceipt, saveIdempotentStepReceipt } from '../lib/idempotentStepReceipts'
import { completeDeepCleaningRecord, DeepCleaningWorkflowError, projectDeepCleaningWorkTask, publishDeepCleaningWorkflowEvent } from '../lib/deepCleaningCompletionStore'
import { insertMaintenanceWorkflowEvent, upsertMaintenanceWorkTask } from '../lib/maintenanceWorkflowStore'
import { isMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { assertR5TaskRuntimeSchemaReady } from '../lib/r5RequestSchema'
import { completeLockedMaintenanceForVisit, MaintenanceWorkflowError } from './maintenance'
import { discoverWorkerIssues } from './workerIssueSupplements'
import { correctionHasProjects } from '../lib/workerTaskCorrection'
import { hasR2, r2ExistsByKey, r2UploadImmutable } from '../r2'
import { buildWorkTaskVisibilityHints, emitWorkTaskEvent } from '../services/workTaskEvents'

type Db = { query: (sql: string, values?: any[]) => Promise<any> }
type Stage = 'before' | 'after'
const uuid = z.string().uuid().regex(/^[a-f0-9-]+$/)
const propertyId = z.string().trim().min(1).max(160)
const refs = z.array(z.string().min(1).max(320)).min(1).max(6)
const newItemSchema = z.object({
  item_id: uuid, category: z.enum(['deep_cleaning', 'maintenance']).default('deep_cleaning'), related_decision: z.literal('new_work'), area: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(2500), note: z.string().trim().max(2500).optional(),
  before_photo_urls: refs, after_photo_urls: refs,
}).strict()
const existingItemSchema = z.object({
  item_id: uuid, category: z.enum(['deep_cleaning','maintenance']), related_decision: z.literal('complete_original'),
  work_task_id: z.string().regex(/^property_(?:deep_cleaning|maintenance):[a-zA-Z0-9_-]{1,160}$/),
  note: z.string().trim().max(2500).optional(),
  before_photo_urls: refs.optional(), after_photo_urls: refs,
}).strict().refine(item => item.category === 'deep_cleaning'
  ? item.work_task_id.startsWith('property_deep_cleaning:')
  : item.work_task_id.startsWith('property_maintenance:') && item.before_photo_urls === undefined)
const itemSchema = z.union([newItemSchema, existingItemSchema])
export const workerDeepCleanVisitSchema = z.object({
  property_id: propertyId, visit_id: uuid, items: z.array(itemSchema).min(1).max(6),
}).strict().refine(v => {
  const originals = v.items.flatMap(i => i.related_decision === 'complete_original' ? [i.work_task_id] : [])
  return new Set(v.items.map(i => i.item_id)).size === v.items.length && new Set(originals).size === originals.length
})
const photoSchema = z.object({
  property_id: propertyId, visit_id: uuid, item_id: uuid, media_id: uuid,
  stage: z.enum(['before', 'after']), origin: z.enum(['gallery', 'camera']),
  captured_by_user_id: z.string().min(1).max(320).optional(), captured_at: z.string().min(1).max(80).optional(),
  camera_launched_at: z.string().min(1).max(80).optional(), camera_returned_at: z.string().min(1).max(80).optional(),
}).strict().refine(data => data.origin === 'camera' || ![data.captured_by_user_id, data.captured_at, data.camera_launched_at, data.camera_returned_at].some(value => value !== undefined))
const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 10, fieldSize: 320, parts: 12 } })
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

export class WorkerDeepCleanIntakeError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
const error = (status: number, code: string): never => { throw new WorkerDeepCleanIntakeError(status, code) }
function fail(res: any, e: any) {
  if (e instanceof MaintenanceWorkflowError) return res.status(e.statusCode).json({ code: e.code })
  if (e instanceof DeepCleaningWorkflowError) return res.status(e.status).json({ code: e.message })
  if (e instanceof WorkerDeepCleanIntakeError) return res.status(e.status).json({ code: e.code })
  if (e?.code === 'CLEANING_MEDIA_IDEMPOTENCY_CONFLICT') return res.status(409).json({ code: 'worker_deep_clean_photo_conflict' })
  return res.status(503).json({ code: 'worker_deep_clean_unavailable' })
}
function permitted(roles: unknown[]) {
  return roles.includes('maintenance_staff') && isDeepCleaningExecutorEligibleRoleNames(roles)
}
async function requireWorker(db: Db, actor: string, lock = false) {
  if (!actor) return error(401, 'unauthorized')
  const users = (await db.query(`SELECT id, role, username, display_name FROM users WHERE id::text=$1 ${lock ? 'FOR SHARE' : ''}`, [actor])).rows
  if (users.length !== 1) return error(403, 'worker_deep_clean_forbidden')
  const roles = (await db.query(`SELECT role_name FROM user_roles WHERE user_id::text=$1 ${lock ? 'FOR SHARE' : ''}`, [actor])).rows.map((row: any) => row.role_name)
  const u = users[0]
  if (!permitted([u.role, ...roles])) return error(403, 'worker_deep_clean_forbidden')
  return { id: actor, name: String(u.display_name || u.username || actor), username: String(u.username || '').trim() }
}

const activePropertyWhere = "p.archived IS DISTINCT FROM TRUE AND nullif(btrim(coalesce(p.code,'')), '') IS NOT NULL"

async function eligibleProperty(db: Db, _actor: string, property: string, lock = false) {
  const found = await db.query(
    `SELECT p.id::text AS id,p.code FROM properties p WHERE ${activePropertyWhere} AND p.id::text=$1 ${lock ? 'FOR SHARE OF p' : ''}`,
    [property],
  )
  if (found.rows.length !== 1) return error(404, 'worker_deep_clean_property_unavailable')
  return found.rows[0] as { id: string; code: string }
}

export function workerDeepCleanPhotoKey(actor: string, property: string, visit: string, item: string, stage: Stage, media: string): string {
  return `mzapp/worker-deep-clean/${hash(actor)}/${hash(property)}/${visit}/${item}/${stage}/${media}`
}

type Visit = z.infer<typeof workerDeepCleanVisitSchema>
type Output = { items: Array<{ item_id: string; category: 'deep_cleaning' | 'maintenance'; record_id: string; task_id: string; status: 'pending_review' }> }
type ExistingItem = z.infer<typeof existingItemSchema>

/** Complete an exact original using the same transition/projection/event as
 * the normal deep-clean endpoint. The encompassing visit owns the transaction
 * and receipt, and no HTTP route or post-commit side effect is composed. */
async function completeVisitOriginal(
  db: Db, worker: { id: string; name: string }, property: { id: string }, visitId: string, item: ExistingItem, emit: typeof emitWorkTaskEvent,
) {
  const table = item.category === 'deep_cleaning' ? 'property_deep_cleaning' : 'property_maintenance'
  const sourceId = item.work_task_id.slice(table.length + 1)
  // Lock source first as the original workflows do; then bind the projection.
  const source = (await db.query(
    `SELECT * FROM ${table} WHERE id=$1 AND property_id::text=$2 AND deleted_at IS NULL FOR UPDATE`,
    [sourceId, property.id],
  )).rows[0]
  if (!source || String(source.assignee_id || '').trim() !== worker.id || correctionHasProjects(source.project_items)) {
    return error(409, 'worker_deep_clean_original_no_longer_available')
  }
  const projection = (await db.query(
    `SELECT id FROM work_tasks WHERE id=$1 AND source_type=$5
      AND source_id::text=$2 AND property_id::text=$3 AND assignee_id::text=$4
      AND status IN ('assigned','in_progress') FOR UPDATE`,
    [item.work_task_id, sourceId, property.id, worker.id, table],
  )).rows[0]
  if (!projection) return error(409, 'worker_deep_clean_original_no_longer_available')
  const visitMetadata = { worker_visit_id: visitId, worker_item_id: item.item_id }
  if (item.category === 'deep_cleaning') {
    if (!deepCleaningAvailableActions(source,{ sub: worker.id }).includes('complete')) {
      return error(409, 'worker_deep_clean_original_no_longer_available')
    }
    const updated = await completeDeepCleaningRecord(db, sourceId, source, {
      before_photo_urls: item.before_photo_urls,
      completion_photo_urls: item.after_photo_urls,
      completion_note: item.note,
    })
    await projectDeepCleaningWorkTask(db, sourceId, updated, updated.status)
    await publishDeepCleaningWorkflowEvent(db, sourceId, 'complete', source, updated, updated.status, worker.id,
      visitMetadata, emit)
  } else {
    // Original repair uses legacy completion-after fields only; no before
    // evidence is written or assignment state reconciled by the batch.
    await completeLockedMaintenanceForVisit(db, source, worker, item.after_photo_urls, item.note || null, visitMetadata, emit)
  }
  return { item_id: item.item_id, category: item.category, record_id: sourceId,
    task_id: item.work_task_id, status: 'pending_review' as const }
}

type FileCheck = typeof r2ExistsByKey
type EventFn = typeof emitWorkTaskEvent

export async function submitWorkerDeepCleanVisit(db: Db, actor: string, input: Visit, exists: FileCheck = r2ExistsByKey, emit: EventFn = emitWorkTaskEvent): Promise<Output> {
  if (!workerDeepCleanVisitSchema.safeParse(input).success) return error(400, 'worker_deep_clean_invalid')
  const worker = await requireWorker(db, actor, true)
  await assertIdempotentStepReceiptsReady(db as any)
  const scope = { scopeType: 'worker_deep_clean_visit', scopeId: worker.id, submitId: input.visit_id, stepKey: 'submit' }
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [scope.scopeType, `${worker.id}:${input.visit_id}`])
  const payloadHash = buildCanonicalIdempotencyPayloadHash({
    ...input,
    items: input.items.map(({ category, ...item }) => category === 'deep_cleaning' ? item : { ...item, category }),
  })
  const receipt = await loadIdempotentStepReceipt(db as any, scope)
  if (receipt) {
    if (receipt.payload_hash !== payloadHash) return error(409, 'worker_deep_clean_visit_conflict')
    const saved: Output = typeof receipt.response_json === 'string' ? JSON.parse(receipt.response_json) : receipt.response_json
    return { items: saved.items.map(row => ({ ...row, category: row.category || 'deep_cleaning' })) }
  }
  // New items never infer original identity. Only an explicitly selected
  // active native deep-clean task can use the composed existing transition.
  const property = await eligibleProperty(db, worker.id, input.property_id, true)
  const cols = (await db.query(`SELECT table_name, column_name, data_type, udt_name
    FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('property_deep_cleaning','property_maintenance')
      AND column_name IN ('photo_urls','repair_photo_urls','attachment_urls')`)).rows
  const cast = (table: string, field: string) => {
    const col = cols.find((r: any) => r.table_name === table && r.column_name === field)
    if (col?.udt_name === '_text') return 'text[]'
    if (col?.data_type === 'jsonb') return 'jsonb'
    return error(503, 'worker_deep_clean_media_schema_unavailable')
  }
  const asMedia = (values: string[], type: string) => type === 'jsonb' ? JSON.stringify(values) : values
  const output: Output = { items: [] }

  for (const item of input.items) {
    for (const [stage, values] of [['before', item.before_photo_urls || []], ['after', item.after_photo_urls]] as const) {
      if (new Set(values).size !== values.length) return error(422, 'worker_deep_clean_photo_scope')
      const files = await Promise.all(values.map(async (reference) => {
        const media = reference.split('/').pop() || ''
        if (!uuid.safeParse(media).success || reference !== workerDeepCleanPhotoKey(worker.id, property.id, input.visit_id, item.item_id, stage, media)) {
          return error(422, 'worker_deep_clean_photo_scope')
        }
        return exists(reference)
      }))
      if (files.includes('unavailable')) return error(503, 'worker_deep_clean_photo_unavailable')
      if (files.includes('not_found')) return error(422, 'worker_deep_clean_photo_unavailable')
    }
    if (item.related_decision === 'complete_original') {
      output.items.push(await completeVisitOriginal(db, worker, property, input.visit_id, item, emit))
      continue
    }
    const id = randomUUID()
    if (item.category === 'maintenance') {
      const table = 'property_maintenance'
      const beforeType = cast(table, 'photo_urls'), afterType = cast(table, 'repair_photo_urls')
      const taskId = `property_maintenance:${id}`
      const m = (await db.query(`INSERT INTO property_maintenance(
        id,property_id,property_code,occurred_at,status,review_status,assignee_id,worker_name,area,details,
        photo_urls,repair_photo_urls,completion_photo_urls,repair_notes,work_no,feedback_source,source_task_id,
        client_item_id,created_by,created_by_user_id,submitter_name,eta,urgency,submitted_at,completed_at,created_at,updated_at)
        VALUES($1,$2,$3,(now() AT TIME ZONE 'Australia/Melbourne')::date,'pending_review','pending',$4,$5,$6,$7,
          $8::${beforeType},$9::${afterType},$10::jsonb,$11,$12,'worker_intake',NULL,$13,$4,$4,$5,
          (now() AT TIME ZONE 'Australia/Melbourne')::date,'medium',now(),now(),now(),now()) RETURNING *`,
      [id, property.id, property.code, worker.id, worker.name, item.area, item.description,
        asMedia(item.before_photo_urls, beforeType), asMedia(item.after_photo_urls, afterType),
        JSON.stringify(item.after_photo_urls), item.note || null, `R-${id}`,
        `worker_maintenance:${hash([worker.id,input.visit_id,item.item_id].join(':'))}`])).rows[0]
      await upsertMaintenanceWorkTask(db, 'internal', m)
      await insertMaintenanceWorkflowEvent(db, { domain: 'internal', recordId: id, eventType: 'executor_completed',
        fromStatus: '', toStatus: 'pending_review', actorUserId: worker.id, actorName: worker.name, reason: null,
        payload: { feedback_source: 'worker_intake', worker_visit_id: input.visit_id, worker_item_id: item.item_id } })
      const event = await emit({
        taskId: `work_task:${taskId}`, sourceType: table, sourceRefIds: [id],
        eventType: 'TASK_COMPLETED', changeScope: 'membership', changedFields: ['status', 'assignee_id', 'maintenance_workflow'],
        patch: { status: 'pending_review', assignee_id: worker.id },
        payload: { maintenance_action: 'executor_complete', worker_visit_id: input.visit_id, worker_item_id: item.item_id,
          execution_evidence: { kind: 'executor_completion', is_execution: true, actor_user_id: worker.id } },
        causedByUserId: worker.id, visibilityHints: buildWorkTaskVisibilityHints(m),
      }, db)
      if (!event) return error(503, 'worker_deep_clean_event_unavailable')
      output.items.push({ item_id: item.item_id, category: 'maintenance', record_id: id, task_id: taskId, status: 'pending_review' })
      continue
    }
    const table = 'property_deep_cleaning'
    const photoType = cast(table, 'photo_urls'), afterType = cast(table, 'repair_photo_urls'), attachType = cast(table, 'attachment_urls')
    const taskId = `property_deep_cleaning:${id}`
    const workNo = `DC-${id}`
    // Source task stays NULL: this is technician intake, not a fabricated
    // cleaning-task report. No price, payer or settlement field is written.
    const inserted = (await db.query(`INSERT INTO property_deep_cleaning(
       id,property_id,property_code,occurred_at,status,review_status,assignee_id,worker_name,
       project_desc,details,photo_urls,repair_photo_urls,attachment_urls,repair_notes,work_no,
       source_task_id,client_item_id,created_by,created_by_user_id,submitter_name,eta,
       submitted_at,completed_at,created_at,updated_at)
      VALUES($1,$2,$3,(now() AT TIME ZONE 'Australia/Melbourne')::date,'pending_review','pending',$4,$5,
       $6,$7,$8::${photoType},$9::${afterType},$10::${attachType},$11,$12,NULL,$13,$4,$4,$5,
       (now() AT TIME ZONE 'Australia/Melbourne')::date,now(),now(),now(),now()) RETURNING *`,
    [id, property.id, property.code, worker.id, worker.name, item.area, item.description,
      asMedia(item.before_photo_urls, photoType), asMedia(item.after_photo_urls, afterType), asMedia([], attachType),
      item.note || null, workNo, `worker_deep_clean:${hash([worker.id,input.visit_id,item.item_id].join(':'))}`])).rows[0]
    await db.query(`INSERT INTO work_tasks(
      id,task_kind,source_type,source_id,property_id,title,summary,scheduled_date,assignee_id,status,
      urgency,photo_urls,completion_photo_urls,completion_note,created_by,updated_by,created_at,updated_at)
      VALUES($1,'deep_cleaning','property_deep_cleaning',$2,$3,$4,$5,(now() AT TIME ZONE 'Australia/Melbourne')::date,
      $6,'pending_review','normal',$7::jsonb,$8::jsonb,$9,$6,$6,now(),now())`,
    [taskId, id, property.id, workNo, item.area, worker.id, JSON.stringify(item.before_photo_urls),
      JSON.stringify(item.after_photo_urls), item.note || null])
    const event = await emit({
      taskId: `work_task:${taskId}`, sourceType: 'property_deep_cleaning', sourceRefIds: [id],
      eventType: 'TASK_COMPLETED', changeScope: 'membership', changedFields: ['status', 'assignee_id', 'deep_cleaning_workflow'],
      patch: { status: 'pending_review', assignee_id: worker.id },
      payload: { deep_cleaning_action: 'worker_intake', worker_visit_id: input.visit_id, worker_item_id: item.item_id,
        execution_evidence: { kind: 'executor_completion', is_execution: true, actor_user_id: worker.id } },
      causedByUserId: worker.id, visibilityHints: buildWorkTaskVisibilityHints(inserted),
    }, db)
    if (!event) return error(503, 'worker_deep_clean_event_unavailable')
    output.items.push({ item_id: item.item_id, category: 'deep_cleaning', record_id: id, task_id: taskId, status: 'pending_review' })
  }
  await saveIdempotentStepReceipt(db as any, scope, payloadHash, output)
  return output
}

export const workerDeepCleanIntakeRouter = Router()
const router = workerDeepCleanIntakeRouter
const actorId = (req: any) => String(req.user?.sub || '').trim()
function ready() {
  if (!pgPool || !isMaintenanceRuntimeSchemaReady()) return error(503, 'worker_deep_clean_unavailable')
  assertR5TaskRuntimeSchemaReady()
  return pgPool
}
export async function findWorkerDeepCleanOptions(db: Db, actor: string, q: string, roomOnly = false) {
  await requireWorker(db, actor)
  if (!q.length || q.length > 80) return error(400, 'worker_deep_clean_invalid_search')
  const properties = (await db.query(
    `SELECT p.id::text AS id,p.code FROM properties p WHERE ${activePropertyWhere} AND strpos(lower(p.code),lower($1)) > 0 ORDER BY p.code,p.id LIMIT 20`,
    [q],
  )).rows
  if (roomOnly) return { properties }
  return { properties: await Promise.all(properties.map(async (p: any) => {
    const discovered = await discoverWorkerIssues(db, actor, p.id)
    return { id: p.id, code: p.code, assigned_tasks: discovered.issues, issues_truncated: discovered.truncated }
  })) }
}
router.get('/worker-deep-clean-intake/options', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    if ((req as any).session_unverified) return error(503, 'worker_deep_clean_unavailable')
    return res.json(await findWorkerDeepCleanOptions(ready(), actorId(req), q, req.query.room_only === '1'))
  } catch (e) { return fail(res, e) }
})

router.get('/worker-deep-clean-intake/issues', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    if ((req as any).session_unverified) return error(503, 'worker_deep_clean_unavailable')
    const parsed = propertyId.safeParse(req.query.property_id)
    if (!parsed.success) return error(400, 'worker_deep_clean_invalid_search')
    const db = ready()
    const actor = actorId(req)
    await requireWorker(db, actor)
    const property = await eligibleProperty(db, actor, parsed.data)
    const discovered = await discoverWorkerIssues(db, actor, property.id, true)
    return res.json({ id: property.id, code: property.code, assigned_tasks: discovered.issues, issues_truncated: discovered.truncated })
  } catch (e) { return fail(res, e) }
})

router.post('/worker-deep-clean-intake', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    if ((req as any).session_unverified) return error(503, 'worker_deep_clean_unavailable')
    ready()
    const input = workerDeepCleanVisitSchema.safeParse(req.body)
    if (!input.success) return error(400, 'worker_deep_clean_invalid')
    const response = await pgRunInTransaction(db => submitWorkerDeepCleanVisit(db, actorId(req), input.data))
    return res.status(200).json(response)
  } catch (e) { return fail(res, e) }
})

router.post('/worker-deep-clean-intake/photos', async (req, res, next) => {
  try {
    const db = ready()
    if ((req as any).session_unverified) return error(503, 'worker_deep_clean_unavailable')
    await requireWorker(db, actorId(req))
    if (!hasR2) return error(503, 'worker_deep_clean_photo_unavailable')
    return multipart.single('file')(req, res, (e: any) => {
      if (e) return res.status(e.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'worker_deep_clean_photo_invalid' })
      return next()
    })
  } catch (e) { return fail(res, e) }
}, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const parsed = photoSchema.safeParse(req.body)
  const file = req.file
  if (!parsed.success || !file?.buffer?.length) return res.status(400).json({ code: 'worker_deep_clean_photo_invalid' })
  try {
    const db = ready(), actor = actorId(req)
    const p = parsed.data
    const worker = await requireWorker(db, actor)
    const room = await eligibleProperty(db, actor, p.property_id)
    if (p.origin === 'camera' && (p.captured_by_user_id !== actor || !worker.username || !p.camera_launched_at || !p.camera_returned_at)) {
      return error(422, 'worker_deep_clean_capture_metadata_invalid')
    }
    const evidence = await prepareWorkerPhotoEvidence(file.buffer, {
      origin: p.origin, actorId: actor, actorName: worker.username, label: room.code,
      claimed: p.captured_at, launched: p.camera_launched_at, returned: p.camera_returned_at,
    }).catch(e => {
      if (e instanceof WorkerPhotoEvidenceError) return error(422, `worker_deep_clean_${e.code}`)
      throw e
    })
    const reference = workerDeepCleanPhotoKey(actor, p.property_id, p.visit_id, p.item_id, p.stage, p.media_id)
    const digest = createHash('sha256').update(reference).update(file.buffer)
    // Keep old gallery retries byte-for-byte compatible; provenance is
    // immutable at the same camera media slot and cannot be relabeled.
    if (p.origin === 'camera') digest.update(JSON.stringify(['camera', evidence.embeddedShutterTime, worker.username, room.code]))
    await r2UploadImmutable(reference, evidence.contentType, evidence.buffer, digest.digest('hex'))
    if (p.origin === 'camera') {
      await requireWorker(db, actor)
      await eligibleProperty(db, actor, p.property_id)
    }
    return res.status(201).json({ reference })
  } catch (e) { return fail(res, e) }
})
