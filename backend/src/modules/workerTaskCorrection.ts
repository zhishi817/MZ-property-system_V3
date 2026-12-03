import { createHash, randomUUID } from 'crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { prepareWorkerPhotoEvidence, WorkerPhotoEvidenceError } from '../lib/workerPhotoEvidence'
import { isMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { normalizeMaintenanceWorkflowStatus } from '../lib/maintenanceWorkflow'
import { insertMaintenanceWorkflowEvent } from '../lib/maintenanceWorkflowStore'
import { enrichPropertyFeedbackLocks } from '../lib/propertyFeedbackPolicy'
import {
  canWorkerCorrectMaintenance,
  correctionHasProjects,
  correctionPhotoUrls,
  isNewWorkerCorrectionMediaKey,
  workerCorrectionMediaId,
  workerCorrectionMediaKey,
  workerCorrectionRevision,
} from '../lib/workerTaskCorrection'
import { hasR2, r2ExistsByKey, r2UploadImmutable } from '../r2'

export const workerTaskCorrectionRouter = Router()
const router = workerTaskCorrectionRouter
const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 7, fieldSize: 320 } })
const refs = z.array(z.string().trim().min(1).max(2400)).max(16)
const correction = z.object({
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  description: z.string().trim().min(1).max(2500).optional(),
  note: z.string().trim().max(2500).optional(),
  before_photo_urls: refs.optional(),
  after_photo_urls: refs.optional(),
}).strict().refine((value) => Object.keys(value).length > 1)
const photo = z.object({
  stage: z.enum(['before', 'after']),
  origin: z.enum(['camera', 'gallery']),
  media_id: z.string().regex(workerCorrectionMediaId),
  captured_at: z.string().max(80).optional(),
  camera_launched_at: z.string().max(80).optional(),
  camera_returned_at: z.string().max(80).optional(),
  captured_by_user_id: z.string().max(320).optional(),
}).strict()

type User = { sub?: string; username?: string; roles?: string[]; role?: string }
type Db = { query: (sql: string, params?: any[]) => Promise<any> }
const text = (value: unknown) => String(value ?? '').trim()
const actor = (user: User) => text(user?.sub)
const isWorker = (user: User) => !!actor(user) && [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].includes('maintenance_staff')

class WorkerCorrectionError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
function requireWorker(user: User, id: string) {
  if (!actor(user)) throw new WorkerCorrectionError(401, 'unauthorized')
  if (!isWorker(user) || !id || id.length > 240) throw new WorkerCorrectionError(404, 'worker_correction_not_available')
  if (!pgPool || !isMaintenanceRuntimeSchemaReady()) throw new WorkerCorrectionError(503, 'worker_correction_unavailable')
}
function respondError(res: any, error: any) {
  if (error instanceof WorkerCorrectionError) return res.status(error.status).json({ code: error.code })
  return res.status(503).json({ code: 'worker_correction_unavailable' })
}

export async function loadWorkerMaintenanceCorrection(db: Db, taskId: string, userId: string, lock: boolean) {
  // Source first and projection second, matching the maintenance review and
  // financial-source lock order. A notification/history ID is not authorization.
  const index = (await db.query(
    `SELECT source_type, source_id FROM work_tasks
      WHERE id::text = $1 AND source_type = 'property_maintenance' LIMIT 1`, [taskId],
  )).rows[0]
  if (!index) return null
  const row = (await db.query(
    `SELECT * FROM property_maintenance WHERE id::text = $1 AND deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`,
    [index.source_id],
  )).rows[0]
  if (!row || !row.property_id || !row.submitted_at) return null
  const task = (await db.query(
    `SELECT * FROM work_tasks WHERE id::text = $1 AND source_type = 'property_maintenance'
       AND source_id::text = $2 AND property_id::text = $3 ${lock ? 'FOR UPDATE' : ''}`,
    [taskId, index.source_id, row.property_id],
  )).rows[0]
  if (!task) return null
  const evidence = (await db.query(
    `SELECT event_type, actor_user_id, payload->>'previous_assignee_id' AS previous_assignee_id
       FROM maintenance_workflow_events
      WHERE maintenance_domain = 'internal' AND record_id::text = $1
        AND event_type IN ('executor_completed', 'submitted', 'review_rejected', 'review_approved',
                           'manager_completed', 'assigned', 'reassigned', 'reopen', 'cancel', 'completion_corrected')
      ORDER BY created_at DESC, id DESC LIMIT 2`, [row.id],
  )).rows
  const last = evidence[0]
  const pending = normalizeMaintenanceWorkflowStatus(row.status, row.review_status) === 'pending_review'
  const event = pending ? last : evidence[1]
  const submittingWorker = ['executor_completed', 'submitted'].includes(text(event?.event_type)) ? text(event?.actor_user_id) : ''
  if (!pending && text(last?.previous_assignee_id) !== userId) return null
  // A pending row with no exact worker submission event is legacy or
  // manager-completed and must not get self-edit authority.
  if (!canWorkerCorrectMaintenance({
    actorId: userId, actorWhoSubmitted: submittingWorker, taskAssigneeId: task.assignee_id,
    recordAssigneeId: row.assignee_id, status: row.status, reviewStatus: row.review_status,
    lastWorkflowType: last?.event_type, projectItems: row.project_items, expenseLocked: false,
    terminalEvidence: !!(row.closed_at || row.cancelled_at),
  })) return null
  const guarded = await enrichPropertyFeedbackLocks(db, 'maintenance', row)
  if (guarded.feedback_has_expense) return null
  const view = {
    revision: workerCorrectionRevision(row, task),
    description: text(row.details),
    note: text(row.repair_notes),
    before_photo_urls: correctionPhotoUrls(row.photo_urls),
    after_photo_urls: [...new Set([...correctionPhotoUrls(row.completion_photo_urls), ...correctionPhotoUrls(row.repair_photo_urls)])],
  }
  return { row, task, view }
}

