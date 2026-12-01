import { Router } from 'express'
import multer from 'multer'
import path from 'path'
import { hasR2, r2GetObjectByKey, r2Upload } from '../r2'
import { requireAnyPerm, userHasAnyPerm } from '../auth'
import { hasPg, pgPool } from '../dbAdapter'
import { syncInternalMaintenanceAutoExpenseWithClient } from './crud'
import crypto from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import { pdfTaskLimiter } from '../lib/pdfTaskLimiter'
import { resizeUploadImage } from '../lib/uploadImageResize'
import { ensurePdfJobsSchema } from '../services/pdfJobsSchema'
import { schedulePdfJobsKick } from '../services/pdfJobsWorker'
import { generateWorkRecordPdf } from '../lib/workRecordPdf'
import { MAINTENANCE_RECORD_PDF_VERSION } from '../lib/maintenanceRecordPdfPhotos'
import { MAINTENANCE_PDF_ARTIFACT_FORMAT, maintenancePdfArtifactCacheVersion, openMaintenancePdfArtifact } from '../lib/maintenanceRecordPdfArtifact'
import { LEGACY_MAINTENANCE_PDF_KIND, MAINTENANCE_PDF_ALLOWED_PERMISSIONS, PRIVATE_MAINTENANCE_PDF_KIND } from '../lib/maintenanceRecordPdfQueue'
import { assertMaintenanceWorkflowSchemaReady, MaintenanceWorkflowSchemaNotReady } from '../lib/maintenanceWorkflowSchema'
import {
  assertMaintenanceRuntimeSchemaReady,
  assertMaintenanceShareLinksSchemaReady,
  isMaintenanceRuntimeSchemaReady,
  MaintenanceRuntimeSchemaNotReady,
} from '../lib/maintenanceRuntimeSchema'
import {
  availableMaintenanceActions,
  MAINTENANCE_WORKFLOW_MANAGE_PERMISSION,
  maintenanceWorkTaskStatus,
  normalizeMaintenanceWorkflowStatus,
  validateMaintenanceWorkflowAction,
  type MaintenanceWorkflowAction,
} from '../lib/maintenanceWorkflow'
import {
  insertMaintenanceWorkflowEvent,
  maintenanceWorkflowSourceType,
  upsertMaintenanceWorkTask,
  type MaintenanceWorkflowDomain,
} from '../lib/maintenanceWorkflowStore'
import {
  assertIdempotentStepReceiptsReady,
  buildIdempotencyPayloadHash,
  IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH,
  IdempotentStepReceiptsNotReady,
  loadIdempotentStepReceipt,
  saveIdempotentStepReceipt,
} from '../lib/idempotentStepReceipts'
import { buildWorkTaskVisibilityHints, emitWorkTaskEvent, type WorkTaskEventType } from '../services/workTaskEvents'

import { maintenanceSelfReportRouter } from './maintenanceSelfReport'

export const router = Router()
router.use(maintenanceSelfReportRouter)
const upload = multer({ storage: multer.memoryStorage() })

function sha256Hex(input: string) {
  return crypto.createHash('sha256').update(input).digest('hex')
}

function randomToken(bytes = 24) {
  const b64 = crypto.randomBytes(bytes).toString('base64')
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function assertMaintenanceRouteSchemaReady(options: { shareLinks?: boolean } = {}) {
  if (!pgPool) throw new MaintenanceRuntimeSchemaNotReady()
  assertMaintenanceRuntimeSchemaReady()
  try {
    await assertMaintenanceWorkflowSchemaReady(pgPool)
  } catch {
    throw new MaintenanceRuntimeSchemaNotReady()
  }
  if (options.shareLinks) await assertMaintenanceShareLinksSchemaReady(pgPool)
}

function sendMaintenanceRuntimeSchemaNotReady(res: any, error: unknown) {
  if (!(error instanceof MaintenanceRuntimeSchemaNotReady)) return false
  res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })
  return true
}

function pdfLimiter(req: any, res: any, next: any) {
  pdfTaskLimiter.acquire().then((release) => {
    let done = false
    const once = () => {
      if (done) return
      done = true
      try { release() } catch {}
    }
    res.on('finish', once)
    res.on('close', once)
    try { res.on('error', once) } catch {}
    next()
  }).catch(() => {
    return res.status(429).json({ message: 'PDF任务繁忙，请稍后重试' })
  })
}

type MaintenanceDomain = MaintenanceWorkflowDomain

export class MaintenanceWorkflowError extends Error {
  constructor(public statusCode: number, public code: string) {
    super(code)
  }
}

function workflowDomain(value: any): MaintenanceDomain | null {
  const domain = String(value || '').trim().toLowerCase()
  return domain === 'internal' || domain === 'external' ? domain : null
}

function workflowTable(domain: MaintenanceDomain): string {
  return domain === 'internal' ? 'property_maintenance' : 'external_maintenance_orders'
}

function workflowSourceType(domain: MaintenanceDomain): string {
  return maintenanceWorkflowSourceType(domain)
}

async function canManageMaintenanceWorkflow(user: any): Promise<boolean> {
  return await userHasAnyPerm(user, [MAINTENANCE_WORKFLOW_MANAGE_PERMISSION])
}

function userId(user: any): string {
  return String(user?.sub || user?.id || '').trim()
}

function userName(user: any): string | null {
  const name = String(user?.username || user?.name || '').trim()
  return name || null
}

function dateOnly(value: any): string | null {
  const raw = String(value || '').trim().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
}

function melbourneDateOnly(value: any): string | null {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Melbourne',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || ''
  const result = `${part('year')}-${part('month')}-${part('day')}`
  return /^\d{4}-\d{2}-\d{2}$/.test(result) ? result : null
}

function completedAtFromWorkflowBody(value: any): string {
  if (value == null || value === '') return new Date().toISOString()
  const day = dateOnly(value)
  if (!day) throw new MaintenanceWorkflowError(400, 'maintenance_invalid_completed_date')
  return `${day}T12:00:00.000Z`
}

function nonEmptyStrings(value: any): string[] {
  const raw = Array.isArray(value) ? value : value == null ? [] : [value]
  return Array.from(new Set(raw.map((item) => String(item || '').trim()).filter(Boolean)))
}

function internalAssignmentRecordPatch(value: any): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const patch: Record<string, any> = {}
  const has = (key: string) => Object.prototype.hasOwnProperty.call(value, key)
  if (has('property_id')) patch.property_id = String(value.property_id || '').trim() || null
  if (has('submitter_name')) patch.submitter_name = String(value.submitter_name || '').trim() || null
  if (has('urgency')) patch.urgency = String(value.urgency || '').trim() || null
  if (has('details')) patch.details = value.details == null ? null : String(value.details)
  if (has('invoice_description_en')) patch.invoice_description_en = value.invoice_description_en == null ? null : String(value.invoice_description_en)
  if (has('photo_urls')) patch.photo_urls = nonEmptyStrings(value.photo_urls)
  return patch
}

