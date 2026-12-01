import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { isFieldSelfWorkPhoto, loadFieldWorkSelfReporter } from '../lib/fieldWorkSelfReport'
import { assertMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { assertMaintenanceWorkflowSchemaReady } from '../lib/maintenanceWorkflowSchema'
import { insertMaintenanceWorkflowEvent, upsertMaintenanceWorkTask } from '../lib/maintenanceWorkflowStore'
import { normalizeMaintenanceWorkflowStatus } from '../lib/maintenanceWorkflow'
import {
  assertIdempotentStepReceiptsReady, buildCanonicalIdempotencyPayloadHash,
  loadIdempotentStepReceipt, saveIdempotentStepReceipt,
} from '../lib/idempotentStepReceipts'
import { buildWorkTaskVisibilityHints, emitWorkTaskEvent } from '../services/workTaskEvents'

export const maintenanceSelfReportRouter = Router()

const identifier = z.string().trim().regex(/^[a-zA-Z0-9_:-]{1,240}$/)
const scope = z.object({
  property_id: identifier,
  source_task_id: identifier,
  existing_record_id: identifier.optional(),
})
const photo = z.string().trim().min(1).max(700)
const submission = scope.extend({
  operation_id: z.string().trim().regex(/^[a-zA-Z0-9_-]{8,120}$/),
  area: z.string().trim().max(120).optional(),
  detail: z.string().trim().max(4000).optional(),
  before_photo_urls: z.array(photo).max(30).default([]),
  completion_photo_urls: z.array(photo).min(1).max(30),
  completion_note: z.string().trim().max(4000).nullable().optional(),
}).strict().refine((p) => !!p.existing_record_id || !!(p.area && p.detail))

class SelfReportError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
function reject(status: number, code: string): never { throw new SelfReportError(status, code) }

function accessFailed(res: any, error: any) {
  if (error instanceof SelfReportError) return res.status(error.status).json({ code: error.code })
  if (/not_ready|unavailable/.test(String(error?.message)) || ['42P01', '42703'].includes(String(error?.code))) {
    return res.status(503).json({ code: 'maintenance_self_report_unavailable' })
  }
  return res.status(500).json({ code: 'maintenance_self_report_failed' })
}

function activeRecordStatus(row: any) {
  return ['pending_assignment', 'assigned', 'in_progress'].includes(normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status))
}

