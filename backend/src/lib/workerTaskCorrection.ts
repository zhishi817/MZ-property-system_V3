import { createHash } from 'crypto'
import { normalizeMaintenanceWorkflowStatus } from './maintenanceWorkflow'

export type CorrectionStage = 'before' | 'after'
const string = (v: unknown) => String(v ?? '').trim()
const idHash = (v: unknown) => createHash('sha256').update(string(v)).digest('hex')

export function correctionPhotoUrls(value: unknown): string[] {
  if (typeof value === 'string') {
    try { return correctionPhotoUrls(JSON.parse(value)) } catch { return [] }
  }
  return Array.isArray(value) ? Array.from(new Set(value.filter((v) => typeof v === 'string').map(string).filter(Boolean))) : []
}

export function correctionHasProjects(value: unknown): boolean {
  if (typeof value === 'string') {
    try { return correctionHasProjects(JSON.parse(value)) } catch { return Boolean(string(value)) }
  }
  return Array.isArray(value) ? value.length > 0 : value != null
}

export function canWorkerCorrectMaintenance(input: {
  actorId: unknown; taskAssigneeId: unknown; recordAssigneeId: unknown;
  status: unknown; reviewStatus: unknown; actorWhoSubmitted: unknown; lastWorkflowType: unknown;
  expenseLocked: boolean; projectItems?: unknown; terminalEvidence?: boolean
}): boolean {
  const actor = string(input.actorId)
  if (!actor || actor !== string(input.actorWhoSubmitted) || input.expenseLocked
    || input.terminalEvidence || correctionHasProjects(input.projectItems)) return false
  const status = normalizeMaintenanceWorkflowStatus(input.status, input.reviewStatus)
  if (status === 'pending_review') return actor === string(input.taskAssigneeId) && actor === string(input.recordAssigneeId)
  // Current review rejection clears the assignee. The exact latest workflow
  // event plus submitter is required; a later handoff must never grant edit.
  return status === 'pending_assignment' && string(input.lastWorkflowType) === 'review_rejected'
    && !string(input.taskAssigneeId) && !string(input.recordAssigneeId)
}

export const workerCorrectionMediaId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function workerCorrectionMediaKey(taskId: string, actorId: string, stage: CorrectionStage, origin: 'camera' | 'gallery', mediaId: string): string {
  return `mzapp/worker-corrections/${idHash(taskId)}/${idHash(actorId)}/${stage}/${origin}/${mediaId}`
}
export function isNewWorkerCorrectionMediaKey(input: {
  value: string; taskId: string; actorId: string; stage: CorrectionStage
}): boolean {
  const pieces = input.value.split('/')
  const mediaId = pieces.at(-1) || ''
  const origin = pieces.at(-2)
  return workerCorrectionMediaId.test(mediaId) && (origin === 'camera' || origin === 'gallery')
    && input.value === workerCorrectionMediaKey(input.taskId, input.actorId, input.stage, origin, mediaId)
}

export function workerCorrectionRevision(row: any, work: any): string {
  return createHash('sha256').update(JSON.stringify([
    row.id, row.updated_at, row.status, row.review_status, row.assignee_id,
    row.details, row.repair_notes, row.completion_notes, row.photo_urls, row.repair_photo_urls,
    row.completion_photo_urls, work.updated_at, work.assignee_id, work.photo_urls,
  ])).digest('hex')
}