function workflowAction(value: any, decision: any): MaintenanceWorkflowAction | null {
  const action = String(value || '').trim().toLowerCase()
  if (action === 'review') {
    const reviewDecision = String(decision || '').trim().toLowerCase()
    if (reviewDecision === 'approved') return 'review_approved'
    if (reviewDecision === 'rejected') return 'review_rejected'
    return null
  }
  return ['assign', 'start', 'submit', 'executor_complete', 'executor_unfinished', 'manager_start', 'manager_complete', 'correct_completion', 'reopen', 'cancel', 'hold'].includes(action)
    ? action as MaintenanceWorkflowAction
    : null
}

async function updateMaintenanceWorkflowRecord(client: any, domain: MaintenanceDomain, id: string, patch: Record<string, any>) {
  const values: any[] = []
  const sets = Object.entries(patch).map(([field, value]) => {
    values.push(value)
    const cast = field === 'completion_photo_urls'
      ? '::jsonb'
      : field === 'photo_urls'
        ? '::text[]'
        : ''
    return `"${field}" = $${values.length}${cast}`
  })
  sets.push('updated_at = now()')
  values.push(id)
  const result = await client.query(
    `UPDATE ${workflowTable(domain)}
        SET ${sets.join(', ')}
      WHERE id = $${values.length}
      RETURNING *`,
    values,
  )
  const row = result?.rows?.[0] || null
  if (!row) throw new MaintenanceWorkflowError(404, 'maintenance_not_found')
  return row
}

function workflowResponse(domain: MaintenanceDomain, row: any, user: any, canManageWorkflow: boolean) {
  const status = normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status)
  const assignedExecutor = !!userId(user) && String(row?.assignee_id || '').trim() === userId(user)
  const recordState = status === 'pending_review'
    ? 'pending_review'
    : status === 'closed'
      ? 'completed'
      : status === 'cancelled'
        ? 'cancelled'
        : null
  const completedAt = row?.completed_at || row?.submitted_at || row?.closed_at || row?.cancelled_at || null
  const workRecordDate = recordState ? melbourneDateOnly(completedAt) : null
  const originalScheduledDate = domain === 'internal' ? dateOnly(row?.eta) : dateOnly(row?.scheduled_date)
  return {
    ok: true,
    domain,
    id: String(row?.id || ''),
    status,
    source_type: workflowSourceType(domain),
    source_id: String(row?.id || ''),
    work_task_id: `${workflowSourceType(domain)}:${String(row?.id || '')}`,
    can_manage_workflow: canManageWorkflow,
    available_actions: availableMaintenanceActions({ status, isManager: canManageWorkflow, isAssignedExecutor: assignedExecutor }),
    ...(recordState && workRecordDate
      ? {
          completed_at: completedAt ? String(completedAt) : null,
          work_record_visible: true,
          work_record_state: recordState,
          work_record_date: workRecordDate,
          original_scheduled_date: originalScheduledDate,
          work_record_read_only: true,
          counts_as_active_task: false,
          ...(recordState === 'cancelled' && String(row?.cancel_reason || '').trim()
            ? { completion_reason: String(row.cancel_reason).trim() }
            : {}),
        }
      : {}),
  }
}

async function maintenanceExecutorCompletionPatch(
  client: any, domain: MaintenanceDomain, id: string, row: any,
  status: ReturnType<typeof normalizeMaintenanceWorkflowStatus>, actorId: string, actorName: string | null,
  completionPhotoUrls: string[], completionNote: string | null,
) {
  let eventFromStatus = status
  const startedAt = row.started_at || new Date().toISOString()
  if (status === 'assigned') {
    await insertMaintenanceWorkflowEvent(client, {
      domain,
      recordId: id,
      eventType: 'started',
      fromStatus: status,
      toStatus: 'in_progress',
      actorUserId: actorId,
      actorName,
      reason: null,
      payload: { implicit: true },
    })
    eventFromStatus = 'in_progress'
  }
  const nextStatus = 'pending_review' as const
  const patch = {
    status: nextStatus,
    started_at: startedAt,
    submitted_at: new Date().toISOString(),
    ...(domain === 'internal' ? { completed_at: new Date().toISOString() } : {}),
    completion_photo_urls: JSON.stringify(completionPhotoUrls),
    ...(domain === 'internal'
      ? { repair_notes: completionNote }
      : { completion_notes: completionNote }),
  }
  return { patch, nextStatus, eventFromStatus, eventType: 'executor_completed' }
}

async function emitMaintenanceWorkflowProjection(
  client: any, domain: MaintenanceDomain, id: string, action: MaintenanceWorkflowAction,
  row: any, updated: any, user: any, canManageWorkflow: boolean, eventType: string, actorId: string,
  batchMetadata: Record<string, unknown> = {}, emit: typeof emitWorkTaskEvent = emitWorkTaskEvent,
) {
  const sourceType = workflowSourceType(domain)
  const projectedStatus = maintenanceWorkTaskStatus(normalizeMaintenanceWorkflowStatus(updated?.status, updated?.review_status))
  const workflowProjection = workflowResponse(domain, updated, user, canManageWorkflow)
  const workRecordVisible = workflowProjection.work_record_visible === true
  const workTaskEventType: WorkTaskEventType = action === 'cancel'
    ? 'TASK_REMOVED'
    : action === 'assign'
      ? 'TASK_ASSIGNMENT_CHANGED'
      : ['executor_complete', 'manager_complete', 'submit'].includes(action)
        ? 'TASK_COMPLETED'
        : 'TASK_UPDATED'
  const visibilityHints = buildWorkTaskVisibilityHints(updated)
  visibilityHints.user_ids = Array.from(new Set([
    ...(Array.isArray(visibilityHints.user_ids) ? visibilityHints.user_ids : []),
    String(row?.assignee_id || '').trim(),
    String(updated?.assignee_id || '').trim(),
  ].filter(Boolean)))
  const event = await emit({
    taskId: `work_task:${sourceType}:${id}`,
    sourceType,
    sourceRefIds: [id],
    eventType: workTaskEventType,
    changeScope: 'list',
    changedFields: [
      'status',
      'source_workflow_status',
      'assignee_id',
      'scheduled_date',
      'completion_photo_urls',
      'completion_note',
      'completed_at',
      'work_record_visible',
      'work_record_state',
      'work_record_date',
      'original_scheduled_date',
      'work_record_read_only',
      'counts_as_active_task',
      'completion_reason',
    ],
    patch: {
      status: projectedStatus,
      source_workflow_status: normalizeMaintenanceWorkflowStatus(updated?.status, updated?.review_status),
      assignee_id: String(updated?.assignee_id || '').trim() || null,
      scheduled_date: domain === 'internal' ? dateOnly(updated?.eta) : dateOnly(updated?.scheduled_date),
      completion_photo_urls: nonEmptyStrings(updated?.completion_photo_urls),
      completion_note: domain === 'internal'
        ? (String(updated?.repair_notes || '').trim() || null)
        : (String(updated?.completion_notes || '').trim() || null),
      completed_at: workRecordVisible ? (workflowProjection.completed_at || null) : null,
      work_record_visible: workRecordVisible,
      work_record_state: workRecordVisible ? workflowProjection.work_record_state : 'active',
      work_record_date: workRecordVisible ? (workflowProjection.work_record_date || null) : null,
      original_scheduled_date: workRecordVisible ? (workflowProjection.original_scheduled_date || null) : null,
      work_record_read_only: workRecordVisible,
      counts_as_active_task: !workRecordVisible,
      completion_reason: workRecordVisible ? (workflowProjection.completion_reason || null) : null,
    },
    payload: {
      maintenance_domain: domain,
      maintenance_action: action,
      maintenance_event_type: eventType,
      ...batchMetadata,
    },
    causedByUserId: actorId || null,
    visibilityHints,
  }, client)
  return { event, workflowProjection }
}