export async function loadWorkerDeepCleanCorrection(db: Db, taskId: string, userId: string, lock: boolean) {
  if (!userId || !taskId.startsWith('property_deep_cleaning:')) return null
  const index = (await db.query(`SELECT source_id FROM work_tasks
    WHERE id::text = $1 AND source_type='property_deep_cleaning' LIMIT 1`, [taskId])).rows[0]
  if (!index || taskId !== `property_deep_cleaning:${index.source_id}`) return null
  // Source-first ordering matches the native workflow review and expense locks.
  const row = (await db.query(`SELECT * FROM property_deep_cleaning
    WHERE id::text=$1 AND deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [index.source_id])).rows[0]
  if (!row || !row.property_id || !row.submitted_at || !row.completed_at || row.source_task_id
    || row.reviewed_at || row.reviewed_by || row.status !== 'pending_review' || row.review_status !== 'pending'
    || text(row.assignee_id) !== userId || text(row.created_by_user_id) !== userId
    || !/^worker_deep_clean:[0-9a-f]{64}$/.test(text(row.client_item_id))
    || correctionHasProjects(row.project_items)) return null
  const task = (await db.query(`SELECT * FROM work_tasks WHERE id::text=$1 AND source_type='property_deep_cleaning'
    AND source_id::text=$2 AND property_id::text=$3 ${lock ? 'FOR UPDATE' : ''}`,
  [taskId, index.source_id, row.property_id])).rows[0]
  if (!task || task.status !== 'pending_review' || text(task.assignee_id) !== userId || text(task.created_by) !== userId) return null
  const event = (await db.query(`SELECT event_type, caused_by_user_id, payload
      FROM work_task_events WHERE task_id=$1 AND source_type='property_deep_cleaning' AND $2 = ANY(source_ref_ids)
        AND (payload ? 'deep_cleaning_action' OR event_type IN ('TASK_COMPLETED','TASK_ASSIGNMENT_CHANGED','TASK_REMOVED')
             OR changed_fields && ARRAY['status','assignee_id']::text[])
      ORDER BY sequence_no DESC LIMIT 1`, [`work_task:${taskId}`, index.source_id])).rows[0]
  const visitId = text(event?.payload?.worker_visit_id)
  const itemId = text(event?.payload?.worker_item_id)
  if (!event || event.event_type !== 'TASK_COMPLETED'
    || text(event.caused_by_user_id) !== userId || event.payload?.deep_cleaning_action !== 'worker_intake'
    || !workerCorrectionMediaId.test(visitId) || !workerCorrectionMediaId.test(itemId)
    || row.client_item_id !== `worker_deep_clean:${createHash('sha256').update([userId, visitId, itemId].join(':')).digest('hex')}`
    || event.payload?.execution_evidence?.is_execution !== true || text(event.payload?.execution_evidence?.actor_user_id) !== userId
    || event.payload?.patch?.status !== 'pending_review'
    || text(event.payload?.patch?.assignee_id) !== userId) return null
  if ((await enrichPropertyFeedbackLocks(db, 'deep_cleaning', row)).feedback_has_expense) return null
  return {
    row, task, view: {
      revision: workerCorrectionRevision(row, task), description: text(row.details), note: text(row.repair_notes),
      before_photo_urls: correctionPhotoUrls(row.photo_urls), after_photo_urls: correctionPhotoUrls(row.repair_photo_urls),
    },
  }
}

const loadWorkerCorrection = (db: Db, id: string, userId: string, lock: boolean) => id.startsWith('property_deep_cleaning:')
  ? loadWorkerDeepCleanCorrection(db, id, userId, lock)
  : loadWorkerMaintenanceCorrection(db, id, userId, lock)

router.get('/work-tasks/:id/worker-correction', async (req, res) => {
  const user = (req as any).user as User
  const id = text(req.params.id)
  try {
    if ((req as any).session_unverified) throw new WorkerCorrectionError(503, 'worker_correction_unavailable')
    requireWorker(user, id)
    const current = await loadWorkerCorrection(pgPool!, id, actor(user), false)
    if (!current) return res.status(404).json({ code: 'worker_correction_not_available' })
    res.setHeader('Cache-Control', 'private, no-store')
    return res.json(current.view)
  } catch (error) { return respondError(res, error) }
})

export async function saveWorkerMaintenanceCorrection(
  db: Db, id: string, user: User, input: z.infer<typeof correction>,
  exists: typeof r2ExistsByKey = r2ExistsByKey,
) {
  if (!isWorker(user)) throw new WorkerCorrectionError(404, 'worker_correction_not_available')
  const current = await loadWorkerCorrection(db, id, actor(user), true)
  if (!current) throw new WorkerCorrectionError(404, 'worker_correction_not_available')
  if (current.view.revision !== input.revision) throw new WorkerCorrectionError(409, 'worker_correction_stale')
  const before = input.before_photo_urls ? correctionPhotoUrls(input.before_photo_urls) : current.view.before_photo_urls
  const after = input.after_photo_urls ? correctionPhotoUrls(input.after_photo_urls) : current.view.after_photo_urls
  if (input.after_photo_urls && !after.length) throw new WorkerCorrectionError(422, 'maintenance_completion_photo_required')
  // Retained legacy references are allowed in their current stage only.
  // New references must first exist in this worker/task/stage upload space.
  for (const [stage, values, previous] of [
    ['before', before, current.view.before_photo_urls], ['after', after, current.view.after_photo_urls],
  ] as const) {
    for (const value of values.filter((key) => !previous.includes(key))) {
      if (!isNewWorkerCorrectionMediaKey({ value, taskId: id, actorId: actor(user), stage })) {
        throw new WorkerCorrectionError(422, 'worker_correction_photo_scope')
      }
      const stored = await exists(value)
      if (stored !== 'exists') throw new WorkerCorrectionError(stored === 'not_found' ? 422 : 503, 'worker_correction_photo_unavailable')
    }
  }
  const description = input.description ?? current.view.description
  const note = input.note ?? current.view.note
  const changed = [
    ...(description !== current.view.description ? ['description'] : []),
    ...(note !== current.view.note ? ['note'] : []),
    ...(JSON.stringify(before) !== JSON.stringify(current.view.before_photo_urls) ? ['before_photos'] : []),
    ...(JSON.stringify(after) !== JSON.stringify(current.view.after_photo_urls) ? ['after_photos'] : []),
  ]
  if (!changed.length) return current.view
  const deepClean = id.startsWith('property_deep_cleaning:')
  if (deepClean && input.before_photo_urls && !before.length) throw new WorkerCorrectionError(422, 'worker_correction_before_photo_required')
  const source = (await db.query(deepClean
    ? `UPDATE property_deep_cleaning AS d SET details=$2, repair_notes=NULLIF($3, ''),
              photo_urls = CASE WHEN $6 THEN
                (jsonb_populate_record(NULL::property_deep_cleaning, jsonb_build_object('photo_urls', to_jsonb($4::text[])))).photo_urls
                ELSE d.photo_urls END,
              repair_photo_urls = CASE WHEN $7 THEN
                (jsonb_populate_record(NULL::property_deep_cleaning, jsonb_build_object('repair_photo_urls', $5::jsonb))).repair_photo_urls
                ELSE d.repair_photo_urls END,
              updated_at = now()
           WHERE d.id::text=$1 RETURNING d.*`
    :
    `UPDATE property_maintenance AS m SET details = $2, repair_notes = NULLIF($3, ''),
              photo_urls = CASE WHEN $6 THEN $4::text[] ELSE m.photo_urls END,
              repair_photo_urls = CASE WHEN $7 THEN
                (jsonb_populate_record(NULL::property_maintenance, jsonb_build_object('repair_photo_urls', $5::jsonb))).repair_photo_urls
                ELSE m.repair_photo_urls END,
              completion_photo_urls = CASE WHEN $7 THEN $5::jsonb ELSE m.completion_photo_urls END,
              updated_at = now()
      WHERE m.id::text = $1 RETURNING m.*`,
    [current.row.id, description, note, before, JSON.stringify(after), changed.includes('before_photos'), changed.includes('after_photos')],
  )).rows[0]
  const work = (await db.query(
    `UPDATE work_tasks SET summary = CASE WHEN $6 THEN $2 ELSE summary END,
           completion_note = CASE WHEN $7 THEN NULLIF($3, '') ELSE completion_note END,
           photo_urls = CASE WHEN $8 THEN $4::jsonb ELSE photo_urls END,
           completion_photo_urls = CASE WHEN $9 THEN $5::jsonb ELSE completion_photo_urls END,
           updated_by = $10, updated_at = now() WHERE id::text = $1 RETURNING *`,
    [id, description, note, JSON.stringify(before), JSON.stringify(after), !deepClean && changed.includes('description'),
      changed.includes('note'), changed.includes('before_photos'), changed.includes('after_photos'), actor(user)],
  )).rows[0]
  if (deepClean) {
    await db.query(`INSERT INTO audit_logs (id, entity, entity_id, action, actor_id, before_json, after_json, created_at)
      VALUES ($1, 'property_deep_cleaning', $2, 'worker_record_corrected', $3, '{}'::jsonb, $4::jsonb, now())`,
    [randomUUID(), current.row.id, actor(user), JSON.stringify({ changed_fields: changed })])
    return { revision: workerCorrectionRevision(source, work), description, note, before_photo_urls: before, after_photo_urls: after }
  }
  const status = normalizeMaintenanceWorkflowStatus(current.row.status, current.row.review_status)
  await insertMaintenanceWorkflowEvent(db, {
    domain: 'internal', recordId: text(current.row.id), eventType: 'worker_record_corrected',
    fromStatus: status, toStatus: status, actorUserId: actor(user), actorName: text(user.username) || null,
    reason: null, payload: { changed_fields: changed },
  })
  return { revision: workerCorrectionRevision(source, work), description, note, before_photo_urls: before, after_photo_urls: after }
}

router.patch('/work-tasks/:id/worker-correction', async (req, res) => {
  const user = (req as any).user as User
  const id = text(req.params.id)
  try {
    if ((req as any).session_unverified) throw new WorkerCorrectionError(503, 'worker_correction_unavailable')
    requireWorker(user, id)
    const parsed = correction.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ code: 'worker_correction_invalid' })
    const input = parsed.data
    const view = await pgRunInTransaction((db: Db) => saveWorkerMaintenanceCorrection(db, id, user, input))
    if (!view) return res.status(503).json({ code: 'worker_correction_unavailable' })
    res.setHeader('Cache-Control', 'private, no-store')
    return res.json(view)
  } catch (error) { return respondError(res, error) }
})

router.post('/work-tasks/:id/worker-correction/photos', (req, res, next) => {
  try {
    if ((req as any).session_unverified) throw new WorkerCorrectionError(503, 'worker_correction_unavailable')
    requireWorker((req as any).user, text(req.params.id))
    if (!hasR2) throw new WorkerCorrectionError(503, 'worker_correction_photo_unavailable')
    return multipart.single('file')(req, res, (error: any) => {
      if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'worker_correction_photo_invalid' })
      return next()
    })
  } catch (error) { return respondError(res, error) }
}, async (req, res) => {
  const user = (req as any).user as User
  const taskId = text(req.params.id)
  const input = photo.safeParse(req.body)
  if (!input.success || !req.file?.buffer?.length) return res.status(400).json({ code: 'worker_correction_photo_invalid' })
  try {
    const current = await loadWorkerCorrection(pgPool!, taskId, actor(user), false)
    if (!current) throw new WorkerCorrectionError(404, 'worker_correction_not_available')
    const { origin, stage, media_id } = input.data
    if (origin === 'camera' && (input.data.captured_by_user_id !== actor(user) || !text(user.username))) {
      throw new WorkerCorrectionError(422, 'worker_correction_capture_metadata_invalid')
    }
    const { buffer, contentType, embeddedShutterTime } = await prepareWorkerPhotoEvidence(req.file.buffer, {
      origin, actorId: actor(user), actorName: user.username,
      label: taskId.startsWith('property_deep_cleaning:') ? '深度清洁' : '维修',
      claimed: input.data.captured_at, launched: input.data.camera_launched_at, returned: input.data.camera_returned_at,
    }).catch(error => {
      if (error instanceof WorkerPhotoEvidenceError) throw new WorkerCorrectionError(422, `worker_correction_${error.code}`)
      throw error
    })
    const reference = workerCorrectionMediaKey(taskId, actor(user), stage, origin, media_id)
    const fingerprint = createHash('sha256').update(req.file.buffer).update(JSON.stringify([reference, embeddedShutterTime, user.username])).digest('hex')
    await r2UploadImmutable(reference, contentType, buffer, fingerprint)
    return res.status(201).json({ reference })
  } catch (error) { return respondError(res, error) }
})