async function findExisting(client: any, propertyId: string, id: string, lock = false) {
  return (await client.query(
    `SELECT * FROM property_maintenance WHERE property_id::text=$1 AND id::text=$2 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [propertyId, id],
  )).rows?.[0]
}

export function canSelfCompleteMaintenanceRecord(row: any, actorId: string, sourceTaskId: string) {
  if (!row || !actorId || !activeRecordStatus(row)) return false
  const assignee = String(row.assignee_id || '').trim()
  if (assignee) return assignee === actorId
  // An unassigned report can be completed without taking another person's
  // work only when it is the actor's original report in this exact visit.
  return String(row.created_by_user_id || '') === actorId
    && String(row.source_task_id || '') === sourceTaskId
}

function referenceArray(value: any): string[] {
  if (Array.isArray(value)) return value.filter((entry) => typeof entry === 'string')
  if (typeof value !== 'string') return []
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [] } catch { return [] }
}

async function beforePhotoStorageType(client: any): Promise<'text[]' | 'jsonb'> {
  const row = (await client.query(
    "SELECT data_type,udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='property_maintenance' AND column_name='photo_urls'",
  )).rows?.[0]
  if (row?.udt_name === '_text') return 'text[]'
  if (row?.data_type === 'jsonb') return 'jsonb'
  return reject(503, 'maintenance_self_report_unavailable')
}
function asStorage(photos: string[], type: 'text[]' | 'jsonb') {
  return type === 'text[]' ? photos : JSON.stringify(photos)
}

maintenanceSelfReportRouter.get('/workflow/internal/self-record-access', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if ((req as any).session_unverified) return res.status(503).json({ code: 'maintenance_self_report_unavailable' })
  const user = (req as any).user
  if (!user) return res.status(401).json({ code: 'unauthorized' })
  const parsed = scope.strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ code: 'maintenance_self_report_invalid' })
  if (!pgPool) return res.status(503).json({ code: 'maintenance_self_report_unavailable' })
  try {
    const { property_id, source_task_id, existing_record_id } = parsed.data
    const actor = await loadFieldWorkSelfReporter(pgPool, user, property_id, source_task_id)
    if (!actor) return reject(403, 'maintenance_self_report_source_forbidden')
    const selected = existing_record_id ? await findExisting(pgPool, property_id, existing_record_id) : null
    if (existing_record_id && !canSelfCompleteMaintenanceRecord(selected, actor.id, actor.sourceTaskId)) {
      return reject(403, 'maintenance_self_report_record_forbidden')
    }
    const eligible = selected ? [selected] : (await pgPool.query(
      `SELECT id::text, area, left(details, 1400) AS details, assignee_id, created_by_user_id,
              source_task_id, status, review_status
         FROM property_maintenance
        WHERE property_id::text=$1 AND deleted_at IS NULL
          AND (assignee_id::text=$2 OR (nullif(btrim(assignee_id::text),'') IS NULL
            AND created_by_user_id::text=$2 AND source_task_id::text=$3))
          AND lower(coalesce(status,'')) NOT IN ('closed','completed','done','ready','cancelled','canceled','pending_review','review_pending','awaiting_review')
          AND lower(coalesce(review_status,'')) NOT IN ('approved','closed')
        ORDER BY updated_at DESC NULLS LAST, id LIMIT 30`,
      [property_id, actor.id, actor.sourceTaskId],
    )).rows || []
    const existing = eligible.filter((row:any) => canSelfCompleteMaintenanceRecord(row, actor.id, actor.sourceTaskId))
      .map((row:any) => ({ id: String(row.id), area: String(row.area || '').slice(0,120), detail: String(row.details || '').slice(0,1400) }))
    return res.json({ can_record_completion: true, existing })
  } catch (error) { return accessFailed(res, error) }
})

maintenanceSelfReportRouter.post('/workflow/internal/self-record', async (req, res) => {
  if ((req as any).session_unverified) return res.status(503).json({ code: 'maintenance_self_report_unavailable' })
  const user = (req as any).user
  if (!user) return res.status(401).json({ code: 'unauthorized' })
  const parsed = submission.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ code: 'maintenance_self_report_invalid' })
  if (!pgPool) return res.status(503).json({ code: 'maintenance_self_report_unavailable' })
  const input = parsed.data
  const actorId = String(user.sub || '').trim()
  if (!actorId) return res.status(401).json({ code: 'unauthorized' })
  try {
    assertMaintenanceRuntimeSchemaReady()
    await assertMaintenanceWorkflowSchemaReady(pgPool)
    const result = await pgRunInTransaction(async (client) => {
      await assertIdempotentStepReceiptsReady(client)
      const receiptScope = { scopeType: 'maintenance_self_report', scopeId: actorId, submitId: input.operation_id, stepKey: 'submit' }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [receiptScope.scopeType, actorId + ':' + input.operation_id])
      const payloadHash = buildCanonicalIdempotencyPayloadHash(input)
      const previous = await loadIdempotentStepReceipt(client, receiptScope)
      if (previous) {
        if (previous.payload_hash !== payloadHash) return reject(409, 'maintenance_self_report_conflict')
        const saved = typeof previous.response_json === 'string' ? JSON.parse(previous.response_json) : previous.response_json
        return { created: false, saved }
      }
      const actor = await loadFieldWorkSelfReporter(client, user, input.property_id, input.source_task_id)
      if (!actor || actor.id !== actorId) return reject(403, 'maintenance_self_report_source_forbidden')
      const before = input.before_photo_urls
      const after = input.completion_photo_urls
      const photos = [...before, ...after]
      if (new Set(photos).size !== photos.length || photos.some((value) => !isFieldSelfWorkPhoto(value, actor.id, input.property_id, actor.sourceTaskId))) {
        return reject(422, 'maintenance_self_report_photo_scope')
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', ['maintenance_self_report_match', input.property_id])

      let existing = input.existing_record_id
        ? await findExisting(client, input.property_id, input.existing_record_id, true)
        : null
      if (input.existing_record_id && !canSelfCompleteMaintenanceRecord(existing, actor.id, actor.sourceTaskId)) {
        return reject(403, 'maintenance_self_report_record_forbidden')
      }
      if (!input.existing_record_id) {
        // An exact known open match must reuse the original; never merge two
        // plausible records or silently reassign a foreign executor's work.
        const same = await client.query(
          `SELECT * FROM property_maintenance
             WHERE property_id::text=$1 AND deleted_at IS NULL
               AND lower(btrim(coalesce(area,'')))=lower(btrim($2))
               AND lower(regexp_replace(btrim(coalesce(details,'')), '[[:space:]]+', ' ', 'g'))
                 =lower(regexp_replace(btrim($3), '[[:space:]]+', ' ', 'g'))
               AND lower(coalesce(status,'')) NOT IN ('closed','completed','done','ready','cancelled','canceled')
               AND lower(coalesce(review_status,'')) NOT IN ('approved','closed')
             ORDER BY id LIMIT 2 FOR UPDATE`,
          [input.property_id, input.area, input.detail],
        )
        if (same.rows.length > 1 || (same.rows.length && !canSelfCompleteMaintenanceRecord(same.rows[0], actor.id, actor.sourceTaskId))) {
          return reject(409, 'maintenance_self_report_existing_record_required')
        }
        existing = same.rows[0] || null
      }

      const id = String(existing?.id || randomUUID())
      const type = await beforePhotoStorageType(client)
      const note = input.completion_note || null
      const previousStatus = existing ? normalizeMaintenanceWorkflowStatus(existing.status, existing.review_status) : ''
      const saved = { ok: true, id, workflow_status: 'pending_review' as const }
      const row = (existing
        ? await client.query(`UPDATE property_maintenance
              SET status='pending_review', review_status='pending', assignee_id=$2, worker_name=$3,
                  photo_urls=$4::${type}, completion_photo_urls=$5::jsonb,
                  repair_notes=$6, started_at=coalesce(started_at,now()), submitted_at=now(),
                  completed_at=now(), updated_at=now(), updated_by_user_id=$2
            WHERE id=$1 RETURNING *`,
          [id, actor.id, actor.name, asStorage([...new Set([...referenceArray(existing.photo_urls), ...before])], type), JSON.stringify(after), note])
        : await client.query(`INSERT INTO property_maintenance(
              id, property_id, area, details, status, review_status, assignee_id, worker_name, work_no, urgency,
              photo_urls, completion_photo_urls, repair_notes, source_task_id, feedback_source,
              created_by, created_by_user_id, submitter_name, occurred_at, eta, started_at,
              submitted_at, completed_at, created_at, updated_at
            ) VALUES ($1,$2,$3,$4,'pending_review','pending',$5,$6,$7,'medium',
              $8::${type},$9::jsonb,$10,$11,$12,$5,$5,$6,
              (now() AT TIME ZONE 'Australia/Melbourne')::date,
              (now() AT TIME ZONE 'Australia/Melbourne')::date,now(),now(),now(),now(),now())
            RETURNING *`,
          [id,input.property_id,input.area,input.detail,actor.id,actor.name,`R-${id}`,asStorage(before,type),
            JSON.stringify(after),note,
            actor.sourceKind === 'cleaning' ? actor.sourceTaskId : null,
            actor.feedbackSource || 'worker_intake'],
        )).rows?.[0]
      if (!row) return reject(503, 'maintenance_self_report_unavailable')

      await upsertMaintenanceWorkTask(client, 'internal', row)
      await insertMaintenanceWorkflowEvent(client, {
        domain: 'internal', recordId: id, eventType: 'executor_completed',
        fromStatus: previousStatus, toStatus: 'pending_review', actorUserId: actor.id, actorName: actor.name,
        reason: null, payload: { source_task_id: input.source_task_id, self_report: true },
      })
      const event = await emitWorkTaskEvent({
        taskId: `work_task:property_maintenance:${id}`, sourceType: 'property_maintenance',
        sourceRefIds: [id], eventType: 'TASK_COMPLETED', changeScope: 'membership',
        changedFields: ['status','assignee_id','completion_photo_urls','completion_note'],
        patch: { status: 'pending_review', assignee_id: actor.id },
        payload: { maintenance_action: 'executor_complete', self_report: true,
          execution_evidence: { kind: 'executor_completion', is_execution: true, actor_user_id: actor.id } },
        causedByUserId: actor.id, visibilityHints: buildWorkTaskVisibilityHints(row),
      }, client)
      if (!event) return reject(503, 'maintenance_self_report_unavailable')
      await saveIdempotentStepReceipt(client, receiptScope, payloadHash, saved)
      return { created: !existing, saved }
    })
    if (!result) return reject(503, 'maintenance_self_report_unavailable')
    return res.status(result.created ? 201 : 200).json(result.saved)
  } catch (error) { return accessFailed(res,error) }
})