/** Exact-source executor transition inside an existing transaction. Used only by
 * the worker intake after locking the current authorized canonical projection.
 * Unlike the standalone legacy route, this does not reconcile assignments or
 * call manager/finance behavior. */
export async function completeLockedMaintenanceForVisit(
  client: any, row: any, worker: { id: string; name: string }, completionPhotoUrls: string[], note: string | null,
  batchMetadata: Record<string, unknown>, emit: typeof emitWorkTaskEvent = emitWorkTaskEvent,
) {
  const id = String(row?.id || '').trim()
  const status = normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status)
  const action = 'executor_complete' as const
  const validation = validateMaintenanceWorkflowAction({ action, status, isManager: false,
    isAssignedExecutor: !!id && String(row?.assignee_id || '').trim() === worker.id, completionPhotoCount: completionPhotoUrls.length })
  if (!validation.ok) throw new MaintenanceWorkflowError(validation.code === 'maintenance_completion_photo_required' ? 422 : 409, validation.code)
  const transition = await maintenanceExecutorCompletionPatch(client, 'internal', id, row, status, worker.id,
    worker.name, completionPhotoUrls, note)
  const updated = await updateMaintenanceWorkflowRecord(client, 'internal', id, transition.patch)
  await upsertMaintenanceWorkTask(client, 'internal', updated)
  await insertMaintenanceWorkflowEvent(client, {
    domain: 'internal', recordId: id, eventType: transition.eventType,
    fromStatus: transition.eventFromStatus, toStatus: transition.nextStatus,
    actorUserId: worker.id, actorName: worker.name, reason: note,
    payload: { completion_photo_count: completionPhotoUrls.length, ...batchMetadata },
  })
  const result = await emitMaintenanceWorkflowProjection(client, 'internal', id, action, row,
    updated, { sub: worker.id, username: worker.name }, false, transition.eventType, worker.id, batchMetadata, emit)
  if (!result.event) throw new MaintenanceWorkflowError(503, 'maintenance_events_not_ready')
  return updated
}

async function reconcileLegacyInternalMaintenanceAssignee(client: any, row: any, user: any, action: MaintenanceWorkflowAction) {
  if (!['executor_complete', 'executor_unfinished'].includes(action)) return row
  const actorId = userId(user)
  if (!actorId || String(row?.assignee_id || '').trim()) return row

  const status = normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status)
  if (!['pending_assignment', 'assigned', 'in_progress'].includes(status)) return row

  // Historical Task Center assignment changed only the work_tasks projection.
  // Reconcile only an unassigned source record and only for the authenticated
  // projected assignee; never use a name match or override an existing assignee.
  const projectionResult = await client.query(
    `SELECT assignee_id, scheduled_date
       FROM work_tasks
      WHERE source_type=$1 AND source_id=$2
      LIMIT 1`,
    [workflowSourceType('internal'), String(row.id)],
  )
  const projection = projectionResult?.rows?.[0] || null
  if (String(projection?.assignee_id || '').trim() !== actorId) return row

  const fallbackEta = dateOnly(projection?.scheduled_date)
  const updated = await updateMaintenanceWorkflowRecord(client, 'internal', String(row.id), {
    status: 'assigned',
    assignee_id: actorId,
    assigned_at: new Date().toISOString(),
    assigned_by: actorId,
    ...(row?.eta ? {} : fallbackEta ? { eta: fallbackEta } : {}),
  })
  await upsertMaintenanceWorkTask(client, 'internal', updated)
  await insertMaintenanceWorkflowEvent(client, {
    domain: 'internal',
    recordId: String(row.id),
    eventType: 'assignment_reconciled',
    fromStatus: status,
    toStatus: 'assigned',
    actorUserId: actorId,
    actorName: userName(user),
    reason: null,
    payload: { source: 'legacy_work_task_projection' },
  })
  return updated
}

router.post('/upload', requireAnyPerm(['property_maintenance.write','property.write','rbac.manage']), upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'missing file' })
  try {
    if (!hasR2 || !(req.file as any).buffer) {
      return res.status(500).json({ message: 'R2 not configured' })
    }
    const img = await resizeUploadImage({ buffer: (req.file as any).buffer, contentType: req.file.mimetype, originalName: req.file.originalname })
    const ext = img.ext || path.extname(req.file.originalname) || ''
    const key = `maintenance/${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`
    const url = await r2Upload(key, img.contentType || req.file.mimetype || 'application/octet-stream', img.buffer)
    return res.status(201).json({ url })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'upload failed' })
  }
})

router.post('/share-link/:id', requireAnyPerm(['property_maintenance.view','property_maintenance.write','rbac.manage']), async (req, res) => {
  const { id } = req.params as any
  if (!id) return res.status(400).json({ message: 'missing id' })
  try {
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'no database configured' })
    await assertMaintenanceRouteSchemaReady({ shareLinks: true })
    const r0 = await pgPool.query('SELECT id FROM property_maintenance WHERE id=$1 LIMIT 1', [id])
    if (!r0.rowCount) return res.status(404).json({ message: 'not found' })
    const token = randomToken(24)
    const tokenHash = sha256Hex(token)
    const expiresAt = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString()
    await pgPool.query(
      'INSERT INTO maintenance_share_links(token_hash, maintenance_id, expires_at) VALUES ($1,$2,$3)',
      [tokenHash, id, expiresAt]
    )
    return res.json({ token, expires_at: expiresAt })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    return res.status(500).json({ message: e?.message || 'create share link failed' })
  }
})

router.post('/pdf/:id', requireAnyPerm(MAINTENANCE_PDF_ALLOWED_PERMISSIONS), pdfLimiter, async (req, res) => {
  const { id } = req.params as any
  const rid = String(id || '').trim()
  if (!rid) return res.status(400).json({ message: 'missing id' })
  try {
    const showChineseRaw = String((req as any)?.query?.showChinese ?? '').trim().toLowerCase()
    const showChinese = showChineseRaw === '1' || showChineseRaw === 'true' || showChineseRaw === 'yes'
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'no database configured' })
    await assertMaintenanceRouteSchemaReady()
    const built = await generateWorkRecordPdf({ recordId: rid, kind: 'maintenance', showChinese, photosMode: 'full', mediaViewer: (req as any).user })

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${built.filename}"`)
    res.setHeader('Cache-Control', 'no-store, max-age=0')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('X-WorkRecordPdfTemplate', MAINTENANCE_RECORD_PDF_VERSION)
    res.setHeader('X-WorkRecordPdfChinese', showChinese ? '1' : '0')
    return res.status(200).send(built.pdf)
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    const msg = String(e?.message || 'generate pdf failed')
    if (msg === 'not found') return res.status(404).json({ message: 'not found' })
    if (e?.code === 'NO_PHOTOS_TO_RENDER' || e?.code === 'PHOTO_LOAD_INCOMPLETE') {
      return res.status(422).json({ code: e.code, message: msg })
    }
    if (e?.code === 'MAINTENANCE_PHOTO_READ_TEMPORARY') return res.status(503).json({ code: e.code, message: msg })
    if (/timeout/i.test(msg)) return res.status(504).json({ message: 'pdf_generation_timeout' })
    return res.status(500).json({ message: msg || 'generate pdf failed' })
  }
})

router.post('/pdf-jobs/:id', requireAnyPerm(MAINTENANCE_PDF_ALLOWED_PERMISSIONS), async (req, res) => {
  try {
    const rid = String(req.params?.id || '').trim()
    const requester = String((req as any).user?.sub || '').trim()
    if (!requester) return res.status(401).json({ message: 'unauthorized' })
    const body = req.body || {}
    const showChinese = !(body.showChinese === false || body.showChinese === '0' || body.showChinese === 0)
    const qualityMode = String(body.quality_mode || '').trim()
    // Server-owned so an older UI cannot reuse a queued or partial legacy export.
    const templateVersion = maintenancePdfArtifactCacheVersion(MAINTENANCE_RECORD_PDF_VERSION)
    const forceNew = body.forceNew === true || body.forceNew === 1 || body.forceNew === '1'
    if (!rid) return res.status(400).json({ message: 'missing id' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'no database configured' })
    await assertMaintenanceRouteSchemaReady()
    if (!String(process.env.FRONTEND_BASE_URL || '').trim()) return res.status(500).json({ message: 'missing FRONTEND_BASE_URL' })
    if (!hasR2) return res.status(500).json({ message: 'R2 not configured' })
    await ensurePdfJobsSchema()
    const rowCheck = await pgPool.query('SELECT id FROM property_maintenance WHERE id=$1 AND deleted_at IS NULL LIMIT 1', [rid])
    if (!rowCheck.rowCount) return res.status(404).json({ message: 'not found' })
    if (!forceNew) {
      const r0 = await pgPool.query(
        `SELECT id, status
         FROM pdf_jobs
         WHERE kind=$4
           AND params->>'requested_by' = $5
           AND status IN ('queued', 'running', 'success')
           AND (status <> 'running' OR lease_expires_at IS NULL OR lease_expires_at > now())
           AND COALESCE(params->>'record_id', params->>'id') = $1
           AND COALESCE(params->>'showChinese', 'false') = $2
           AND COALESCE(params->>'template_version', '') = $3
         ORDER BY created_at DESC
         LIMIT 1`,
        [rid, showChinese ? 'true' : 'false', templateVersion, PRIVATE_MAINTENANCE_PDF_KIND, requester]
      )
      const existing = r0.rows?.[0] || null
      if (existing?.id) {
        if (String(existing.status || '') === 'queued') schedulePdfJobsKick(1)
        return res.json({ job_id: String(existing.id), status: String(existing.status || 'running'), reused: true })
      }
    }
    const id = uuidv4()
    const params = {
      record_id: rid,
      requested_by: requester,
      showChinese,
      quality_mode: qualityMode || null,
      template_version: templateVersion,
    }
    await pgPool.query(
      `INSERT INTO pdf_jobs(id, kind, status, progress, stage, detail, params, result_files, attempts, max_attempts, next_retry_at, created_at, updated_at)
       VALUES($1,$3,'queued',0,'queued',NULL,$2::jsonb,'[]'::jsonb,0,3,'infinity'::timestamptz,now(),now())`,
      [id, JSON.stringify(params), PRIVATE_MAINTENANCE_PDF_KIND]
    )
    schedulePdfJobsKick(2)
    return res.json({ job_id: id, status: 'queued', reused: false })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    const code = String(e?.code || '')
    if (code === 'MAINTENANCE_PDF_STORAGE_NOT_CONFIGURED') return res.status(503).json({ code, message: e.message })
    if (code === 'PDF_JOBS_SCHEMA_MISSING') return res.status(500).json({ message: 'pdf_jobs table missing (apply migration)' })
    return res.status(500).json({ message: e?.message || 'create job failed' })
  }
})

router.get('/pdf-jobs/:id', requireAnyPerm(MAINTENANCE_PDF_ALLOWED_PERMISSIONS), async (req, res) => {
  try {
    const id = String(req.params?.id || '').trim()
    if (!id) return res.status(400).json({ message: 'missing id' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'no database configured' })
    await ensurePdfJobsSchema()
    const requester = String((req as any).user?.sub || '').trim()
    const r = await pgPool.query(
      `SELECT * FROM pdf_jobs WHERE id=$1
       AND (kind=$2 OR (kind=$3 AND params->>'requested_by'=$4)) LIMIT 1`,
      [id, LEGACY_MAINTENANCE_PDF_KIND, PRIVATE_MAINTENANCE_PDF_KIND, requester],
    )
    const row = r.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not_found' })
    return res.json({
      id: row.id,
      kind: row.kind,
      status: row.status,
      progress: Number(row.progress || 0),
      stage: row.stage || '',
      detail: row.detail || '',
      attempts: Number(row.attempts || 0),
      created_at: row.created_at,
      updated_at: row.updated_at,
      next_retry_at: row.kind === PRIVATE_MAINTENANCE_PDF_KIND ? row.params?.maintenance_due_at || null : row.next_retry_at || null,
      lease_expires_at: row.lease_expires_at || null,
      result_files: row.result_files || [],
      last_error_code: row.last_error_code || null,
      last_error_message: row.last_error_message || null,
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'get job failed' })
  }
})

router.get('/pdf-jobs/:id/download', requireAnyPerm(MAINTENANCE_PDF_ALLOWED_PERMISSIONS), async (req, res) => {
  try {
    const id = String(req.params?.id || '').trim()
    if (!id) return res.status(400).json({ message: 'missing id' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'no database configured' })
    if (!hasR2) return res.status(500).json({ message: 'R2 not configured' })
    await ensurePdfJobsSchema()
    const requester = String((req as any).user?.sub || '').trim()
    const r = await pgPool.query(
      `SELECT id, status, stage, result_files, kind FROM pdf_jobs
       WHERE id=$1 AND (kind=$2 OR (kind=$3 AND params->>'requested_by'=$4
         AND EXISTS(SELECT 1 FROM property_maintenance m WHERE m.id::text=pdf_jobs.params->>'record_id' AND m.deleted_at IS NULL)))
       LIMIT 1`,
      [id, LEGACY_MAINTENANCE_PDF_KIND, PRIVATE_MAINTENANCE_PDF_KIND, requester],
    )
    const row = r.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not_found' })
    if (row.kind === PRIVATE_MAINTENANCE_PDF_KIND) {
      const source = await pgPool.query(
        `SELECT m.property_id, m.source_task_id FROM property_maintenance m
          JOIN pdf_jobs job ON m.id::text=job.params->>'record_id'
         WHERE job.id=$1 AND m.deleted_at IS NULL LIMIT 1`, [id],
      )
      const record = source.rows?.[0]
      const { canViewMzappPropertyFeedback } = await import('./mzapp')
      if (!record || !await canViewMzappPropertyFeedback((req as any).user, record, requester)) {
        return res.status(404).json({ message: 'not_found' })
      }
    }
    if (String(row.status || '') !== 'success' || String(row.stage || '') !== 'done') {
      return res.status(409).json({ message: 'job_not_done', status: row.status || null, stage: row.stage || null })
    }
    const files = Array.isArray(row?.result_files) ? row.result_files : []
    const file = files.find((x: any) => String(x?.kind || '') === 'work_record_pdf') || files[0]
    const key = String(file?.path || '').trim()
    const sealed = file?.storage_format === MAINTENANCE_PDF_ARTIFACT_FORMAT
    if (!key || (row.kind === PRIVATE_MAINTENANCE_PDF_KIND && (!sealed || key !== `pdf-jobs/work-records/maintenance/${id}.bin`))) {
      return res.status(404).json({ message: 'file_not_found' })
    }
    const obj = await r2GetObjectByKey(key)
    if (!obj || !obj.body?.length) return res.status(404).json({ message: 'file_not_found' })
    const filename = String(file?.name || `${id}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_')
    if (!sealed && key.endsWith('.bin')) return res.status(404).json({ message: 'file_not_found' })
    let body = obj.body
    if (sealed) {
      try { body = openMaintenancePdfArtifact(obj.body, id) } catch {
        return res.status(409).json({ message: '该维修 PDF 已无法读取，请重新导出。' })
      }
    }
    res.setHeader('Content-Type', sealed ? 'application/pdf' : obj.contentType || 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Cache-Control', 'private, max-age=0, no-cache')
    return res.status(200).send(body)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'download failed' })
  }
})

router.post('/workflow/external-orders', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const canManageWorkflow = await canManageMaintenanceWorkflow(user)
  if (!canManageWorkflow) return res.status(403).json({ code: 'maintenance_manager_required' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  if (!isMaintenanceRuntimeSchemaReady()) return res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })

  const body = req.body || {}
  const clientName = String(body.client_name || '').trim()
  const siteName = String(body.site_name || '').trim()
  const details = String(body.details || '').trim()
  if (!clientName || !siteName || !details) return res.status(400).json({ code: 'external_maintenance_required_fields' })
  const requestedAt = body.requested_at == null || body.requested_at === '' ? null : dateOnly(body.requested_at)
  const scheduledDate = body.scheduled_date == null || body.scheduled_date === '' ? null : dateOnly(body.scheduled_date)
  if ((body.requested_at != null && body.requested_at !== '' && !requestedAt) || (body.scheduled_date != null && body.scheduled_date !== '' && !scheduledDate)) {
    return res.status(400).json({ code: 'maintenance_invalid_date' })
  }

  try {
    await assertMaintenanceWorkflowSchemaReady(pgPool)
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const id = uuidv4()
      const suppliedOrderNo = String(body.order_no || '').trim()
      const orderNo = suppliedOrderNo || `EXT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${id.slice(0, 8).toUpperCase()}`
      const created = await client.query(
        `INSERT INTO external_maintenance_orders(
           id, order_no, client_name, client_contact_name, client_contact_phone, client_contact_email,
           site_name, site_address, access_notes, external_reference, source_channel,
           requested_at, scheduled_date, area, details, urgency, status, created_by, created_at, updated_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'external_manual',$11::date,$12::date,$13,$14,$15,'pending_assignment',$16,now(),now())
         RETURNING *`,
        [
          id,
          orderNo,
          clientName,
          String(body.client_contact_name || '').trim() || null,
          String(body.client_contact_phone || '').trim() || null,
          String(body.client_contact_email || '').trim() || null,
          siteName,
          String(body.site_address || '').trim() || null,
          String(body.access_notes || '').trim() || null,
          String(body.external_reference || '').trim() || null,
          requestedAt,
          scheduledDate,
          String(body.area || '').trim() || null,
          details,
          String(body.urgency || '').trim() || 'medium',
          userId(user) || null,
        ],
      )
      const row = created?.rows?.[0]
      await upsertMaintenanceWorkTask(client, 'external', row)
      await insertMaintenanceWorkflowEvent(client, {
        domain: 'external',
        recordId: id,
        eventType: 'created',
        fromStatus: '',
        toStatus: 'pending_assignment',
        actorUserId: userId(user),
        actorName: userName(user),
        reason: null,
        payload: { order_no: orderNo },
      })
      await client.query('COMMIT')
      return res.status(201).json(workflowResponse('external', row, user, canManageWorkflow))
    } catch (error) {
      try { await client.query('ROLLBACK') } catch {}
      throw error
    } finally {
      client.release()
    }
  } catch (e: any) {
    if (e instanceof MaintenanceWorkflowSchemaNotReady) return res.status(503).json({ code: 'maintenance_workflow_schema_not_ready' })
    if (e instanceof MaintenanceWorkflowError) return res.status(e.statusCode).json({ code: e.code })
    if (String(e?.code || '') === '23505') return res.status(409).json({ code: 'external_maintenance_order_no_conflict' })
    return res.status(500).json({ message: e?.message || 'external_maintenance_create_failed' })
  }
})

router.post('/workflow/:domain/:id/:action', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const domain = workflowDomain(req.params.domain)
  const id = String(req.params.id || '').trim()
  const action = workflowAction(req.params.action, req.body?.decision)
  if (!domain || !id || !action) return res.status(400).json({ code: 'maintenance_workflow_request_invalid' })
  if (!isMaintenanceRuntimeSchemaReady()) return res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })
  if (domain !== 'internal' && (action === 'manager_start' || action === 'manager_complete' || action === 'correct_completion')) {
    return res.status(409).json({ code: 'maintenance_workflow_action_invalid_for_domain' })
  }

  const body = req.body || {}
  const reason = String(body.reason || body.review_note || body.note || '').trim() || null
  const completionPhotoUrls = nonEmptyStrings(body.completion_photo_urls)
  const actorId = userId(user)
  const operationId = String(body.operation_id || '').trim()
  if (operationId.length > IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH) {
    return res.status(400).json({ code: 'maintenance_operation_id_invalid' })
  }
  const recordPatch = domain === 'internal' && action === 'assign'
    ? internalAssignmentRecordPatch(body.record_patch)
    : {}
  const receiptScope = operationId
    ? {
        scopeType: 'maintenance_workflow_action',
        scopeId: `${domain}:${id}:${actorId}`,
        submitId: operationId,
        stepKey: action,
      }
    : null
  const receiptPayloadHash = receiptScope
      ? buildIdempotencyPayloadHash({
        action,
        assignee_id: String(body.assignee_id || '').trim() || null,
        scheduled_date: body.scheduled_date == null ? null : String(body.scheduled_date || '').trim(),
        record_patch: recordPatch,
        completion_photo_urls: completionPhotoUrls,
        completed_at: body.completed_at == null ? null : String(body.completed_at),
        completion_note: String(body.completion_note || body.note || '').trim() || null,
        reason,
      })
    : ''
  try {
    await assertMaintenanceWorkflowSchemaReady(pgPool)
    if (receiptScope) await assertIdempotentStepReceiptsReady(pgPool)
    const canManageWorkflow = await canManageMaintenanceWorkflow(user)
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const locked = await client.query(`SELECT * FROM ${workflowTable(domain)} WHERE id=$1 FOR UPDATE`, [id])
      let row = locked?.rows?.[0] || null
      if (!row) throw new MaintenanceWorkflowError(404, 'maintenance_not_found')
      if (receiptScope) {
        const receipt = await loadIdempotentStepReceipt(client, receiptScope)
        if (receipt) {
          if (String(receipt.payload_hash || '') !== receiptPayloadHash) {
            throw new MaintenanceWorkflowError(409, 'maintenance_idempotency_conflict')
          }
          await client.query('COMMIT')
          return res.json(receipt.response_json || { ok: true })
        }
      }
      if (domain === 'internal') {
        row = await reconcileLegacyInternalMaintenanceAssignee(client, row, user, action)
      }
      const status = normalizeMaintenanceWorkflowStatus(row.status, row.review_status)
      const assignedExecutor = !!userId(user) && String(row.assignee_id || '').trim() === userId(user)
      const existingCompletionPhotoUrls = nonEmptyStrings(row.completion_photo_urls)
      const legacyCompletionPhotoUrls = existingCompletionPhotoUrls.length ? [] : nonEmptyStrings(row.repair_photo_urls)
      const validation = validateMaintenanceWorkflowAction({
        action,
        status,
        isManager: canManageWorkflow,
        isAssignedExecutor: assignedExecutor,
        completionPhotoCount: action === 'submit' || action === 'executor_complete' || action === 'manager_complete'
          ? completionPhotoUrls.length
          : existingCompletionPhotoUrls.length || legacyCompletionPhotoUrls.length,
        reason,
      })
      if (!validation.ok) {
        const statusCode = validation.code === 'maintenance_completion_photo_required'
          ? 422
          : validation.code.includes('reason_required')
            ? 400
            : validation.code === 'maintenance_transition_invalid'
              ? 409
              : 403
        throw new MaintenanceWorkflowError(statusCode, validation.code)
      }

      const actorName = userName(user)
      let patch: Record<string, any> = {}
      let nextStatus = status
      let eventFromStatus = status
      let eventType: string = action
      let completedByAssigneeId: string | null = null
      let completionCorrection: {
        previousCompletedAt: string | null
        nextCompletedAt: string | null
        previousAssigneeId: string | null
        nextAssigneeId: string | null
        completionPhotosChanged: boolean
        completionNoteChanged: boolean
        accountingDateChanged: boolean
      } | null = null
      if (action === 'assign') {
        const assigneeId = String(body.assignee_id || '').trim()
        if (!assigneeId) throw new MaintenanceWorkflowError(400, 'maintenance_assignee_required')
        const assigneeResult = await client.query('SELECT id FROM users WHERE id::text = $1 LIMIT 1', [assigneeId])
        if (!assigneeResult?.rows?.[0]) throw new MaintenanceWorkflowError(400, 'maintenance_assignee_not_found')
        const scheduledDate = body.scheduled_date === undefined
          ? (domain === 'internal' ? dateOnly(row.eta) : dateOnly(row.scheduled_date))
          : dateOnly(body.scheduled_date)
        if (body.scheduled_date !== undefined && body.scheduled_date !== null && body.scheduled_date !== '' && !scheduledDate) {
          throw new MaintenanceWorkflowError(400, 'maintenance_invalid_date')
        }
        nextStatus = 'assigned'
        patch = {
          status: nextStatus,
          assignee_id: assigneeId,
          assigned_at: new Date().toISOString(),
          assigned_by: actorId || null,
          ...(domain === 'internal' ? { eta: scheduledDate } : { scheduled_date: scheduledDate }),
        }
        eventType = String(row.assignee_id || '').trim() && String(row.assignee_id || '').trim() !== assigneeId ? 'reassigned' : 'assigned'
      } else if (action === 'start') {
        nextStatus = 'in_progress'
        patch = { status: nextStatus, started_at: row.started_at || new Date().toISOString() }
      } else if (action === 'manager_start') {
        nextStatus = 'in_progress'
        patch = { status: nextStatus, started_at: row.started_at || new Date().toISOString() }
        eventType = 'manager_started'
      } else if (action === 'submit') {
        nextStatus = 'pending_review'
        patch = {
          status: nextStatus,
          submitted_at: new Date().toISOString(),
          ...(domain === 'internal' ? { completed_at: new Date().toISOString() } : {}),
          completion_photo_urls: JSON.stringify(completionPhotoUrls),
          ...(domain === 'internal'
            ? { repair_notes: String(body.completion_note || body.note || '').trim() || null }
            : { completion_notes: String(body.completion_note || body.note || '').trim() || null }),
        }
      } else if (action === 'executor_complete') {
        const executor = await maintenanceExecutorCompletionPatch(client, domain, id, row, status, actorId, actorName,
          completionPhotoUrls, String(body.completion_note || body.note || '').trim() || null)
        ;({ patch, nextStatus, eventFromStatus, eventType } = executor)
      } else if (action === 'manager_complete') {
        const completedAt = completedAtFromWorkflowBody(body.completed_at)
        const requestedAssigneeId = String(body.assignee_id || body.actual_repairer_id || '').trim()
        const actualRepairerId = requestedAssigneeId || String(row.assignee_id || '').trim()
        if (!actualRepairerId) throw new MaintenanceWorkflowError(400, 'maintenance_actual_repairer_required')
        if (requestedAssigneeId) {
          const assigneeResult = await client.query('SELECT id FROM users WHERE id::text = $1 LIMIT 1', [requestedAssigneeId])
          if (!assigneeResult?.rows?.[0]) throw new MaintenanceWorkflowError(400, 'maintenance_assignee_not_found')
        }
        completedByAssigneeId = actualRepairerId
        if (status !== 'in_progress') {
          await insertMaintenanceWorkflowEvent(client, {
            domain,
            recordId: id,
            eventType: 'manager_started',
            fromStatus: status,
            toStatus: 'in_progress',
            actorUserId: actorId,
            actorName,
            reason: null,
            payload: { implicit: true },
          })
          eventFromStatus = 'in_progress'
        }
        nextStatus = 'pending_review'
        patch = {
          status: nextStatus,
          started_at: row.started_at || completedAt,
          submitted_at: completedAt,
          completed_at: completedAt,
          completion_photo_urls: JSON.stringify(completionPhotoUrls),
          repair_notes: String(body.completion_note || body.note || '').trim() || null,
          assignee_id: completedByAssigneeId,
        }
        eventType = 'manager_completed'
      } else if (action === 'executor_unfinished') {
        const startedAt = row.started_at || new Date().toISOString()
        if (status === 'assigned') {
          await insertMaintenanceWorkflowEvent(client, {
            domain,
            recordId: id,
            eventType: 'started',
            fromStatus: status,
            toStatus: 'in_progress',
            actorUserId: actorId,
            actorName,
            reason: null,
            payload: { implicit: true },
          })
          eventFromStatus = 'in_progress'
        }
        nextStatus = 'in_progress'
        patch = {
          status: nextStatus,
          started_at: startedAt,
          ...(completionPhotoUrls.length ? { completion_photo_urls: JSON.stringify(completionPhotoUrls) } : {}),
          ...(domain === 'internal'
            ? { repair_notes: String(body.completion_note || body.note || '').trim() || null }
            : { completion_notes: String(body.completion_note || body.note || '').trim() || null }),
          completion_reason: reason,
        }
        eventType = 'executor_unfinished'
      } else if (action === 'review_approved') {
        const completedAt = domain === 'internal' && String(body.completed_at || '').trim()
          ? completedAtFromWorkflowBody(body.completed_at)
          : null
        const requestedAssigneeId = String(body.assignee_id || body.actual_repairer_id || '').trim()
        const actualRepairerId = requestedAssigneeId || String(row.assignee_id || '').trim()
        if (!actualRepairerId) throw new MaintenanceWorkflowError(400, 'maintenance_actual_repairer_required')
        if (requestedAssigneeId) {
          const assigneeResult = await client.query('SELECT id FROM users WHERE id::text = $1 LIMIT 1', [requestedAssigneeId])
          if (!assigneeResult?.rows?.[0]) throw new MaintenanceWorkflowError(400, 'maintenance_assignee_not_found')
        }
        completedByAssigneeId = actualRepairerId
        nextStatus = 'closed'
        patch = {
          status: nextStatus,
          review_status: 'approved',
          reviewed_at: new Date().toISOString(),
          reviewed_by: actorId || null,
          review_note: reason,
          closed_at: new Date().toISOString(),
          closed_by: actorId || null,
          assignee_id: completedByAssigneeId,
          ...(completedAt ? { completed_at: completedAt } : {}),
        }
      } else if (action === 'review_rejected') {
        nextStatus = 'pending_assignment'
        patch = {
          status: nextStatus,
          assignee_id: null,
          assigned_at: null,
          assigned_by: null,
          started_at: null,
          ...(domain === 'internal' ? { eta: null, completed_at: null } : { scheduled_date: null }),
          review_status: 'rejected',
          reviewed_at: new Date().toISOString(),
          reviewed_by: actorId || null,
          review_note: reason,
        }
      } else if (action === 'correct_completion') {
        const hasCompletedAt = Object.prototype.hasOwnProperty.call(body, 'completed_at')
          && String(body.completed_at || '').trim() !== ''
        const hasCompletionPhotos = Object.prototype.hasOwnProperty.call(body, 'completion_photo_urls')
        const hasCompletionNote = Object.prototype.hasOwnProperty.call(body, 'completion_note')
        const requestedAssigneeId = String(body.assignee_id || body.actual_repairer_id || '').trim()
        if (!hasCompletedAt && !hasCompletionPhotos && !hasCompletionNote && !requestedAssigneeId) {
          throw new MaintenanceWorkflowError(400, 'maintenance_completion_correction_empty')
        }

        const nextCompletedAt = hasCompletedAt ? completedAtFromWorkflowBody(body.completed_at) : String(row.completed_at || '').trim() || null
        const nextAssigneeId = requestedAssigneeId || String(row.assignee_id || '').trim() || null
        if (!nextAssigneeId) throw new MaintenanceWorkflowError(400, 'maintenance_actual_repairer_required')
        if (requestedAssigneeId) {
          const assigneeResult = await client.query('SELECT id FROM users WHERE id::text = $1 LIMIT 1', [requestedAssigneeId])
          if (!assigneeResult?.rows?.[0]) throw new MaintenanceWorkflowError(400, 'maintenance_assignee_not_found')
        }

        const currentCompletionPhotoUrls = existingCompletionPhotoUrls.length ? existingCompletionPhotoUrls : legacyCompletionPhotoUrls
        const nextCompletionPhotoUrls = hasCompletionPhotos ? nonEmptyStrings(body.completion_photo_urls) : currentCompletionPhotoUrls
        if (nextCompletionPhotoUrls.length < 1) {
          throw new MaintenanceWorkflowError(422, 'maintenance_completion_photo_required')
        }
        const previousCompletedAt = String(row.completed_at || '').trim() || null
        const previousAssigneeId = String(row.assignee_id || '').trim() || null
        const previousCompletionNote = String(row.repair_notes || '').trim() || null
        const nextCompletionNote = hasCompletionNote ? (String(body.completion_note || '').trim() || null) : previousCompletionNote
        const accountingDateChanged = hasCompletedAt && dateOnly(previousCompletedAt) !== dateOnly(nextCompletedAt)
        const completionPhotosChanged = hasCompletionPhotos
          && JSON.stringify(nextCompletionPhotoUrls) !== JSON.stringify(currentCompletionPhotoUrls)
        const completionNoteChanged = hasCompletionNote && nextCompletionNote !== previousCompletionNote
        const assigneeChanged = nextAssigneeId !== previousAssigneeId
        if (!accountingDateChanged && !completionPhotosChanged && !completionNoteChanged && !assigneeChanged) {
          throw new MaintenanceWorkflowError(400, 'maintenance_completion_correction_no_change')
        }

        patch = {
          ...(hasCompletedAt ? { completed_at: nextCompletedAt } : {}),
          ...(requestedAssigneeId ? { assignee_id: nextAssigneeId } : {}),
          ...(hasCompletionPhotos ? { completion_photo_urls: JSON.stringify(nextCompletionPhotoUrls) } : {}),
          ...(hasCompletionNote ? { repair_notes: nextCompletionNote } : {}),
        }
        completedByAssigneeId = nextAssigneeId
        completionCorrection = {
          previousCompletedAt,
          nextCompletedAt,
          previousAssigneeId,
          nextAssigneeId,
          completionPhotosChanged,
          completionNoteChanged,
          accountingDateChanged,
        }
        eventType = 'completion_corrected'
      } else if (action === 'reopen') {
        nextStatus = 'in_progress'
        patch = {
          status: nextStatus,
          review_status: 'reopened',
          reopened_at: new Date().toISOString(),
          reopened_by: actorId || null,
          reopen_reason: reason,
          closed_at: null,
          closed_by: null,
        }
      } else if (action === 'cancel') {
        nextStatus = 'cancelled'
        patch = {
          status: nextStatus,
          cancelled_at: new Date().toISOString(),
          cancelled_by: actorId || null,
          cancel_reason: reason,
        }
      }

      const updated = await updateMaintenanceWorkflowRecord(client, domain, id, { ...recordPatch, ...patch })
      const autoExpenseSync = domain === 'internal' && (action === 'review_approved' || completionCorrection?.accountingDateChanged === true)
        ? await syncInternalMaintenanceAutoExpenseWithClient(client, updated)
        : null
      if (action === 'correct_completion' && completionCorrection?.accountingDateChanged && autoExpenseSync?.error === 'manual_override') {
        throw new MaintenanceWorkflowError(409, 'maintenance_auto_expense_manual_override')
      }
      if (String(updated?.pay_method || '').trim().toLowerCase() === 'landlord_pay'
        && autoExpenseSync?.error
        && autoExpenseSync.error !== 'manual_override') {
        throw new MaintenanceWorkflowError(422, `maintenance_auto_expense_${autoExpenseSync.error}`)
      }
      await upsertMaintenanceWorkTask(client, domain, updated)
      await insertMaintenanceWorkflowEvent(client, {
        domain,
        recordId: id,
        eventType,
        fromStatus: eventFromStatus,
        toStatus: nextStatus,
        actorUserId: actorId,
        actorName,
        reason,
        payload: action === 'assign'
          ? { assignee_id: updated.assignee_id || null, updated_fields: Object.keys(recordPatch) }
          : action === 'review_rejected'
            ? {
                previous_assignee_id: String(row.assignee_id || '').trim() || null,
                previous_scheduled_date: domain === 'internal' ? row.eta || null : row.scheduled_date || null,
                previous_completed_at: domain === 'internal' ? row.completed_at || null : null,
                previous_completion_photo_count: nonEmptyStrings(row.completion_photo_urls).length,
              }
          : action === 'correct_completion' && completionCorrection
            ? {
                previous_completed_at: completionCorrection.previousCompletedAt,
                completed_at: updated.completed_at || completionCorrection.nextCompletedAt,
                previous_assignee_id: completionCorrection.previousAssigneeId,
                actual_repairer_id: updated.assignee_id || completionCorrection.nextAssigneeId,
                completion_photos_changed: completionCorrection.completionPhotosChanged,
                completion_note_changed: completionCorrection.completionNoteChanged,
                accounting_date_changed: completionCorrection.accountingDateChanged,
              }
          : {
              completion_photo_count: completionPhotoUrls.length,
              ...(completedByAssigneeId ? { actual_repairer_id: completedByAssigneeId } : {}),
            },
      })
      const { workflowProjection } = await emitMaintenanceWorkflowProjection(client, domain, id, action,
        row, updated, user, canManageWorkflow, eventType, actorId)
      const response = {
        ...workflowProjection,
        ...(autoExpenseSync ? { auto_expense_sync: autoExpenseSync } : {}),
      }
      if (receiptScope) await saveIdempotentStepReceipt(client, receiptScope, receiptPayloadHash, response)
      await client.query('COMMIT')
      return res.json(response)
    } catch (error) {
      try { await client.query('ROLLBACK') } catch {}
      throw error
    } finally {
      client.release()
    }
  } catch (e: any) {
    if (e instanceof MaintenanceWorkflowSchemaNotReady) return res.status(503).json({ code: 'maintenance_workflow_schema_not_ready' })
    if (e instanceof MaintenanceWorkflowError) return res.status(e.statusCode).json({ code: e.code })
    if (e instanceof IdempotentStepReceiptsNotReady) return res.status(503).json({ code: e.message })
    return res.status(500).json({ message: e?.message || 'maintenance_workflow_action_failed' })
  }
})

export default router
