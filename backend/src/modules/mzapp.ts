import { buildManagerFieldNotices, type ManagerFieldNoticeInput } from '../lib/managerFieldNotices'
import { deepCleaningWorkflowResponse } from '../lib/deepCleaningWorkflow'
import { recordedCaptureTime } from '../lib/cleaningMediaWatermark'
import { propertyFeedbackMutationLocked, enrichPropertyFeedbackLocks } from '../lib/propertyFeedbackPolicy'
import { Router, type Request, type Response } from 'express'
import { workerDeepCleanIntakeRouter } from './workerDeepCleanIntake'
import { workerTaskCorrectionRouter } from './workerTaskCorrection'
import { getWorkerVisitContext } from './workerVisitContext'
import { REPAIR_BEFORE_PREFIX, workerRepairBeforePhotosRouter } from './workerRepairBeforePhotos'
import { workerIssueCardDisplay, workerIssueSupplementsRouter } from './workerIssueSupplements'
import { WORKER_ISSUE_SUPPLEMENT_PREFIX } from '../lib/workerIssueSupplementIdentity'
import { fieldReplenishmentsRouter } from './fieldReplenishments'
import { z } from 'zod'
import { hasPg, pgPool, pgRunInTransaction } from '../dbAdapter'
import multer from 'multer'
import path from 'path'
import { hasR2, r2GetObjectByKey, r2KeyFromUrl, r2Upload } from '../r2'
import crypto from 'crypto'
import sharp from 'sharp'
import fs from 'fs'
import { canonicalizeMzappTaskPhotoReference, createMzappTaskPhotoRemoteReference } from '../lib/mzappTaskPhotoReference'
import { listPermissionCodesForUser, requirePerm, userHasAnyPerm } from '../auth'
import { buildCleaningTaskVisibilityHints, buildWorkTaskVisibilityHints, emitWorkTaskEvent } from '../services/workTaskEvents'
import { emitNotificationEvent, ensureNotificationStorage } from '../services/notificationEvents'
import {
  canEditGuestLuggageForRoles,
  planGuestLuggageMutation,
  resolveGuestLuggageRecipientIds,
} from '../services/guestLuggage'
import {
  authoritativeSelfCompleteSourceStatus,
  canonicalCleaningTurnoverPairs,
  canonicalKeyHandoverSourceIds,
  canonicalKeyHandoverSourceIdsForProjection,
  cleaningAuditBusinessDateSql,
  cleaningExecutionBusinessDate,
  cleaningTaskBusinessIdentity,
  cleaningTaskExecutionSemantics,
  deferredInspectionManagerTimingAuthority,
  deferredProjectionDate,
  effectiveInspectionMode,
  isCleaningTaskInspectionSubmitParticipant,
  isCheckinKeyHandoverTask,
  isCleaningExecutionTask,
  isActiveCleaningTurnoverCandidate,
  isInspectionFinishedStatus,
  inspectionSubmissionPendingAfterKeyHandover,
  isDeferredInspectionExecutionDayProjection,
  isKeyOrPasswordActionSemantics,
  keyPhotoConfirmsCurrentTaskProgress,
  mergeCleaningKeyHandoverProjections,
  mergeInspectionPlan,
  mobileInspectionProjectionDate,
  normalizeTurnoverInspectionScope,
  projectCleaningKeyHandover,
  projectAuthoritativeSelfCompleteProgress,
  projectInspectorTaskStatus,
  reconcilePendingHandoverInspectorGroups,
  resolveAuthoritativeSelfCompleteManagerProgress,
  resolveInspectionTaskAssignment,
  selfCompleteAwareManagerStatus,
  isSameInspectionRecordEvidence,
  shouldKeepCheckoutInspectionActiveForKeyHandover,
  unlinkedDeferredInspectionMergeKey,
  withInspectionMergeIsolation,
} from '../lib/cleaningInspection'
import { deepCleaningSourceSummary, maintenanceSourceSummary } from '../lib/autoExpenseSourceSummary'
import { buildCleaningTurnoverDisplay, mergeCleaningTurnoverDisplays } from '../lib/cleaningTurnoverDisplay'
import { projectDailyTaskStats } from '../lib/dailyTaskExecutionStats'
import {
  GUEST_READY_NOTIFICATION_PERMISSION,
  GuestReadyNotificationConflict,
  buildPriorTaskGuestReadyNotification,
  buildGuestReadyNotificationProjection,
  buildGuestReadyOutsideKeyProjection,
  buildTaskGuestReadyNotificationProjection,
  guestReadyCheckinTaskId,
  guestReadyNotificationAction,
  guestReadyNotificationWorkRecordActions,
  guestReadyOutsideKeyAction,
  hasCurrentGuestReadyReadinessEvidence,
  isCurrentGuestReadyNotificationBusinessDate,
  isGuestReadyNotificationCustomerServiceRole,
  isGuestReadyNotificationRequirementBindingCurrent,
  isGuestReadyTaskNotificationRequirementBindingCurrent,
  loadGuestReadyNotificationOrderStates,
  loadGuestReadyNotificationTaskStates,
  lockGuestReadyTaskNotificationContext,
  planGuestReadyNotificationMutation,
  planTaskGuestReadyNotificationMutation,
} from '../lib/guestReadyNotification'
import { CLEANING_IMAGE_FORMAT_ERROR, isImageUploadCandidate, normalizeCleaningImageUpload } from '../lib/cleaningMediaImage'
import { isCleaningMediaKey } from '../lib/cleaningMediaReference'
import { assertMaintenanceWorkflowSchemaReady, MaintenanceWorkflowSchemaNotReady } from '../lib/maintenanceWorkflowSchema'
import { assertMaintenanceRuntimeSchemaReady, isMaintenanceRuntimeSchemaReady, MaintenanceRuntimeSchemaNotReady } from '../lib/maintenanceRuntimeSchema'
import { availableMaintenanceActions, MAINTENANCE_WORKFLOW_MANAGE_PERMISSION, maintenanceWorkTaskStatus, normalizeMaintenanceWorkflowStatus } from '../lib/maintenanceWorkflow'
import {
  insertMaintenanceWorkflowEvent,
  maintenanceTaskSummaryFromDetails,
  upsertMaintenanceWorkTask,
} from '../lib/maintenanceWorkflowStore'
import { buildWorkTaskActionPayload, type WorkTaskActionId, type WorkTaskParticipant } from '../lib/workTaskActions'
import { dailyTaskAllViewScopes, dailyTaskWorkRecordProjection, evidenceBackedWorkRecordState, isDailyTaskManagerRoleNames, mergeRoleRecordEvidenceWithCancellation, ordinaryKeyHandoverRecordEvidence, projectDailyTaskListItems, selfCompleteKeyHandoverRecordEvidence } from '../lib/dailyTaskExecutionVisibility'
import { cleaningCompletionAuditWhereSql, inspectionSubmissionAuditWhereSql } from '../lib/cleaningCompletionEvidence'
import {
  buildCanonicalIdempotencyPayloadHmac,
  buildIdempotencyPayloadHash,
  assertIdempotentStepReceiptsReady,
  IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH,
  IdempotentStepReceiptsNotReady,
  loadIdempotentStepReceipt,
  saveIdempotentStepReceipt,
} from '../lib/idempotentStepReceipts'
import {
  actorAndPerformerFromRequest,
  applyCleaningTaskActionTransition,
  assertCleaningTaskRoleRecordMutable,
  isTerminalCleaningStatus,
  recordWorkTaskActionAudit,
} from '../lib/workTaskActionAudit'
import { resolvePropertyPublicGuideLinks } from './property_guide_link_sync'
import { activeCleaningTaskWhereSql, claimTaskPasswordAuthorityFields, confirmTaskPasswordAuthority, lockCleaningPasswordChainKey, normalizeCleaningPasswordChainKeys, previewNextCheckinPasswordTarget, syncCheckoutOldCodeFromCheckinNewCode, syncNextCheckinOldCodeFromSourceOrder, validCleaningTaskOrderWhereSql, type PasswordAuthorityAuditContext } from '../services/cleaningSync'
import { assertR5TaskRuntimeSchemaReady, isR5RequestSchemaReady, isR5TaskRuntimeSchemaReady, requireR5TaskRuntimeSchema } from '../lib/r5RequestSchema'
import { isPasswordAuthoritySchemaReady } from '../lib/passwordAuthoritySchema'
import {
  authorizeDeferredInspectionCheckinSubmission,
  buildDeferredInspectionCheckinArrangements,
  deferredInspectionConflictSourceIds,
  indexDeferredInspectionCheckinArrangements,
  loadDeferredInspectionEvidenceAccessContext,
  loadDeferredInspectionReorderAccessContext,
  loadDeferredInspectionCheckinSubmissionGuard,
  mergeDeferredInspectionAwareActions,
  reconcileDeferredInspectionCheckinReplacement,
} from '../services/deferredInspectionCheckinConflict'
import { updatePasswordOnlyTaskSortOrder } from '../services/passwordOnlyTaskReorder'

export const router = Router()
router.use(fieldReplenishmentsRouter)

const REQUIRED_COMPLETION_PHOTO_AREAS = ['toilet', 'living', 'sofa', 'bedroom', 'kitchen', 'shower_drain', 'remote_tv', 'vacuum_used'] as const

function completionPhotoMissingAreas(areas: Set<string>) {
  return REQUIRED_COMPLETION_PHOTO_AREAS.filter((area) => !areas.has(area) && !(area === 'remote_tv' && (areas.has('remote_controls') || areas.has('remote_ac'))))
}

function normalizeSelfCompletePhotoException(raw: any, missingAreas: readonly string[]) {
  const byArea = new Map<string, { area: string; reason: string; media_id: string; captured_at: string }>()
  for (const item of Array.isArray(raw?.items) ? raw.items : []) {
    const area = String(item?.area || '').trim()
    const reason = String(item?.reason || '').trim()
    const mediaId = String(item?.media_id || '').trim()
    const capturedAt = String(item?.captured_at || '').trim()
    if (!missingAreas.includes(area) || byArea.has(area) || !mediaId || !capturedAt) continue
    if (!['network_pending', 'local_file_missing', 'business_save_pending'].includes(reason)) continue
    byArea.set(area, { area, reason, media_id: mediaId, captured_at: capturedAt })
  }
  if (!missingAreas.length || missingAreas.some((area) => !byArea.has(area))) return null
  return { items: missingAreas.map((area) => byArea.get(area)!) }
}

const actionAuditBodySchema = {
  performed_by_user_id: z.string().trim().min(1).max(120).optional(),
  performed_by_name: z.string().trim().min(1).max(160).optional(),
}
const WORK_TASK_PARTICIPANT_ACTION_IDS = new Set<WorkTaskActionId | '*'>((
  [
    '*',
    'upload_key_photo',
    'fill_supplies',
    'submit_inspection',
    'upload_access_video',
    'complete_cleaning',
    'report_issue',
    'mark_guest_checkout',
  ] as Array<WorkTaskActionId | '*'>
))

const upload = hasR2 ? multer({ storage: multer.memoryStorage() }) : multer({ dest: path.join(process.cwd(), 'uploads') })
const PHOTO_ID_WATERMARK_TEXT = '仅用于MZ Property（ABN：42 657 925 365）记录,不做任何其他用途。\nFor the records of MZ Property (ABN: 42 657 925 365) only, not for other purpose.'
const PROFILE_DOCUMENT_TYPES = new Set(['photo_id', 'visa_document'])

function profileDocumentTypeForUpload(value: any): 'photo_id' | 'visa_document' | null {
  const type = String(value || '').trim().toLowerCase()
  return PROFILE_DOCUMENT_TYPES.has(type) ? type as 'photo_id' | 'visa_document' : null
}

function dayOnly(v: any): string | null {
  const s = String(v ?? '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

function normStatus(v: any): string {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'done' || s === 'completed') return 'done'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'in_progress') return 'in_progress'
  if (s === 'assigned') return 'assigned'
  // Maintenance work-task projections keep this canonical workflow state so
  // the mobile client can distinguish an executor's completed task from an
  // assigned task that is still actionable.
  if (s === 'pending_review') return 'pending_review'
  return 'todo'
}

function effectiveWorkTaskStatus(value: any, assigneeId?: any): string {
  const status = normStatus(value)
  return status === 'todo' && String(assigneeId ?? '').trim() ? 'assigned' : status
}

function normUrgency(v: any): string {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'low' || s === 'medium' || s === 'high' || s === 'urgent') return s
  return 'medium'
}

function normalizeWorkTaskPhotoUrls(input: any) {
  const values = Array.isArray(input) ? input : []
  return Array.from(new Set(values.map((item) => String(item || '').trim()).filter(Boolean)))
}

function workTaskCompletedTitle(title: any) {
  const base = String(title || '').trim()
  return base ? `任务已完成：${base}` : '任务已完成'
}

function workTaskCompletedBody(title: any) {
  const base = String(title || '').trim()
  return base ? `${base} 已标记完成` : '任务已标记完成'
}

function isWorkTaskDoneStatus(status: any) {
  const value = String(status || '').trim().toLowerCase()
  return value === 'done' || value === 'completed' || value === 'ready'
}

function workTaskSortNumber(raw: any) {
  if (raw == null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? Math.trunc(n) : null
}

function randomBase62(len = 4) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let out = ''
  for (let i = 0; i < len; i++) {
    out += chars[crypto.randomInt(0, chars.length)]
  }
  return out
}

function makeWorkNo(prefix: string, occurredAt?: string) {
  const day = String(occurredAt || '').slice(0, 10)
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? day.replace(/-/g, '')
    : (() => {
        const d = new Date()
        const pad2 = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`
      })()
  return `${String(prefix || 'R').trim()}-${ymd}-${randomBase62(4)}`
}

function roleNamesOf(user: any) {
  const arr = Array.isArray(user?.roles) ? (user.roles as any[]) : []
  const ids = arr.map((x) => String(x || '').trim()).filter(Boolean)
  const primary = String(user?.role || '').trim()
  if (primary) ids.unshift(primary)
  return Array.from(new Set(ids))
}

function hasRole(user: any, roleName: string) {
  const rn = String(roleName || '').trim()
  if (!rn) return false
  return roleNamesOf(user).includes(rn)
}

function canViewAll(user: any) {
  return isDailyTaskManagerRoleNames(roleNamesOf(user))
}

function canViewMzappInspectionUncleanMedia(user: any) {
  return roleNamesOf(user).some((role) => role === 'admin' || role === 'offline_manager')
}

export type WorkRecordReadOnlyViews = {
  property_access: boolean
  guest_context: boolean
  lock_codes: boolean
  lockbox_video: boolean
  cleaner_photos: boolean
  inspection_photos: boolean
  guest_key_photo: boolean
  media_scope: 'cleaner' | 'inspector' | 'manager' | 'none'
  feedback_history: boolean
  feedback_report: boolean
  feedback_source_id: string | null
}

const WORK_RECORD_BLOCKING_EXECUTION_STATES = new Set([
  'cancelled',
  'canceled',
  'deleted',
  'removed',
  'superseded',
  'tombstone',
])

export function workRecordProjectionExecutionState(rows0: any[], primarySourceId?: string | null): string | null {
  const rows = Array.isArray(rows0) ? rows0.filter(Boolean) : []
  const states = rows
    .map((row) => String(row?.execution_state || '').trim().toLowerCase())
    .filter(Boolean)
  const blockedState = states.find((state) => WORK_RECORD_BLOCKING_EXECUTION_STATES.has(state))
  if (blockedState) return blockedState
  const primaryId = String(primarySourceId || '').trim()
  if (primaryId) {
    const primary = rows.find((row) => String(row?.__raw_id || row?.source_id || '').trim() === primaryId)
    const primaryState = String(primary?.execution_state || '').trim().toLowerCase()
    if (primaryState) return primaryState
  }
  return states[0] || null
}

export function workRecordFeedbackSourceId(task: any): string | null {
  const actorId = String(task?.completed_by_user_id || '').trim()
  const executionRole = String(task?.execution_role || '').trim().toLowerCase()
  const taskKind = String(task?.task_kind || '').trim().toLowerCase()
  const roleMatches = (role0: unknown) => {
    const role = String(role0 || '').trim().toLowerCase()
    if (executionRole === 'cleaning' || taskKind === 'cleaning') return role === 'cleaner' || role === 'cleaning'
    if (executionRole === 'inspection' || taskKind === 'inspection') return role === 'inspector' || role === 'inspection'
    if (executionRole === 'execution' || taskKind === 'execution') return role === 'executor' || role === 'execution'
    return true
  }
  const actorPhaseIds: string[] = Array.from(new Set<string>(
    (Array.isArray(task?.phase_history) ? task.phase_history : [])
      .filter((phase: any) => actorId && String(phase?.actor_user_id || '').trim() === actorId && roleMatches(phase?.role))
      .map((phase: any) => String(phase?.source_id || '').trim())
      .filter(Boolean),
  ))
  if (actorPhaseIds.length === 1) return actorPhaseIds[0]
  if (actorPhaseIds.length > 1) return null
  const roleIds = executionRole === 'cleaning' || taskKind === 'cleaning'
    ? task?.cleaning_task_ids
    : executionRole === 'inspection' || taskKind === 'inspection'
      ? task?.inspection_task_ids
      : executionRole === 'execution' || taskKind === 'execution'
        ? task?.execution_task_ids
        : null
  const exactRoleIds: string[] = Array.from(new Set<string>((Array.isArray(roleIds) ? roleIds : [])
    .map((value: unknown) => String(value || '').trim())
    .filter(Boolean)))
  if (exactRoleIds.length === 1) return exactRoleIds[0]
  if (exactRoleIds.length > 1) return null
  const sourceIds: string[] = Array.from(new Set<string>((Array.isArray(task?.source_ids) ? task.source_ids : [])
    .map((value: unknown) => String(value || '').trim())
    .filter(Boolean)))
  if (sourceIds.length === 1) return sourceIds[0]
  if (sourceIds.length > 1) return null
  return String(task?.source_id || '').trim() || null
}

export function workRecordReadOnlyViews(task: any, user: any, userId: string): WorkRecordReadOnlyViews {
  const empty: WorkRecordReadOnlyViews = {
    property_access: false,
    guest_context: false,
    lock_codes: false,
    lockbox_video: false,
    cleaner_photos: false,
    inspection_photos: false,
    guest_key_photo: false,
    media_scope: 'none',
    feedback_history: false,
    feedback_report: false,
    feedback_source_id: null,
  }
  if (task?.work_record_read_only !== true) return empty
  const manager = canViewAll(user)
  const uid = String(userId || '').trim()
  const actorId = String(task?.completed_by_user_id || '').trim()
  if (!manager && (!uid || !actorId || uid !== actorId)) return empty
  const cleaningSource = String(task?.source_type || '').trim() === 'cleaning_tasks'
  const recordState = String(task?.work_record_state || '').trim().toLowerCase()
  const executionState = String(task?.execution_state || '').trim().toLowerCase()
  const taskStatus = String(task?.status || '').trim().toLowerCase()
  const recordContextAllowed = ['completed', 'pending_review', 'reassigned'].includes(recordState)
    && !['cancelled', 'canceled'].includes(taskStatus)
    && !WORK_RECORD_BLOCKING_EXECUTION_STATES.has(executionState)
  const lockCodes = cleaningSource
    && ['completed', 'reassigned'].includes(recordState)
    && recordContextAllowed
  const feedbackSourceId = cleaningSource && recordContextAllowed
    ? workRecordFeedbackSourceId(task)
    : null
  if (manager) {
    return {
      property_access: recordContextAllowed,
      guest_context: cleaningSource && recordContextAllowed,
      lock_codes: lockCodes,
      lockbox_video: cleaningSource && recordContextAllowed,
      cleaner_photos: cleaningSource && recordContextAllowed,
      inspection_photos: cleaningSource && recordContextAllowed,
      guest_key_photo: cleaningSource && recordContextAllowed,
      media_scope: cleaningSource && recordContextAllowed ? 'manager' : 'none',
      feedback_history: Boolean(feedbackSourceId),
      feedback_report: Boolean(feedbackSourceId),
      feedback_source_id: feedbackSourceId,
    }
  }
  const executionRole = String(task?.execution_role || '').trim().toLowerCase()
  if (!cleaningSource) return { ...empty, property_access: recordContextAllowed }
  if (executionRole === 'cleaning') {
    return {
      property_access: recordContextAllowed,
      guest_context: recordContextAllowed,
      lock_codes: lockCodes,
      lockbox_video: recordContextAllowed && effectiveInspectionMode(task) === 'self_complete',
      cleaner_photos: recordContextAllowed,
      inspection_photos: false,
      guest_key_photo: recordContextAllowed,
      media_scope: recordContextAllowed ? 'cleaner' : 'none',
      feedback_history: Boolean(feedbackSourceId),
      feedback_report: Boolean(feedbackSourceId),
      feedback_source_id: feedbackSourceId,
    }
  }
  if (executionRole === 'inspection') {
    return {
      property_access: recordContextAllowed,
      guest_context: recordContextAllowed,
      lock_codes: lockCodes,
      lockbox_video: recordContextAllowed,
      cleaner_photos: false,
      inspection_photos: recordContextAllowed,
      guest_key_photo: recordContextAllowed,
      media_scope: recordContextAllowed ? 'inspector' : 'none',
      feedback_history: Boolean(feedbackSourceId),
      feedback_report: Boolean(feedbackSourceId),
      feedback_source_id: feedbackSourceId,
    }
  }
  if (executionRole === 'execution' && isCheckinKeyHandoverTask(task)) {
    return {
      ...empty,
      property_access: recordContextAllowed,
      guest_context: recordContextAllowed,
      lockbox_video: recordContextAllowed,
      media_scope: recordContextAllowed ? 'inspector' : 'none',
    }
  }
  return {
    ...empty,
    property_access: recordContextAllowed,
    guest_context: recordContextAllowed,
  }
}

function maintenanceWorkflowForWorkTask(task: any, user: any, canManageWorkflow: boolean) {
  const sourceType = String(task?.source_type || '').trim()
  const domain = sourceType === 'property_maintenance'
    ? 'internal'
    : sourceType === 'external_maintenance_orders'
      ? 'external'
      : null
  if (!domain) return null
  const status = normalizeMaintenanceWorkflowStatus(task?.status)
  const actorId = String(user?.sub || user?.id || '').trim()
  const isAssignedExecutor = !!actorId && String(task?.assignee_id || '').trim() === actorId
  return {
    domain,
    status,
    can_manage_workflow: canManageWorkflow,
    available_actions: availableMaintenanceActions({ status, isManager: canManageWorkflow, isAssignedExecutor }),
  }
}

const PROPERTY_FOLLOWUP_SOURCE_TYPES = ['property_maintenance', 'property_deep_cleaning', 'property_daily_necessities'] as const
const WORK_TASKS_VIEW_ALL_MAX_DAYS = 31
const WORK_TASKS_CARRY_FORWARD_RESTOCK_LOOKBACK_DAYS = 180
const DAY_MS = 24 * 60 * 60 * 1000

async function canViewAllWorkTasks(user: any) {
  return canViewAll(user) || await userHasAnyPerm(user, ['cleaning_app.calendar.view.all'])
}

function dateOnlyToUtcMs(date: string): number | null {
  const d = new Date(`${date}T00:00:00.000Z`)
  if (!Number.isFinite(d.getTime())) return null
  return d.toISOString().slice(0, 10) === date ? d.getTime() : null
}

function inclusiveDateRangeDays(dateFrom: string, dateTo: string): number | null {
  const fromMs = dateOnlyToUtcMs(dateFrom)
  const toMs = dateOnlyToUtcMs(dateTo)
  if (fromMs == null || toMs == null || toMs < fromMs) return null
  return Math.floor((toMs - fromMs) / DAY_MS) + 1
}

function normalizeStoredPhotoUrls(raw: any, fallback?: any) {
  if (Array.isArray(raw)) return Array.from(new Set(raw.map((item) => String(item || '').trim()).filter(Boolean)))
  const text = String(raw || '').trim()
  if (text) {
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed)) return Array.from(new Set(parsed.map((item) => String(item || '').trim()).filter(Boolean)))
    } catch {}
    if (/^https?:\/\//i.test(text) || isCleaningMediaKey(text)) return [text]
  }
  const fallbackText = String(fallback || '').trim()
  return fallbackText ? [fallbackText] : []
}

type MzappExpenseScope = 'company' | 'property'

const MZAPP_PROPERTY_REGION_ORDER = ['Melbourne', 'Southbank', 'South Melbourne', 'West Melbourne', 'St Kilda', 'Docklands']
const COMPANY_EXPENSE_CATEGORIES = [
  { value: 'cleaning_expense', label: '清洁支出' },
  { value: 'office', label: '办公' },
  { value: 'bedding_fee', label: '床品费' },
  { value: 'office_rent', label: '办公室租金' },
  { value: 'car_loan', label: '车贷' },
  { value: 'electricity', label: '电费' },
  { value: 'internet', label: '网费' },
  { value: 'water', label: '水费' },
  { value: 'fuel', label: '油费' },
  { value: 'parking_fee', label: '车位费' },
  { value: 'maintenance_materials', label: '维修材料费' },
  { value: 'tax', label: '税费' },
  { value: 'service', label: '服务采购' },
  { value: 'other', label: '其他' },
]
const PROPERTY_EXPENSE_CATEGORIES = [
  { value: 'electricity', label: '电费' },
  { value: 'water', label: '水费' },
  { value: 'gas_hot_water', label: '煤气/热水费' },
  { value: 'internet', label: '网费' },
  { value: 'consumables', label: '消耗品费' },
  { value: 'carpark', label: '车位费' },
  { value: 'owners_corp', label: '物业费' },
  { value: 'council_rate', label: '市政费' },
  { value: 'parking_fee', label: '停车费' },
  { value: 'other', label: '其他' },
]

const mzappExpenseCreateSchema = z.object({
  scope: z.enum(['company', 'property']),
  property_id: z.string().optional(),
  occurred_at: z.string(),
  amount: z.coerce.number().positive(),
  category: z.string().min(1),
  category_detail: z.string().optional(),
  expense_name: z.string().optional(),
  note: z.string().optional(),
  receipt_urls: z.array(z.string().min(1)).max(5).optional(),
})

const mzappExpenseUpdateSchema = mzappExpenseCreateSchema.partial().extend({
  scope: z.enum(['company', 'property']),
})

const mzappExpenseOcrSchema = z.object({
  scope: z.enum(['company', 'property']),
  receipt_url: z.string().min(1),
})

const mzappExpenseReceiptItemSchema = z.object({
  id: z.string().optional(),
  scope: z.enum(['company', 'property']),
  property_id: z.string().optional(),
  expense_name: z.string().min(1),
  amount: z.coerce.number().positive(),
  category: z.string().min(1),
  category_detail: z.string().optional(),
  note: z.string().optional(),
})

const mzappExpenseReceiptCreateSchema = z.object({
  receipt_total_amount: z.coerce.number().positive(),
  receipt_date: z.string(),
  note: z.string().optional(),
  receipt_urls: z.array(z.string().min(1)).min(1).max(5),
  items: z.array(mzappExpenseReceiptItemSchema).min(1).max(50),
})

const mzappExpenseReceiptUpdateSchema = mzappExpenseReceiptCreateSchema

function mzappExpensePermission(scope: MzappExpenseScope, action: 'submit' | 'view.self' | 'edit.self' | 'delete.self') {
  return `cleaning_app.expense.${scope}.${action}`
}

function cmpPropertyCode(a?: string, b?: string) {
  const A = String(a || '').trim().toUpperCase()
  const B = String(b || '').trim().toUpperCase()
  if (!A && !B) return 0
  if (!A) return 1
  if (!B) return -1
  const isDigitA = /\d/.test(A[0] || '')
  const isDigitB = /\d/.test(B[0] || '')
  if (isDigitA !== isDigitB) return isDigitA ? -1 : 1
  const tok = (s: string) => s.match(/\d+|[A-Z]+|[^A-Z0-9]+/g) || []
  const ta = tok(A)
  const tb = tok(B)
  const n = Math.min(ta.length, tb.length)
  for (let i = 0; i < n; i++) {
    const xa = ta[i]
    const xb = tb[i]
    const da = /^\d+$/.test(xa)
    const db = /^\d+$/.test(xb)
    if (da && db) {
      const va = Number(xa)
      const vb = Number(xb)
      if (va !== vb) return va - vb
    } else {
      const c = xa.localeCompare(xb)
      if (c !== 0) return c
    }
  }
  if (ta.length !== tb.length) return ta.length - tb.length
  return A.localeCompare(B)
}

function propertyRegionRank(region0?: string | null) {
  const region = String(region0 || '').trim()
  const idx = MZAPP_PROPERTY_REGION_ORDER.indexOf(region)
  return idx >= 0 ? idx : MZAPP_PROPERTY_REGION_ORDER.length + 1
}

function sortActivePropertiesByRegionThenCode<T extends { code?: string; region?: string | null; archived?: boolean | null }>(rows: T[]) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.archived !== true)
    .slice()
    .sort((a, b) => {
      const ra = propertyRegionRank(a?.region)
      const rb = propertyRegionRank(b?.region)
      if (ra !== rb) return ra - rb
      return cmpPropertyCode(a?.code, b?.code)
    })
}

function normalizeExpenseReceiptUrls(input: any) {
  return Array.from(new Set((Array.isArray(input) ? input : []).map((item) => String(item || '').trim()).filter(Boolean))).slice(0, 5)
}

async function ensureMzappExpenseSchema() {
  if (!hasPg || !pgPool) return
  if ((ensureMzappExpenseSchema as any)._promise) return await (ensureMzappExpenseSchema as any)._promise
  ;(ensureMzappExpenseSchema as any)._promise = (async () => {
  await pgPool.query(`CREATE TABLE IF NOT EXISTS company_expenses (
    id text PRIMARY KEY,
    occurred_at date NOT NULL,
    amount numeric NOT NULL,
    currency text NOT NULL DEFAULT 'AUD',
    category text,
    category_detail text,
    expense_name text,
    note text,
    invoice_url text,
    created_at timestamptz DEFAULT now(),
    created_by text,
    deleted_at timestamptz,
    deleted_by text,
    delete_source text,
    fixed_expense_id text,
    month_key text,
    due_date date,
    paid_date date,
    status text,
    generated_from text,
    ref_type text,
    ref_id text,
    is_auto boolean DEFAULT false,
    manual_override boolean DEFAULT false,
    source_title text,
    source_summary text
  );`)
  await pgPool.query(`CREATE TABLE IF NOT EXISTS property_expenses (
    id text PRIMARY KEY,
    property_id text,
    occurred_at date NOT NULL,
    amount numeric NOT NULL,
    currency text NOT NULL DEFAULT 'AUD',
    category text,
    category_detail text,
    expense_name text,
    note text,
    invoice_url text,
    created_at timestamptz DEFAULT now(),
    created_by text,
    deleted_at timestamptz,
    deleted_by text,
    delete_source text,
    fixed_expense_id text,
    month_key text,
    due_date date,
    paid_date date,
    status text,
    pay_method text,
    pay_other_note text,
    generated_from text,
    ref_type text,
    ref_id text,
    is_auto boolean DEFAULT false,
    manual_override boolean DEFAULT false,
    source_title text,
    source_summary text
  );`)
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS category_detail text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS expense_name text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS invoice_url text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS created_by text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS deleted_at timestamptz;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS deleted_by text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS delete_source text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS generated_from text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS receipt_id text;')
  await pgPool.query('ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS receipt_item_id text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS category_detail text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS expense_name text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS invoice_url text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS created_by text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS deleted_at timestamptz;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS deleted_by text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS delete_source text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS generated_from text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS receipt_id text;')
  await pgPool.query('ALTER TABLE property_expenses ADD COLUMN IF NOT EXISTS receipt_item_id text;')
  })().catch((e: any) => {
    ;(ensureMzappExpenseSchema as any)._promise = null
    throw e
  })
  return await (ensureMzappExpenseSchema as any)._promise
}

async function ensureMzappExpenseInvoicesTable() {
  if (!hasPg || !pgPool) return
  if ((ensureMzappExpenseInvoicesTable as any)._promise) return await (ensureMzappExpenseInvoicesTable as any)._promise
  ;(ensureMzappExpenseInvoicesTable as any)._promise = (async () => {
  await pgPool.query(`CREATE TABLE IF NOT EXISTS expense_invoices (
    id text PRIMARY KEY,
    expense_id text REFERENCES property_expenses(id) ON DELETE CASCADE,
    company_expense_id text REFERENCES company_expenses(id) ON DELETE CASCADE,
    url text NOT NULL,
    file_name text,
    mime_type text,
    file_size integer,
    created_at timestamptz DEFAULT now(),
    created_by text
  );`)
  await pgPool.query('ALTER TABLE expense_invoices ADD COLUMN IF NOT EXISTS company_expense_id text;')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_expense_invoices_expense ON expense_invoices(expense_id);')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_expense_invoices_company_expense ON expense_invoices(company_expense_id);')
  })().catch((e: any) => {
    ;(ensureMzappExpenseInvoicesTable as any)._promise = null
    throw e
  })
  return await (ensureMzappExpenseInvoicesTable as any)._promise
}

async function listExpenseReceipts(scope: MzappExpenseScope, expenseId: string, db: any = pgPool) {
  if (!hasPg || !db) return []
  await ensureMzappExpenseInvoicesTable()
  const col = scope === 'property' ? 'expense_id' : 'company_expense_id'
  const r = await db.query(
    `SELECT id, expense_id, company_expense_id, url, file_name, mime_type, file_size, created_at, created_by
       FROM expense_invoices
      WHERE ${col} = $1
      ORDER BY created_at ASC NULLS LAST, id ASC`,
    [expenseId],
  )
  return r?.rows || []
}

async function syncExpenseReceipts(scope: MzappExpenseScope, expenseId: string, receiptUrls: string[], user: any, db: any = pgPool) {
  if (!hasPg || !db) return
  await ensureMzappExpenseInvoicesTable()
  const col = scope === 'property' ? 'expense_id' : 'company_expense_id'
  const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
  const normalized = normalizeExpenseReceiptUrls(receiptUrls)
  const currentRows = await listExpenseReceipts(scope, expenseId, db)
  const currentByUrl = new Map<string, any>()
  for (const row of currentRows) currentByUrl.set(String(row?.url || '').trim(), row)
  for (const row of currentRows) {
    const url = String(row?.url || '').trim()
    if (url && !normalized.includes(url)) await db.query('DELETE FROM expense_invoices WHERE id = $1', [String(row.id)])
  }
  for (const url of normalized) {
    if (!currentByUrl.has(url)) {
      await db.query(
        `INSERT INTO expense_invoices (id, ${col}, url, created_by)
         VALUES ($1, $2, $3, $4)`,
        [crypto.randomUUID(), expenseId, url, String(user?.sub || user?.username || 'mzapp')],
      )
    }
  }
  await db.query(
    `UPDATE ${table}
        SET invoice_url = $2
      WHERE id = $1`,
    [expenseId, normalized[0] || null],
  )
}

async function ensureMzappExpenseReceiptSchema() {
  if (!hasPg || !pgPool) return
  if ((ensureMzappExpenseReceiptSchema as any)._promise) return await (ensureMzappExpenseReceiptSchema as any)._promise
  ;(ensureMzappExpenseReceiptSchema as any)._promise = (async () => {
  await ensureMzappExpenseSchema()
  await ensureMzappExpenseInvoicesTable()
  await pgPool.query(`CREATE TABLE IF NOT EXISTS expense_receipts (
    id text PRIMARY KEY,
    receipt_date date NOT NULL,
    receipt_total_amount numeric NOT NULL,
    currency text NOT NULL DEFAULT 'AUD',
    note text,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now(),
    created_by text,
    generated_from text,
    deleted_at timestamptz,
    deleted_by text,
    delete_source text
  );`)
  await pgPool.query(`CREATE TABLE IF NOT EXISTS expense_receipt_images (
    id text PRIMARY KEY,
    receipt_id text NOT NULL REFERENCES expense_receipts(id) ON DELETE CASCADE,
    url text NOT NULL,
    sort_index integer NOT NULL DEFAULT 0,
    created_at timestamptz DEFAULT now(),
    created_by text
  );`)
  await pgPool.query(`CREATE TABLE IF NOT EXISTS expense_receipt_items (
    id text PRIMARY KEY,
    receipt_id text NOT NULL REFERENCES expense_receipts(id) ON DELETE CASCADE,
    line_no integer NOT NULL,
    scope text NOT NULL,
    property_id text,
    expense_name text NOT NULL,
    amount numeric NOT NULL,
    category text NOT NULL,
    category_detail text,
    note text,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
  );`)
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS receipt_date date;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS receipt_total_amount numeric;')
  await pgPool.query("ALTER TABLE expense_receipts ALTER COLUMN currency SET DEFAULT 'AUD';")
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS note text;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS created_by text;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS generated_from text;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS deleted_at timestamptz;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS deleted_by text;')
  await pgPool.query('ALTER TABLE expense_receipts ADD COLUMN IF NOT EXISTS delete_source text;')
  await pgPool.query('ALTER TABLE expense_receipt_images ADD COLUMN IF NOT EXISTS sort_index integer NOT NULL DEFAULT 0;')
  await pgPool.query('ALTER TABLE expense_receipt_images ADD COLUMN IF NOT EXISTS created_by text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS line_no integer NOT NULL DEFAULT 1;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS scope text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS property_id text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS expense_name text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS amount numeric;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS category text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS category_detail text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS note text;')
  await pgPool.query('ALTER TABLE expense_receipt_items ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_expense_receipt_images_receipt ON expense_receipt_images(receipt_id, sort_index, created_at);')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_expense_receipt_items_receipt ON expense_receipt_items(receipt_id, line_no, created_at);')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_company_expenses_receipt ON company_expenses(receipt_id, receipt_item_id);')
  await pgPool.query('CREATE INDEX IF NOT EXISTS idx_property_expenses_receipt ON property_expenses(receipt_id, receipt_item_id);')
  })().catch((e: any) => {
    ;(ensureMzappExpenseReceiptSchema as any)._promise = null
    throw e
  })
  return await (ensureMzappExpenseReceiptSchema as any)._promise
}

async function listActivePropertiesForMzapp() {
  if (!hasPg || !pgPool) return []
  const r = await pgPool.query('SELECT id, code, address, region, archived FROM properties')
  return sortActivePropertiesByRegionThenCode((r?.rows || []).map((row: any) => ({
    id: String(row?.id || ''),
    code: String(row?.code || ''),
    address: String(row?.address || ''),
    region: row?.region == null ? null : String(row.region || ''),
    archived: row?.archived === true,
  })))
}

async function mzappPropertyExists(propertyId: string) {
  const id = String(propertyId || '').trim()
  if (!id || !hasPg || !pgPool) return false
  const r = await pgPool.query(
    `SELECT 1
       FROM properties
      WHERE id = $1
        AND COALESCE(archived, false) = false
      LIMIT 1`,
    [id],
  )
  return !!r.rowCount
}

async function loadMzappPropertyCode(propertyId: string) {
  const id = String(propertyId || '').trim()
  if (!id || !hasPg || !pgPool) return ''
  try {
    const r = await pgPool.query(
      `SELECT code
         FROM properties
        WHERE id = $1
        LIMIT 1`,
      [id],
    )
    return String(r.rows?.[0]?.code || '').trim()
  } catch {
    return ''
  }
}

async function mzappUserHasScopePerm(user: any, scope: MzappExpenseScope, action: 'submit' | 'view.self' | 'edit.self' | 'delete.self') {
  return await userHasAnyPerm(user, [mzappExpensePermission(scope, action)])
}

async function listMzappScopesForUser(user: any) {
  const scopes: MzappExpenseScope[] = []
  if (await userHasAnyPerm(user, [
    mzappExpensePermission('company', 'submit'),
    mzappExpensePermission('company', 'view.self'),
    mzappExpensePermission('company', 'edit.self'),
    mzappExpensePermission('company', 'delete.self'),
  ])) scopes.push('company')
  if (await userHasAnyPerm(user, [
    mzappExpensePermission('property', 'submit'),
    mzappExpensePermission('property', 'view.self'),
    mzappExpensePermission('property', 'edit.self'),
    mzappExpensePermission('property', 'delete.self'),
  ])) scopes.push('property')
  return scopes
}

function mzappActorId(user: any) {
  return String(user?.sub || user?.username || 'mzapp')
}

function roundMoney(value: any) {
  return Number(Number(value || 0).toFixed(2))
}

function moneyToCents(value: any) {
  return Math.round(Number(value || 0) * 100)
}

function expenseCategoriesForScope(scope: MzappExpenseScope) {
  return scope === 'company' ? COMPANY_EXPENSE_CATEGORIES : PROPERTY_EXPENSE_CATEGORIES
}

function normalizeReceiptItems(input: any) {
  const items = Array.isArray(input) ? input : []
  return items.map((item, index) => ({
    id: String(item?.id || '').trim() || undefined,
    line_no: index + 1,
    scope: String(item?.scope || '').trim() === 'property' ? 'property' : 'company',
    property_id: String(item?.property_id || '').trim() || undefined,
    expense_name: String(item?.expense_name || '').trim(),
    amount: roundMoney(item?.amount || 0),
    category: String(item?.category || '').trim(),
    category_detail: String(item?.category_detail || '').trim() || undefined,
    note: String(item?.note || '').trim() || undefined,
  }))
}

async function assertValidReceiptPayload(user: any, payload: any, action: 'submit' | 'edit.self') {
  const receiptDate = dayOnly(payload?.receipt_date)
  if (!receiptDate) throw new Error('invalid receipt_date')
  const receiptUrls = normalizeExpenseReceiptUrls(payload?.receipt_urls)
  if (!receiptUrls.length) throw new Error('missing receipt_urls')
  const items = normalizeReceiptItems(payload?.items)
  if (!items.length) throw new Error('missing items')
  const receiptTotalAmount = roundMoney(payload?.receipt_total_amount || 0)
  if (!(receiptTotalAmount > 0)) throw new Error('invalid receipt_total_amount')
  const totalCents = items.reduce((sum, item) => sum + moneyToCents(item.amount), 0)
  if (moneyToCents(receiptTotalAmount) !== totalCents) throw new Error('items_total_mismatch')
  const scopes = Array.from(new Set(items.map((item) => item.scope as MzappExpenseScope)))
  for (const scope of scopes) {
    if (!(await mzappUserHasScopePerm(user, scope, action))) throw new Error('forbidden')
  }
  for (const item of items) {
    if (!item.expense_name) throw new Error('missing expense_name')
    if (!(item.amount > 0)) throw new Error('invalid item amount')
    if (item.scope === 'property') {
      if (!item.property_id) throw new Error('missing property_id')
      if (!(await mzappPropertyExists(item.property_id))) throw new Error('invalid property_id')
    } else if (item.property_id) {
      throw new Error('property_id_not_allowed')
    }
    const allowedCategories = new Set(expenseCategoriesForScope(item.scope as MzappExpenseScope).map((entry) => entry.value))
    if (!allowedCategories.has(item.category)) throw new Error('invalid category')
    if (item.category === 'other' && !String(item.category_detail || '').trim()) throw new Error('missing category_detail')
  }
  return {
    receipt_total_amount: receiptTotalAmount,
    receipt_date: receiptDate,
    note: String(payload?.note || '').trim() || null,
    receipt_urls: receiptUrls,
    items,
  }
}

function buildReceiptScopeSummary(items: Array<{ scope?: string | null }>) {
  const scopes = Array.from(new Set((Array.isArray(items) ? items : []).map((item) => String(item?.scope || '').trim()).filter(Boolean)))
  if (!scopes.length) return '未分配'
  if (scopes.length > 1) return '混合支出'
  return scopes[0] === 'property' ? '房源支出' : '公司支出'
}

async function listReceiptImages(receiptId: string, db: any = pgPool) {
  if (!hasPg || !db) return []
  const r = await db.query(
    `SELECT id, receipt_id, url, sort_index, created_at, created_by
       FROM expense_receipt_images
      WHERE receipt_id = $1
      ORDER BY sort_index ASC, created_at ASC NULLS LAST, id ASC`,
    [receiptId],
  )
  return r?.rows || []
}

export function selectMzappExpenseReceiptImage(receipt: any, imageId: unknown) {
  const id = String(imageId || '').trim()
  if (!id || !receipt || !String(receipt?.id || '').trim()) return null
  const matches = (Array.isArray(receipt?.images) ? receipt.images : [])
    .filter((image: any) => String(image?.id || '').trim() === id)
  return matches.length === 1 ? matches[0] : null
}

export function mzappExpenseReceiptMediaObjectKey(reference: unknown) {
  const key = String(r2KeyFromUrl(String(reference || '').trim()) || '').trim()
  if (!key.startsWith('mzapp/expenses/')) return null
  if (key.includes('..') || key.includes('\\') || /[?#]/.test(key)) return null
  return key
}

function mzappExpenseReceiptLocalUploadPath(reference: unknown) {
  const raw = String(reference || '').trim()
  if (!/^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/i.test(raw)) return null
  const root = path.resolve(process.cwd(), 'uploads')
  const target = path.resolve(root, path.basename(raw))
  return target.startsWith(`${root}${path.sep}`) ? target : null
}

function receiptImageContentType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  return 'image/jpeg'
}

export async function canViewMzappExpenseReceiptMedia(user: any, receipt: any) {
  if (!user || !receipt) return false
  if (hasRole(user, 'admin') || hasRole(user, 'finance_staff') || hasRole(user, 'customer_service')) return true
  const actor = mzappActorId(user)
  if (String(receipt?.created_by || '') !== actor || String(receipt?.generated_from || '') !== 'mzapp') return false
  const scopeNames = (Array.isArray(receipt?.items) ? receipt.items : [])
    .map((item: any) => String(item?.scope || '').trim())
  const scopes = Array.from(new Set(scopeNames))
    .filter((scope): scope is MzappExpenseScope => scope === 'company' || scope === 'property')
  if (!scopes.length) return false
  for (const scope of scopes) {
    if (!(await mzappUserHasScopePerm(user, scope, 'view.self'))) return false
  }
  return true
}

async function listReceiptItems(receiptId: string, db: any = pgPool) {
  if (!hasPg || !db) return []
  const r = await db.query(
    `SELECT i.id, i.receipt_id, i.line_no, i.scope, i.property_id, i.expense_name, i.amount, i.category, i.category_detail, i.note, i.created_at, i.updated_at,
            p.code AS property_code, p.address AS property_address, p.region AS property_region
       FROM expense_receipt_items i
       LEFT JOIN properties p ON p.id = i.property_id
      WHERE i.receipt_id = $1
      ORDER BY i.line_no ASC, i.created_at ASC NULLS LAST, i.id ASC`,
    [receiptId],
  )
  return r?.rows || []
}

async function listActiveGeneratedExpensesByReceipt(receiptId: string, db: any = pgPool) {
  if (!hasPg || !db) return { company: [], property: [] }
  const [company, property] = await Promise.all([
    db.query(
      `SELECT id, receipt_id, receipt_item_id, deleted_at
         FROM company_expenses
        WHERE receipt_id = $1`,
      [receiptId],
    ),
    db.query(
      `SELECT id, receipt_id, receipt_item_id, property_id, deleted_at
         FROM property_expenses
        WHERE receipt_id = $1`,
      [receiptId],
    ),
  ])
  return {
    company: company?.rows || [],
    property: property?.rows || [],
  }
}

async function buildReceiptDetail(receiptId: string, db: any = pgPool, opts?: { includeDeleted?: boolean }) {
  if (!hasPg || !db) return null
  const receiptR = await db.query(
    `SELECT *
       FROM expense_receipts
      WHERE id = $1
        ${opts?.includeDeleted ? '' : 'AND deleted_at IS NULL'}
      LIMIT 1`,
    [receiptId],
  )
  const receipt = receiptR?.rows?.[0]
  if (!receipt) return null
  const [images, items, generated] = await Promise.all([
    listReceiptImages(receiptId, db),
    listReceiptItems(receiptId, db),
    listActiveGeneratedExpensesByReceipt(receiptId, db),
  ])
  const byItem = new Map<string, { company_expense_id?: string; property_expense_id?: string }>()
  for (const row of generated.company || []) {
    if (row?.deleted_at) continue
    byItem.set(String(row.receipt_item_id || ''), { ...(byItem.get(String(row.receipt_item_id || '')) || {}), company_expense_id: String(row.id || '') })
  }
  for (const row of generated.property || []) {
    if (row?.deleted_at) continue
    byItem.set(String(row.receipt_item_id || ''), { ...(byItem.get(String(row.receipt_item_id || '')) || {}), property_expense_id: String(row.id || '') })
  }
  const normalizedItems = (items || []).map((item: any) => ({
    ...item,
    amount: roundMoney(item?.amount || 0),
    ...byItem.get(String(item?.id || '')),
  }))
  return {
    ...receipt,
    receipt_total_amount: roundMoney(receipt?.receipt_total_amount || 0),
    first_image_url: String(images?.[0]?.url || '').trim() || null,
    item_count: normalizedItems.length,
    scope_summary: buildReceiptScopeSummary(normalizedItems),
    images,
    items: normalizedItems,
  }
}

async function backfillLegacyMzappExpensesToReceiptsForUser(user: any, db: any = pgPool) {
  if (!hasPg || !db) return
  const actor = mzappActorId(user)
  await ensureMzappExpenseReceiptSchema()
  const companyRows = await db.query(
    `SELECT id, occurred_at, amount, category, category_detail, expense_name, note, invoice_url, created_by, generated_from, deleted_at, created_at
       FROM company_expenses
      WHERE created_by = $1
        AND COALESCE(generated_from, '') = 'mzapp'
        AND receipt_id IS NULL
        AND deleted_at IS NULL`,
    [actor],
  )
  const propertyRows = await db.query(
    `SELECT id, property_id, occurred_at, amount, category, category_detail, expense_name, note, invoice_url, created_by, generated_from, deleted_at, created_at
       FROM property_expenses
      WHERE created_by = $1
        AND COALESCE(generated_from, '') = 'mzapp'
        AND receipt_id IS NULL
        AND deleted_at IS NULL`,
    [actor],
  )
  const legacyRows = [
    ...(companyRows?.rows || []).map((row: any) => ({ ...row, scope: 'company' as const })),
    ...(propertyRows?.rows || []).map((row: any) => ({ ...row, scope: 'property' as const })),
  ]
  for (const row of legacyRows) {
    const existingReceiptId = String(row?.receipt_id || '').trim()
    if (existingReceiptId) continue
    const receiptId = crypto.randomUUID()
    const receiptItemId = crypto.randomUUID()
    const occurredAt = dayOnly(row?.occurred_at) || String(row?.occurred_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10)
    const note = String(row?.note || '').trim() || null
    const receiptUrl = String(row?.invoice_url || '').trim()
    const receiptUrls = receiptUrl ? [receiptUrl] : await listExpenseReceipts(row.scope, String(row.id || ''), db).then((items) => items.map((item: any) => String(item?.url || '').trim()).filter(Boolean))
    await db.query(
      `INSERT INTO expense_receipts (id, receipt_date, receipt_total_amount, currency, note, created_by, generated_from, created_at, updated_at)
       VALUES ($1, $2, $3, 'AUD', $4, $5, 'mzapp', COALESCE($6::timestamptz, now()), now())`,
      [receiptId, occurredAt, roundMoney(row?.amount || 0), note, actor, row?.created_at || null],
    )
    await replaceReceiptImages(db, receiptId, receiptUrls, user)
    await db.query(
      `INSERT INTO expense_receipt_items (id, receipt_id, line_no, scope, property_id, expense_name, amount, category, category_detail, note, created_at, updated_at)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()), now())`,
      [
        receiptItemId,
        receiptId,
        row.scope,
        row.scope === 'property' ? String(row?.property_id || '').trim() || null : null,
        String(row?.expense_name || '').trim() || String(row?.category_detail || row?.category || '').trim() || '未命名支出',
        roundMoney(row?.amount || 0),
        String(row?.category || '').trim() || 'other',
        String(row?.category_detail || '').trim() || null,
        note,
        row?.created_at || null,
      ],
    )
    if (row.scope === 'company') {
      await db.query(
        `UPDATE company_expenses
            SET receipt_id = $2,
                receipt_item_id = $3,
                invoice_url = $4
          WHERE id = $1`,
        [String(row.id || ''), receiptId, receiptItemId, receiptUrls[0] || null],
      )
    } else {
      await db.query(
        `UPDATE property_expenses
            SET receipt_id = $2,
                receipt_item_id = $3,
                invoice_url = $4
          WHERE id = $1`,
        [String(row.id || ''), receiptId, receiptItemId, receiptUrls[0] || null],
      )
    }
  }
}

async function replaceReceiptImages(db: any, receiptId: string, urls: string[], user: any) {
  await db.query('DELETE FROM expense_receipt_images WHERE receipt_id = $1', [receiptId])
  for (let index = 0; index < urls.length; index++) {
    await db.query(
      `INSERT INTO expense_receipt_images (id, receipt_id, url, sort_index, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [crypto.randomUUID(), receiptId, urls[index], index, mzappActorId(user)],
    )
  }
}

async function upsertReceiptItemRow(db: any, receiptId: string, item: any) {
  const itemId = String(item?.id || '').trim() || crypto.randomUUID()
  const existing = await db.query('SELECT id FROM expense_receipt_items WHERE id = $1 AND receipt_id = $2 LIMIT 1', [itemId, receiptId])
  if (existing?.rowCount) {
    await db.query(
      `UPDATE expense_receipt_items
          SET line_no = $3,
              scope = $4,
              property_id = $5,
              expense_name = $6,
              amount = $7,
              category = $8,
              category_detail = $9,
              note = $10,
              updated_at = now()
        WHERE id = $1
          AND receipt_id = $2`,
      [itemId, receiptId, item.line_no, item.scope, item.property_id || null, item.expense_name, item.amount, item.category, item.category_detail || null, item.note || null],
    )
  } else {
    await db.query(
      `INSERT INTO expense_receipt_items (id, receipt_id, line_no, scope, property_id, expense_name, amount, category, category_detail, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [itemId, receiptId, item.line_no, item.scope, item.property_id || null, item.expense_name, item.amount, item.category, item.category_detail || null, item.note || null],
    )
  }
  return itemId
}

async function softDeleteGeneratedExpensesByReceiptItem(db: any, receiptItemId: string, user: any) {
  const actor = mzappActorId(user)
  const now = new Date().toISOString()
  await db.query(
    `UPDATE company_expenses
        SET deleted_at = COALESCE(deleted_at, $2),
            deleted_by = COALESCE(deleted_by, $3),
            delete_source = COALESCE(delete_source, 'mzapp')
      WHERE receipt_item_id = $1
        AND deleted_at IS NULL`,
    [receiptItemId, now, actor],
  )
  await db.query(
    `UPDATE property_expenses
        SET deleted_at = COALESCE(deleted_at, $2),
            deleted_by = COALESCE(deleted_by, $3),
            delete_source = COALESCE(delete_source, 'mzapp')
      WHERE receipt_item_id = $1
        AND deleted_at IS NULL`,
    [receiptItemId, now, actor],
  )
}

async function upsertGeneratedExpenseFromReceiptItem(
  db: any,
  receipt: { id: string; receipt_date: string; note?: string | null },
  item: any,
  receiptUrls: string[],
  user: any,
) {
  const actor = mzappActorId(user)
  const occurredAt = dayOnly(receipt.receipt_date) || new Date().toISOString().slice(0, 10)
  const monthKey = occurredAt.slice(0, 7)
  if (item.scope === 'company') {
    await db.query(
      `UPDATE property_expenses
          SET deleted_at = COALESCE(deleted_at, now()),
              deleted_by = COALESCE(deleted_by, $2),
              delete_source = COALESCE(delete_source, 'mzapp')
        WHERE receipt_item_id = $1
          AND deleted_at IS NULL`,
      [item.id, actor],
    )
    const existing = await db.query(
      `SELECT id
         FROM company_expenses
        WHERE receipt_item_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC NULLS LAST
        LIMIT 1`,
      [item.id],
    )
    const expenseId = String(existing?.rows?.[0]?.id || '').trim() || crypto.randomUUID()
    const values = [
      expenseId,
      occurredAt,
      monthKey,
      item.amount,
      item.category,
      item.category === 'other' ? item.category_detail || null : item.category_detail || null,
      item.expense_name,
      item.note || null,
      receiptUrls[0] || null,
      actor,
      receipt.id,
      item.id,
    ]
    if (existing?.rowCount) {
      await db.query(
        `UPDATE company_expenses
            SET occurred_at = $2,
                due_date = $2,
                paid_date = $2,
                month_key = $3,
                amount = $4,
                currency = 'AUD',
                category = $5,
                category_detail = $6,
                expense_name = $7,
                note = $8,
                invoice_url = $9,
                created_by = COALESCE(created_by, $10),
                generated_from = 'mzapp',
                receipt_id = $11,
                receipt_item_id = $12,
                deleted_at = NULL,
                deleted_by = NULL,
                delete_source = NULL
          WHERE id = $1`,
        values,
      )
    } else {
      await db.query(
        `INSERT INTO company_expenses (id, occurred_at, due_date, paid_date, month_key, amount, currency, category, category_detail, expense_name, note, invoice_url, created_by, generated_from, receipt_id, receipt_item_id)
         VALUES ($1, $2, $2, $2, $3, $4, 'AUD', $5, $6, $7, $8, $9, $10, 'mzapp', $11, $12)`,
        values,
      )
    }
    await syncExpenseReceipts('company', expenseId, receiptUrls, user, db)
    return { scope: 'company' as const, expenseId }
  }
  await db.query(
    `UPDATE company_expenses
        SET deleted_at = COALESCE(deleted_at, now()),
            deleted_by = COALESCE(deleted_by, $2),
            delete_source = COALESCE(delete_source, 'mzapp')
      WHERE receipt_item_id = $1
        AND deleted_at IS NULL`,
    [item.id, actor],
  )
  const existing = await db.query(
    `SELECT id
       FROM property_expenses
      WHERE receipt_item_id = $1
        AND deleted_at IS NULL
      ORDER BY created_at DESC NULLS LAST
      LIMIT 1`,
    [item.id],
  )
  const expenseId = String(existing?.rows?.[0]?.id || '').trim() || crypto.randomUUID()
  const values = [
    expenseId,
    String(item.property_id || '').trim(),
    occurredAt,
    monthKey,
    item.amount,
    item.category,
    item.category === 'other' ? item.category_detail || null : item.category_detail || null,
    item.expense_name,
    item.note || null,
    receiptUrls[0] || null,
    actor,
    receipt.id,
    item.id,
  ]
  if (existing?.rowCount) {
    await db.query(
      `UPDATE property_expenses
          SET property_id = $2,
              occurred_at = $3,
              due_date = $3,
              paid_date = $3,
              month_key = $4,
              amount = $5,
              currency = 'AUD',
              category = $6,
              category_detail = $7,
              expense_name = $8,
              note = $9,
              invoice_url = $10,
              created_by = COALESCE(created_by, $11),
              generated_from = 'mzapp',
              receipt_id = $12,
              receipt_item_id = $13,
              deleted_at = NULL,
              deleted_by = NULL,
              delete_source = NULL
        WHERE id = $1`,
      values,
    )
  } else {
    await db.query(
      `INSERT INTO property_expenses (id, property_id, occurred_at, due_date, paid_date, month_key, amount, currency, category, category_detail, expense_name, note, invoice_url, created_by, generated_from, receipt_id, receipt_item_id)
       VALUES ($1, $2, $3, $3, $3, $4, $5, 'AUD', $6, $7, $8, $9, $10, $11, 'mzapp', $12, $13)`,
      values,
    )
  }
  await syncExpenseReceipts('property', expenseId, receiptUrls, user, db)
  return { scope: 'property' as const, expenseId }
}

async function mzappUploadExpenseReceipt(file: Express.Multer.File) {
  const ext = path.extname(String(file?.originalname || '')) || '.jpg'
  if (hasR2 && (file as any)?.buffer) {
    const key = `mzapp/expenses/${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`
    const buffer = Buffer.isBuffer((file as any).buffer) ? (file as any).buffer : Buffer.from((file as any).buffer || '')
    const mime = String(file?.mimetype || 'application/octet-stream')
    const uploaded = await r2Upload(key, mime, buffer)
    return uploaded
  }
  const filePath = String((file as any)?.path || '').trim()
  if (filePath) return `/uploads/${path.basename(filePath)}`
  throw new Error('upload_failed')
}

async function resolveReceiptImageInput(receiptUrl: string) {
  const raw = String(receiptUrl || '').trim()
  if (!raw) return null
  if (/^https?:\/\//i.test(raw) || /^data:/i.test(raw)) return raw
  const normalized = raw.startsWith('/') ? raw : `/${raw}`
  if (/^\/uploads\//i.test(normalized)) {
    const rel = normalized.replace(/^\/+/, '')
    const full = path.join(process.cwd(), rel)
    const buf = await fs.promises.readFile(full)
    const ext = path.extname(full).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    return `data:${mime};base64,${buf.toString('base64')}`
  }
  return raw
}

function tryParseJsonObject(raw: string) {
  const text = String(raw || '').trim()
  if (!text) return null
  try { return JSON.parse(text) } catch {}
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch {}
  return null
}

async function ocrExpenseReceipt(receiptUrl: string) {
  const apiKey = String(process.env.OPENAI_API_KEY || '').trim()
  const model = String(process.env.MZAPP_EXPENSE_OCR_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini').trim()
  const baseUrl = String(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/g, '')
  if (!apiKey) return { available: false, reason: 'ocr_not_configured', suggestion: {} }
  try {
    const imageInput = await resolveReceiptImageInput(receiptUrl)
    if (!imageInput) return { available: false, reason: 'receipt_not_accessible', suggestion: {} }
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You extract receipt data. Return JSON only with keys expense_name, amount, occurred_at. expense_name should be a short item or merchant description in Chinese when obvious, otherwise original text. amount should be a number without currency symbol. occurred_at must be YYYY-MM-DD when confident, otherwise null.',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Read this receipt image and extract the best guess for expense_name, amount, and occurred_at. If unsure, use null.' },
              { type: 'image_url', image_url: { url: imageInput } },
            ],
          },
        ],
      }),
    })
    if (!resp.ok) return { available: false, reason: 'ocr_provider_error', suggestion: {} }
    const data: any = await resp.json().catch(() => null)
    const raw = String(data?.choices?.[0]?.message?.content || '').trim()
    const parsed = tryParseJsonObject(raw) || {}
    const amount = Number(parsed?.amount)
    const occurredAt = dayOnly(parsed?.occurred_at)
    const suggestion = {
      expense_name: String(parsed?.expense_name || '').trim() || undefined,
      amount: Number.isFinite(amount) && amount > 0 ? Number(amount.toFixed(2)) : undefined,
      occurred_at: occurredAt || undefined,
    }
    const hasSuggestion = !!(suggestion.expense_name || suggestion.amount != null || suggestion.occurred_at)
    return { available: true, reason: hasSuggestion ? undefined : 'no_fields_extracted', suggestion }
  } catch {
    return { available: false, reason: 'ocr_provider_error', suggestion: {} }
  }
}

function isCleanerRole(user: any) {
  return hasRole(user, 'cleaner')
}

function isInspectorRole(user: any) {
  return hasRole(user, 'cleaning_inspector')
}

function isCleanerInspectorRole(user: any) {
  return hasRole(user, 'cleaner_inspector')
}

function isAssignedCheckinSiteExecutor(row: any, userId: string) {
  const assigneeId = String(row?.assignee_id || '').trim()
  const taskType = String(row?.task_type || row?.type || '').trim().toLowerCase()
  const inspectionScope = normalizeInspectionScope(row?.inspection_scope)
  return !!userId && !!assigneeId && assigneeId === userId && taskType === 'checkin_clean' && (inspectionScope === 'inspect_and_hang' || isCheckinKeyHandoverTask(row))
}

function canManageMzappLockboxVideoLegacy(user: any, row: any, userId: string) {
  if (isAssignedCheckinSiteExecutor(row, userId)) return true
  const inspectorId = String(row?.inspector_id || '').trim()
  return !!userId && !!inspectorId && inspectorId === userId
}

function normalizeParticipantActionIds(value: any) {
  const raw = Array.isArray(value)
    ? value
    : (typeof value === 'string' && value.trim().startsWith('['))
      ? (() => {
          try { return JSON.parse(value) } catch { return [] }
        })()
      : []
  return Array.from(new Set((Array.isArray(raw) ? raw : []).map((item) => String(item || '').trim()).filter(Boolean)))
    .filter((item) => WORK_TASK_PARTICIPANT_ACTION_IDS.has(item as any))
}

function canBasePerformWorkTaskAction(actionId: WorkTaskActionId, permissions: string[]) {
  const set = new Set((permissions || []).map((item) => String(item || '').trim()).filter(Boolean))
  const canStart = set.has('cleaning_app.tasks.start')
  const canFinish = set.has('cleaning_app.tasks.finish')
  const canInspect = set.has('cleaning_app.inspect.finish') || canFinish
  const canMedia = set.has('cleaning_app.media.upload') || canStart || canFinish || canInspect
  if (actionId === 'upload_access_video') return canFinish && canMedia
  if (actionId === 'submit_inspection') return canInspect && canMedia
  if (actionId === 'upload_key_photo') return canStart && canMedia
  if (actionId === 'fill_supplies' || actionId === 'complete_cleaning') return canFinish
  if (actionId === 'report_issue') return set.has('cleaning_app.issues.report')
  if (actionId === 'mark_guest_checkout') return true
  return false
}

async function userHasManualWorkTaskAction(
  user: any,
  userId: string,
  sourceType: string,
  sourceId: string,
  actionId: WorkTaskActionId,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (!hasPg || !executor) return false
  const uid = String(userId || '').trim()
  const st = String(sourceType || '').trim()
  const sid = String(sourceId || '').trim()
  if (!uid || !st || !sid) return false
  const permissions = await listPermissionCodesForUser(user)
  if (!canBasePerformWorkTaskAction(actionId, permissions)) return false
  assertR5TaskRuntimeSchemaReady()
  const r = await executor.query(
    `SELECT action_ids
       FROM work_task_participants
      WHERE source_type = $1
        AND source_id = $2
        AND user_id = $3
        AND source_relation = 'manual'
      FOR SHARE`,
    [st, sid, uid],
  )
  return (r?.rows || []).some((row: any) => {
    const ids = normalizeParticipantActionIds(row?.action_ids)
    return ids.includes('*') || ids.includes(actionId)
  })
}

async function canManageMzappLockboxVideo(
  user: any,
  row: any,
  userId: string,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (canManageMzappLockboxVideoLegacy(user, row, userId)) return true
  return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'upload_access_video', executor)
}

async function canSubmitMzappSelfCompleteLockboxVideo(
  user: any,
  row: any,
  userId: string,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (effectiveInspectionMode(row) !== 'self_complete') return false
  const cleanerId = String(row?.cleaner_id || '').trim()
  const assigneeId = String(row?.assignee_id || '').trim()
  if (userId && (cleanerId === userId || assigneeId === userId)) return true
  return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'upload_access_video', executor)
}

async function canSubmitMzappInspection(
  user: any,
  row: any,
  userId: string,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (isCleaningTaskInspectionSubmitParticipant(row, userId)) return true
  return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'submit_inspection', executor)
}

async function canSubmitMzappSelfCompleteRestock(
  user: any,
  row: any,
  userId: string,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (effectiveInspectionMode(row) !== 'self_complete') return false
  const cleanerId = String(row?.cleaner_id || '').trim()
  const assigneeId = String(row?.assignee_id || '').trim()
  if (userId && (cleanerId === userId || assigneeId === userId)) return true
  if (await userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'fill_supplies', executor)) return true
  return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'complete_cleaning', executor)
}

async function canSubmitMzappRestockProof(
  user: any,
  row: any,
  userId: string,
  executor: { query: (sql: string, params?: any[]) => Promise<any> } | null = pgPool,
) {
  if (await canSubmitMzappInspection(user, row, userId, executor)) return true
  return canSubmitMzappSelfCompleteRestock(user, row, userId, executor)
}

async function canViewMzappRestockProof(user: any, row: any, userId: string) {
  if (canViewAll(user)) return true
  return canSubmitMzappRestockProof(user, row, userId)
}

export async function canViewMzappInspectionMedia(user: any, row: any, userId: string) {
  if (canViewAll(user)) return true
  return canSubmitMzappInspection(user, row, userId)
}

export type MzappInspectionPhotoSubmission = {
  status: 'submitted' | 'none' | 'unavailable'
  submit_id: string | null
  saved_at: string | null
}

export async function loadMzappInspectionPhotoSubmission(
  executor: { query: (sql: string, params?: any[]) => Promise<any> },
  cleaningTaskId: string,
): Promise<MzappInspectionPhotoSubmission> {
  const sourceId = String(cleaningTaskId || '').trim()
  if (!sourceId) return { status: 'none', submit_id: null, saved_at: null }
  try {
    const receipt = await executor.query(
      `SELECT submit_id, created_at, updated_at
         FROM app_submit_receipts
        WHERE scope_type = 'cleaning_task_inspection_photos'
          AND scope_id = $1
          AND step_key = 'save_inspection_photos'
        ORDER BY updated_at DESC, created_at DESC
        LIMIT 1`,
      [sourceId],
    )
    const row = receipt?.rows?.[0] || null
    if (!row) return { status: 'none', submit_id: null, saved_at: null }
    return {
      status: 'submitted',
      submit_id: String(row.submit_id || '').trim() || null,
      saved_at: row.updated_at ? String(row.updated_at) : row.created_at ? String(row.created_at) : null,
    }
  } catch (error: any) {
    // Older isolated/dev databases may not have the idempotency receipt table.
    // Keep the media read available, but never infer a formal submission there.
    if (String(error?.code || '') === '42P01') {
      return { status: 'unavailable', submit_id: null, saved_at: null }
    }
    throw error
  }
}

export function canViewMzappLockboxVideo(user: any) {
  if (canViewAll(user)) return true
  return isInspectorRole(user) || isCleanerInspectorRole(user)
}

export async function canViewMzappRecordedCleaningMedia(user: any, row: any, userId: string, mediaType: unknown) {
  const type = String(mediaType || '').trim()
  if (!type) return false
  if (
    type === 'inspection_unclean'
    && hasRole(user, 'customer_service')
    && !canViewMzappInspectionUncleanMedia(user)
  ) return false
  const uid = String(userId || '').trim()
  if (uid && String(row?.uploader_id || '').trim() === uid) return true
  if (type === 'lockbox_video') {
    if (!canViewMzappLockboxVideo(user)) return false
    if (canViewAll(user)) return true
    const taskUserIds = [row?.cleaner_id, row?.inspector_id, row?.assignee_id]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
    if (userId && taskUserIds.includes(userId)) return true
    return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'upload_access_video')
  }
  if (type === 'consumable_item_photo' && hasPg && pgPool && uid) {
    const evidence = await pgPool.query(
      `SELECT 1
         FROM work_task_action_audits audit
        WHERE audit.source_type = 'cleaning_tasks'
          AND audit.source_id::text = $1::text
          AND COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $2::text
          AND ${cleaningCompletionAuditWhereSql('audit')}
        LIMIT 1`,
      [String(row?.id || '').trim(), uid],
    )
    if (evidence?.rowCount) return true
  }
  return canViewFormPhotoTaskRows(user, [row], userId)
}

export async function canViewMzappOfflineWorkTaskMedia(user: any, row: any, userId: string) {
  if (await canViewAllWorkTasks(user)) return true
  const uid = String(userId || '').trim()
  const taskId = String(row?.id || '').trim()
  if (!uid || !taskId) return false
  if (String(row?.assignee_id || '').trim() === uid) return true
  if ((Array.isArray(row?.work_record_actor_user_ids) ? row.work_record_actor_user_ids : [])
    .some((value: any) => String(value || '').trim() === uid)) return true
  if (!hasPg || !pgPool) return false
  try {
    const result = await pgPool.query(
      `SELECT 1
         FROM work_task_participants
        WHERE source_type = 'work_tasks'
          AND source_id = $1
          AND user_id = $2
          AND source_relation = 'manual'
        LIMIT 1`,
      [taskId, uid],
    )
    return Boolean(result?.rowCount)
  } catch {
    return false
  }
}

export type PropertyFeedbackSourceTaskAccess = {
  exists: boolean
  canViewHistory: boolean
  canCreate: boolean
  feedbackSource: 'cleaning_feedback' | 'inspection_feedback' | 'manager_feedback' | null
}

export function propertyFeedbackSourceTaskCapabilities(user: any, task: any): Omit<PropertyFeedbackSourceTaskAccess, 'exists'> {
  const userId = String(user?.sub || '').trim()
  if (!userId || !task) return { canViewHistory: false, canCreate: false, feedbackSource: null }
  if (canViewAll(user)) return { canViewHistory: true, canCreate: true, feedbackSource: 'manager_feedback' }
  const directParticipantIds = [task.cleaner_id, task.inspector_id, task.assignee_id]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
  const directParticipant = directParticipantIds.includes(userId)
  const originalExecutor = task.has_execution_evidence === true
  const canViewHistory = directParticipant || task.is_manual_participant === true || originalExecutor
  const canCreate = directParticipant || task.can_manual_report === true || originalExecutor
  const assignedInspectionActor = String(task.assignee_id || '').trim() === userId
    && !String(task.cleaner_id || '').trim()
    && (isInspectorRole(user) || isCleanerInspectorRole(user))
  const inspectionActor = String(task.inspector_id || '').trim() === userId
    || task.has_inspection_evidence === true
    || assignedInspectionActor
  return {
    canViewHistory,
    canCreate,
    feedbackSource: canCreate ? (inspectionActor ? 'inspection_feedback' : 'cleaning_feedback') : null,
  }
}

export async function propertyFeedbackSourceTaskAccess(
  user: any,
  propertyId: string,
  sourceTaskId: string,
  queryClient: any = pgPool,
): Promise<PropertyFeedbackSourceTaskAccess> {
  const denied: PropertyFeedbackSourceTaskAccess = {
    exists: false,
    canViewHistory: false,
    canCreate: false,
    feedbackSource: null,
  }
  const taskId = String(sourceTaskId || '').trim()
  const scopedPropertyId = String(propertyId || '').trim()
  const userId = String(user?.sub || '').trim()
  if (!taskId || !scopedPropertyId || !userId || !hasPg || !queryClient) return denied
  const result = await queryClient.query(
    `SELECT t.id::text AS id,
            COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
            t.cleaner_id::text AS cleaner_id,
            t.inspector_id::text AS inspector_id,
            t.assignee_id::text AS assignee_id,
            EXISTS (
              SELECT 1
                FROM work_task_participants participant
               WHERE participant.source_type = 'cleaning_tasks'
                 AND participant.source_id = t.id::text
                 AND participant.user_id = $3
                 AND participant.source_relation = 'manual'
            ) AS is_manual_participant,
            EXISTS (
              SELECT 1
                FROM work_task_participants participant
               WHERE participant.source_type = 'cleaning_tasks'
                 AND participant.source_id = t.id::text
                 AND participant.user_id = $3
                 AND participant.source_relation = 'manual'
                 AND (participant.action_ids ? '*' OR participant.action_ids ? 'report_issue')
            ) AS can_manual_report,
            EXISTS (
              SELECT 1
                FROM work_task_action_audits audit
               WHERE audit.source_type = 'cleaning_tasks'
                 AND audit.source_id::text = t.id::text
                 AND COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3
                 AND (${cleaningCompletionAuditWhereSql('audit')} OR ${inspectionSubmissionAuditWhereSql('audit')})
            ) AS has_execution_evidence,
            EXISTS (
              SELECT 1
                FROM work_task_action_audits audit
               WHERE audit.source_type = 'cleaning_tasks'
                 AND audit.source_id::text = t.id::text
                 AND COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3
                 AND ${inspectionSubmissionAuditWhereSql('audit')}
            ) AS has_inspection_evidence
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
      WHERE t.id::text = $1
        AND COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $2
        AND ${activeCleaningTaskWhereSql('t')}
      LIMIT 1`,
    [taskId, scopedPropertyId, userId],
  )
  const task = result?.rows?.[0] || null
  if (!task) return denied
  const identityCapabilities = propertyFeedbackSourceTaskCapabilities(user, task)
  const hasReportPermission = identityCapabilities.canCreate
    ? await userHasAnyPerm(user, ['cleaning_app.issues.report'])
    : false
  return {
    exists: true,
    ...identityCapabilities,
    canCreate: identityCapabilities.canCreate && hasReportPermission,
    feedbackSource: identityCapabilities.canCreate && hasReportPermission ? identityCapabilities.feedbackSource : null,
  }
}

export async function canViewMzappPropertyFeedback(user: any, row: any, userId: string) {
  const uid = String(user?.sub || userId || '').trim()
  if (!uid) return false
  const sourceTaskId = String(row?.source_task_id || '').trim()
  const propertyId = String(row?.property_id || '').trim()
  if (sourceTaskId) {
    if (!propertyId) return false
    try {
      return (await propertyFeedbackSourceTaskAccess(user, propertyId, sourceTaskId)).canViewHistory
    } catch {
      return false
    }
  }
  // Legacy feedback without an exact source task stays manager-only. Field
  // workers must never gain history/media access from creator id alone.
  return canViewAll(user)
}

export function canViewMzappHistoricalWorkRecordMedia(
  user: any,
  row: any,
  userId: string,
  requestedWorkTaskId: string,
) {
  const canonicalWorkTaskId = String(row?.work_task_id || '').trim()
  const requestedId = String(requestedWorkTaskId || '').trim()
  if (!canonicalWorkTaskId || !requestedId || canonicalWorkTaskId !== requestedId) return false
  if (roleNamesOf(user).some((role) => ['admin', 'offline_manager', 'customer_service'].includes(role))) return true
  const actorUserId = String(row?.work_record_actor_user_id || '').trim()
  return Boolean(userId && actorUserId && userId === actorUserId)
}

async function canViewMzappTaskConsumables(user: any, row: any, userId: string) {
  if (canViewAll(user)) return true
  const inspectorId = String(row?.inspector_id || '').trim()
  const cleanerId = String(row?.cleaner_id || '').trim()
  const assigneeId = String(row?.assignee_id || '').trim()
  if (userId && (inspectorId === userId || cleanerId === userId || assigneeId === userId)) return true
  return userHasManualWorkTaskAction(user, userId, 'cleaning_tasks', String(row?.id || '').trim(), 'fill_supplies')
}

export async function canViewMzappGuestLuggageNoticeMedia(
  user: any,
  row: any,
  userId: string,
  requestedWorkTaskId?: string | null,
  requestedSourceIds?: string[] | null,
) {
  if (canViewAll(user) || canEditGuestLuggage(user)) return true
  const viewerId = String(userId || '').trim()
  const propertyId = String(row?.property_id || '').trim()
  const taskDate = String(row?.task_date || '').slice(0, 10)
  const workTaskId = String(requestedWorkTaskId || '').trim()
  const sourceIds = Array.from(new Set((Array.isArray(requestedSourceIds) ? requestedSourceIds : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .slice(0, 2)))
  const hasExactHistoricalContext = /^cleaning_tasks_[a-z_]+:.+::record:/i.test(workTaskId) && sourceIds.length > 0
  if (!propertyId || !/^\d{4}-\d{2}-\d{2}$/.test(taskDate) || !viewerId || !hasPg || !pgPool) return false
  try {
    const assigned = await pgPool.query(
      `SELECT 1
         FROM cleaning_tasks t
         LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
        WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
          AND COALESCE(t.task_date, t.date)::date = $2::date
          AND ${activeCleaningTaskWhereSql('t')}
          AND (
            $3::text = ANY(ARRAY[t.cleaner_id::text, t.inspector_id::text, t.assignee_id::text])
            OR (
              $5::boolean
              AND t.id::text = ANY($4::text[])
              AND EXISTS (
                SELECT 1
                  FROM work_task_action_audits audit
                 WHERE audit.source_type = 'cleaning_tasks'
                   AND audit.source_id::text = t.id::text
                   AND COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3::text
                   AND (
                     ${cleaningCompletionAuditWhereSql('audit')}
                     OR ${inspectionSubmissionAuditWhereSql('audit')}
                   )
              )
            )
          )
        LIMIT 1`,
      [propertyId, taskDate, viewerId, sourceIds, hasExactHistoricalContext],
    )
    return Boolean(assigned?.rowCount)
  } catch {
    return false
  }
}

async function refreshAutoExpenseSourceSummary(refType: 'maintenance' | 'deep_cleaning', row: any, client: any = pgPool) {
  if (!hasPg || !pgPool) return
  const refId = String(row?.id || '').trim()
  if (!refId) return
  const sourceSummary = refType === 'maintenance' ? maintenanceSourceSummary(row) : deepCleaningSourceSummary(row)
  try {
    await client.query(
      `UPDATE property_expenses
          SET source_summary = $3
        WHERE ref_type = $1
          AND ref_id = $2
          AND is_auto = true
          AND COALESCE(manual_override, false) = false`,
      [refType, refId, sourceSummary || null],
    )
  } catch (error) {
    if (client !== pgPool) throw error
  }
  try {
    await client.query(
      `UPDATE company_expenses
          SET source_summary = $3
        WHERE ref_type = $1
          AND ref_id = $2
          AND is_auto = true
          AND COALESCE(manual_override, false) = false`,
      [refType, refId, sourceSummary || null],
    )
  } catch (error) {
    if (client !== pgPool) throw error
  }
}

async function listKeysHungNotificationUserIds(actorId?: string) {
  if (!hasPg || !pgPool) return []
  const { listManagerUserIds, excludeUserIds } = require('./notifications')
  const managerUsers = await listManagerUserIds({ roles: ['admin', 'offline_manager', 'customer_service'] })
  return excludeUserIds(managerUsers, actorId)
}

async function listConsumablesManagerNotificationUserIds(actorId?: string) {
  if (!hasPg || !pgPool) return []
  const { listManagerUserIds, excludeUserIds } = require('./notifications')
  const managerUsers = await listManagerUserIds({ roles: ['admin', 'offline_manager'] })
  return excludeUserIds(managerUsers, actorId)
}

async function listInspectionPhotoUrls(taskId: string) {
  if (!hasPg || !pgPool) return []
  try {
    const r = await pgPool.query(
      `SELECT url
       FROM cleaning_task_media
       WHERE task_id = $1
         AND type LIKE 'inspection_%'
         AND COALESCE(url, '') <> ''
       ORDER BY captured_at ASC NULLS LAST, created_at ASC NULLS LAST, id ASC`,
      [String(taskId || '').trim()],
    )
    return Array.from(new Set((r?.rows || []).map((row: any) => String(row?.url || '').trim()).filter(Boolean)))
  } catch {
    return []
  }
}

async function resolveCleaningTaskPropertyCode(taskId: string) {
  if (!hasPg || !pgPool) return ''
  try {
    const r = await pgPool.query(
      `SELECT COALESCE(p_id.code::text, p_code.code::text, t.property_id::text) AS property_code
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE t.id::text = $1::text
       LIMIT 1`,
      [String(taskId || '').trim()],
    )
    return String(r?.rows?.[0]?.property_code || '').trim()
  } catch {
    return ''
  }
}

function mapCleaningTaskStatus(v: any): string {
  const s = String(v ?? '').trim().toLowerCase()
  if (!s) return 'todo'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'keys_hung') return 'keys_hung'
  if (s === 'done' || s === 'completed' || s === 'cleaned' || s === 'restocked' || s === 'inspected' || s === 'ready') return 'done'
  if (s === 'in_progress' || s === 'cleaning') return 'in_progress'
  if (s === 'assigned' || s === 'scheduled') return 'assigned'
  return 'todo'
}

function summaryFromCleaningTimes(checkoutTime: any, checkinTime: any) {
  const out: string[] = []
  const co = String(checkoutTime || '').trim()
  const ci = String(checkinTime || '').trim()
  if (co) out.push(`${co}退房`)
  if (ci) out.push(`${ci}入住`)
  return out.join(' ')
}

function cleaningType(taskType: any): 'checkout' | 'checkin' | 'stayover' | 'other' {
  const s = String(taskType || '').trim().toLowerCase()
  if (s === 'checkout_clean') return 'checkout'
  if (s === 'checkin_clean') return 'checkin'
  if (s === 'stayover_clean') return 'stayover'
  return 'other'
}

function parseYmd(s0: any) {
  const s = String(s0 || '').trim().slice(0, 10)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null
  return { y, m: mo, d }
}

function daysBetweenYmd(a0: any, b0: any) {
  const a = parseYmd(a0)
  const b = parseYmd(b0)
  if (!a || !b) return null
  const ta = Date.UTC(a.y, a.m - 1, a.d, 12, 0, 0)
  const tb = Date.UTC(b.y, b.m - 1, b.d, 12, 0, 0)
  return Math.round((tb - ta) / 86400000)
}

function clampInt(n0: any, min: number, max: number) {
  const n = Number(n0)
  if (!Number.isFinite(n)) return null
  const v = Math.max(min, Math.min(max, Math.trunc(n)))
  return v
}

function computeStayedRemaining(params: { checkin: any; checkout: any; taskDate: any; nightsTotal: any }) {
  const total0 = params.nightsTotal == null ? daysBetweenYmd(params.checkin, params.checkout) : Number(params.nightsTotal)
  if (!Number.isFinite(total0 as any)) return { stayed: null as number | null, remaining: null as number | null }
  const total = Math.max(0, Math.trunc(total0 as any))
  const stayed0 = daysBetweenYmd(params.checkin, params.taskDate)
  const stayed = stayed0 == null ? null : clampInt(stayed0, 0, total)
  const remaining = stayed == null ? null : Math.max(0, total - stayed)
  return { stayed, remaining }
}

function firstNonEmpty(...vals: any[]) {
  for (const v of vals) {
    const s = String(v ?? '').trim()
    if (s) return s
  }
  return null
}

function normalizeTimeOrDefault(v: any, fallback: string) {
  const s = String(v ?? '').trim()
  return s || fallback
}

let workTasksSchemaReady = false

async function assertWorkTasksSchemaReady() {
  if (!hasPg || !pgPool) return
  assertMaintenanceRuntimeSchemaReady()
  if (workTasksSchemaReady) return
  await assertMaintenanceWorkflowSchemaReady(pgPool)
  workTasksSchemaReady = true
}

function sendMaintenanceRuntimeSchemaNotReady(res: any, error: unknown) {
  if (!(error instanceof MaintenanceRuntimeSchemaNotReady)) return false
  res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })
  return true
}
function workTaskSourceRefs(task: any) {
  const sourceType = String(task?.source_type || '').trim()
  const ids = Array.from(new Set([
    task?.source_id,
    ...(Array.isArray(task?.source_ids) ? task.source_ids : []),
    ...(Array.isArray(task?.active_source_ids) ? task.active_source_ids : []),
  ].map((item) => String(item || '').trim()).filter(Boolean)))
  if (!sourceType || !ids.length) return []
  return ids.map((sourceId) => ({ source_type: sourceType, source_id: sourceId }))
}

function legacyWorkTaskParticipants(task: any): WorkTaskParticipant[] {
  const sourceType = String(task?.source_type || '').trim()
  const sourceId = String(task?.source_id || '').trim()
  const taskKind = String(task?.task_kind || '').trim().toLowerCase()
  const executionRole = String(task?.execution_role || '').trim().toLowerCase()
  const isExecution = taskKind === 'execution' || executionRole === 'execution' || isKeyOrPasswordActionSemantics(task?.execution_semantics)
  const rows: WorkTaskParticipant[] = []
  const add = (userId: any, participantRole: WorkTaskParticipant['participant_role'], actionIds: WorkTaskActionId[]) => {
    const id = String(userId || '').trim()
    if (!id) return
    rows.push({
      user_id: id,
      participant_role: participantRole,
      action_ids: actionIds,
      source_relation: 'legacy',
      source_type: sourceType || null,
      source_id: sourceId || null,
    })
  }
  if (sourceType !== 'cleaning_tasks') {
    add(task?.assignee_id, 'assignee', ['fill_supplies', 'complete_cleaning', 'report_issue'])
    return rows
  }
  if (taskKind === 'cleaning') {
    const cleanerActions: WorkTaskActionId[] = ['upload_key_photo', 'fill_supplies', 'complete_cleaning', 'report_issue']
    if (effectiveInspectionMode(task) === 'self_complete' && cleaningType(task?.task_type) !== 'stayover') {
      cleanerActions.splice(3, 0, 'upload_access_video')
    }
    add(task?.cleaner_id || task?.assignee_id, 'cleaner', cleanerActions)
  }
  if (taskKind === 'inspection') add(task?.inspector_id || task?.assignee_id, 'inspector', ['submit_inspection', 'upload_access_video', 'report_issue'])
  if (isExecution) add(task?.assignee_id || task?.inspector_id, 'assignee', ['upload_access_video', 'report_issue'])
  return rows
}

async function loadManualWorkTaskParticipantsByRef(tasks: any[]) {
  const map = new Map<string, WorkTaskParticipant[]>()
  if (!hasPg || !pgPool || !tasks.length) return map
  const refs = tasks.flatMap(workTaskSourceRefs)
  const sourceTypes = Array.from(new Set(refs.map((ref) => ref.source_type).filter(Boolean)))
  if (!sourceTypes.length) return map
  assertR5TaskRuntimeSchemaReady()
  for (const sourceType of sourceTypes) {
    const sourceIds = Array.from(new Set(refs.filter((ref) => ref.source_type === sourceType).map((ref) => ref.source_id).filter(Boolean)))
    if (!sourceIds.length) continue
    const r = await pgPool.query(
      `SELECT id,
              source_type,
              source_id,
              user_id,
              participant_role,
              action_ids,
              source_relation,
              created_by,
              updated_by,
              created_at,
              updated_at
         FROM work_task_participants
        WHERE source_type = $1
          AND source_id = ANY($2::text[])
          AND source_relation = 'manual'
        ORDER BY created_at ASC, id ASC`,
      [sourceType, sourceIds],
    )
    for (const row of r?.rows || []) {
      const key = `${String(row.source_type || '')}:${String(row.source_id || '')}`
      const list = map.get(key) || []
      list.push({
        user_id: String(row.user_id || ''),
        participant_role: String(row.participant_role || 'collaborator'),
        action_ids: normalizeParticipantActionIds(row.action_ids),
        source_relation: 'manual',
        source_type: String(row.source_type || ''),
        source_id: String(row.source_id || ''),
      })
      map.set(key, list)
    }
  }
  return map
}

function attachWorkTaskParticipants(task: any, manualByRef: Map<string, WorkTaskParticipant[]>) {
  const manual = workTaskSourceRefs(task).flatMap((ref) => manualByRef.get(`${ref.source_type}:${ref.source_id}`) || [])
  return {
    ...task,
    participants: [
      ...legacyWorkTaskParticipants(task),
      ...manual,
    ],
  }
}

let guestLuggageEnsured = false
let guestLuggageEnsuring: Promise<void> | null = null

async function ensureGuestLuggageTables() {
  if (!hasPg || !pgPool) return
  if (guestLuggageEnsured) return
  if (guestLuggageEnsuring) return guestLuggageEnsuring
  guestLuggageEnsuring = (async () => {
    await pgPool.query(`CREATE TABLE IF NOT EXISTS guest_luggage_notices (
      id text PRIMARY KEY,
      property_id text NOT NULL,
      task_date date NOT NULL,
      note text,
      photo_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
      version integer NOT NULL DEFAULT 1,
      created_by text,
      updated_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(property_id, task_date)
    );`)
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_guest_luggage_notices_task ON guest_luggage_notices(task_date, property_id);`)
    await pgPool.query(`CREATE TABLE IF NOT EXISTS guest_luggage_acknowledgements (
      notice_id text NOT NULL REFERENCES guest_luggage_notices(id) ON DELETE CASCADE,
      user_id text NOT NULL,
      notice_version integer NOT NULL,
      acknowledged_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(notice_id, user_id)
    );`)
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_guest_luggage_ack_user ON guest_luggage_acknowledgements(user_id, acknowledged_at DESC);`)
    guestLuggageEnsured = true
  })()
    .catch((e) => {
      guestLuggageEnsured = false
      guestLuggageEnsuring = null
      throw e
    })
    .finally(() => {
      guestLuggageEnsuring = null
    })
  return guestLuggageEnsuring
}

function canEditGuestLuggage(user: any) {
  return canEditGuestLuggageForRoles(roleNamesOf(user))
}

function melbourneToday() {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

function melbourneDateOnly(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const result = `${mapped.year}-${mapped.month}-${mapped.day}`
  return /^\d{4}-\d{2}-\d{2}$/.test(result) ? result : null
}

async function resolveGuestLuggageTaskScope(taskIds0: string[], client: any = pgPool) {
  const taskIds = Array.from(new Set((taskIds0 || []).map((x) => String(x || '').trim()).filter(Boolean)))
  if (!taskIds.length || !client) throw new Error('missing task ids')
  const result = await client.query(
    `SELECT t.id::text AS id,
            COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
            COALESCE(p_id.code::text, p_code.code::text, t.property_id::text) AS property_code,
            COALESCE(t.task_date, t.date)::text AS task_date,
            t.assignee_id::text AS assignee_id,
            t.cleaner_id::text AS cleaner_id,
            t.inspector_id::text AS inspector_id,
            lower(COALESCE(t.task_type, '')) AS task_type
     FROM cleaning_tasks t
     LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
     LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
     WHERE t.id::text = ANY($1::text[])
       AND ${activeCleaningTaskWhereSql('t')}`,
    [taskIds],
  )
  const rows = result?.rows || []
  if (rows.length !== taskIds.length) throw new Error('invalid task ids')
  const propertyIds = Array.from(new Set<string>(rows.map((row: any) => String(row.property_id || '').trim()).filter(Boolean)))
  const taskDates = Array.from(new Set<string>(rows.map((row: any) => String(row.task_date || '').slice(0, 10)).filter(Boolean)))
  if (propertyIds.length !== 1 || taskDates.length !== 1) throw new Error('tasks must belong to the same property and date')
  return {
    taskIds,
    rows,
    propertyId: propertyIds[0],
    propertyCode: String(rows[0]?.property_code || '').trim(),
    taskDate: taskDates[0],
  }
}

async function loadGuestLuggageNotice(noticeId: string, viewerUserId: string, client: any = pgPool) {
  if (!client) return null
  const noticeResult = await client.query(
    `SELECT id, property_id::text AS property_id, task_date::text AS task_date, note, photo_urls, version,
            created_by, updated_by, created_at::text AS created_at, updated_at::text AS updated_at
     FROM guest_luggage_notices
     WHERE id = $1
     LIMIT 1`,
    [noticeId],
  )
  const row = noticeResult?.rows?.[0] || null
  if (!row) return null
  const version = Number(row.version || 1)
  const assignments = await client.query(
    `WITH assigned AS (
       SELECT 'cleaner'::text AS role_kind,
              COALESCE(t.cleaner_id::text, t.assignee_id::text) AS user_id
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
         AND COALESCE(t.task_date, t.date)::date = $2::date
         AND ${activeCleaningTaskWhereSql('t')}
       UNION ALL
       SELECT 'inspector'::text AS role_kind, t.inspector_id::text AS user_id
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
         AND COALESCE(t.task_date, t.date)::date = $2::date
         AND ${activeCleaningTaskWhereSql('t')}
     )
     SELECT DISTINCT a.role_kind, a.user_id,
            COALESCE(NULLIF(TRIM(u.username), ''), NULLIF(TRIM(u.legal_name), ''), NULLIF(TRIM(u.email), ''), a.user_id) AS user_name,
            ack.acknowledged_at::text AS acknowledged_at
     FROM assigned a
     LEFT JOIN users u ON u.id::text = a.user_id
     LEFT JOIN guest_luggage_acknowledgements ack
       ON ack.notice_id = $3
      AND ack.user_id = a.user_id
      AND ack.notice_version = $4
     WHERE COALESCE(a.user_id, '') <> ''
     ORDER BY a.role_kind, user_name`,
    [String(row.property_id || ''), String(row.task_date || '').slice(0, 10), noticeId, version],
  )
  return guestLuggageNoticeDetailFromRow(row, assignments?.rows || [], viewerUserId)
}

function guestLuggageNoticeDetailFromRow(row: any, assignmentRows: any[], viewerUserId: string) {
  const version = Number(row?.version || 1)
  const cleaners: any[] = []
  const inspectors: any[] = []
  for (const item of assignmentRows || []) {
    const mapped = {
      user_id: String(item.user_id || ''),
      user_name: String(item.user_name || item.user_id || ''),
      acknowledged: !!item.acknowledged_at,
      acknowledged_at: item.acknowledged_at ? String(item.acknowledged_at) : null,
    }
    if (String(item.role_kind || '') === 'inspector') inspectors.push(mapped)
    else cleaners.push(mapped)
  }
  const currentUserAcknowledged = [...cleaners, ...inspectors].some(
    (item) => item.user_id === viewerUserId && item.acknowledged,
  )
  return {
    id: String(row.id || ''),
    property_id: String(row.property_id || ''),
    task_date: String(row.task_date || '').slice(0, 10),
    note: row.note == null ? null : String(row.note || ''),
    photo_urls: normalizeStoredPhotoUrls(row.photo_urls),
    version,
    created_by: row.created_by == null ? null : String(row.created_by || ''),
    updated_by: row.updated_by == null ? null : String(row.updated_by || ''),
    created_at: row.created_at ? String(row.created_at) : null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
    current_user_acknowledged: currentUserAcknowledged,
    acknowledgements: { cleaners, inspectors },
  }
}

export async function loadGuestLuggageNoticesForWorkTasks(rows0: any[], viewerUserId: string, client: any = pgPool) {
  if (!client) return []
  const rows = (rows0 || []).filter((row: any) => String(row?.id || '').trim())
  if (!rows.length) return []

  const noticeIds = rows.map((row: any) => String(row.id || '').trim())
  const propertyIds = rows.map((row: any) => String(row.property_id || '').trim())
  const taskDates = rows.map((row: any) => String(row.task_date || '').slice(0, 10))
  const versions = rows.map((row: any) => Math.max(1, Number(row.version || 1)))
  const assignments = await client.query(
    `WITH notices AS (
       SELECT n.notice_id, n.property_id, n.task_date, n.notice_version
       FROM unnest($1::text[], $2::text[], $3::date[], $4::integer[])
         AS n(notice_id, property_id, task_date, notice_version)
     ), assigned AS (
       SELECT n.notice_id,
              'cleaner'::text AS role_kind,
              COALESCE(t.cleaner_id::text, t.assignee_id::text) AS user_id
       FROM notices n
       JOIN cleaning_tasks t ON COALESCE(t.task_date, t.date)::date = n.task_date
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = n.property_id
         AND ${activeCleaningTaskWhereSql('t')}
       UNION ALL
       SELECT n.notice_id,
              'inspector'::text AS role_kind,
              t.inspector_id::text AS user_id
       FROM notices n
       JOIN cleaning_tasks t ON COALESCE(t.task_date, t.date)::date = n.task_date
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = n.property_id
         AND ${activeCleaningTaskWhereSql('t')}
     )
     SELECT DISTINCT a.notice_id, a.role_kind, a.user_id,
            COALESCE(NULLIF(TRIM(u.username), ''), NULLIF(TRIM(u.legal_name), ''), NULLIF(TRIM(u.email), ''), a.user_id) AS user_name,
            ack.acknowledged_at::text AS acknowledged_at
     FROM assigned a
     JOIN notices n ON n.notice_id = a.notice_id
     LEFT JOIN users u ON u.id::text = a.user_id
     LEFT JOIN guest_luggage_acknowledgements ack
       ON ack.notice_id = n.notice_id
      AND ack.user_id = a.user_id
      AND ack.notice_version = n.notice_version
     WHERE COALESCE(a.user_id, '') <> ''
     ORDER BY a.notice_id, a.role_kind, user_name`,
    [noticeIds, propertyIds, taskDates, versions],
  )
  const assignmentsByNoticeId = new Map<string, any[]>()
  for (const item of assignments?.rows || []) {
    const noticeId = String(item.notice_id || '').trim()
    if (!noticeId) continue
    const list = assignmentsByNoticeId.get(noticeId) || []
    list.push(item)
    assignmentsByNoticeId.set(noticeId, list)
  }
  return rows.map((row: any) => guestLuggageNoticeDetailFromRow(
    row,
    assignmentsByNoticeId.get(String(row.id || '').trim()) || [],
    viewerUserId,
  ))
}

async function listGuestLuggageRecipients(propertyId: string, taskDate: string) {
  if (!pgPool) return []
  const taskUsers = await pgPool.query(
    `SELECT t.cleaner_id::text AS cleaner_id, t.inspector_id::text AS inspector_id, t.assignee_id::text AS assignee_id
     FROM cleaning_tasks t
     LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
     LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
     WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
       AND COALESCE(t.task_date, t.date)::date = $2::date
       AND ${activeCleaningTaskWhereSql('t')}`,
    [propertyId, taskDate],
  )
  const { listUserIdsByRoles } = require('./notifications')
  return resolveGuestLuggageRecipientIds(taskUsers?.rows || [], await listUserIdsByRoles(['admin', 'offline_manager']))
}

async function emitGuestLuggageTaskEvents(params: {
  taskRows: any[]
  taskIds: string[]
  patch?: any
  actorUserId: string
}) {
  for (const row of params.taskRows || []) {
    await emitWorkTaskEvent({
      taskId: `cleaning_task:${String(row.id || '')}`,
      sourceType: 'cleaning_tasks',
      sourceRefIds: params.taskIds,
      eventType: 'TASK_DETAIL_ASSET_CHANGED',
      changeScope: 'detail',
      changedFields: ['guest_luggage'],
      patch: params.patch === undefined ? null : { guest_luggage: params.patch },
      causedByUserId: params.actorUserId || null,
      visibilityHints: buildCleaningTaskVisibilityHints(row),
    })
  }
}

router.get('/alerts', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const uid = String(user.sub || '').trim()
  if (!uid) return res.status(401).json({ message: 'unauthorized' })
  try {
    if (!hasPg || !pgPool) return res.json([])
    const unread = String((req.query as any)?.unread || '0').trim() === '1'
    const kind = String((req.query as any)?.kind || '').trim()
    const limit0 = Number((req.query as any)?.limit || 50)
    const limit = Number.isFinite(limit0) ? Math.max(1, Math.min(200, limit0)) : 50
    const where: string[] = ['target_user_id=$1']
    const vals: any[] = [uid]
    if (unread) where.push('read_at IS NULL')
    if (kind) {
      vals.push(kind)
      where.push(`kind=$${vals.length}`)
    }
    vals.push(limit)
    const sql = `SELECT id, kind, level, date::text AS date, position, payload, created_at::text AS created_at, read_at::text AS read_at
                 FROM mzapp_alerts
                 WHERE ${where.join(' AND ')}
                 ORDER BY created_at DESC
                 LIMIT $${vals.length}`
    const r = await pgPool.query(sql, vals)
    return res.json(r?.rows || [])
  } catch (e: any) {
    return res.status(500).json({ message: String(e?.message || 'alerts_failed') })
  }
})

router.post('/alerts/:id/read', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const uid = String(user.sub || '').trim()
  if (!uid) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  try {
    if (!hasPg || !pgPool) return res.json({ ok: true })
    await pgPool.query('UPDATE mzapp_alerts SET read_at=now() WHERE id=$1 AND target_user_id=$2', [id, uid])
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: String(e?.message || 'alerts_read_failed') })
  }
})

export async function warmupMzappModule() {
  if (!(hasPg && pgPool)) return
  if (!isMaintenanceRuntimeSchemaReady()) throw new MaintenanceRuntimeSchemaNotReady()
  await assertWorkTasksSchemaReady()
  assertR5TaskRuntimeSchemaReady()
  await ensureGuestLuggageTables()
  await ensureCleaningChecklistTables()
  await ensurePropertyMaintenanceColumns()
  await assertIdempotentStepReceiptsReady(pgPool)
  await ensureNotificationStorage()
}

function normalizeInspectionScope(value: any): 'inspect_and_hang' | 'password_only' | null {
  const raw = String(value || '').trim().toLowerCase()
  if (!raw) return null
  return raw === 'password_only' ? 'password_only' : 'inspect_and_hang'
}

let checklistEnsured = false
let checklistEnsuring: Promise<void> | null = null

async function ensureCleaningChecklistTables() {
  if (!hasPg || !pgPool) return
  if (checklistEnsured) return
  if (checklistEnsuring) return checklistEnsuring
  checklistEnsuring = (async () => {
    await pgPool.query(`CREATE TABLE IF NOT EXISTS cleaning_checklist_items (
        id text PRIMARY KEY,
        label text NOT NULL,
        kind text NOT NULL DEFAULT 'consumable',
        required boolean NOT NULL DEFAULT true,
        requires_photo_when_low boolean NOT NULL DEFAULT true,
        active boolean NOT NULL DEFAULT true,
        sort_order integer,
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );`)
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_cleaning_checklist_active_sort ON cleaning_checklist_items (active, sort_order, created_at);`)
    await pgPool.query(`ALTER TABLE cleaning_consumable_usages ADD COLUMN IF NOT EXISTS status text;`)
    await pgPool.query(`ALTER TABLE cleaning_consumable_usages ADD COLUMN IF NOT EXISTS photo_url text;`)
    await pgPool.query(`ALTER TABLE cleaning_consumable_usages ADD COLUMN IF NOT EXISTS photo_urls text;`)
    await pgPool.query(`ALTER TABLE cleaning_consumable_usages ADD COLUMN IF NOT EXISTS item_label text;`)
    await pgPool.query(`CREATE INDEX IF NOT EXISTS idx_cleaning_consumables_status ON cleaning_consumable_usages (status);`)
    await pgPool.query(
        `INSERT INTO cleaning_checklist_items (id, label, kind, required, requires_photo_when_low, active, sort_order)
         VALUES
          ('toilet_paper','卷纸','consumable',true,true,true,10),
          ('facial_tissue','抽纸','consumable',true,true,true,20),
          ('shampoo','洗发水','consumable',true,true,true,30),
          ('conditioner','护发素','consumable',true,true,true,40),
          ('body_wash','沐浴露','consumable',true,true,true,50),
          ('hand_soap','洗手液','consumable',true,true,true,60),
          ('dish_sponge','洗碗海绵','consumable',true,true,true,70),
          ('dish_soap','洗碗皂','consumable',true,true,true,80),
          ('tea_bags','茶包','consumable',true,true,true,90),
          ('coffee','咖啡','consumable',true,true,true,100),
          ('sugar_sticks','条装糖','consumable',true,true,true,110),
          ('bin_bags_large','大垃圾袋（有大垃圾桶才需要）','consumable',true,true,true,120),
          ('bin_bags_small','小垃圾袋','consumable',true,true,true,130),
          ('dish_detergent','洗洁精','consumable',true,true,true,140),
          ('laundry_powder','洗衣粉','consumable',true,true,true,150),
          ('cooking_oil','食用油','consumable',true,true,true,160),
          ('salt_sugar','盐糖','consumable',true,true,true,170),
          ('pepper','花椒（替换旧的花椒瓶带走）','consumable',true,true,true,180),
          ('toilet_cleaner','洁厕灵','consumable',true,true,true,190),
          ('bleach','漂白水（房间里用空的瓶子不要扔掉）','consumable',true,true,true,200),
          ('spare_pillowcase','备用枕套','consumable',true,true,true,210),
          ('other','其他','consumable',false,true,true,900)
         ON CONFLICT (id) DO NOTHING`,
    )
    checklistEnsured = true
  })()
    .catch((e) => {
      checklistEnsured = false
      checklistEnsuring = null
      throw e
    })
    .finally(() => {
      checklistEnsuring = null
    })
  return checklistEnsuring
}

type FormPhotoTaskRow = {
  id: string
  task_date: string | null
  property_id: string | null
  property_code: string | null
  task_type: string | null
  status: string | null
  execution_state: string | null
  order_id: string | null
  order_checkin: string | null
  order_checkout: string | null
  inspector_id: string | null
  cleaner_id: string | null
  assignee_id: string | null
  inspection_mode: string | null
  inspection_scope: string | null
  linked_checkout_task_id: string | null
}

type FormPhotoViewScope = 'cleaner' | 'inspector' | 'manager'

function parseFormPhotoSourceIds(raw: any) {
  return Array.from(new Set(String(raw || '')
    .split(',')
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 50)))
}

function formPhotoTaskSelectSql() {
  return `SELECT t.id::text AS id,
                 COALESCE(t.task_date, t.date)::text AS task_date,
                 COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
                 COALESCE(p_id.code::text, p_code.code::text, t.property_id::text) AS property_code,
                 COALESCE(t.task_type, t.type)::text AS task_type,
                 t.status::text AS status,
                 t.execution_state::text AS execution_state,
                 t.order_id::text AS order_id,
                 o.checkin::text AS order_checkin,
                 o.checkout::text AS order_checkout,
                 t.inspector_id::text AS inspector_id,
                 t.cleaner_id::text AS cleaner_id,
                 t.assignee_id::text AS assignee_id,
                 t.inspection_mode::text AS inspection_mode,
                 t.inspection_scope::text AS inspection_scope,
                 t.linked_checkout_task_id::text AS linked_checkout_task_id
            FROM cleaning_tasks t
            LEFT JOIN orders o ON o.id::text = t.order_id::text
            LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
            LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)`
}

async function resolveFormPhotoTaskRows(workTaskRef: string, sourceIdHints: string[]) {
  if (!hasPg || !pgPool) return [] as FormPhotoTaskRow[]
  const ref = String(workTaskRef || '').trim()
  if (!ref) return [] as FormPhotoTaskRow[]

  let sql = ''
  let values: any[] = []
  const merged = ref.match(/^cleaning_tasks_merged:([^:]+):(.+)$/)
  const turnover = ref.match(/^cleaning_tasks_[^:]+_turnover:([^:]+):([^:]+):/)
  const grouped = ref.match(/^cleaning_tasks_[^:]+:(.+)$/)

  // Composite task ids are display identities, not authorization identities.
  // Only accept Root-issued exact source ids; property/date similarity must
  // never pull media from an independent task in the same apartment.
  if ((merged || turnover || grouped) && sourceIdHints.length) {
    sql = `${formPhotoTaskSelectSql()}
       WHERE t.id::text = ANY($1::text[])`
    values = [sourceIdHints]
  } else if (turnover) {
    return [] as FormPhotoTaskRow[]
  } else if (merged) {
    return [] as FormPhotoTaskRow[]
  } else if (grouped) {
    const ids = parseFormPhotoSourceIds(grouped[1])
    if (ids.length) {
      sql = `${formPhotoTaskSelectSql()}
         WHERE t.id::text = ANY($1::text[])`
      values = [ids]
    }
  } else {
    sql = `${formPhotoTaskSelectSql()}
       WHERE t.id::text = $1::text`
    values = [ref]
  }

  if (!sql) return [] as FormPhotoTaskRow[]
  const result = await pgPool.query(sql, values)
  const rows = (result?.rows || []).map((row: any) => ({
    id: String(row.id || '').trim(),
    task_date: row.task_date == null ? null : String(row.task_date).slice(0, 10),
    property_id: row.property_id == null ? null : String(row.property_id).trim() || null,
    property_code: row.property_code == null ? null : String(row.property_code).trim() || null,
    task_type: row.task_type == null ? null : String(row.task_type).trim() || null,
    status: row.status == null ? null : String(row.status).trim() || null,
    execution_state: row.execution_state == null ? null : String(row.execution_state).trim() || null,
    order_id: row.order_id == null ? null : String(row.order_id).trim() || null,
    order_checkin: row.order_checkin == null ? null : String(row.order_checkin).trim() || null,
    order_checkout: row.order_checkout == null ? null : String(row.order_checkout).trim() || null,
    inspector_id: row.inspector_id == null ? null : String(row.inspector_id).trim() || null,
    cleaner_id: row.cleaner_id == null ? null : String(row.cleaner_id).trim() || null,
    assignee_id: row.assignee_id == null ? null : String(row.assignee_id).trim() || null,
    inspection_mode: row.inspection_mode == null ? null : String(row.inspection_mode).trim() || null,
    inspection_scope: row.inspection_scope == null ? null : String(row.inspection_scope).trim() || null,
    linked_checkout_task_id: row.linked_checkout_task_id == null ? null : String(row.linked_checkout_task_id).trim() || null,
  })).filter((row: FormPhotoTaskRow) => !!row.id)

  return rows
}

export async function canViewFormPhotoTaskRows(user: any, rows: FormPhotoTaskRow[], userId: string) {
  if (!rows.length) return false
  if (canViewAll(user)) return true
  const uid = String(userId || '').trim()
  if (!uid) return false
  if (rows.some((row) => [row.inspector_id, row.cleaner_id, row.assignee_id].some((id) => String(id || '').trim() === uid))) return true
  if (!hasPg || !pgPool) return false
  const ids = rows.map((row) => row.id)
  const result = await pgPool.query(
    `SELECT action_ids
       FROM work_task_participants
      WHERE source_type = 'cleaning_tasks'
        AND source_id = ANY($1::text[])
        AND user_id = $2
        AND source_relation = 'manual'`,
    [ids, uid],
  )
  const viewActions = new Set(['*', 'fill_supplies', 'submit_inspection', 'complete_cleaning', 'upload_key_photo', 'upload_access_video', 'report_issue'])
  return (result?.rows || []).some((row: any) => normalizeParticipantActionIds(row?.action_ids).some((action) => viewActions.has(action)))
}

function normalizeFormPhotoViewScope(raw: any): FormPhotoViewScope | null {
  const value = String(raw || '').trim().toLowerCase()
  return value === 'cleaner' || value === 'inspector' || value === 'manager' ? value : null
}

export function canonicalFormPhotoTurnover(rows: FormPhotoTaskRow[]) {
  const canonicalIds = canonicalKeyHandoverSourceIds(rows.map((row) => ({ ...row, __raw_id: row.id })))
  const requestedIds = rows.map((row) => row.id).sort()
  return canonicalIds.length === 2
    && canonicalIds.slice().sort().every((id, index) => id === requestedIds[index])
}

type PasswordOnlyVideoAccess = {
  taskIds: Set<string>
  mediaIds: Set<string>
}

async function passwordOnlyVideoAccess(rows: FormPhotoTaskRow[], userId: string): Promise<PasswordOnlyVideoAccess> {
  const uid = String(userId || '').trim()
  const passwordOnlyRows = rows.filter((row) => isCheckinKeyHandoverTask(row))
  const passwordOnlyIds = passwordOnlyRows.map((row) => row.id)
  const access: PasswordOnlyVideoAccess = { taskIds: new Set(), mediaIds: new Set() }
  if (!hasPg || !pgPool || !uid || !passwordOnlyIds.length) return access
  const evidence = await pgPool.query(
    `WITH current_video AS (
       SELECT DISTINCT ON (media.task_id::text)
              media.task_id::text AS task_id,
              media.id::text AS media_id,
              media.uploader_id::text AS uploader_id,
              media.created_at
         FROM cleaning_task_media media
        WHERE media.task_id::text = ANY($1::text[])
          AND media.type = 'lockbox_video'
          AND COALESCE(TRIM(media.url), '') <> ''
        ORDER BY media.task_id::text, media.created_at DESC NULLS LAST,
                 media.captured_at DESC NULLS LAST, media.id DESC
     ), latest_upload AS (
       SELECT DISTINCT ON (audit.source_id::text)
              audit.source_id::text AS task_id,
              COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text AS actor_user_id,
              audit.created_at
         FROM work_task_action_audits audit
         JOIN current_video video ON video.task_id = audit.source_id::text
        WHERE audit.source_type = 'cleaning_tasks'
          AND audit.performed_as_action = 'upload_access_video'
          AND video.created_at IS NOT NULL
          AND audit.created_at = video.created_at
        ORDER BY audit.source_id::text, audit.created_at DESC,
                 audit.performed_at DESC, audit.id DESC
     )
     SELECT video.task_id,
            video.media_id,
            video.uploader_id,
            latest_upload.actor_user_id
       FROM current_video video
       LEFT JOIN latest_upload ON latest_upload.task_id = video.task_id`,
    [passwordOnlyIds],
  )
  const taskById = new Map(passwordOnlyRows.map((row) => [row.id, row]))
  for (const evidenceRow of evidence?.rows || []) {
    const taskId = String(evidenceRow.task_id || '').trim()
    const mediaId = String(evidenceRow.media_id || '').trim()
    const uploaderId = String(evidenceRow.uploader_id || '').trim()
    const auditActorId = String(evidenceRow.actor_user_id || '').trim()
    const task = taskById.get(taskId)
    const assigneeId = String(task?.assignee_id || '').trim()
    const inspectorFallbackId = assigneeId ? '' : String(task?.inspector_id || '').trim()
    const currentExecutor = assigneeId || inspectorFallbackId
    if (!taskId || !mediaId || (currentExecutor !== uid && uploaderId !== uid && auditActorId !== uid)) continue
    access.taskIds.add(taskId)
    access.mediaIds.add(mediaId)
  }
  return access
}

export async function canViewFormPhotoTaskRowsForScope(
  user: any,
  rows: FormPhotoTaskRow[],
  userId: string,
  scope: FormPhotoViewScope,
) {
  if (!rows.length) return false
  // Cancelled, deleted, or superseded tasks are hidden from the mobile task
  // surface.  Keep the read-only photo routes aligned with that membership
  // rule even when a caller still knows one old source id.
  if (rows.some((row) => !isActiveCleaningTurnoverCandidate(row))) return false
  if (canViewAll(user)) return scope === 'manager' || scope === 'cleaner' || scope === 'inspector'
  if (scope === 'manager') return false
  const uid = String(userId || '').trim()
  if (!uid || !hasPg || !pgPool) return false
  const ids = rows.map((row) => row.id)
  const passwordOnlyIds = new Set(rows.filter((row) => isCheckinKeyHandoverTask(row)).map((row) => row.id))
  const passwordOnlyVideoActorIds = scope === 'inspector'
    ? (await passwordOnlyVideoAccess(rows, uid)).taskIds
    : new Set<string>()
  const directlyOwnedIds = new Set(rows
    .filter((row) => scope === 'cleaner'
      ? String(row.cleaner_id || '').trim() === uid
      : passwordOnlyIds.has(row.id)
        ? passwordOnlyVideoActorIds.has(row.id)
        : resolveInspectionTaskAssignment(row).userId === uid)
    .map((row) => row.id))
  const evidence = await pgPool.query(
    `SELECT source_id::text AS source_id
       FROM work_task_action_audits
      WHERE source_type = 'cleaning_tasks'
        AND source_id::text = ANY($1::text[])
        AND COALESCE(performed_by_user_id, actor_user_id)::text = $2::text
        AND (${scope === 'cleaner' ? cleaningCompletionAuditWhereSql('work_task_action_audits') : inspectionSubmissionAuditWhereSql('work_task_action_audits')})
      UNION
     SELECT source_id::text AS source_id
       FROM work_task_participants
      WHERE source_type = 'cleaning_tasks'
        AND source_id = ANY($1::text[])
        AND user_id = $2
        AND source_relation = 'manual'
        AND (
          action_ids ? '*'
          OR action_ids ? $3
        )`,
    [ids, uid, scope === 'cleaner' ? 'complete_cleaning' : 'submit_inspection'],
  )
  for (const row of evidence?.rows || []) {
    const sourceId = String(row.source_id || '').trim()
    if (sourceId && !passwordOnlyIds.has(sourceId)) directlyOwnedIds.add(sourceId)
  }
  if (rows.every((row) => directlyOwnedIds.has(row.id))) return true
  // The sole cross-source exception is the explicit booking-boundary pair.
  // It lets the inspector read only the cleaner evidence needed for this
  // turnover. Record filtering below still excludes completion/issue photos.
  return directlyOwnedIds.size > 0 && canonicalFormPhotoTurnover(rows)
}

export function formPhotoMediaType(type: string) {
  if (type === 'key_photo') return { source: 'key', area: 'guest_key', label: '客人钥匙照片' }
  if (type === 'lockbox_video') return { source: 'lockbox_video', area: 'key_handover', label: '挂钥匙视频' }
  if (type.startsWith('completion_')) return { source: 'completion', area: type.slice('completion_'.length) }
  if (type.startsWith('inspection_') && type !== 'inspection_consumables_confirmed') return { source: 'inspection', area: type.slice('inspection_'.length) }
  if (type.startsWith('restock_proof:')) return { source: 'restock', item_id: type.slice('restock_proof:'.length) }
  if (type === 'consumable_item_photo' || type.startsWith('consumable_item_photo:')) return {
    source: 'consumable',
    area: 'consumable',
    item_id: type.startsWith('consumable_item_photo:') ? type.slice('consumable_item_photo:'.length) : null,
  }
  if (type === 'consumable_living_room_photo') return { source: 'consumable', area: 'living', label: '客厅' }
  if (type === 'issue_photo') return { source: 'issue', area: 'unclean', label: '问题照片' }
  return null
}

function formPhotoMeta(note: any) {
  try {
    const raw = String(note || '').trim()
    return raw.startsWith('{') ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

type CleaningProofAccess = { uploaders: Set<string>; createdBefore: number | null }

function formPhotoTimestamp(value: any) {
  return value instanceof Date ? value.getTime() : Date.parse(String(value || ''))
}

function formPhotoSavedAt(value: any) {
  return value instanceof Date ? value.toISOString() : value ? String(value) : null
}

export function formPhotoRecordVisibleToScope(
  record: any,
  scope: FormPhotoViewScope,
  userId: string,
  ownTaskIds: Set<string>,
  selfCompleteTaskIds: Set<string> = new Set(),
  cleaningProofUploaders: Map<string, CleaningProofAccess> = new Map(),
  passwordOnlyTaskIds: Set<string> = new Set(),
  passwordOnlyVideoMediaIds: Set<string> = new Set(),
) {
  if (scope === 'manager') return true
  const source = String(record?.source || '').trim()
  const uploaderId = String(record?.uploader_id || '').trim()
  const taskId = String(record?.task_id || '').trim()
  const ownTask = ownTaskIds.has(taskId)
  if (scope === 'cleaner') {
    if (!ownTask) return false
    if (source === 'lockbox_video') return selfCompleteTaskIds.has(taskId) && uploaderId === userId
    if (source === 'consumable' || source === 'completion' || source === 'key') return uploaderId === userId
    if (source === 'restock' || source === 'issue') return uploaderId === userId
    return false
  }
  if (passwordOnlyTaskIds.has(taskId)) {
    // Password-only work records expose the exact task's saved handover video,
    // never the generic inspector photo/supplies surface. Historical upload
    // evidence remains authoritative even when a legacy row lacks uploader_id.
    return ownTask && source === 'lockbox_video' && passwordOnlyVideoMediaIds.has(String(record?.id || '').trim())
  }
  if (source === 'key') return true
  const proofAccess = cleaningProofUploaders.get(taskId)
  const proofCreatedAt = formPhotoTimestamp(record?.created_at)
  const proofTimeAllowed = !!proofAccess && (proofAccess.createdBefore === null
    || (Number.isFinite(proofCreatedAt) && proofCreatedAt <= proofAccess.createdBefore))
  if ((source === 'consumable' || source === 'restock')
    && proofTimeAllowed && !!uploaderId && proofAccess?.uploaders.has(uploaderId)) return true
  // Legacy usage rows have no uploader column. Their exact persisted task
  // relation is authoritative only for the inspector's supplies read; this
  // never grants ownerless generic media or cleaner-scope access.
  if (source === 'consumable' && record?.cleaning_usage_recorded === true
    && proofTimeAllowed && (proofAccess?.uploaders.size || 0) > 0) return true
  if (!ownTask) return false
  if (source === 'lockbox_video') return uploaderId === userId
  if (source === 'inspection') return uploaderId === userId
  if (source === 'restock' || source === 'issue') return uploaderId === userId
  return false
}

async function formPhotoCleaningProofUploaders(rows: FormPhotoTaskRow[], userId: string, scope: FormPhotoViewScope, owned: Set<string>) {
  const allowed = new Map<string, CleaningProofAccess>()
  if (scope !== 'inspector' || !owned.size || !rows.length) return allowed
  if (!rows.every((row) => owned.has(row.id)) && !canonicalFormPhotoTurnover(rows)) return allowed
  let createdBefore: number | null = null
  if (!rows.some((row) => resolveInspectionTaskAssignment(row).userId === userId)) {
    if (!hasPg || !pgPool) return allowed
    const historical = await pgPool.query(
      `SELECT MAX(created_at) AS inspected_at
         FROM work_task_action_audits
        WHERE source_type = 'cleaning_tasks'
          AND source_id::text = ANY($1::text[])
          AND COALESCE(performed_by_user_id, actor_user_id)::text = $2::text
          AND ${inspectionSubmissionAuditWhereSql('work_task_action_audits')}`,
      [rows.map((row) => row.id), userId],
    )
    createdBefore = formPhotoTimestamp(historical?.rows?.[0]?.inspected_at)
    if (!Number.isFinite(createdBefore)) return allowed
  }
  for (const row of rows) {
    const cleanerId = String(row.cleaner_id || '').trim()
    allowed.set(row.id, { uploaders: new Set(cleanerId ? [cleanerId] : []), createdBefore })
  }
  // A real completion actor retains provenance after cleaner reassignment.
  // Mere former membership, or a previous inspector, is not evidence ownership.
  if (hasPg && pgPool) {
    const evidence = await pgPool.query(
      `SELECT source_id::text AS source_id,
              COALESCE(performed_by_user_id, actor_user_id)::text AS actor_user_id
         FROM work_task_action_audits
        WHERE source_type = 'cleaning_tasks'
          AND source_id::text = ANY($1::text[])
          AND ${cleaningCompletionAuditWhereSql('work_task_action_audits')}`,
      [rows.map((row) => row.id)],
    )
    for (const row of evidence?.rows || []) {
      const actor = String(row.actor_user_id || '').trim()
      if (actor) allowed.get(String(row.source_id || '').trim())?.uploaders.add(actor)
    }
  }
  return allowed
}

async function formPhotoOwnedTaskIds(taskRows: FormPhotoTaskRow[], userId: string, scope: FormPhotoViewScope) {
  if (scope === 'manager') return new Set(taskRows.map((row) => row.id))
  const uid = String(userId || '').trim()
  const ids = taskRows.map((row) => row.id)
  const passwordOnlyIds = new Set(taskRows.filter((row) => isCheckinKeyHandoverTask(row)).map((row) => row.id))
  const passwordOnlyVideoActorIds = scope === 'inspector'
    ? (await passwordOnlyVideoAccess(taskRows, uid)).taskIds
    : new Set<string>()
  const owned = new Set(taskRows
    .filter((row) => scope === 'cleaner'
      ? String(row.cleaner_id || '').trim() === uid
      : passwordOnlyIds.has(row.id)
        ? passwordOnlyVideoActorIds.has(row.id)
        : resolveInspectionTaskAssignment(row).userId === uid)
    .map((row) => row.id))
  if (!hasPg || !pgPool || !ids.length || !uid) return owned
  const evidence = await pgPool.query(
    `SELECT source_id::text AS source_id
       FROM work_task_action_audits
      WHERE source_type = 'cleaning_tasks'
        AND source_id::text = ANY($1::text[])
        AND COALESCE(performed_by_user_id, actor_user_id)::text = $2::text
        AND (${scope === 'cleaner' ? cleaningCompletionAuditWhereSql('work_task_action_audits') : inspectionSubmissionAuditWhereSql('work_task_action_audits')})`,
    [ids, uid],
  )
  for (const row of evidence?.rows || []) {
    const sourceId = String(row.source_id || '').trim()
    if (sourceId && !passwordOnlyIds.has(sourceId)) owned.add(sourceId)
  }
  return owned
}

export async function canViewMzappScopedRecordedCleaningMedia(
  user: any,
  userId: string,
  sourceIds0: string[],
  scope0: unknown,
  mediaRow: any,
) {
  const sourceIds = Array.from(new Set((Array.isArray(sourceIds0) ? sourceIds0 : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)))
  const scope = normalizeFormPhotoViewScope(scope0)
  const mediaTaskId = String(mediaRow?.source_task_id || mediaRow?.id || '').trim()
  const mapped = formPhotoMediaType(String(mediaRow?.type || '').trim())
  if (!sourceIds.length || sourceIds.length > 2 || !scope || !mediaTaskId || !mapped || !sourceIds.includes(mediaTaskId)) return false
  if (scope === 'manager' && mapped.source === 'inspection' && mapped.area === 'unclean' && !canViewMzappInspectionUncleanMedia(user)) return false
  const rows = await resolveFormPhotoTaskRows('cleaning_tasks_merged:media:exact', sourceIds)
  if (rows.length !== sourceIds.length || !rows.some((row) => row.id === mediaTaskId)) return false
  if (!await canViewFormPhotoTaskRowsForScope(user, rows, userId, scope)) return false
  const ownTaskIds = await formPhotoOwnedTaskIds(rows, userId, scope)
  const cleaningProofUploaders = await formPhotoCleaningProofUploaders(rows, userId, scope, ownTaskIds)
  const selfCompleteTaskIds = new Set(rows
    .filter((row) => effectiveInspectionMode(row) === 'self_complete')
    .map((row) => row.id))
  const passwordOnlyTaskIds = new Set(rows
    .filter((row) => isCheckinKeyHandoverTask(row))
    .map((row) => row.id))
  const passwordOnlyVideoMediaIds = passwordOnlyTaskIds.size && scope === 'inspector'
    ? (await passwordOnlyVideoAccess(rows, String(userId || '').trim())).mediaIds
    : new Set<string>()
  return formPhotoRecordVisibleToScope({
    id: mediaRow?.media_id == null ? null : String(mediaRow.media_id).trim() || null,
    task_id: mediaTaskId,
    source: mapped.source,
    uploader_id: mediaRow?.uploader_id == null ? null : String(mediaRow.uploader_id).trim() || null,
    cleaning_usage_recorded: mediaRow?.cleaning_usage_recorded === true,
    created_at: mediaRow?.created_at,
  }, scope, String(userId || '').trim(), ownTaskIds, selfCompleteTaskIds, cleaningProofUploaders, passwordOnlyTaskIds, passwordOnlyVideoMediaIds)
}

async function loadFormPhotoRecords(
  taskRows: FormPhotoTaskRow[],
  scope: FormPhotoViewScope,
  userId: string,
  options?: { includeVideos?: boolean; includeInspectionUnclean?: boolean },
) {
  if (!hasPg || !pgPool || !taskRows.length) return []
  const taskIds = taskRows.map((row) => row.id)
  const mediaResult = await pgPool.query(
    `SELECT id::text AS id, task_id::text AS task_id, type, url, note, captured_at, created_at, uploader_id::text AS uploader_id
       FROM cleaning_task_media
      WHERE task_id::text = ANY($1::text[])
        AND COALESCE(url, '') <> ''
        AND (
          type LIKE 'inspection_%'
          OR type LIKE 'completion_%'
          OR type LIKE 'restock_proof:%'
          OR type LIKE 'consumable_item_photo:%'
          OR type IN ('key_photo', 'consumable_item_photo', 'consumable_living_room_photo', 'issue_photo')
          OR ($2::boolean AND type = 'lockbox_video')
        )
      ORDER BY captured_at ASC NULLS LAST, created_at ASC NULLS LAST, id ASC`,
    [taskIds, options?.includeVideos === true],
  )
  const usageResult = await pgPool.query(
    `SELECT id::text AS id, task_id::text AS task_id, item_id::text AS item_id, item_label, photo_url, photo_urls, created_at
       FROM cleaning_consumable_usages
      WHERE task_id::text = ANY($1::text[])
      ORDER BY created_at ASC NULLS LAST, id ASC`,
    [taskIds],
  )
  const records: any[] = []
  for (const row of mediaResult?.rows || []) {
    const type = String(row.type || '').trim()
    const mapped = formPhotoMediaType(type)
    if (!mapped) continue
    const meta = formPhotoMeta(row.note)
    records.push({
      id: String(row.id || '').trim(),
      task_id: String(row.task_id || '').trim(),
      ...mapped,
      item_id: mapped.item_id || null,
      label: mapped.label || (meta?.label ? String(meta.label) : mapped.item_id || null),
      url: String(row.url || '').trim(),
      uploaded_key: null,
      captured_at: row.captured_at ? String(row.captured_at) : null,
      created_at: formPhotoSavedAt(row.created_at),
      uploader_id: row.uploader_id == null ? null : String(row.uploader_id).trim() || null,
      status: row.uploader_id ? 'synced' : 'synced_unlabeled',
    })
  }
  const attributedMediaUrls = new Set(records.map((record) => String(record.url || '').trim()).filter(Boolean))
  for (const row of usageResult?.rows || []) {
    const urls = normalizeStoredPhotoUrls(row.photo_urls, row.photo_url)
    for (const [index, url] of urls.entries()) {
      if (attributedMediaUrls.has(String(url || '').trim())) continue
      records.push({
        id: `${String(row.id || '').trim()}:${index}`,
        task_id: String(row.task_id || '').trim(),
        source: 'consumable',
        cleaning_usage_recorded: true,
        item_id: String(row.item_id || '').trim() || null,
        label: String(row.item_label || row.item_id || '').trim() || null,
        url,
        uploaded_key: null,
        captured_at: null,
        created_at: formPhotoSavedAt(row.created_at),
        uploader_id: null,
        status: 'synced_unlabeled',
      })
    }
  }
  const ownTaskIds = await formPhotoOwnedTaskIds(taskRows, userId, scope)
  const cleaningProofUploaders = await formPhotoCleaningProofUploaders(taskRows, userId, scope, ownTaskIds)
  const selfCompleteTaskIds = new Set(taskRows
    .filter((row) => effectiveInspectionMode(row) === 'self_complete')
    .map((row) => row.id))
  const passwordOnlyTaskIds = new Set(taskRows
    .filter((row) => isCheckinKeyHandoverTask(row))
    .map((row) => row.id))
  const passwordOnlyVideoMediaIds = passwordOnlyTaskIds.size && scope === 'inspector'
    ? (await passwordOnlyVideoAccess(taskRows, userId)).mediaIds
    : new Set<string>()
  return records.filter((record) => {
    if (!record.id || !record.url) return false
    if (
      scope === 'manager'
      && record.source === 'inspection'
      && record.area === 'unclean'
      && options?.includeInspectionUnclean !== true
    ) return false
    return formPhotoRecordVisibleToScope(record, scope, userId, ownTaskIds, selfCompleteTaskIds, cleaningProofUploaders, passwordOnlyTaskIds, passwordOnlyVideoMediaIds)
  })
}

router.post('/cleaning-tasks/reorder', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const kind = String(req.body?.kind || '').trim().toLowerCase()
  const date = dayOnly(req.body?.date)
  const groups = Array.isArray(req.body?.groups) ? req.body.groups : null
  if (!date) return res.status(400).json({ message: 'invalid date' })
  if (kind !== 'cleaner' && kind !== 'inspector') return res.status(400).json({ message: 'invalid kind' })
  if (!groups || !groups.length) return res.status(400).json({ message: 'groups required' })

  if (kind === 'cleaner') {
    if (!(isCleanerRole(user) || isCleanerInspectorRole(user))) return res.status(403).json({ message: 'forbidden' })
  } else {
    if (!(isInspectorRole(user) || isCleanerInspectorRole(user))) return res.status(403).json({ message: 'forbidden' })
  }

  try {
    if (!hasPg || !pgPool) return res.json({ ok: false })
    assertR5TaskRuntimeSchemaReady()

    let idx = 1
    const entryById = new Map<string, number>()
    for (const g of groups as any[]) {
      if (!Array.isArray(g)) continue
      const ids = Array.from(new Set(g.map((x: any) => String(x || '').trim()).filter(Boolean)))
      if (!ids.length) continue
      for (const id of ids) entryById.set(id, idx)
      idx++
    }
    const entries = Array.from(entryById.entries()).map(([id, sort_index]) => ({ id, sort_index }))
    if (!entries.length) return res.status(400).json({ message: 'groups required' })
    const data = JSON.stringify(entries)
    const sql = kind === 'cleaner'
      ? `
        UPDATE cleaning_tasks AS t
        SET sort_index_cleaner = v.sort_index, updated_at = now()
        FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
        WHERE t.id::text = v.id
          AND COALESCE(t.task_date, t.date)::date = $2::date
          AND COALESCE(t.cleaner_id::text, t.assignee_id::text) = $3::text
          AND lower(COALESCE(t.status, '')) NOT IN ('cleaned', 'restock_pending', 'restocked', 'to_inspect', 'to_hang_keys', 'inspected', 'keys_hung', 'ready', 'completed', 'done', 'cancelled', 'canceled')
      `
      : `
        UPDATE cleaning_tasks AS t
        SET sort_index_inspector = v.sort_index, updated_at = now()
        FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
        WHERE t.id::text = v.id
          AND (
            COALESCE(t.task_date, t.date)::date = $2::date
            OR (
              lower(COALESCE(t.inspection_mode, '')) = 'deferred'
              AND t.inspection_due_date IS NOT NULL
              AND t.inspection_due_date::date <= $2::date
            )
          )
          AND (
            t.inspector_id::text = $3::text
            OR (
              lower(COALESCE(t.task_type, '')) = 'checkin_clean'
              AND t.assignee_id::text = $3::text
              AND lower(COALESCE(t.inspection_scope, 'inspect_and_hang')) <> 'password_only'
            )
          )
          AND lower(COALESCE(t.status, '')) NOT IN ('inspected', 'to_hang_keys', 'keys_hung', 'ready', 'completed', 'done', 'cancelled', 'canceled')
      `
    const updated = await pgRunInTransaction(async (client) => {
      const r = await client.query(sql, [data, date, userId])
      const count = Number(r?.rowCount || 0)
      if (count !== entries.length) {
        throw Object.assign(new Error('work_record_read_only_or_stale'), {
          statusCode: 409,
          code: 'work_record_read_only_or_stale',
        })
      }
      return count
    })
    return res.json({ ok: true, updated })
  } catch (e: any) {
    if (Number(e?.statusCode || 0) === 409) {
      return res.status(409).json({ code: e?.code || 'work_record_read_only_or_stale', message: e?.message || 'work_record_read_only_or_stale' })
    }
    return res.status(500).json({ message: e?.message || 'reorder_failed' })
  }
})

router.post('/cleaning-tasks/:id/lockbox-video', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  const mediaUrl = String(req.body?.media_url || '').trim()
  const operationId = String(req.body?.operation_id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!mediaUrl) return res.status(400).json({ message: 'missing media_url' })
  if (operationId.length > IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH) return res.status(400).json({ message: 'invalid operation_id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const preflightResult = await pgPool.query(
      `SELECT id::text AS id,
              inspector_id::text AS inspector_id,
              cleaner_id::text AS cleaner_id,
              assignee_id::text AS assignee_id,
              task_type,
              inspection_mode,
              inspection_scope,
              property_id::text AS property_id
         FROM cleaning_tasks
        WHERE id::text=$1::text
        LIMIT 1`,
      [id],
    )
    const preflightTask = preflightResult?.rows?.[0] || null
    if (!preflightTask) return res.status(404).json({ message: 'not found' })
    const preflightSelfComplete = await canSubmitMzappSelfCompleteLockboxVideo(user, preflightTask, userId)
    if (!preflightSelfComplete && !await canManageMzappLockboxVideo(user, preflightTask, userId)) {
      return res.status(403).json({ message: 'forbidden' })
    }
    if (!isR5RequestSchemaReady()) return res.status(503).json({ code: 'r5_request_schema_not_ready' })
    if (!isR5TaskRuntimeSchemaReady()) return res.status(503).json({ code: 'r5_task_runtime_schema_not_ready' })
    const uuid = require('uuid')
    const actionActor = actorAndPerformerFromRequest(user, req.body || {})
    const payloadHash = buildIdempotencyPayloadHash({ media_url: mediaUrl })
    const transactionResult = await pgRunInTransaction(async (client) => {
      const inspectionArrangementGuard = await loadDeferredInspectionCheckinSubmissionGuard({ taskId: id, client })
      if (inspectionArrangementGuard.blocked) {
        return { kind: 'inspection_arrangement_conflict' as const, guard: inspectionArrangementGuard }
      }
      const lockedResult = await client.query(
        `SELECT id::text AS id, status,
                inspector_id::text AS inspector_id,
                cleaner_id::text AS cleaner_id,
                assignee_id::text AS assignee_id,
                task_type,
                inspection_mode,
                inspection_scope,
                inspection_due_date::text AS inspection_due_date,
                property_id::text AS property_id,
                COALESCE(guest_ready_checkin_requirement_version, 0) AS guest_ready_checkin_requirement_version
           FROM cleaning_tasks
          WHERE id::text=$1::text
          FOR UPDATE`,
        [id],
      )
      const lockedTask = lockedResult?.rows?.[0] || null
      if (!lockedTask) return { kind: 'missing' as const }
      const selfCompleteLockbox = await canSubmitMzappSelfCompleteLockboxVideo(user, lockedTask, userId, client)
      if (!selfCompleteLockbox && !await canManageMzappLockboxVideo(user, lockedTask, userId, client)) {
        return { kind: 'forbidden' as const }
      }
      if (operationId) {
        const receipt = await loadIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_lockbox_video', scopeId: id, submitId: operationId, stepKey: 'lockbox_video',
        })
        if (receipt) {
          if (String(receipt.payload_hash || '') !== payloadHash) return { kind: 'conflict' as const }
          return { kind: 'replay' as const, responseBody: receipt.response_json }
        }
      }
      await assertCleaningTaskRoleRecordMutable({
        taskId: id,
        actionId: 'upload_access_video',
        actorUserId: actionActor.actorUserId,
        performedByUserId: actionActor.performedByUserId,
        statusBefore: lockedTask.status,
      }, client)
      const mediaId = uuid.v4()
      await client.query(`DELETE FROM cleaning_task_media WHERE task_id::text=$1::text AND type='lockbox_video'`, [id])
      await client.query(
        `INSERT INTO cleaning_task_media (id, task_id, type, url, captured_at, uploader_id)
         VALUES ($1,$2,'lockbox_video',$3,now(),$4)`,
        [mediaId, id, mediaUrl, userId],
      )
      const actionResult = await applyCleaningTaskActionTransition({
        taskId: String(id),
        actionId: 'upload_access_video',
        actorUserId: actionActor.actorUserId,
        performedByUserId: actionActor.performedByUserId,
        performedByName: actionActor.performedByName,
        metadata: {
          route: 'mzapp.cleaning_tasks.lockbox_video',
          self_complete_lockbox: selfCompleteLockbox,
          guest_ready_requirement_version: Number(lockedTask.guest_ready_checkin_requirement_version || 0),
        },
      }, client)
      await client.query(
        `UPDATE cleaning_tasks
         SET lockbox_video_uploaded_at = now(), updated_at = now()
         WHERE id = $1`,
        [id],
      )
      const responseBody = { ok: true, action_result: actionResult }
      if (operationId) {
        await saveIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_lockbox_video', scopeId: id, submitId: operationId, stepKey: 'lockbox_video',
        }, payloadHash, responseBody)
      }
      return {
        kind: 'committed' as const,
        actionResult,
        mediaId,
        propertyId: String(lockedTask.property_id || '').trim(),
        task: lockedTask,
        responseBody,
      }
    })
    if (!transactionResult || transactionResult.kind === 'missing') return res.status(404).json({ message: 'not found' })
    if (transactionResult.kind === 'forbidden') return res.status(403).json({ message: 'forbidden' })
    if (transactionResult.kind === 'inspection_arrangement_conflict') {
      return res.status(409).json({ message: transactionResult.guard.reason, ...transactionResult.guard })
    }
    if (transactionResult?.kind === 'conflict') return res.status(409).json({ message: 'idempotency_conflict', operation_id: operationId })
    if (transactionResult?.kind === 'replay') return res.status(200).json(transactionResult.responseBody)
    const actionResult = transactionResult?.actionResult || null
    const mediaId = transactionResult?.mediaId || null
    const propertyId = transactionResult?.propertyId || ''
    const keyHandover = projectCleaningKeyHandover({
      taskId: id,
      status: actionResult?.status_after,
      executionState: 'active',
      lockboxVideoUrl: 'recorded',
      latestUploadAudit: {
        performed_as_action: 'upload_access_video',
        performed_at: actionResult?.audit?.performed_at,
        status_before: actionResult?.status_before,
        status_after: actionResult?.status_after,
        metadata: {
          finalization_pending: actionResult?.finalization_pending === true,
          missing_requirements: Array.isArray(actionResult?.missing_requirements) ? actionResult.missing_requirements : [],
        },
      },
    })
    await emitWorkTaskEvent({
      taskId: `cleaning_task:${String(id)}`,
      sourceType: 'cleaning_tasks',
      sourceRefIds: [String(id)],
      eventType: actionResult?.finalization_pending ? 'TASK_UPDATED' : 'TASK_COMPLETED',
      changeScope: 'list',
      changedFields: ['status', 'lockbox_video_uploaded_at', 'lockbox_video_url', 'key_handover'],
      patch: {
        status: actionResult?.status_after || null,
        lockbox_video_uploaded_at: actionResult?.audit?.performed_at || new Date().toISOString(),
        key_handover: keyHandover,
      },
      causedByUserId: userId,
      visibilityHints: buildCleaningTaskVisibilityHints({
        ...(transactionResult?.task || {}),
        status: actionResult?.status_after || transactionResult?.task?.status || null,
      }),
    })
    try {
      const { broadcastCleaningEvent } = require('./events')
      broadcastCleaningEvent({ event: 'lockbox_video_uploaded', task_id: id })
    } catch {}
    try {
      const { emitNotificationEvent } = require('../services/notificationEvents')
      const operationId = require('uuid').v4()
      const photoUrls = await listInspectionPhotoUrls(String(id))
      const propertyCode = await resolveCleaningTaskPropertyCode(String(id))
      if (propertyId) {
        await emitNotificationEvent(
          {
            type: 'WORK_TASK_UPDATED',
            policyKey: 'keys_hung',
            entity: 'cleaning_task',
            entityId: String(id),
            eventId: `keys_hung:${String(id)}`,
            propertyId,
            updatedAt: new Date().toISOString(),
            title: propertyCode ? `${propertyCode} · 房间已挂钥匙` : '房间已挂钥匙',
            body: '检查员已上传挂钥匙视频，房间钥匙已挂好',
            data: {
              entity: 'cleaning_task',
              entityId: String(id),
              action: 'open_task',
              kind: 'keys_hung',
              task_id: id,
              property_code: propertyCode || undefined,
              media_id: mediaId,
              photo_url: photoUrls[0] || null,
              photo_urls: photoUrls,
            },
            actorUserId: userId,
          },
          { operationId },
        )
      }
    } catch {}
    return res.status(201).json(transactionResult?.responseBody || { ok: true, action_result: actionResult })
  } catch (e: any) {
    if (Number(e?.statusCode || 0) === 409) return res.status(409).json({ code: e?.code || 'work_record_read_only', message: e?.message || 'work_record_read_only' })
    if (String(e?.message || '') === 'task_is_cancelled') return res.status(409).json({ message: 'task is cancelled' })
    return res.status(500).json({ message: e?.message || 'lockbox_video_failed' })
  }
})

async function handleDeleteMzappLockboxVideo(req: any, res: any) {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const preflightResult = await pgPool.query(
      `SELECT id::text AS id,
              inspector_id::text AS inspector_id,
              cleaner_id::text AS cleaner_id,
              assignee_id::text AS assignee_id,
              task_type,
              inspection_mode,
              inspection_scope,
              property_id::text AS property_id
         FROM cleaning_tasks
        WHERE id::text=$1::text
        LIMIT 1`,
      [id],
    )
    const preflightTask = preflightResult?.rows?.[0] || null
    if (!preflightTask) return res.status(404).json({ message: 'not found' })
    if (!await canManageMzappLockboxVideo(user, preflightTask, userId)) {
      return res.status(403).json({ message: 'forbidden' })
    }
    if (!isR5RequestSchemaReady()) return res.status(503).json({ code: 'r5_request_schema_not_ready' })
    if (!isR5TaskRuntimeSchemaReady()) return res.status(503).json({ code: 'r5_task_runtime_schema_not_ready' })
    const deletion = await pgRunInTransaction(async (client) => {
      const locked = await client.query(
        `SELECT id::text AS id, status,
                inspector_id::text AS inspector_id,
                cleaner_id::text AS cleaner_id,
                assignee_id::text AS assignee_id,
                task_type,
                inspection_mode,
                inspection_scope,
                inspection_due_date::text AS inspection_due_date,
                property_id::text AS property_id
           FROM cleaning_tasks
          WHERE id::text=$1::text
          FOR UPDATE`,
        [id],
      )
      const row = locked?.rows?.[0] || null
      if (!row) return { kind: 'missing' as const }
      if (!await canManageMzappLockboxVideo(user, row, userId, client)) return { kind: 'forbidden' as const }
      await assertCleaningTaskRoleRecordMutable({
        taskId: id,
        actionId: 'upload_access_video',
        actorUserId: userId,
        performedByUserId: userId,
        statusBefore: row.status,
      }, client)
      const needsRestockResult = await client.query(
        `SELECT 1
           FROM cleaning_consumable_usages
          WHERE task_id::text = $1::text
            AND (need_restock = true OR COALESCE(status, '') = 'low')
          LIMIT 1`,
        [id],
      )
      const nextStatus = isInspectionFinishedStatus(row.status)
        ? (needsRestockResult?.rowCount ? 'restock_pending' : 'cleaned')
        : (String(row.status || '').trim() || null)
      await client.query(`DELETE FROM cleaning_task_media WHERE task_id::text=$1::text AND type='lockbox_video'`, [id])
      const up = await client.query(
        `UPDATE cleaning_tasks
            SET status = COALESCE($2::text, status),
                lockbox_video_uploaded_at = NULL,
                updated_at = now()
          WHERE id::text = $1::text
          RETURNING id::text AS id, status, inspector_id, cleaner_id, assignee_id, property_id`,
        [id, nextStatus],
      )
      const updated = up?.rows?.[0] || { ...row, status: nextStatus }
      const patch: any = { lockbox_video_uploaded_at: null, lockbox_video_url: null, key_handover: null }
      if (nextStatus) patch.status = nextStatus
      await emitWorkTaskEvent({
        taskId: `cleaning_task:${id}`,
        sourceType: 'cleaning_tasks',
        sourceRefIds: [id],
        eventType: 'TASK_UPDATED',
        changeScope: 'list',
        changedFields: Object.keys(patch),
        patch,
        causedByUserId: userId,
        visibilityHints: buildCleaningTaskVisibilityHints(updated),
      }, client)
      return { kind: 'committed' as const, nextStatus }
    })
    if (!deletion || deletion.kind === 'missing') return res.status(404).json({ message: 'not found' })
    if (deletion.kind === 'forbidden') return res.status(403).json({ message: 'forbidden' })
    const nextStatus = deletion.nextStatus
    try {
      const { broadcastCleaningEvent } = require('./events')
      broadcastCleaningEvent({ event: 'lockbox_video_deleted', task_id: id })
    } catch {}
    return res.json({ ok: true, status: nextStatus, lockbox_video_uploaded_at: null, lockbox_video_url: null })
  } catch (e: any) {
    if (Number(e?.statusCode || 0) === 409) {
      return res.status(409).json({ code: e?.code || 'work_record_read_only', message: e?.message || 'work_record_read_only' })
    }
    return res.status(500).json({ message: e?.message || 'lockbox_video_delete_failed' })
  }
}

router.delete('/cleaning-tasks/:id/lockbox-video', handleDeleteMzappLockboxVideo)
router.post('/cleaning-tasks/:id/lockbox-video/delete', handleDeleteMzappLockboxVideo)

const inspectionPhotosSchema = z
  .object({
    items: z.array(
      z.object({
        area: z.enum(['toilet', 'living', 'sofa', 'bedroom', 'kitchen', 'bathroom', 'balcony', 'shower_drain', 'unclean']),
        url: z.string().trim().min(1).max(800),
        note: z.string().trim().max(800).optional().nullable(),
        captured_at: z.string().trim().max(64).optional(),
      }),
    ),
    guest_arrival_confirmed: z.boolean().optional(),
    submit_id: z.string().trim().min(1).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    step_key: z.string().trim().min(1).max(120).optional(),
    ...actionAuditBodySchema,
  })
  .strict()

router.get('/work-tasks/:id/form-photos', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const workTaskRef = String(req.params.id || '').trim()
  const sourceIdHints = parseFormPhotoSourceIds((req.query as any)?.source_ids)
  const requestedScope = normalizeFormPhotoViewScope((req.query as any)?.scope)
  const includeVideos = ['1', 'true'].includes(String((req.query as any)?.include_videos || '').trim().toLowerCase())
  const userId = String(user.sub || '').trim()
  if (!workTaskRef) return res.status(400).json({ message: 'missing work task reference' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const taskRows = await resolveFormPhotoTaskRows(workTaskRef, sourceIdHints)
    if (!taskRows.length) return res.status(404).json({ message: 'not found' })
    const scope: FormPhotoViewScope = canViewAll(user) ? (requestedScope || 'manager') : (requestedScope || 'cleaner')
    if (!await canViewFormPhotoTaskRowsForScope(user, taskRows, userId, scope)) return res.status(403).json({ message: 'forbidden' })
    const items = await loadFormPhotoRecords(taskRows, scope, userId, {
      includeVideos,
      includeInspectionUnclean: canViewMzappInspectionUncleanMedia(user),
    })
    return res.json({ task_ids: taskRows.map((row) => row.id), items })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'form_photos_failed' })
  }
})

router.get('/cleaning-tasks/:id/inspection-photos', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const r0 = await pgPool.query(
      `SELECT id, inspector_id, cleaner_id, assignee_id, task_type, inspection_mode, inspection_scope, status
         FROM cleaning_tasks
        WHERE id=$1
        LIMIT 1`,
      [id],
    )
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    if (!await canViewMzappInspectionMedia(user, row, userId)) return res.status(403).json({ message: 'forbidden' })

    const r = await pgPool.query(
      `SELECT type, url, note, captured_at, created_at
       FROM cleaning_task_media
       WHERE task_id=$1 AND type LIKE 'inspection_%'
       ORDER BY created_at ASC`,
      [id],
    )
    const items = (r?.rows || []).map((x: any) => {
      const type = String(x.type || '')
      const area = type.startsWith('inspection_') ? type.slice('inspection_'.length) : type
      return {
        area,
        url: String(x.url || ''),
        note: x.note == null ? null : String(x.note || ''),
        captured_at: x.captured_at ? String(x.captured_at) : null,
        created_at: x.created_at ? String(x.created_at) : null,
      }
    }).filter((item: any) => item.area !== 'unclean' || canViewMzappInspectionUncleanMedia(user))
    const formalSubmission = await loadMzappInspectionPhotoSubmission(pgPool, id)
    const completionAreas = new Set(items.map((item) => String(item.area || '').trim()).filter(Boolean))
    const missingAreas = completionPhotoMissingAreas(completionAreas)
    let completionPhotoException: { items: { area: string; reason: string; media_id: string; captured_at: string }[] } | null = null
    try {
      const exceptionAudit = await pgPool.query(
        `SELECT metadata
         FROM work_task_action_audits
         WHERE source_type='cleaning_tasks'
           AND source_id::text=$1::text
           AND performed_as_action='complete_cleaning'
           AND metadata ? 'completion_photo_exception'
         ORDER BY performed_at DESC, created_at DESC
         LIMIT 1`,
        [id],
      )
      completionPhotoException = normalizeSelfCompletePhotoException(
        exceptionAudit?.rows?.[0]?.metadata?.completion_photo_exception,
        missingAreas,
      )
    } catch (error: any) {
      if (String(error?.code || '') !== '42P01') throw error
    }
    return res.json({
      items,
      formal_submission: {
        ...formalSubmission,
        // An empty current media list is not enough to infer the historical
        // guest-arrival exception. The exact receipt is authoritative for
        // formal submission, while the exception remains false unless a
        // future contract exposes that explicit fact.
        guest_arrival_confirmed: false,
      },
      ...(completionPhotoException ? { photo_exception: completionPhotoException } : {}),
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'inspection_photos_failed' })
  }
})

router.get('/cleaning-tasks/:id/consumables', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const r0 = await pgPool.query('SELECT id, inspector_id, cleaner_id, assignee_id FROM cleaning_tasks WHERE id=$1 LIMIT 1', [id])
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    let canViewConsumables = await canViewMzappTaskConsumables(user, row, userId)
    if (!canViewConsumables) {
      const deferredContext = await loadDeferredInspectionEvidenceAccessContext({
        taskId: id,
        userId,
        client: pgPool,
      })
      canViewConsumables = !!(
        deferredContext
        && await canSubmitMzappInspection(user, deferredContext.actionTask, userId, pgPool)
      )
    }
    if (!canViewConsumables) return res.status(403).json({ message: 'forbidden' })

    const rows = await pgPool.query(
      `SELECT id, item_id, qty, need_restock, note, status, photo_url, photo_urls, item_label, created_at
       FROM cleaning_consumable_usages
       WHERE task_id = $1
       ORDER BY created_at ASC, id ASC`,
      [String(id)],
    )
    const livingPhotoRow = await pgPool.query(
      `SELECT url
       FROM cleaning_task_media
       WHERE task_id::text = $1::text
         AND type = 'consumable_living_room_photo'
       ORDER BY captured_at DESC NULLS LAST, created_at DESC
       LIMIT 1`,
      [String(id)],
    )
    return res.json({
      living_room_photo_url: String(livingPhotoRow?.rows?.[0]?.url || '').trim() || null,
      items: (rows.rows || []).map((x: any) => ({
        id: String(x.id || ''),
        item_id: String(x.item_id || ''),
        qty: Number(x.qty || 0) || 0,
        need_restock: !!x.need_restock,
        note: x.note == null ? null : String(x.note),
        status: String(x.status || ''),
        photo_url: x.photo_url == null ? null : String(x.photo_url),
        photo_urls: normalizeStoredPhotoUrls(x.photo_urls, x.photo_url),
        item_label: x.item_label == null ? null : String(x.item_label),
        created_at: x.created_at == null ? null : String(x.created_at),
      })),
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'consumables_failed' })
  }
})

router.post('/cleaning-tasks/:id/inspection-photos', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  const parsed = inspectionPhotosSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const guestArrivalConfirmed = parsed.data.guest_arrival_confirmed === true
  if (!parsed.data.items.length && !guestArrivalConfirmed) return res.status(400).json({ message: 'inspection_photos_required' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const submitId = String(parsed.data.submit_id || '').trim()
    const stepKey = String(parsed.data.step_key || '').trim()
    const payloadHash = buildIdempotencyPayloadHash(parsed.data)
    if (!isR5TaskRuntimeSchemaReady()) return res.status(503).json({ code: 'r5_task_runtime_schema_not_ready' })
    if (submitId && stepKey) await assertIdempotentStepReceiptsReady(pgPool)
    const limits: Record<string, number> = { toilet: 9, living: 3, sofa: 2, bedroom: 8, kitchen: 2, bathroom: 3, balcony: 3, shower_drain: 1, unclean: 12 }
    const byArea = new Map<string, number>()
    for (const it of parsed.data.items) {
      const a = String(it.area)
      byArea.set(a, (byArea.get(a) || 0) + 1)
      const lim = limits[a] ?? 1
      if ((byArea.get(a) || 0) > lim) return res.status(400).json({ message: '超出数量限制', area: a, limit: lim })
    }
    const transactionResult = await pgRunInTransaction(async (client) => {
      const submission = await authorizeDeferredInspectionCheckinSubmission({
        taskId: id,
        client,
        canSubmit: (task, executor) => canSubmitMzappInspection(user, task, userId, executor),
      })
      if (submission.kind !== 'authorized') return submission

      if (submitId && stepKey) {
        const receipt = await loadIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_inspection_photos',
          scopeId: id,
          submitId,
          stepKey,
        })
        if (receipt) {
          if (String(receipt.payload_hash || '') !== payloadHash) return { kind: 'conflict' as const }
          return { kind: 'replay' as const, responseBody: receipt.response_json || { ok: true } }
        }
      }

      if (parsed.data.items.length) {
        await client.query(`DELETE FROM cleaning_task_media WHERE task_id=$1 AND type LIKE 'inspection_%'`, [id])
        const uuid = require('uuid')
        for (const it of parsed.data.items) {
          const type = `inspection_${it.area}`
          const capturedAt = recordedCaptureTime(it.captured_at)
          await client.query(
            `INSERT INTO cleaning_task_media (id, task_id, type, url, note, captured_at, uploader_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [uuid.v4(), id, type, String(it.url), it.note == null ? null : String(it.note || ''), capturedAt, userId],
          )
        }
      }
      const actionActor = actorAndPerformerFromRequest(user, parsed.data)
      const actionResult = await applyCleaningTaskActionTransition({
        taskId: id,
        actionId: 'submit_inspection',
        actorUserId: actionActor.actorUserId,
        performedByUserId: actionActor.performedByUserId,
        performedByName: actionActor.performedByName,
        metadata: {
          route: 'mzapp.cleaning_tasks.inspection_photos',
          item_count: parsed.data.items.length,
          ...(guestArrivalConfirmed ? { guest_arrival_skip: true } : {}),
        },
      }, client)
      if (actionResult.audit) {
        await reconcileDeferredInspectionCheckinReplacement({
          taskIds: [id],
          actorUserId: actionActor.actorUserId,
          pgClient: client,
        })
      }
      const responseBody = { ok: true, action_result: actionResult }
      if (submitId && stepKey) {
        await saveIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_inspection_photos',
          scopeId: id,
          submitId,
          stepKey,
        }, payloadHash, responseBody)
      }
      return { kind: 'committed' as const, responseBody }
    })
    if (!transactionResult || transactionResult.kind === 'missing') return res.status(404).json({ message: 'not found' })
    if (transactionResult.kind === 'forbidden') return res.status(403).json({ message: 'forbidden' })
    if (transactionResult.kind === 'inspection_arrangement_conflict') {
      return res.status(409).json({ message: transactionResult.guard.reason, ...transactionResult.guard })
    }
    if (transactionResult.kind === 'conflict') {
      return res.status(409).json({ message: 'idempotency_conflict', submit_id: submitId, step_key: stepKey })
    }
    if (transactionResult.kind === 'replay') return res.status(200).json(transactionResult.responseBody)
    try {
      const { broadcastCleaningEvent } = require('./events')
      broadcastCleaningEvent({ event: 'inspection_photos_saved', task_id: id })
    } catch {}
    return res.status(201).json(transactionResult.responseBody)
  } catch (e: any) {
    if (Number(e?.statusCode || 0) === 409) return res.status(409).json({ code: e?.code || 'work_record_read_only', message: e?.message || 'work_record_read_only' })
    if (String(e?.message || '') === 'task_is_cancelled') return res.status(409).json({ message: 'task is cancelled' })
    return res.status(500).json({ message: e?.message || 'inspection_photos_failed' })
  }
})

router.get('/cleaning-tasks/:id/completion-photos', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const r0 = await pgPool.query('SELECT id, inspector_id, cleaner_id, assignee_id FROM cleaning_tasks WHERE id=$1 LIMIT 1', [id])
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    const inspectorId = row.inspector_id ? String(row.inspector_id) : ''
    const cleanerId = row.cleaner_id ? String(row.cleaner_id) : ''
    const assigneeId = row.assignee_id ? String(row.assignee_id) : ''
    if (!canViewAll(user) && inspectorId !== userId && cleanerId !== userId && assigneeId !== userId) return res.status(403).json({ message: 'forbidden' })

    const r = await pgPool.query(
      `SELECT type, url, note, captured_at, created_at
       FROM cleaning_task_media
       WHERE task_id=$1 AND type LIKE 'completion_%'
       ORDER BY created_at ASC`,
      [id],
    )
    const items = (r?.rows || []).map((x: any) => {
      const type = String(x.type || '')
      const area = type.startsWith('completion_') ? type.slice('completion_'.length) : type
      return {
        area,
        url: String(x.url || ''),
        note: x.note == null ? null : String(x.note || ''),
        captured_at: x.captured_at ? String(x.captured_at) : null,
        created_at: x.created_at ? String(x.created_at) : null,
      }
    })
    return res.json({ items })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'completion_photos_failed' })
  }
})

const restockProofSchema = z
  .object({
    items: z.array(
      z.object({
        item_id: z.string().trim().min(1).max(80),
        label: z.string().trim().min(1).max(160).optional().nullable(),
        status: z.enum(['restocked', 'carry_forward', 'unavailable']),
        qty: z.number().int().min(1).optional().nullable(),
        note: z.string().trim().max(800).optional().nullable(),
        proof_url: z.string().trim().min(1).max(800).optional().nullable(),
        proof_urls: z.array(z.string().trim().min(1).max(800)).max(12).optional(),
      }),
    ),
    confirmed_sufficient: z.boolean().optional(),
    submit_id: z.string().trim().min(1).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    step_key: z.string().trim().min(1).max(120).optional(),
    ...actionAuditBodySchema,
  })
  .strict()

router.get('/cleaning-tasks/:id/restock-proof', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const r0 = await pgPool.query('SELECT id, inspector_id, cleaner_id, assignee_id, inspection_mode, task_type FROM cleaning_tasks WHERE id=$1 LIMIT 1', [id])
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    if (!await canViewMzappRestockProof(user, row, userId)) return res.status(403).json({ message: 'forbidden' })

    const r = await pgPool.query(
      `SELECT type, url, note, created_at
       FROM cleaning_task_media
       WHERE task_id=$1 AND (type LIKE 'restock_proof:%' OR type='inspection_consumables_confirmed')
       ORDER BY created_at ASC`,
      [id],
    )
    const rows = r?.rows || []
    const confirmRow = rows.find((x: any) => String(x.type || '').trim() === 'inspection_consumables_confirmed') || null
    const grouped = new Map<string, any>()
    for (const x of rows.filter((row: any) => String(row.type || '').trim().startsWith('restock_proof:'))) {
      const type = String(x.type || '')
      const itemId = type.includes(':') ? type.split(':').slice(1).join(':') : type
      let meta: any = null
      try {
        const raw = String(x.note || '').trim()
        meta = raw && (raw.startsWith('{') || raw.startsWith('[')) ? JSON.parse(raw) : null
      } catch {}
      const proofUrl = (() => {
        const u = String(x.url || '').trim()
        return u && (/^https?:\/\//i.test(u) || isCleaningMediaKey(u)) ? u : null
      })()
      const prev = grouped.get(itemId) || {
        item_id: itemId,
        proof_url: null,
        proof_urls: [] as string[],
        label: String(meta?.label || itemId),
        status: String(meta?.status || ''),
        qty: meta?.qty == null ? null : Number(meta.qty),
        note: meta?.note == null ? null : String(meta.note || ''),
        created_at: x.created_at ? String(x.created_at) : null,
      }
      if (proofUrl && !prev.proof_urls.includes(proofUrl)) prev.proof_urls.push(proofUrl)
      prev.proof_url = prev.proof_urls[0] || null
      grouped.set(itemId, prev)
    }
    const items = Array.from(grouped.values())
    return res.json({
      items,
      confirmed_sufficient: !!confirmRow,
      confirmed_at: confirmRow?.created_at ? String(confirmRow.created_at) : null,
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'restock_proof_failed' })
  }
})

router.post('/cleaning-tasks/:id/restock-proof', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  const parsed = restockProofSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const submitId = String(parsed.data.submit_id || '').trim()
    const stepKey = String(parsed.data.step_key || '').trim()
    const payloadHash = buildIdempotencyPayloadHash(parsed.data)
    const preflightResult = await pgPool.query(
      `SELECT id::text AS id,
              inspector_id::text AS inspector_id,
              cleaner_id::text AS cleaner_id,
              assignee_id::text AS assignee_id,
              task_type,
              inspection_mode,
              inspection_scope,
              property_id::text AS property_id
         FROM cleaning_tasks
        WHERE id::text=$1::text
        LIMIT 1`,
      [id],
    )
    const preflightTask = preflightResult?.rows?.[0] || null
    if (!preflightTask) return res.status(404).json({ message: 'not found' })
    const preflightSelfComplete = stepKey === 'self_complete_restock'
      && await canSubmitMzappSelfCompleteRestock(user, preflightTask, userId)
    if (!preflightSelfComplete && !await canSubmitMzappInspection(user, preflightTask, userId)) {
      return res.status(403).json({ message: 'forbidden' })
    }
    if (!isR5RequestSchemaReady()) return res.status(503).json({ code: 'r5_request_schema_not_ready' })
    if (!isR5TaskRuntimeSchemaReady()) return res.status(503).json({ code: 'r5_task_runtime_schema_not_ready' })

    const uniq = new Set<string>()
    for (const it of parsed.data.items) {
      const k = String(it.item_id || '').trim()
      if (!k) continue
      if (uniq.has(k)) return res.status(400).json({ message: '重复 item_id', item_id: k })
      uniq.add(k)
    }

    const confirmedSufficient = !!parsed.data.confirmed_sufficient
    const restockActionKind = parsed.data.items.length ? 'restock_proof_saved' : 'restock_sufficient_confirmed'
    const restockActionTitle = parsed.data.items.length ? '补货凭证已提交' : '消耗品已确认充足'
    const restockActionBody = parsed.data.items.length ? '检查员已提交补货凭证' : '检查员已确认现场消耗品充足'
    if (!parsed.data.items.length && !confirmedSufficient) {
      return res.status(400).json({ message: '请确认消耗品是否充足，或提交补充记录' })
    }
    if (submitId && stepKey) {
      await assertIdempotentStepReceiptsReady(pgPool)
    }

    const uuid = require('uuid')
    const batchId = uuid.v4()
    const actionActor = actorAndPerformerFromRequest(user, parsed.data)
    const transactionResult = await pgRunInTransaction(async (client) => {
      let lockedTask: any = null
      let selfCompleteRestock = false
      if (preflightSelfComplete) {
        const lockedResult = await client.query(
          `SELECT id::text AS id,
                  COALESCE(status, '') AS status,
                  inspector_id::text AS inspector_id,
                  cleaner_id::text AS cleaner_id,
                  assignee_id::text AS assignee_id,
                  task_type,
                  inspection_mode,
                  inspection_scope,
                  inspection_due_date::text AS inspection_due_date,
                  property_id::text AS property_id
             FROM cleaning_tasks
            WHERE id::text=$1::text
            FOR UPDATE`,
          [id],
        )
        lockedTask = lockedResult?.rows?.[0] || null
        if (!lockedTask) return { kind: 'missing' as const }
        selfCompleteRestock = stepKey === 'self_complete_restock'
          && await canSubmitMzappSelfCompleteRestock(user, lockedTask, userId, client)
        if (!selfCompleteRestock) return { kind: 'forbidden' as const }
      } else {
        const submission = await authorizeDeferredInspectionCheckinSubmission({
          taskId: id,
          client,
          canSubmit: (task, executor) => canSubmitMzappInspection(user, task, userId, executor),
        })
        if (submission.kind !== 'authorized') return submission
        lockedTask = submission.task
      }
      if (selfCompleteRestock) {
        const consumables = await client.query(
          `SELECT 1 FROM cleaning_consumable_usages WHERE task_id::text=$1::text LIMIT 1`,
          [id],
        )
        if (!consumables?.rowCount) return { kind: 'missing_consumables' as const }
      }
      if (submitId && stepKey) {
        const receipt = await loadIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_restock_proof',
          scopeId: String(id),
          submitId,
          stepKey,
        })
        if (receipt) {
          if (String(receipt.payload_hash || '') !== payloadHash) return { kind: 'conflict' as const }
          return { kind: 'replay' as const, responseBody: receipt.response_json || { ok: true } }
        }
      }

      if (isTerminalCleaningStatus(lockedTask.status)) {
        return { kind: 'read_only' as const }
      }

      await client.query(
        `DELETE FROM cleaning_task_media
          WHERE task_id=$1
            AND (type LIKE 'restock_proof:%' OR type='inspection_consumables_confirmed')`,
        [id],
      )
      for (const it of parsed.data.items) {
        const meta = {
          label: it.label == null ? null : String(it.label || ''),
          status: it.status,
          qty: it.qty == null ? null : Number(it.qty),
          note: it.note == null ? null : String(it.note || ''),
        }
        const proofUrls = normalizeStoredPhotoUrls(it.proof_urls, it.proof_url)
        const urlsToPersist = it.status === 'restocked'
          ? (proofUrls.length ? proofUrls : ['no_photo'])
          : ['no_photo']
        for (const url of urlsToPersist) {
          await client.query(
            `INSERT INTO cleaning_task_media (id, task_id, type, url, note, captured_at, uploader_id)
             VALUES ($1,$2,$3,$4,$5,now(),$6)`,
            [uuid.v4(), id, `restock_proof:${it.item_id}`, url, JSON.stringify(meta), userId],
          )
        }
      }
      if (confirmedSufficient) {
        await client.query(
          `INSERT INTO cleaning_task_media (id, task_id, type, url, note, captured_at, uploader_id)
           VALUES ($1,$2,'inspection_consumables_confirmed',$3,$4,now(),$5)`,
          [uuid.v4(), id, 'confirmed', JSON.stringify({ confirmed_sufficient: true }), userId],
        )
      }
      const statusBefore = String(lockedTask.status || '').trim()
      const actionAudit = await recordWorkTaskActionAudit({
        sourceType: 'cleaning_tasks',
        sourceId: String(id),
        performedAsAction: selfCompleteRestock ? 'fill_supplies' : 'record_restock_proof',
        actorUserId: actionActor.actorUserId,
        performedByUserId: actionActor.performedByUserId,
        performedByName: actionActor.performedByName,
        statusBefore,
        statusAfter: statusBefore,
        metadata: {
          route: 'mzapp.cleaning_tasks.restock_proof',
          self_complete_restock: selfCompleteRestock,
          item_count: parsed.data.items.length,
          confirmed_sufficient: confirmedSufficient,
        },
      }, client)
      const responseBody = {
        ok: true,
        action_result: {
          status_before: statusBefore || null,
          status_after: statusBefore || null,
          audit: actionAudit,
        },
      }
      if (submitId && stepKey) {
        await saveIdempotentStepReceipt(client, {
          scopeType: 'cleaning_task_restock_proof',
          scopeId: String(id),
          submitId,
          stepKey,
        }, payloadHash, responseBody)
      }
      return {
        kind: 'committed' as const,
        propertyId: String(lockedTask.property_id || '').trim(),
        responseBody,
      }
    })
    if (!transactionResult || transactionResult.kind === 'missing') return res.status(404).json({ message: 'not found' })
    if (transactionResult.kind === 'forbidden') return res.status(403).json({ message: 'forbidden' })
    if (transactionResult.kind === 'inspection_arrangement_conflict') {
      return res.status(409).json({ message: transactionResult.guard.reason, ...transactionResult.guard })
    }
    if (transactionResult.kind === 'read_only') return res.status(409).json({ message: 'work_record_read_only' })
    if (transactionResult.kind === 'missing_consumables') return res.status(409).json({ message: '请先完成消耗品补充' })
    if (transactionResult.kind === 'conflict') {
      return res.status(409).json({ message: 'idempotency_conflict', submit_id: submitId, step_key: stepKey })
    }
    if (transactionResult.kind === 'replay') return res.status(200).json(transactionResult.responseBody)
    try {
      const { broadcastCleaningEvent } = require('./events')
      broadcastCleaningEvent({ event: restockActionKind, task_id: id })
    } catch {}
    try {
      const { emitNotificationEvent } = require('../services/notificationEvents')
      const operationId = require('uuid').v4()
      const propertyId = transactionResult.propertyId
      if (propertyId) {
        await emitNotificationEvent(
          {
            type: 'WORK_TASK_UPDATED',
            policyKey: 'restock_proof_saved',
            entity: 'cleaning_task',
            entityId: String(id),
            propertyId,
            updatedAt: new Date().toISOString(),
            title: restockActionTitle,
            body: restockActionBody,
            data: { entity: 'cleaning_task', entityId: String(id), action: 'open_task', kind: restockActionKind, task_id: id, batch_id: batchId },
            actorUserId: userId,
          },
          { operationId },
        )
      }
    } catch {}
    return res.status(201).json(transactionResult.responseBody)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'restock_proof_failed' })
  }
})

async function expandGuestCheckoutTaskIds(seedTaskIds: string[]): Promise<string[]> {
  const seedIds = Array.from(new Set((seedTaskIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
  if (!seedIds.length || !hasPg || !pgPool) return seedIds

  const seedResult = await pgPool.query(
    `SELECT id::text AS id,
            order_id::text AS order_id,
            property_id::text AS property_id,
            COALESCE(task_date, date)::date AS task_date
     FROM cleaning_tasks
     WHERE id::text = ANY($1::text[])`,
    [seedIds],
  )
  const seeds = (seedResult?.rows || []).map((row: any) => ({
    id: String(row?.id || '').trim(),
    orderId: String(row?.order_id || '').trim(),
    propertyId: String(row?.property_id || '').trim(),
    taskDate: String(row?.task_date || '').slice(0, 10),
  })).filter((row: any) => row.id)
  if (!seeds.length) return seedIds

  const orderIds = Array.from(new Set(seeds.map((row: any) => row.orderId).filter(Boolean)))
  const fallbackSeeds = seeds.filter((row: any) => !row.orderId && row.propertyId && /^\d{4}-\d{2}-\d{2}$/.test(row.taskDate))
  const propertyIds = Array.from(new Set(fallbackSeeds.map((row: any) => row.propertyId).filter(Boolean)))
  const taskDates = Array.from(new Set(fallbackSeeds.map((row: any) => row.taskDate).filter(Boolean)))
  if (!orderIds.length && !fallbackSeeds.length) return seedIds

  const relatedResult = await pgPool.query(
    `SELECT t.id::text AS id,
            t.order_id::text AS order_id,
            t.property_id::text AS property_id,
            COALESCE(t.task_date, t.date)::date AS task_date
     FROM cleaning_tasks t
     WHERE ${activeCleaningTaskWhereSql('t')}
       AND lower(COALESCE(t.task_type, t.type, '')) IN ('checkin_clean', 'checkout_clean')
       AND (
         t.order_id::text = ANY($1::text[])
         OR (
           t.order_id IS NULL
           AND t.property_id::text = ANY($2::text[])
           AND COALESCE(t.task_date, t.date)::date = ANY($3::date[])
         )
       )`,
    [orderIds.length ? orderIds : ['__no_order__'], propertyIds.length ? propertyIds : ['__no_property__'], taskDates.length ? taskDates : ['1900-01-01']],
  )
  const fallbackKeys = new Set(fallbackSeeds.map((row: any) => `${row.propertyId}|${row.taskDate}`))
  const relatedIds = (relatedResult?.rows || [])
    .filter((row: any) => {
      const orderId = String(row?.order_id || '').trim()
      if (orderId && orderIds.includes(orderId)) return true
      const propertyId = String(row?.property_id || '').trim()
      const taskDate = String(row?.task_date || '').slice(0, 10)
      return !orderId && fallbackKeys.has(`${propertyId}|${taskDate}`)
    })
    .map((row: any) => String(row?.id || '').trim())
    .filter(Boolean)
  return Array.from(new Set([...seedIds, ...relatedIds]))
}

async function emitGuestCheckoutRealtimeEvents(params: {
  taskIds: string[]
  checkedOutAt: string | null
  propertyCode: string
  keysRequired?: number | null
  eventId: string
  cancelled?: boolean
  causedByUserId?: string | null
}) {
  if (!hasPg || !pgPool) return
  const taskIds = Array.from(new Set((params.taskIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
  if (!taskIds.length) return
  const result = await pgPool.query(
    `SELECT id::text AS id, assignee_id, cleaner_id, inspector_id
     FROM cleaning_tasks
     WHERE id::text = ANY($1::text[])`,
    [taskIds],
  )
  for (const row of result?.rows || []) {
    const id = String(row?.id || '').trim()
    if (!id) continue
    await emitWorkTaskEvent({
      taskId: `cleaning_task:${id}`,
      sourceType: 'cleaning_tasks',
      sourceRefIds: [id],
      eventType: 'TASK_UPDATED',
      changeScope: 'list',
      changedFields: ['checked_out_at'],
      patch: { checked_out_at: params.cancelled ? null : params.checkedOutAt },
      causedByUserId: params.causedByUserId || null,
      visibilityHints: buildCleaningTaskVisibilityHints(row),
    })
  }
}

router.post('/cleaning-tasks/:id/guest-checked-out', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    assertR5TaskRuntimeSchemaReady()
    const action = String(req.body?.action || 'set').trim().toLowerCase()
    const r0 = await pgPool.query('SELECT id, checked_out_at, task_type, type FROM cleaning_tasks WHERE id=$1 LIMIT 1', [id])
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    if (String(row.task_type || row.type || '').trim().toLowerCase() !== 'checkout_clean') {
      return res.status(400).json({ message: 'guest_checkout_requires_checkout_task' })
    }
    const taskIds = await expandGuestCheckoutTaskIds([id])
    const prevCheckedOutAt = row.checked_out_at ? String(row.checked_out_at) : null
    if (action === 'unset' || action === 'clear' || action === 'cancel') {
      await pgPool.query(
        `UPDATE cleaning_tasks
         SET checked_out_at = NULL,
             checkout_marked_by = NULL,
             updated_at = now()
         WHERE id::text = ANY($1::text[])`,
        [taskIds],
      )
      try {
        const { broadcastCleaningEvent } = require('./events')
        for (const taskId of taskIds) broadcastCleaningEvent({ event: 'guest_checked_out_cancelled', task_id: taskId })
      } catch {}
      try {
        const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
        let propertyCode = ''
        let propertyId = ''
        try {
          const r = await pgPool.query(
            `SELECT t.property_id::text AS property_id,
                    COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
             FROM cleaning_tasks t
             LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
             LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
             WHERE t.id=$1 LIMIT 1`,
            [id],
          )
          propertyId = String(r?.rows?.[0]?.property_id || '').trim()
          propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
        } catch {}
        const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(taskIds)), ...(await listManagerUserIds())]))
        const eventId = `guest_checked_out_cancelled:${propertyCode || id}:${prevCheckedOutAt || ''}`
      await emitGuestCheckoutRealtimeEvents({
          taskIds,
          checkedOutAt: prevCheckedOutAt,
          propertyCode,
          eventId,
          cancelled: true,
          causedByUserId: userId,
        })
        if (propertyId) {
          const { emitNotificationEvent } = require('../services/notificationEvents')
          await emitNotificationEvent({
            type: 'CLEANING_TASK_UPDATED',
            policyKey: 'guest_checked_out_cancelled',
            entity: 'cleaning_task',
            entityId: String(id),
            propertyId,
            eventId,
            updatedAt: new Date().toISOString(),
            changes: ['status'],
            title: propertyCode ? `待退房：${propertyCode}` : '待退房',
            body: '房源还未退房，待退房',
            data: { entity: 'cleaning_task', entityId: String(id), action: 'open_task', kind: 'guest_checked_out_cancelled', task_id: id, task_ids: taskIds, property_code: propertyCode, checked_out_at: prevCheckedOutAt, event_id: eventId },
            actorUserId: userId,
          })
        }
      } catch {}
      return res.status(201).json({ ok: true })
    }
    await pgPool.query(
      `UPDATE cleaning_tasks
       SET checked_out_at = COALESCE(checked_out_at, now()),
           checkout_marked_by = COALESCE(checkout_marked_by, $2),
           updated_at = now()
       WHERE id::text = ANY($1::text[])`,
      [taskIds, userId],
    )
    try {
      const { broadcastCleaningEvent } = require('./events')
      for (const taskId of taskIds) broadcastCleaningEvent({ event: 'guest_checked_out', task_id: taskId })
    } catch {}
    try {
      const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
      let checkedOutAt: string | null = null
      let propertyCode = ''
      let propertyId = ''
      let keysRequired: number | null = null
      try {
        const r = await pgPool.query(
          `SELECT t.checked_out_at, t.property_id::text AS property_id, COALESCE(o.keys_required, 1) AS keys_required, COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
           FROM cleaning_tasks t
           LEFT JOIN orders o ON (o.id::text) = (t.order_id::text)
           LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
           LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
           WHERE t.id=$1 LIMIT 1`,
          [id],
        )
        checkedOutAt = r?.rows?.[0]?.checked_out_at ? String(r.rows[0].checked_out_at) : null
        propertyId = String(r?.rows?.[0]?.property_id || '').trim()
        propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
        keysRequired = r?.rows?.[0]?.keys_required == null ? null : Number(r.rows[0].keys_required)
      } catch {}
      const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(taskIds)), ...(await listManagerUserIds())]))
      const eventId = `guest_checked_out:${propertyCode || id}:${checkedOutAt || ''}`
      const body = keysRequired && keysRequired >= 2 ? `已退房（${keysRequired}把钥匙）` : '已退房'
        await emitGuestCheckoutRealtimeEvents({
        taskIds,
        checkedOutAt,
        propertyCode,
        keysRequired,
        eventId,
        causedByUserId: userId,
      })
      if (propertyId) {
        const { emitNotificationEvent } = require('../services/notificationEvents')
        await emitNotificationEvent({
          type: 'CLEANING_TASK_UPDATED',
          policyKey: 'guest_checked_out',
          entity: 'cleaning_task',
          entityId: String(id),
          propertyId,
          eventId,
          updatedAt: checkedOutAt || new Date().toISOString(),
          changes: ['status', 'keys'],
          title: propertyCode ? `已退房：${propertyCode}` : '已退房',
          body,
          data: { entity: 'cleaning_task', entityId: String(id), action: 'open_task', kind: 'guest_checked_out', task_id: id, task_ids: taskIds, property_code: propertyCode, checked_out_at: checkedOutAt, keys_required: keysRequired, event_id: eventId },
          actorUserId: userId,
        })
      }
    } catch {}
    return res.status(201).json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'guest_checked_out_failed' })
  }
})

const guestCheckedOutBulkSchema = z
  .object({
    task_ids: z.array(z.string().trim().min(1)).min(1).max(20),
    action: z.enum(['set', 'unset']).optional(),
  })
  .strict()

router.post('/cleaning-tasks/guest-checked-out', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  const parsed = guestCheckedOutBulkSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const ids = Array.from(new Set(parsed.data.task_ids.map((x) => String(x || '').trim()).filter(Boolean)))
  if (!ids.length) return res.status(400).json({ message: 'missing task_ids' })
  try {
    assertR5TaskRuntimeSchemaReady()
    const action = String(parsed.data.action || 'set').trim().toLowerCase()
    const rTypes = await pgPool.query(
      `SELECT id::text AS id,
              order_id::text AS order_id,
              COALESCE(NULLIF(task_type, ''), NULLIF(type, ''))::text AS task_type
       FROM cleaning_tasks
       WHERE id::text = ANY($1::text[])`,
      [ids],
    )
    const checkoutIds = (rTypes?.rows || [])
      .filter((x: any) => String(x?.task_type || '').trim().toLowerCase() === 'checkout_clean')
      .map((x: any) => String(x?.id || '').trim())
      .filter(Boolean)
    if (checkoutIds.length !== ids.length) return res.status(400).json({ message: 'guest_checkout_requires_checkout_task' })
    let ids2 = Array.from(new Set(checkoutIds))
    ids2 = await expandGuestCheckoutTaskIds(ids2)
    if (action === 'unset' || action === 'clear' || action === 'cancel') {
      let prevCheckedOutAt: string | null = null
      try {
        const rPrev = await pgPool.query(`SELECT checked_out_at FROM cleaning_tasks WHERE id=$1 LIMIT 1`, [ids2[0]])
        prevCheckedOutAt = rPrev?.rows?.[0]?.checked_out_at ? String(rPrev.rows[0].checked_out_at) : null
      } catch {}
      await pgPool.query(
        `UPDATE cleaning_tasks
         SET checked_out_at = NULL,
             checkout_marked_by = NULL,
             updated_at = now()
         WHERE id::text = ANY($1::text[])`,
        [ids2],
      )
      try {
        const { broadcastCleaningEvent } = require('./events')
        for (const taskId of ids2) broadcastCleaningEvent({ event: 'guest_checked_out_cancelled', task_id: taskId })
      } catch {}
      let propertyCode = ''
      let propertyId = ''
      try {
        const r = await pgPool.query(
          `SELECT t.property_id::text AS property_id,
                  COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
           FROM cleaning_tasks t
           LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
           LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
           WHERE t.id=$1 LIMIT 1`,
          [ids2[0]],
        )
        propertyId = String(r?.rows?.[0]?.property_id || '').trim()
        propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
      } catch {}
      try {
        const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
        const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(ids2)), ...(await listManagerUserIds())]))
        const eventId = `guest_checked_out_cancelled:${propertyCode || ids2[0]}:${prevCheckedOutAt || ''}`
        await emitGuestCheckoutRealtimeEvents({
          taskIds: ids2,
          checkedOutAt: prevCheckedOutAt,
          propertyCode,
          eventId,
          cancelled: true,
          causedByUserId: userId,
        })
        if (propertyId) {
          const { emitNotificationEvent } = require('../services/notificationEvents')
          await emitNotificationEvent({
            type: 'CLEANING_TASK_UPDATED',
            policyKey: 'guest_checked_out_cancelled',
            entity: 'cleaning_task',
            entityId: String(ids2[0]),
            propertyId,
            eventId,
            updatedAt: new Date().toISOString(),
            changes: ['status'],
            title: propertyCode ? `待退房：${propertyCode}` : '待退房',
            body: '房源还未退房，待退房',
            data: { entity: 'cleaning_task', entityId: String(ids2[0]), action: 'open_task', kind: 'guest_checked_out_cancelled', task_ids: ids2, property_code: propertyCode, checked_out_at: prevCheckedOutAt, event_id: eventId },
            actorUserId: userId,
          })
        }
      } catch {}
      return res.status(201).json({ ok: true })
    }

    await pgPool.query(
      `UPDATE cleaning_tasks
       SET checked_out_at = COALESCE(checked_out_at, now()),
           checkout_marked_by = COALESCE(checkout_marked_by, $2),
           updated_at = now()
       WHERE id::text = ANY($1::text[])`,
      [ids2, userId],
    )
    try {
      const { broadcastCleaningEvent } = require('./events')
      for (const taskId of ids2) broadcastCleaningEvent({ event: 'guest_checked_out', task_id: taskId })
    } catch {}

    let checkedOutAt: string | null = null
    let propertyCode = ''
    let keysRequired: number | null = null
    try {
      const r = await pgPool.query(
        `SELECT t.checked_out_at, COALESCE(o.keys_required, 1) AS keys_required, COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
         FROM cleaning_tasks t
         LEFT JOIN orders o ON (o.id::text) = (t.order_id::text)
         LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
         WHERE t.id=$1 LIMIT 1`,
        [ids2[0]],
      )
      checkedOutAt = r?.rows?.[0]?.checked_out_at ? String(r.rows[0].checked_out_at) : null
      propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
      keysRequired = r?.rows?.[0]?.keys_required == null ? null : Number(r.rows[0].keys_required)
    } catch {}
    const eventId = `guest_checked_out:${propertyCode || ids2[0]}:${checkedOutAt || ''}`
    await emitGuestCheckoutRealtimeEvents({
      taskIds: ids2,
      checkedOutAt,
      propertyCode,
      keysRequired,
      eventId,
      causedByUserId: userId,
    })
    try {
      const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
      const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(ids2)), ...(await listManagerUserIds())]))
      const body = keysRequired && keysRequired >= 2 ? `已退房（${keysRequired}把钥匙）` : '已退房'
      if (propertyCode) {
        const r0 = await pgPool.query(
          `SELECT property_id::text AS property_id
           FROM cleaning_tasks
           WHERE id::text = $1::text
           LIMIT 1`,
          [ids2[0]],
        )
        const propertyId = String(r0?.rows?.[0]?.property_id || '').trim()
        if (propertyId) {
          const { emitNotificationEvent } = require('../services/notificationEvents')
          await emitNotificationEvent({
            type: 'CLEANING_TASK_UPDATED',
            policyKey: 'guest_checked_out',
            entity: 'cleaning_task',
            entityId: String(ids2[0]),
            propertyId,
            eventId,
            updatedAt: checkedOutAt || new Date().toISOString(),
            changes: ['status', 'keys'],
            title: propertyCode ? `已退房：${propertyCode}` : '已退房',
            body,
            data: { entity: 'cleaning_task', entityId: String(ids2[0]), action: 'open_task', kind: 'guest_checked_out', task_ids: ids2, property_code: propertyCode, checked_out_at: checkedOutAt, keys_required: keysRequired, event_id: eventId },
            actorUserId: userId,
          })
        }
      }
    } catch {}
    return res.status(201).json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'guest_checked_out_bulk_failed' })
  }
})

const orderCheckedOutSchema = z
  .object({
    order_id: z.string().trim().min(1),
    action: z.enum(['set', 'unset']).optional(),
  })
  .strict()

router.post('/cleaning-tasks/order-checked-out', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  const parsed = orderCheckedOutSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const orderId = String(parsed.data.order_id || '').trim()
  if (!orderId) return res.status(400).json({ message: 'missing order_id' })
  try {
    assertR5TaskRuntimeSchemaReady()

    const action = String(parsed.data.action || 'set').trim().toLowerCase()
    const rTasks = await pgPool.query(
      `SELECT id::text AS id
       FROM cleaning_tasks
       WHERE order_id::text = $1::text
         AND lower(COALESCE(task_type,'')) = 'checkout_clean'
         AND ${activeCleaningTaskWhereSql('')}
       ORDER BY COALESCE(task_date, date) DESC, id DESC`,
      [orderId],
    )
    let taskIds = Array.from(new Set((rTasks?.rows || []).map((x: any) => String(x.id || '').trim()).filter(Boolean)))
    if (!taskIds.length) return res.status(404).json({ message: 'checkout task not found' })
    taskIds = await expandGuestCheckoutTaskIds(taskIds)

    if (action === 'unset' || action === 'clear' || action === 'cancel') {
      let prevCheckedOutAt: string | null = null
      try {
        const rPrev = await pgPool.query(`SELECT checked_out_at FROM cleaning_tasks WHERE id=$1 LIMIT 1`, [taskIds[0]])
        prevCheckedOutAt = rPrev?.rows?.[0]?.checked_out_at ? String(rPrev.rows[0].checked_out_at) : null
      } catch {}
      await pgPool.query(
        `UPDATE cleaning_tasks
         SET checked_out_at = NULL,
             checkout_marked_by = NULL,
             updated_at = now()
         WHERE id::text = ANY($1::text[])`,
        [taskIds],
      )
      try {
        const { broadcastCleaningEvent } = require('./events')
        for (const taskId of taskIds) broadcastCleaningEvent({ event: 'guest_checked_out_cancelled', task_id: taskId })
      } catch {}
      let propertyCode = ''
      let propertyId = ''
      try {
        const r = await pgPool.query(
          `SELECT t.property_id::text AS property_id,
                  COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
           FROM cleaning_tasks t
           LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
           LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
           WHERE t.id=$1 LIMIT 1`,
          [taskIds[0]],
        )
        propertyId = String(r?.rows?.[0]?.property_id || '').trim()
        propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
      } catch {}
      try {
        const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
        const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(taskIds)), ...(await listManagerUserIds())]))
        const eventId = `guest_checked_out_cancelled:${propertyCode || taskIds[0]}:${prevCheckedOutAt || ''}`
        await emitGuestCheckoutRealtimeEvents({
          taskIds,
          checkedOutAt: prevCheckedOutAt,
          propertyCode,
          eventId,
          cancelled: true,
          causedByUserId: userId,
        })
        if (propertyId) {
          const { emitNotificationEvent } = require('../services/notificationEvents')
          await emitNotificationEvent({
            type: 'CLEANING_TASK_UPDATED',
            policyKey: 'guest_checked_out_cancelled',
            entity: 'cleaning_task',
            entityId: String(taskIds[0]),
            propertyId,
            eventId,
            updatedAt: new Date().toISOString(),
            changes: ['status'],
            title: propertyCode ? `待退房：${propertyCode}` : '待退房',
            body: '房源还未退房，待退房',
            data: { entity: 'cleaning_task', entityId: String(taskIds[0]), action: 'open_task', kind: 'guest_checked_out_cancelled', task_ids: taskIds, property_code: propertyCode, checked_out_at: prevCheckedOutAt, event_id: eventId },
            actorUserId: userId,
          })
        }
      } catch {}
      return res.status(201).json({ ok: true })
    }

    await pgPool.query(
      `UPDATE cleaning_tasks
       SET checked_out_at = COALESCE(checked_out_at, now()),
           checkout_marked_by = COALESCE(checkout_marked_by, $2),
           updated_at = now()
       WHERE id::text = ANY($1::text[])`,
      [taskIds, userId],
    )
    try {
      const { broadcastCleaningEvent } = require('./events')
      for (const taskId of taskIds) broadcastCleaningEvent({ event: 'guest_checked_out', task_id: taskId })
    } catch {}

    let checkedOutAt: string | null = null
    let propertyCode = ''
    let propertyId = ''
    let keysRequired: number | null = null
    try {
      const r = await pgPool.query(
        `SELECT t.checked_out_at,
                COALESCE(o.keys_required, 1) AS keys_required,
                t.property_id::text AS property_id,
                COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
         FROM cleaning_tasks t
         LEFT JOIN orders o ON (o.id::text) = (t.order_id::text)
         LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
         WHERE t.id=$1 LIMIT 1`,
        [taskIds[0]],
      )
      checkedOutAt = r?.rows?.[0]?.checked_out_at ? String(r.rows[0].checked_out_at) : null
      propertyId = String(r?.rows?.[0]?.property_id || '').trim()
      propertyCode = String(r?.rows?.[0]?.property_code || '').trim()
      keysRequired = r?.rows?.[0]?.keys_required == null ? null : Number(r.rows[0].keys_required)
    } catch {}
    const eventId = `guest_checked_out:${propertyCode || taskIds[0]}:${checkedOutAt || ''}`
    await emitGuestCheckoutRealtimeEvents({
      taskIds,
      checkedOutAt,
      propertyCode,
      keysRequired,
      eventId,
      causedByUserId: userId,
    })
    try {
      const { listCleaningTaskUserIdsBulk, listManagerUserIds } = require('./notifications')
      const { emitNotificationEvent } = require('../services/notificationEvents')
      const operationId = require('uuid').v4()
      const to = Array.from(new Set([...(await listCleaningTaskUserIdsBulk(taskIds)), ...(await listManagerUserIds())]))
      const body = keysRequired && keysRequired >= 2 ? `已退房（${keysRequired}把钥匙）` : '已退房'
      if (propertyId) {
        await emitNotificationEvent(
          {
            type: 'CLEANING_TASK_UPDATED',
            policyKey: 'guest_checked_out',
            entity: 'cleaning_task',
            entityId: String(taskIds[0]),
            propertyId,
            eventId,
            updatedAt: checkedOutAt || new Date().toISOString(),
            changes: ['status', 'keys'],
            title: propertyCode ? `已退房：${propertyCode}` : '已退房',
            body,
            data: { entity: 'cleaning_task', entityId: String(taskIds[0]), action: 'open_task', kind: 'guest_checked_out', task_ids: taskIds, property_code: propertyCode, checked_out_at: checkedOutAt, keys_required: keysRequired, event_id: eventId },
            actorUserId: userId,
          },
          { operationId },
        )
      }
    } catch {}
    return res.status(201).json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'order_checked_out_failed' })
  }
})

const orderKeysRequiredSchema = z
  .object({
    order_id: z.string().trim().min(1),
    keys_required: z
      .preprocess((v) => {
        if (v == null) return v
        if (typeof v === 'number') return v
        const n = Number(v)
        return Number.isFinite(n) ? n : v
      }, z.number().int().min(1).max(2)),
  })
  .strict()

router.post('/cleaning-tasks/order-keys-required', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  const parsed = orderKeysRequiredSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const orderId = String(parsed.data.order_id || '').trim()
  const nextK = Math.max(1, Math.min(2, Math.trunc(Number(parsed.data.keys_required))))
  try {
    assertR5TaskRuntimeSchemaReady()

    const r0 = await pgPool.query(`SELECT keys_required FROM orders WHERE id::text = $1::text LIMIT 1`, [orderId])
    const prevK0 = r0?.rows?.[0]?.keys_required == null ? 1 : Number(r0.rows[0].keys_required)
    const prevK = Number.isFinite(prevK0) ? Math.max(1, Math.min(2, Math.trunc(prevK0))) : 1
    if (prevK === nextK) return res.json({ ok: true, skipped: 'no_change' })

    await pgPool.query(`UPDATE orders SET keys_required = $1 WHERE id::text = $2::text`, [nextK, orderId])
    const rTasks = await pgPool.query(
      `UPDATE cleaning_tasks
       SET keys_required = $1, updated_at = now()
       WHERE order_id::text = $2::text
         AND lower(COALESCE(task_type,'')) IN ('checkin_clean','checkout_clean')
         AND ${activeCleaningTaskWhereSql('')}
       RETURNING id::text AS id`,
      [nextK, orderId],
    )
    const touched = Array.from(new Set((rTasks?.rows || []).map((x: any) => String(x.id || '').trim()).filter(Boolean)))
    let allTaskIds: string[] = touched
    try {
      const rAll = await pgPool.query(
        `SELECT id::text AS id
         FROM cleaning_tasks
         WHERE order_id::text = $1::text
           AND lower(COALESCE(task_type,'')) IN ('checkin_clean','checkout_clean')
           AND ${activeCleaningTaskWhereSql('')}`,
        [orderId],
      )
      allTaskIds = Array.from(new Set((rAll?.rows || []).map((x: any) => String(x.id || '').trim()).filter(Boolean)))
    } catch {}

    try {
      const { broadcastCleaningEvent } = require('./events')
      for (const id of allTaskIds) broadcastCleaningEvent({ event: 'cleaning_task_manager_fields_updated', task_id: String(id) })
    } catch {}
    if (allTaskIds.length) {
      try {
        const vis = await pgPool.query(
          `SELECT id::text AS id, assignee_id, cleaner_id, inspector_id, lower(COALESCE(task_type, '')) AS task_type
           FROM cleaning_tasks
           WHERE id::text = ANY($1::text[])`,
          [allTaskIds],
        )
        const byId = new Map<string, any>((vis?.rows || []).map((row: any) => [String(row.id || ''), row]))
        for (const id of allTaskIds) {
          const row = byId.get(String(id)) || { id }
          const taskType = String(row?.task_type || '').trim()
          const isCheckoutTask = taskType === 'checkout_clean'
          const isCheckinTask = taskType === 'checkin_clean'
          await emitWorkTaskEvent({
            taskId: `cleaning_task:${String(id)}`,
            sourceType: 'cleaning_tasks',
            sourceRefIds: [String(id)],
            eventType: 'TASK_UPDATED',
            changeScope: 'list',
            changedFields: [
              'keys_required',
              ...(isCheckoutTask ? ['keys_required_checkout'] : []),
              ...(isCheckinTask ? ['keys_required_checkin'] : []),
              'key_tags',
            ],
            patch: {
              keys_required: nextK,
              ...(isCheckoutTask ? { keys_required_checkout: nextK } : {}),
              ...(isCheckinTask ? { keys_required_checkin: nextK } : {}),
              key_tags: {
                checkout_sets: isCheckoutTask ? nextK : 0,
                checkin_sets: isCheckinTask ? nextK : 0,
                show_checkout: isCheckoutTask && nextK >= 2,
                show_checkin: isCheckinTask && nextK >= 2,
              },
            },
            causedByUserId: String(user?.sub || '').trim() || null,
            visibilityHints: buildCleaningTaskVisibilityHints(row),
          })
        }
      } catch {}
    }

    return res.status(201).json({ ok: true, updated: touched.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'order_keys_required_failed' })
  }
})

const managerFieldItemSchema = z.object({
  id: z.string().trim().min(1),
  checkout_time: z.string().trim().max(32).optional().nullable(),
  checkin_time: z.string().trim().max(32).optional().nullable(),
  guest_special_request: z.string().trim().max(1500).optional().nullable(),
}).strict()

const managerFieldsSchema = z
  .object({
    operation_id: z.string().trim().min(8).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    task_ids: z.array(z.string().trim().min(1)).min(1).max(50),
    items: z.array(managerFieldItemSchema).min(1).max(50).optional(),
    password_task_ids: z.array(z.string().trim().min(1)).min(1).max(50).optional(),
    checkout_time: z.string().trim().max(32).optional().nullable(),
    checkin_time: z.string().trim().max(32).optional().nullable(),
    old_code: z.string().trim().max(64).optional().nullable(),
    new_code: z.string().trim().max(64).optional().nullable(),
    guest_special_request: z.string().trim().max(1500).optional().nullable(),
    keys_required: z
      .preprocess((v) => {
        if (v == null) return v
        if (typeof v === 'number') return v
        const n = Number(v)
        return Number.isFinite(n) ? n : v
      }, z.number().int().min(1).max(2))
      .optional()
      .nullable(),
    password_verification: z.object({
      fields: z.array(z.enum(['old_code', 'new_code'])).min(1).max(2),
      request_id: z.string().trim().min(1).max(100),
      client: z.literal('mobile'),
    }).strict().optional(),
  })
  .strict()

const passwordAuthorityPreviewSchema = z.object({
  task_ids: z.array(z.string().trim().min(1)).min(1).max(50),
  fields: z.array(z.enum(['old_code', 'new_code'])).min(1).max(2),
}).strict()

router.post('/cleaning-tasks/manager-fields/password-preview', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  if (!isPasswordAuthoritySchemaReady()) return res.status(503).json({ code: 'password_authority_schema_not_ready' })
  const parsed = passwordAuthorityPreviewSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const selectedResult = await pgPool.query(
      `SELECT id::text AS id, order_id::text AS order_id,
              lower(COALESCE(task_type, type, '')) AS task_type,
              property_id::text AS property_id,
              COALESCE(task_date, date)::date::text AS task_date,
              old_code_authority_status, new_code_authority_status
       FROM cleaning_tasks
       WHERE id::text = ANY($1::text[])
         AND ${activeCleaningTaskWhereSql('')}`,
      [parsed.data.task_ids],
    )
    const selected = selectedResult?.rows || []
    if (selected.length !== new Set(parsed.data.task_ids).size) return res.status(404).json({ message: 'task not found' })
    const selectedTaskTypes = new Set(selected.map((row: any) => String(row?.task_type || '').trim().toLowerCase()))
    const unsupportedFields = parsed.data.fields.filter((field) => (
      field === 'old_code' ? !selectedTaskTypes.has('checkout_clean') : !selectedTaskTypes.has('checkin_clean')
    ))
    if (unsupportedFields.length) return res.status(400).json({ message: 'password_field_not_applicable' })
    const checkinOrderIds = Array.from(new Set(selected
      .filter((row: any) => row.task_type === 'checkin_clean')
      .map((row: any) => String(row.order_id || '').trim())
      .filter(Boolean)))
    const sameOrderResult = checkinOrderIds.length
      ? await pgPool.query(
          `SELECT id::text AS id, order_id::text AS order_id
           FROM cleaning_tasks
           WHERE order_id::text = ANY($1::text[])
             AND lower(COALESCE(task_type, type, '')) = 'checkout_clean'
             AND ${activeCleaningTaskWhereSql('')}`,
          [checkinOrderIds],
        )
      : { rows: [] }
    const sourceLinkedResult = checkinOrderIds.length
      ? await pgPool.query(
          `SELECT id::text AS id, old_code_source_order_id::text AS source_order_id
           FROM cleaning_tasks
           WHERE old_code_source_order_id::text = ANY($1::text[])
             AND lower(COALESCE(old_code_authority_status, '')) = 'source_linked'
             AND ${activeCleaningTaskWhereSql('')}`,
          [checkinOrderIds],
        )
      : { rows: [] }
    const predictedDependentTaskIds: string[] = []
    const blockedSourceOrderIds: string[] = []
    for (const sourceOrderId of checkinOrderIds) {
      const target = await previewNextCheckinPasswordTarget({ sourceOrderId, client: pgPool })
      if (target.state === 'unique' && target.targetTaskId) predictedDependentTaskIds.push(target.targetTaskId)
      else if (target.state === 'ambiguous' || target.state === 'source_missing') blockedSourceOrderIds.push(sourceOrderId)
    }
    const manualTaskIds = selected.filter((row: any) => !String(row.order_id || '').trim()).map((row: any) => String(row.id))
    return res.json({
      selected_task_ids: selected.map((row: any) => String(row.id)),
      fields: parsed.data.fields,
      same_order_checkout_task_ids: Array.from(new Set((sameOrderResult.rows || []).map((row: any) => String(row.id)))),
      dependent_checkin_task_ids: Array.from(new Set([
        ...(sourceLinkedResult.rows || []).map((row: any) => String(row.id)),
        ...predictedDependentTaskIds,
      ])),
      blocked_source_order_ids: blockedSourceOrderIds,
      manual_task_ids: manualTaskIds,
      requires_manual_source_confirmation: manualTaskIds.length > 0,
      note: manualTaskIds.length ? '手工任务没有订单来源；确认后仅标记为人工核对，不猜测关联订单。' : null,
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'password_preview_failed' })
  }
})

async function handleManagerFields(req: any, res: any) {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!(hasRole(user, 'customer_service') || hasRole(user, 'admin') || hasRole(user, 'offline_manager'))) return res.status(403).json({ message: 'forbidden' })
  if (!isPasswordAuthoritySchemaReady()) return res.status(503).json({ code: 'password_authority_schema_not_ready' })
  const parsed = managerFieldsSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const pool = pgPool
  try {
    assertR5TaskRuntimeSchemaReady()
    const operationId = String(parsed.data.operation_id || '').trim()
    const actorUserId = String(user?.sub || '').trim() || 'unknown-actor'
    const normalizedIdempotencyPayload = {
      ...parsed.data,
      task_ids: Array.from(new Set(parsed.data.task_ids)).sort(),
      ...(parsed.data.items
        ? { items: [...parsed.data.items].sort((a, b) => a.id.localeCompare(b.id)) }
        : {}),
      ...(parsed.data.password_task_ids
        ? { password_task_ids: Array.from(new Set(parsed.data.password_task_ids)).sort() }
        : {}),
      ...(parsed.data.password_verification
        ? {
            password_verification: {
              ...parsed.data.password_verification,
              fields: Array.from(new Set(parsed.data.password_verification.fields)).sort(),
            },
          }
        : {}),
    }
    const idempotencyPayloadHash = operationId ? buildCanonicalIdempotencyPayloadHmac(normalizedIdempotencyPayload) : ''
    const idempotencyScope = {
      scopeType: 'cleaning_task_manager_fields',
      scopeId: actorUserId,
      submitId: operationId,
      stepKey: 'save',
    }
    const repId = String(parsed.data.task_ids[0] || '').trim()
    const generalTaskIdSet = new Set(parsed.data.task_ids.map((id) => String(id || '').trim()).filter(Boolean))
    const managerItems = [...(parsed.data.items || [])].sort((a, b) => a.id.localeCompare(b.id))
    if (new Set(managerItems.map((item) => item.id)).size !== managerItems.length) {
      return res.status(400).json({ message: 'duplicate_manager_field_item' })
    }
    if (managerItems.some((item) => !generalTaskIdSet.has(item.id))) {
      return res.status(400).json({ message: 'manager_field_item_not_in_task_ids' })
    }
    if (managerItems.length && (
      parsed.data.checkout_time !== undefined
      || parsed.data.checkin_time !== undefined
      || parsed.data.guest_special_request !== undefined
    )) {
      return res.status(400).json({ message: 'manager_field_items_conflict_with_legacy_fields' })
    }
    let propertyId = ''
    let prevRow: any = null
    try {
      const r = await pool.query(
        `SELECT t.order_id::text AS order_id, t.property_id::text AS property_id, t.checkout_time, t.checkin_time, t.old_code, t.new_code, t.guest_special_request,
                CASE
                  WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1)
                  ELSE COALESCE(o.keys_required, t.keys_required, 1)
                END AS keys_required,
                COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
         FROM cleaning_tasks t
         LEFT JOIN orders o ON o.id::text = t.order_id::text
         LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
         WHERE t.id=$1 LIMIT 1`,
        [repId],
      )
      prevRow = r?.rows?.[0] || null
      propertyId = String(prevRow?.property_id || '').trim()
    } catch {}
    const fields: string[] = []
    const fieldNames: string[] = []
    const vals: any[] = []
    const push = (sql: string, v: any) => {
      vals.push(v)
      fieldNames.push(sql)
      fields.push(`${sql} = $${vals.length}`)
    }
    const norm = (v: any) => String(v ?? '').replace(/\s+/g, ' ').trim()
    const eqNorm = (a: any, b: any) => norm(a) === norm(b)
    let nextKeysRequired: number | null = null
    let keysOrderIds: string[] = []
    let keysNullIds: string[] = []
    let keysTargetTaskIds: string[] = []
    if (parsed.data.checkout_time !== undefined && !eqNorm(parsed.data.checkout_time, prevRow?.checkout_time)) push('checkout_time', parsed.data.checkout_time)
    if (parsed.data.checkin_time !== undefined && !eqNorm(parsed.data.checkin_time, prevRow?.checkin_time)) push('checkin_time', parsed.data.checkin_time)
    if (parsed.data.old_code !== undefined) push('old_code', parsed.data.old_code)
    if (parsed.data.new_code !== undefined) push('new_code', parsed.data.new_code)
    if (parsed.data.guest_special_request !== undefined && !eqNorm(parsed.data.guest_special_request, prevRow?.guest_special_request)) push('guest_special_request', parsed.data.guest_special_request)
    if (parsed.data.keys_required !== undefined) {
      const nextK = parsed.data.keys_required == null ? 1 : Number(parsed.data.keys_required)
      if (Number.isFinite(nextK)) {
        const nextK2 = Math.max(1, Math.min(2, Math.trunc(nextK)))
        try {
          const ids0 = Array.from(new Set(parsed.data.task_ids.map((x) => String(x || '').trim()).filter(Boolean)))
          const rrIds = await pool.query(
            `SELECT t.id::text AS id, t.order_id::text AS order_id, t.task_type::text AS task_type,
                    COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
                    COALESCE(t.task_date, t.date)::text AS task_date
             FROM cleaning_tasks t
             LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
             LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
             WHERE t.id::text = ANY($1::text[])`,
            [ids0],
          )
          const pickedRows = (() => {
            const rows = (rrIds?.rows || []) as any[]
            const checkins = rows.filter((x: any) => String(x?.task_type || '').trim().toLowerCase() === 'checkin_clean')
            if (checkins.length) return checkins
            return []
          })()
          let incomingRows = pickedRows
          if (!incomingRows.length) {
            const rows = (rrIds?.rows || []) as any[]
            const propertyIds = Array.from(new Set(rows.map((x: any) => String(x?.property_id || '').trim()).filter(Boolean)))
            const taskDates = rows.map((x: any) => String(x?.task_date || '').slice(0, 10)).filter(Boolean).sort()
            const propertyId0 = propertyIds.length === 1 ? propertyIds[0] : ''
            const taskDate0 = taskDates[0] || ''
            if (propertyId0 && taskDate0) {
              const nextCheckins = await pool.query(
                `WITH candidates AS (
                   SELECT t.id::text AS id, t.order_id::text AS order_id,
                          COALESCE(t.task_date, t.date)::date AS task_date
                   FROM cleaning_tasks t
                   LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
                   LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
                   LEFT JOIN orders o ON o.id::text = t.order_id::text
                   WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
                     AND COALESCE(t.task_date, t.date)::date >= $2::date
                     AND lower(COALESCE(t.task_type, '')) = 'checkin_clean'
                     AND ${activeCleaningTaskWhereSql('t')}
                     AND ${validCleaningTaskOrderWhereSql('t', 'o')}
                 )
                 SELECT id, order_id, task_date::text AS task_date
                 FROM candidates
                 WHERE task_date = (SELECT MIN(task_date) FROM candidates)`,
                [propertyId0, taskDate0],
              )
              incomingRows = nextCheckins?.rows || []
            }
          }
          if (!incomingRows.length) {
            const rows = (rrIds?.rows || []) as any[]
            const checkoutRows = rows.filter((x: any) => String(x?.task_type || '').trim().toLowerCase() === 'checkout_clean')
            if (checkoutRows.length === rows.length) incomingRows = checkoutRows
          }
          keysTargetTaskIds = Array.from(new Set(incomingRows.map((x: any) => String(x.id || '').trim()).filter(Boolean))).sort()
          keysOrderIds = Array.from(new Set(incomingRows.map((x: any) => String(x.order_id || '').trim()).filter(Boolean)))
          keysNullIds = Array.from(new Set(incomingRows.filter((x: any) => !String(x.order_id || '').trim()).map((x: any) => String(x.id || '').trim()).filter(Boolean)))
          if (keysOrderIds.length || keysNullIds.length) {
            const rrk = await pool.query(
              `WITH target_orders AS (SELECT unnest($1::text[]) AS order_id),
                    i AS (SELECT unnest($2::text[]) AS id)
               SELECT
                 MIN(CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) AS min_k,
                 MAX(CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) AS max_k,
                 SUM(CASE WHEN (CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) <> $3 THEN 1 ELSE 0 END) AS diff_count
               FROM cleaning_tasks t
               LEFT JOIN orders o ON o.id::text = t.order_id::text
               WHERE (t.order_id::text IN (SELECT order_id FROM target_orders))
                  OR (t.order_id IS NULL AND t.id::text IN (SELECT id FROM i))`,
              [keysOrderIds, keysNullIds, nextK2],
            )
            const diffCount = rrk?.rows?.[0]?.diff_count == null ? 0 : Number(rrk.rows[0].diff_count)
            if (Number.isFinite(diffCount)) nextKeysRequired = nextK2
          }
        } catch {
        }
      }
    }
    if (parsed.data.keys_required !== undefined && !keysTargetTaskIds.length) {
      return res.status(409).json({ message: 'manager_fields_keys_target_missing' })
    }
    const verificationFields = Array.from(new Set([
      ...(parsed.data.old_code !== undefined ? ['old_code' as const] : []),
      ...(parsed.data.new_code !== undefined ? ['new_code' as const] : []),
      ...((parsed.data.password_verification?.fields || []) as Array<'old_code' | 'new_code'>),
    ]))
    const hasItemMutation = managerItems.some((item) => (
      item.checkout_time !== undefined
      || item.checkin_time !== undefined
      || item.guest_special_request !== undefined
    ))
    const hasManagerFieldsMutation = fields.length > 0 || hasItemMutation || nextKeysRequired != null || verificationFields.length > 0
    if (!hasManagerFieldsMutation && !operationId) {
      return res.json({
        ok: true,
        skipped: 'no_change',
        manager_fields_receipt_version: 1,
        authoritative_updates: [],
        projection_refresh_required: false,
      })
    }

    const passwordRequestId = parsed.data.password_verification?.request_id || crypto.randomUUID()
    const transactionResult = await pgRunInTransaction(async (client) => {
      const passwordNoticeChanges: Array<{ taskId: string; field: 'old_code' | 'new_code'; before: any; after: any }> = []
      let keyNoticeSnapshots: Array<{ id: string; order_id: string | null; task_date: string; keys_required: number }> = []
      const loadAuthoritativeUpdates = async (taskIds0: string[]) => {
        const taskIds = Array.from(new Set(taskIds0.map((id) => String(id || '').trim()).filter(Boolean))).sort()
        if (!taskIds.length) return []
        const result = await client.query(
          `SELECT t.id::text AS task_id,
                  lower(COALESCE(t.task_type, t.type, '')) AS task_type,
                  COALESCE(t.task_date, t.date)::date::text AS scheduled_date,
                  t.checkout_time, t.checkin_time, t.old_code, t.new_code, t.guest_special_request,
                  CASE
                    WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1)
                    ELSE COALESCE(o.keys_required, t.keys_required, 1)
                  END AS keys_required,
                  t.old_code_authority_status, t.new_code_authority_status,
                  t.old_code_source_task_id::text AS old_code_source_task_id,
                  t.old_code_source_order_id::text AS old_code_source_order_id,
                  t.old_code_source_field,
                  t.updated_at,
                  COALESCE(v.last_version, 0)::bigint AS current_task_version,
                  COALESCE(latest_event.sequence_no, 0)::bigint AS current_sequence_no
           FROM cleaning_tasks t
           LEFT JOIN orders o ON o.id::text = t.order_id::text
           LEFT JOIN work_task_event_versions v ON v.task_id = ('cleaning_task:' || t.id::text)
           LEFT JOIN LATERAL (
             SELECT e.sequence_no
             FROM work_task_events e
             WHERE e.task_id = ('cleaning_task:' || t.id::text)
             ORDER BY e.sequence_no DESC
             LIMIT 1
           ) latest_event ON true
           WHERE t.id::text = ANY($1::text[])
             AND ${activeCleaningTaskWhereSql('t')}
             AND lower(COALESCE(t.status, '')) NOT IN ('ready', 'completed', 'done')
           ORDER BY t.id`,
          [taskIds],
        )
        return (result?.rows || []).map((row: any) => {
          const { current_task_version, current_sequence_no, ...authoritative } = row
          return {
            ...authoritative,
            keys_required: Math.max(1, Math.min(2, Number(row?.keys_required || 1))),
            task_version: Number(current_task_version || 0),
            sequence_no: Number(current_sequence_no || 0),
          }
        })
      }
      if (operationId) {
        await assertIdempotentStepReceiptsReady(client)
        await client.query(
          'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
          ['cleaning-task-manager-fields', `${actorUserId}:${operationId}`],
        )
        const existing = await loadIdempotentStepReceipt(client, idempotencyScope)
        if (existing) {
          if (String(existing.payload_hash || '') !== idempotencyPayloadHash) {
            const error: any = new Error('idempotency_conflict')
            error.status = 409
            throw error
          }
          const storedResponse = existing.response_json || { ok: true, operation_id: operationId }
          const storedTaskIds = Array.isArray(storedResponse?.authoritative_task_ids)
            ? storedResponse.authoritative_task_ids.map((id: any) => String(id || '').trim()).filter(Boolean)
            : []
          const {
            authoritative_task_ids: _storedTaskIds,
            authoritative_event_receipts: _storedEventReceipts,
            ...publicStoredResponse
          } = storedResponse
          const currentUpdates = storedTaskIds.length
            ? await loadAuthoritativeUpdates(storedTaskIds)
            : []
          const replayTargetsRemainActive = currentUpdates.length === storedTaskIds.length
          return {
            replayed: true,
            responseBody: {
              ...publicStoredResponse,
              ...(storedTaskIds.length ? { authoritative_updates: replayTargetsRemainActive ? currentUpdates : [] } : {}),
              projection_refresh_required: publicStoredResponse?.projection_refresh_required === true || !replayTargetsRemainActive,
            },
            affectedTaskIds: new Set<string>(),
          }
        }
      }
      if (!hasManagerFieldsMutation) {
        const responseBody = {
          ok: true,
          skipped: 'no_change',
          manager_fields_receipt_version: 1,
          authoritative_updates: [],
          projection_refresh_required: false,
          ...(operationId ? { operation_id: operationId } : {}),
        }
        if (operationId) await saveIdempotentStepReceipt(client, idempotencyScope, idempotencyPayloadHash, responseBody)
        return { replayed: false, responseBody, affectedTaskIds: new Set<string>() }
      }
      const generalTaskIds = Array.from(new Set(parsed.data.task_ids.map((x) => String(x || '').trim()).filter(Boolean))).sort()
      const passwordTaskIds = Array.from(new Set((parsed.data.password_task_ids || parsed.data.task_ids).map((x) => String(x || '').trim()).filter(Boolean))).sort()
      const targetTaskIds = Array.from(new Set([...generalTaskIds, ...passwordTaskIds])).sort()
      const affected = new Set<string>()
      const eventPatchByTask = new Map<string, Record<string, any>>()
      const markEventPatch = (taskId: string, patch: Record<string, any>) => {
        eventPatchByTask.set(taskId, { ...(eventPatchByTask.get(taskId) || {}), ...patch })
      }
      const snapshotResult = await client.query(
        `SELECT t.id::text AS id,
                COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id
         FROM cleaning_tasks t
         LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
         WHERE t.id::text = ANY($1::text[])
         ORDER BY t.id`,
        [targetTaskIds],
      )
      if ((snapshotResult?.rows || []).length !== targetTaskIds.length) {
        const error: any = new Error('manager_fields_task_not_found')
        error.status = 404
        throw error
      }
      let lockedPasswordPropertyIds: string[] = []
      if (verificationFields.length) {
        lockedPasswordPropertyIds = Array.from(new Set<string>((snapshotResult?.rows || [])
          .map((row: any) => String(row.property_id || '').trim())
          .filter(Boolean))).sort()
        for (const propertyId of lockedPasswordPropertyIds) await lockCleaningPasswordChainKey(client, propertyId)
      }
      const lockedResult = await client.query(
        `SELECT id::text AS id, order_id::text AS order_id, status,
                lower(COALESCE(task_type, type, '')) AS task_type,
                property_id::text AS property_id, old_code, new_code, checkout_time, checkin_time, guest_special_request,
                COALESCE(task_date, date)::date::text AS task_date
         FROM cleaning_tasks
         WHERE id::text = ANY($1::text[])
           AND ${activeCleaningTaskWhereSql('')}
         ORDER BY id
         FOR UPDATE`,
        [targetTaskIds],
      )
      const lockedTasks = lockedResult?.rows || []
      if (lockedTasks.length !== targetTaskIds.length || lockedTasks.some((row: any) => isTerminalCleaningStatus(row?.status))) {
        const error: any = new Error('manager_fields_task_inactive')
        error.status = 409
        throw error
      }
      if (nextKeysRequired != null) {
        const lockedKeyTargetsResult = await client.query(
          `SELECT id::text AS id, order_id::text AS order_id, status
           FROM cleaning_tasks
           WHERE id::text = ANY($1::text[])
             AND ${activeCleaningTaskWhereSql('')}
           ORDER BY id
           FOR UPDATE`,
          [keysTargetTaskIds],
        )
        const lockedKeyTargets = lockedKeyTargetsResult?.rows || []
        if (lockedKeyTargets.length !== keysTargetTaskIds.length
          || lockedKeyTargets.some((row: any) => isTerminalCleaningStatus(row?.status))) {
          const error: any = new Error('manager_fields_keys_target_changed')
          error.status = 409
          throw error
        }
        keysOrderIds = Array.from(new Set<string>(lockedKeyTargets.map((row: any) => String(row?.order_id || '').trim()).filter(Boolean))).sort()
        keysNullIds = lockedKeyTargets
          .filter((row: any) => !String(row?.order_id || '').trim())
          .map((row: any) => String(row?.id || '').trim())
          .filter(Boolean)
          .sort()
        if (!keysOrderIds.length && !keysNullIds.length) {
          const error: any = new Error('manager_fields_keys_target_changed')
          error.status = 409
          throw error
        }
        if (keysOrderIds.length) {
          const lockedOrdersResult = await client.query(
            'SELECT id::text AS id FROM orders WHERE id::text = ANY($1::text[]) ORDER BY id FOR UPDATE',
            [keysOrderIds],
          )
          if ((lockedOrdersResult?.rows || []).length !== keysOrderIds.length) {
            const error: any = new Error('manager_fields_keys_target_changed')
            error.status = 409
            throw error
          }
        }
        const lockedKeyValuesResult = await client.query(
          `SELECT
             MIN(CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) AS min_k,
             MAX(CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) AS max_k,
             SUM(CASE WHEN (CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) <> $2 THEN 1 ELSE 0 END) AS diff_count,
             json_agg(json_build_object('id', t.id, 'order_id', t.order_id,
               'task_date', COALESCE(t.task_date, t.date)::date::text,
               'keys_required', CASE WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1) ELSE COALESCE(o.keys_required, t.keys_required, 1) END) ORDER BY t.id) AS notice_snapshots
           FROM cleaning_tasks t
           LEFT JOIN orders o ON o.id::text = t.order_id::text
           WHERE t.id::text = ANY($1::text[])`,
          [keysTargetTaskIds, nextKeysRequired],
        )
        const lockedKeyValues = lockedKeyValuesResult?.rows?.[0] || {}
        keyNoticeSnapshots = lockedKeyValues.notice_snapshots || []
        const lockedDiffCount = lockedKeyValues.diff_count == null ? 0 : Number(lockedKeyValues.diff_count)
        if (!Number.isFinite(lockedDiffCount) || lockedDiffCount <= 0) nextKeysRequired = null
      }
      if (generalTaskIds.length > 1 && managerItems.length) {
        const lockedTypeById = new Map(lockedTasks.map((row: any) => [String(row.id), String(row.task_type || '').trim().toLowerCase()]))
        for (const item of managerItems) {
          const taskType = lockedTypeById.get(item.id) || ''
          if (item.checkout_time !== undefined && taskType !== 'checkout_clean') {
            const error: any = new Error('checkout_time_target_not_checkout')
            error.status = 400
            throw error
          }
          if (item.checkin_time !== undefined && taskType !== 'checkin_clean') {
            const error: any = new Error('checkin_time_target_not_checkin')
            error.status = 400
            throw error
          }
        }
      }
      const passwordTaskIdSet = new Set(passwordTaskIds)
      const lockedPasswordTasks = lockedTasks.filter((row: any) => passwordTaskIdSet.has(String(row.id)))
      const lockedTaskTypes = new Set(lockedPasswordTasks.map((row: any) => String(row?.task_type || '').trim().toLowerCase()))
      const unsupportedPasswordFields = verificationFields.filter((field) => (
        field === 'old_code' ? !lockedTaskTypes.has('checkout_clean') : !lockedTaskTypes.has('checkin_clean')
      ))
      if (unsupportedPasswordFields.length) {
        const error: any = new Error('password_field_not_applicable')
        error.status = 400
        throw error
      }
      if (verificationFields.length) {
        const verifiedPropertyIds = await normalizeCleaningPasswordChainKeys(
          client,
          lockedPasswordTasks.map((row: any) => row?.property_id),
        )
        if (verifiedPropertyIds.some((propertyId) => !lockedPasswordPropertyIds.includes(propertyId))) {
          const error: any = new Error('password_chain_topology_changed_retry')
          error.status = 409
          throw error
        }
      }

      const passwordAudit: PasswordAuthorityAuditContext = {
        requestId: passwordRequestId,
        actorUserId: String(user?.sub || '').trim() || null,
        actorRole: roleNamesOf(user).join(',') || null,
        client: 'mobile',
      }
      const claimedByTask = new Map<string, Array<'old_code' | 'new_code'>>()
      if (verificationFields.length) {
        for (const row of lockedPasswordTasks) {
          const taskType = String(row?.task_type || '')
          const taskFields = verificationFields.filter((field) => (
            (taskType === 'checkout_clean' && field === 'old_code')
            || (taskType === 'checkin_clean' && field === 'new_code')
          ))
          if (!taskFields.length) continue
          const claimedFields = await claimTaskPasswordAuthorityFields({ taskId: String(row.id), fields: taskFields, client, audit: passwordAudit })
          claimedByTask.set(String(row.id), claimedFields)
        }
      }

      const nonPasswordEntries = fieldNames
        .map((field, index) => ({ field, value: vals[index] }))
        .filter((entry) => entry.field !== 'old_code' && entry.field !== 'new_code')
      if (nonPasswordEntries.length) {
        const assignments = nonPasswordEntries.map((entry, index) => `${entry.field} = $${index + 1}`)
        const transactionValues = [...nonPasswordEntries.map((entry) => entry.value), generalTaskIds]
        const sql = `UPDATE cleaning_tasks SET ${assignments.join(', ')}, updated_at = now() WHERE id::text = ANY($${transactionValues.length}::text[])`
        await client.query(sql, transactionValues)
        for (const taskId of generalTaskIds) {
          affected.add(taskId)
          markEventPatch(taskId, Object.fromEntries(nonPasswordEntries.map((entry) => [entry.field, entry.value])))
        }
      }
      for (const item of managerItems) {
        const entries = [
          ...(item.checkout_time !== undefined ? [{ field: 'checkout_time', value: item.checkout_time }] : []),
          ...(item.checkin_time !== undefined ? [{ field: 'checkin_time', value: item.checkin_time }] : []),
          ...(item.guest_special_request !== undefined ? [{ field: 'guest_special_request', value: item.guest_special_request }] : []),
        ]
        if (!entries.length) continue
        const assignments = entries.map((entry, index) => `${entry.field} = $${index + 1}`)
        await client.query(
          `UPDATE cleaning_tasks SET ${assignments.join(', ')}, updated_at = now() WHERE id::text = $${entries.length + 1}::text`,
          [...entries.map((entry) => entry.value), item.id],
        )
        affected.add(item.id)
        markEventPatch(item.id, Object.fromEntries(entries.map((entry) => [entry.field, entry.value])))
      }

      const passwordEntryByField = new Map(fieldNames.map((field, index) => [field, vals[index]]))
      const linkedOrders = new Set<string>()
      for (const row of lockedPasswordTasks) {
        const taskId = String(row.id)
        const claimedFields = claimedByTask.get(taskId) || []
        const passwordWriteFields = claimedFields.filter((field) => passwordEntryByField.has(field))
        if (passwordWriteFields.length) {
          const assignments = passwordWriteFields.map((field, index) => `${field} = $${index + 1}`)
          const values = passwordWriteFields.map((field) => passwordEntryByField.get(field))
          const writtenPassword = await client.query(
            `UPDATE cleaning_tasks SET ${assignments.join(', ')}, updated_at = now() WHERE id::text = $${values.length + 1}::text RETURNING old_code, new_code`,
            [...values, taskId],
          )
          const writtenRow = writtenPassword?.rows?.[0]
          for (const field of passwordWriteFields) {
            if (writtenRow && !eqNorm(row[field], writtenRow[field])) {
              passwordNoticeChanges.push({ taskId, field, before: row[field], after: writtenRow[field] })
            }
          }
        }
        if (claimedFields.length) {
          const confirmed = await confirmTaskPasswordAuthority({
            taskId,
            fields: claimedFields,
            claimedFields,
            client,
            audit: passwordAudit,
          })
          if (confirmed.updatedFields.length) affected.add(taskId)
          if (confirmed.updatedFields.length) {
            markEventPatch(taskId, Object.fromEntries(confirmed.updatedFields.map((field) => [field, passwordEntryByField.get(field)])))
          }
          if (String(row?.task_type || '') === 'checkin_clean' && confirmed.updatedFields.includes('new_code')) {
            const orderId = String(row?.order_id || '').trim()
            if (orderId) linkedOrders.add(orderId)
          }
        }
      }
      for (const orderId of Array.from(linkedOrders).sort()) {
        const checkoutResult = await syncCheckoutOldCodeFromCheckinNewCode({ orderId, client, audit: passwordAudit })
        if (checkoutResult.targetTaskId) {
          affected.add(String(checkoutResult.targetTaskId))
          markEventPatch(String(checkoutResult.targetTaskId), { old_code: '[updated]' })
        }
        const nextResult = await syncNextCheckinOldCodeFromSourceOrder({ sourceOrderId: orderId, client, audit: passwordAudit })
        if (nextResult.targetTaskId) {
          affected.add(String(nextResult.targetTaskId))
          markEventPatch(String(nextResult.targetTaskId), { old_code: '[updated]' })
        }
      }

      if (nextKeysRequired != null) {
        const doUpdateOrder = async () => {
          if (!keysOrderIds.length) return
          await client.query(
            `UPDATE orders
             SET keys_required = $1
             WHERE id::text = ANY($2::text[])
               AND COALESCE(keys_required, 1) <> $1`,
            [nextKeysRequired, keysOrderIds],
          )
          await client.query(
            `UPDATE cleaning_tasks
             SET keys_required = $1, updated_at = now()
             WHERE order_id::text = ANY($2::text[])
               AND ${activeCleaningTaskWhereSql('')}
               AND lower(COALESCE(status, '')) NOT IN ('ready','completed','done')
               AND COALESCE(keys_required, 1) <> $1`,
            [nextKeysRequired, keysOrderIds],
          )
          const rIds = await client.query(
            `SELECT id::text AS id
             FROM cleaning_tasks
             WHERE order_id::text = ANY($1::text[])
               AND ${activeCleaningTaskWhereSql('')}
               AND lower(COALESCE(status, '')) NOT IN ('ready','completed','done')`,
            [keysOrderIds],
          )
          for (const x of rIds?.rows || []) {
            const id2 = String(x?.id || '').trim()
            if (id2) {
              affected.add(id2)
              markEventPatch(id2, { keys_required: nextKeysRequired })
            }
          }
        }
        const doUpdateNull = async () => {
          if (!keysNullIds.length) return
          await client.query(
            `UPDATE cleaning_tasks
             SET keys_required = $1, updated_at = now()
             WHERE order_id IS NULL
               AND id::text = ANY($2::text[])
               AND ${activeCleaningTaskWhereSql('')}
               AND lower(COALESCE(status, '')) NOT IN ('ready','completed','done')
               AND COALESCE(keys_required, 1) <> $1`,
            [nextKeysRequired, keysNullIds],
          )
          for (const id2 of keysNullIds) {
            affected.add(String(id2))
            markEventPatch(String(id2), { keys_required: nextKeysRequired })
          }
        }
        await doUpdateOrder()
        await doUpdateNull()
      }
      if (affected.size) {
        const affectedIds = Array.from(affected)
        const vis = await client.query(
          `SELECT t.id::text AS id, t.assignee_id, t.cleaner_id, t.inspector_id,
                  lower(COALESCE(t.task_type, '')) AS task_type,
                  t.property_id::text AS property_id,
                  COALESCE(t.task_date, t.date)::text AS task_date,
                  t.checkout_time, t.checkin_time, t.guest_special_request,
                  COALESCE(t.keys_required, 1) AS keys_required,
                  t.order_id::text AS order_id,
                  t.linked_checkout_task_id::text AS linked_checkout_task_id,
                  t.status, t.execution_state,
                  o.checkin::text AS order_checkin,
                  o.checkout::text AS order_checkout
           FROM cleaning_tasks t
           LEFT JOIN orders o ON o.id::text=t.order_id::text
           WHERE EXISTS (
             SELECT 1
             FROM cleaning_tasks affected
             WHERE affected.id::text = ANY($1::text[])
               AND affected.property_id::text=t.property_id::text
               AND COALESCE(affected.task_date, affected.date)::date=COALESCE(t.task_date, t.date)::date
           )
           ORDER BY t.id`,
          [affectedIds],
        )
        const canonicalTurnoverSourceIds = new Set(
          canonicalCleaningTurnoverPairs(vis?.rows || []).flatMap((pair) => pair.source_ids),
        )
        for (const row of vis?.rows || []) {
          const taskId = String(row?.id || '').trim()
          if (!affected.has(taskId)) continue
          const directPatch = eventPatchByTask.get(taskId) || {}
          const eventPatch: Record<string, any> = { ...directPatch }
          const changedFields = new Set(Object.keys(directPatch))
          if (Object.prototype.hasOwnProperty.call(directPatch, 'checkout_time')) {
            eventPatch.start_time = directPatch.checkout_time ?? null
            eventPatch.summary = summaryFromCleaningTimes(row?.checkout_time, row?.checkin_time)
            changedFields.add('start_time')
            changedFields.add('summary')
            changedFields.add('stayed_nights')
            changedFields.add('remaining_nights')
          }
          if (Object.prototype.hasOwnProperty.call(directPatch, 'checkin_time')) {
            const isCheckinTask = String(row?.task_type || '') === 'checkin_clean'
            const isCheckoutTask = String(row?.task_type || '') === 'checkout_clean'
            const hasActualCheckinTask = isCheckinTask || (isCheckoutTask && canonicalTurnoverSourceIds.has(taskId))
            eventPatch.end_time = hasActualCheckinTask ? (directPatch.checkin_time ?? null) : null
            eventPatch.has_checkin_task = hasActualCheckinTask
            eventPatch.checkin_time_note = hasActualCheckinTask ? null : (directPatch.checkin_time ?? null)
            eventPatch.summary = summaryFromCleaningTimes(row?.checkout_time, hasActualCheckinTask ? row?.checkin_time : null)
            changedFields.add('end_time')
            changedFields.add('has_checkin_task')
            changedFields.add('checkin_time_note')
            changedFields.add('summary')
            changedFields.add('stayed_nights')
            changedFields.add('remaining_nights')
          }
          if (Object.prototype.hasOwnProperty.call(directPatch, 'keys_required')) {
            const taskType = String(row?.task_type || '')
            const keyCount = Number(row?.keys_required || 1)
            eventPatch.keys_required_checkout = taskType === 'checkout_clean' ? keyCount : null
            eventPatch.keys_required_checkin = taskType === 'checkin_clean' ? keyCount : null
            eventPatch.key_tags = {
              checkout_sets: taskType === 'checkout_clean' ? keyCount : null,
              checkin_sets: taskType === 'checkin_clean' ? keyCount : null,
              show_checkout: taskType === 'checkout_clean' && keyCount >= 2,
              show_checkin: taskType === 'checkin_clean' && keyCount >= 2,
            }
            changedFields.add('keys_required_checkout')
            changedFields.add('keys_required_checkin')
            changedFields.add('key_tags')
          }
          if (!changedFields.size) continue
          const listFields = ['checkout_time', 'checkin_time', 'keys_required']
          await emitWorkTaskEvent({
            taskId: `cleaning_task:${taskId}`,
            sourceType: 'cleaning_tasks',
            sourceRefIds: [taskId],
            eventType: 'TASK_UPDATED',
            changeScope: Array.from(changedFields).some((field) => listFields.includes(field)) ? 'list' : 'detail',
            changedFields: Array.from(changedFields),
            patch: eventPatch,
            payload: operationId ? { manager_fields: { operation_id: operationId } } : undefined,
            causedByUserId: String(user?.sub || '').trim() || null,
            visibilityHints: buildCleaningTaskVisibilityHints(row),
          }, client)
        }
      }
      const authoritativeTaskIds = Array.from(affected).sort()
      const authoritativeUpdates = await loadAuthoritativeUpdates(authoritativeTaskIds)
      const noticeChanges: ManagerFieldNoticeInput[] = []
      for (const row of lockedTasks) {
        const patch = eventPatchByTask.get(String(row.id)) || {}
        for (const field of ['checkout_time', 'checkin_time', 'guest_special_request'] as const) {
          if (Object.prototype.hasOwnProperty.call(patch, field)) {
            noticeChanges.push({ task: row, field, before: row[field], after: patch[field] })
          }
        }
      }
      for (const change of passwordNoticeChanges) {
        const task = lockedTasks.find((row: any) => String(row.id) === change.taskId)
        if (task) noticeChanges.push({ ...change, task })
      }
      if (nextKeysRequired != null) {
        const seen = new Set<string>()
        for (const task of keyNoticeSnapshots) {
          const key = task.order_id ? 'order:' + task.order_id : 'task:' + task.id
          if (seen.has(key) || Number(task.keys_required) === nextKeysRequired) continue
          seen.add(key)
          noticeChanges.push({ task, field: 'keys_required', before: task.keys_required, after: nextKeysRequired })
        }
      }
      const noticeOperation = operationId || crypto.randomUUID()
      const notices = buildManagerFieldNotices(noticeChanges).map((notice) => ({
        ...notice, eventId: `manager_fields:${notice.taskId}:${noticeOperation}`,
      }))
      const responseBody = {
        ok: true,
        manager_fields_receipt_version: 1,
        manager_field_notices_version: 1,
        manager_field_notices: notices.map(({ inboxBody, ...notice }) => notice),
        authoritative_updates: authoritativeUpdates,
        projection_refresh_required: managerItems.some((item) => item.checkin_time !== undefined)
          || parsed.data.checkin_time !== undefined,
        ...(operationId ? { operation_id: operationId } : {}),
      }
      if (operationId) {
        await saveIdempotentStepReceipt(client, idempotencyScope, idempotencyPayloadHash, {
          ...responseBody,
          authoritative_updates: [],
          authoritative_task_ids: authoritativeTaskIds,
        })
      }
      return { replayed: false, responseBody, affectedTaskIds: affected, notices }
    })
    if (!transactionResult) throw new Error('pg not available')
    if (transactionResult.replayed) {
      return res.status(transactionResult.responseBody?.skipped ? 200 : 201).json({
        ...transactionResult.responseBody,
        replayed: true,
      })
    }
    const affectedTaskIds = transactionResult.affectedTaskIds
    setImmediate(() => {
      ;(async () => {
        try {
          const { broadcastCleaningEvent } = require('./events')
          for (const id of Array.from(affectedTaskIds)) broadcastCleaningEvent({ event: 'cleaning_task_manager_fields_updated', task_id: String(id) })
        } catch {}
        // Durable work-task events are emitted inside the mutation transaction before
        // the operation receipt. This block intentionally retains only broadcasts and
        // external notifications, which are best-effort post-commit side effects.
        try {
          for (const notice of transactionResult.notices || []) {
            const eventId = notice.eventId
            try {
              // Use the changed task's property for notification scope, not the
              // representative request task's property. Recheck booking identity
              // before sending if the task was relinked after the transaction.
              const target = await pool.query(
                `SELECT COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
                        COALESCE(p_id.code, p_code.code, t.property_id::text) AS property_code
                 FROM cleaning_tasks t
                 LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
                 LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
                 WHERE t.id::text = $1 AND t.order_id::text IS NOT DISTINCT FROM $2::text
                 LIMIT 1`,
                [notice.taskId, notice.orderId],
              )
              const targetProperty = target.rows?.[0]
              if (!targetProperty?.property_id) continue
              const targetCode = String(targetProperty.property_code || '').trim()
              await emitNotificationEvent({
                type: 'CLEANING_TASK_UPDATED',
                policyKey: 'task_requirements_changed',
                entity: 'cleaning_task',
                entityId: notice.taskId,
                propertyId: String(targetProperty.property_id),
                eventId,
                updatedAt: new Date().toISOString(),
                changes: notice.changes,
                title: targetCode ? `任务信息更新：${targetCode}` : '任务信息更新',
                body: notice.body,
                inboxBody: notice.inboxBody,
                data: {
                  entity: 'cleaning_task',
                  entityId: notice.taskId,
                  action: 'open_task',
                  kind: 'cleaning_task_manager_fields_updated',
                  task_ids: [notice.taskId],
                  changed_task_id: notice.taskId,
                  changed_order_id: notice.orderId,
                  task_date: notice.taskDate,
                  property_code: targetCode,
                  event_id: eventId,
                },
                actorUserId: String(user?.sub || ''),
              })
            } catch {}
          }
        } catch {}
      })().catch(() => {})
    })
    return res.status(transactionResult.responseBody?.skipped ? 200 : 201).json(transactionResult.responseBody)
  } catch (e: any) {
    if (e instanceof IdempotentStepReceiptsNotReady) return res.status(503).json({ code: e.message })
    return res.status(Number(e?.status || 500)).json({ message: e?.message || 'manager_fields_failed' })
  }
}

router.patch('/cleaning-tasks/manager-fields', requireR5TaskRuntimeSchema, handleManagerFields)
router.post('/cleaning-tasks/manager-fields', requireR5TaskRuntimeSchema, handleManagerFields)

const guestLuggageUpsertSchema = z
  .object({
    task_ids: z.array(z.string().trim().min(1)).min(1).max(50),
    note: z.string().trim().max(1500).optional().nullable(),
    photo_urls: z.array(z.string().trim().min(1).max(1200)).max(3).default([]),
  })
  .strict()

router.post('/cleaning-tasks/guest-luggage', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!canEditGuestLuggage(user)) return res.status(403).json({ message: 'forbidden' })
  const parsed = guestLuggageUpsertSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const actorUserId = String(user.sub || '').trim()
  try {
    await ensureGuestLuggageTables()
    const scope = await resolveGuestLuggageTaskScope(parsed.data.task_ids)
    if (scope.taskDate !== melbourneToday()) return res.status(400).json({ message: '只能编辑当天任务的临时通知' })
    const nextNote = String(parsed.data.note || '').trim() || null
    const nextPhotos = Array.from(new Set(parsed.data.photo_urls.map((url) => String(url || '').trim()).filter(Boolean)))
    if (!nextNote && !nextPhotos.length) return res.status(400).json({ message: '请填写临时通知内容或上传照片' })
    if (nextPhotos.length > 3) return res.status(400).json({ message: '临时通知照片最多 3 张' })

    const result = await pgRunInTransaction(async (client: any) => {
      const existingResult = await client.query(
        `SELECT id, note, photo_urls, version
         FROM guest_luggage_notices
         WHERE property_id = $1 AND task_date = $2::date
         FOR UPDATE`,
        [scope.propertyId, scope.taskDate],
      )
      const existing = existingResult?.rows?.[0] || null
      const mutation = planGuestLuggageMutation(
        existing,
        { note: nextNote, photoUrls: nextPhotos },
        normalizeStoredPhotoUrls,
      )
      if (!mutation.changed) {
        return {
          changed: false,
          notice: await loadGuestLuggageNotice(String(existing.id || ''), actorUserId, client),
        }
      }
      const id = existing ? String(existing.id || '') : require('uuid').v4()
      const version = mutation.version
      if (existing) {
        await client.query(
          `UPDATE guest_luggage_notices
           SET note = $1, photo_urls = $2::jsonb, version = $3, updated_by = $4, updated_at = now()
           WHERE id = $5`,
          [nextNote, JSON.stringify(nextPhotos), version, actorUserId || null, id],
        )
        if (mutation.resetAcknowledgements) {
          await client.query(`DELETE FROM guest_luggage_acknowledgements WHERE notice_id = $1`, [id])
        }
      } else {
        await client.query(
          `INSERT INTO guest_luggage_notices
             (id, property_id, task_date, note, photo_urls, version, created_by, updated_by)
           VALUES ($1, $2, $3::date, $4, $5::jsonb, 1, $6, $6)`,
          [id, scope.propertyId, scope.taskDate, nextNote, JSON.stringify(nextPhotos), actorUserId || null],
        )
      }
      return {
        changed: true,
        notice: await loadGuestLuggageNotice(id, actorUserId, client),
      }
    })
    const notice = result?.notice || null
    if (!notice) return res.status(500).json({ message: 'guest luggage save failed' })
    if (result?.changed) {
      try {
        await emitGuestLuggageTaskEvents({
          taskRows: scope.rows,
          taskIds: scope.taskIds,
          patch: notice,
          actorUserId,
        })
      } catch {}
      try {
        await emitNotificationEvent({
          type: 'GUEST_LUGGAGE_UPDATED',
          policyKey: 'guest_luggage_updated',
          entity: 'cleaning_task',
          entityId: scope.taskIds[0],
          eventId: `guest_luggage:${notice.id}:v${notice.version}`,
          updatedAt: notice.updated_at || new Date().toISOString(),
          changes: ['guest_luggage'],
          priority: 'high',
          title: `当天任务临时通知${scope.propertyCode ? `：${scope.propertyCode}` : ''}`,
          body: [
            notice.note || '请查看说明或照片，并按通知内容处理。',
            notice.photo_urls.length ? `照片：${notice.photo_urls.length} 张` : '',
          ].filter(Boolean).join('\n'),
          data: {
            entity: 'cleaning_task',
            entityId: scope.taskIds[0],
            action: 'open_property_day_notice',
            scope: 'property_day',
            kind: 'guest_luggage_updated',
            task_ids: scope.taskIds,
            task_date: scope.taskDate,
            property_id: scope.propertyId,
            property_code: scope.propertyCode || undefined,
            guest_luggage_id: notice.id,
            guest_luggage_version: notice.version,
            photo_url: notice.photo_urls[0] || null,
            photo_urls: notice.photo_urls,
          },
          actorUserId,
        })
      } catch {}
    }
    return res.status(result?.changed ? 201 : 200).json({ ok: true, changed: !!result?.changed, guest_luggage: notice })
  } catch (e: any) {
    const message = String(e?.message || 'guest_luggage_save_failed')
    if (message === 'invalid task ids' || message === 'tasks must belong to the same property and date' || message === 'missing task ids') {
      return res.status(400).json({ message })
    }
    return res.status(500).json({ message })
  }
})

router.delete('/cleaning-tasks/guest-luggage/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!canEditGuestLuggage(user)) return res.status(403).json({ message: 'forbidden' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const noticeId = String(req.params.id || '').trim()
  const actorUserId = String(user.sub || '').trim()
  if (!noticeId) return res.status(400).json({ message: 'missing id' })
  try {
    await ensureGuestLuggageTables()
    const found = await pgPool.query(
      `SELECT id, property_id::text AS property_id, task_date::text AS task_date, version
       FROM guest_luggage_notices WHERE id = $1 LIMIT 1`,
      [noticeId],
    )
    const notice = found?.rows?.[0] || null
    if (!notice) return res.status(404).json({ message: 'guest luggage notice not found' })
    const taskResult = await pgPool.query(
      `SELECT t.id::text AS id, t.assignee_id::text AS assignee_id, t.cleaner_id::text AS cleaner_id,
              t.inspector_id::text AS inspector_id, lower(COALESCE(t.task_type, '')) AS task_type,
              COALESCE(p_id.code::text, p_code.code::text, t.property_id::text) AS property_code
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
         AND COALESCE(t.task_date, t.date)::date = $2::date
         AND ${activeCleaningTaskWhereSql('t')}`,
      [String(notice.property_id || ''), String(notice.task_date || '').slice(0, 10)],
    )
    const taskRows = taskResult?.rows || []
    const taskIds = taskRows.map((row: any) => String(row.id || '')).filter(Boolean)
    const propertyCode = String(taskRows?.[0]?.property_code || '').trim()
    await pgPool.query(`DELETE FROM guest_luggage_notices WHERE id = $1`, [noticeId])
    try {
      await emitGuestLuggageTaskEvents({ taskRows, taskIds, patch: null, actorUserId })
    } catch {}
    if (taskIds.length) {
      try {
        await emitNotificationEvent({
          type: 'GUEST_LUGGAGE_UPDATED',
          policyKey: 'guest_luggage_updated',
          entity: 'cleaning_task',
          entityId: taskIds[0],
          eventId: `guest_luggage:${noticeId}:deleted:v${Number(notice.version || 1)}`,
          changes: ['guest_luggage'],
          priority: 'high',
          title: `当天任务临时通知已移除${propertyCode ? `：${propertyCode}` : ''}`,
          body: '当天任务中的临时通知已移除。',
          data: {
            entity: 'cleaning_task',
            entityId: taskIds[0],
            action: 'open_property_day_notice',
            scope: 'property_day',
            kind: 'guest_luggage_deleted',
            task_ids: taskIds,
            task_date: String(notice.task_date || '').slice(0, 10),
            property_id: String(notice.property_id || '').trim() || undefined,
            property_code: propertyCode || undefined,
            guest_luggage_id: noticeId,
          },
          actorUserId,
        })
      } catch {}
    }
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: String(e?.message || 'guest_luggage_delete_failed') })
  }
})

router.post('/cleaning-tasks/guest-luggage/:id/ack', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const noticeId = String(req.params.id || '').trim()
  const userId = String(user.sub || '').trim()
  if (!noticeId || !userId) return res.status(400).json({ message: 'missing id' })
  try {
    await ensureGuestLuggageTables()
    const noticeResult = await pgPool.query(
      `SELECT id, property_id::text AS property_id, task_date::text AS task_date, version
       FROM guest_luggage_notices WHERE id = $1 LIMIT 1`,
      [noticeId],
    )
    const noticeRow = noticeResult?.rows?.[0] || null
    if (!noticeRow) return res.status(404).json({ message: 'guest luggage notice not found' })
    const assigned = await pgPool.query(
      `SELECT t.id::text AS id, t.assignee_id::text AS assignee_id, t.cleaner_id::text AS cleaner_id,
              t.inspector_id::text AS inspector_id, lower(COALESCE(t.task_type, '')) AS task_type
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
         AND COALESCE(t.task_date, t.date)::date = $2::date
         AND ${activeCleaningTaskWhereSql('t')}
         AND ($3 = COALESCE(t.cleaner_id::text, t.assignee_id::text) OR $3 = t.inspector_id::text)`,
      [String(noticeRow.property_id || ''), String(noticeRow.task_date || '').slice(0, 10), userId],
    )
    if (!assigned?.rowCount) return res.status(403).json({ message: 'forbidden' })
    await pgPool.query(
      `INSERT INTO guest_luggage_acknowledgements (notice_id, user_id, notice_version, acknowledged_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (notice_id, user_id)
       DO UPDATE SET notice_version = EXCLUDED.notice_version, acknowledged_at = now()`,
      [noticeId, userId, Number(noticeRow.version || 1)],
    )
    const guestLuggage = await loadGuestLuggageNotice(noticeId, userId)
    const allTasks = await pgPool.query(
      `SELECT t.id::text AS id, t.assignee_id::text AS assignee_id, t.cleaner_id::text AS cleaner_id,
              t.inspector_id::text AS inspector_id, lower(COALESCE(t.task_type, '')) AS task_type
       FROM cleaning_tasks t
       LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       WHERE COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) = $1
         AND COALESCE(t.task_date, t.date)::date = $2::date
         AND ${activeCleaningTaskWhereSql('t')}`,
      [String(noticeRow.property_id || ''), String(noticeRow.task_date || '').slice(0, 10)],
    )
    const taskRows = allTasks?.rows || []
    try {
      await emitGuestLuggageTaskEvents({
        taskRows,
        taskIds: taskRows.map((row: any) => String(row.id || '')).filter(Boolean),
        actorUserId: userId,
      })
    } catch {}
    return res.json({ ok: true, guest_luggage: guestLuggage })
  } catch (e: any) {
    return res.status(500).json({ message: String(e?.message || 'guest_luggage_ack_failed') })
  }
})

router.get('/checklist-items', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  try {
    if (!hasPg || !pgPool) return res.json([])
    const r = await pgPool.query(
      `SELECT id, label, kind, required, requires_photo_when_low, active, sort_order
       FROM cleaning_checklist_items
       WHERE active = true
       ORDER BY sort_order ASC NULLS LAST, created_at ASC`,
    )
    return res.json((r?.rows || []).map((x: any) => ({
      id: String(x.id),
      label: String(x.label || ''),
      kind: String(x.kind || 'consumable'),
      required: !!x.required,
      requires_photo_when_low: !!x.requires_photo_when_low,
    })))
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'checklist_failed' })
  }
})

router.post('/checklist-items', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const role = String(user.role || '')
  if (role !== 'admin') return res.status(403).json({ message: 'forbidden' })
  const id = String(req.body?.id || '').trim()
  const label = String(req.body?.label || '').trim()
  const kind = String(req.body?.kind || 'consumable').trim()
  const required = req.body?.required === undefined ? true : !!req.body.required
  const requiresPhoto = req.body?.requires_photo_when_low === undefined ? true : !!req.body.requires_photo_when_low
  const sortOrder = req.body?.sort_order === undefined || req.body?.sort_order === null ? null : Number(req.body.sort_order)
  if (!id || !/^[a-z0-9_]{2,64}$/i.test(id)) return res.status(400).json({ message: 'invalid id' })
  if (!label) return res.status(400).json({ message: 'missing label' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureCleaningChecklistTables()
    await pgPool.query(
      `INSERT INTO cleaning_checklist_items (id, label, kind, required, requires_photo_when_low, active, sort_order, created_by)
       VALUES ($1,$2,$3,$4,$5,true,$6,$7)
       ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label, kind=EXCLUDED.kind, required=EXCLUDED.required, requires_photo_when_low=EXCLUDED.requires_photo_when_low, sort_order=EXCLUDED.sort_order, active=true, updated_at=now()`,
      [id, label, kind, required, requiresPhoto, Number.isFinite(sortOrder as any) ? sortOrder : null, String(user.sub || '')],
    )
    return res.status(201).json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'checklist_upsert_failed' })
  }
})

router.patch('/checklist-items/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const role = String(user.role || '')
  if (role !== 'admin') return res.status(403).json({ message: 'forbidden' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureCleaningChecklistTables()
    const fields: string[] = []
    const vals: any[] = []
    const setField = (k: string, v: any) => {
      vals.push(v)
      fields.push(`${k} = $${vals.length}`)
    }
    if (req.body?.label !== undefined) setField('label', String(req.body.label || '').trim())
    if (req.body?.kind !== undefined) setField('kind', String(req.body.kind || 'consumable').trim())
    if (req.body?.required !== undefined) setField('required', !!req.body.required)
    if (req.body?.requires_photo_when_low !== undefined) setField('requires_photo_when_low', !!req.body.requires_photo_when_low)
    if (req.body?.active !== undefined) setField('active', !!req.body.active)
    if (req.body?.sort_order !== undefined) setField('sort_order', req.body.sort_order === null ? null : Number(req.body.sort_order))
    if (!fields.length) return res.json({ ok: true })
    fields.push(`updated_at = now()`)
    vals.push(id)
    const sql = `UPDATE cleaning_checklist_items SET ${fields.join(', ')} WHERE id = $${vals.length}`
    await pgPool.query(sql, vals)
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'checklist_patch_failed' })
  }
})

router.get('/expenses/bootstrap', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  try {
    const permissions = await listPermissionCodesForUser(user)
    const scopes = await listMzappScopesForUser(user)
    if (!scopes.length) return res.status(403).json({ message: 'forbidden' })
    const properties = scopes.includes('property') ? await listActivePropertiesForMzapp() : []
    return res.json({
      permissions,
      scopes,
      categories: {
        company: COMPANY_EXPENSE_CATEGORIES,
        property: PROPERTY_EXPENSE_CATEGORIES,
      },
      properties,
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'bootstrap_failed' })
  }
})

router.post('/expenses/receipts/upload', upload.single('file'), async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!req.file) return res.status(400).json({ message: 'missing file' })
  try {
    const allowed = await userHasAnyPerm(user, [
      mzappExpensePermission('company', 'submit'),
      mzappExpensePermission('company', 'edit.self'),
      mzappExpensePermission('property', 'submit'),
      mzappExpensePermission('property', 'edit.self'),
    ])
    if (!allowed) return res.status(403).json({ message: 'forbidden' })
    const url = await mzappUploadExpenseReceipt(req.file as Express.Multer.File)
    return res.status(201).json({ url })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'upload_failed' })
  }
})

router.post('/expenses/ocr', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const parsed = mzappExpenseOcrSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ message: 'invalid payload' })
  try {
    const allowed = await userHasAnyPerm(user, [
      mzappExpensePermission(parsed.data.scope, 'submit'),
      mzappExpensePermission(parsed.data.scope, 'edit.self'),
    ])
    if (!allowed) return res.status(403).json({ message: 'forbidden' })
    const result = await ocrExpenseReceipt(parsed.data.receipt_url)
    return res.json(result)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'ocr_failed' })
  }
})

router.post('/expenses', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const parsed = mzappExpenseCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ message: 'invalid payload' })
  const body = parsed.data
  const scope = body.scope as MzappExpenseScope
  try {
    if (!(await mzappUserHasScopePerm(user, scope, 'submit'))) return res.status(403).json({ message: 'forbidden' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    await ensureMzappExpenseSchema()
    await ensureMzappExpenseInvoicesTable()
    const occurredAt = dayOnly(body.occurred_at)
    if (!occurredAt) return res.status(400).json({ message: 'invalid occurred_at' })
    const receiptUrls = normalizeExpenseReceiptUrls(body.receipt_urls)
    if (scope === 'company' && body.property_id) return res.status(400).json({ message: 'property_id_not_allowed' })
    if (scope === 'property' && !String(body.property_id || '').trim()) return res.status(400).json({ message: 'missing property_id' })
    if (scope === 'property' && !(await mzappPropertyExists(String(body.property_id || '').trim()))) return res.status(400).json({ message: 'invalid property_id' })
    const allowedCategories = new Set((scope === 'company' ? COMPANY_EXPENSE_CATEGORIES : PROPERTY_EXPENSE_CATEGORIES).map((item) => item.value))
    if (!allowedCategories.has(String(body.category || '').trim())) return res.status(400).json({ message: 'invalid category' })
    if (String(body.category || '').trim() === 'other' && !String(body.category_detail || '').trim()) return res.status(400).json({ message: 'missing category_detail' })
    const id = crypto.randomUUID()
    const monthKey = occurredAt.slice(0, 7)
    const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
    const payload: any = {
      id,
      occurred_at: occurredAt,
      due_date: occurredAt,
      paid_date: occurredAt,
      month_key: monthKey,
      amount: Number(Number(body.amount || 0).toFixed(2)),
      currency: 'AUD',
      category: String(body.category || '').trim(),
      category_detail: String(body.category || '').trim() === 'other' ? String(body.category_detail || '').trim() : (String(body.category_detail || '').trim() || null),
      expense_name: String(body.expense_name || '').trim() || null,
      note: String(body.note || '').trim() || null,
      invoice_url: receiptUrls[0] || null,
      created_by: String(user.sub || user.username || 'mzapp'),
      generated_from: 'mzapp',
      deleted_at: null,
      deleted_by: null,
      delete_source: null,
    }
    if (scope === 'property') payload.property_id = String(body.property_id || '').trim()
    const keys = Object.keys(payload)
    const vals = keys.map((key) => payload[key])
    const sql = `INSERT INTO ${table} (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${vals.map((_, idx) => `$${idx + 1}`).join(', ')}) RETURNING *`
    const inserted = await pgPool.query(sql, vals)
    await syncExpenseReceipts(scope, id, receiptUrls, user)
    const row = inserted?.rows?.[0] || { ...payload }
    try { const { addAudit } = require('../store'); addAudit(table, id, 'create', null, row, String(user.sub || user.username || 'mzapp')) } catch {}
    return res.status(201).json({ ...row, scope, receipts: await listExpenseReceipts(scope, id) })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'create_failed' })
  }
})

router.get('/expenses/mine', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  try {
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    await ensureMzappExpenseSchema()
    const scopeRaw = String((req.query as any)?.scope || '').trim()
    const allowedScopes = await listMzappScopesForUser(user)
    const scopes = (scopeRaw === 'company' || scopeRaw === 'property') ? [scopeRaw as MzappExpenseScope].filter((item) => allowedScopes.includes(item)) : allowedScopes
    if (!scopes.length) return res.status(403).json({ message: 'forbidden' })
    const limit = Math.max(1, Math.min(100, Number((req.query as any)?.limit || 50) || 50))
    const offset = Math.max(0, Number((req.query as any)?.offset || 0) || 0)
    const out: any[] = []
    for (const scope of scopes) {
      if (!(await mzappUserHasScopePerm(user, scope, 'view.self'))) continue
      const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
      const cols = scope === 'property'
        ? `e.id, e.property_id, p.code AS property_code, p.address AS property_address, p.region AS property_region, e.occurred_at, e.amount, e.currency, e.category, e.category_detail, e.expense_name, e.note, e.invoice_url, e.created_at, e.created_by`
        : `e.id, null::text AS property_id, null::text AS property_code, null::text AS property_address, null::text AS property_region, e.occurred_at, e.amount, e.currency, e.category, e.category_detail, e.expense_name, e.note, e.invoice_url, e.created_at, e.created_by`
      const join = scope === 'property' ? ' LEFT JOIN properties p ON p.id = e.property_id' : ''
      const r = await pgPool.query(
        `SELECT ${cols}
           FROM ${table} e${join}
          WHERE e.created_by = $1
            AND COALESCE(e.generated_from, '') = 'mzapp'
            AND e.deleted_at IS NULL
          ORDER BY e.created_at DESC NULLS LAST, e.occurred_at DESC NULLS LAST, e.id DESC`,
        [String(user.sub || user.username || '')],
      )
      out.push(...(r?.rows || []).map((row: any) => ({ ...row, scope })))
    }
    out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')))
    return res.json({ items: out.slice(offset, offset + limit), total: out.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'list_failed' })
  }
})

router.get('/expenses/mine/:scope/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const scope = String(req.params.scope || '').trim() === 'company' ? 'company' : String(req.params.scope || '').trim() === 'property' ? 'property' : ''
  const id = String(req.params.id || '').trim()
  if (!scope || !id) return res.status(400).json({ message: 'invalid scope or id' })
  try {
    if (!(await mzappUserHasScopePerm(user, scope as MzappExpenseScope, 'view.self'))) return res.status(403).json({ message: 'forbidden' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    await ensureMzappExpenseSchema()
    const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
    const join = scope === 'property' ? ' LEFT JOIN properties p ON p.id = e.property_id' : ''
    const cols = scope === 'property'
      ? `e.*, p.code AS property_code, p.address AS property_address, p.region AS property_region`
      : 'e.*'
    const r = await pgPool.query(
      `SELECT ${cols}
         FROM ${table} e${join}
        WHERE e.id = $1
          AND e.created_by = $2
          AND COALESCE(e.generated_from, '') = 'mzapp'
          AND e.deleted_at IS NULL
        LIMIT 1`,
      [id, String(user.sub || user.username || '')],
    )
    const row = r?.rows?.[0]
    if (!row) return res.status(404).json({ message: 'not_found' })
    return res.json({ ...row, scope, receipts: await listExpenseReceipts(scope as MzappExpenseScope, id) })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'detail_failed' })
  }
})

router.patch('/expenses/mine/:scope/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const scope = String(req.params.scope || '').trim() === 'company' ? 'company' : String(req.params.scope || '').trim() === 'property' ? 'property' : ''
  const id = String(req.params.id || '').trim()
  if (!scope || !id) return res.status(400).json({ message: 'invalid scope or id' })
  const parsed = mzappExpenseUpdateSchema.safeParse({ ...(req.body || {}), scope })
  if (!parsed.success) return res.status(400).json({ message: 'invalid payload' })
  try {
    if (!(await mzappUserHasScopePerm(user, scope as MzappExpenseScope, 'edit.self'))) return res.status(403).json({ message: 'forbidden' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    await ensureMzappExpenseSchema()
    const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
    const beforeR = await pgPool.query(
      `SELECT * FROM ${table}
        WHERE id = $1
          AND created_by = $2
          AND COALESCE(generated_from, '') = 'mzapp'
          AND deleted_at IS NULL
        LIMIT 1`,
      [id, String(user.sub || user.username || '')],
    )
    const before = beforeR?.rows?.[0]
    if (!before) return res.status(404).json({ message: 'not_found' })
    const body = parsed.data
    const patch: Record<string, any> = {}
    if (body.occurred_at !== undefined) {
      const occurredAt = dayOnly(body.occurred_at)
      if (!occurredAt) return res.status(400).json({ message: 'invalid occurred_at' })
      patch.occurred_at = occurredAt
      patch.due_date = occurredAt
      patch.paid_date = occurredAt
      patch.month_key = occurredAt.slice(0, 7)
    }
    if (body.amount !== undefined) patch.amount = Number(Number(body.amount || 0).toFixed(2))
    if (body.category !== undefined) patch.category = String(body.category || '').trim()
    const category = String((patch.category ?? before.category ?? '') || '').trim()
    if (category) {
      const allowedCategories = new Set(((scope === 'company' ? COMPANY_EXPENSE_CATEGORIES : PROPERTY_EXPENSE_CATEGORIES)).map((item) => item.value))
      if (!allowedCategories.has(category)) return res.status(400).json({ message: 'invalid category' })
      if (category === 'other') {
        const detail = body.category_detail !== undefined ? String(body.category_detail || '').trim() : String(before.category_detail || '').trim()
        if (!detail) return res.status(400).json({ message: 'missing category_detail' })
        patch.category_detail = detail
      } else if (body.category_detail !== undefined) {
        patch.category_detail = String(body.category_detail || '').trim() || null
      }
    }
    if (scope === 'property' && body.property_id !== undefined) {
      if (!String(body.property_id || '').trim()) return res.status(400).json({ message: 'missing property_id' })
      if (!(await mzappPropertyExists(String(body.property_id || '').trim()))) return res.status(400).json({ message: 'invalid property_id' })
      patch.property_id = String(body.property_id || '').trim()
    }
    if (scope === 'company' && body.property_id !== undefined && String(body.property_id || '').trim()) return res.status(400).json({ message: 'property_id_not_allowed' })
    if (body.expense_name !== undefined) patch.expense_name = String(body.expense_name || '').trim() || null
    if (body.note !== undefined) patch.note = String(body.note || '').trim() || null
    const receiptUrls = body.receipt_urls !== undefined ? normalizeExpenseReceiptUrls(body.receipt_urls) : await listExpenseReceipts(scope as MzappExpenseScope, id).then((rows) => rows.map((row: any) => String(row?.url || '').trim()).filter(Boolean))
    patch.invoice_url = receiptUrls[0] || null
    const keys = Object.keys(patch)
    if (!keys.length && body.receipt_urls === undefined) return res.json({ ...before, scope, receipts: await listExpenseReceipts(scope as MzappExpenseScope, id) })
    const values = keys.map((key) => patch[key])
    if (keys.length) {
      await pgPool.query(
        `UPDATE ${table}
            SET ${keys.map((key, idx) => `"${key}" = $${idx + 1}`).join(', ')}
          WHERE id = $${keys.length + 1}`,
        [...values, id],
      )
    }
    await syncExpenseReceipts(scope as MzappExpenseScope, id, receiptUrls, user)
    const afterR = await pgPool.query(`SELECT * FROM ${table} WHERE id = $1 LIMIT 1`, [id])
    const after = afterR?.rows?.[0] || { ...before, ...patch }
    try { const { addAudit } = require('../store'); addAudit(table, id, 'update', before, after, String(user.sub || user.username || 'mzapp')) } catch {}
    return res.json({ ...after, scope, receipts: await listExpenseReceipts(scope as MzappExpenseScope, id) })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'update_failed' })
  }
})

router.delete('/expenses/mine/:scope/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const scope = String(req.params.scope || '').trim() === 'company' ? 'company' : String(req.params.scope || '').trim() === 'property' ? 'property' : ''
  const id = String(req.params.id || '').trim()
  if (!scope || !id) return res.status(400).json({ message: 'invalid scope or id' })
  try {
    if (!(await mzappUserHasScopePerm(user, scope as MzappExpenseScope, 'delete.self'))) return res.status(403).json({ message: 'forbidden' })
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    await ensureMzappExpenseSchema()
    const table = scope === 'property' ? 'property_expenses' : 'company_expenses'
    const beforeR = await pgPool.query(
      `SELECT * FROM ${table}
        WHERE id = $1
          AND created_by = $2
          AND COALESCE(generated_from, '') = 'mzapp'
          AND deleted_at IS NULL
        LIMIT 1`,
      [id, String(user.sub || user.username || '')],
    )
    const before = beforeR?.rows?.[0]
    if (!before) return res.status(404).json({ message: 'not_found' })
    const now = new Date().toISOString()
    await pgPool.query(
      `UPDATE ${table}
          SET deleted_at = $2,
              deleted_by = $3,
              delete_source = 'mzapp'
        WHERE id = $1`,
      [id, now, String(user.sub || user.username || 'mzapp')],
    )
    const after = { ...before, deleted_at: now, deleted_by: String(user.sub || user.username || 'mzapp'), delete_source: 'mzapp' }
    try { const { addAudit } = require('../store'); addAudit(table, id, 'delete', before, after, String(user.sub || user.username || 'mzapp')) } catch {}
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'delete_failed' })
  }
})

router.get('/expense-receipts/bootstrap', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  try {
    const permissions = await listPermissionCodesForUser(user)
    const scopes = await listMzappScopesForUser(user)
    if (!scopes.length) return res.status(403).json({ message: 'forbidden' })
    const properties = scopes.includes('property') ? await listActivePropertiesForMzapp() : []
    return res.json({
      permissions,
      scopes,
      categories: {
        company: COMPANY_EXPENSE_CATEGORIES,
        property: PROPERTY_EXPENSE_CATEGORIES,
      },
      properties,
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'bootstrap_failed' })
  }
})

router.post('/expense-receipts/images/upload', upload.single('file'), async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!req.file) return res.status(400).json({ message: 'missing file' })
  try {
    const allowed = await userHasAnyPerm(user, [
      mzappExpensePermission('company', 'submit'),
      mzappExpensePermission('company', 'edit.self'),
      mzappExpensePermission('property', 'submit'),
      mzappExpensePermission('property', 'edit.self'),
    ])
    if (!allowed) return res.status(403).json({ message: 'forbidden' })
    const url = await mzappUploadExpenseReceipt(req.file as Express.Multer.File)
    return res.status(201).json({ url })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'upload_failed' })
  }
})

router.post('/expense-receipts', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const parsed = mzappExpenseReceiptCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ message: 'invalid payload' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureMzappExpenseReceiptSchema()
    const normalized = await assertValidReceiptPayload(user, parsed.data, 'submit')
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const receiptId = crypto.randomUUID()
      await client.query(
        `INSERT INTO expense_receipts (id, receipt_date, receipt_total_amount, currency, note, created_by, generated_from)
         VALUES ($1, $2, $3, 'AUD', $4, $5, 'mzapp')`,
        [receiptId, normalized.receipt_date, normalized.receipt_total_amount, normalized.note, mzappActorId(user)],
      )
      await replaceReceiptImages(client, receiptId, normalized.receipt_urls, user)
      for (const item of normalized.items) {
        const itemId = await upsertReceiptItemRow(client, receiptId, item)
        await upsertGeneratedExpenseFromReceiptItem(client, { id: receiptId, receipt_date: normalized.receipt_date, note: normalized.note }, { ...item, id: itemId }, normalized.receipt_urls, user)
      }
      await client.query('COMMIT')
      const detail = await buildReceiptDetail(receiptId, pgPool)
      try { const { addAudit } = require('../store'); addAudit('expense_receipts', receiptId, 'create', null, detail, mzappActorId(user)) } catch {}
      return res.status(201).json(detail)
    } catch (e) {
      try { await client.query('ROLLBACK') } catch {}
      throw e
    } finally {
      client.release()
    }
  } catch (e: any) {
    const msg = String(e?.message || 'create_failed')
    if (['invalid receipt_date','missing receipt_urls','missing items','invalid receipt_total_amount','items_total_mismatch','missing expense_name','invalid item amount','missing property_id','invalid property_id','property_id_not_allowed','invalid category','missing category_detail','forbidden'].includes(msg)) {
      return res.status(msg === 'forbidden' ? 403 : 400).json({ message: msg })
    }
    return res.status(500).json({ message: msg || 'create_failed' })
  }
})

router.get('/expense-receipts/mine', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureMzappExpenseReceiptSchema()
    await backfillLegacyMzappExpensesToReceiptsForUser(user, pgPool)
    const canViewCompany = await mzappUserHasScopePerm(user, 'company', 'view.self')
    const canViewProperty = await mzappUserHasScopePerm(user, 'property', 'view.self')
    if (!canViewCompany && !canViewProperty) return res.status(403).json({ message: 'forbidden' })
    const limit = Math.max(1, Math.min(100, Number((req.query as any)?.limit || 50) || 50))
    const offset = Math.max(0, Number((req.query as any)?.offset || 0) || 0)
    const rows = await pgPool.query(
      `WITH item_summary AS (
         SELECT receipt_id,
                count(*)::int AS item_count,
                bool_or(scope = 'company') AS has_company,
                bool_or(scope = 'property') AS has_property,
                CASE
                  WHEN bool_or(scope = 'company') AND bool_or(scope = 'property') THEN '混合支出'
                  WHEN bool_or(scope = 'property') THEN '房源支出'
                  WHEN bool_or(scope = 'company') THEN '公司支出'
                  ELSE '未分配'
                END AS scope_summary
           FROM expense_receipt_items
          GROUP BY receipt_id
       ),
       first_image AS (
         SELECT DISTINCT ON (receipt_id) receipt_id, id AS first_image_id, url AS first_image_url
           FROM expense_receipt_images
          ORDER BY receipt_id, sort_index ASC, created_at ASC NULLS LAST, id ASC
       )
       SELECT r.*,
              COALESCE(s.item_count, 0) AS item_count,
              COALESCE(s.scope_summary, '未分配') AS scope_summary,
              f.first_image_id,
              f.first_image_url
         FROM expense_receipts
         r
         LEFT JOIN item_summary s ON s.receipt_id = r.id
         LEFT JOIN first_image f ON f.receipt_id = r.id
        WHERE r.created_by = $1
          AND COALESCE(r.generated_from, '') = 'mzapp'
          AND r.deleted_at IS NULL
          AND ($2::boolean OR COALESCE(s.has_company, false) = false)
          AND ($3::boolean OR COALESCE(s.has_property, false) = false)
        ORDER BY r.created_at DESC NULLS LAST, r.id DESC`,
      [mzappActorId(user), canViewCompany, canViewProperty],
    )
    const items = (rows?.rows || []).map((row: any) => ({
      ...row,
      receipt_total_amount: roundMoney(row?.receipt_total_amount || 0),
      item_count: Number(row?.item_count || 0),
      scope_summary: String(row?.scope_summary || '未分配'),
      first_image_id: String(row?.first_image_id || '').trim() || null,
      first_image_url: String(row?.first_image_url || '').trim() || null,
    }))
    return res.json({ items: items.slice(offset, offset + limit), total: items.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'list_failed' })
  }
})

router.get('/expense-receipts/:receiptId/images/:imageId', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const receiptId = String(req.params.receiptId || '').trim()
  const imageId = String(req.params.imageId || '').trim()
  if (!receiptId || !imageId) return res.status(400).json({ message: 'invalid_media_context' })
  if (!hasPg || !pgPool) return res.status(503).json({ message: 'media_storage_unavailable' })
  try {
    const receipt = await buildReceiptDetail(receiptId, pgPool)
    if (!receipt) return res.status(404).json({ code: 'media_not_found', message: 'not_found' })
    if (!(await canViewMzappExpenseReceiptMedia(user, receipt))) {
      return res.status(403).json({ code: 'forbidden_media', message: 'forbidden_media' })
    }
    const image = selectMzappExpenseReceiptImage(receipt, imageId)
    if (!image) return res.status(403).json({ code: 'forbidden_media', message: 'forbidden_media' })

    const reference = String(image?.url || '').trim()
    const objectKey = mzappExpenseReceiptMediaObjectKey(reference)
    if (objectKey) {
      if (!hasR2) return res.status(503).json({ code: 'media_storage_unavailable', message: 'media_storage_unavailable' })
      const object = await r2GetObjectByKey(objectKey)
      if (!object || !object.body?.length) return res.status(404).json({ code: 'media_not_found', message: 'not_found' })
      res.setHeader('Content-Type', object.contentType || 'application/octet-stream')
      res.setHeader('Cache-Control', 'private, no-store, max-age=0')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      return res.status(200).send(object.body)
    }

    const localPath = mzappExpenseReceiptLocalUploadPath(reference)
    if (!localPath) return res.status(404).json({ code: 'media_not_found', message: 'not_found' })
    let body: Buffer
    try {
      body = await fs.promises.readFile(localPath)
    } catch {
      return res.status(404).json({ code: 'media_not_found', message: 'not_found' })
    }
    if (!body.length) return res.status(404).json({ code: 'media_not_found', message: 'not_found' })
    res.setHeader('Content-Type', receiptImageContentType(localPath))
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.status(200).send(body)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'media_read_failed' })
  }
})

router.get('/expense-receipts/mine/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'invalid id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureMzappExpenseReceiptSchema()
    await backfillLegacyMzappExpensesToReceiptsForUser(user, pgPool)
    const detail = await buildReceiptDetail(id, pgPool)
    if (!detail) return res.status(404).json({ message: 'not_found' })
    if (String(detail.created_by || '') !== mzappActorId(user) || String(detail.generated_from || '') !== 'mzapp') return res.status(404).json({ message: 'not_found' })
    const scopes = Array.from(new Set((detail.items || []).map((item: any) => String(item?.scope || '').trim()).filter(Boolean))) as MzappExpenseScope[]
    for (const scope of scopes) {
      if (!(await mzappUserHasScopePerm(user, scope, 'view.self'))) return res.status(403).json({ message: 'forbidden' })
    }
    return res.json(detail)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'detail_failed' })
  }
})

router.patch('/expense-receipts/mine/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'invalid id' })
  const parsed = mzappExpenseReceiptUpdateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ message: 'invalid payload' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureMzappExpenseReceiptSchema()
    const before = await buildReceiptDetail(id, pgPool)
    if (!before || String(before.created_by || '') !== mzappActorId(user) || String(before.generated_from || '') !== 'mzapp') return res.status(404).json({ message: 'not_found' })
    const beforeScopes = Array.from(new Set((before.items || []).map((item: any) => String(item?.scope || '').trim()).filter(Boolean))) as MzappExpenseScope[]
    for (const scope of beforeScopes) {
      if (!(await mzappUserHasScopePerm(user, scope, 'edit.self'))) return res.status(403).json({ message: 'forbidden' })
    }
    const normalized = await assertValidReceiptPayload(user, parsed.data, 'edit.self')
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `UPDATE expense_receipts
            SET receipt_date = $2,
                receipt_total_amount = $3,
                note = $4,
                updated_at = now()
          WHERE id = $1`,
        [id, normalized.receipt_date, normalized.receipt_total_amount, normalized.note],
      )
      await replaceReceiptImages(client, id, normalized.receipt_urls, user)
      const existingIds = new Set((before.items || []).map((item: any) => String(item?.id || '').trim()).filter(Boolean))
      const keptIds = new Set<string>()
      for (const item of normalized.items) {
        const itemId = await upsertReceiptItemRow(client, id, item)
        keptIds.add(itemId)
        await upsertGeneratedExpenseFromReceiptItem(client, { id, receipt_date: normalized.receipt_date, note: normalized.note }, { ...item, id: itemId }, normalized.receipt_urls, user)
      }
      for (const existingId0 of existingIds) {
        const existingId = String(existingId0 || '').trim()
        if (!existingId) continue
        if (keptIds.has(existingId)) continue
        await softDeleteGeneratedExpensesByReceiptItem(client, existingId, user)
        await client.query('DELETE FROM expense_receipt_items WHERE id = $1 AND receipt_id = $2', [existingId, id])
      }
      await client.query('COMMIT')
      const after = await buildReceiptDetail(id, pgPool)
      try { const { addAudit } = require('../store'); addAudit('expense_receipts', id, 'update', before, after, mzappActorId(user)) } catch {}
      return res.json(after)
    } catch (e) {
      try { await client.query('ROLLBACK') } catch {}
      throw e
    } finally {
      client.release()
    }
  } catch (e: any) {
    const msg = String(e?.message || 'update_failed')
    if (['invalid receipt_date','missing receipt_urls','missing items','invalid receipt_total_amount','items_total_mismatch','missing expense_name','invalid item amount','missing property_id','invalid property_id','property_id_not_allowed','invalid category','missing category_detail','forbidden'].includes(msg)) {
      return res.status(msg === 'forbidden' ? 403 : 400).json({ message: msg })
    }
    return res.status(500).json({ message: msg || 'update_failed' })
  }
})

router.delete('/expense-receipts/mine/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'invalid id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    await ensureMzappExpenseReceiptSchema()
    const before = await buildReceiptDetail(id, pgPool)
    if (!before || String(before.created_by || '') !== mzappActorId(user) || String(before.generated_from || '') !== 'mzapp') return res.status(404).json({ message: 'not_found' })
    const scopes = Array.from(new Set((before.items || []).map((item: any) => String(item?.scope || '').trim()).filter(Boolean))) as MzappExpenseScope[]
    for (const scope of scopes) {
      if (!(await mzappUserHasScopePerm(user, scope, 'delete.self'))) return res.status(403).json({ message: 'forbidden' })
    }
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const now = new Date().toISOString()
      const actor = mzappActorId(user)
      await client.query(
        `UPDATE expense_receipts
            SET deleted_at = $2,
                deleted_by = $3,
                delete_source = 'mzapp',
                updated_at = now()
          WHERE id = $1`,
        [id, now, actor],
      )
      await client.query(
        `UPDATE company_expenses
            SET deleted_at = COALESCE(deleted_at, $2),
                deleted_by = COALESCE(deleted_by, $3),
                delete_source = COALESCE(delete_source, 'mzapp')
          WHERE receipt_id = $1
            AND deleted_at IS NULL`,
        [id, now, actor],
      )
      await client.query(
        `UPDATE property_expenses
            SET deleted_at = COALESCE(deleted_at, $2),
                deleted_by = COALESCE(deleted_by, $3),
                delete_source = COALESCE(delete_source, 'mzapp')
          WHERE receipt_id = $1
            AND deleted_at IS NULL`,
        [id, now, actor],
      )
      await client.query('COMMIT')
      const after = await buildReceiptDetail(id, pgPool, { includeDeleted: true })
      try { const { addAudit } = require('../store'); addAudit('expense_receipts', id, 'delete', before, after, actor) } catch {}
      return res.json({ ok: true })
    } catch (e) {
      try { await client.query('ROLLBACK') } catch {}
      throw e
    } finally {
      client.release()
    }
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'delete_failed' })
  }
})

router.get('/expense-receipts/admin/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'invalid id' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  try {
    const allowed = hasRole(user, 'admin') || hasRole(user, 'finance_staff') || hasRole(user, 'customer_service') || await userHasAnyPerm(user, ['finance.tx.write', 'company_expenses.view', 'property_expenses.view'])
    if (!allowed) return res.status(403).json({ message: 'forbidden' })
    await ensureMzappExpenseReceiptSchema()
    const includeDeleted = String((req.query as any)?.include_deleted || '').trim() === '1'
    const detail = await buildReceiptDetail(id, pgPool, { includeDeleted })
    if (!detail) return res.status(404).json({ message: 'not_found' })
    return res.json(detail)
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'detail_failed' })
  }
})

router.post('/upload', upload.single('file'), async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!req.file) return res.status(400).json({ message: 'missing file' })
  try {
    const body: any = (req as any).body || {}
    const watermarkMode = String(body.watermark_mode || '').trim().toLowerCase()
    const watermarkRequested = watermarkMode === 'photo_id_full' || watermarkMode === 'profile_document_full'
    const isImage = isImageUploadCandidate(req.file.mimetype, req.file.originalname)
    const explicitDocumentType = String(body.profile_document_type || '').trim().toLowerCase()
    const inferredDocumentType = watermarkMode === 'photo_id_full'
      ? 'photo_id'
      : watermarkMode === 'profile_document_full'
        ? 'visa_document'
        : ''
    if (explicitDocumentType && !profileDocumentTypeForUpload(explicitDocumentType)) {
      return res.status(400).json({ message: 'invalid_profile_document_type' })
    }
    if (explicitDocumentType && inferredDocumentType && explicitDocumentType !== inferredDocumentType) {
      return res.status(400).json({ message: 'profile_document_watermark_mismatch' })
    }
    const profileDocumentType = profileDocumentTypeForUpload(explicitDocumentType || inferredDocumentType)
    if (profileDocumentType && (!watermarkRequested || !isImage)) {
      return res.status(400).json({ message: 'profile_document_requires_watermarked_image' })
    }
    if (profileDocumentType && !hasR2) {
      return res.status(503).json({ message: 'secure_profile_document_storage_unavailable' })
    }
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    const applyPhotoIdWatermark = async (input: Buffer) => {
      if (!watermarkRequested || !isImage) return input
      const image = sharp(input)
      const meta = await image.metadata()
      const width = Math.max(1, Number(meta.width || 0))
      const height = Math.max(1, Number(meta.height || 0))
      if (!width || !height) return input
      const fontSize = Math.max(18, Math.round(Math.min(width, height) * 0.042))
      const blockWidth = Math.max(320, Math.round(width * 0.68))
      const lineHeight = Math.round(fontSize * 1.35)
      const watermarkLines = PHOTO_ID_WATERMARK_TEXT.split('\n').map((line) => esc(line))
      const textY = fontSize + 8
      const svg = `
        <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
          <g transform="translate(${Math.round(width * 0.16)}, ${Math.round(height * 0.18)}) rotate(-24 ${Math.round(width * 0.34)} ${Math.round(height * 0.28)})">
            ${Array.from({ length: 5 }).map((_, row) => {
              const y = row * Math.max(lineHeight * 3, Math.round(height * 0.18))
              return Array.from({ length: 3 }).map((__, col) => {
                const x = col * Math.max(blockWidth + 56, Math.round(width * 0.34))
                return `
                  <g transform="translate(${x}, ${y})" opacity="0.18">
                    <rect x="-18" y="-${fontSize}" width="${blockWidth}" height="${lineHeight * watermarkLines.length + fontSize}" rx="18" fill="rgba(255,255,255,0.08)" />
                    ${watermarkLines
                      .map((line, idx) => `<text x="0" y="${textY + idx * lineHeight}" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="rgba(220,38,38,0.82)">${line}</text>`)
                      .join('')}
                  </g>
                `
              }).join('')
            }).join('')}
          </g>
        </svg>
      `
      return await image
        .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
        .jpeg({ quality: 90 })
        .toBuffer()
    }

    if (hasR2 && (req.file as any).buffer) {
      const normalized = await normalizeCleaningImageUpload({
        buffer: (req.file as any).buffer,
        contentType: req.file.mimetype,
        originalName: req.file.originalname,
      })
      let buffer: Buffer = normalized.buffer
      buffer = await applyPhotoIdWatermark(buffer)
      const ext = normalized.normalized || (watermarkRequested && isImage) ? '.jpg' : (path.extname(req.file.originalname) || '')
      const userId = String(user?.sub || '').trim()
      if (profileDocumentType && !userId) return res.status(401).json({ message: 'unauthorized' })
      const key = profileDocumentType
        ? `mzapp/profile-documents/${encodeURIComponent(userId)}/${profileDocumentType}/${crypto.randomUUID()}${ext}`
        : `mzapp/${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`
      const mime = normalized.normalized || (watermarkRequested && isImage) ? 'image/jpeg' : (req.file.mimetype || 'application/octet-stream')
      const url = await r2Upload(key, mime, buffer)
      return res.status(201).json(profileDocumentType ? { url: key, key } : {
        url,
        key,
        remote_reference: createMzappTaskPhotoRemoteReference(key),
      })
    }
    const filePath = (req.file as any).path ? String((req.file as any).path) : ''
    if (filePath && watermarkRequested && isImage) {
      const buf = await fs.promises.readFile(filePath)
      const out = await applyPhotoIdWatermark(buf)
      const nextPath = `${filePath}.jpg`
      await fs.promises.writeFile(nextPath, out)
      try { await fs.promises.unlink(filePath) } catch {}
      const url = `/uploads/${path.basename(nextPath)}`
      return res.status(201).json({ url })
    }
    const url = `/uploads/${req.file.filename}`
    return res.status(201).json({ url })
  } catch (e: any) {
    if (e?.code === CLEANING_IMAGE_FORMAT_ERROR) return res.status(415).json({ code: CLEANING_IMAGE_FORMAT_ERROR, message: 'image_format_unsupported' })
    return res.status(500).json({ message: e?.message || 'upload_failed' })
  }
})

function mergeStoredPhotoUrls(existing: any, appended: string[]) {
  return Array.from(new Set([
    ...normalizeStoredPhotoUrls(existing),
    ...normalizeWorkTaskPhotoUrls(appended),
  ]))
}

async function completePropertyFollowupSource(client: any, row: any, completedAt: string, completionPhotoUrls: string[], note: string | null) {
  const sourceType = String(row?.source_type || '').trim()
  const sourceId = String(row?.source_id || '').trim()
  if (!sourceId) return
  if (sourceType === 'property_maintenance') {
    await ensurePropertyMaintenanceColumns()
    const existingRes = await client.query(
      `SELECT repair_photo_urls, repair_notes
         FROM property_maintenance
        WHERE id::text = $1
        LIMIT 1
        FOR UPDATE`,
      [sourceId],
    )
    const existingRow = existingRes?.rows?.[0] || null
    const nextRepairPhotoUrls = mergeStoredPhotoUrls(existingRow?.repair_photo_urls, completionPhotoUrls)
    const nextRepairNotes = note || (existingRow?.repair_notes == null ? null : String(existingRow.repair_notes || '').trim()) || null
    const photoType = await getColumnType('property_maintenance', 'repair_photo_urls')
    const photoExpr = photoType === 'text[]' ? '$3::text[]' : '$3::jsonb'
    await client.query(
      `UPDATE property_maintenance
          SET status = 'completed',
              completed_at = $2::timestamptz,
              repair_photo_urls = ${photoExpr},
              repair_notes = $4,
              review_status = 'pending',
              updated_at = now()
        WHERE id::text = $1
          AND lower(COALESCE(status, '')) NOT IN ('completed', 'done', 'ready', 'pending_review', 'cancelled', 'canceled', 'closed')
        RETURNING id`,
      [
        sourceId,
        completedAt,
        photoType === 'text[]' ? nextRepairPhotoUrls : JSON.stringify(nextRepairPhotoUrls),
        nextRepairNotes,
      ],
    ).then((result: any) => {
      if (Number(result?.rowCount || 0) === 0) {
        throw Object.assign(new Error('work_record_read_only'), { statusCode: 409, code: 'work_record_read_only' })
      }
    })
    return
  }
  if (sourceType === 'property_deep_cleaning') {
    await ensurePropertyDeepCleaningColumns()
    const existingRes = await client.query(
      `SELECT repair_photo_urls, repair_notes
         FROM property_deep_cleaning
        WHERE id::text = $1
        LIMIT 1
        FOR UPDATE`,
      [sourceId],
    )
    const existingRow = existingRes?.rows?.[0] || null
    const nextRepairPhotoUrls = mergeStoredPhotoUrls(existingRow?.repair_photo_urls, completionPhotoUrls)
    const nextRepairNotes = note || (existingRow?.repair_notes == null ? null : String(existingRow.repair_notes || '').trim()) || null
    const photoType = await getColumnType('property_deep_cleaning', 'repair_photo_urls')
    const photoExpr = photoType === 'text[]' ? '$3::text[]' : '$3::jsonb'
    await client.query(
      `UPDATE property_deep_cleaning
          SET status = 'completed',
              completed_at = $2::timestamptz,
              repair_photo_urls = ${photoExpr},
              repair_notes = $4,
              review_status = 'pending',
              updated_at = now()
        WHERE id::text = $1
          AND lower(COALESCE(status, '')) NOT IN ('completed', 'done', 'ready', 'pending_review', 'cancelled', 'canceled', 'closed')
        RETURNING id`,
      [
        sourceId,
        completedAt,
        photoType === 'text[]' ? nextRepairPhotoUrls : JSON.stringify(nextRepairPhotoUrls),
        nextRepairNotes,
      ],
    ).then((result: any) => {
      if (Number(result?.rowCount || 0) === 0) {
        throw Object.assign(new Error('work_record_read_only'), { statusCode: 409, code: 'work_record_read_only' })
      }
    })
    return
  }
  if (sourceType === 'property_daily_necessities') {
    await ensurePropertyDailyNecessitiesColumns()
    const existingRes = await client.query(
      `SELECT photo_urls, note
         FROM property_daily_necessities
        WHERE id::text = $1
        LIMIT 1
        FOR UPDATE`,
      [sourceId],
    )
    const existingRow = existingRes?.rows?.[0] || null
    const nextPhotoUrls = mergeStoredPhotoUrls(existingRow?.photo_urls, completionPhotoUrls)
    const nextNote = note || (existingRow?.note == null ? null : String(existingRow.note || '').trim()) || null
    const photoType = await getColumnType('property_daily_necessities', 'photo_urls')
    const photoExpr = photoType === 'text[]' ? '$2::text[]' : '$2::jsonb'
    await client.query(
      `UPDATE property_daily_necessities
          SET status = 'replaced',
              photo_urls = ${photoExpr},
              note = $3
        WHERE id::text = $1
          AND lower(COALESCE(status, '')) NOT IN ('replaced', 'completed', 'done', 'ready', 'cancelled', 'canceled', 'closed')
        RETURNING id`,
      [
        sourceId,
        photoType === 'text[]' ? nextPhotoUrls : JSON.stringify(nextPhotoUrls),
        nextNote,
      ],
    ).then((result: any) => {
      if (Number(result?.rowCount || 0) === 0) {
        throw Object.assign(new Error('work_record_read_only'), { statusCode: 409, code: 'work_record_read_only' })
      }
    })
    return
  }
}

async function completedWorkTaskRecordReceipt(taskId: string) {
  if (!pgPool) return {}
  const result = await pgPool.query(
    `SELECT occurred_at
       FROM work_task_events
      WHERE task_id=$1
        AND event_type='TASK_COMPLETED'
      ORDER BY occurred_at DESC, sequence_no DESC
      LIMIT 1`,
    [`work_task:${taskId}`],
  )
  const completedAt = result?.rows?.[0]?.occurred_at ? String(result.rows[0].occurred_at) : null
  const workRecordDate = completedAt ? melbourneDateOnly(completedAt) : null
  if (!completedAt || !workRecordDate) return {}
  return {
    completed_at: completedAt,
    work_record_visible: true,
    work_record_state: 'completed',
    work_record_date: workRecordDate,
    work_record_read_only: true,
    counts_as_active_task: false,
  }
}

router.post('/work-tasks/:id/mark', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '')
  const id = String(req.params.id || '').trim()
  const action = String(req.body?.action || '').trim().toLowerCase()
  const photoUrl = String(req.body?.photo_url || '').trim() || null
  const photoUrls = normalizeWorkTaskPhotoUrls(req.body?.photo_urls)
  const note = String(req.body?.note || '').trim() || null
  const reason = String(req.body?.reason || '').trim() || null
  const deferTo = dayOnly(req.body?.defer_to)
  if (!id) return res.status(400).json({ message: 'missing id' })
  if (action !== 'done' && action !== 'defer') return res.status(400).json({ message: 'invalid action' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })

  try {
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()
    const r0 = await pgPool.query('SELECT * FROM work_tasks WHERE id=$1 LIMIT 1', [id])
    const row = r0?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'not found' })
    if (String(row.source_type || '').trim() === 'property_deep_cleaning') {
      return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
    }
    if (['property_maintenance', 'external_maintenance_orders'].includes(String(row.source_type || '').trim())) {
      return res.status(409).json({ code: 'maintenance_workflow_action_required' })
    }
    const assignee = row.assignee_id == null ? '' : String(row.assignee_id)
    if (!canViewAll(user) && assignee !== userId) return res.status(403).json({ message: 'forbidden' })
    const currentRecordState = dailyTaskWorkRecordProjection(row).work_record_state
    if (currentRecordState !== 'active' && !(action === 'done' && isWorkTaskDoneStatus(row.status))) {
      return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
    }
    const completionPhotoUrls = normalizeWorkTaskPhotoUrls(photoUrls.length ? photoUrls : (photoUrl ? [photoUrl] : []))

    if (action === 'done') {
      if (isWorkTaskDoneStatus(row.status)) {
        return res.json({
          ok: true,
          already_done: true,
          completion_photo_urls: normalizeWorkTaskPhotoUrls(row.completion_photo_urls),
          completion_note: row.completion_note == null ? null : String(row.completion_note || ''),
          completion_reason: null,
          ...(await completedWorkTaskRecordReceipt(id)),
        })
      }
      const completedAt = new Date().toISOString()
      const workRecordDate = melbourneDateOnly(completedAt)
      const client = await pgPool.connect()
      let concurrentDoneRow: any = null
      try {
        await client.query('BEGIN')
        const updateResult = await client.query(
          `UPDATE work_tasks
           SET status=$1,
               completion_photo_urls=$2::jsonb,
               completion_note=$3,
               completion_reason=NULL,
               updated_at=now()
           WHERE id=$4
             AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
             AND ($5::boolean OR COALESCE(assignee_id::text, '') = $6::text)
           RETURNING *`,
          ['done', JSON.stringify(completionPhotoUrls), note, id, canViewAll(user), userId],
        )
        if (Number(updateResult?.rowCount || 0) === 0) {
          const latestResult = await client.query('SELECT * FROM work_tasks WHERE id=$1 LIMIT 1 FOR UPDATE', [id])
          const latestRow = latestResult?.rows?.[0] || null
          await client.query('ROLLBACK')
          if (latestRow && isWorkTaskDoneStatus(latestRow.status)) {
            if (!canViewAll(user) && String(latestRow.assignee_id || '').trim() !== userId) {
              return res.status(403).json({ message: 'forbidden' })
            }
            concurrentDoneRow = latestRow
          } else {
            return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
          }
        } else {
          await completePropertyFollowupSource(client, row, completedAt, completionPhotoUrls, note)
          await emitWorkTaskEvent({
            taskId: `work_task:${id}`,
            sourceType: 'work_tasks',
            sourceRefIds: [id],
            eventType: 'TASK_COMPLETED',
            changeScope: 'list',
            changedFields: [
              'status',
              'completion_photo_urls',
              'completion_note',
              'completed_at',
              'work_record_visible',
              'work_record_state',
              'work_record_date',
              'work_record_read_only',
              'counts_as_active_task',
            ],
            patch: {
              status: 'done',
              completion_photo_urls: completionPhotoUrls,
              completion_note: note,
              completion_reason: null,
              completed_at: completedAt,
              work_record_visible: true,
              work_record_state: 'completed',
              work_record_date: workRecordDate,
              work_record_read_only: true,
              counts_as_active_task: false,
            },
            payload: {
              execution_evidence: {
                kind: assignee === userId ? 'executor_completion' : 'manager_completion',
                is_execution: assignee === userId,
                actor_user_id: userId || null,
              },
            },
            occurredAt: completedAt,
            causedByUserId: userId,
            visibilityHints: buildWorkTaskVisibilityHints(row),
          }, client)
          await client.query('COMMIT')
        }
      } catch (error) {
        try { await client.query('ROLLBACK') } catch {}
        throw error
      } finally {
        client.release()
      }
      if (concurrentDoneRow) {
        return res.json({
          ok: true,
          already_done: true,
          completion_photo_urls: normalizeWorkTaskPhotoUrls(concurrentDoneRow.completion_photo_urls),
          completion_note: concurrentDoneRow.completion_note == null ? null : String(concurrentDoneRow.completion_note || ''),
          completion_reason: null,
          ...(await completedWorkTaskRecordReceipt(id)),
        })
      }
      try {
        await emitNotificationEvent(
          {
            type: 'WORK_TASK_COMPLETED',
            policyKey: 'work_task_completed',
            entity: 'work_task',
            entityId: id,
            propertyId: row.property_id ? String(row.property_id) : undefined,
            updatedAt: completedAt,
            title: workTaskCompletedTitle(row.title),
            body: workTaskCompletedBody(row.title),
            data: {
              entity: 'work_task',
              entityId: id,
              action: 'open_work_task',
              kind: 'work_task_completed',
              task_id: id,
              photo_url: completionPhotoUrls[0] || null,
              photo_urls: completionPhotoUrls,
              note,
            },
            actorUserId: userId,
          },
          { operationId: require('uuid').v4() },
        )
      } catch {}
      return res.json({
        ok: true,
        completion_photo_urls: completionPhotoUrls,
        completion_note: note,
        completion_reason: null,
        completed_at: completedAt,
        work_record_visible: true,
        work_record_state: 'completed',
        work_record_date: workRecordDate,
        work_record_read_only: true,
        counts_as_active_task: false,
      })
    }
    if (!reason) return res.status(400).json({ message: 'missing reason' })
    if (deferTo) {
      const previousScheduledDate = dayOnly(row.scheduled_date)
      const deferredAt = new Date().toISOString()
      const client = await pgPool.connect()
      try {
        await client.query('BEGIN')
        const updateResult = await client.query(
          `UPDATE work_tasks
           SET status=$1,
               scheduled_date=$2::date,
               completion_photo_urls=$3::jsonb,
               completion_note=$4,
               completion_reason=$5,
               updated_at=now()
           WHERE id=$6
             AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
             AND ($7::boolean OR COALESCE(assignee_id::text, '') = $8::text)
           RETURNING id`,
          ['todo', deferTo, JSON.stringify(completionPhotoUrls), note, reason, id, canViewAll(user), userId],
        )
        if (Number(updateResult?.rowCount || 0) === 0) {
          await client.query('ROLLBACK')
          return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
        }
        if (previousScheduledDate && previousScheduledDate !== deferTo) {
          await emitWorkTaskEvent({
            taskId: `work_task:${id}`,
            sourceType: 'work_tasks',
            sourceRefIds: [id],
            eventType: 'TASK_UPDATED',
            changeScope: 'membership',
            changedFields: ['scheduled_date', 'completion_reason'],
            patch: {
              scheduled_date: deferTo,
              completion_reason: reason,
            },
            payload: {
              work_record_transition: {
                state: 'rescheduled',
                from_date: previousScheduledDate,
                to_date: deferTo,
                reason,
                assignee_id: assignee || null,
                completion_note: note,
                completion_photo_urls: completionPhotoUrls,
              },
            },
            occurredAt: deferredAt,
            causedByUserId: userId,
            visibilityHints: buildWorkTaskVisibilityHints(row),
          }, client)
        }
        await client.query('COMMIT')
      } catch (error) {
        try { await client.query('ROLLBACK') } catch {}
        throw error
      } finally {
        client.release()
      }
      return res.json({ ok: true, completion_photo_urls: completionPhotoUrls, completion_note: note, completion_reason: reason })
    }
    const updatedAt = new Date().toISOString()
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const updateResult = await client.query(
        `UPDATE work_tasks
         SET status=$1,
             completion_photo_urls=$2::jsonb,
             completion_note=$3,
             completion_reason=$4,
             updated_at=now()
         WHERE id=$5
           AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
           AND ($6::boolean OR COALESCE(assignee_id::text, '') = $7::text)
         RETURNING id`,
        ['todo', JSON.stringify(completionPhotoUrls), note, reason, id, canViewAll(user), userId],
      )
      if (Number(updateResult?.rowCount || 0) === 0) {
        await client.query('ROLLBACK')
        return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
      }
      await emitWorkTaskEvent({
        taskId: `work_task:${id}`,
        sourceType: 'work_tasks',
        sourceRefIds: [id],
        eventType: 'TASK_UPDATED',
        changeScope: 'list',
        changedFields: ['status', 'completion_photo_urls', 'completion_note', 'completion_reason'],
        patch: {
          status: 'todo',
          completion_photo_urls: completionPhotoUrls,
          completion_note: note,
          completion_reason: reason,
        },
        occurredAt: updatedAt,
        causedByUserId: userId,
        visibilityHints: buildWorkTaskVisibilityHints(row),
      }, client)
      await client.query('COMMIT')
    } catch (error) {
      try { await client.query('ROLLBACK') } catch {}
      throw error
    } finally {
      client.release()
    }
    return res.json({ ok: true, completion_photo_urls: completionPhotoUrls, completion_note: note, completion_reason: reason })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    if (Number(e?.statusCode || 0) === 409) {
      return res.status(409).json({ code: e?.code || 'work_record_read_only', message: e?.message || 'work_record_read_only' })
    }
    return res.status(500).json({ message: e?.message || 'mark_failed' })
  }
})

const workTaskCompletionPhotoAppendSchema = z.object({
  photo_urls: z.array(z.string().trim().min(1).max(1200)).min(1).max(20),
}).strict()

router.post('/work-tasks/:id/completion-photos', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '').trim()
  if (!userId && !canViewAll(user)) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  const parsed = workTaskCompletionPhotoAppendSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })

  try {
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()
    const current = await pgPool.query(
      `SELECT id, source_type, assignee_id, status, completion_photo_urls
       FROM work_tasks
       WHERE id=$1
       LIMIT 1`,
      [id],
    )
    const row = current?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'task not found' })
    if (String(row.source_type || '').trim() === 'property_deep_cleaning') {
      return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
    }
    if (['property_maintenance', 'external_maintenance_orders'].includes(String(row.source_type || '').trim())) {
      return res.status(409).json({ code: 'maintenance_workflow_action_required' })
    }
    if (String(row.source_type || '').trim() !== 'cleaning_offline_tasks') {
      return res.status(409).json({ code: 'completion_photo_action_not_supported', message: 'completion_photo_action_not_supported' })
    }
    if (!isWorkTaskDoneStatus(row.status)) return res.status(409).json({ code: 'task_not_completed', message: 'task_not_completed' })
    if (!canViewAll(user) && String(row.assignee_id || '').trim() !== userId) return res.status(403).json({ message: 'forbidden' })
    return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    return res.status(500).json({ message: e?.message || 'completion_photo_append_failed' })
  }
})

const workTaskReorderSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  task_ids: z.array(z.string().min(1)).min(1),
}).strict()

const mixedTaskReorderSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(z.object({
    kind: z.enum(['work', 'cleaner', 'inspector', 'executor']),
    ids: z.array(z.string().min(1)).min(1),
    sort_index: z.number().int().min(1),
  }).strict()).min(1),
}).strict()

router.post('/work-tasks/reorder', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '').trim()
  if (!userId && !canViewAll(user)) return res.status(401).json({ message: 'unauthorized' })
  const parsed = workTaskReorderSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })

  const date = parsed.data.date
  const taskIds = Array.from(new Set(parsed.data.task_ids.map((item) => String(item || '').trim()).filter(Boolean)))
  if (!taskIds.length) return res.status(400).json({ message: 'missing task_ids' })

  try {
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()
    const r0 = await pgPool.query(
      `SELECT id, assignee_id, scheduled_date, source_type, status
       FROM work_tasks
       WHERE id = ANY($1::text[])`,
      [taskIds],
    )
    const rows = Array.isArray(r0?.rows) ? r0.rows : []
    if (rows.length !== taskIds.length) return res.status(404).json({ message: 'task not found' })
    if (rows.some((row: any) => String(row.source_type || '').trim() === 'cleaning_tasks')) {
      return res.status(400).json({ message: 'cleaning tasks use dedicated reorder api' })
    }
    if (rows.some((row: any) => dailyTaskWorkRecordProjection(row).work_record_state !== 'active')) {
      return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
    }
    if (rows.some((row: any) => String(row.scheduled_date || '').slice(0, 10) !== date)) {
      return res.status(400).json({ message: 'task date mismatch' })
    }

    const assignees = Array.from(new Set(rows.map((row: any) => String(row.assignee_id || '').trim())))
    if (!canViewAll(user)) {
      if (rows.some((row: any) => String(row.assignee_id || '').trim() !== userId)) {
        return res.status(403).json({ message: 'forbidden' })
      }
    } else {
      const nonEmptyAssignees = assignees.filter(Boolean)
      if (nonEmptyAssignees.length > 1) return res.status(400).json({ message: 'only one assignee can be reordered at a time' })
    }

    const scopeAssignee = canViewAll(user) ? (assignees.find(Boolean) || '') : userId
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      if (scopeAssignee) {
        await client.query(
          `UPDATE work_tasks
           SET sort_index = NULL, updated_at = now()
           WHERE scheduled_date = $1::date
             AND source_type <> 'cleaning_tasks'
             AND COALESCE(assignee_id, '') = $2
             AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')`,
          [date, scopeAssignee],
        )
      } else {
        await client.query(
          `UPDATE work_tasks
           SET sort_index = NULL, updated_at = now()
           WHERE scheduled_date = $1::date
             AND source_type <> 'cleaning_tasks'
             AND COALESCE(assignee_id, '') = ''
             AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')`,
          [date],
        )
      }
      const entries = JSON.stringify(taskIds.map((id, index) => ({ id, sort_index: index + 1 })))
      const reorderResult = await client.query(
        `UPDATE work_tasks AS w
         SET sort_index = v.sort_index, updated_at = now()
         FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
         WHERE w.id::text = v.id
           AND lower(COALESCE(w.status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
           AND ($2::boolean OR COALESCE(w.assignee_id::text, '') = $3::text)`,
        [entries, canViewAll(user), userId],
      )
      if (Number(reorderResult?.rowCount || 0) !== taskIds.length) {
        throw Object.assign(new Error('work_record_read_only'), { statusCode: 409, code: 'work_record_read_only' })
      }
      await client.query('COMMIT')
    } catch (e) {
      try { await client.query('ROLLBACK') } catch {}
      throw e
    } finally {
      client.release()
    }
    return res.json({ ok: true })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    if (Number(e?.statusCode || 0) === 409) {
      return res.status(409).json({ code: e?.code || 'work_record_read_only', message: e?.message || 'work_record_read_only' })
    }
    return res.status(500).json({ message: e?.message || 'work_task_reorder_failed' })
  }
})

router.post('/work-tasks/mixed-reorder', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '').trim()
  if (!userId && !canViewAll(user)) return res.status(401).json({ message: 'unauthorized' })
  const parsed = mixedTaskReorderSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })

  const date = parsed.data.date
  const entriesForKind = (kind: 'work' | 'cleaner' | 'inspector' | 'executor') => {
    const byId = new Map<string, { id: string; sort_index: number }>()
    for (const item of parsed.data.items) {
      if (item.kind !== kind) continue
      for (const rawId of item.ids) {
        const id = String(rawId || '').trim()
        if (id) byId.set(id, { id, sort_index: item.sort_index })
      }
    }
    return Array.from(byId.values())
  }
  const workEntries = entriesForKind('work')
  const cleanerEntries = entriesForKind('cleaner')
  const inspectorEntries = entriesForKind('inspector')
  const executorEntries = entriesForKind('executor')

  try {
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()

    const workIds = Array.from(new Set(workEntries.map((item) => item.id)))
    let scopeAssignee = canViewAll(user) ? '' : userId
    if (workIds.length) {
      const r0 = await pgPool.query(
        `SELECT id, assignee_id, scheduled_date, source_type, status
         FROM work_tasks
         WHERE id = ANY($1::text[])`,
        [workIds],
      )
      const rows = Array.isArray(r0?.rows) ? r0.rows : []
      if (rows.length !== workIds.length) return res.status(404).json({ message: 'task not found' })
      if (rows.some((row: any) => String(row.source_type || '').trim() === 'cleaning_tasks')) {
        return res.status(400).json({ message: 'cleaning tasks use cleaning reorder entries' })
      }
      if (rows.some((row: any) => dailyTaskWorkRecordProjection(row).work_record_state !== 'active')) {
        return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
      }
      if (rows.some((row: any) => String(row.scheduled_date || '').slice(0, 10) !== date)) {
        return res.status(400).json({ message: 'task date mismatch' })
      }
      const assignees = Array.from(new Set(rows.map((row: any) => String(row.assignee_id || '').trim())))
      if (!canViewAll(user)) {
        if (rows.some((row: any) => String(row.assignee_id || '').trim() !== userId)) {
          return res.status(403).json({ message: 'forbidden' })
        }
      } else {
        const nonEmptyAssignees = assignees.filter(Boolean)
        if (nonEmptyAssignees.length > 1) return res.status(400).json({ message: 'only one assignee can be reordered at a time' })
      }
      scopeAssignee = canViewAll(user) ? (assignees.find(Boolean) || '') : userId
    }

    if (cleanerEntries.length && !(isCleanerRole(user) || isCleanerInspectorRole(user))) {
      return res.status(403).json({ message: 'forbidden' })
    }
    if (inspectorEntries.length && !(isInspectorRole(user) || isCleanerInspectorRole(user))) {
      return res.status(403).json({ message: 'forbidden' })
    }

    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      if (workEntries.length) {
        if (scopeAssignee) {
          await client.query(
            `UPDATE work_tasks
             SET sort_index = NULL, updated_at = now()
             WHERE scheduled_date = $1::date
               AND source_type <> 'cleaning_tasks'
               AND COALESCE(assignee_id, '') = $2
               AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')`,
            [date, scopeAssignee],
          )
        } else {
          await client.query(
            `UPDATE work_tasks
             SET sort_index = NULL, updated_at = now()
             WHERE scheduled_date = $1::date
               AND source_type <> 'cleaning_tasks'
               AND COALESCE(assignee_id, '') = ''
               AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')`,
            [date],
          )
        }
        const workReorderResult = await client.query(
          `UPDATE work_tasks AS w
           SET sort_index = v.sort_index, updated_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
           WHERE w.id::text = v.id
             AND lower(COALESCE(w.status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
             AND ($2::boolean OR COALESCE(w.assignee_id::text, '') = $3::text)`,
          [JSON.stringify(workEntries), canViewAll(user), userId],
        )
        if (Number(workReorderResult?.rowCount || 0) !== new Set(workEntries.map((item) => item.id)).size) {
          throw Object.assign(new Error('work_record_read_only'), { statusCode: 409, code: 'work_record_read_only' })
        }
      }

      if (cleanerEntries.length) {
        const r = await client.query(
          `UPDATE cleaning_tasks AS t
           SET sort_index_cleaner = v.sort_index, updated_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
           WHERE t.id::text = v.id
             AND COALESCE(t.task_date, t.date)::date = $2::date
             AND lower(COALESCE(t.status, '')) NOT IN ('cleaned', 'restock_pending', 'restocked', 'done', 'completed', 'ready', 'inspected', 'keys_hung', 'cancelled', 'canceled')
             AND COALESCE(t.cleaner_id::text, t.assignee_id::text) = $3::text`,
          [JSON.stringify(cleanerEntries), date, userId],
        )
        const expected = new Set(cleanerEntries.map((item) => item.id)).size
        if ((r?.rowCount || 0) !== expected) {
          throw Object.assign(new Error('forbidden'), { statusCode: 403 })
        }
      }

      if (inspectorEntries.length) {
        const inspectorEntryIds = Array.from(new Set(inspectorEntries.map((item) => item.id)))
        const ownershipResult = await client.query(
          `SELECT
             t.id::text AS id,
             COALESCE(t.task_type, t.type, '') AS task_type,
             t.inspection_scope,
             t.inspector_id::text AS inspector_id,
             t.assignee_id::text AS assignee_id
           FROM cleaning_tasks t
           WHERE t.id::text = ANY($1::text[])`,
          [inspectorEntryIds],
        )
        const ownershipById = new Map<string, any>(
          (ownershipResult?.rows || []).map((row: any) => [String(row.id || ''), row]),
        )
        const deferredTakeoverIds: string[] = []
        const takeoverCandidateIds = inspectorEntries
          .filter((entry) => {
            const row = ownershipById.get(entry.id)
            if (!row) return true
            if (String(row.inspector_id || '').trim() === userId) return false
            return !(
              String(row.task_type || '').trim().toLowerCase() === 'checkin_clean'
              && String(row.assignee_id || '').trim() === userId
              && String(row.inspection_scope || 'inspect_and_hang').trim().toLowerCase() !== 'password_only'
            )
          })
          .map((entry) => entry.id)
          .sort((left, right) => left.localeCompare(right))
        for (const taskId of takeoverCandidateIds) {
          const context = await loadDeferredInspectionReorderAccessContext({
            taskId,
            userId,
            date,
            entries: inspectorEntries,
            client,
          })
          if (context) deferredTakeoverIds.push(taskId)
        }
        const r = await client.query(
          `UPDATE cleaning_tasks AS t
           SET sort_index_inspector = v.sort_index, updated_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS v(id text, sort_index integer)
           WHERE t.id::text = v.id
             AND lower(COALESCE(t.status, '')) NOT IN ('done', 'completed', 'ready', 'inspected', 'keys_hung', 'cancelled', 'canceled')
             AND (
               COALESCE(t.task_date, t.date)::date = $2::date
               OR (
                 lower(COALESCE(t.inspection_mode, '')) = 'deferred'
                 AND t.inspection_due_date IS NOT NULL
                 AND t.inspection_due_date::date <= $2::date
               )
             )
             AND (
               t.inspector_id::text = $3::text
               OR (
                 lower(COALESCE(t.task_type, '')) = 'checkin_clean'
                 AND t.assignee_id::text = $3::text
                 AND lower(COALESCE(t.inspection_scope, 'inspect_and_hang')) <> 'password_only'
               )
               OR t.id::text = ANY($4::text[])
             )`,
          [JSON.stringify(inspectorEntries), date, userId, deferredTakeoverIds],
        )
        const expected = new Set(inspectorEntries.map((item) => item.id)).size
        if ((r?.rowCount || 0) !== expected) {
          throw Object.assign(new Error('forbidden'), { statusCode: 403 })
        }
      }

      if (executorEntries.length) {
        await updatePasswordOnlyTaskSortOrder({
          client,
          entries: executorEntries,
          date,
          userId,
        })
      }

      await client.query('COMMIT')
    } catch (e) {
      try { await client.query('ROLLBACK') } catch {}
      throw e
    } finally {
      client.release()
    }
    return res.json({ ok: true })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    const status = Number(e?.statusCode || 0)
    if (status >= 400 && status < 600) return res.status(status).json({ message: e?.message || 'mixed_reorder_failed' })
    return res.status(500).json({ message: e?.message || 'mixed_reorder_failed' })
  }
})

const workTaskPhotosSchema = z.object({
  photo_urls: z.array(z.string().trim().min(1).max(1200)).max(20),
}).strict()

router.patch('/work-tasks/:id/photos', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '').trim()
  if (!userId && !canViewAll(user)) return res.status(401).json({ message: 'unauthorized' })
  const id = String(req.params.id || '').trim()
  if (!id) return res.status(400).json({ message: 'missing id' })
  const parsed = workTaskPhotosSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })

  try {
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()
    const current = await pgPool.query(
      `SELECT id, source_type, source_id, assignee_id, status, photo_urls
       FROM work_tasks
       WHERE id=$1
       LIMIT 1`,
      [id],
    )
    const row = current?.rows?.[0] || null
    if (!row) return res.status(404).json({ message: 'task not found' })
    if (String(row.source_type || '').trim() === 'property_deep_cleaning') {
      return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
    }
    if (dailyTaskWorkRecordProjection(row).work_record_state !== 'active') {
      return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
    }
    if (!canViewAll(user) && String(row.assignee_id || '').trim() !== userId) {
      return res.status(403).json({ message: 'forbidden' })
    }
    const existingPhotoUrls = normalizeWorkTaskPhotoUrls(row.photo_urls)
    const isOfflineTask = String(row.source_type || '').trim() === 'cleaning_offline_tasks'
    const photoUrls = isOfflineTask
      ? normalizeWorkTaskPhotoUrls(parsed.data.photo_urls.map((reference) => canonicalizeMzappTaskPhotoReference(reference, existingPhotoUrls)))
      : normalizeWorkTaskPhotoUrls(parsed.data.photo_urls)
    if (isOfflineTask && photoUrls.length !== normalizeWorkTaskPhotoUrls(parsed.data.photo_urls).length) {
      return res.status(400).json({ code: 'invalid_task_photo_reference', message: 'invalid_task_photo_reference' })
    }
    // The legacy provider replaces the entire photo set. Once append-only
    // repair evidence is present, it must not be removed or imported here.
    if (photoUrls.some(reference => reference.includes(REPAIR_BEFORE_PREFIX) || reference.includes(WORKER_ISSUE_SUPPLEMENT_PREFIX))) {
      return res.status(409).json({ code: 'repair_before_append_only' })
    }

    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      const updated = await client.query(
        `UPDATE work_tasks
         SET photo_urls=$2::jsonb,
             updated_at=now()
         WHERE id=$1
           AND lower(COALESCE(status, '')) NOT IN ('done', 'completed', 'ready', 'cancelled', 'canceled', 'closed')
           AND ($3::boolean OR COALESCE(assignee_id::text, '') = $4::text)
           AND (source_type <> 'external_maintenance_orders' OR NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(work_tasks.photo_urls)='array' THEN work_tasks.photo_urls ELSE '[]'::jsonb END
             ) AS before_ref(value) WHERE left(before_ref.value, length($5::text))=$5::text
           ))
         RETURNING id, source_type, source_id, assignee_id, property_id, photo_urls`,
        [id, JSON.stringify(photoUrls), canViewAll(user), userId, REPAIR_BEFORE_PREFIX],
      )
      const out = updated?.rows?.[0] || null
      if (!out) {
        await client.query('ROLLBACK')
        return res.status(409).json({ code: 'work_record_read_only', message: 'work_record_read_only' })
      }
      if (String(row.source_type || '') === 'cleaning_offline_tasks' && String(row.source_id || '').trim()) {
        await client.query('SAVEPOINT sync_offline_photo_source')
        try {
          await client.query(
            `ALTER TABLE cleaning_offline_tasks ADD COLUMN IF NOT EXISTS photo_urls jsonb NOT NULL DEFAULT '[]'::jsonb;`,
          )
          await client.query(
            `UPDATE cleaning_offline_tasks
             SET photo_urls=$2::jsonb,
                 updated_at=now()
             WHERE id::text=$1::text`,
            [String(row.source_id), JSON.stringify(photoUrls)],
          )
          await client.query('RELEASE SAVEPOINT sync_offline_photo_source')
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT sync_offline_photo_source')
          await client.query('RELEASE SAVEPOINT sync_offline_photo_source')
        }
      }

      await emitWorkTaskEvent({
        taskId: `work_task:${id}`,
        sourceType: 'work_tasks',
        sourceRefIds: [id],
        eventType: 'TASK_UPDATED',
        changeScope: 'list',
        changedFields: ['photo_urls'],
        patch: { photo_urls: photoUrls },
        causedByUserId: userId || null,
        visibilityHints: buildWorkTaskVisibilityHints({ assignee_id: out.assignee_id }),
      }, client)
      await client.query('COMMIT')
    } catch (error) {
      try { await client.query('ROLLBACK') } catch {}
      throw error
    } finally {
      client.release()
    }

    return res.json({ ok: true, photo_urls: photoUrls })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    return res.status(500).json({ message: e?.message || 'work_task_photos_failed' })
  }
})

const workTaskParticipantsSourceSchema = z.enum(['cleaning_tasks', 'work_tasks'])
const workTaskParticipantGrantSchema = z.object({
  user_id: z.string().min(1),
  participant_role: z.enum(['collaborator', 'assignee', 'cleaner', 'inspector']).optional().default('collaborator'),
  action_ids: z.array(z.string().min(1)).min(1),
}).strict()
const workTaskParticipantsSetSchema = z.object({
  source_type: workTaskParticipantsSourceSchema,
  source_ids: z.array(z.string().min(1)).min(1).max(50),
  grants: z.array(workTaskParticipantGrantSchema).max(200),
}).strict()

async function canManageWorkTaskParticipants(user: any) {
  return canViewAll(user)
}

router.get('/work-task-participants', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!await canManageWorkTaskParticipants(user)) return res.status(403).json({ message: 'forbidden' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const sourceTypeParsed = workTaskParticipantsSourceSchema.safeParse(String((req.query as any)?.source_type || '').trim())
  if (!sourceTypeParsed.success) return res.status(400).json({ message: 'invalid source_type' })
  const sourceIds = Array.from(new Set(String((req.query as any)?.source_ids || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)))
    .slice(0, 50)
  if (!sourceIds.length) return res.json({ items: [] })
  try {
    assertR5TaskRuntimeSchemaReady()
    const r = await pgPool.query(
      `SELECT p.id,
              p.source_type,
              p.source_id,
              p.user_id,
              p.participant_role,
              p.action_ids,
              p.source_relation,
              p.created_at,
              p.updated_at,
              COALESCE(NULLIF(TRIM(u.display_name), ''), NULLIF(TRIM(u.username), ''), NULLIF(TRIM(u.email), ''), p.user_id) AS user_name
         FROM work_task_participants p
         LEFT JOIN users u ON u.id::text = p.user_id::text
        WHERE p.source_type = $1
          AND p.source_id = ANY($2::text[])
          AND p.source_relation = 'manual'
        ORDER BY p.source_id ASC, p.created_at ASC, p.id ASC`,
      [sourceTypeParsed.data, sourceIds],
    )
    return res.json({
      items: (r?.rows || []).map((row: any) => ({
        id: String(row.id || ''),
        source_type: String(row.source_type || ''),
        source_id: String(row.source_id || ''),
        user_id: String(row.user_id || ''),
        user_name: row.user_name == null ? null : String(row.user_name || ''),
        participant_role: String(row.participant_role || 'collaborator'),
        action_ids: normalizeParticipantActionIds(row.action_ids),
        source_relation: String(row.source_relation || 'manual'),
        created_at: row.created_at ? String(row.created_at) : null,
        updated_at: row.updated_at ? String(row.updated_at) : null,
      })),
    })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'work_task_participants_failed' })
  }
})

router.post('/work-task-participants/set', requireR5TaskRuntimeSchema, async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const userId = String(user.sub || '').trim()
  if (!await canManageWorkTaskParticipants(user)) return res.status(403).json({ message: 'forbidden' })
  const parsed = workTaskParticipantsSetSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const sourceIds = Array.from(new Set(parsed.data.source_ids.map((item) => String(item || '').trim()).filter(Boolean)))
  const rawGrants = parsed.data.grants
    .map((grant) => ({
      user_id: String(grant.user_id || '').trim(),
      participant_role: String(grant.participant_role || 'collaborator').trim() || 'collaborator',
      action_ids: normalizeParticipantActionIds(grant.action_ids),
    }))
    .filter((grant) => grant.user_id && grant.action_ids.length)
  const grantMap = new Map<string, { user_id: string; participant_role: string; action_ids: string[] }>()
  for (const grant of rawGrants) {
    const existing = grantMap.get(grant.user_id)
    if (!existing) {
      grantMap.set(grant.user_id, { ...grant })
      continue
    }
    existing.participant_role = existing.participant_role === 'collaborator' ? existing.participant_role : grant.participant_role
    existing.action_ids = Array.from(new Set([...existing.action_ids, ...grant.action_ids]))
  }
  const grants = Array.from(grantMap.values())
  try {
    assertR5TaskRuntimeSchemaReady()
    const client = await pgPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `DELETE FROM work_task_participants
          WHERE source_type = $1
            AND source_id = ANY($2::text[])
            AND source_relation = 'manual'`,
        [parsed.data.source_type, sourceIds],
      )
      for (const sourceId of sourceIds) {
        for (const grant of grants) {
          await client.query(
            `INSERT INTO work_task_participants (
               id,
               source_type,
               source_id,
               user_id,
               participant_role,
               action_ids,
               source_relation,
               created_by,
               updated_by,
               created_at,
               updated_at
             )
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,'manual',$7,$7,now(),now())`,
            [
              crypto.randomUUID(),
              parsed.data.source_type,
              sourceId,
              grant.user_id,
              grant.participant_role,
              JSON.stringify(grant.action_ids),
              userId || null,
            ],
          )
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      try { await client.query('ROLLBACK') } catch {}
      throw error
    } finally {
      client.release()
    }
    for (const sourceId of sourceIds) {
      try {
        await emitWorkTaskEvent({
          taskId: parsed.data.source_type === 'work_tasks' ? `work_task:${sourceId}` : `cleaning_task:${sourceId}`,
          sourceType: parsed.data.source_type,
          sourceRefIds: [sourceId],
          eventType: 'TASK_ASSIGNMENT_CHANGED',
          changeScope: 'membership',
          changedFields: ['participants', 'available_actions', 'capabilities'],
          patch: {},
          causedByUserId: userId || null,
          visibilityHints: null,
        })
      } catch {}
    }
    return res.json({ ok: true, source_type: parsed.data.source_type, source_ids: sourceIds, grants_saved: sourceIds.length * grants.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'work_task_participants_save_failed' })
  }
})

router.use(workerTaskCorrectionRouter)
router.use(workerRepairBeforePhotosRouter)
router.use(workerIssueSupplementsRouter)
router.use(workerDeepCleanIntakeRouter)
router.get('/work-tasks/:id/worker-visit-context', getWorkerVisitContext)

const exactFollowupSources = ['property_deep_cleaning', 'property_maintenance', 'external_maintenance_orders', 'property_daily_necessities']

async function projectWorkTasks(req: Request, res: Response, exactId?: string) {
  const workTasksStartedAt = Date.now()
  let workTasksLastStepAt = workTasksStartedAt
  const workTasksTimings: string[] = []
  const markWorkTasksStep = (name: string) => {
    const now = Date.now()
    workTasksTimings.push(`${name}:${now - workTasksLastStepAt}`)
    workTasksLastStepAt = now
  }
  const dateFrom = exactId ? '1970-01-01' : dayOnly((req.query as any)?.date_from)
  const dateTo = exactId ? '1970-01-01' : dayOnly((req.query as any)?.date_to)
  const view = String((req.query as any)?.view || 'mine').trim().toLowerCase() === 'all' ? 'all' : 'mine'
  if (!dateFrom || !dateTo) return res.status(400).json({ message: 'invalid date range' })
  const rangeDays = exactId ? 1 : inclusiveDateRangeDays(dateFrom, dateTo)
  if (!rangeDays) return res.status(400).json({ message: 'invalid date range' })
  const logSlowWorkTasks = (status: string, extra = '') => {
    const totalMs = Date.now() - workTasksStartedAt
    if (totalMs < 5000) return
    const suffix = extra ? ` ${extra}` : ''
    console.warn(`[mzapp/work-tasks] slow status=${status} total_ms=${totalMs} range_days=${rangeDays} view=${view} steps=${workTasksTimings.join(',')}${suffix}`)
  }
  const setWorkTasksTimingHeaders = () => {
    try {
      res.setHeader('x-mzapp-work-tasks-total-ms', String(Date.now() - workTasksStartedAt))
      res.setHeader('x-mzapp-work-tasks-steps', workTasksTimings.join(','))
    } catch {}
  }
  if (view === 'all' && rangeDays > WORK_TASKS_VIEW_ALL_MAX_DAYS) {
    return res.status(400).json({
      message: 'date_range_too_large',
      max_days: WORK_TASKS_VIEW_ALL_MAX_DAYS,
      requested_days: rangeDays,
    })
  }

  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!isPasswordAuthoritySchemaReady()) return res.status(503).json({ code: 'password_authority_schema_not_ready' })
  const userId = String(user.sub || '')

  const permissionCodes = await listPermissionCodesForUser(user)
  // Generic work remains role-authoritative. The schedule-management
  // permission broadens only cleaning_tasks, which is the domain that the
  // persistent topology-review notification asks its recipient to inspect.
  const allViewScopes = dailyTaskAllViewScopes({
    requestedView: view,
    roleNames: roleNamesOf(user),
    permissionCodes,
  })
  const allowAll = allViewScopes.generic
  const allowAllCleaningTasks = allViewScopes.cleaning
  const canViewLockboxVideo = canViewMzappLockboxVideo(user)
  const actionContext = {
    userId,
    roleNames: roleNamesOf(user),
    permissions: permissionCodes,
    canViewAll: allowAll,
  }
  const canViewGuestReadyNotification = isGuestReadyNotificationCustomerServiceRole(user?.role)
  markWorkTasksStep('permissions')

  try {
    if (!hasPg || !pgPool) return exactId ? res.status(503).json({ code: 'work_task_detail_unavailable' }) : res.json([])
    await assertWorkTasksSchemaReady()
    assertR5TaskRuntimeSchemaReady()
    markWorkTasksStep('schema')

    const out: any[] = []
    const managerCanSeeAllTaskPool = allowAll
    const managerCanSeeAllCleaningTaskPool = allowAllCleaningTasks

    {
      const where: string[] = []
      // Keep the authenticated viewer in the query even for manager views so
      // the same SQL shape can project prior-executor history.  That history is
      // enabled only for a scoped (non-manager-pool) request; managers keep the
      // canonical task row and do not get a viewer-specific duplicate.
      const vals: any[] = [exactId ? null : dateFrom, exactId ? null : dateTo, userId, !allowAll]
      if (!exactId) where.push(`(
        (w.is_work_record AND COALESCE(
          w.work_record_date,
          CASE
            WHEN lower(COALESCE(w.source_record_status, '')) IN ('cancelled', 'canceled') THEN w.scheduled_date
            ELSE NULL::date
          END
        ) BETWEEN $1::date AND $2::date)
        OR (NOT w.is_work_record AND w.scheduled_date BETWEEN $1::date AND $2::date)
      )`)
      if (managerCanSeeAllTaskPool) {
        vals.push([...PROPERTY_FOLLOWUP_SOURCE_TYPES])
        where.push(`(
          w.is_work_record
          OR NULLIF(COALESCE(w.assignee_id::text, ''), '') IS NOT NULL
          OR NOT (w.source_type = ANY($${vals.length}::text[]))
        )`)
      } else {
        where.push(`(
          w.is_work_record
          OR NULLIF(COALESCE(w.assignee_id::text, ''), '') IS NOT NULL
        )`)
      }
      if (!allowAll) {
        vals.push(userId)
        where.push(`(
          w.assignee_id = $${vals.length}
          OR EXISTS (
            SELECT 1
            FROM work_task_participants wtp
            WHERE wtp.source_type = 'work_tasks'
              AND wtp.source_id = w.id::text
              AND wtp.user_id = $${vals.length}
              AND wtp.source_relation = 'manual'
          )
          OR (
            w.is_work_record
            AND (
              EXISTS (
                SELECT 1
                FROM work_task_action_audits action_audit
                WHERE action_audit.source_type = w.source_type
                  AND action_audit.source_id::text = w.source_id::text
                  AND COALESCE(action_audit.performed_by_user_id, action_audit.actor_user_id) = $${vals.length}
                  AND (
                    action_audit.performed_as_action IN ('fill_supplies', 'complete_cleaning', 'upload_access_video')
                    OR ${inspectionSubmissionAuditWhereSql('action_audit')}
                  )
              )
              OR EXISTS (
                SELECT 1
                FROM work_task_events history_event
                WHERE history_event.task_id = ('work_task:' || w.id::text)
                  AND history_event.caused_by_user_id = $${vals.length}
                  AND (
                    history_event.payload->>'maintenance_action' IN ('executor_complete', 'submit')
                    OR (
                      history_event.payload#>>'{execution_evidence,is_execution}' = 'true'
                      AND history_event.payload#>>'{execution_evidence,actor_user_id}' = history_event.caused_by_user_id::text
                    )
                  )
                  AND (
                    history_event.event_type = 'TASK_COMPLETED'
                    OR history_event.changed_fields && ARRAY['photo_urls','completion_photo_urls','completion_note']::text[]
                  )
              )
              OR EXISTS (
                SELECT 1
                FROM maintenance_workflow_events history_maintenance
                WHERE history_maintenance.record_id::text = w.source_id::text
                  AND history_maintenance.actor_user_id = $${vals.length}
                  AND history_maintenance.event_type IN ('started', 'executor_completed', 'submitted')
              )
            )
          )
        )`)
      }
      // Apply the same eligibility as a dated list, without a date window.
      // Prior-executor history is projected by the existing permission SQL.
      if (exactId) where.push(`(
        (w.is_work_record AND COALESCE(w.work_record_date,
          CASE WHEN lower(COALESCE(w.source_record_status, '')) IN ('cancelled', 'canceled') THEN w.scheduled_date END
        ) IS NOT NULL)
        OR (NOT w.is_work_record AND w.scheduled_date IS NOT NULL)
      )`)
      let exactPredicate = ''
      if (exactId) {
        vals.push(exactId, exactFollowupSources)
        exactPredicate = `WHERE $1::date IS NULL AND $2::date IS NULL
          AND base.id = $${vals.length - 1} AND base.source_type = ANY($${vals.length}::text[])`
      }
      const sql = `
        WITH work_pool AS (
        SELECT
          base.*,
          p.code AS property_code,
          p.address AS property_address,
          p.type AS property_unit_type,
          p.region AS property_region,
          p.access_guide_link AS property_access_guide_link,
          p.wifi_ssid AS property_wifi_ssid,
          p.wifi_password AS property_wifi_password,
          p.router_location AS property_router_location,
          pdc.photo_urls AS deep_cleaning_before_photo_urls,
          pdc.repair_photo_urls AS deep_cleaning_after_photo_urls,
          pdc.assignee_id AS deep_cleaning_assignee_id,
          CASE
            WHEN pm.id IS NOT NULL AND pm.property_id::text = base.property_id::text AND pm.deleted_at IS NULL THEN true
            WHEN pdc.id IS NOT NULL AND pdc.property_id::text = base.property_id::text AND pdc.deleted_at IS NULL THEN true
            ELSE false
          END AS followup_issue_source_matches,
          CASE base.source_type
            WHEN 'property_maintenance' THEN pm.assignee_id::text
            WHEN 'property_deep_cleaning' THEN pdc.assignee_id::text
          END AS followup_issue_source_assignee_id,
          CASE base.source_type
            WHEN 'property_maintenance' THEN pm.area::text
            WHEN 'property_deep_cleaning' THEN pdc.project_desc::text
          END AS followup_issue_area,
          CASE base.source_type
            WHEN 'property_maintenance' THEN pm.details::text
            WHEN 'property_deep_cleaning' THEN pdc.details::text
          END AS followup_issue_details,
          pm.photo_urls AS maintenance_before_photo_urls,
          pm.status AS maintenance_source_status,
          pm.review_status AS maintenance_source_review_status,
          CASE
            WHEN base.source_type = 'property_maintenance' THEN pm.status::text
            WHEN base.source_type = 'external_maintenance_orders' THEN emo.status::text
            WHEN base.source_type = 'property_deep_cleaning' THEN pdc.status::text
            WHEN base.source_type = 'property_daily_necessities' THEN pdn.status::text
            ELSE base.status::text
          END AS source_record_status,
          CASE
            WHEN base.source_type = 'property_maintenance' THEN pm.review_status::text
            WHEN base.source_type = 'property_deep_cleaning' THEN pdc.review_status::text
            ELSE NULL::text
          END AS source_record_review_status,
          CASE
            WHEN base.source_type = 'property_maintenance'
              AND lower(COALESCE(pm.status::text, '')) IN ('cancelled', 'canceled')
              THEN pm.cancel_reason::text
            WHEN base.source_type = 'external_maintenance_orders'
              AND lower(COALESCE(emo.status::text, '')) IN ('cancelled', 'canceled')
              THEN emo.cancel_reason::text
            ELSE NULL::text
          END AS source_record_reason,
          CASE
            WHEN $4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL
              THEN prior_execution_event.performed_at
            ELSE COALESCE(
            CASE
              WHEN base.source_type = 'property_maintenance' THEN pm.completed_at
              WHEN base.source_type = 'external_maintenance_orders' THEN emo.submitted_at
              WHEN base.source_type = 'property_deep_cleaning' THEN pdc.completed_at
              WHEN base.source_type = 'property_daily_necessities' THEN pdn.replacement_at
              ELSE NULL::timestamptz
            END,
            maintenance_record_event.created_at,
            work_record_event.occurred_at
          )
          END AS work_record_at,
          ((CASE
            WHEN $4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL
              THEN prior_execution_event.performed_at
            ELSE COALESCE(
            CASE
              WHEN base.source_type = 'property_maintenance' THEN pm.completed_at
              WHEN base.source_type = 'external_maintenance_orders' THEN emo.submitted_at
              WHEN base.source_type = 'property_deep_cleaning' THEN pdc.completed_at
              WHEN base.source_type = 'property_daily_necessities' THEN pdn.replacement_at
              ELSE NULL::timestamptz
            END,
            maintenance_record_event.created_at,
            work_record_event.occurred_at
          )
          END) AT TIME ZONE 'Australia/Melbourne')::date AS work_record_date,
          CASE
            WHEN $4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL
              THEN prior_execution_event.actor_user_id
            WHEN maintenance_record_event.event_type IN ('executor_completed', 'manager_completed', 'submitted')
              THEN base.assignee_id
            WHEN work_record_event.event_type = 'TASK_COMPLETED'
              AND work_record_event.payload#>>'{execution_evidence,is_execution}' = 'false'
              THEN base.assignee_id
            ELSE COALESCE(maintenance_record_event.actor_user_id, work_record_event.caused_by_user_id)
          END AS work_record_actor_user_id,
          CASE
            WHEN $4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL
              THEN 'reassigned'
            ELSE NULL::text
          END AS work_record_state,
          CASE
            WHEN $4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL
              THEN prior_execution_event.original_scheduled_date
            ELSE base.scheduled_date
          END AS work_record_original_scheduled_date,
          prior_execution_event.evidence_photo_urls AS prior_execution_photo_urls,
          (
            ($4::boolean
              AND base.assignee_id::text IS DISTINCT FROM $3::text
              AND prior_execution_event.performed_at IS NOT NULL)
            OR lower(COALESCE(
              CASE
                WHEN base.source_type = 'property_maintenance' THEN pm.review_status::text
                WHEN base.source_type = 'property_deep_cleaning' THEN pdc.review_status::text
                ELSE NULL::text
              END,
              CASE
                WHEN base.source_type = 'property_maintenance' THEN pm.status::text
                WHEN base.source_type = 'external_maintenance_orders' THEN emo.status::text
                WHEN base.source_type = 'property_deep_cleaning' THEN pdc.status::text
                WHEN base.source_type = 'property_daily_necessities' THEN pdn.status::text
                ELSE base.status::text
              END,
              ''
            )) IN ('pending_review','review_pending','awaiting_review','approved','closed')
            OR lower(COALESCE(
              CASE
                WHEN base.source_type = 'property_maintenance' THEN pm.status::text
                WHEN base.source_type = 'external_maintenance_orders' THEN emo.status::text
                WHEN base.source_type = 'property_deep_cleaning' THEN pdc.status::text
                WHEN base.source_type = 'property_daily_necessities' THEN pdn.status::text
                ELSE base.status::text
              END,
              base.status::text,
              ''
            )) IN ('pending_review','review_pending','awaiting_review','approved','closed','completed','done','replaced','cancelled','canceled')
          ) AS is_work_record,
          COALESCE(NULLIF(TRIM(au.display_name), ''), NULLIF(TRIM(au.username), ''), NULLIF(TRIM(au.email), ''), base.assignee_id::text) AS assignee_name,
          COALESCE(NULLIF(TRIM(rau.display_name), ''), NULLIF(TRIM(rau.username), ''), NULLIF(TRIM(rau.email), ''),
            CASE
              WHEN $4::boolean
                AND base.assignee_id::text IS DISTINCT FROM $3::text
                AND prior_execution_event.performed_at IS NOT NULL
                THEN prior_execution_event.actor_user_id
              WHEN maintenance_record_event.event_type IN ('executor_completed', 'manager_completed', 'submitted')
                THEN base.assignee_id
              WHEN work_record_event.event_type = 'TASK_COMPLETED'
                AND work_record_event.payload#>>'{execution_evidence,is_execution}' = 'false'
                THEN base.assignee_id
              ELSE COALESCE(maintenance_record_event.actor_user_id, work_record_event.caused_by_user_id)
            END
          ) AS work_record_actor_name
        FROM work_tasks base
        LEFT JOIN properties p ON p.id = base.property_id
        LEFT JOIN users au ON (au.id::text) = (base.assignee_id::text)
        LEFT JOIN property_maintenance pm
          ON base.source_type = 'property_maintenance'
         AND pm.id::text = base.source_id::text
        LEFT JOIN external_maintenance_orders emo
          ON base.source_type = 'external_maintenance_orders'
         AND emo.id::text = base.source_id::text
        LEFT JOIN property_deep_cleaning pdc
          ON base.source_type = 'property_deep_cleaning'
         AND pdc.id::text = base.source_id::text
        LEFT JOIN property_daily_necessities pdn
          ON base.source_type = 'property_daily_necessities'
         AND pdn.id::text = base.source_id::text
        LEFT JOIN LATERAL (
          SELECT event.occurred_at, event.caused_by_user_id, event.event_type, event.payload
          FROM work_task_events event
          WHERE event.task_id = ('work_task:' || base.id::text)
            AND (
              event.event_type = 'TASK_COMPLETED'
              OR lower(COALESCE(event.payload#>>'{patch,status}', '')) IN ('cancelled', 'canceled')
            )
          ORDER BY event.occurred_at DESC, event.sequence_no DESC
          LIMIT 1
        ) work_record_event ON TRUE
        LEFT JOIN LATERAL (
          SELECT event.created_at, event.actor_user_id, event.event_type
          FROM maintenance_workflow_events event
          WHERE event.record_id::text = base.source_id::text
            AND (
              (base.source_type = 'property_maintenance' AND event.maintenance_domain = 'internal')
              OR (base.source_type = 'external_maintenance_orders' AND event.maintenance_domain = 'external')
            )
            AND event.event_type IN ('executor_completed', 'manager_completed', 'submitted', 'cancelled')
          ORDER BY event.created_at DESC
          LIMIT 1
        ) maintenance_record_event ON TRUE
        LEFT JOIN LATERAL (
          SELECT evidence.performed_at, evidence.actor_user_id, evidence.original_scheduled_date, evidence.evidence_photo_urls
          FROM (
            SELECT event.occurred_at AS performed_at, event.caused_by_user_id AS actor_user_id,
              CASE
                WHEN event.payload#>>'{arrangement_revision,before,scheduled_service_date}' ~ '^\d{4}-\d{2}-\d{2}'
                  THEN substring(event.payload#>>'{arrangement_revision,before,scheduled_service_date}' FROM 1 FOR 10)::date
                ELSE NULL::date
              END AS original_scheduled_date,
              COALESCE(event.payload#>'{patch,completion_photo_urls}', '[]'::jsonb)
                || COALESCE(event.payload#>'{patch,photo_urls}', '[]'::jsonb) AS evidence_photo_urls
            FROM work_task_events event
            WHERE $4::boolean
              AND event.task_id = ('work_task:' || base.id::text)
              AND event.caused_by_user_id::text = $3::text
              AND (
                event.payload->>'maintenance_action' IN ('executor_complete', 'submit')
                OR (
                  event.payload#>>'{execution_evidence,is_execution}' = 'true'
                  AND event.payload#>>'{execution_evidence,actor_user_id}' = event.caused_by_user_id::text
                )
              )
              AND (
                event.event_type = 'TASK_COMPLETED'
                OR event.changed_fields && ARRAY['photo_urls','completion_photo_urls','completion_note']::text[]
              )
            UNION ALL
            SELECT audit.performed_at, COALESCE(audit.performed_by_user_id, audit.actor_user_id) AS actor_user_id,
              CASE
                WHEN audit.metadata#>>'{task_snapshot,scheduled_service_date}' ~ '^\d{4}-\d{2}-\d{2}'
                  THEN substring(audit.metadata#>>'{task_snapshot,scheduled_service_date}' FROM 1 FOR 10)::date
                ELSE NULL::date
              END AS original_scheduled_date,
              COALESCE(audit.metadata->'completion_photo_urls', '[]'::jsonb)
                || COALESCE(audit.metadata->'photo_urls', '[]'::jsonb) AS evidence_photo_urls
            FROM work_task_action_audits audit
            WHERE $4::boolean
              AND audit.source_type = base.source_type
              AND audit.source_id::text = base.source_id::text
              AND COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3::text
              AND (
                audit.performed_as_action IN ('fill_supplies', 'complete_cleaning', 'upload_access_video')
                OR ${inspectionSubmissionAuditWhereSql('audit')}
              )
            UNION ALL
            SELECT event.created_at AS performed_at, event.actor_user_id,
              CASE
                WHEN event.payload->>'scheduled_date' ~ '^\d{4}-\d{2}-\d{2}'
                  THEN substring(event.payload->>'scheduled_date' FROM 1 FOR 10)::date
                ELSE NULL::date
              END AS original_scheduled_date,
              COALESCE(event.payload->'completion_photo_urls', '[]'::jsonb)
                || COALESCE(event.payload->'photo_urls', '[]'::jsonb) AS evidence_photo_urls
            FROM maintenance_workflow_events event
            WHERE $4::boolean
              AND event.record_id::text = base.source_id::text
              AND event.actor_user_id::text = $3::text
              AND (
                (base.source_type = 'property_maintenance' AND event.maintenance_domain = 'internal')
                OR (base.source_type = 'external_maintenance_orders' AND event.maintenance_domain = 'external')
              )
              AND event.event_type IN ('started', 'executor_completed', 'submitted')
          ) evidence
          ORDER BY evidence.performed_at DESC
          LIMIT 1
        ) prior_execution_event ON TRUE
        LEFT JOIN users rau ON rau.id::text = CASE
          WHEN $4::boolean
            AND base.assignee_id::text IS DISTINCT FROM $3::text
            AND prior_execution_event.performed_at IS NOT NULL
            THEN prior_execution_event.actor_user_id
          WHEN maintenance_record_event.event_type IN ('executor_completed', 'manager_completed', 'submitted')
            THEN base.assignee_id
          WHEN work_record_event.event_type = 'TASK_COMPLETED'
            AND work_record_event.payload#>>'{execution_evidence,is_execution}' = 'false'
            THEN base.assignee_id
          ELSE COALESCE(maintenance_record_event.actor_user_id, work_record_event.caused_by_user_id)
        END
        ${exactPredicate}
        )
        SELECT w.*
        FROM work_pool w
        WHERE ${where.join(' AND ')}
        ORDER BY
          w.scheduled_date ASC,
          COALESCE(w.sort_index, 2147483647) ASC,
          CASE WHEN lower(COALESCE(w.task_kind, '')) = 'offline' THEN NULL ELSE w.urgency END DESC NULLS LAST,
          w.updated_at DESC,
          w.id DESC`
      const r = await pgPool.query(sql, vals)
      const rows = r?.rows || []
      const guideLinks = await resolvePropertyPublicGuideLinks(
        rows.map((row: any) => ({
          propertyId: String(row.property_id || '').trim(),
          fallbackLink: row.property_access_guide_link,
        })),
      )
      for (const x of rows) {
        const completionPhotoUrls = normalizeWorkTaskPhotoUrls(x.completion_photo_urls)
        const isWorkRecord = x.is_work_record === true || String(x.is_work_record || '').toLowerCase() === 'true'
        const isReassignedRecord = String(x.work_record_state || '').trim().toLowerCase() === 'reassigned'
        const priorExecutionPhotoUrls = normalizeWorkTaskPhotoUrls(x.prior_execution_photo_urls)
        const sourceRecordStatus = String(x.source_record_status || '').trim()
        const sourceRecordReviewStatus = String(x.source_record_review_status || '').trim()
        const maintenanceSourceStatus = sourceRecordStatus
        const maintenanceSourceReviewStatus = sourceRecordReviewStatus
        const reviewWorkflowSource = ['property_maintenance', 'external_maintenance_orders', 'property_deep_cleaning'].includes(String(x.source_type || ''))
        const hasMaintenanceSourceWorkflow = reviewWorkflowSource && (sourceRecordStatus || sourceRecordReviewStatus)
        const maintenanceSourceWorkflowStatus = hasMaintenanceSourceWorkflow
          ? normalizeMaintenanceWorkflowStatus(maintenanceSourceStatus, maintenanceSourceReviewStatus)
          : null
        const maintenanceProjectionStatus = hasMaintenanceSourceWorkflow
          ? maintenanceWorkTaskStatus(normalizeMaintenanceWorkflowStatus(maintenanceSourceStatus, maintenanceSourceReviewStatus))
          : String(x.source_type || '') === 'property_daily_necessities' && sourceRecordStatus.toLowerCase() === 'replaced'
            ? 'done'
          : null
        out.push({
          id: String(x.id),
          media_access_work_task_id: String(x.id),
          task_kind: String(x.task_kind || ''),
          source_type: String(x.source_type || ''),
          source_id: String(x.source_id || ''),
          property_id: x.property_id ? String(x.property_id) : null,
          title: String(x.title || ''),
          summary: String(x.source_type || '') === 'property_maintenance'
            ? maintenanceTaskSummaryFromDetails(x.summary)
            : (x.summary !== undefined && x.summary !== null ? String(x.summary || '') : null),
          // Do not give original source text to prior executors or manual
          // participants merely because they can see a work card.
          ...(['property_maintenance', 'property_deep_cleaning'].includes(String(x.source_type || '')) ? {
            followup_issue: x.followup_issue_source_matches === true && userId
              && (managerCanSeeAllTaskPool || (!isReassignedRecord
                && String(x.assignee_id || '') === userId
                && String(x.followup_issue_source_assignee_id || '') === userId))
              ? workerIssueCardDisplay(x.followup_issue_area, x.followup_issue_details) : null,
          } : {}),
          scheduled_date: x.scheduled_date ? String(x.scheduled_date).slice(0, 10) : null,
          original_scheduled_date: x.work_record_original_scheduled_date ? String(x.work_record_original_scheduled_date).slice(0, 10) : null,
          work_record_date: isWorkRecord && x.work_record_date ? String(x.work_record_date).slice(0, 10) : null,
          completed_at: isWorkRecord && x.work_record_at ? String(x.work_record_at) : null,
          completed_by_user_id: isWorkRecord && x.work_record_actor_user_id ? String(x.work_record_actor_user_id) : null,
          completed_by_name: isWorkRecord && x.work_record_actor_name ? String(x.work_record_actor_name) : null,
          work_record_state: x.work_record_state ? String(x.work_record_state) : null,
          work_record_media_attributed: isReassignedRecord,
          start_time: x.start_time !== undefined && x.start_time !== null ? String(x.start_time || '') : null,
          end_time: x.end_time !== undefined && x.end_time !== null ? String(x.end_time || '') : null,
          assignee_id: isReassignedRecord && x.work_record_actor_user_id
            ? String(x.work_record_actor_user_id)
            : (x.assignee_id ? String(x.assignee_id) : null),
          assignee_name: isReassignedRecord && x.work_record_actor_name
            ? String(x.work_record_actor_name)
            : (x.assignee_name ? String(x.assignee_name) : null),
          cleaner_name: isReassignedRecord && x.work_record_actor_name
            ? String(x.work_record_actor_name)
            : (x.assignee_name ? String(x.assignee_name) : null),
          status: maintenanceProjectionStatus ?? effectiveWorkTaskStatus(x.status, x.assignee_id),
          source_workflow_status: maintenanceSourceWorkflowStatus,
          execution_role: 'work',
          execution_semantics: 'work_task',
          urgency: String(x.task_kind || '').toLowerCase() === 'offline' ? null : normUrgency(x.urgency),
          sort_index: workTaskSortNumber(x.sort_index),
          photo_urls: isReassignedRecord ? [] : normalizeWorkTaskPhotoUrls(String(x.source_type || '') === 'property_deep_cleaning' ? x.deep_cleaning_before_photo_urls : x.photo_urls),
          ...(String(x.source_type || '') === 'property_deep_cleaning' ? {
            deep_cleaning_source_status: sourceRecordStatus,
            deep_cleaning_source_review_status: sourceRecordReviewStatus,
            deep_cleaning_source_assignee_id: x.deep_cleaning_assignee_id,
          } : {}),
          maintenance_before_photo_urls: String(x.source_type || '') === 'property_maintenance'
            ? normalizeWorkTaskPhotoUrls(x.maintenance_before_photo_urls)
            : [],
          completion_photo_urls: isReassignedRecord ? priorExecutionPhotoUrls : String(x.source_type || '') === 'property_deep_cleaning' ? normalizeWorkTaskPhotoUrls(x.deep_cleaning_after_photo_urls) : completionPhotoUrls,
          completion_note: isReassignedRecord
            ? null
            : (x.completion_note == null ? null : String(x.completion_note || '')),
          completion_reason: isReassignedRecord
            ? '任务已改派；此条仅保留原执行人的实际工作记录'
            : x.source_record_reason == null
              ? (x.completion_reason == null ? null : String(x.completion_reason || ''))
              : String(x.source_record_reason || ''),
          property: x.property_id
            ? {
                id: String(x.property_id),
                code: x.property_code ? String(x.property_code) : '',
                address: x.property_address ? String(x.property_address) : '',
                unit_type: x.property_unit_type ? String(x.property_unit_type) : '',
                region: x.property_region ? String(x.property_region) : null,
                access_guide_link: guideLinks.get(String(x.property_id || '').trim()) || null,
                wifi_ssid: x.property_wifi_ssid ? String(x.property_wifi_ssid) : null,
                wifi_password: x.property_wifi_password ? String(x.property_wifi_password) : null,
                router_location: x.property_router_location ? String(x.property_router_location) : null,
              }
            : null,
        })
      }

      if (!exactId && managerCanSeeAllTaskPool) {
        const historyResult = await pgPool.query(
          `WITH execution_evidence AS (
             SELECT
               event.task_id,
               event.occurred_at AS performed_at,
               event.caused_by_user_id AS actor_user_id,
               CASE
                 WHEN event.payload#>>'{arrangement_revision,before,scheduled_service_date}' ~ '^\d{4}-\d{2}-\d{2}'
                   THEN substring(event.payload#>>'{arrangement_revision,before,scheduled_service_date}' FROM 1 FOR 10)::date
                 ELSE NULL::date
               END AS original_scheduled_date,
               COALESCE(event.payload#>'{patch,completion_photo_urls}', '[]'::jsonb)
                 || COALESCE(event.payload#>'{patch,photo_urls}', '[]'::jsonb) AS evidence_photo_urls
             FROM work_task_events event
             WHERE event.caused_by_user_id IS NOT NULL
               AND (event.occurred_at AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
               AND (
                 event.payload->>'maintenance_action' IN ('executor_complete', 'submit')
                 OR (
                   event.payload#>>'{execution_evidence,is_execution}' = 'true'
                   AND event.payload#>>'{execution_evidence,actor_user_id}' = event.caused_by_user_id::text
                 )
               )
               AND (
                 event.event_type = 'TASK_COMPLETED'
                 OR event.changed_fields && ARRAY['photo_urls','completion_photo_urls','completion_note']::text[]
               )
             UNION ALL
             SELECT
               ('work_task:' || CASE WHEN event.maintenance_domain = 'internal' THEN 'property_maintenance' ELSE 'external_maintenance_orders' END || ':' || event.record_id::text) AS task_id,
               event.created_at AS performed_at,
               event.actor_user_id,
               CASE
                 WHEN event.payload->>'scheduled_date' ~ '^\d{4}-\d{2}-\d{2}'
                   THEN substring(event.payload->>'scheduled_date' FROM 1 FOR 10)::date
                 ELSE NULL::date
               END AS original_scheduled_date,
               COALESCE(event.payload->'completion_photo_urls', '[]'::jsonb)
                 || COALESCE(event.payload->'photo_urls', '[]'::jsonb) AS evidence_photo_urls
             FROM maintenance_workflow_events event
             WHERE event.actor_user_id IS NOT NULL
               AND (event.created_at AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
               AND event.event_type IN ('started', 'executor_completed', 'submitted')
           ), historical AS (
             SELECT DISTINCT ON (base.id::text, evidence.actor_user_id::text)
               base.*,
               evidence.performed_at,
               evidence.actor_user_id,
               evidence.original_scheduled_date,
               evidence.evidence_photo_urls,
               p.code AS property_code,
               p.address AS property_address,
               p.type AS property_unit_type,
               p.region AS property_region,
               COALESCE(NULLIF(TRIM(actor.display_name), ''), NULLIF(TRIM(actor.username), ''), NULLIF(TRIM(actor.email), ''), evidence.actor_user_id::text) AS actor_name
             FROM work_tasks base
             JOIN execution_evidence evidence ON evidence.task_id = ('work_task:' || base.id::text)
             LEFT JOIN properties p ON p.id = base.property_id
             LEFT JOIN users actor ON actor.id::text = evidence.actor_user_id::text
             WHERE evidence.actor_user_id::text IS DISTINCT FROM base.assignee_id::text
             ORDER BY base.id::text, evidence.actor_user_id::text, evidence.performed_at DESC
           )
           SELECT * FROM historical
           ORDER BY performed_at, id`,
          [dateFrom, dateTo],
        )
        for (const history of historyResult?.rows || []) {
          const recordDate = melbourneDateOnly(history.performed_at)
          if (!recordDate) continue
          const originalScheduledDate = history.original_scheduled_date
            ? String(history.original_scheduled_date).slice(0, 10)
            : (history.scheduled_date ? String(history.scheduled_date).slice(0, 10) : null)
          out.push({
            id: `${String(history.id)}::record:reassigned:${recordDate}:${String(history.actor_user_id)}`,
            media_access_work_task_id: String(history.id),
            task_kind: String(history.task_kind || ''),
            source_type: String(history.source_type || ''),
            source_id: String(history.source_id || ''),
            property_id: history.property_id ? String(history.property_id) : null,
            title: String(history.title || ''),
            summary: history.summary == null ? null : String(history.summary || ''),
            scheduled_date: originalScheduledDate,
            original_scheduled_date: originalScheduledDate,
            work_record_date: recordDate,
            work_record_state: 'reassigned',
            work_record_media_attributed: true,
            completed_at: String(history.performed_at),
            completed_by_user_id: String(history.actor_user_id),
            completed_by_name: history.actor_name ? String(history.actor_name) : null,
            assignee_id: String(history.actor_user_id),
            assignee_name: history.actor_name ? String(history.actor_name) : null,
            status: 'done',
            execution_role: 'work',
            execution_semantics: 'work_task',
            urgency: String(history.task_kind || '').toLowerCase() === 'offline' ? null : normUrgency(history.urgency),
            sort_index: workTaskSortNumber(history.sort_index),
            photo_urls: [],
            completion_photo_urls: normalizeWorkTaskPhotoUrls(history.evidence_photo_urls),
            completion_note: null,
            completion_reason: '任务已改派；此条仅保留原执行人的实际工作记录',
            property: history.property_id
              ? {
                  id: String(history.property_id),
                  code: history.property_code ? String(history.property_code) : '',
                  address: history.property_address ? String(history.property_address) : '',
                  unit_type: history.property_unit_type ? String(history.property_unit_type) : '',
                  region: history.property_region ? String(history.property_region) : null,
                  access_guide_link: null,
                  wifi_ssid: null,
                  wifi_password: null,
                  router_location: null,
                }
              : null,
          })
        }
      }
    }
    markWorkTasksStep('work_pool')

    // A defer moves the actionable row to its new date, but the append-only
    // event keeps a read-only placeholder on every former date.  Existing
    // tasks without such an event are intentionally not backfilled here: this
    // endpoint must not invent history.
    if (!exactId) {
      const vals: any[] = [dateFrom, dateTo]
      const accessWhere: string[] = []
      if (managerCanSeeAllTaskPool) {
        accessWhere.push('TRUE')
      } else {
        vals.push(userId)
        accessWhere.push(`event.payload#>>'{work_record_transition,assignee_id}' = $${vals.length}`)
      }
      const deferred = await pgPool.query(
        `SELECT
           base.*,
           event.event_id,
           event.occurred_at AS rescheduled_at,
           event.caused_by_user_id AS rescheduled_by_user_id,
           event.payload#>>'{work_record_transition,from_date}' AS from_date,
           event.payload#>>'{work_record_transition,to_date}' AS to_date,
           event.payload#>>'{work_record_transition,reason}' AS transition_reason,
           event.payload#>>'{work_record_transition,completion_note}' AS transition_note,
           event.payload#>'{work_record_transition,completion_photo_urls}' AS transition_photo_urls,
           event.payload#>>'{work_record_transition,assignee_id}' AS transition_assignee_id,
           p.code AS property_code,
           p.address AS property_address,
           p.type AS property_unit_type,
           p.region AS property_region,
           p.access_guide_link AS property_access_guide_link,
           p.wifi_ssid AS property_wifi_ssid,
           p.wifi_password AS property_wifi_password,
           p.router_location AS property_router_location,
           COALESCE(NULLIF(TRIM(au.display_name), ''), NULLIF(TRIM(au.username), ''), NULLIF(TRIM(au.email), ''), event.payload#>>'{work_record_transition,assignee_id}') AS transition_assignee_name
         FROM work_task_events event
         JOIN work_tasks base ON event.task_id = ('work_task:' || base.id::text)
         LEFT JOIN properties p ON p.id = base.property_id
         LEFT JOIN users au ON au.id::text = event.payload#>>'{work_record_transition,assignee_id}'
         WHERE event.event_type = 'TASK_UPDATED'
           AND event.payload#>>'{work_record_transition,state}' = 'rescheduled'
           AND (event.payload#>>'{work_record_transition,from_date}')::date BETWEEN $1::date AND $2::date
           AND ${accessWhere.join(' AND ')}
         ORDER BY (event.payload#>>'{work_record_transition,from_date}')::date, event.occurred_at, event.sequence_no`,
        vals,
      )
      const deferredRows = deferred?.rows || []
      const guideLinks = await resolvePropertyPublicGuideLinks(
        deferredRows.map((row: any) => ({
          propertyId: String(row.property_id || '').trim(),
          fallbackLink: row.property_access_guide_link,
        })),
      )
      for (const x of deferredRows) {
        const fromDate = dayOnly(x.from_date)
        if (!fromDate) continue
        out.push({
          id: `${String(x.id)}::rescheduled::${String(x.event_id)}`,
          media_access_work_task_id: String(x.id),
          task_kind: String(x.task_kind || ''),
          source_type: String(x.source_type || ''),
          source_id: String(x.source_id || ''),
          property_id: x.property_id ? String(x.property_id) : null,
          title: String(x.title || ''),
          summary: x.summary !== undefined && x.summary !== null ? String(x.summary || '') : null,
          scheduled_date: fromDate,
          original_scheduled_date: fromDate,
          work_record_date: fromDate,
          work_record_state: 'rescheduled',
          rescheduled_to_date: dayOnly(x.to_date),
          rescheduled_at: x.rescheduled_at ? String(x.rescheduled_at) : null,
          completed_at: null,
          completed_by_user_id: x.rescheduled_by_user_id ? String(x.rescheduled_by_user_id) : null,
          completed_by_name: null,
          start_time: x.start_time !== undefined && x.start_time !== null ? String(x.start_time || '') : null,
          end_time: x.end_time !== undefined && x.end_time !== null ? String(x.end_time || '') : null,
          assignee_id: x.transition_assignee_id ? String(x.transition_assignee_id) : null,
          assignee_name: x.transition_assignee_name ? String(x.transition_assignee_name) : null,
          cleaner_name: x.transition_assignee_name ? String(x.transition_assignee_name) : null,
          status: 'rescheduled',
          source_workflow_status: 'rescheduled',
          execution_role: 'work',
          execution_semantics: 'work_task',
          urgency: null,
          sort_index: workTaskSortNumber(x.sort_index),
          photo_urls: [],
          completion_photo_urls: normalizeWorkTaskPhotoUrls(x.transition_photo_urls),
          completion_note: x.transition_note == null ? null : String(x.transition_note || ''),
          completion_reason: x.transition_reason == null ? null : String(x.transition_reason || ''),
          property: x.property_id
            ? {
                id: String(x.property_id),
                code: x.property_code ? String(x.property_code) : '',
                address: x.property_address ? String(x.property_address) : '',
                unit_type: x.property_unit_type ? String(x.property_unit_type) : '',
                region: x.property_region ? String(x.property_region) : null,
                access_guide_link: guideLinks.get(String(x.property_id || '').trim()) || null,
                wifi_ssid: x.property_wifi_ssid ? String(x.property_wifi_ssid) : null,
                wifi_password: x.property_wifi_password ? String(x.property_wifi_password) : null,
                router_location: x.property_router_location ? String(x.property_router_location) : null,
              }
            : null,
        })
      }
    }
    if (!exactId) markWorkTasksStep('rescheduled_records')

    const cleaningPoolStartedAt = Date.now()
    let cleaningPoolLastStepAt = cleaningPoolStartedAt
    const markCleaningPoolStep = (name: string) => {
      const now = Date.now()
      workTasksTimings.push(`cleaning_${name}:${now - cleaningPoolLastStepAt}`)
      cleaningPoolLastStepAt = now
    }
    if (!exactId) {
      const isCleanerView = isCleanerRole(user) || isCleanerInspectorRole(user)
      const isInspectorView = isInspectorRole(user) || isCleanerInspectorRole(user)
      const wantCleaner = allowAllCleaningTasks || isCleanerView
      const wantInspector = allowAllCleaningTasks || isInspectorView
      const wantExecutor = !!userId

      if (wantCleaner || wantInspector || wantExecutor) {
        // Fetch actor-owned checkout video evidence when querying its original day
        // as well as its actual day. Final display eligibility also requires
        // a formal inspection on the original day (see ordinary handover projection).
        const checkoutHandoverScheduledQueryDate = (alias: string) => `
          lower(COALESCE(NULLIF(${alias}.task_type, ''), ${alias}.type, '')) = 'checkout_clean'
          AND lower(COALESCE(${alias}.inspection_mode, '')) IN ('same_day', '')
          AND COALESCE(${alias}.task_date, ${alias}.date)::date BETWEEN $1::date AND $2::date
          AND (${alias}.inspection_due_date IS NULL
            OR ${alias}.inspection_due_date::date = COALESCE(${alias}.task_date, ${alias}.date)::date)
        `
        const candidateSql = (includeInspectionReceipts: boolean) => `
          WITH scheduled_match_ids AS MATERIALIZED (
            SELECT DISTINCT t.id::text AS id
            FROM cleaning_tasks t
            LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
            LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
            WHERE (
                ((COALESCE(t.task_date, t.date)::date) >= ($1::date) AND (COALESCE(t.task_date, t.date)::date) <= ($2::date))
                OR (
                  lower(COALESCE(t.inspection_mode, '')) = 'deferred'
                  AND t.inspection_due_date IS NOT NULL
                  AND (t.inspection_due_date::date) <= ($2::date)
                  AND (
                    (t.inspection_due_date::date) >= ($1::date)
                    OR lower(COALESCE(t.status, '')) NOT IN ('inspected', 'done', 'completed', 'ready', 'keys_hung', 'cancelled', 'canceled')
                  )
                )
                OR (
                  lower(COALESCE(t.inspection_mode, '')) = 'deferred'
                  AND t.inspection_due_date IS NOT NULL
                  AND lower(COALESCE(t.status, '')) NOT IN ('inspected', 'done', 'completed', 'ready', 'keys_hung', 'cancelled', 'canceled')
                  AND EXISTS (
                    SELECT 1
                    FROM cleaning_tasks incoming
                    LEFT JOIN orders incoming_order ON incoming_order.id::text = incoming.order_id::text
                    LEFT JOIN properties incoming_property_by_id ON incoming_property_by_id.id::text = incoming.property_id::text
                    LEFT JOIN properties incoming_property_by_code ON upper(incoming_property_by_code.code) = upper(incoming.property_id::text)
                    WHERE lower(COALESCE(incoming.task_type, incoming.type, '')) = 'checkin_clean'
                      AND lower(COALESCE(incoming.inspection_scope, 'inspect_and_hang')) <> 'password_only'
                      AND COALESCE(incoming.task_date, incoming.date)::date BETWEEN COALESCE(t.task_date, t.date)::date AND t.inspection_due_date::date
                      AND COALESCE(incoming.task_date, incoming.date)::date BETWEEN $1::date AND $2::date
                      AND COALESCE(incoming_property_by_id.id::text, incoming_property_by_code.id::text, incoming.property_id::text)
                          = COALESCE(p_id.id::text, p_code.id::text, t.property_id::text)
                      AND ${activeCleaningTaskWhereSql('incoming')}
                      AND ${validCleaningTaskOrderWhereSql('incoming', 'incoming_order')}
                  )
                )
              )
          ),
          scheduled_candidate_ids AS MATERIALIZED (
            SELECT scheduled.id
            FROM scheduled_match_ids scheduled
            JOIN cleaning_tasks t ON t.id::text = scheduled.id
            LEFT JOIN orders o ON o.id::text = t.order_id::text
            WHERE ${activeCleaningTaskWhereSql('t')}
              AND ${validCleaningTaskOrderWhereSql('t', 'o')}
          ),
          latest_cancellation_ids AS MATERIALIZED (
            SELECT DISTINCT ON (event.task_id)
              substring(event.task_id FROM length('cleaning_task:') + 1) AS id,
              event.occurred_at,
              event.sequence_no,
              MAX(event.sequence_no) OVER (PARTITION BY event.task_id) AS latest_cancellation_sequence_no,
              lower(COALESCE(event.payload#>>'{patch,lifecycle_state}', '')) IN ('deleted', 'removed', 'tombstone') AS is_deleted
            FROM work_task_events event
            WHERE left(event.task_id, length('cleaning_task:')) = 'cleaning_task:'
              AND lower(COALESCE(event.payload#>>'{patch,status}', '')) IN ('cancelled', 'canceled')
            ORDER BY event.task_id, event.occurred_at DESC, event.sequence_no DESC
          ),
          lockbox_video_candidate_task_ids AS MATERIALIZED (
            SELECT id FROM scheduled_candidate_ids
            UNION
            SELECT DISTINCT media.task_id::text AS id
            FROM cleaning_task_media media
            WHERE media.type = 'lockbox_video'
              AND COALESCE(TRIM(media.url), '') <> ''
              AND (COALESCE(media.captured_at, media.created_at) AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
            UNION
            SELECT DISTINCT audit.source_id::text AS id
            FROM work_task_action_audits audit
            WHERE audit.source_type = 'cleaning_tasks'
              AND audit.performed_as_action = 'upload_access_video'
              AND ${cleaningAuditBusinessDateSql('audit')} BETWEEN $1::date AND $2::date
          ),
          current_lockbox_video AS MATERIALIZED (
            SELECT DISTINCT ON (media.task_id::text)
              media.task_id::text AS task_id,
              media.id::text AS media_id,
              media.uploader_id::text AS uploader_id,
              media.captured_at,
              media.created_at
            FROM cleaning_task_media media
            JOIN lockbox_video_candidate_task_ids candidate ON candidate.id = media.task_id::text
            WHERE media.type = 'lockbox_video'
              AND COALESCE(TRIM(media.url), '') <> ''
            ORDER BY media.task_id::text, media.created_at DESC NULLS LAST,
                     media.captured_at DESC NULLS LAST, media.id DESC
          ),
          current_lockbox_video_actor AS MATERIALIZED (
            SELECT video.*,
                   latest_upload.performed_at AS audit_performed_at,
                   latest_upload.record_date AS audit_record_date,
                   latest_upload.actor_user_id AS audit_actor_user_id
            FROM current_lockbox_video video
            LEFT JOIN LATERAL (
              SELECT audit.performed_at,
                     ${cleaningAuditBusinessDateSql('audit')} AS record_date,
                     COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text AS actor_user_id
              FROM work_task_action_audits audit
              WHERE audit.source_type = 'cleaning_tasks'
                AND audit.source_id::text = video.task_id
                AND audit.performed_as_action = 'upload_access_video'
                AND video.created_at IS NOT NULL
                AND audit.created_at = video.created_at
              ORDER BY audit.created_at DESC, audit.performed_at DESC, audit.id DESC
              LIMIT 1
            ) latest_upload ON TRUE
          ),
          historical_candidate_ids AS MATERIALIZED (
            SELECT DISTINCT audit.source_id::text AS id
            FROM work_task_action_audits audit
            WHERE audit.source_type = 'cleaning_tasks'
              AND (
                ${cleaningCompletionAuditWhereSql('audit')}
                OR ${inspectionSubmissionAuditWhereSql('audit')}
              )
              AND ($4::boolean OR COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3::text)
              AND ${cleaningAuditBusinessDateSql('audit')} BETWEEN $1::date AND $2::date
            UNION
            SELECT DISTINCT media.task_id::text AS id
            FROM cleaning_task_media media
            JOIN cleaning_tasks media_task ON media_task.id::text = media.task_id::text
            WHERE media.type = 'lockbox_video'
              AND COALESCE(TRIM(media.url), '') <> ''
              AND NOT (
                lower(COALESCE(media_task.task_type, media_task.type, '')) = 'checkin_clean'
                AND lower(COALESCE(media_task.inspection_scope, 'inspect_and_hang')) = 'password_only'
              )
              AND ($4::boolean OR media.uploader_id::text = $3::text)
              AND (
                (COALESCE(media.captured_at, media.created_at) AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
                OR (${checkoutHandoverScheduledQueryDate('media_task')})
              )
            UNION
            SELECT DISTINCT video.task_id AS id
            FROM current_lockbox_video_actor video
            JOIN cleaning_tasks video_task ON video_task.id::text = video.task_id
            WHERE lower(COALESCE(video_task.task_type, video_task.type, '')) = 'checkin_clean'
              AND lower(COALESCE(video_task.inspection_scope, 'inspect_and_hang')) = 'password_only'
              AND (
                (
                  ($4::boolean OR video.uploader_id = $3::text)
                  AND (COALESCE(video.captured_at, video.created_at) AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
                )
                OR (
                  ($4::boolean OR video.audit_actor_user_id = $3::text)
                  AND video.audit_record_date BETWEEN $1::date AND $2::date
                )
              )
            UNION
            SELECT DISTINCT substring(event.task_id FROM length('cleaning_task:') + 1) AS id
            FROM work_task_events event
            WHERE left(event.task_id, length('cleaning_task:')) = 'cleaning_task:'
              AND lower(COALESCE(event.payload#>>'{patch,status}', '')) = 'keys_hung'
              AND COALESCE(event.payload#>'{arrangement_revision,reasons}', '[]'::jsonb) ? 'keys_hung_confirmed'
              AND ($4::boolean OR event.caused_by_user_id::text = $3::text)
              AND (event.occurred_at AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
            UNION
            SELECT latest_cancellation.id
            FROM latest_cancellation_ids latest_cancellation
            WHERE (latest_cancellation.occurred_at AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
              AND latest_cancellation.is_deleted = false
          ),
          cancelled_scheduled_candidate_ids AS MATERIALIZED (
            SELECT scheduled.id
            FROM scheduled_match_ids scheduled
            JOIN latest_cancellation_ids latest_cancellation ON latest_cancellation.id = scheduled.id
            WHERE latest_cancellation.is_deleted = false
          ),
          candidate_task_id_sources AS MATERIALIZED (
            SELECT id, false AS historical_evidence FROM scheduled_candidate_ids
            UNION ALL
            SELECT id, true AS historical_evidence FROM historical_candidate_ids
            UNION ALL
            SELECT id, true AS historical_evidence FROM cancelled_scheduled_candidate_ids
          ),
          candidate_task_ids AS MATERIALIZED (
            SELECT id, bool_or(historical_evidence) AS historical_evidence
            FROM candidate_task_id_sources
            GROUP BY id
          ),
          candidate_tasks AS (
            SELECT
              t.id,
              t.order_id,
              COALESCE(o.keys_required, 1) AS order_keys_required,
              t.nights_override,
              COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
              COALESCE(p_id.code::text, p_code.code::text) AS property_code,
              COALESCE(p_id.region::text, p_code.region::text) AS property_region,
              COALESCE(p_id.address::text, p_code.address::text) AS property_address,
              COALESCE(p_id.type::text, p_code.type::text) AS property_unit_type,
              COALESCE(p_id.access_guide_link::text, p_code.access_guide_link::text) AS property_access_guide_link,
              COALESCE(p_id.wifi_ssid::text, p_code.wifi_ssid::text) AS property_wifi_ssid,
              COALESCE(p_id.wifi_password::text, p_code.wifi_password::text) AS property_wifi_password,
              COALESCE(p_id.router_location::text, p_code.router_location::text) AS property_router_location,
              COALESCE(NULLIF(t.task_type, ''), NULLIF(t.type, '')) AS task_type,
              t.linked_checkout_task_id,
              COALESCE(t.task_date, t.date)::text AS task_date,
              t.status,
              t.execution_state,
              candidate_id.historical_evidence,
              t.assignee_id,
              t.cleaner_id,
              t.inspector_id,
              t.inspection_mode,
              t.inspection_scope,
              t.inspection_due_date::text AS inspection_due_date,
              COALESCE(au.username, au.email, au.id::text) AS assignee_name,
              COALESCE(cu.username, cu.email, cu.id::text) AS cleaner_name,
              COALESCE(iu.username, iu.email, iu.id::text) AS inspector_name,
              t.checkout_time,
              t.checkin_time,
              t.old_code,
              t.new_code,
              t.old_code_authority_status,
              t.new_code_authority_status,
              t.old_code_source_task_id,
              t.old_code_source_order_id,
              t.old_code_source_field,
              t.guest_special_request,
              t.note,
              CASE
                WHEN t.order_id IS NULL THEN COALESCE(t.keys_required, 1)
                ELSE COALESCE(o.keys_required, 1)
              END AS keys_required,
              t.checked_out_at,
              o.checkin::text AS order_checkin,
              o.checkout::text AS order_checkout,
              o.note::text AS order_note,
              COALESCE(t.nights_override, o.nights, (o.checkout - o.checkin)) AS order_nights,
              t.sort_index_cleaner,
              t.sort_index_inspector,
              cleaner_record.performed_at AS cleaner_record_at,
              cleaner_record.record_date::text AS cleaner_record_date,
              cleaner_record.performed_by_user_id AS cleaner_record_actor_user_id,
              cleaner_record.performed_by_name AS cleaner_record_actor_name,
              EXISTS (
                SELECT 1
                FROM work_task_action_audits completion_audit
                WHERE completion_audit.source_type = 'cleaning_tasks'
                  AND completion_audit.source_id::text = t.id::text
                  AND ${cleaningCompletionAuditWhereSql('completion_audit')}
              ) AS has_cleaner_completion_evidence,
              inspector_record.performed_at AS inspector_record_at,
              inspector_record.submission_complete AS inspector_record_submission_complete,
              inspector_record.record_date::text AS inspector_record_date,
              inspector_record.performed_by_user_id AS inspector_record_actor_user_id,
              executor_record.performed_at AS executor_record_at,
              executor_record.performed_by_user_id AS executor_record_actor_user_id,
              executor_record.performed_by_name AS executor_record_actor_name,
              executor_record.confirmation_source AS executor_record_confirmation_source,
              cancelled_record.occurred_at AS cancelled_record_at,
              cancelled_record.caused_by_user_id AS cancelled_record_actor_user_id,
              t.updated_at
            FROM candidate_task_ids candidate_id
            JOIN cleaning_tasks t ON t.id::text = candidate_id.id
            LEFT JOIN latest_cancellation_ids candidate_cancellation ON candidate_cancellation.id = candidate_id.id
            LEFT JOIN orders o ON (o.id::text) = (t.order_id::text)
            LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
            LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
            LEFT JOIN users au ON (au.id::text) = (t.assignee_id::text)
            LEFT JOIN users cu ON (cu.id::text) = (t.cleaner_id::text)
            LEFT JOIN users iu ON (iu.id::text) = (t.inspector_id::text)
            LEFT JOIN LATERAL (
              SELECT
                audit.performed_at,
                ${cleaningAuditBusinessDateSql('audit')} AS record_date,
                COALESCE(audit.performed_by_user_id, audit.actor_user_id) AS performed_by_user_id,
                COALESCE(
                  NULLIF(TRIM(audit.performed_by_name), ''),
                  performer.username,
                  performer.email,
                  performer.id::text
                ) AS performed_by_name
              FROM work_task_action_audits audit
              LEFT JOIN users performer
                ON performer.id::text = COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text
              WHERE audit.source_type = 'cleaning_tasks'
                AND audit.source_id::text = t.id::text
                AND ${cleaningCompletionAuditWhereSql('audit')}
                AND ($4::boolean OR COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3::text)
                AND ${cleaningAuditBusinessDateSql('audit')} BETWEEN $1::date AND $2::date
              ORDER BY audit.performed_at DESC, audit.created_at DESC
              LIMIT 1
            ) cleaner_record ON TRUE
            LEFT JOIN LATERAL (
              SELECT audit.performed_at,
                     ${cleaningAuditBusinessDateSql('audit')} AS record_date,
                     COALESCE(audit.performed_by_user_id, audit.actor_user_id) AS performed_by_user_id,
                     (lower(COALESCE(audit.metadata->>'inspection_submission_complete', '')) = 'true') AS submission_complete
              FROM work_task_action_audits audit
              WHERE audit.source_type = 'cleaning_tasks'
                AND audit.source_id::text = t.id::text
                AND ${inspectionSubmissionAuditWhereSql('audit')}
                AND ($4::boolean OR COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text = $3::text)
                AND ${cleaningAuditBusinessDateSql('audit')} BETWEEN $1::date AND $2::date
              ORDER BY audit.performed_at DESC, audit.created_at DESC
              LIMIT 1
            ) inspector_record ON TRUE
            LEFT JOIN LATERAL (
              SELECT
                evidence.performed_at,
                evidence.performed_by_user_id,
                COALESCE(evidence_actor.username, evidence_actor.email, evidence_actor.id::text, evidence.performed_by_user_id::text) AS performed_by_name,
                evidence.confirmation_source
              FROM (
                SELECT COALESCE(video.audit_performed_at, video.created_at) AS performed_at,
                       video.audit_actor_user_id AS performed_by_user_id,
                       'video'::text AS confirmation_source,
                       video.created_at AS created_at,
                       0 AS evidence_priority
                FROM current_lockbox_video_actor video
                WHERE video.task_id = t.id::text
                  AND lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean'
                  AND lower(COALESCE(t.inspection_scope, 'inspect_and_hang')) = 'password_only'
                  AND video.audit_actor_user_id IS NOT NULL
                  AND video.audit_actor_user_id IS DISTINCT FROM video.uploader_id
                  AND ($4::boolean OR video.audit_actor_user_id = $3::text)
                UNION ALL
                SELECT COALESCE(video.captured_at, video.created_at) AS performed_at,
                       video.uploader_id AS performed_by_user_id,
                       'video'::text AS confirmation_source,
                       video.created_at AS created_at,
                       1 AS evidence_priority
                FROM current_lockbox_video_actor video
                WHERE video.task_id = t.id::text
                  AND lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean'
                  AND lower(COALESCE(t.inspection_scope, 'inspect_and_hang')) = 'password_only'
                  AND video.uploader_id IS NOT NULL
                  AND ($4::boolean OR video.uploader_id = $3::text)
                UNION ALL
                SELECT COALESCE(media.captured_at, media.created_at) AS performed_at,
                       media.uploader_id AS performed_by_user_id,
                       'video'::text AS confirmation_source,
                       media.created_at AS created_at,
                       1 AS evidence_priority
                FROM cleaning_task_media media
                WHERE media.task_id::text = t.id::text
                  AND media.type = 'lockbox_video'
                  AND COALESCE(TRIM(media.url), '') <> ''
                  AND NOT (
                    lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean'
                    AND lower(COALESCE(t.inspection_scope, 'inspect_and_hang')) = 'password_only'
                  )
                  AND ($4::boolean OR media.uploader_id::text = $3::text)
                UNION ALL
                SELECT event.occurred_at AS performed_at,
                       event.caused_by_user_id AS performed_by_user_id,
                       'manual'::text AS confirmation_source,
                       event.occurred_at AS created_at,
                       2 AS evidence_priority
                FROM work_task_events event
                WHERE event.task_id = ('cleaning_task:' || t.id::text)
                  AND lower(COALESCE(event.payload#>>'{patch,status}', '')) = 'keys_hung'
                  AND COALESCE(event.payload#>'{arrangement_revision,reasons}', '[]'::jsonb) ? 'keys_hung_confirmed'
                  AND ($4::boolean OR event.caused_by_user_id::text = $3::text)
              ) evidence
              LEFT JOIN users evidence_actor
                ON evidence_actor.id::text = evidence.performed_by_user_id::text
              WHERE evidence.performed_by_user_id IS NOT NULL
                AND (
                  lower(COALESCE(t.inspection_mode, '')) NOT IN ('same_day', 'deferred')
                  OR (evidence.performed_at AT TIME ZONE 'Australia/Melbourne')::date BETWEEN $1::date AND $2::date
                  OR (evidence.confirmation_source = 'video' AND ${checkoutHandoverScheduledQueryDate('t')})
                )
              ORDER BY
                CASE evidence.confirmation_source WHEN 'video' THEN 0 ELSE 1 END,
                evidence.evidence_priority,
                evidence.performed_at DESC NULLS LAST,
                evidence.created_at DESC
              LIMIT 1
            ) executor_record ON TRUE
            LEFT JOIN LATERAL (
              SELECT event.occurred_at, event.caused_by_user_id
              FROM work_task_events event
              WHERE event.task_id = ('cleaning_task:' || t.id::text)
                AND lower(COALESCE(event.payload#>>'{patch,status}', '')) IN ('cancelled', 'canceled')
              ORDER BY event.occurred_at DESC, event.sequence_no DESC
              LIMIT 1
            ) cancelled_record ON TRUE
            WHERE (
                COALESCE(candidate_cancellation.is_deleted, false) = false
                OR (
                  -- A current row alone cannot undo a tombstone. Require an explicit,
                  -- later management reopen of this same task; retain cancellation history.
                  t.execution_state = 'active'
                  AND lower(COALESCE(t.status, '')) IN (
                    'todo', 'pending', 'unassigned', 'assigned', 'in_progress', 'cleaning',
                    'to_complete', 'to_inspect', 'cleaned', 'restock_pending', 'to_hang_keys',
                    'restocked', 'inspected', 'ready', 'completed', 'done', 'keys_hung'
                  )
                  AND EXISTS (
                    SELECT 1
                    FROM work_task_events reopened
                    WHERE reopened.task_id = ('cleaning_task:' || t.id::text)
                      AND reopened.source_type = 'cleaning_tasks'
                      AND reopened.event_type IN ('TASK_UPDATED', 'TASK_ASSIGNMENT_CHANGED')
                      AND (reopened.occurred_at, reopened.sequence_no)
                        > (candidate_cancellation.occurred_at, candidate_cancellation.sequence_no)
                      AND reopened.sequence_no > candidate_cancellation.latest_cancellation_sequence_no
                      AND reopened.payload#>>'{patch,execution_state}' = 'active'
                      AND lower(COALESCE(reopened.payload#>>'{patch,status}', '')) IN (
                        'todo', 'pending', 'unassigned', 'assigned', 'in_progress', 'cleaning',
                        'to_complete', 'to_inspect', 'cleaned', 'restock_pending', 'to_hang_keys',
                        'restocked', 'inspected', 'keys_hung'
                      )
                      AND lower(COALESCE(reopened.payload#>>'{patch,lifecycle_state}', ''))
                        NOT IN ('deleted', 'removed', 'tombstone', 'cancelled', 'canceled', 'superseded')
                      AND reopened.payload#>'{arrangement_revision,reasons}' @> '["management_reopened"]'::jsonb
                      AND reopened.payload#>>'{arrangement_revision,version}' = 'mz031-v1'
                      AND lower(COALESCE(reopened.payload#>>'{arrangement_revision,before,status}', '')) IN ('cancelled', 'canceled')
                      AND reopened.payload#>>'{arrangement_revision,after,status}' = reopened.payload#>>'{patch,status}'
                  )
                )
              )
              AND (
                lower(COALESCE(t.execution_state, '')) <> 'superseded'
                OR candidate_id.historical_evidence = true
              )
          ),
          latest_media_raw AS (
            SELECT DISTINCT ON (m.task_id::text, m.type)
              m.task_id::text AS task_id,
              m.type,
              m.url,
              m.captured_at,
              m.uploader_id
            FROM cleaning_task_media m
            JOIN candidate_tasks ct ON ct.id::text = m.task_id::text
            WHERE m.type IN ('key_photo', 'lockbox_video', 'consumable_living_room_photo')
              AND (
                $4::boolean
                OR m.uploader_id::text = $3::text
                OR (
                  m.type = 'key_photo'
                  AND $3::text IN (
                    COALESCE(ct.cleaner_id::text, ''),
                    COALESCE(ct.inspector_id::text, ''),
                    COALESCE(ct.assignee_id::text, ''),
                    COALESCE(ct.cleaner_record_actor_user_id::text, ''),
                    COALESCE(ct.inspector_record_actor_user_id::text, ''),
                    COALESCE(ct.executor_record_actor_user_id::text, '')
                  )
                )
              )
            ORDER BY m.task_id::text, m.type,
                     CASE
                       WHEN m.type = 'lockbox_video'
                         AND lower(COALESCE(ct.task_type, '')) = 'checkin_clean'
                         AND lower(COALESCE(ct.inspection_scope, 'inspect_and_hang')) = 'password_only'
                       THEN m.created_at
                     END DESC NULLS LAST,
                     m.captured_at DESC NULLS LAST, m.created_at DESC, m.id DESC
          ),
          latest_media AS (
            SELECT
              task_id,
              MAX(url) FILTER (WHERE type = 'key_photo') AS key_photo_url,
              MAX(url) FILTER (WHERE type = 'lockbox_video') AS lockbox_video_url,
              MAX(url) FILTER (WHERE type = 'consumable_living_room_photo') AS living_room_photo_url,
              MAX(captured_at) FILTER (WHERE type = 'lockbox_video') AS lockbox_record_at,
              MAX(uploader_id::text) FILTER (WHERE type = 'lockbox_video') AS lockbox_record_actor_user_id
            FROM latest_media_raw
            GROUP BY task_id
          ),
          latest_lockbox_audit AS (
            SELECT DISTINCT ON (audit.source_id::text)
              audit.source_id::text AS task_id,
              audit.performed_as_action,
              audit.performed_at,
              audit.status_before,
              audit.status_after,
              audit.metadata
            FROM work_task_action_audits audit
            JOIN candidate_tasks candidate ON candidate.id::text = audit.source_id::text
            WHERE audit.source_type = 'cleaning_tasks'
              AND audit.performed_as_action = 'upload_access_video'
            ORDER BY audit.source_id::text, audit.performed_at DESC, audit.created_at DESC
          ),
          latest_formal_inspection_submission AS (
            SELECT submitted.task_id, MAX(submitted.submitted_at) AS submitted_at
            FROM (
              SELECT audit.source_id::text AS task_id, audit.performed_at AS submitted_at
              FROM work_task_action_audits audit
              JOIN candidate_tasks candidate ON candidate.id::text = audit.source_id::text
              WHERE audit.source_type = 'cleaning_tasks'
                AND ${inspectionSubmissionAuditWhereSql('audit')}
                AND lower(COALESCE(audit.metadata->>'inspection_submission_complete', '')) = 'true'
              ${includeInspectionReceipts ? `UNION ALL
              SELECT receipt.scope_id::text AS task_id, COALESCE(receipt.updated_at, receipt.created_at) AS submitted_at
              FROM app_submit_receipts receipt
              JOIN candidate_tasks candidate ON candidate.id::text = receipt.scope_id::text
              WHERE receipt.scope_type = 'cleaning_task_inspection_photos'
                AND receipt.step_key = 'save_inspection_photos'` : ''}
            ) submitted
            GROUP BY submitted.task_id
          )
          SELECT
            t.id,
            t.order_id,
            t.order_keys_required,
            t.nights_override,
            t.property_id,
            t.property_code,
            t.property_region,
            t.property_address,
            t.property_unit_type,
            t.property_access_guide_link,
            t.property_wifi_ssid,
            t.property_wifi_password,
            t.property_router_location,
            t.task_type,
            t.linked_checkout_task_id,
            t.task_date,
            t.status,
            t.execution_state,
            t.historical_evidence,
            t.assignee_id,
            t.cleaner_id,
            t.inspector_id,
            t.inspection_mode,
            t.inspection_scope,
            t.inspection_due_date,
            t.assignee_name,
            t.cleaner_name,
            t.inspector_name,
            t.checkout_time,
            t.checkin_time,
            t.old_code,
            t.new_code,
            t.old_code_authority_status,
            t.new_code_authority_status,
            t.old_code_source_task_id,
            t.old_code_source_order_id,
            t.old_code_source_field,
            t.guest_special_request,
            t.note,
            t.keys_required,
            t.checked_out_at,
            t.order_checkin,
            t.order_checkout,
            t.order_note,
            t.order_nights,
            lm.key_photo_url,
            lm.lockbox_video_url,
            lm.living_room_photo_url,
            lockbox_audit.performed_as_action AS lockbox_audit_action,
            lockbox_audit.performed_at AS lockbox_audit_performed_at,
            lockbox_audit.status_before AS lockbox_audit_status_before,
            lockbox_audit.status_after AS lockbox_audit_status_after,
            lockbox_audit.metadata AS lockbox_audit_metadata,
            formal_inspection.submitted_at AS formal_inspection_submitted_at,
            EXISTS (
              SELECT 1
              FROM cleaning_task_media current_media
              WHERE current_media.task_id::text = t.id::text
                AND current_media.type = 'lockbox_video'
                AND COALESCE(TRIM(current_media.url), '') <> ''
            ) AS has_current_lockbox_video,
            EXISTS (
              SELECT 1
              FROM work_task_events current_event
              WHERE current_event.task_id = ('cleaning_task:' || t.id::text)
                AND lower(COALESCE(current_event.payload#>>'{patch,status}', '')) = 'keys_hung'
                AND COALESCE(current_event.payload#>'{arrangement_revision,reasons}', '[]'::jsonb) ? 'keys_hung_confirmed'
            ) AS has_current_manual_key_handover,
            (
              SELECT MAX(current_event.occurred_at)
              FROM work_task_events current_event
              WHERE current_event.task_id = ('cleaning_task:' || t.id::text)
                AND lower(COALESCE(current_event.payload#>>'{patch,status}', '')) = 'keys_hung'
                AND COALESCE(current_event.payload#>'{arrangement_revision,reasons}', '[]'::jsonb) ? 'keys_hung_confirmed'
            ) AS current_manual_key_handover_at,
            t.executor_record_at AS lockbox_record_at,
            t.executor_record_actor_user_id AS lockbox_record_actor_user_id,
            t.executor_record_actor_name AS lockbox_record_actor_name,
            t.executor_record_confirmation_source,
            t.sort_index_cleaner,
            t.sort_index_inspector,
            t.cleaner_record_at,
            t.cleaner_record_date,
            t.cleaner_record_actor_user_id,
            t.cleaner_record_actor_name,
            t.has_cleaner_completion_evidence,
            t.inspector_record_at,
            t.inspector_record_submission_complete,
            t.inspector_record_date,
            t.inspector_record_actor_user_id,
            t.cancelled_record_at,
            t.cancelled_record_actor_user_id,
            t.updated_at
          FROM candidate_tasks t
          LEFT JOIN latest_media lm ON lm.task_id = t.id::text
          LEFT JOIN latest_lockbox_audit lockbox_audit ON lockbox_audit.task_id = t.id::text
          LEFT JOIN latest_formal_inspection_submission formal_inspection ON formal_inspection.task_id = t.id::text
          ORDER BY t.task_date ASC, t.property_code NULLS LAST, t.id`
        let r: any
        try {
          r = await pgPool.query(candidateSql(true), [dateFrom, dateTo, userId, allowAllCleaningTasks])
        } catch (error: any) {
          // Older isolated/dev databases may predate the receipt migration.
          // Keep their read-only task list available from valid action audits;
          // any other missing relation still fails on the exact retry below.
          if (String(error?.code || '') !== '42P01') throw error
          r = await pgPool.query(candidateSql(false), [dateFrom, dateTo, userId, allowAllCleaningTasks])
        }
        markCleaningPoolStep('candidate_query')
        const cleaningRows = r?.rows || []
        const cleaningRowById = new Map<string, any>(cleaningRows.map((row: any) => [String(row.id || ''), row]))
        const arrangementPropertyIds = Array.from(new Set(
          cleaningRows.map((row: any) => String(row.property_id || '').trim()).filter(Boolean),
        ))
        const arrangementRowsResult = arrangementPropertyIds.length
          ? await pgPool.query(
            `WITH normalized_arrangement_tasks AS MATERIALIZED (
               SELECT
                 t.id::text AS id,
                 COALESCE(property_by_id.id::text, property_by_code.id::text, t.property_id::text) AS property_id,
                 COALESCE(t.task_type, t.type, '') AS task_type,
                 t.type,
                 COALESCE(t.task_date, t.date)::date AS task_day,
                 t.status,
                 t.execution_state,
                 t.inspection_mode,
                 t.inspection_scope,
                 t.inspection_due_date::date AS inspection_due_date,
                 t.inspection_replaced_by_checkin_task_id::text AS inspection_replaced_by_checkin_task_id,
                 t.linked_checkout_task_id::text AS linked_checkout_task_id,
                 t.order_id::text AS order_id,
                 task_order.status::text AS order_status,
                 task_order.checkin::text AS order_checkin,
                 task_order.checkout::text AS order_checkout,
                 t.checkin_time,
                 t.inspector_id::text AS inspector_id,
                 t.assignee_id::text AS assignee_id
               FROM cleaning_tasks t
               LEFT JOIN properties property_by_id ON property_by_id.id::text = t.property_id::text
               LEFT JOIN properties property_by_code ON upper(property_by_code.code) = upper(t.property_id::text)
               LEFT JOIN orders task_order ON task_order.id::text = t.order_id::text
               WHERE lower(COALESCE(t.task_type, t.type, '')) IN ('checkout_clean', 'checkout_cleaning', 'checkin_clean')
                 AND COALESCE(property_by_id.id::text, property_by_code.id::text, t.property_id::text) = ANY($1::text[])
                 AND ${activeCleaningTaskWhereSql('t')}
                 AND ${validCleaningTaskOrderWhereSql('t', 'task_order')}
             ), deferred_arrangement_tasks AS MATERIALIZED (
               SELECT *
               FROM normalized_arrangement_tasks
               WHERE lower(task_type) IN ('checkout_clean', 'checkout_cleaning')
                 AND lower(COALESCE(inspection_mode, '')) = 'deferred'
                 AND inspection_due_date IS NOT NULL
                 AND lower(COALESCE(status, '')) NOT IN ('inspected', 'done', 'completed', 'ready', 'keys_hung', 'cancelled', 'canceled')
             ), arrangement_tasks AS (
               SELECT * FROM deferred_arrangement_tasks
               UNION ALL
               SELECT checkin.*
               FROM normalized_arrangement_tasks checkin
               WHERE lower(checkin.task_type) = 'checkin_clean'
                 AND lower(COALESCE(checkin.inspection_scope, 'inspect_and_hang')) <> 'password_only'
                 AND EXISTS (
                   SELECT 1
                   FROM deferred_arrangement_tasks deferred
                   WHERE checkin.task_day BETWEEN deferred.task_day AND deferred.inspection_due_date
                     AND checkin.property_id = deferred.property_id
                 )
             )
             SELECT
               id,
               property_id,
               task_type,
               type,
               task_day::text AS task_date,
               status,
               execution_state,
               inspection_mode,
               inspection_scope,
               inspection_due_date::text AS inspection_due_date,
               inspection_replaced_by_checkin_task_id,
               linked_checkout_task_id,
               order_id,
               order_status,
               order_checkin,
               order_checkout,
               checkin_time,
               inspector_id,
               assignee_id
             FROM arrangement_tasks
             ORDER BY task_day, id`,
            [arrangementPropertyIds],
          )
          : { rows: [] }
        markCleaningPoolStep('arrangements')
        const deferredInspectionArrangements = buildDeferredInspectionCheckinArrangements(arrangementRowsResult?.rows || [])
        const arrangementRowById = new Map<string, any>(
          (arrangementRowsResult?.rows || []).map((row: any) => [String(row.id || ''), row]),
        )
        const arrangementsByTaskId = indexDeferredInspectionCheckinArrangements(deferredInspectionArrangements)
        const cleaningGuideLinks = await resolvePropertyPublicGuideLinks(
          cleaningRows.map((row: any) => ({
            propertyId: String(row.property_id || '').trim(),
            fallbackLink: row.property_access_guide_link,
          })),
        )
        markCleaningPoolStep('guide_links')
        const taskIds = Array.from(new Set(cleaningRows.map((x: any) => String(x.id || '')).filter(Boolean)))
        const managerRecordEvidenceByTaskId = new Map<string, Array<{ roleKind: 'cleaner' | 'inspector' | 'executor'; performedAt: string; recordDate: string | null; actorUserId: string; actorName: string | null }>>()
        if (managerCanSeeAllCleaningTaskPool && taskIds.length) {
          const evidenceResult = await pgPool.query(
            `WITH raw_evidence AS (
               SELECT
                 audit.source_id::text AS task_id,
                 CASE audit.performed_as_action
                   WHEN 'complete_cleaning' THEN 'cleaner'
                   WHEN 'fill_supplies' THEN 'cleaner'
                   WHEN 'submit_inspection' THEN 'inspector'
                   ELSE NULL
                 END AS role_kind,
                 audit.performed_at,
                 ${cleaningAuditBusinessDateSql('audit')} AS record_date,
                 COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text AS actor_user_id,
                 COALESCE(
                   NULLIF(TRIM(audit.performed_by_name), ''),
                   audit_actor.username,
                   audit_actor.email,
                   audit_actor.id::text
                 ) AS actor_name
               FROM work_task_action_audits audit
               LEFT JOIN users audit_actor
                 ON audit_actor.id::text = COALESCE(audit.performed_by_user_id, audit.actor_user_id)::text
               WHERE audit.source_type = 'cleaning_tasks'
                 AND audit.source_id::text = ANY($3::text[])
                 AND (
                   ${cleaningCompletionAuditWhereSql('audit')}
                   OR ${inspectionSubmissionAuditWhereSql('audit')}
                 )
               UNION ALL
               SELECT
                 media.task_id::text AS task_id,
                 'executor' AS role_kind,
                 COALESCE(media.captured_at, media.created_at) AS performed_at,
                 ((COALESCE(media.captured_at, media.created_at) AT TIME ZONE 'Australia/Melbourne')::date) AS record_date,
                 media.uploader_id::text AS actor_user_id,
                 COALESCE(media_actor.username, media_actor.email, media_actor.id::text) AS actor_name
               FROM cleaning_task_media media
               LEFT JOIN users media_actor ON media_actor.id::text = media.uploader_id::text
               WHERE media.task_id::text = ANY($3::text[])
                 AND media.type = 'lockbox_video'
                 AND COALESCE(TRIM(media.url), '') <> ''
               UNION ALL
               SELECT
                 substring(event.task_id FROM length('cleaning_task:') + 1) AS task_id,
                 CASE
                   WHEN lower(COALESCE(task.task_type, task.type, '')) = 'checkin_clean'
                     AND lower(COALESCE(task.inspection_scope, 'inspect_and_hang')) = 'password_only'
                   THEN 'executor'
                   ELSE 'inspector'
                 END AS role_kind,
                 event.occurred_at AS performed_at,
                 ((event.occurred_at AT TIME ZONE 'Australia/Melbourne')::date) AS record_date,
                 event.caused_by_user_id::text AS actor_user_id,
                 COALESCE(event_actor.username, event_actor.email, event_actor.id::text) AS actor_name
               FROM work_task_events event
               JOIN cleaning_tasks task
                 ON task.id::text = substring(event.task_id FROM length('cleaning_task:') + 1)
               LEFT JOIN users event_actor ON event_actor.id::text = event.caused_by_user_id::text
               WHERE left(event.task_id, length('cleaning_task:')) = 'cleaning_task:'
                 AND substring(event.task_id FROM length('cleaning_task:') + 1) = ANY($3::text[])
                 AND lower(COALESCE(event.payload#>>'{patch,status}', '')) = 'keys_hung'
                 AND COALESCE(event.payload#>'{arrangement_revision,reasons}', '[]'::jsonb) ? 'keys_hung_confirmed'
             )
             SELECT DISTINCT ON (task_id, role_kind, actor_user_id)
               task_id, role_kind, performed_at, record_date::text AS record_date, actor_user_id, actor_name
             FROM raw_evidence evidence
             WHERE role_kind IS NOT NULL
               AND COALESCE(actor_user_id, '') <> ''
               AND (
                 record_date BETWEEN $1::date AND $2::date
                 OR (role_kind = 'executor' AND EXISTS (
                   SELECT 1 FROM cleaning_tasks evidence_task
                   WHERE evidence_task.id::text = evidence.task_id
                     AND ${checkoutHandoverScheduledQueryDate('evidence_task')}
                 ))
               )
             ORDER BY task_id, role_kind, actor_user_id, performed_at DESC`,
            [dateFrom, dateTo, taskIds],
          )
          for (const evidence of evidenceResult?.rows || []) {
            const taskId = String(evidence.task_id || '').trim()
            const roleKind = String(evidence.role_kind || '').trim() as 'cleaner' | 'inspector' | 'executor'
            const performedAt = evidence.performed_at ? String(evidence.performed_at) : ''
            const recordDate = dayOnly(evidence.record_date)
            const actorUserId = String(evidence.actor_user_id || '').trim()
            const actorName = String(evidence.actor_name || '').trim() || null
            if (!taskId || !performedAt || !actorUserId || !['cleaner', 'inspector', 'executor'].includes(roleKind)) continue
            const existing = managerRecordEvidenceByTaskId.get(taskId) || []
            existing.push({ roleKind, performedAt, recordDate, actorUserId, actorName })
            managerRecordEvidenceByTaskId.set(taskId, existing)
          }
        }
        markCleaningPoolStep('record_evidence')
        const cleaningSubmissionReadyByTaskId = new Map<string, boolean>()
        if (taskIds.length) {
          const submissionRows = await pgPool.query(
            `SELECT t.id::text AS id,
                    CASE
                      WHEN lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean' THEN true
                      ELSE EXISTS (
                      SELECT 1
                      FROM cleaning_consumable_usages u
                      WHERE u.task_id::text = t.id::text
                    )
                    AND EXISTS (
                      SELECT 1
                      FROM cleaning_task_media m
                      WHERE m.task_id::text = t.id::text
                        AND m.type = 'consumable_living_room_photo'
                        AND COALESCE(TRIM(m.url), '') <> ''
                    )
                    END AS cleaning_submission_ready
               FROM cleaning_tasks t
              WHERE t.id::text = ANY($1::text[])`,
            [taskIds],
          )
          for (const row of submissionRows?.rows || []) {
            cleaningSubmissionReadyByTaskId.set(String(row.id || ''), row.cleaning_submission_ready === true)
          }
        }
        markCleaningPoolStep('submission_ready')
        const manualParticipantsByCleaningRef = await loadManualWorkTaskParticipantsByRef(
          taskIds.map((sourceId) => ({ source_type: 'cleaning_tasks', source_id: sourceId })),
        )
        markCleaningPoolStep('manual_participants')
        const manualActionsForTask = (taskId: any) => {
          const rows = manualParticipantsByCleaningRef.get(`cleaning_tasks:${String(taskId || '').trim()}`) || []
          const actions = new Set<string>()
          for (const row of rows) {
            if (String(row.user_id || '').trim() !== userId) continue
            const actionIds = normalizeParticipantActionIds(row.action_ids)
            for (const actionId of actionIds) actions.add(actionId)
          }
          return {
            has: (actionId: WorkTaskActionId) => actions.has('*') || actions.has(actionId),
          }
        }
        const supersededByReplacementId = new Map<string, any[]>()
        if (taskIds.length) {
          const sr = await pgPool.query(
            `SELECT
               id::text AS id,
               superseded_by::text AS superseded_by,
               property_id::text AS property_id,
               task_type,
               COALESCE(task_date, date)::text AS task_date,
               checkout_time,
               checkin_time,
               keys_required,
               nights_override,
               guest_special_request,
               old_code,
               new_code
             FROM cleaning_tasks
             WHERE execution_state = 'superseded'
               AND superseded_by::text = ANY($1::text[])
             ORDER BY superseded_at DESC NULLS LAST, updated_at DESC NULLS LAST, id`,
            [taskIds],
          )
          for (const row of sr?.rows || []) {
            const replacementId = String(row.superseded_by || '').trim()
            if (!replacementId) continue
            const list = supersededByReplacementId.get(replacementId) || []
            list.push(row)
            supersededByReplacementId.set(replacementId, list)
          }
        }
        markCleaningPoolStep('superseded')
        const guestLuggageByTaskKey = new Map<string, any>()
        const guestLuggagePropertyIds = Array.from(
          new Set(cleaningRows.map((x: any) => String(x.property_id || '').trim()).filter(Boolean)),
        )
        if (guestLuggagePropertyIds.length) {
          await ensureGuestLuggageTables()
          markCleaningPoolStep('guest_luggage_schema')
          const luggageRows = await pgPool.query(
            `SELECT id, property_id::text AS property_id, task_date::text AS task_date, note, photo_urls, version,
                    created_by, updated_by, created_at::text AS created_at, updated_at::text AS updated_at
             FROM guest_luggage_notices
             WHERE property_id::text = ANY($1::text[])
               AND task_date::date BETWEEN $2::date AND $3::date`,
            [guestLuggagePropertyIds, dateFrom, dateTo],
          )
          markCleaningPoolStep('guest_luggage_rows')
          const luggageDetails = await loadGuestLuggageNoticesForWorkTasks(luggageRows?.rows || [], userId)
          markCleaningPoolStep('guest_luggage_details')
          for (const detail of luggageDetails) {
            if (!detail) continue
            guestLuggageByTaskKey.set(`${detail.property_id}|${detail.task_date}`, detail)
          }
        }
        const restockByTaskId = new Map<string, any[]>()
        const consumableItemIdsByTaskId = new Map<string, Set<string>>()
        const carryForwardRestockByProperty = new Map<string, any[]>()
        const carryForwardRestockPropertyIds = Array.from(new Set(cleaningRows
          .filter((row: any) => {
            if (cleaningType(row.task_type) !== 'checkout') return false
            const propId = String(row.property_id || '').trim()
            if (!propId) return false
            if (allowAllCleaningTasks) return true
            const effectiveCleanerId = String(row.cleaner_id || row.assignee_id || '').trim()
            if (effectiveCleanerId && effectiveCleanerId === userId) return true
            const manualActions = manualActionsForTask(row.id)
            return manualActions.has('fill_supplies') || manualActions.has('complete_cleaning') || manualActions.has('upload_key_photo')
          })
          .map((row: any) => String(row.property_id || '').trim())
          .filter(Boolean)))
        if (taskIds.length) {
          const rr = await pgPool.query(
            `SELECT task_id::text AS task_id, item_id::text AS item_id, COALESCE(item_label,'') AS item_label, qty, note, photo_url, COALESCE(status,'') AS status
             FROM cleaning_consumable_usages
             WHERE task_id::text = ANY($1::text[])
               AND (COALESCE(status,'') = 'low' OR need_restock = true)
             ORDER BY created_at ASC`,
            [taskIds],
          )
          markCleaningPoolStep('restock_usage')
          for (const x of rr?.rows || []) {
            const k = String(x.task_id || '')
            const arr = restockByTaskId.get(k) || []
            arr.push({
              item_id: String(x.item_id || ''),
              label: String(x.item_label || x.item_id || ''),
              qty: x.qty == null ? null : Number(x.qty),
              note: x.note == null ? null : String(x.note || ''),
              photo_url: x.photo_url == null ? null : String(x.photo_url || ''),
              status: String(x.status || ''),
            })
            restockByTaskId.set(k, arr)
          }
          const submittedConsumables = await pgPool.query(
            `SELECT task_id::text AS task_id, item_id::text AS item_id
             FROM cleaning_consumable_usages
             WHERE task_id::text = ANY($1::text[])`,
            [taskIds],
          )
          markCleaningPoolStep('consumable_ids')
          for (const row of submittedConsumables?.rows || []) {
            const taskId = String(row.task_id || '').trim()
            const itemId = String(row.item_id || '').trim()
            if (!taskId || !itemId) continue
            const itemIds = consumableItemIdsByTaskId.get(taskId) || new Set<string>()
            itemIds.add(itemId)
            consumableItemIdsByTaskId.set(taskId, itemIds)
          }
        }
        if (carryForwardRestockPropertyIds.length) {
          const followupRows = await pgPool.query(
            `WITH source_tasks AS MATERIALIZED (
               SELECT
                 t.id::text AS source_task_id,
                 t.property_id::text AS property_id,
                 COALESCE(t.task_date, t.date)::date AS source_task_date
               FROM cleaning_tasks t
               WHERE t.property_id::text = ANY($1::text[])
                 AND COALESCE(t.task_date, t.date)::date BETWEEN ($2::date - ($3::int * INTERVAL '1 day')) AND $2::date
                 AND ${activeCleaningTaskWhereSql('t')}
             )
             SELECT st.source_task_id,
                    st.property_id,
                    st.source_task_date::text AS source_task_date,
                    m.type,
                    m.note,
                    m.created_at
             FROM source_tasks st
             JOIN cleaning_task_media m ON m.task_id::text = st.source_task_id
             WHERE m.type LIKE 'restock_proof:%'
             ORDER BY st.source_task_date DESC, m.created_at DESC`,
            [carryForwardRestockPropertyIds, dateTo, WORK_TASKS_CARRY_FORWARD_RESTOCK_LOOKBACK_DAYS],
          )
          markCleaningPoolStep('carry_forward')
          const seenCarryForward = new Set<string>()
          for (const row of followupRows?.rows || []) {
            const propertyId = String(row.property_id || '').trim()
            const sourceTaskId = String(row.source_task_id || '').trim()
            const sourceTaskDate = String(row.source_task_date || '').slice(0, 10)
            const type = String(row.type || '').trim()
            const itemId = type.includes(':') ? type.split(':').slice(1).join(':').trim() : ''
            if (!propertyId || !sourceTaskId || !sourceTaskDate || !itemId) continue
            let meta: any = null
            try {
              const raw = String(row.note || '').trim()
              meta = raw && (raw.startsWith('{') || raw.startsWith('[')) ? JSON.parse(raw) : null
            } catch {}
            if (String(meta?.status || '').trim() !== 'carry_forward') continue
            const carryKey = `${propertyId}:${itemId}`
            if (seenCarryForward.has(carryKey)) continue
            seenCarryForward.add(carryKey)
            const list = carryForwardRestockByProperty.get(propertyId) || []
            list.push({
              item_id: itemId,
              label: String(meta?.label || itemId).trim() || itemId,
              qty: meta?.qty == null ? null : Number(meta.qty),
              note: meta?.note == null ? null : String(meta.note || '').trim() || null,
              photo_url: null,
              status: 'carry_forward',
              source_task_id: sourceTaskId,
              source_task_date: sourceTaskDate,
            })
            carryForwardRestockByProperty.set(propertyId, list)
          }
        }
        const completionAreasByTaskId = new Map<string, Set<string>>()
        const completionPhotoExceptionByTaskId = new Map<string, any>()
        if (taskIds.length) {
          const cr = await pgPool.query(
            `SELECT task_id::text AS task_id, type
             FROM cleaning_task_media
             WHERE task_id::text = ANY($1::text[])
               AND type LIKE 'completion_%'`,
            [taskIds],
          )
          markCleaningPoolStep('completion_media')
          for (const x of cr?.rows || []) {
            const tid = String(x.task_id || '').trim()
            if (!tid) continue
            const type = String(x.type || '')
            const area = type.startsWith('completion_') ? type.slice('completion_'.length) : type
            if (!area) continue
            const set = completionAreasByTaskId.get(tid) || new Set<string>()
            set.add(area)
            completionAreasByTaskId.set(tid, set)
          }
          try {
            const er = await pgPool.query(
              `SELECT DISTINCT ON (source_id::text) source_id::text AS task_id, metadata
               FROM work_task_action_audits
               WHERE source_type='cleaning_tasks'
                 AND source_id::text = ANY($1::text[])
                 AND performed_as_action='complete_cleaning'
                 AND metadata ? 'completion_photo_exception'
               ORDER BY source_id::text, performed_at DESC, created_at DESC`,
              [taskIds],
            )
            markCleaningPoolStep('completion_exceptions')
            for (const row of er?.rows || []) {
              const taskId = String(row.task_id || '').trim()
              if (taskId && row.metadata?.completion_photo_exception) {
                completionPhotoExceptionByTaskId.set(taskId, row.metadata.completion_photo_exception)
              }
            }
          } catch (error: any) {
            if (String(error?.code || '') !== '42P01') throw error
          }
        }
        const cleanerGroups = new Map<string, any[]>()
        const executorGroups = new Map<string, any[]>()
        const inspectorGroups = new Map<string, any[]>()
        const keyHandoverForRow = (row: any) => projectCleaningKeyHandover({
          taskId: row.id,
          status: row.status,
          executionState: row.execution_state,
          // The completed fact is visible with the task status, while the URL
          // itself remains filtered by the caller's existing media permission.
          lockboxVideoUrl: row.has_current_lockbox_video === true ? 'recorded' : '',
          latestUploadAudit: row.lockbox_audit_action
            ? {
                performed_as_action: row.lockbox_audit_action,
                performed_at: row.lockbox_audit_performed_at,
                status_before: row.lockbox_audit_status_before,
                status_after: row.lockbox_audit_status_after,
                metadata: row.lockbox_audit_metadata,
              }
            : null,
          formalInspectionSubmittedAt: row.formal_inspection_submitted_at,
          // The fact and timestamp belong to the task, not to the viewer who
          // happened to perform the confirmation. Actor identity stays in the
          // separately permission-filtered work-record projection.
          manualConfirmedAt: row.current_manual_key_handover_at || null,
        })
        const canonicalTurnoverPairs = canonicalCleaningTurnoverPairs(cleaningRows)
        type SameDayTurnoverState = {
          hasCheckout: boolean
          hasCheckin: boolean
          checkoutCleanerIds: Set<string>
          keysHung: boolean
          keyPhotoUrl: string | null
          lockboxVideoUrl: string | null
          businessIdentity: string
          sourceRows: any[]
          keyHandover: ReturnType<typeof projectCleaningKeyHandover>
        }
        const sameDayTurnoverStateBySourceId = new Map<string, SameDayTurnoverState>()
        for (const pair of canonicalTurnoverPairs) {
          const pairRows = [pair.checkout, pair.checkin]
          const state: SameDayTurnoverState = {
            hasCheckout: false,
            hasCheckin: false,
            checkoutCleanerIds: new Set<string>(),
            keysHung: false,
            keyPhotoUrl: null,
            lockboxVideoUrl: null,
            businessIdentity: pair.business_identity,
            sourceRows: pairRows,
            keyHandover: mergeCleaningKeyHandoverProjections(
              pairRows.map((row) => ({ key_handover: keyHandoverForRow(row) })),
              pair.source_ids,
            ),
          }
          for (const row of pairRows) {
            const taskKind = cleaningType(row.task_type)
            if (taskKind === 'checkout') {
              state.hasCheckout = true
              const checkoutCleanerId = String(row.cleaner_id || row.assignee_id || '').trim()
              if (checkoutCleanerId) state.checkoutCleanerIds.add(checkoutCleanerId)
            }
            if (taskKind === 'checkin') state.hasCheckin = true
            const keyHandover = keyHandoverForRow(row)
            const raw = String(row.status ?? '').trim().toLowerCase()
            const keyPhotoUrl = String(row.key_photo_url || '').trim()
            const lockboxVideoUrl = String(row.lockbox_video_url || '').trim()
            if (raw === 'keys_hung' || keyHandover?.state === 'completed') state.keysHung = true
            if (!state.keyPhotoUrl && keyPhotoUrl) state.keyPhotoUrl = keyPhotoUrl
            if (!state.lockboxVideoUrl && lockboxVideoUrl) state.lockboxVideoUrl = lockboxVideoUrl
          }
          for (const sourceId of pair.source_ids) sameDayTurnoverStateBySourceId.set(sourceId, state)
        }
        const completedSameDayTurnoverFor = (sourceId: any) => {
          const state = sameDayTurnoverStateBySourceId.get(String(sourceId || '').trim())
          if (!state?.hasCheckout || !state?.hasCheckin || !state.keysHung) return null
          return state
        }
        const sameDayTurnoverFor = (sourceId: any) => {
          const state = sameDayTurnoverStateBySourceId.get(String(sourceId || '').trim())
          if (!state?.hasCheckout || !state?.hasCheckin) return null
          return state
        }
        for (const row of cleaningRows) {
          const taskDate = String(row.task_date || row.date || '').slice(0, 10)
          const propId = row.property_id ? String(row.property_id) : null
          const prop = propId
            ? {
                id: propId,
                code: row.property_code ? String(row.property_code) : '',
                address: row.property_address ? String(row.property_address) : '',
                unit_type: row.property_unit_type ? String(row.property_unit_type) : '',
                region: row.property_region ? String(row.property_region) : null,
                access_guide_link: cleaningGuideLinks.get(String(propId || '').trim()) || null,
                wifi_ssid: row.property_wifi_ssid ? String(row.property_wifi_ssid) : null,
                wifi_password: row.property_wifi_password ? String(row.property_wifi_password) : null,
                router_location: row.property_router_location ? String(row.property_router_location) : null,
              }
            : null

          const raw_status = String(row.status ?? '').trim().toLowerCase()
          const status = mapCleaningTaskStatus(raw_status)
          const cleanerRecordAt = row.cleaner_record_at ? String(row.cleaner_record_at) : null
          const cleanerRecordDate = dayOnly(row.cleaner_record_date)
            || cleaningExecutionBusinessDate({ performedAt: cleanerRecordAt })
          const cleanerRecordActorId = String(row.cleaner_record_actor_user_id || '').trim() || null
          const cleanerRecordActorName = String(row.cleaner_record_actor_name || '').trim() || null
          const inspectorRecordAt = row.inspector_record_at ? String(row.inspector_record_at) : null
          const inspectorRecordDate = dayOnly(row.inspector_record_date)
            || cleaningExecutionBusinessDate({ performedAt: inspectorRecordAt })
          const inspectorRecordActorId = String(row.inspector_record_actor_user_id || '').trim() || null
          const executorRecordAt = row.lockbox_record_at ? String(row.lockbox_record_at) : null
          const executorRecordDate = executorRecordAt ? melbourneDateOnly(executorRecordAt) : null
          const executorRecordActorId = String(row.lockbox_record_actor_user_id || '').trim() || null
          const executorRecordActorName = String(row.lockbox_record_actor_name || '').trim() || null
          const manualKeyHandoverRecord = row.executor_record_confirmation_source === 'manual'
          // Completion is a fact about this exact source task, independent of which
          // authorised participant recorded it. Visibility of the media URL remains
          // separately role-filtered by latest_media_raw.
          const sourceKeyHandoverCompleted = row.has_current_lockbox_video === true
            || row.has_current_manual_key_handover === true
          const cancelledRecordAt = row.cancelled_record_at ? String(row.cancelled_record_at) : null
          const cancelledRecordDate = cancelledRecordAt ? melbourneDateOnly(cancelledRecordAt) : null
          const roleRecordEvidence = (
            roleKind: 'cleaner' | 'inspector' | 'executor',
            fallbackAt: string | null,
            fallbackRecordDate: string | null,
            fallbackActorUserId: string | null,
            fallbackActorName: string | null = null,
          ) => managerCanSeeAllCleaningTaskPool
            ? (managerRecordEvidenceByTaskId.get(String(row.id)) || [])
              .filter((evidence) => evidence.roleKind === roleKind)
              .map((evidence) => ({ performedAt: evidence.performedAt, recordDate: evidence.recordDate, actorUserId: evidence.actorUserId, actorName: evidence.actorName }))
            : (fallbackAt ? [{ performedAt: fallbackAt, recordDate: fallbackRecordDate, actorUserId: fallbackActorUserId, actorName: fallbackActorName }] : [])
          const inspectionMode = effectiveInspectionMode(row)
          const inspectionDueDate = dayOnly(row.inspection_due_date)
          const deferredDate = deferredProjectionDate({
            inspectionMode,
            inspectionDueDate,
            dateFrom,
            dateTo,
            status: raw_status,
          })

          const effectiveCleanerId = row.cleaner_id
            ? String(row.cleaner_id)
            : (isCleaningExecutionTask(row) && row.assignee_id ? String(row.assignee_id) : null)
          const inspectorId = row.inspector_id ? String(row.inspector_id) : null
          const isCheckinTask = String(row.task_type || '').trim().toLowerCase() === 'checkin_clean'
          const completedSameDayTurnover = isCheckinTask ? completedSameDayTurnoverFor(row.id) : null
          const canonicalTurnover = sameDayTurnoverFor(row.id)
          const checkinTurnover = isCheckinTask ? canonicalTurnover : null
          const inspectionScope = checkinTurnover
            ? normalizeTurnoverInspectionScope({ inspectionScope: row.inspection_scope, hasCheckoutCheckinTurnover: true })
            : normalizeInspectionScope(row.inspection_scope)
          const inspectionAssignment = resolveInspectionTaskAssignment({
            task_type: row.task_type,
            inspection_scope: inspectionScope,
            inspector_id: row.inspector_id,
            inspector_name: row.inspector_name,
            assignee_id: row.assignee_id,
            assignee_name: row.assignee_name,
          })
          const isCheckinSiteExecution = isCheckinTask && inspectionScope === 'password_only'
          const effectiveInspectorRecordAt = manualKeyHandoverRecord && !isCheckinSiteExecution
            ? (inspectorRecordAt || executorRecordAt)
            : inspectorRecordAt
          const effectiveInspectorRecordActorId = manualKeyHandoverRecord && !isCheckinSiteExecution
            ? (inspectorRecordActorId || executorRecordActorId)
            : inspectorRecordActorId
          const effectiveInspectorRecordDate = manualKeyHandoverRecord && !isCheckinSiteExecution
            ? (inspectorRecordDate || executorRecordDate)
            : inspectorRecordDate
          const canFallbackInspectorAsExecutor = isCheckinSiteExecution
          const executorId = row.assignee_id
            ? String(row.assignee_id)
            : (canFallbackInspectorAsExecutor && row.inspector_id ? String(row.inspector_id) : null)
          const checkinSiteExecutorId = isCheckinSiteExecution ? executorId : null
          const orderId = row.order_id ? String(row.order_id) : null
          const orderKeysRequired = row.order_keys_required == null ? null : Number(row.order_keys_required)
          const manualActions = manualActionsForTask(row.id)
          const manualCleaningAssigneeId = !allowAllCleaningTasks && (manualActions.has('fill_supplies') || manualActions.has('complete_cleaning') || manualActions.has('upload_key_photo')) ? userId : ''
          const manualInspectionAssigneeId = !allowAllCleaningTasks && manualActions.has('submit_inspection') ? userId : ''
          const manualExecutionAssigneeId = !allowAllCleaningTasks && manualActions.has('upload_access_video') ? userId : ''
          const suppressStandaloneCheckinForCleanerTurnover = !!(
            !allowAllCleaningTasks
            && isCheckinSiteExecution
            && checkinTurnover
            && userId
            && (executorId === userId || manualExecutionAssigneeId === userId)
            && checkinTurnover.checkoutCleanerIds.has(userId)
          )
          const rowInspectionArrangements = arrangementsByTaskId.get(String(row.id || '')) || []
          const ownedDeferredArrangement = rowInspectionArrangements.find((arrangement) => arrangement.deferred_task_id === String(row.id || '')) || null
          const linkedDeferredArrangement = rowInspectionArrangements.find((arrangement) => arrangement.deferred_task_id !== String(row.id || '')) || null
          const displayDeferredArrangement = rowInspectionArrangements.find((arrangement) => arrangement.display_merge_eligible) || null
          const displayCheckinRow = displayDeferredArrangement
            ? (
                cleaningRowById.get(String(displayDeferredArrangement.checkin_task_id || ''))
                || arrangementRowById.get(String(displayDeferredArrangement.checkin_task_id || ''))
              )
            : null
          const displayCheckinAssignment = displayCheckinRow
            ? resolveInspectionTaskAssignment({
                task_type: displayCheckinRow.task_type,
                inspection_scope: displayCheckinRow.inspection_scope,
                inspector_id: displayCheckinRow.inspector_id,
                inspector_name: displayCheckinRow.inspector_name,
                assignee_id: displayCheckinRow.assignee_id,
                assignee_name: displayCheckinRow.assignee_name,
              })
            : null
          const suppressLinkedCheckin = !!linkedDeferredArrangement
            && linkedDeferredArrangement.conflict_reasons.length === 0
            && linkedDeferredArrangement.display_merge_eligible !== true
          const suppressStandaloneCheckin = !!completedSameDayTurnover || suppressStandaloneCheckinForCleanerTurnover || suppressLinkedCheckin
          const deferredArrangement = ownedDeferredArrangement || linkedDeferredArrangement || null
          const managerMergeIsolationKey = unlinkedDeferredInspectionMergeKey({
            sourceId: row.id,
            inspectionMode,
            hasExplicitInspectionRelation: !!ownedDeferredArrangement || !!displayDeferredArrangement,
          })
          const rowBusinessIdentity = displayDeferredArrangement
            ? `deferred_checkin:${displayDeferredArrangement.deferred_task_id}:${displayDeferredArrangement.checkin_task_id}`
            : canonicalTurnover?.businessIdentity
            || cleaningTaskBusinessIdentity({ sourceId: row.id })
          const sourceKeyHandover = keyHandoverForRow(row)
          const inspectionSubmissionPending = inspectionSubmissionPendingAfterKeyHandover(row, sourceKeyHandover)
          const keyHandover = sourceKeyHandover || canonicalTurnover?.keyHandover || null
          const lockboxVideoConfirmsCurrentState = keyHandover?.state === 'completed'
            || completedSameDayTurnover?.keysHung === true

          const base = {
            id: String(row.id),
            __raw_id: String(row.id),
            __date: taskDate,
            __prop_id: propId,
            __assignee_cleaner: effectiveCleanerId,
            __assignee_inspector: displayDeferredArrangement
              ? (displayCheckinAssignment?.userId || null)
              : inspectionAssignment.userId,
            __source_inspector_assignee_id: displayDeferredArrangement
              ? (displayCheckinAssignment?.userId || null)
              : inspectionAssignment.userId,
            __inspection_mode: inspectionMode,
            __inspection_scope: inspectionScope,
            __inspection_due_date: inspectionDueDate,
            __deferred_projection_date: deferredDate,
            __deferred_checkin_arrangement: deferredArrangement,
            __deferred_inspection_display_merge: displayDeferredArrangement,
            __manager_merge_isolation_key: managerMergeIsolationKey,
            __business_identity: rowBusinessIdentity,
            __lockbox_video_confirms_current_state: lockboxVideoConfirmsCurrentState,
            __source_key_handover_completed: sourceKeyHandoverCompleted,
            __source_key_handover: sourceKeyHandover,
            __inspection_submission_pending: inspectionSubmissionPending,
            __source_lockbox_video_url: row.lockbox_video_url || null,
            __canonical_turnover_source_rows: canonicalTurnover?.sourceRows || [],
            key_handover: keyHandover,
            active_source_ids: [String(row.id)],
            superseded_source_ids: (supersededByReplacementId.get(String(row.id)) || []).map((x: any) => String(x.id || '')).filter(Boolean),
            all_related_source_ids: [
              String(row.id),
              ...(supersededByReplacementId.get(String(row.id)) || []).map((x: any) => String(x.id || '')).filter(Boolean),
            ],
            __superseded_sources: supersededByReplacementId.get(String(row.id)) || [],
            order_id: orderId,
            order_keys_required: orderKeysRequired,
            raw_status,
            execution_state: row.execution_state,
            historical_evidence: row.historical_evidence === true,
            task_type: String(row.task_type || ''),
            task_date: taskDate,
            checkout_time: row.checkout_time,
            checkin_time: row.checkin_time,
            old_code: row.old_code,
            new_code: row.new_code,
            password_authority: {
              old_code_status: row.old_code_authority_status || 'needs_review',
              new_code_status: row.new_code_authority_status || 'needs_review',
              old_code_source_task_id: row.old_code_source_task_id || null,
              old_code_source_order_id: row.old_code_source_order_id || null,
              old_code_source_field: row.old_code_source_field || null,
            },
            guest_special_request: row.guest_special_request,
            note: row.note == null ? null : String(row.note || '').trim() || null,
            keys_required: row.keys_required == null ? 1 : Number(row.keys_required),
            keys_required_checkout: cleaningType(row.task_type) === 'checkout' ? clampInt(row.keys_required == null ? 1 : Number(row.keys_required), 1, 2) : null,
            keys_required_checkin: cleaningType(row.task_type) === 'checkin' ? clampInt(row.keys_required == null ? 1 : Number(row.keys_required), 1, 2) : null,
            checked_out_at: row.checked_out_at,
            key_photo_url: row.key_photo_url || completedSameDayTurnover?.keyPhotoUrl || null,
            lockbox_video_url: row.lockbox_video_url || completedSameDayTurnover?.lockboxVideoUrl || null,
            living_room_photo_url: row.living_room_photo_url,
            restock_items: restockByTaskId.get(String(row.id)) || [],
            completion_areas: Array.from(completionAreasByTaskId.get(String(row.id)) || []),
            __completion_photo_exception: completionPhotoExceptionByTaskId.get(String(row.id)) || null,
            nights_override: row.nights_override == null ? null : Number(row.nights_override),
            order_checkin: row.order_checkin,
            order_checkout: row.order_checkout,
            order_note: row.order_note,
            order_nights: row.order_nights == null ? null : Number(row.order_nights),
            assignee_name: row.assignee_name,
            cleaner_name: effectiveCleanerId
              ? (row.cleaner_id ? row.cleaner_name : row.assignee_name)
              : null,
            inspector_name: displayDeferredArrangement
              ? (displayCheckinAssignment?.userName || null)
              : inspectionAssignment.userName,
            sort_index_cleaner: row.sort_index_cleaner,
            sort_index_inspector: row.sort_index_inspector,
            cleaner_record_at: cleanerRecordAt,
            cleaner_record_date: cleanerRecordDate,
            cleaner_record_actor_user_id: cleanerRecordActorId,
            cleaner_record_actor_name: cleanerRecordActorName,
            inspector_record_at: effectiveInspectorRecordAt,
            __formal_inspection_record_at: row.inspector_record_submission_complete === true ? inspectorRecordAt : null,
            inspector_record_date: effectiveInspectorRecordDate,
            inspector_record_actor_user_id: effectiveInspectorRecordActorId,
            executor_record_at: executorRecordAt,
            executor_record_date: executorRecordDate,
            executor_record_actor_user_id: executorRecordActorId,
            cancelled_record_at: cancelledRecordAt,
            cancelled_record_date: cancelledRecordDate,
            cancelled_record_actor_user_id: String(row.cancelled_record_actor_user_id || '').trim() || null,
            guest_luggage: guestLuggageByTaskKey.get(`${String(propId || '')}|${taskDate}`) || null,
            status,
            cleaning_submission_ready: cleaningSubmissionReadyByTaskId.get(String(row.id)) === true,
            consumables_recorded: (consumableItemIdsByTaskId.get(String(row.id))?.size || 0) > 0,
            property: prop,
          }

          if (wantCleaner && isCleaningExecutionTask(row)) {
            const selfCompleteAwaitingOwnKeyHandover = inspectionMode === 'self_complete'
              && cleaningType(row.task_type) !== 'stayover'
              && !sourceKeyHandoverCompleted
            const cleanerTerminal = ['cleaned', 'restock_pending', 'restocked', 'ready', 'inspected', 'keys_hung', 'done', 'completed'].includes(raw_status)
              && !selfCompleteAwaitingOwnKeyHandover
            const cancelled = raw_status === 'cancelled' || raw_status === 'canceled'
            if (isActiveCleaningTurnoverCandidate(row) && !cleanerTerminal && !cancelled && taskDate >= dateFrom && taskDate <= dateTo && (
              (effectiveCleanerId && (allowAllCleaningTasks || effectiveCleanerId === userId))
              || manualCleaningAssigneeId
              || (managerCanSeeAllCleaningTaskPool && !effectiveCleanerId)
            )) {
              const k = `${taskDate}|${rowBusinessIdentity}|${effectiveCleanerId || manualCleaningAssigneeId || 'unassigned'}`
              const arr = cleanerGroups.get(k) || []
              arr.push(base)
              cleanerGroups.set(k, arr)
            }
            const cleanerRoleRecordEvidence = roleRecordEvidence('cleaner', cleanerRecordAt, cleanerRecordDate, cleanerRecordActorId, cleanerRecordActorName)
            const pendingSelfCompleteRecord = selfCompleteKeyHandoverRecordEvidence({
              taskType: row.task_type,
              inspectionMode,
              status: raw_status,
              executionState: row.execution_state,
              sourceKeyHandoverCompleted,
              hasCleanerCompletionEvidence: row.has_cleaner_completion_evidence === true,
              performedAt: executorRecordAt,
              actorUserId: executorRecordActorId,
              actorName: executorRecordActorName,
              currentAssigneeId: effectiveCleanerId,
              originalScheduledDate: taskDate,
            })
            const recordEvidence = selfCompleteAwaitingOwnKeyHandover ? [] : mergeRoleRecordEvidenceWithCancellation({
              roleEvidence: cleanerRoleRecordEvidence.length > 0
                ? cleanerRoleRecordEvidence
                : (pendingSelfCompleteRecord ? [pendingSelfCompleteRecord] : []),
              cancelled,
              cancelledAt: cancelledRecordAt,
              currentAssigneeId: effectiveCleanerId,
            })
            for (const evidence of recordEvidence) {
              const recordAt = evidence.performedAt
              const recordDate = dayOnly((evidence as any).recordDate)
                || (recordAt ? melbourneDateOnly(recordAt) : null)
              const recordActorId = evidence.actorUserId || null
              const recordActorName = String(evidence.actorName || '').trim() || null
              const recordState = evidence.workRecordState || evidenceBackedWorkRecordState({
                cancelled,
                currentAssigneeId: effectiveCleanerId,
                evidenceActorUserId: recordActorId,
              })
              const recordAssigneeId = recordActorId || effectiveCleanerId || manualCleaningAssigneeId || ''
              if (recordDate && recordAt && recordDate >= dateFrom && recordDate <= dateTo && (
                allowAllCleaningTasks || recordAssigneeId === userId || !!manualCleaningAssigneeId
              )) {
                const k = `${recordDate}|${rowBusinessIdentity}|${recordAssigneeId || 'unassigned'}|record:${recordState}`
                const arr = cleanerGroups.get(k) || []
                arr.push({
                  ...base,
                  __date: recordDate,
                  __assignee_cleaner: recordAssigneeId || null,
                  __work_record_state: recordState,
                  __work_record_at: recordAt,
                  __work_record_date: recordDate,
                  __work_record_actor_user_id: recordActorId,
                  __work_record_actor_name: recordActorName,
                  __original_scheduled_date: taskDate,
                })
                cleanerGroups.set(k, arr)
              }
            }
          }

          const effectiveExecutorId = executorId || manualExecutionAssigneeId
          const ordinaryHandoverEvidence = ordinaryKeyHandoverRecordEvidence({
            taskType: row.task_type,
            inspectionMode,
            inspectionScope,
            executionState: row.execution_state,
            status: raw_status,
            scheduledDate: taskDate,
            inspectionDueDate,
            formalInspectionDate: row.formal_inspection_submitted_at
              ? melbourneDateOnly(row.formal_inspection_submitted_at) : null,
            // Manual confirmations already use the existing inspector record.
            handoverEvidence: !managerCanSeeAllCleaningTaskPool && manualKeyHandoverRecord
              ? []
              : roleRecordEvidence('executor', executorRecordAt, executorRecordDate, executorRecordActorId, executorRecordActorName),
            completedRoleEvidence: [
              ...(wantCleaner && isCleaningExecutionTask(row)
                ? roleRecordEvidence('cleaner', cleanerRecordAt, cleanerRecordDate, cleanerRecordActorId, cleanerRecordActorName)
                : []),
              ...(wantInspector
                ? roleRecordEvidence('inspector', inspectorRecordAt, inspectorRecordDate, inspectorRecordActorId)
                : []),
            ],
            activeInspectorId: wantInspector && inspectionSubmissionPending ? inspectionAssignment.userId : null,
            activeInspectionDate: wantInspector && inspectionSubmissionPending ? (inspectionDueDate || taskDate) : null,
          })
          if (wantExecutor && (isCheckinSiteExecution || ordinaryHandoverEvidence.length > 0)) {
            const executorTerminal = ['cleaned', 'restock_pending', 'restocked', 'ready', 'inspected', 'keys_hung', 'done', 'completed', 'pending_review', 'review_pending', 'awaiting_review', 'closed'].includes(raw_status)
              || !!row.lockbox_video_url
            const cancelled = raw_status === 'cancelled' || raw_status === 'canceled'
            if (isCheckinSiteExecution && !suppressStandaloneCheckin && isActiveCleaningTurnoverCandidate(row) && !executorTerminal && !cancelled && taskDate >= dateFrom && taskDate <= dateTo && (effectiveExecutorId || managerCanSeeAllCleaningTaskPool) && (allowAllCleaningTasks || effectiveExecutorId === userId)) {
              const k = `${taskDate}|${rowBusinessIdentity}|${effectiveExecutorId || 'unassigned'}`
              const arr = executorGroups.get(k) || []
              arr.push({
                ...base,
                __assignee_executor: effectiveExecutorId || null,
                // A legacy inspector fallback or a one-off manual action grant can
                // make this execution visible/actionable, but only the persisted
                // source assignee owns its list position.
                __executor_reorderable: !!effectiveExecutorId && String(row.assignee_id || '').trim() === effectiveExecutorId,
              })
              executorGroups.set(k, arr)
            }
            const recordEvidence = mergeRoleRecordEvidenceWithCancellation({
              roleEvidence: isCheckinSiteExecution
                ? roleRecordEvidence('executor', executorRecordAt, executorRecordDate, executorRecordActorId)
                : ordinaryHandoverEvidence,
              cancelled,
              cancelledAt: cancelledRecordAt,
              currentAssigneeId: effectiveExecutorId,
            })
            for (const evidence of recordEvidence) {
              const recordAt = evidence.performedAt
              const recordDate = dayOnly((evidence as any).recordDate)
                || (recordAt ? melbourneDateOnly(recordAt) : null)
              const listDate = dayOnly(evidence.listDate) || recordDate
              const recordActorId = evidence.actorUserId || null
              const recordActorName = String(evidence.actorName || '').trim() || null
              const recordState = !isCheckinSiteExecution ? 'completed' : evidenceBackedWorkRecordState({
                cancelled,
                currentAssigneeId: effectiveExecutorId,
                evidenceActorUserId: recordActorId,
              })
              const recordAssigneeId = recordActorId || effectiveExecutorId || ''
              if (recordDate && listDate && recordAt && recordAssigneeId && listDate >= dateFrom && listDate <= dateTo && (allowAllCleaningTasks || recordAssigneeId === userId)) {
                const k = `${listDate}|${rowBusinessIdentity}|${recordAssigneeId}|record:${recordState}`
                const arr = executorGroups.get(k) || []
                arr.push({
                  ...base,
                  __date: listDate,
                  __assignee_executor: recordAssigneeId,
                  __key_handover_record: !isCheckinSiteExecution,
                  __work_record_state: recordState,
                  __work_record_at: recordAt,
                  __work_record_date: recordDate,
                  __work_record_list_date: listDate !== recordDate ? listDate : null,
                  __work_record_actor_user_id: recordActorId,
                  __work_record_actor_name: recordActorName,
                  __original_scheduled_date: taskDate,
                })
                executorGroups.set(k, arr)
              }
            }
          }

          const arrangementInspectionDate = displayDeferredArrangement?.effective_inspection_date
            || ownedDeferredArrangement?.effective_inspection_date
            || null
          const inspectorDisplayDate = arrangementInspectionDate
            && arrangementInspectionDate >= dateFrom
            && arrangementInspectionDate <= dateTo
            ? arrangementInspectionDate
            : mobileInspectionProjectionDate({
            inspectionMode,
            inspectionDueDate,
            taskDate,
            includeManagerPendingDecision: managerCanSeeAllCleaningTaskPool && isCheckinTask,
            dateFrom,
            dateTo,
            status: raw_status,
          })
          const effectiveInspectionAssigneeId = displayDeferredArrangement
            ? (displayCheckinAssignment?.userId || manualInspectionAssigneeId || '')
            : (inspectionAssignment.userId || manualInspectionAssigneeId || '')
          if (
            wantInspector
            && inspectionMode !== 'self_complete'
            && cleaningType(row.task_type) !== 'stayover'
            && !isCheckinKeyHandoverTask({
              task_type: row.task_type,
              inspection_scope: inspectionScope,
            })
          ) {
            const checkoutInspectionAwaitingKeyHandover = shouldKeepCheckoutInspectionActiveForKeyHandover({
              taskType: row.task_type,
              status: raw_status,
              inspectionScope,
              executionState: row.execution_state,
              sourceKeyHandoverCompleted,
              currentInspectorId: inspectionAssignment.userId,
              inspectionRecordActorUserId: effectiveInspectorRecordActorId,
              inspectionRecordAt: effectiveInspectorRecordAt,
              inspectionRecordDate: effectiveInspectorRecordDate,
              displayDate: inspectorDisplayDate,
              hasRelatedInspectionArrangement: !!deferredArrangement,
            })
            const inspectorTerminal = isInspectionFinishedStatus(raw_status)
              && !checkoutInspectionAwaitingKeyHandover
              && !inspectionSubmissionPending
            const cancelled = raw_status === 'cancelled' || raw_status === 'canceled'
            if ((!suppressStandaloneCheckin || inspectionSubmissionPending) && isActiveCleaningTurnoverCandidate(row) && !inspectorTerminal && !cancelled && (effectiveInspectionAssigneeId || managerCanSeeAllCleaningTaskPool) && inspectorDisplayDate
              && (allowAllCleaningTasks || effectiveInspectionAssigneeId === userId || manualInspectionAssigneeId)) {
              const k = withInspectionMergeIsolation(
                `${inspectorDisplayDate}|${rowBusinessIdentity}|${effectiveInspectionAssigneeId || 'unassigned'}`,
                managerMergeIsolationKey,
              )
              const arr = inspectorGroups.get(k) || []
              arr.push({
                ...base,
                __date: inspectorDisplayDate,
                __assignee_inspector: effectiveInspectionAssigneeId || null,
                __assignee_executor: checkinSiteExecutorId || null,
                __is_deferred_projection: inspectionMode === 'deferred',
                ...(checkoutInspectionAwaitingKeyHandover
                  ? {
                      __embedded_inspection_record_at: effectiveInspectorRecordAt,
                      __embedded_inspection_record_date: effectiveInspectorRecordDate,
                      __embedded_inspection_record_actor_user_id: effectiveInspectorRecordActorId,
                    }
                  : {}),
              })
              inspectorGroups.set(k, arr)
            }
            const inspectorRoleRecordEvidence = roleRecordEvidence('inspector', effectiveInspectorRecordAt, effectiveInspectorRecordDate, effectiveInspectorRecordActorId)
            const recordEvidence = mergeRoleRecordEvidenceWithCancellation({
              roleEvidence: checkoutInspectionAwaitingKeyHandover
                ? inspectorRoleRecordEvidence.filter((evidence) => !isSameInspectionRecordEvidence(evidence, {
                    performedAt: effectiveInspectorRecordAt,
                    recordDate: effectiveInspectorRecordDate,
                    actorUserId: effectiveInspectorRecordActorId,
                  }))
                : inspectorRoleRecordEvidence,
              cancelled,
              cancelledAt: cancelledRecordAt,
              currentAssigneeId: effectiveInspectionAssigneeId,
            })
            for (const evidence of recordEvidence) {
              const recordAt = evidence.performedAt
              const recordDate = dayOnly((evidence as any).recordDate)
                || (recordAt ? melbourneDateOnly(recordAt) : null)
              const recordActorId = evidence.actorUserId || null
              const recordActorName = String(evidence.actorName || '').trim() || null
              const recordState = evidenceBackedWorkRecordState({
                cancelled,
                currentAssigneeId: effectiveInspectionAssigneeId,
                evidenceActorUserId: recordActorId,
              })
              const recordAssigneeId = recordActorId || effectiveInspectionAssigneeId || manualInspectionAssigneeId || ''
              if (recordDate && recordAt && recordDate >= dateFrom && recordDate <= dateTo
                && (allowAllCleaningTasks || recordAssigneeId === userId || !!manualInspectionAssigneeId)) {
                const k = withInspectionMergeIsolation(
                  `${recordDate}|${rowBusinessIdentity}|${recordAssigneeId || 'unassigned'}|record:${recordState}`,
                  managerMergeIsolationKey,
                )
                const arr = inspectorGroups.get(k) || []
                arr.push({
                  ...base,
                  __date: recordDate,
                  __assignee_inspector: recordAssigneeId || null,
                  __assignee_executor: checkinSiteExecutorId || null,
                  __work_record_state: recordState,
                  __work_record_at: recordAt,
                  __work_record_date: recordDate,
                  __work_record_actor_user_id: recordActorId,
                  __work_record_actor_name: recordActorName,
                  __original_scheduled_date: taskDate,
                })
                inspectorGroups.set(k, arr)
              }
            }
          }
        }

        const reconciledInspectorGroups = reconcilePendingHandoverInspectorGroups(
          inspectorGroups,
          canonicalTurnoverPairs,
        )

        const buildMerged = (roleKind: 'cleaner' | 'inspector' | 'executor', rows: any[], assigneeId: string) => {
          const date = String(rows?.[0]?.__date || '')
          const propId = rows?.[0]?.__prop_id ? String(rows[0].__prop_id) : null
          const prop = rows?.[0]?.property || null

          const checkouts = rows.filter((x) => cleaningType(x.task_type) === 'checkout')
          const checkins = rows.filter((x) => cleaningType(x.task_type) === 'checkin')
          const stayovers = rows.filter((x) => cleaningType(x.task_type) === 'stayover')

          const pickPrimary = () => {
            if (checkouts.length && checkins.length) return { kind: 'turnover', a: checkouts[0], b: checkins[0], ids: [checkouts[0].__raw_id, checkins[0].__raw_id] }
            if (checkouts.length) return { kind: 'checkout', a: checkouts[0], b: null, ids: [checkouts[0].__raw_id] }
            if (checkins.length) return { kind: 'checkin', a: checkins[0], b: null, ids: [checkins[0].__raw_id] }
            if (stayovers.length) return { kind: 'stayover', a: stayovers[0], b: null, ids: [stayovers[0].__raw_id] }
            return { kind: 'other', a: rows[0], b: null, ids: [rows[0].__raw_id] }
          }

          const p = pickPrimary()
          const managerMergeIsolationKey = firstNonEmpty(...rows.map((row) => row.__manager_merge_isolation_key)) || null
          const lockboxVideoConfirmsCurrentState = rows.some((row) => row.__lockbox_video_confirms_current_state === true)
          const sourceKeyHandoverCompleted = p.a?.__source_key_handover_completed === true
          const keyHandoverRelationRowsById = new Map<string, any>()
          for (const relationRow of rows.flatMap((row) => (
            Array.isArray(row.__canonical_turnover_source_rows) && row.__canonical_turnover_source_rows.length
              ? row.__canonical_turnover_source_rows
              : [row]
          ))) {
            const sourceId = String(relationRow?.__raw_id || relationRow?.source_id || relationRow?.id || '').trim()
            if (sourceId) keyHandoverRelationRowsById.set(sourceId, relationRow)
          }
          const keyHandoverRelationRows = Array.from(keyHandoverRelationRowsById.values())
          const keyHandoverSourceIds = canonicalKeyHandoverSourceIds(keyHandoverRelationRows)
          const keyHandoverSourceRows = keyHandoverRelationRows
            .filter((row) => keyHandoverSourceIds.includes(String(row?.__raw_id || row?.source_id || row?.id || '')))
            .map((row) => ({
              __raw_id: row.__raw_id || row.source_id || row.id,
              task_type: row.task_type,
              property_id: row.__prop_id || row.property_id,
              task_date: row.task_date || row.__date,
              order_id: row.order_id,
              order_checkin: row.order_checkin,
              order_checkout: row.order_checkout,
            }))
          const keyHandover = mergeCleaningKeyHandoverProjections(rows, keyHandoverSourceIds)
          const deferredCheckinArrangements = rows
            .map((row) => row.__deferred_checkin_arrangement)
            .filter(Boolean)
          const conflictingDeferredCheckinArrangements = deferredCheckinArrangements
            .filter((arrangement) => arrangement?.conflict_reasons?.length && arrangement?.display_merge_eligible !== true)
          const displayMergeArrangement = deferredCheckinArrangements
            .find((arrangement) => arrangement?.display_merge_eligible === true)
            || null
          const deferredCheckinArrangement = displayMergeArrangement
            || conflictingDeferredCheckinArrangements[0]
            || deferredCheckinArrangements[0]
            || null
          const inspectionConflictSourceIds = deferredInspectionConflictSourceIds(
            conflictingDeferredCheckinArrangements,
          )
          const ownsDeferredInspectionArrangement = !!deferredCheckinArrangement
            && rows.some((row) => String(row.__raw_id) === String(deferredCheckinArrangement.deferred_task_id))
          const arrangementCheckinRow = deferredCheckinArrangement
            ? (
                cleaningRowById.get(String(deferredCheckinArrangement.checkin_task_id || ''))
                || arrangementRowById.get(String(deferredCheckinArrangement.checkin_task_id || ''))
              )
            : null
          const arrangementHasConflict = deferredCheckinArrangement?.display_merge_eligible === true
            ? false
            : !!deferredCheckinArrangement?.conflict_reasons?.length
          const arrangementConflict = deferredCheckinArrangement && arrangementHasConflict
            ? {
                reasons: deferredCheckinArrangement.conflict_reasons,
                planned_inspector_id: deferredCheckinArrangement.planned_inspector_id,
                planned_inspector_name: rows.find((row) => String(row.__raw_id) === String(deferredCheckinArrangement.deferred_task_id))?.inspector_name || null,
                checkin_inspector_id: deferredCheckinArrangement.checkin_inspector_id,
                checkin_inspector_name: arrangementCheckinRow?.inspector_name || null,
                checkin_assignee_id: deferredCheckinArrangement.checkin_assignee_id,
                checkin_assignee_name: arrangementCheckinRow?.assignee_name || null,
                deferred_task_id: deferredCheckinArrangement.deferred_task_id,
                checkin_task_id: deferredCheckinArrangement.checkin_task_id,
                checkin_task_ids: deferredCheckinArrangement.checkin_task_ids,
              }
            : null
          const linkedInspectionActionChild = deferredCheckinArrangement
            && deferredCheckinArrangement.display_merge_eligible !== true
            && ownsDeferredInspectionArrangement
            && !arrangementHasConflict
            && arrangementCheckinRow
            ? {
                id: `cleaning_tasks_inspection:${deferredCheckinArrangement.checkin_task_id}`,
                task_kind: 'inspection',
                execution_role: 'inspection',
                execution_semantics: 'checkin_inspection',
                source_type: 'cleaning_tasks',
                source_id: deferredCheckinArrangement.checkin_task_id,
                source_ids: [deferredCheckinArrangement.checkin_task_id],
                active_source_ids: [deferredCheckinArrangement.checkin_task_id],
                property_id: deferredCheckinArrangement.property_id,
                scheduled_date: deferredCheckinArrangement.effective_inspection_date,
                task_type: 'checkin_clean',
                status: mapCleaningTaskStatus(String(arrangementCheckinRow.status || '')),
                assignee_id: deferredCheckinArrangement.checkin_assignee_id,
                inspector_id: deferredCheckinArrangement.planned_inspector_id,
                inspection_mode: 'same_day',
                inspection_scope: 'inspect_and_hang',
              }
            : null
          const workRecordState = firstNonEmpty(...rows.map((x) => x.__work_record_state))
          const workRecordAt = firstNonEmpty(...rows.map((x) => x.__work_record_at))
          const workRecordDate = firstNonEmpty(...rows.map((x) => x.__work_record_date))
          const workRecordListDate = firstNonEmpty(...rows.map((x) => x.__work_record_list_date))
          const workRecordActorUserId = firstNonEmpty(...rows.map((x) => x.__work_record_actor_user_id))
          const workRecordActorName = firstNonEmpty(...rows.map((x) => x.__work_record_actor_name))
          const originalScheduledDate = firstNonEmpty(
            ...rows.map((x) => x.__original_scheduled_date),
            p.a.task_date,
          )
          const embedsPendingHandoverRecord = rows.some((row) => row.__pending_handover_record_embedded === true)
            && rows.some((row) => !String(row.__work_record_state || '').trim())
          const pendingHandoverRecordRow = embedsPendingHandoverRecord
            ? rows.find((row) => row.__pending_handover_record_embedded === true) || null
            : null
          const pendingHandoverActionSourceId = String(
            pendingHandoverRecordRow?.__raw_id
              || pendingHandoverRecordRow?.source_id
              || '',
          ).trim()
          const isWorkRecordGroup = !!workRecordState && !embedsPendingHandoverRecord
          const inspectionSubmissionPending = roleKind === 'inspector'
            && !isWorkRecordGroup
            && rows.some((row) => row.__inspection_submission_pending === true)
          const hideUnattributedHistoricalMedia = isWorkRecordGroup && workRecordState === 'reassigned'
          const sourceScheduledDate = isWorkRecordGroup ? String(originalScheduledDate || date) : date
          const displayMergeCheckinRow = displayMergeArrangement
            ? rows.find((row) => String(row.__raw_id) === String(displayMergeArrangement.checkin_task_id)) || null
            : null
          const deferredInspectionEffectiveDate = dayOnly(displayMergeArrangement?.effective_inspection_date)
          const deferredInspectionExecutionDayProjection = isDeferredInspectionExecutionDayProjection({
            displayMergeEligible: displayMergeArrangement?.display_merge_eligible,
            hasDisplayCheckinSource: !!displayMergeCheckinRow,
            groupDate: date,
            effectiveInspectionDate: deferredInspectionEffectiveDate,
          })
          const deferredInspectionHasCurrentDayCheckout = deferredInspectionExecutionDayProjection
            && rows.some((row) => (
              String(row?.task_type || row?.type || '').trim().toLowerCase() === 'checkout_clean'
              && dayOnly(row?.__original_scheduled_date || row?.task_date || row?.__date) === deferredInspectionEffectiveDate
            ))
          const canonicalPair = canonicalTurnoverPairs.find((pair) => pair.source_ids.includes(String(p.a?.__raw_id || ''))) || null
          const nextCheckinsForCheckout = p.kind === 'checkout' && !managerMergeIsolationKey && canonicalPair
            ? [canonicalPair.checkin]
            : []
          const relatedCheckoutsForCheckin = p.kind === 'checkin' && canonicalPair
            ? [canonicalPair.checkout]
            : []
          const relatedRowsForDisplay = p.kind === 'checkout'
            ? [...rows, ...nextCheckinsForCheckout]
            : rows
          const displayActiveRows = rows.filter((x) => p.ids.includes(String(x.__raw_id)))
          const displaySupersededRows = displayActiveRows.flatMap((x) => Array.isArray(x.__superseded_sources) ? x.__superseded_sources : [])
          const turnoverDisplay = buildCleaningTurnoverDisplay({
            propertyId: propId,
            taskDate: sourceScheduledDate,
            checkoutTask: (p.kind === 'turnover' || p.kind === 'checkout') ? p.a : null,
            checkinTask: p.kind === 'turnover' ? p.b : (p.kind === 'checkin' ? p.a : (nextCheckinsForCheckout[0] || null)),
            activeRows: displayActiveRows,
            supersededRows: displaySupersededRows,
          })
          const checkoutLinkedCheckinTime = firstNonEmpty(...nextCheckinsForCheckout.map((x: any) => x.checkin_time))
          const checkoutCheckinTimeNote = p.kind === 'checkout' && !canonicalPair
            ? firstNonEmpty(p.a.checkin_time)
            : null
          const checkoutTime = p.kind === 'turnover' || p.kind === 'checkout' ? normalizeTimeOrDefault(turnoverDisplay.checkout_time || p.a.checkout_time, '10am') : ''
          const checkinTime =
            p.kind === 'turnover' || p.kind === 'checkin'
              ? normalizeTimeOrDefault(turnoverDisplay.checkin_time || (p.kind === 'turnover' ? p.b?.checkin_time : p.a.checkin_time), '3pm')
              : p.kind === 'checkout' && nextCheckinsForCheckout.length
                ? normalizeTimeOrDefault(turnoverDisplay.checkin_time || checkoutLinkedCheckinTime, '3pm')
                : ''
          const summary =
            p.kind === 'turnover'
              ? `${checkoutTime}退房 ${checkinTime}入住`
              : p.kind === 'checkout'
                ? (checkinTime ? `${checkoutTime}退房 ${checkinTime}入住` : `${checkoutTime}退房`)
                : p.kind === 'checkin'
                  ? `${checkinTime}入住`
                  : p.kind === 'stayover'
                    ? '清洁'
                    : (summaryFromCleaningTimes(p.a.checkout_time, p.a.checkin_time) || null)

          const oldCode = turnoverDisplay.old_code
          const newCode = turnoverDisplay.new_code
          const guestSpecialRequest = displayMergeCheckinRow
            ? (String(displayMergeCheckinRow.guest_special_request || '').trim() || null)
            : firstNonEmpty(turnoverDisplay.guest_request_summary, p.a.guest_special_request, p.b?.guest_special_request, ...rows.map((x) => x.guest_special_request))
          const taskNote = displayMergeCheckinRow
            ? (String(displayMergeCheckinRow.note || '').trim() || null)
            : firstNonEmpty(p.a.note, p.b?.note, ...rows.map((x) => x.note))
          const displayTurnoverDisplay = displayMergeCheckinRow
            ? {
                ...turnoverDisplay,
                checkout_time: deferredInspectionHasCurrentDayCheckout ? turnoverDisplay.checkout_time : null,
                is_late_checkout: deferredInspectionHasCurrentDayCheckout ? turnoverDisplay.is_late_checkout : false,
                guest_request_checkin: guestSpecialRequest,
                guest_request_summary: guestSpecialRequest,
              }
            : turnoverDisplay
          const checkedOutAt = firstNonEmpty(p.a.checked_out_at, p.b?.checked_out_at, ...rows.map((x) => x.checked_out_at))
          const keyPhotoUrl = firstNonEmpty(p.a.key_photo_url, p.b?.key_photo_url, ...relatedRowsForDisplay.map((x) => x.key_photo_url))
          const lockboxVideoUrl = firstNonEmpty(p.a.lockbox_video_url, p.b?.lockbox_video_url, ...relatedRowsForDisplay.map((x) => x.lockbox_video_url))
          const keyPhotoConfirmsCurrentProgress = rows.some((row) => keyPhotoConfirmsCurrentTaskProgress({
            status: row.raw_status,
            keyPhotoUrl: row.key_photo_url,
          }))
          const keysRequired = Math.max(
            turnoverDisplay.keys_required_checkout || 0,
            turnoverDisplay.keys_required_checkin || 0,
            ...rows.map((x) => (x.keys_required == null ? 1 : Number(x.keys_required))).filter((x) => Number.isFinite(x) && x > 0),
            1,
          )
          const executorName = isWorkRecordGroup && roleKind === 'executor' && workRecordActorName
            ? workRecordActorName
            : firstNonEmpty(p.a.assignee_name, p.b?.assignee_name, ...rows.map((x) => x.assignee_name), p.a.cleaner_name, p.b?.cleaner_name, ...rows.map((x) => x.cleaner_name))
          const cleanerName = roleKind === 'executor'
            ? null
            : (isWorkRecordGroup && roleKind === 'cleaner' && workRecordActorName
                ? workRecordActorName
                : firstNonEmpty(p.a.cleaner_name, p.b?.cleaner_name, ...rows.map((x) => x.cleaner_name)))
          const inspectorName = p.kind === 'stayover'
            ? null
            : (isWorkRecordGroup && roleKind === 'inspector' && workRecordActorName
                ? workRecordActorName
                : displayMergeCheckinRow
                  ? (String(displayMergeCheckinRow.inspector_name || '').trim() || null)
                  : firstNonEmpty(p.a.inspector_name, p.b?.inspector_name, ...rows.map((x) => x.inspector_name)))
          const inspectorAssigned = p.kind === 'stayover' ? null : firstNonEmpty(p.a.__assignee_inspector, p.b?.__assignee_inspector, ...rows.map((x) => x.__assignee_inspector))
          const inspectionPlan = mergeInspectionPlan(
            rows.map((x) => ({
              task_type: x.task_type,
              inspection_mode: x.__inspection_mode,
              inspection_due_date: x.__inspection_due_date,
              inspector_id: x.__assignee_inspector,
              status: x.raw_status,
            })),
          )
          const inspectionMode = displayMergeCheckinRow
            ? effectiveInspectionMode(displayMergeCheckinRow)
            : inspectionPlan.inspectionMode
          const inspectionDueDate = displayMergeCheckinRow
            ? (dayOnly(displayMergeCheckinRow.__inspection_due_date) || null)
            : inspectionPlan.inspectionDueDate
          const inspectionScope = displayMergeCheckinRow
            ? normalizeInspectionScope(displayMergeCheckinRow.__inspection_scope)
            : p.kind === 'checkin' ? normalizeInspectionScope(p.a.__inspection_scope) : null
          const executorInspection = roleKind === 'executor' && p.kind === 'checkin' && inspectionScope !== 'password_only'
            && !rows.some((row) => row.__key_handover_record === true)
          const requireSelfComplete = roleKind === 'cleaner' && inspectionMode === 'self_complete'
          const requireLockboxBeforeDone = requireSelfComplete && p.kind !== 'stayover'
          const completionAreas = new Set<string>()
          for (const sId of p.ids) {
            const arr = rows.filter((x) => String(x.__raw_id) === String(sId)).flatMap((x) => (Array.isArray(x.completion_areas) ? x.completion_areas : []))
            for (const a of arr) {
              const k = String(a || '').trim()
              if (k) completionAreas.add(k)
            }
          }
          const missingCompletionPhotoAreas = completionPhotoMissingAreas(completionAreas)
          const completionPhotosOk = !missingCompletionPhotoAreas.length
          const completionPhotoException = normalizeSelfCompletePhotoException(
            {
              items: p.ids.flatMap((sourceId) => {
                const source = rows.find((row) => String(row.__raw_id) === String(sourceId))
                const items = source?.__completion_photo_exception?.items
                return Array.isArray(items) ? items : []
              }),
            },
            missingCompletionPhotoAreas,
          )
          const completionPhotosSatisfied = completionPhotosOk || !!completionPhotoException
          const restockItems: any[] = []
          const seen = new Set<string>()
          const submittedConsumableIds = new Set<string>()
          for (const sId of p.ids) {
            for (const itemId of Array.from(consumableItemIdsByTaskId.get(String(sId)) || new Set<string>())) {
              submittedConsumableIds.add(String(itemId || '').trim())
            }
          }
          for (const sId of p.ids) {
            const arr = rows.filter((x) => String(x.__raw_id) === String(sId)).flatMap((x) => (Array.isArray(x.restock_items) ? x.restock_items : []))
            for (const it of arr) {
              const iid = String(it?.item_id || it?.label || '').trim()
              if (!iid) continue
              if (seen.has(iid)) continue
              seen.add(iid)
              restockItems.push(it)
            }
          }
          if (!isWorkRecordGroup && roleKind === 'cleaner' && propId && (p.kind === 'checkout' || p.kind === 'turnover')) {
            for (const it of carryForwardRestockByProperty.get(String(propId)) || []) {
              const iid = String(it?.item_id || '').trim()
              const sourceTaskId = String(it?.source_task_id || '').trim()
              const sourceTaskDate = String(it?.source_task_date || '').slice(0, 10)
              if (!iid || !sourceTaskId || !sourceTaskDate) continue
              if (sourceTaskDate >= sourceScheduledDate) continue
              if (p.ids.includes(sourceTaskId)) continue
              if (seen.has(iid)) continue
              if (submittedConsumableIds.has(iid)) continue
              seen.add(iid)
              restockItems.push({
                item_id: iid,
                label: String(it?.label || iid).trim() || iid,
                qty: it?.qty == null ? null : Number(it.qty),
                note: it?.note == null ? null : String(it.note || ''),
                photo_url: null,
                status: 'carry_forward',
                source_task_id: sourceTaskId,
                source_task_date: sourceTaskDate,
              })
            }
          }
          const raw = String((displayMergeCheckinRow || p.a).raw_status ?? '').trim().toLowerCase()
          const cleaningSubmissionReady = p.ids.length > 0
            && p.ids.every((sourceId) => cleaningSubmissionReadyByTaskId.get(String(sourceId)) === true)
          const inspectionWaitingForCleaning = roleKind === 'inspector' && !isWorkRecordGroup
            && rows.some((row) => row.__open_checkout_inspection_record_embedded === true
              && cleaningSubmissionReadyByTaskId.get(String(row.__raw_id)) === false)
          const consumablesRecorded = (consumableItemIdsByTaskId.get(String(p.a.__raw_id))?.size || 0) > 0
          const relatedCheckoutRaw = String(relatedCheckoutsForCheckin[0]?.status ?? '').trim().toLowerCase()
          const relatedCheckoutProgress = relatedCheckoutRaw === 'in_progress' || relatedCheckoutRaw === 'cleaning'
            ? 'in_progress'
            : (relatedCheckoutRaw === 'cleaned' || relatedCheckoutRaw === 'restock_pending' || relatedCheckoutRaw === 'restocked')
              ? 'to_inspect'
              : ''
          const isDoneLike = raw === 'cleaned' || raw === 'restock_pending' || raw === 'restocked' || raw === 'ready' || raw === 'inspected'
          const isSelfCompleteFinalized = requireSelfComplete
            && cleaningSubmissionReady
            && isDoneLike
            && completionPhotosSatisfied
            && (!requireLockboxBeforeDone || sourceKeyHandoverCompleted)
          const nightsFor = (x: any) => {
            const n0 =
              x?.nights_override != null
                ? Number(x.nights_override)
                : x?.order_nights != null
                  ? Number(x.order_nights)
                  : null
            if (Number.isFinite(n0 as any)) return Math.max(0, Math.trunc(n0 as any))
            const d0 = daysBetweenYmd(x?.order_checkin, x?.order_checkout)
            return d0 == null ? null : Math.max(0, Math.trunc(d0))
          }
          const stayedAndRemaining = (() => {
            if (p.kind === 'turnover') return { stayed: turnoverDisplay.stayed_nights ?? nightsFor(p.a), remaining: turnoverDisplay.remaining_nights ?? nightsFor(p.b) }
            if (p.kind === 'checkout') {
              const incomingNights = nextCheckinsForCheckout
                .map((x: any) => nightsFor(x))
                .find((n: any) => n != null)
              return { stayed: turnoverDisplay.stayed_nights ?? nightsFor(p.a), remaining: turnoverDisplay.remaining_nights ?? (incomingNights == null ? 0 : incomingNights) }
            }
            if (p.kind === 'checkin') return { stayed: 0, remaining: turnoverDisplay.remaining_nights ?? nightsFor(p.a) }
            if (p.kind === 'stayover') {
              const total = nightsFor(p.a)
              const r0 = computeStayedRemaining({ checkin: p.a.order_checkin, checkout: p.a.order_checkout, taskDate: sourceScheduledDate, nightsTotal: total })
              return { stayed: r0.stayed, remaining: r0.remaining }
            }
            return { stayed: null as number | null, remaining: null as number | null }
          })()
          const statusOut =
            roleKind === 'inspector'
              ? (
                  inspectionSubmissionPending
                    ? 'to_inspect'
                    : raw === 'keys_hung'
                    ? 'keys_hung'
                    : lockboxVideoConfirmsCurrentState
                    ? 'keys_hung'
                    : projectInspectorTaskStatus(raw, inspectionScope) === 'to_hang_keys'
                      ? 'to_hang_keys'
                      : isInspectionFinishedStatus(raw)
                      ? 'done'
                      : (raw === 'cleaned' || raw === 'restock_pending' || raw === 'restocked')
                          ? 'to_inspect'
                          : (raw === 'in_progress' || keyPhotoConfirmsCurrentProgress)
                            ? 'in_progress'
                            : relatedCheckoutProgress
                              ? relatedCheckoutProgress
                              : (String(inspectorAssigned || assigneeId || '').trim() ? 'assigned' : 'todo')
              )
              : (
                  isWorkRecordGroup && workRecordState === 'pending_review' && sourceKeyHandoverCompleted
                    ? 'keys_hung'
                    : isSelfCompleteFinalized
                    ? 'done'
                    : roleKind === 'cleaner' && !cleaningSubmissionReady
                    ? (!String(assigneeId || '').trim()
                        ? 'todo'
                        : (raw === 'in_progress' || raw === 'cleaning' || keyPhotoConfirmsCurrentProgress)
                          ? 'in_progress'
                          : 'assigned')
                    : raw === 'keys_hung'
                    ? 'keys_hung'
                    : lockboxVideoConfirmsCurrentState
                    ? 'keys_hung'
                    : requireLockboxBeforeDone && isDoneLike && !sourceKeyHandoverCompleted
                    ? 'to_hang_keys'
                    : requireSelfComplete && isDoneLike && !completionPhotosOk
                      ? 'to_complete'
                      : (!String(assigneeId || '').trim() && !isDoneLike && raw !== 'in_progress' && !keyPhotoConfirmsCurrentProgress)
                        ? 'todo'
                        : (raw === 'cleaned' || raw === 'restock_pending' ? 'done' : p.a.status)
                )
          const sortIndex =
            roleKind === 'cleaner'
              ? Math.min(...rows.map((x) => (x.sort_index_cleaner == null ? Number.POSITIVE_INFINITY : Number(x.sort_index_cleaner))).filter((x) => Number.isFinite(x)))
              : Math.min(...rows.map((x) => (x.sort_index_inspector == null ? Number.POSITIVE_INFINITY : Number(x.sort_index_inspector))).filter((x) => Number.isFinite(x)))
          const sort_index = Number.isFinite(sortIndex) && sortIndex !== Number.POSITIVE_INFINITY ? sortIndex : null
          const cleanerSortIndex = Math.min(...rows.map((x) => (x.sort_index_cleaner == null ? Number.POSITIVE_INFINITY : Number(x.sort_index_cleaner))).filter((x) => Number.isFinite(x)))
          const inspectorSortIndex = Math.min(...rows.map((x) => (x.sort_index_inspector == null ? Number.POSITIVE_INFINITY : Number(x.sort_index_inspector))).filter((x) => Number.isFinite(x)))
          const sort_index_cleaner = Number.isFinite(cleanerSortIndex) && cleanerSortIndex !== Number.POSITIVE_INFINITY ? cleanerSortIndex : null
          const sort_index_inspector = Number.isFinite(inspectorSortIndex) && inspectorSortIndex !== Number.POSITIVE_INFINITY ? inspectorSortIndex : null

          const assigneeKey = String(assigneeId || '').trim() || 'unassigned'
          const groupedBusinessIdentity = firstNonEmpty(...rows.map((row) => row.__business_identity))
          const baseOutId = p.kind === 'turnover'
            ? `cleaning_tasks_${roleKind}_turnover:${sourceScheduledDate}:${encodeURIComponent(groupedBusinessIdentity || p.ids.join(','))}:${assigneeKey}`
            : `cleaning_tasks_${roleKind}:${p.ids.join(',')}`
          const outId = isWorkRecordGroup
            ? `${baseOutId}::record:${workRecordState}:${workRecordDate || date}`
            : baseOutId
          const primarySourceId = String((displayMergeCheckinRow || p.a).__raw_id)
          const projectionExecutionState = workRecordProjectionExecutionState(rows, primarySourceId)
          const checkoutKeys =
            turnoverDisplay.keys_required_checkout != null
              ? turnoverDisplay.keys_required_checkout
              : p.kind === 'turnover' || p.kind === 'checkout'
              ? (p.a?.keys_required == null ? 1 : Number(p.a.keys_required))
              : null
          const checkinKeys =
            turnoverDisplay.keys_required_checkin != null
              ? turnoverDisplay.keys_required_checkin
              : p.kind === 'turnover'
              ? (p.b?.keys_required == null ? 1 : Number(p.b.keys_required))
              : p.kind === 'checkin'
                ? (p.a?.keys_required == null ? 1 : Number(p.a.keys_required))
                : p.kind === 'checkout' && nextCheckinsForCheckout.length
                  ? Math.max(...nextCheckinsForCheckout.map((x: any) => (x?.keys_required == null ? 1 : Number(x.keys_required))))
                  : null
          const checkoutOrderId =
            turnoverDisplay.checkout_order_id
            || ((p.kind === 'turnover' || p.kind === 'checkout') && p.a?.order_id ? String(p.a.order_id) : null)
          const checkinOrderId =
            turnoverDisplay.checkin_order_id
            || (p.kind === 'turnover'
              ? (p.b?.order_id ? String(p.b.order_id) : null)
              : (p.kind === 'checkin' && p.a?.order_id ? String(p.a.order_id) : null)
                || (p.kind === 'checkout' && nextCheckinsForCheckout[0]?.order_id ? String(nextCheckinsForCheckout[0].order_id) : null))
          const businessIdentity = groupedBusinessIdentity || cleaningTaskBusinessIdentity({
            checkoutOrderId,
            checkinOrderId,
            sourceId: primarySourceId,
          })
          const propertyReadyForGuestNotification = rows.some((x) => String(x?.raw_status || x?.status || '').trim().toLowerCase() === 'ready')
          const singleOrderId = p.kind === 'turnover' ? null : (p.a?.order_id ? String(p.a.order_id) : null)
          const checkoutKeysOut = checkoutKeys != null && Number.isFinite(checkoutKeys) ? Math.max(1, Math.min(2, Math.trunc(checkoutKeys))) : null
          const checkinKeysOut = checkinKeys != null && Number.isFinite(checkinKeys) ? Math.max(1, Math.min(2, Math.trunc(checkinKeys))) : null
          const activeSourceIds = turnoverDisplay.active_source_ids.length ? turnoverDisplay.active_source_ids : p.ids
          const supersededSourceIds = turnoverDisplay.superseded_source_ids || []
          const allRelatedSourceIds = turnoverDisplay.all_related_source_ids.length
            ? turnoverDisplay.all_related_source_ids
            : Array.from(new Set([...activeSourceIds, ...supersededSourceIds]))

          const executionRole = roleKind === 'cleaner' ? 'cleaning' : (roleKind === 'executor' ? 'execution' : 'inspection')
          const executionSemantics = cleaningTaskExecutionSemantics({
            roleKind: executorInspection ? 'inspector' : roleKind,
            taskType: p.kind === 'turnover' ? null : p.a.task_type,
            inspectionScope,
          })
          const phaseHistory = rows.map((row) => ({
            source_id: String(row.__raw_id || ''),
            task_type: String(row.task_type || '').trim() || null,
            role: roleKind,
            status: String(row.raw_status || row.status || '').trim() || null,
            scheduled_date: String(row.__original_scheduled_date || row.task_date || row.__date || '').slice(0, 10) || null,
            work_record_state: row.__embedded_inspection_record_at
              ? 'completed'
              : (String(row.__work_record_state || '').trim() || null),
            occurred_at: String(row.__embedded_inspection_record_at || row.__work_record_at || row.key_handover?.completed_at || '').trim() || null,
            actor_user_id: String(row.__embedded_inspection_record_actor_user_id || row.__work_record_actor_user_id || '').trim() || null,
            actor_name: String(row.__work_record_actor_name || '').trim() || null,
          }))

          const mergedActionChildren = [linkedInspectionActionChild].filter(Boolean)
          const selfCompleteSourceStatus = authoritativeSelfCompleteSourceStatus({
            rawStatus: raw,
            cleaningSubmissionReady,
            completionPhotosSatisfied,
            sourceKeyHandoverCompleted,
            assigned: assigneeId,
            keyPhotoConfirmsCurrentProgress,
            isPendingReviewRecord: isWorkRecordGroup && workRecordState === 'pending_review',
          })
          const selfCompleteProgress = projectAuthoritativeSelfCompleteProgress({
            requireSelfComplete,
            roleKind,
            primaryKind: p.kind,
            businessIdentity,
            projectionSourceIds: activeSourceIds,
            primarySourceId,
            status: selfCompleteSourceStatus,
            canonicalPairBusinessIdentity: canonicalPair?.business_identity,
            canonicalPairSourceIds: canonicalPair?.source_ids,
            canonicalCheckoutSourceId: canonicalPair?.checkout?.__raw_id
              || canonicalPair?.checkout?.source_id
              || canonicalPair?.checkout?.id,
          })

          return {
            ...(mergedActionChildren.length ? { __merged_children: mergedActionChildren } : {}),
            ...(inspectionConflictSourceIds.length ? { __inspection_conflict_source_ids: inspectionConflictSourceIds } : {}),
            __manager_merge_isolation_key: managerMergeIsolationKey,
            __lockbox_video_confirms_current_state: lockboxVideoConfirmsCurrentState,
            __inspection_submission_pending: inspectionSubmissionPending,
            // Self-complete is an exact-source workflow: a related check-in or
            // checkout phase may share the canonical card, but its video must
            // not complete this cleaner's own handover step.
            key_handover: requireSelfComplete ? (p.a?.__source_key_handover || null) : keyHandover,
            id: outId,
            task_kind: roleKind === 'cleaner' ? 'cleaning' : (roleKind === 'executor' && !executorInspection ? 'execution' : 'inspection'),
            execution_role: executorInspection ? 'inspection' : executionRole,
            execution_semantics: executionSemantics,
            source_type: 'cleaning_tasks',
            execution_state: projectionExecutionState,
            business_identity: businessIdentity,
            phase_history: phaseHistory,
            source_id: primarySourceId,
            source_ids: activeSourceIds,
            active_source_ids: activeSourceIds,
            superseded_source_ids: supersededSourceIds,
            all_related_source_ids: allRelatedSourceIds,
            order_id: singleOrderId,
            order_id_checkout: checkoutOrderId,
            order_id_checkin: checkinOrderId,
            property_ready_for_guest_notification: propertyReadyForGuestNotification,
            property_id: propId,
            title: prop?.code || (propId ? String(propId) : primarySourceId),
            summary: displayMergeCheckinRow && !deferredInspectionHasCurrentDayCheckout
              ? `${checkinTime}入住`
              : (summary || null),
            has_checkin_task: p.kind === 'turnover' || p.kind === 'checkin' || nextCheckinsForCheckout.length > 0,
            checkin_time_note: checkoutCheckinTimeNote,
            scheduled_date: isWorkRecordGroup ? (originalScheduledDate || sourceScheduledDate) : date,
            ...(isWorkRecordGroup
              ? {
                  work_record_state: workRecordState,
                  work_record_date: workRecordDate || date,
                  ...(workRecordListDate ? { work_record_list_date: workRecordListDate } : {}),
                  original_scheduled_date: originalScheduledDate || sourceScheduledDate,
                  completed_at: workRecordAt || null,
                  completed_by_user_id: workRecordActorUserId || null,
                  completed_by_name: workRecordActorName || null,
                }
              : {}),
            start_time: displayMergeCheckinRow && !deferredInspectionHasCurrentDayCheckout
              ? null
              : (checkoutTime || null),
            end_time: checkinTime || null,
            task_type: p.kind === 'turnover' ? 'turnover' : String(p.a.task_type || ''),
            assignee_id: String(assigneeId || '').trim() || null,
            inspector_id: inspectorAssigned ? String(inspectorAssigned) : null,
            executor_id: roleKind === 'executor' ? (String(assigneeId || '').trim() || null) : null,
            executor_reorderable: roleKind === 'executor'
              && !isWorkRecordGroup
              && p.ids.length > 0
              && p.ids.every((sourceId) => rows.some((row) => (
                String(row.__raw_id || '') === String(sourceId)
                && row.__executor_reorderable === true
              ))),
            assignee_name: displayMergeCheckinRow
              ? (inspectorName || null)
              : (isWorkRecordGroup ? workRecordActorName : null) || executorName || cleanerName || inspectorName || null,
            executor_name: roleKind === 'executor' || (roleKind === 'inspector' && p.kind === 'checkin') ? (executorName || null) : null,
            status: statusOut,
            urgency: 'medium',
            sort_index,
            sort_index_cleaner,
            sort_index_inspector,
            old_code: oldCode,
            new_code: newCode,
            password_authority: {
              old_code_status: p.kind === 'checkout' || p.kind === 'turnover'
                ? (turnoverDisplay.old_code_authority_status || 'needs_review')
                : 'not_applicable',
              new_code_status: p.kind === 'checkin' || p.kind === 'turnover' || nextCheckinsForCheckout.length > 0
                ? (turnoverDisplay.new_code_authority_status || 'needs_review')
                : 'not_applicable',
              old_code_source_task_id: turnoverDisplay.old_code_source_task_id || null,
              old_code_source_order_id: turnoverDisplay.old_code_source_order_id || null,
              old_code_source_field: turnoverDisplay.old_code_source_field || null,
            },
            guest_special_request: guestSpecialRequest,
            guest_request_checkout: displayTurnoverDisplay.guest_request_checkout,
            guest_request_checkin: displayTurnoverDisplay.guest_request_checkin,
            guest_request_summary: displayTurnoverDisplay.guest_request_summary,
            guest_luggage: displayMergeCheckinRow
              ? (displayMergeCheckinRow.guest_luggage || null)
              : (p.a.guest_luggage || null),
            note: taskNote,
            inspection_mode: inspectionMode,
            inspection_scope: inspectionScope,
            inspection_due_date: inspectionDueDate,
            inspection_original_checkout_date: deferredCheckinArrangement?.original_checkout_date || null,
            deferred_inspection_merged: deferredInspectionExecutionDayProjection,
            deferred_inspection_current_day_checkout: deferredInspectionExecutionDayProjection
              ? deferredInspectionHasCurrentDayCheckout
              : null,
            deferred_inspection_effective_date: deferredInspectionExecutionDayProjection
              ? displayMergeArrangement.effective_inspection_date
              : null,
            inspection_action_task_id: pendingHandoverActionSourceId
              || (deferredCheckinArrangement && !arrangementHasConflict
                ? deferredCheckinArrangement.checkin_task_id
                : null),
            inspection_assignment_conflict: arrangementConflict,
            keys_required: keysRequired,
            keys_required_checkout: checkoutKeysOut,
            keys_required_checkin: checkinKeysOut,
            key_tags: {
              checkout_sets: checkoutKeysOut,
              checkin_sets: checkinKeysOut,
              show_checkout: (checkoutKeysOut ?? 0) >= 2,
              show_checkin: (checkinKeysOut ?? 0) >= 2,
            },
            checked_out_at: checkedOutAt,
            key_photo_url: hideUnattributedHistoricalMedia ? null : keyPhotoUrl,
            lockbox_video_url: hideUnattributedHistoricalMedia
              ? null
              : (canViewLockboxVideo
                  ? (requireSelfComplete ? (p.a?.__source_lockbox_video_url || null) : lockboxVideoUrl)
                  : null),
            restock_items: hideUnattributedHistoricalMedia ? [] : restockItems,
            completion_photos_ok: completionPhotosOk,
            cleaning_submission_ready: cleaningSubmissionReady,
            ...(inspectionWaitingForCleaning ? { inspection_waiting_for_cleaning: true } : {}),
            consumables_recorded: consumablesRecorded,
            source_key_handover_completed: sourceKeyHandoverCompleted,
            self_complete_progress: selfCompleteProgress,
            ...(completionPhotoException ? { completion_photo_exception: completionPhotoException } : {}),
            stayed_nights: stayedAndRemaining.stayed,
            remaining_nights: stayedAndRemaining.remaining,
            is_late_checkout: turnoverDisplay.is_late_checkout,
            is_early_checkin: turnoverDisplay.is_early_checkin,
            is_late_checkin: turnoverDisplay.is_late_checkin,
            display_conflicts: turnoverDisplay.conflicts,
            turnover_display: displayTurnoverDisplay,
            __key_handover_source_ids: keyHandoverSourceIds,
            __key_handover_source_rows: keyHandoverSourceRows,
            cleaner_name: cleanerName,
            inspector_name: inspectorName,
            property: prop,
          }
        }

        for (const [k, rows] of cleanerGroups) {
          const parts = k.split('|')
          const assigneeId = parts[2] === 'unassigned' ? '' : (parts[2] || '')
          out.push(buildMerged('cleaner', rows, assigneeId))
        }

        for (const [k, rows] of executorGroups) {
          const parts = k.split('|')
          const assigneeId = parts[2] === 'unassigned' ? '' : (parts[2] || '')
          if (!assigneeId && !managerCanSeeAllCleaningTaskPool) continue
          out.push(buildMerged('executor', rows, assigneeId))
        }

        for (const [k, rows] of reconciledInspectorGroups) {
          const parts = k.split('|')
          const assigneeId = parts[2] === 'unassigned' ? '' : (parts[2] || '')
          if (!assigneeId && !managerCanSeeAllCleaningTaskPool) continue
          out.push(buildMerged('inspector', rows, assigneeId))
        }
      }
    }

    if (!exactId && allowAllCleaningTasks) {
      const merged: any[] = []
      const byKey = new Map<string, any[]>()
      for (const it of out) {
        const isCleaning = String(it?.source_type || '') === 'cleaning_tasks'
        const recordDate = String(it?.work_record_list_date || it?.work_record_date || '').slice(0, 10)
        const d = String(recordDate || it?.scheduled_date || '').slice(0, 10)
        const code = String(it?.property?.code || '').trim()
        const pid = it?.property_id ? String(it.property_id) : ''
        const propKey = code || pid || String(it?.title || '').trim()
        const businessIdentity = String(it?.business_identity || '').trim()
          || cleaningTaskBusinessIdentity({ sourceId: it?.source_id })
        if (!isCleaning || !d || !propKey || !businessIdentity) {
          merged.push(it)
          continue
        }
        const k = `${d}|${businessIdentity}|${String(it.__manager_merge_isolation_key || '').trim()}`
        const arr = byKey.get(k) || []
        arr.push(it)
        byKey.set(k, arr)
      }

      const rankStatus = (s0: any) => {
        const s = String(s0 || '').trim().toLowerCase()
        if (!s) return 50
        if (s === 'in_progress') return 10
        if (s === 'to_hang_keys') return 12
        if (s === 'to_complete') return 13
        if (s === 'to_inspect') return 15
        if (s === 'to_clean') return 20
        if (s === 'checked_out') return 25
        if (s === 'keys_hung') return 80
        if (s === 'done') return 90
        return 60
      }

      for (const [k, arr0] of byKey) {
        const arr = (arr0 || []).filter(Boolean)
        if (!arr.length) continue
        const activeArr = arr.filter((x) => !String(x?.work_record_state || '').trim())
        const preferredPool = activeArr.length ? activeArr : arr
        const preferred = preferredPool.find((x) => String(x?.task_kind || '') === 'inspection') || preferredPool[0]
        const projectionExecutionState = workRecordProjectionExecutionState(arr, preferred?.source_id)
        const workRecordState = activeArr.length ? null : firstNonEmpty(...arr.map((x) => x.work_record_state))
        const hideUnattributedHistoricalMedia = workRecordState === 'reassigned'
        const workRecordActorUserId = activeArr.length
          ? null
          : firstNonEmpty(...arr.map((x) => x.completed_by_user_id), ...arr.map((x) => x.assignee_id))
        const maxNight = (values: any[]) => {
          const nums = values
            .map((value) => (value == null ? null : Number(value)))
            .filter((value): value is number => Number.isFinite(value as any))
            .map((value) => Math.max(0, Math.trunc(value)))
          return nums.length ? Math.max(...nums) : null
        }
        const minPositiveNumber = (values: any[]) => {
          const nums = values
            .map((value) => (value == null ? null : Number(value)))
            .filter((value): value is number => value != null && Number.isFinite(value as any) && value > 0)
            .map((value) => Math.trunc(value))
          return nums.length ? Math.min(...nums) : null
        }
        const keyParts = k.split('|')
        const [d, businessIdentity] = keyParts
        const mergeIdentity = keyParts.slice(2).join('|') || null
        const propKey = String(preferred?.property?.code || preferred?.property_id || preferred?.title || '').trim() || 'unknown'
        const mergedTurnoverDisplay = mergeCleaningTurnoverDisplays(preferredPool.map((x) => x.turnover_display))
        const managerTimingAuthority = deferredInspectionManagerTimingAuthority(preferredPool, mergedTurnoverDisplay)
        const deferredInspectionMerged = managerTimingAuthority.deferredInspectionMerged
        const deferredInspectionCurrentDayCheckout = managerTimingAuthority.currentDayCheckout
        const managerTurnoverDisplay = managerTimingAuthority.turnoverDisplay
        const activeSourceIds = Array.from(
          new Set(arr.flatMap((x) => (Array.isArray(x?.active_source_ids) ? x.active_source_ids : (Array.isArray(x?.source_ids) ? x.source_ids : [])))),
        )
        const sourceRowsById = new Map<string, any>()
        for (const sourceRow of arr.flatMap((task) => (
          Array.isArray(task?.__key_handover_source_rows) ? task.__key_handover_source_rows : []
        ))) {
          const sourceId = String(sourceRow?.__raw_id || '').trim()
          if (sourceId) sourceRowsById.set(sourceId, sourceRow)
        }
        const canonicalManagerSources = canonicalKeyHandoverSourceIdsForProjection(
          Array.from(sourceRowsById.values()),
          activeSourceIds,
        )
        const keyHandover = mergeCleaningKeyHandoverProjections(arr, canonicalManagerSources)
        const supersededSourceIds = Array.from(new Set(arr.flatMap((x) => (Array.isArray(x?.superseded_source_ids) ? x.superseded_source_ids : []))))
        const allRelatedSourceIds = Array.from(
          new Set([
            ...activeSourceIds,
            ...supersededSourceIds,
            ...arr.flatMap((x) => (Array.isArray(x?.all_related_source_ids) ? x.all_related_source_ids : [])),
          ]),
        )
        const srcIds = activeSourceIds
        const cleaningTaskIds = Array.from(
          new Set(preferredPool.filter((x) => String(x?.task_kind || '') === 'cleaning').flatMap((x) => (Array.isArray(x?.active_source_ids) ? x.active_source_ids : (Array.isArray(x?.source_ids) ? x.source_ids : [])))),
        )
        const inspectionTaskIds = Array.from(
          new Set(preferredPool.filter((x) => String(x?.task_kind || '') === 'inspection').flatMap((x) => (Array.isArray(x?.active_source_ids) ? x.active_source_ids : (Array.isArray(x?.source_ids) ? x.source_ids : [])))),
        )
        const executionTaskIds = Array.from(
          new Set(preferredPool.filter((x) => String(x?.task_kind || '') === 'execution').flatMap((x) => (Array.isArray(x?.active_source_ids) ? x.active_source_ids : (Array.isArray(x?.source_ids) ? x.source_ids : [])))),
        )
        const cleaningStatus = (preferredPool.find((x) => String(x?.task_kind || '') === 'cleaning') || null)?.status || null
        const inspectionStatus = (preferredPool.find((x) => String(x?.task_kind || '') === 'inspection') || null)?.status || null
        const executionStatus = (preferredPool.find((x) => String(x?.task_kind || '') === 'execution') || null)?.status || null
        const hasCleaningExecution = cleaningTaskIds.length > 0
        const hasInspectionExecution = inspectionTaskIds.length > 0
        const hasKeyHandoverExecution = executionTaskIds.length > 0
        const executionRole = hasKeyHandoverExecution
          ? 'execution'
          : hasCleaningExecution && hasInspectionExecution
          ? 'mixed'
          : hasCleaningExecution
            ? 'cleaning'
            : 'inspection'
        const hasCheckoutSide = !managerTimingAuthority.checkoutTimingAuthoritative
          ? false
          : !!firstNonEmpty(
              mergedTurnoverDisplay?.checkout_time,
              mergedTurnoverDisplay?.checkout_order_id,
              mergedTurnoverDisplay?.old_code,
              ...arr.map((x) => String(x?.task_type || '').trim().toLowerCase() === 'checkout_clean' ? 'checkout_clean' : null),
              ...arr.map((x) => x.keys_required_checkout),
            )
        const hasCheckinSide = !!firstNonEmpty(
          mergedTurnoverDisplay?.checkin_time,
          mergedTurnoverDisplay?.checkin_order_id,
          mergedTurnoverDisplay?.new_code,
          ...arr.map((x) => String(x?.task_type || '').trim().toLowerCase() === 'checkin_clean' ? 'checkin_clean' : null),
          ...arr.map((x) => x.keys_required_checkin),
        )
        const isTurnoverCard = hasCheckoutSide && hasCheckinSide
        const taskTypeOut = isTurnoverCard ? 'turnover' : String(preferred?.task_type || '')
        const startTime = !managerTimingAuthority.checkoutTimingAuthoritative
          ? null
          : firstNonEmpty(mergedTurnoverDisplay?.checkout_time, ...arr.map((x) => x.start_time))
        const endTime = firstNonEmpty(mergedTurnoverDisplay?.checkin_time, ...arr.map((x) => x.end_time))
        const keyPhotoUrl = firstNonEmpty(...arr.map((x) => x.key_photo_url))
        const lockboxVideoUrl = firstNonEmpty(...arr.map((x) => x.lockbox_video_url))
        const lockboxVideoConfirmsCurrentState = keyHandover?.state === 'completed'
        const oldCode = mergedTurnoverDisplay
          ? mergedTurnoverDisplay.old_code
          : firstNonEmpty(
              ...arr
                .filter((x) => String(x?.task_type || '').trim().toLowerCase() === 'checkout_clean')
                .map((x) => x.old_code),
            )
        const newCode = mergedTurnoverDisplay
          ? mergedTurnoverDisplay.new_code
          : firstNonEmpty(
              ...arr
                .filter((x) => String(x?.task_type || '').trim().toLowerCase() === 'checkin_clean')
                .map((x) => x.new_code),
            )
        const keysRequired = Math.max(...arr.map((x) => (x?.keys_required == null ? 1 : Number(x.keys_required))).filter((x) => Number.isFinite(x) && x > 0), 1)
        const checkoutKeys = Math.max(
          ...arr.map((x) => (x?.keys_required_checkout == null ? 0 : Number(x.keys_required_checkout))).filter((x) => Number.isFinite(x) && x > 0),
          0,
        )
        const checkinKeys = Math.max(
          ...arr.map((x) => (x?.keys_required_checkin == null ? 0 : Number(x.keys_required_checkin))).filter((x) => Number.isFinite(x) && x > 0),
          0,
        )
        const orderIdCheckin = firstNonEmpty(
          mergedTurnoverDisplay?.checkin_order_id,
          ...arr.map((x) => x.order_id_checkin),
          ...arr.map((x) => (String(x?.task_type || '').trim().toLowerCase() === 'checkin_clean' ? x.order_id : null)),
        )
        const orderIdCheckout = firstNonEmpty(
          mergedTurnoverDisplay?.checkout_order_id,
          ...arr.map((x) => x.order_id_checkout),
          ...arr.map((x) => (String(x?.task_type || '').trim().toLowerCase() === 'checkout_clean' ? x.order_id : null)),
        )
        const checkoutKeysOut = mergedTurnoverDisplay?.keys_required_checkout ?? (checkoutKeys ? clampInt(checkoutKeys, 1, 2) : null)
        const checkinKeysOut = mergedTurnoverDisplay?.keys_required_checkin ?? (checkinKeys ? clampInt(checkinKeys, 1, 2) : null)
        const stayedNights = mergedTurnoverDisplay?.stayed_nights ?? maxNight(arr.map((x) => x.stayed_nights))
        const remainingNights = mergedTurnoverDisplay?.remaining_nights ?? maxNight(arr.map((x) => x.remaining_nights))
        const checkedOutAtMerged = firstNonEmpty(...arr.map((x) => x.checked_out_at))
        const personnelRows = activeArr.length ? activeArr : arr
        const cleanerName = firstNonEmpty(...personnelRows.map((x) => x.cleaner_name))
        const inspectorName = firstNonEmpty(...personnelRows.map((x) => x.inspector_name))
        const executorName = firstNonEmpty(
          ...personnelRows
            .filter((x) => String(x?.task_kind || '') === 'execution')
            .map((x) => x.executor_name || x.assignee_name || x.cleaner_name || x.inspector_name),
        )
        const cleanerAssigneeId = firstNonEmpty(
          ...preferredPool
            .filter((x) => String(x?.task_kind || '') === 'cleaning')
            .map((x) => x.assignee_id),
          ...preferredPool
            .filter((x) => String(x?.task_kind || '') === 'cleaning')
            .map((x) => x.__assignee_cleaner),
        )
        const inspectorAssigneeId = firstNonEmpty(
          ...preferredPool
            .filter((x) => String(x?.task_kind || '') === 'inspection')
            .map((x) => x.inspector_id || x.assignee_id),
          ...preferredPool
            .filter((x) => String(x?.task_kind || '') === 'inspection')
            .map((x) => x.__assignee_inspector),
        )
        const executionAssigneeId = firstNonEmpty(
          ...preferredPool
            .filter((x) => String(x?.task_kind || '') === 'execution')
            .map((x) => x.assignee_id || x.__assignee_executor),
        )
        const inspectionPlan = mergeInspectionPlan(
          preferredPool.map((x) => ({
            task_type: x.task_type,
            inspection_mode: x.inspection_mode,
            inspection_due_date: x.inspection_due_date,
            inspector_id: x.inspector_id,
            status: x.status,
          })),
        )
        const inspectionMode = inspectionPlan.inspectionMode
        const inspectionDueDate = inspectionPlan.inspectionDueDate
        const inspectionScope = isTurnoverCard
          ? null
          : normalizeInspectionScope(
              arr.find((x) => String(x?.task_type || '').trim().toLowerCase() === 'checkin_clean')?.inspection_scope,
            )
        const authoritativeSelfCompleteProgress = resolveAuthoritativeSelfCompleteManagerProgress({
          rows: preferredPool,
          businessIdentity,
          inspectionMode,
          isTurnoverCard,
        })
        const executionSemantics = cleaningTaskExecutionSemantics({
          roleKind: executionRole,
          taskType: taskTypeOut || preferred?.task_type,
          inspectionScope,
          hasCleaningExecution,
          hasInspectionExecution,
          hasKeyHandoverExecution,
        })
        const phaseHistorySeen = new Set<string>()
        const phaseHistory = arr
          .flatMap((task) => Array.isArray(task?.phase_history) ? task.phase_history : [])
          .filter((phase) => {
            const key = [
              phase?.source_id,
              phase?.role,
              phase?.status,
              phase?.work_record_state,
              phase?.occurred_at,
              phase?.actor_user_id,
            ].map((value) => String(value || '')).join('|')
            if (phaseHistorySeen.has(key)) return false
            phaseHistorySeen.add(key)
            return true
          })
        const restockItems: any[] = []
        const seenRestock = new Set<string>()
        for (const it of arr.flatMap((x) => (Array.isArray(x?.restock_items) ? x.restock_items : []))) {
          const iid = String(it?.item_id || it?.label || '').trim()
          if (!iid) continue
          if (seenRestock.has(iid)) continue
          seenRestock.add(iid)
          restockItems.push(it)
        }
        const cleaningStatusKey = String(cleaningStatus || '').trim().toLowerCase()
        const inspectionStatusKey = String(inspectionStatus || '').trim().toLowerCase()
        const cleaningFinished = ['done', 'completed', 'ready', 'cleaned', 'restock_pending', 'restocked', 'inspected'].includes(cleaningStatusKey)
        const inspectionPending = ['todo', 'pending', 'unassigned', 'assigned'].includes(inspectionStatusKey)
        const mergedStatusCandidates = [cleaningStatus, inspectionStatus]
          .filter((value) => String(value || '').trim())
          .sort((a: any, b: any) => rankStatus(a) - rankStatus(b))
        const inspectionSubmissionPending = activeArr.some((task) => task.__inspection_submission_pending === true)
        const statusOut = inspectionSubmissionPending ? 'to_inspect' : selfCompleteAwareManagerStatus({
          authoritativeProgress: authoritativeSelfCompleteProgress,
          lockboxVideoConfirmsCurrentState,
          cleaningFinished,
          inspectionPending,
          mergedStatusCandidates,
          fallbackStatuses: arr
            .map((x) => x.status)
            .sort((a: any, b: any) => rankStatus(a) - rankStatus(b)),
        })
        const sortIndexCleaner = minPositiveNumber(arr.map((x) => x.sort_index_cleaner))
        const sortIndexInspector = minPositiveNumber(arr.map((x) => x.sort_index_inspector))
        const sortIndex = minPositiveNumber([sortIndexCleaner, sortIndexInspector, ...arr.map((x) => x.sort_index)])
        const cleaningSubmissionReady = arr.length > 0 && arr.every((x) => x.cleaning_submission_ready === true)
        const propertyReadyForGuestNotification = arr.some((x) => x.property_ready_for_guest_notification === true || String(x?.status || '').trim().toLowerCase() === 'ready')

        const inspectionAssignmentConflicts = arr
          .map((child) => child?.inspection_assignment_conflict)
          .filter(Boolean)
        const inspectionConflictSourceIds = Array.from(new Set([
          ...arr.flatMap((child) => Array.isArray(child?.__inspection_conflict_source_ids)
            ? child.__inspection_conflict_source_ids.map((value: unknown) => String(value || '').trim()).filter(Boolean)
            : []),
          ...deferredInspectionConflictSourceIds(inspectionAssignmentConflicts),
        ]))

        merged.push({
          ...preferred,
          __manager_merge_isolation_key: mergeIdentity || null,
          __lockbox_video_confirms_current_state: lockboxVideoConfirmsCurrentState,
          __key_handover_source_ids: canonicalManagerSources,
          __key_handover_source_rows: Array.from(sourceRowsById.values()),
          key_handover: keyHandover,
          __merged_children: (activeArr.length ? activeArr : arr).flatMap((child) => [
            child,
            ...(Array.isArray(child?.__merged_children) ? child.__merged_children : []),
          ]),
          id: `cleaning_tasks_merged:${d}:${encodeURIComponent(businessIdentity)}${workRecordState ? `:record:${workRecordState}:${workRecordActorUserId || 'unassigned'}` : ''}${mergeIdentity ? `:${encodeURIComponent(mergeIdentity)}` : ''}`,
          business_identity: businessIdentity,
          phase_history: phaseHistory,
          start_time: startTime || null,
          end_time: endTime || null,
          task_type: taskTypeOut || preferred?.task_type || null,
          execution_state: projectionExecutionState,
          task_kind: hasKeyHandoverExecution
            ? 'execution'
            : authoritativeSelfCompleteProgress
              ? 'cleaning'
            : preferredPool.some((x) => String(x?.task_kind || '') === 'inspection')
              ? 'inspection'
              : 'cleaning',
          execution_role: executionRole,
          execution_semantics: executionSemantics,
          source_ids: srcIds.length ? srcIds : (Array.isArray(preferred?.source_ids) ? preferred.source_ids : undefined),
          active_source_ids: activeSourceIds,
          superseded_source_ids: supersededSourceIds,
          all_related_source_ids: allRelatedSourceIds,
          cleaning_task_ids: cleaningTaskIds,
          inspection_task_ids: inspectionTaskIds,
          execution_task_ids: executionTaskIds,
          cleaning_status: cleaningStatus,
          cleaning_submission_ready: cleaningSubmissionReady,
          inspection_status: inspectionStatus,
          execution_status: executionStatus,
          assignee_id: cleanerAssigneeId || inspectorAssigneeId || executionAssigneeId || null,
          assignee_name: cleanerName || inspectorName || executorName || null,
          executor_name: executorName || null,
          executor_id: executionAssigneeId || null,
          cleaner_id: cleanerAssigneeId || null,
          inspector_id: inspectorAssigneeId || null,
          status: statusOut,
          self_complete_progress: authoritativeSelfCompleteProgress,
          checked_out_at: checkedOutAtMerged || null,
          sort_index: sortIndex,
          sort_index_cleaner: sortIndexCleaner,
          sort_index_inspector: sortIndexInspector,
          key_photo_url: hideUnattributedHistoricalMedia ? null : keyPhotoUrl,
          lockbox_video_url: hideUnattributedHistoricalMedia ? null : (canViewLockboxVideo ? lockboxVideoUrl : null),
          old_code: oldCode || null,
          new_code: newCode || null,
          password_authority: {
            ...(preferred?.password_authority || {}),
            old_code_status: hasCheckoutSide
              ? (mergedTurnoverDisplay?.old_code_authority_status || 'needs_review')
              : 'not_applicable',
            new_code_status: hasCheckinSide
              ? (mergedTurnoverDisplay?.new_code_authority_status || 'needs_review')
              : 'not_applicable',
            old_code_source_task_id: mergedTurnoverDisplay?.old_code_source_task_id || null,
            old_code_source_order_id: mergedTurnoverDisplay?.old_code_source_order_id || null,
            old_code_source_field: mergedTurnoverDisplay?.old_code_source_field || null,
          },
          guest_request_checkout: mergedTurnoverDisplay?.guest_request_checkout || null,
          guest_request_checkin: mergedTurnoverDisplay?.guest_request_checkin || null,
          guest_request_summary: mergedTurnoverDisplay?.guest_request_summary || null,
          guest_special_request: mergedTurnoverDisplay?.guest_request_summary || preferred?.guest_special_request || null,
          order_id: null,
          order_id_checkin: orderIdCheckin || null,
          order_id_checkout: orderIdCheckout || null,
          property_ready_for_guest_notification: propertyReadyForGuestNotification,
          inspection_mode: inspectionMode,
          inspection_scope: inspectionScope,
          inspection_due_date: inspectionDueDate,
          inspection_original_checkout_date: firstNonEmpty(...arr.map((x) => x.inspection_original_checkout_date)) || null,
          deferred_inspection_merged: deferredInspectionMerged,
          deferred_inspection_current_day_checkout: deferredInspectionCurrentDayCheckout,
          deferred_inspection_effective_date: deferredInspectionMerged
            ? firstNonEmpty(...arr.map((x) => x.deferred_inspection_effective_date)) || null
            : null,
          inspection_action_task_id: firstNonEmpty(...arr.map((x) => x.inspection_action_task_id)) || null,
          inspection_assignment_conflict: inspectionAssignmentConflicts[0] || null,
          ...(inspectionConflictSourceIds.length ? { __inspection_conflict_source_ids: inspectionConflictSourceIds } : {}),
          keys_required: keysRequired,
          keys_required_checkout: checkoutKeysOut,
          keys_required_checkin: checkinKeysOut,
          key_tags: {
            checkout_sets: checkoutKeysOut,
            checkin_sets: checkinKeysOut,
            show_checkout: (checkoutKeysOut ?? 0) >= 2,
            show_checkin: (checkinKeysOut ?? 0) >= 2,
          },
          cleaner_name: hasKeyHandoverExecution && !hasCleaningExecution ? null : cleanerName,
          inspector_name: inspectorName,
          restock_items: hideUnattributedHistoricalMedia ? [] : restockItems,
          stayed_nights: stayedNights,
          remaining_nights: remainingNights,
          is_late_checkout: !managerTimingAuthority.checkoutTimingAuthoritative
            ? false
            : !!mergedTurnoverDisplay?.is_late_checkout,
          is_early_checkin: !!mergedTurnoverDisplay?.is_early_checkin,
          is_late_checkin: !!mergedTurnoverDisplay?.is_late_checkin,
          display_conflicts: mergedTurnoverDisplay?.conflicts || [],
          turnover_display: managerTurnoverDisplay || preferred?.turnover_display || null,
        })
      }

      out.length = 0
      out.push(...merged)
    }
    if (!exactId) {
      markCleaningPoolStep('assembly')
      workTasksTimings.push(`cleaning_pool:${Date.now() - cleaningPoolStartedAt}`)
      workTasksLastStepAt = Date.now()
    }

    const visibleOut = projectDailyTaskListItems(out, {
      includeManagerUnassignedOffline: managerCanSeeAllTaskPool,
      includeManagerUnassignedStayoverCleaning: managerCanSeeAllTaskPool,
    }).map((task) => ({
      ...task,
      ...projectDailyTaskStats(task, {
        includeManagerUnassignedOffline: managerCanSeeAllTaskPool,
        includeManagerUnassignedStayoverCleaning: managerCanSeeAllTaskPool,
      }),
    }))

    visibleOut.sort((a, b) => {
      const ad = String(a.work_record_list_date || a.work_record_date || a.scheduled_date || '')
      const bd = String(b.work_record_list_date || b.work_record_date || b.scheduled_date || '')
      const d = ad.localeCompare(bd)
      if (d) return d
      const ai = a.sort_index == null ? Number.POSITIVE_INFINITY : Number(a.sort_index)
      const bi = b.sort_index == null ? Number.POSITIVE_INFINITY : Number(b.sort_index)
      const o = ai - bi
      if (o) return o
      const aIsCleaning = String(a.source_type || '') === 'cleaning_tasks'
      const bIsCleaning = String(b.source_type || '') === 'cleaning_tasks'
      if (aIsCleaning && bIsCleaning && allowAll) {
        const aa = String(a.assignee_id || '')
        const ba = String(b.assignee_id || '')
        const u0 = aa.localeCompare(ba)
        if (u0) return u0
      }
      if (!(aIsCleaning && bIsCleaning)) {
        const ur = urgencyRank(String(b.urgency || '')) - urgencyRank(String(a.urgency || ''))
        if (ur) return ur
      }
      return String(a.title || '').localeCompare(String(b.title || ''))
    })
    markWorkTasksStep('filter_sort')

    const guestReadyStatesByOrder = canViewGuestReadyNotification || visibleOut.some((task) => task?.work_record_read_only === true)
      ? await loadGuestReadyNotificationOrderStates(
          pgPool,
          visibleOut
            .map((task) => task?.order_id_checkin),
        )
      : new Map<string, any>()
    const guestReadyTaskIdByResponseId = new Map<string, string>()
    for (const task of visibleOut) {
      const orderId = String(task?.order_id_checkin || '').trim()
      const orderState = orderId ? guestReadyStatesByOrder.get(orderId) : null
      const taskId = String(orderState?.current_checkin_task_id || guestReadyCheckinTaskId(task) || '').trim()
      if (taskId) guestReadyTaskIdByResponseId.set(String(task?.id || ''), taskId)
    }
    const guestReadyStatesByTask = canViewGuestReadyNotification
      ? await loadGuestReadyNotificationTaskStates(pgPool, Array.from(guestReadyTaskIdByResponseId.values()))
      : new Map<string, any>()
    markWorkTasksStep('guest_ready_notification')

    const manualParticipantsByRef = await loadManualWorkTaskParticipantsByRef(visibleOut)
    markWorkTasksStep('manual_participants')
    const canManageMaintenanceWorkflow = await userHasAnyPerm(user, [MAINTENANCE_WORKFLOW_MANAGE_PERMISSION])
    const responseOut = visibleOut.map((task) => {
      const isProjectedWorkRecord = task.work_record_read_only === true
      const projectedReadOnlyViews = workRecordReadOnlyViews(task, user, userId)
      const orderIdCheckin = String(task?.order_id_checkin || '').trim()
      const guestReadyState = orderIdCheckin ? guestReadyStatesByOrder.get(orderIdCheckin) : null
      const guestReadyTaskId = guestReadyTaskIdByResponseId.get(String(task?.id || '')) || ''
      const guestReadyTaskState = guestReadyTaskId ? guestReadyStatesByTask.get(guestReadyTaskId) : null
      const currentCheckin = guestReadyState?.current_checkin_count === 1
      const notificationBindingCurrent = isGuestReadyNotificationRequirementBindingCurrent({
        notifiedCheckinTaskId: guestReadyState?.notified_checkin_task_id,
        notifiedRequirementVersion: guestReadyState?.notified_requirement_version,
        currentCheckinTaskId: guestReadyState?.current_checkin_task_id,
        currentRequirementVersion: guestReadyState?.current_requirement_version,
        notifiedAt: guestReadyState?.notified_at,
        latestLegacyAssignmentChangedAt: guestReadyState?.latest_legacy_assignment_changed_at,
      })
      const canProjectGuestContext = (!isProjectedWorkRecord && canViewGuestReadyNotification)
        || (isProjectedWorkRecord && projectedReadOnlyViews.guest_context)
      const priorTaskNotification = canViewGuestReadyNotification && orderIdCheckin && guestReadyTaskState
        ? buildPriorTaskGuestReadyNotification({
            taskId: guestReadyTaskId,
            notifiedAt: guestReadyTaskState.notified_at,
            notifiedByUserId: guestReadyTaskState.notified_by_user_id,
            notifiedByName: guestReadyTaskState.notified_by_name,
            version: guestReadyTaskState.version,
            lastAction: guestReadyTaskState.last_action,
            lastActionAt: guestReadyTaskState.last_action_at,
            lastActorUserId: guestReadyTaskState.last_actor_user_id,
            lastActorName: guestReadyTaskState.last_actor_name,
          })
        : null
      const guestReadyOutsideKey = canProjectGuestContext && orderIdCheckin
        ? buildGuestReadyOutsideKeyProjection({
            orderId: orderIdCheckin,
            required: guestReadyState?.outside_key_required,
            registeredAt: guestReadyState?.outside_key_registered_at,
            registeredByUserId: guestReadyState?.outside_key_registered_by_user_id,
            registeredByName: guestReadyState?.outside_key_registered_by_name,
            version: guestReadyState?.version,
            currentCheckin,
          })
        : null
      const guestReadyNotification = canProjectGuestContext && orderIdCheckin
        ? buildGuestReadyNotificationProjection({
            orderId: orderIdCheckin,
            notifiedAt: guestReadyState?.notified_at,
            notifiedByUserId: guestReadyState?.notified_by_user_id,
            notifiedByName: guestReadyState?.notified_by_name,
            version: guestReadyState?.version,
            propertyReady: hasCurrentGuestReadyReadinessEvidence({
              propertyReady: task?.property_ready_for_guest_notification === true,
              currentCheckinTaskKeyHandoverComplete: guestReadyTaskState?.key_handover_complete === true,
            }),
            currentCheckin,
            automaticEarlyArrival: task?.is_early_checkin === true,
            outsideKeyRequired: guestReadyOutsideKey?.required === true,
            notificationBindingCurrent,
            includeAllOrderBoundCheckins: canViewGuestReadyNotification,
            priorTaskNotification,
          })
        : canProjectGuestContext && canViewGuestReadyNotification && guestReadyTaskId
          ? buildTaskGuestReadyNotificationProjection({
              taskId: guestReadyTaskId,
              notifiedAt: guestReadyTaskState?.notified_at,
              notifiedByUserId: guestReadyTaskState?.notified_by_user_id,
              notifiedByName: guestReadyTaskState?.notified_by_name,
              version: guestReadyTaskState?.version,
              lastAction: guestReadyTaskState?.last_action,
              lastActionAt: guestReadyTaskState?.last_action_at,
              lastActorUserId: guestReadyTaskState?.last_actor_user_id,
              lastActorName: guestReadyTaskState?.last_actor_name,
              keyHandoverComplete: guestReadyTaskState?.key_handover_complete === true,
              currentUnlinkedCheckin: isCurrentGuestReadyNotificationBusinessDate(
                task?.work_record_date || task?.scheduled_date,
              ),
              notificationBindingCurrent: guestReadyTaskState?.notification_binding_current === true,
            })
          : null
      const taskWithGuestState = {
        ...task,
        ...(guestReadyNotification ? { guest_ready_notification: guestReadyNotification } : {}),
        ...(guestReadyOutsideKey ? { guest_ready_outside_key: guestReadyOutsideKey } : {}),
      }
      const taskWithParticipants = isProjectedWorkRecord
        ? taskWithGuestState
        : attachWorkTaskParticipants(taskWithGuestState, manualParticipantsByRef)
      const isWorkRecord = taskWithParticipants.work_record_read_only === true
      const readOnlyViews = isProjectedWorkRecord
        ? projectedReadOnlyViews
        : workRecordReadOnlyViews(taskWithParticipants, user, userId)
      const mergedChildren = Array.isArray((task as any).__merged_children) ? (task as any).__merged_children : []
      const payload = buildWorkTaskActionPayload(taskWithParticipants, actionContext)
      const blockedInspectionSourceIds = new Set<string>([
        ...(Array.isArray((task as any).__inspection_conflict_source_ids)
          ? (task as any).__inspection_conflict_source_ids
          : []),
        ...deferredInspectionConflictSourceIds([(task as any).inspection_assignment_conflict]),
      ].map((value) => String(value || '').trim()).filter(Boolean))
      const actionGroups = [payload.available_actions || []]
      if (isWorkRecord) {
        const canReportHistoricalFeedback = readOnlyViews.feedback_report
          && actionContext.permissions.includes('cleaning_app.issues.report')
        const recordActions: any[] = []
        if (taskWithParticipants.consumables_recorded === true && readOnlyViews.feedback_source_id) {
          recordActions.push({
            id: 'fill_supplies',
            label: '补品记录',
            placement: 'primary',
            enabled: false,
            disabled_reason: 'task_completed',
            read_only: true,
            target: 'SuppliesForm',
            intent: 'cleaning',
            source_type: 'cleaning_tasks',
            source_id: readOnlyViews.feedback_source_id,
          })
        }
        if (readOnlyViews.feedback_history && readOnlyViews.feedback_source_id) {
          recordActions.push({
              id: 'report_issue',
              label: canReportHistoricalFeedback ? '问题反馈与报修记录' : '查看报修记录',
              placement: 'more',
              enabled: true,
              read_only: !canReportHistoricalFeedback,
              target: 'FeedbackForm',
              intent: 'issue',
              source_type: 'cleaning_tasks',
              source_id: readOnlyViews.feedback_source_id,
            })
        }
        recordActions.push(...guestReadyNotificationWorkRecordActions(payload.available_actions, {
          sourceType: guestReadyNotification?.source_type,
          sourceId: guestReadyNotification?.source_id,
          canManage: canViewGuestReadyNotification,
          canViewGuestContext: readOnlyViews.guest_context,
          workRecordDate: taskWithParticipants.work_record_date || taskWithParticipants.scheduled_date || taskWithParticipants.date,
          workRecordState: taskWithParticipants.work_record_state,
        }))
        payload.available_actions = recordActions
        payload.capabilities = {
          ...payload.capabilities,
          participant_actions: [],
          base_permissions: {
            start: false,
            finish: false,
            inspect: false,
            media_upload: false,
            issue_report: canReportHistoricalFeedback,
          },
        }
      } else if (mergedChildren.length) {
        const participantActions = new Set(payload.capabilities.participant_actions || [])
        const participantSources = new Set(payload.capabilities.participant_sources || [])
        for (const child of mergedChildren) {
          const childWithParticipants = attachWorkTaskParticipants(child, manualParticipantsByRef)
          const childPayload = buildWorkTaskActionPayload(childWithParticipants, actionContext)
          for (const id of childPayload.capabilities.participant_actions || []) participantActions.add(id)
          for (const source of childPayload.capabilities.participant_sources || []) participantSources.add(source)
          actionGroups.push(childPayload.available_actions || [])
        }
        payload.capabilities = {
          ...payload.capabilities,
          is_task_participant: payload.capabilities.is_task_participant || participantActions.size > 0,
          participant_actions: Array.from(participantActions).sort(),
          participant_sources: Array.from(participantSources).sort(),
        }
      }
      if (!isWorkRecord) {
        payload.available_actions = mergeDeferredInspectionAwareActions(actionGroups, blockedInspectionSourceIds)
      }
      const {
        __merged_children,
        __inspection_conflict_source_ids,
        __manager_merge_isolation_key,
        __lockbox_video_confirms_current_state,
        __inspection_submission_pending,
        __key_handover_source_ids,
        __key_handover_source_rows,
        property_ready_for_guest_notification,
        ...cleanTask
      } = taskWithParticipants as any
      const canonicalReadOnlyMediaSourceIds = Array.from(new Set(
        (Array.isArray(__key_handover_source_ids) ? __key_handover_source_ids : [])
          .map((value: unknown) => String(value || '').trim())
          .filter(Boolean),
      )).slice(0, 2)
      const directReadOnlyMediaSourceIds = Array.from(new Set([
        ...(Array.isArray(cleanTask.active_source_ids) ? cleanTask.active_source_ids : []),
        ...(Array.isArray(cleanTask.source_ids) ? cleanTask.source_ids : []),
        cleanTask.source_id,
      ].map((value: unknown) => String(value || '').trim()).filter(Boolean))).slice(0, 2)
      const readOnlyMediaSourceIds = canonicalReadOnlyMediaSourceIds.length
        ? canonicalReadOnlyMediaSourceIds
        : directReadOnlyMediaSourceIds
      const sanitizedTurnoverDisplay = isWorkRecord && cleanTask.turnover_display
        ? {
            ...cleanTask.turnover_display,
            old_code: readOnlyViews.lock_codes ? cleanTask.turnover_display.old_code ?? null : null,
            new_code: readOnlyViews.lock_codes ? cleanTask.turnover_display.new_code ?? null : null,
            guest_request_checkout: readOnlyViews.guest_context ? cleanTask.turnover_display.guest_request_checkout ?? null : null,
            guest_request_checkin: readOnlyViews.guest_context ? cleanTask.turnover_display.guest_request_checkin ?? null : null,
            guest_request_summary: readOnlyViews.guest_context ? cleanTask.turnover_display.guest_request_summary ?? null : null,
            conflicts: Array.isArray(cleanTask.turnover_display.conflicts)
              ? cleanTask.turnover_display.conflicts.filter((conflict: any) => ![
                  'old_code',
                  'new_code',
                  'guest_special_request',
                ].includes(String(conflict?.field || '').trim().toLowerCase()))
              : [],
          }
        : cleanTask.turnover_display
      const responseTask = isWorkRecord
        ? {
            ...cleanTask,
            old_code: readOnlyViews.lock_codes ? cleanTask.old_code ?? null : null,
            new_code: readOnlyViews.lock_codes ? cleanTask.new_code ?? null : null,
            guest_special_request: readOnlyViews.guest_context ? cleanTask.guest_special_request ?? null : null,
            guest_request_checkout: readOnlyViews.guest_context ? cleanTask.guest_request_checkout ?? null : null,
            guest_request_checkin: readOnlyViews.guest_context ? cleanTask.guest_request_checkin ?? null : null,
            guest_request_summary: readOnlyViews.guest_context ? cleanTask.guest_request_summary ?? null : null,
            order_note: readOnlyViews.guest_context ? cleanTask.order_note ?? null : null,
            guest_luggage: readOnlyViews.guest_context ? cleanTask.guest_luggage ?? null : null,
            guest_ready_notification: readOnlyViews.guest_context ? cleanTask.guest_ready_notification ?? null : null,
            guest_ready_outside_key: readOnlyViews.guest_context ? cleanTask.guest_ready_outside_key ?? null : null,
            turnover_display: sanitizedTurnoverDisplay,
            property: cleanTask.property
              ? {
                  ...cleanTask.property,
                  access_guide_link: readOnlyViews.property_access ? cleanTask.property.access_guide_link : null,
                  wifi_ssid: readOnlyViews.property_access ? cleanTask.property.wifi_ssid : null,
                  wifi_password: readOnlyViews.property_access ? cleanTask.property.wifi_password : null,
                  router_location: readOnlyViews.property_access ? cleanTask.property.router_location : null,
                }
              : null,
            read_only_views: {
              ...readOnlyViews,
              media_source_ids: cleanTask.source_type === 'cleaning_tasks'
                && (readOnlyViews.cleaner_photos || readOnlyViews.inspection_photos || readOnlyViews.guest_key_photo || readOnlyViews.lockbox_video)
                ? readOnlyMediaSourceIds
                : [],
            },
          }
        : cleanTask
      const maintenanceWorkflow0 = maintenanceWorkflowForWorkTask(taskWithParticipants, user, canManageMaintenanceWorkflow)
      const maintenanceWorkflow = isWorkRecord && maintenanceWorkflow0
        ? { ...maintenanceWorkflow0, available_actions: [] }
        : maintenanceWorkflow0
      const deepCleaningWorkflow = String(taskWithParticipants.source_type || '') === 'property_deep_cleaning'
        ? deepCleaningWorkflowResponse({
            ...taskWithParticipants,
            status: taskWithParticipants.deep_cleaning_source_status ?? taskWithParticipants.status,
            review_status: taskWithParticipants.deep_cleaning_source_review_status,
            assignee_id: taskWithParticipants.deep_cleaning_source_assignee_id ?? taskWithParticipants.assignee_id,
          }, user, false)
        : null
      return {
        ...responseTask,
        ...payload,
        ...(maintenanceWorkflow ? { maintenance_workflow: maintenanceWorkflow } : {}),
        ...(deepCleaningWorkflow ? { deep_cleaning_workflow: {
          status: deepCleaningWorkflow.workflow_status,
          available_actions: deepCleaningWorkflow.available_actions,
        } } : {}),
      }
    })

    markWorkTasksStep('response_map')
    setWorkTasksTimingHeaders()
    logSlowWorkTasks('success', `tasks=${responseOut.length}`)
    if (exactId) {
      res.setHeader('Cache-Control', 'private, no-store')
      const task = responseOut.find((item) => item.id === exactId)
      if (!task) return res.status(404).json({ code: 'work_task_detail_not_found' })
      return res.json({ task })
    }
    return res.json(responseOut)
  } catch (e: any) {
    markWorkTasksStep('error')
    setWorkTasksTimingHeaders()
    logSlowWorkTasks('error')
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    if (['42P01', '42703'].includes(String(e?.code || ''))) {
      return res.status(503).json({ code: 'guest_ready_notification_schema_not_ready', message: '通知状态功能尚未完成数据库准备' })
    }
    return res.status(500).json({ message: e?.message || 'mzapp_work_tasks_failed' })
  }
}

router.get('/work-tasks', requireR5TaskRuntimeSchema, (req, res) => projectWorkTasks(req, res))
router.get('/work-tasks/detail/:id', (req, res, next) => {
  if ((req as any).session_unverified) {
    res.set('Cache-Control', 'private, no-store')
    return res.status(503).json({ code: 'work_task_detail_unavailable' })
  }
  return next()
}, requireR5TaskRuntimeSchema, (req, res) => {
  const id = String(req.params.id || '').trim()
  if (!id || id.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(id)) {
    return res.status(400).json({ code: 'invalid_work_task_id' })
  }
  return projectWorkTasks(req, res, id)
})

const guestReadyNotificationMutationSchema = z.object({
  order_id: z.string().trim().min(1).max(160),
  action: z.enum(['mark', 'revoke', 'register_outside_key', 'cancel_outside_key']),
  operation_id: z.string().trim().min(8).max(160),
  expected_version: z.number().int().min(0),
}).strict()

function guestReadyNotificationErrorMessage(code: string) {
  if (code === 'GUEST_READY_ORDER_NOT_FOUND') return '本次入住订单不存在，请刷新任务后重试'
  if (code === 'GUEST_READY_NO_CHECKIN_ORDER') return '当前没有可用的本次入住订单，请刷新任务后重试'
  if (code === 'GUEST_READY_CHECKIN_ORDER_CHANGED') return '入住订单已变化，请刷新任务后重试'
  if (code === 'GUEST_READY_NOTIFICATION_CHANGED') return '通知状态已被其他人更新，请刷新后重试'
  if (code === 'GUEST_READY_NOTIFICATION_NOT_REQUIRED') return '当前入住时间不是早入住，无需记录客人通知状态'
  if (code === 'GUEST_READY_PROPERTY_NOT_READY') return '房屋尚未设为可入住，不能记录已通知客人'
  if (code === 'GUEST_READY_TASK_NOT_FOUND') return '本次手工入住任务不存在，请刷新后重试'
  if (code === 'GUEST_READY_TASK_LINKED_TO_ORDER') return '该手工入住任务已关联订单，请刷新并使用订单通知状态'
  if (code === 'GUEST_READY_TASK_RECORD_CHANGED') return '挂钥匙记录已取消、替代或改派，请刷新后重试'
  if (code === 'GUEST_READY_KEY_HANDOVER_INCOMPLETE') return '请先完成挂钥匙，再记录已通知客人'
  return '客人通知状态保存失败，请刷新后重试'
}

router.post('/guest-ready-notifications', requirePerm(GUEST_READY_NOTIFICATION_PERMISSION), async (req, res) => {
  const parsed = guestReadyNotificationMutationSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ code: 'GUEST_READY_INVALID_REQUEST', message: '通知状态请求无效，请刷新后重试' })
  const user = (req as any).user
  const actorUserId = String(user?.sub || '').trim()
  if (!actorUserId) return res.status(401).json({ message: 'unauthorized' })
  if (!isGuestReadyNotificationCustomerServiceRole(user?.role)) {
    return res.status(403).json({ code: 'GUEST_READY_ROLE_FORBIDDEN', message: '仅当前客服角色可记录客人通知状态' })
  }
  if (!hasPg || !pgPool) return res.status(503).json({ code: 'guest_ready_notification_storage_unavailable', message: '通知状态服务暂不可用，请稍后重试' })

  const receiptFromEvent = async (client: any, existing: any) => {
    const currentOrderResult = await client.query(
      `SELECT o.id::text AS id,
              o.guest_ready_notified_at,
              o.guest_ready_notified_by::text AS guest_ready_notified_by,
              o.guest_ready_notified_checkin_task_id::text AS guest_ready_notified_checkin_task_id,
              o.guest_ready_notified_requirement_version,
              COALESCE(NULLIF(TRIM(notified_user.display_name), ''), NULLIF(TRIM(notified_user.username), ''), NULLIF(TRIM(notified_user.email), ''), o.guest_ready_notified_by::text) AS notified_by_name,
              COALESCE(o.guest_ready_outside_key_required, false) AS guest_ready_outside_key_required,
              o.guest_ready_outside_key_registered_at,
              o.guest_ready_outside_key_registered_by::text AS guest_ready_outside_key_registered_by,
              COALESCE(NULLIF(TRIM(outside_user.display_name), ''), NULLIF(TRIM(outside_user.username), ''), NULLIF(TRIM(outside_user.email), ''), o.guest_ready_outside_key_registered_by::text) AS outside_key_registered_by_name,
              COALESCE(o.guest_ready_notification_version, 0) AS guest_ready_notification_version
         FROM orders o
         LEFT JOIN users notified_user ON notified_user.id::text = o.guest_ready_notified_by::text
         LEFT JOIN users outside_user ON outside_user.id::text = o.guest_ready_outside_key_registered_by::text
        WHERE o.id::text = $1::text
        LIMIT 1
        FOR SHARE OF o`,
      [existing.order_id_snapshot],
    )
    const currentOrder = currentOrderResult?.rows?.[0]
    const currentCheckinResult = await client.query(
      `SELECT t.id::text AS task_id,
              COALESCE(t.task_date, t.date)::text AS task_date,
              t.checkin_time,
              COALESCE(t.guest_ready_checkin_requirement_version, 0) AS guest_ready_checkin_requirement_version,
              COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id
         FROM cleaning_tasks t
         JOIN orders checkin_order ON checkin_order.id::text = t.order_id::text
         LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
         LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
        WHERE t.order_id::text = $1::text
          AND lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean'
          AND ${activeCleaningTaskWhereSql('t')}
          AND ${validCleaningTaskOrderWhereSql('t', 'checkin_order')}
        ORDER BY t.updated_at DESC NULLS LAST, t.id
        LIMIT 2
        FOR UPDATE OF t`,
      [existing.order_id_snapshot],
    )
    let currentCheckin = (currentCheckinResult?.rows || []).length === 1
    const checkinTask = currentCheckin ? currentCheckinResult.rows[0] : null
    if (checkinTask) {
      const competingCheckinResult = await client.query(
        `SELECT other.id::text AS id
           FROM cleaning_tasks other
           JOIN orders other_order ON other_order.id::text = other.order_id::text
           LEFT JOIN properties other_p_id ON other_p_id.id::text = other.property_id::text
           LEFT JOIN properties other_p_code ON upper(other_p_code.code) = upper(other.property_id::text)
          WHERE lower(COALESCE(other.task_type, other.type, '')) = 'checkin_clean'
            AND COALESCE(other.task_date, other.date)::date = $1::date
            AND COALESCE(other_p_id.id::text, other_p_code.id::text, other.property_id::text) = $2::text
            AND other.order_id::text <> $3::text
            AND ${activeCleaningTaskWhereSql('other')}
            AND ${validCleaningTaskOrderWhereSql('other', 'other_order')}
          LIMIT 1`,
        [String(checkinTask.task_date || '').slice(0, 10), String(checkinTask.property_id || ''), existing.order_id_snapshot],
      )
      if (competingCheckinResult?.rowCount) currentCheckin = false
    }
    const automaticEarlyArrival = checkinTask
      ? buildCleaningTurnoverDisplay({
          checkinTask: { taskType: 'checkin_clean', checkinTime: checkinTask.checkin_time },
        }).is_early_checkin
      : false
    let propertyReady = false
    let currentCheckinTaskState: any = null
    if (checkinTask) {
      const readyResult = await client.query(
        `SELECT ready_task.id::text AS id
           FROM cleaning_tasks ready_task
           LEFT JOIN orders ready_order ON ready_order.id::text = ready_task.order_id::text
           LEFT JOIN properties ready_p_id ON ready_p_id.id::text = ready_task.property_id::text
           LEFT JOIN properties ready_p_code ON upper(ready_p_code.code) = upper(ready_task.property_id::text)
          WHERE COALESCE(ready_task.task_date, ready_task.date)::date = $1::date
            AND COALESCE(ready_p_id.id::text, ready_p_code.id::text, ready_task.property_id::text) = $2::text
            AND lower(COALESCE(ready_task.status, '')) = 'ready'
            AND ${activeCleaningTaskWhereSql('ready_task')}
            AND ${validCleaningTaskOrderWhereSql('ready_task', 'ready_order')}
          LIMIT 1
          FOR SHARE OF ready_task`,
        [String(checkinTask.task_date || '').slice(0, 10), String(checkinTask.property_id || '')],
      )
      currentCheckinTaskState = await lockGuestReadyTaskNotificationContext(client, checkinTask.task_id)
      propertyReady = hasCurrentGuestReadyReadinessEvidence({
        propertyReady: !!readyResult?.rowCount,
        currentCheckinTaskKeyHandoverComplete:
          String(currentCheckinTaskState?.task_id || '') === String(checkinTask.task_id || '')
          && currentCheckinTaskState?.key_handover_complete === true,
      })
    }
    const outsideKeyProjection = buildGuestReadyOutsideKeyProjection({
      orderId: currentOrder?.id,
      required: currentOrder?.guest_ready_outside_key_required,
      registeredAt: currentOrder?.guest_ready_outside_key_registered_at,
      registeredByUserId: currentOrder?.guest_ready_outside_key_registered_by,
      registeredByName: currentOrder?.outside_key_registered_by_name,
      version: currentOrder?.guest_ready_notification_version,
      currentCheckin: currentCheckin && !!currentOrder,
    })
    const notificationBindingCurrent = isGuestReadyNotificationRequirementBindingCurrent({
      notifiedCheckinTaskId: currentOrder?.guest_ready_notified_checkin_task_id,
      notifiedRequirementVersion: currentOrder?.guest_ready_notified_requirement_version,
      currentCheckinTaskId: checkinTask?.task_id,
      currentRequirementVersion: checkinTask?.guest_ready_checkin_requirement_version,
      notifiedAt: currentOrder?.guest_ready_notified_at,
      latestLegacyAssignmentChangedAt: currentCheckinTaskState?.latest_legacy_assignment_changed_at,
    })
    const projection = buildGuestReadyNotificationProjection({
      orderId: currentOrder?.id,
      notifiedAt: currentOrder?.guest_ready_notified_at,
      notifiedByUserId: currentOrder?.guest_ready_notified_by,
      notifiedByName: currentOrder?.notified_by_name,
      version: currentOrder?.guest_ready_notification_version,
      propertyReady,
      currentCheckin: currentCheckin && !!currentOrder,
      automaticEarlyArrival,
      outsideKeyRequired: outsideKeyProjection?.required === true,
      notificationBindingCurrent,
      includeAllOrderBoundCheckins: true,
    })
    const nextAction = guestReadyNotificationAction(projection, true)
    const outsideKeyAction = guestReadyOutsideKeyAction(outsideKeyProjection, true)
    return {
      ok: true,
      operation_id: parsed.data.operation_id,
      changed: existing.changed === true,
      idempotent_replay: true,
      guest_ready_notification: projection,
      guest_ready_outside_key: outsideKeyProjection,
      available_actions: [nextAction, outsideKeyAction].filter(Boolean),
      task_id: String(checkinTask?.task_id || existing.checkin_task_id || '').trim() || null,
    }
  }

  try {
    const result = await pgRunInTransaction(async (client: any) => {
      const existingResult = await client.query(
        `SELECT *
           FROM order_guest_ready_notification_events
          WHERE order_id_snapshot = $1::text
            AND operation_id = $2::text
          LIMIT 1`,
        [parsed.data.order_id, parsed.data.operation_id],
      )
      const existing = existingResult?.rows?.[0]
      if (existing) return receiptFromEvent(client, existing)

      const orderResult = await client.query(
        `SELECT id::text AS id,
                guest_ready_notified_at,
                guest_ready_notified_by::text AS guest_ready_notified_by,
                guest_ready_notified_checkin_task_id::text AS guest_ready_notified_checkin_task_id,
                guest_ready_notified_requirement_version,
                (SELECT COALESCE(NULLIF(TRIM(notified_user.display_name), ''), NULLIF(TRIM(notified_user.username), ''), NULLIF(TRIM(notified_user.email), ''), guest_ready_notified_by::text)
                   FROM users notified_user
                  WHERE notified_user.id::text = guest_ready_notified_by::text
                  LIMIT 1) AS notified_by_name,
                COALESCE(guest_ready_outside_key_required, false) AS guest_ready_outside_key_required,
                guest_ready_outside_key_registered_at,
                guest_ready_outside_key_registered_by::text AS guest_ready_outside_key_registered_by,
                (SELECT COALESCE(NULLIF(TRIM(outside_user.display_name), ''), NULLIF(TRIM(outside_user.username), ''), NULLIF(TRIM(outside_user.email), ''), guest_ready_outside_key_registered_by::text)
                   FROM users outside_user
                  WHERE outside_user.id::text = guest_ready_outside_key_registered_by::text
                  LIMIT 1) AS outside_key_registered_by_name,
                COALESCE(guest_ready_notification_version, 0) AS guest_ready_notification_version
           FROM orders
          WHERE id::text = $1::text
          FOR UPDATE`,
        [parsed.data.order_id],
      )
      const order = orderResult?.rows?.[0]
      if (!order) throw new GuestReadyNotificationConflict('GUEST_READY_ORDER_NOT_FOUND')

      // A same-operation retry can race before the first transaction appends
      // its event. The order lock serializes both writers; re-read afterwards
      // so the waiter returns the original receipt instead of a false version
      // conflict or unique-index error.
      const racedExistingResult = await client.query(
        `SELECT *
           FROM order_guest_ready_notification_events
          WHERE order_id_snapshot = $1::text
            AND operation_id = $2::text
          LIMIT 1`,
        [parsed.data.order_id, parsed.data.operation_id],
      )
      const racedExisting = racedExistingResult?.rows?.[0]
      if (racedExisting) return receiptFromEvent(client, racedExisting)

      const checkinResult = await client.query(
        `SELECT t.id::text AS task_id,
                COALESCE(t.task_date, t.date)::text AS task_date,
                t.checkin_time,
                COALESCE(t.guest_ready_checkin_requirement_version, 0) AS guest_ready_checkin_requirement_version,
                COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id
           FROM cleaning_tasks t
           JOIN orders checkin_order ON checkin_order.id::text = t.order_id::text
           LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
           LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
          WHERE t.order_id::text = $1::text
            AND lower(COALESCE(t.task_type, t.type, '')) = 'checkin_clean'
            AND ${activeCleaningTaskWhereSql('t')}
            AND ${validCleaningTaskOrderWhereSql('t', 'checkin_order')}
          ORDER BY t.updated_at DESC NULLS LAST, t.id
          LIMIT 2
          FOR UPDATE OF t`,
        [parsed.data.order_id],
      )
      if ((checkinResult?.rows || []).length === 0) {
        throw new GuestReadyNotificationConflict('GUEST_READY_NO_CHECKIN_ORDER')
      }
      if ((checkinResult?.rows || []).length > 1) {
        throw new GuestReadyNotificationConflict('GUEST_READY_CHECKIN_ORDER_CHANGED')
      }
      const checkinTask = checkinResult.rows[0]

      const competingCheckin = await client.query(
        `SELECT other.id::text AS id
           FROM cleaning_tasks other
           JOIN orders other_order ON other_order.id::text = other.order_id::text
           LEFT JOIN properties other_p_id ON other_p_id.id::text = other.property_id::text
           LEFT JOIN properties other_p_code ON upper(other_p_code.code) = upper(other.property_id::text)
          WHERE lower(COALESCE(other.task_type, other.type, '')) = 'checkin_clean'
            AND COALESCE(other.task_date, other.date)::date = $1::date
            AND COALESCE(other_p_id.id::text, other_p_code.id::text, other.property_id::text) = $2::text
            AND other.order_id::text <> $3::text
            AND ${activeCleaningTaskWhereSql('other')}
            AND ${validCleaningTaskOrderWhereSql('other', 'other_order')}
          LIMIT 1`,
        [String(checkinTask.task_date || '').slice(0, 10), String(checkinTask.property_id || ''), parsed.data.order_id],
      )
      if (competingCheckin?.rowCount) {
        throw new GuestReadyNotificationConflict('GUEST_READY_CHECKIN_ORDER_CHANGED')
      }

      const readyResult = await client.query(
        `SELECT ready_task.id::text AS id
           FROM cleaning_tasks ready_task
           LEFT JOIN orders ready_order ON ready_order.id::text = ready_task.order_id::text
           LEFT JOIN properties ready_p_id ON ready_p_id.id::text = ready_task.property_id::text
           LEFT JOIN properties ready_p_code ON upper(ready_p_code.code) = upper(ready_task.property_id::text)
          WHERE COALESCE(ready_task.task_date, ready_task.date)::date = $1::date
            AND COALESCE(ready_p_id.id::text, ready_p_code.id::text, ready_task.property_id::text) = $2::text
            AND lower(COALESCE(ready_task.status, '')) = 'ready'
            AND ${activeCleaningTaskWhereSql('ready_task')}
            AND ${validCleaningTaskOrderWhereSql('ready_task', 'ready_order')}
          LIMIT 1
          FOR SHARE OF ready_task`,
        [String(checkinTask.task_date || '').slice(0, 10), String(checkinTask.property_id || '')],
      )
      const currentCheckinTaskState = await lockGuestReadyTaskNotificationContext(client, checkinTask.task_id)
      const propertyReady = hasCurrentGuestReadyReadinessEvidence({
        propertyReady: !!readyResult?.rowCount,
        currentCheckinTaskKeyHandoverComplete:
          String(currentCheckinTaskState?.task_id || '') === String(checkinTask.task_id || '')
          && currentCheckinTaskState?.key_handover_complete === true,
      })
      const automaticEarlyArrival = buildCleaningTurnoverDisplay({
        checkinTask: {
          taskType: 'checkin_clean',
          checkinTime: checkinTask.checkin_time,
        },
      }).is_early_checkin
      const currentVersion = Number(order.guest_ready_notification_version || 0)
      const notificationBindingCurrent = isGuestReadyNotificationRequirementBindingCurrent({
        notifiedCheckinTaskId: order.guest_ready_notified_checkin_task_id,
        notifiedRequirementVersion: order.guest_ready_notified_requirement_version,
        currentCheckinTaskId: checkinTask.task_id,
        currentRequirementVersion: checkinTask.guest_ready_checkin_requirement_version,
        notifiedAt: order.guest_ready_notified_at,
        latestLegacyAssignmentChangedAt: currentCheckinTaskState?.latest_legacy_assignment_changed_at,
      })
      const plan = planGuestReadyNotificationMutation({
        action: parsed.data.action,
        expectedVersion: parsed.data.expected_version,
        currentVersion,
        notifiedAt: order.guest_ready_notified_at,
        notifiedByUserId: order.guest_ready_notified_by,
        propertyReady,
        currentCheckin: true,
        automaticEarlyArrival,
        outsideKeyRequired: order.guest_ready_outside_key_required === true,
        notificationBindingCurrent,
      })

      let resultingOrder = order
      if (plan.changed) {
        const updated = await client.query(
          `UPDATE orders
              SET guest_ready_notified_at = CASE
                    WHEN $2::boolean = false THEN NULL
                    WHEN $6::boolean THEN clock_timestamp()
                    ELSE guest_ready_notified_at
                  END,
                  guest_ready_notified_by = CASE
                    WHEN $2::boolean = false THEN NULL
                    WHEN $6::boolean THEN $3::text
                    ELSE guest_ready_notified_by
                  END,
                  guest_ready_notified_checkin_task_id = CASE
                    WHEN $2::boolean = false THEN NULL
                    WHEN $6::boolean THEN $7::text
                    ELSE guest_ready_notified_checkin_task_id
                  END,
                  guest_ready_notified_requirement_version = CASE
                    WHEN $2::boolean = false THEN NULL
                    WHEN $6::boolean THEN $8::bigint
                    ELSE guest_ready_notified_requirement_version
                  END,
                  guest_ready_notification_version = $4::integer,
                  guest_ready_outside_key_required = $5::boolean,
                  guest_ready_outside_key_registered_at = CASE
                    WHEN $5::boolean = false THEN NULL
                    WHEN guest_ready_outside_key_required = false THEN now()
                    ELSE guest_ready_outside_key_registered_at
                  END,
                  guest_ready_outside_key_registered_by = CASE
                    WHEN $5::boolean = false THEN NULL
                    WHEN guest_ready_outside_key_required = false THEN $3::text
                    ELSE guest_ready_outside_key_registered_by
                  END
            WHERE id::text = $1::text
            RETURNING id::text AS id,
                      guest_ready_notified_at,
                      guest_ready_notified_by::text AS guest_ready_notified_by,
                      guest_ready_notified_checkin_task_id::text AS guest_ready_notified_checkin_task_id,
                      guest_ready_notified_requirement_version,
                      guest_ready_outside_key_required,
                      guest_ready_outside_key_registered_at,
                      guest_ready_outside_key_registered_by::text AS guest_ready_outside_key_registered_by,
                      guest_ready_notification_version`,
          [
            parsed.data.order_id,
            plan.wantsNotified,
            actorUserId,
            plan.nextVersion,
            plan.nextOutsideKeyRequired,
            plan.notificationChanged,
            String(checkinTask.task_id || ''),
            Number(checkinTask.guest_ready_checkin_requirement_version || 0),
          ],
        )
        resultingOrder = updated.rows[0]
      }

      const actorName = String(user?.display_name || user?.username || user?.email || actorUserId).trim() || actorUserId
      const resultingNotifiedByName = plan.wantsNotified
        ? (plan.notificationChanged
            ? actorName
            : String(order.notified_by_name || order.guest_ready_notified_by || '').trim() || null)
        : null
      const outsideKeyRegisteredByName = plan.nextOutsideKeyRequired
        ? (order.guest_ready_outside_key_required === true
            ? String(order.outside_key_registered_by_name || order.guest_ready_outside_key_registered_by || '').trim() || null
            : actorName)
        : null
      await client.query(
        `INSERT INTO order_guest_ready_notification_events (
           id, order_id, order_id_snapshot, action, changed, actor_user_id,
           operation_id, expected_version, previous_notified_at, previous_notified_by,
           resulting_notified_at, resulting_notified_by, resulting_version,
           property_id, checkin_task_id, task_date, metadata
         ) VALUES (
           $1, $2, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12,
           $13, $14, $15::date, $16::jsonb
         )`,
        [
          crypto.randomUUID(),
          parsed.data.order_id,
          parsed.data.action,
          plan.changed,
          actorUserId,
          parsed.data.operation_id,
          parsed.data.expected_version,
          order.guest_ready_notified_at || null,
          order.guest_ready_notified_by || null,
          resultingOrder.guest_ready_notified_at || null,
          resultingOrder.guest_ready_notified_by || null,
          plan.nextVersion,
          String(checkinTask.property_id || '') || null,
          String(checkinTask.task_id || '') || null,
          String(checkinTask.task_date || '').slice(0, 10) || null,
          JSON.stringify({
            source: 'mzapp',
            no_message_sent: true,
            property_ready: propertyReady,
            notification_required: plan.notificationRequired,
            automatic_early_arrival: automaticEarlyArrival,
            previous_outside_key_required: order.guest_ready_outside_key_required === true,
            resulting_outside_key_required: plan.nextOutsideKeyRequired,
            notification_binding_current_before: notificationBindingCurrent,
            previous_notified_checkin_task_id: order.guest_ready_notified_checkin_task_id || null,
            previous_notified_requirement_version: order.guest_ready_notified_requirement_version == null
              ? null
              : Number(order.guest_ready_notified_requirement_version),
            resulting_notified_checkin_task_id: resultingOrder.guest_ready_notified_checkin_task_id || null,
            resulting_notified_requirement_version: resultingOrder.guest_ready_notified_requirement_version == null
              ? null
              : Number(resultingOrder.guest_ready_notified_requirement_version),
            current_checkin_requirement_version: Number(checkinTask.guest_ready_checkin_requirement_version || 0),
            resulting_notified_by_name: resultingNotifiedByName,
            resulting_outside_key_registered_by_name: outsideKeyRegisteredByName,
          }),
        ],
      )

      const outsideKeyProjection = buildGuestReadyOutsideKeyProjection({
        orderId: parsed.data.order_id,
        required: resultingOrder.guest_ready_outside_key_required,
        registeredAt: resultingOrder.guest_ready_outside_key_registered_at,
        registeredByUserId: resultingOrder.guest_ready_outside_key_registered_by,
        registeredByName: outsideKeyRegisteredByName,
        version: plan.nextVersion,
        currentCheckin: true,
      })
      const projection = buildGuestReadyNotificationProjection({
        orderId: parsed.data.order_id,
        notifiedAt: resultingOrder.guest_ready_notified_at,
        notifiedByUserId: resultingOrder.guest_ready_notified_by,
        notifiedByName: resultingNotifiedByName,
        version: plan.nextVersion,
        propertyReady,
        currentCheckin: true,
        automaticEarlyArrival,
        outsideKeyRequired: outsideKeyProjection?.required === true,
        notificationBindingCurrent: isGuestReadyNotificationRequirementBindingCurrent({
          notifiedCheckinTaskId: resultingOrder.guest_ready_notified_checkin_task_id,
          notifiedRequirementVersion: resultingOrder.guest_ready_notified_requirement_version,
          currentCheckinTaskId: checkinTask.task_id,
          currentRequirementVersion: checkinTask.guest_ready_checkin_requirement_version,
          notifiedAt: resultingOrder.guest_ready_notified_at,
          latestLegacyAssignmentChangedAt: currentCheckinTaskState?.latest_legacy_assignment_changed_at,
        }),
        includeAllOrderBoundCheckins: true,
      })
      const nextAction = guestReadyNotificationAction(projection, true)
      const outsideKeyAction = guestReadyOutsideKeyAction(outsideKeyProjection, true)
      return {
        ok: true,
        operation_id: parsed.data.operation_id,
        changed: plan.changed,
        idempotent_replay: false,
        guest_ready_notification: projection,
        guest_ready_outside_key: outsideKeyProjection,
        available_actions: [nextAction, outsideKeyAction].filter(Boolean),
        task_id: String(checkinTask.task_id || '').trim() || null,
      }
    })

    if (!result) return res.status(503).json({ code: 'guest_ready_notification_storage_unavailable', message: '通知状态服务暂不可用，请稍后重试' })
    if (result.changed && !result.idempotent_replay && result.task_id) {
      try {
        const taskResult = await pgPool.query(
          `SELECT id::text AS id, assignee_id, cleaner_id, inspector_id
             FROM cleaning_tasks
            WHERE id::text = $1::text
            LIMIT 1`,
          [result.task_id],
        )
        const taskRow = taskResult?.rows?.[0]
        if (taskRow) {
          await emitWorkTaskEvent({
            taskId: `cleaning_task:${result.task_id}`,
            sourceType: 'cleaning_tasks',
            sourceRefIds: [result.task_id],
            eventType: 'TASK_UPDATED',
            changeScope: 'list',
            changedFields: ['guest_ready_notification', 'guest_ready_outside_key', 'available_actions'],
            // Guest notification state and available actions are scoped to the
            // recipient's active role, so shared events only trigger a refetch.
            patch: {},
            causedByUserId: actorUserId,
            visibilityHints: buildCleaningTaskVisibilityHints(taskRow),
          })
        }
      } catch {}
    }
    return res.json(result)
  } catch (error: any) {
    if (error instanceof GuestReadyNotificationConflict) {
      const status = error.code === 'GUEST_READY_ORDER_NOT_FOUND' ? 404 : 409
      return res.status(status).json({ code: error.code, message: guestReadyNotificationErrorMessage(error.code) })
    }
    if (['42P01', '42703'].includes(String(error?.code || ''))) {
      return res.status(503).json({ code: 'guest_ready_notification_schema_not_ready', message: '通知状态功能尚未完成数据库准备' })
    }
    return res.status(500).json({ code: 'guest_ready_notification_failed', message: '客人通知状态保存失败，请稍后重试' })
  }
})

const guestReadyTaskNotificationMutationSchema = z.object({
  task_id: z.string().trim().min(1).max(160),
  action: z.enum(['mark', 'revoke']),
  operation_id: z.string().trim().min(8).max(160),
  expected_version: z.number().int().min(0),
}).strict()

router.post('/guest-ready-task-notifications', requirePerm(GUEST_READY_NOTIFICATION_PERMISSION), async (req, res) => {
  const parsed = guestReadyTaskNotificationMutationSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ code: 'GUEST_READY_INVALID_REQUEST', message: '通知状态请求无效，请刷新后重试' })
  const user = (req as any).user
  const actorUserId = String(user?.sub || '').trim()
  if (!actorUserId) return res.status(401).json({ message: 'unauthorized' })
  if (!isGuestReadyNotificationCustomerServiceRole(user?.role)) {
    return res.status(403).json({ code: 'GUEST_READY_ROLE_FORBIDDEN', message: '仅当前客服角色可记录客人通知状态' })
  }
  if (!hasPg || !pgPool) return res.status(503).json({ code: 'guest_ready_notification_storage_unavailable', message: '通知状态服务暂不可用，请稍后重试' })

  try {
    const result = await pgRunInTransaction(async (client: any) => {
      const task = await lockGuestReadyTaskNotificationContext(client, parsed.data.task_id)
      if (!task) throw new GuestReadyNotificationConflict('GUEST_READY_TASK_NOT_FOUND')

      const stateResult = await client.query(
        `SELECT state.*,
                COALESCE(NULLIF(TRIM(notified_user.display_name), ''), NULLIF(TRIM(notified_user.username), ''), NULLIF(TRIM(notified_user.email), ''), state.notified_by_user_id::text) AS notified_by_name,
                COALESCE(NULLIF(TRIM(last_actor.display_name), ''), NULLIF(TRIM(last_actor.username), ''), NULLIF(TRIM(last_actor.email), ''), state.last_actor_user_id::text) AS last_actor_name
           FROM cleaning_task_guest_ready_notifications state
           LEFT JOIN users notified_user ON notified_user.id::text = state.notified_by_user_id::text
           LEFT JOIN users last_actor ON last_actor.id::text = state.last_actor_user_id::text
          WHERE state.task_id::text = $1::text
          FOR UPDATE OF state`,
        [parsed.data.task_id],
      )
      const state = stateResult?.rows?.[0] || null
      const existingResult = await client.query(
        `SELECT *
           FROM cleaning_task_guest_ready_notification_events
          WHERE task_id_snapshot = $1::text
            AND operation_id = $2::text
          LIMIT 1`,
        [parsed.data.task_id, parsed.data.operation_id],
      )
      const existing = existingResult?.rows?.[0] || null
      const taskType = String(task.task_type || '').trim().toLowerCase()
      const orderId = String(task.order_id || '').trim()
      const currentRequirementVersion = Number(task.guest_ready_checkin_requirement_version || 0)
      const notificationBindingCurrent = isGuestReadyTaskNotificationRequirementBindingCurrent({
        notifiedRequirementVersion: state?.notified_requirement_version,
        currentRequirementVersion,
      })
      const active = String(task.execution_state || '').trim().toLowerCase() === 'active'
        && !['cancelled', 'canceled'].includes(String(task.status || '').trim().toLowerCase())
      const taskDate = String(task.task_date || '').slice(0, 10)
      const currentUnlinkedCheckin = taskType === 'checkin_clean'
        && !orderId
        && active
        && isCurrentGuestReadyNotificationBusinessDate(taskDate)
      const lockboxHandoverActorUserId = String(task.lockbox_handover_actor_user_id || '').trim()
      const manualHandoverActorUserId = String(task.manual_handover_actor_user_id || '').trim()
      const keyHandoverComplete = task.key_handover_complete === true
      const projectionFromState = (currentState: any, replay: boolean) => {
        const projection = buildTaskGuestReadyNotificationProjection({
          taskId: task.task_id,
          notifiedAt: currentState?.notified_at,
          notifiedByUserId: currentState?.notified_by_user_id,
          notifiedByName: currentState?.notified_by_name,
          version: currentState?.version,
          lastAction: currentState?.last_action,
          lastActionAt: currentState?.last_action_at,
          lastActorUserId: currentState?.last_actor_user_id,
          lastActorName: currentState?.last_actor_name,
          keyHandoverComplete,
          currentUnlinkedCheckin,
          notificationBindingCurrent: isGuestReadyTaskNotificationRequirementBindingCurrent({
            notifiedRequirementVersion: currentState?.notified_requirement_version,
            currentRequirementVersion,
          }),
          unavailableReason: orderId ? 'task_linked_to_order' : 'checkin_order_changed',
        })
        return {
          ok: true,
          operation_id: parsed.data.operation_id,
          changed: replay ? existing?.changed === true : false,
          idempotent_replay: replay,
          guest_ready_notification: projection,
          guest_ready_outside_key: null,
          available_actions: [guestReadyNotificationAction(projection, currentUnlinkedCheckin)].filter(Boolean),
          task_id: String(task.task_id || '').trim() || null,
        }
      }
      if (existing) return projectionFromState(state, true)

      if (taskType !== 'checkin_clean' || !active || !isCurrentGuestReadyNotificationBusinessDate(taskDate)) {
        throw new GuestReadyNotificationConflict('GUEST_READY_TASK_RECORD_CHANGED')
      }
      if (orderId) throw new GuestReadyNotificationConflict('GUEST_READY_TASK_LINKED_TO_ORDER')

      const currentVersion = Number(state?.version || 0)
      const plan = planTaskGuestReadyNotificationMutation({
        action: parsed.data.action,
        expectedVersion: parsed.data.expected_version,
        currentVersion,
        notifiedAt: state?.notified_at,
        notifiedByUserId: state?.notified_by_user_id,
        notificationBindingCurrent,
        keyHandoverComplete,
        currentUnlinkedCheckin: true,
      })
      const actorName = String(user?.display_name || user?.username || user?.email || actorUserId).trim() || actorUserId
      const resultingStateResult = await client.query(
        `INSERT INTO cleaning_task_guest_ready_notifications (
           task_id, notified_at, notified_by_user_id, notified_requirement_version, version,
           last_action, last_action_at, last_actor_user_id, updated_at
         ) VALUES (
           $1,
           CASE WHEN $2::boolean THEN now() ELSE NULL END,
           CASE WHEN $2::boolean THEN $3::text ELSE NULL END,
           CASE WHEN $2::boolean THEN $7::bigint ELSE NULL END,
           $4::integer, $5, now(), $3, now()
         )
         ON CONFLICT (task_id) DO UPDATE SET
           notified_at = CASE
             WHEN $2::boolean = false THEN NULL
             WHEN $6::boolean THEN now()
             ELSE cleaning_task_guest_ready_notifications.notified_at
           END,
           notified_by_user_id = CASE
             WHEN $2::boolean = false THEN NULL
             WHEN $6::boolean THEN $3::text
             ELSE cleaning_task_guest_ready_notifications.notified_by_user_id
           END,
           notified_requirement_version = CASE
             WHEN $2::boolean = false THEN NULL
             WHEN $6::boolean THEN $7::bigint
             ELSE cleaning_task_guest_ready_notifications.notified_requirement_version
           END,
           version = $4::integer,
           last_action = $5,
           last_action_at = now(),
           last_actor_user_id = $3,
           updated_at = now()
         RETURNING *`,
        [
          parsed.data.task_id,
          plan.wantsNotified,
          actorUserId,
          plan.nextVersion,
          parsed.data.action,
          plan.changed,
          currentRequirementVersion,
        ],
      )
      const resultingState = resultingStateResult.rows[0]
      const resultingNotifiedByName = plan.wantsNotified
        ? (plan.changed ? actorName : String(state?.notified_by_name || state?.notified_by_user_id || '').trim() || actorName)
        : null
      await client.query(
        `INSERT INTO cleaning_task_guest_ready_notification_events (
           id, task_id, task_id_snapshot, order_id_at_action, action, changed,
           actor_user_id, operation_id, expected_version,
           previous_notified_at, previous_notified_by_user_id, previous_notified_requirement_version,
           resulting_notified_at, resulting_notified_by_user_id, resulting_notified_requirement_version, resulting_version,
           property_id, task_date, metadata
         ) VALUES (
           $1, $2, $2, NULL, $3, $4,
           $5, $6, $7,
           $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16::date, $17::jsonb
         )`,
        [
          crypto.randomUUID(),
          parsed.data.task_id,
          parsed.data.action,
          plan.changed,
          actorUserId,
          parsed.data.operation_id,
          parsed.data.expected_version,
          state?.notified_at || null,
          state?.notified_by_user_id || null,
          state?.notified_requirement_version == null ? null : Number(state.notified_requirement_version),
          resultingState.notified_at || null,
          resultingState.notified_by_user_id || null,
          resultingState.notified_requirement_version == null ? null : Number(resultingState.notified_requirement_version),
          plan.nextVersion,
          String(task.property_id || '').trim() || null,
          taskDate,
          JSON.stringify({
            source: 'mzapp_manual_checkin_task',
            association_state: 'manual_unlinked',
            no_message_sent: true,
            key_handover_complete: keyHandoverComplete,
            lockbox_handover_actor_user_id: lockboxHandoverActorUserId || null,
            manual_handover_actor_user_id: manualHandoverActorUserId || null,
            order_id_at_action: null,
            guest_ready_requirement_version: currentRequirementVersion,
          }),
        ],
      )
      const projection = buildTaskGuestReadyNotificationProjection({
        taskId: task.task_id,
        notifiedAt: resultingState.notified_at,
        notifiedByUserId: resultingState.notified_by_user_id,
        notifiedByName: resultingNotifiedByName,
        version: resultingState.version,
        lastAction: resultingState.last_action,
        lastActionAt: resultingState.last_action_at,
        lastActorUserId: resultingState.last_actor_user_id,
        lastActorName: actorName,
        keyHandoverComplete,
        currentUnlinkedCheckin: true,
        notificationBindingCurrent: isGuestReadyTaskNotificationRequirementBindingCurrent({
          notifiedRequirementVersion: resultingState.notified_requirement_version,
          currentRequirementVersion,
        }),
      })
      return {
        ok: true,
        operation_id: parsed.data.operation_id,
        changed: plan.changed,
        idempotent_replay: false,
        guest_ready_notification: projection,
        guest_ready_outside_key: null,
        available_actions: [guestReadyNotificationAction(projection, true)].filter(Boolean),
        task_id: String(task.task_id || '').trim() || null,
      }
    })

    if (!result) return res.status(503).json({ code: 'guest_ready_notification_storage_unavailable', message: '通知状态服务暂不可用，请稍后重试' })
    if (result.changed && !result.idempotent_replay && result.task_id) {
      try {
        const taskResult = await pgPool.query(
          `SELECT id::text AS id, assignee_id, cleaner_id, inspector_id, status, execution_state
             FROM cleaning_tasks
            WHERE id::text = $1::text
            LIMIT 1`,
          [result.task_id],
        )
        const taskRow = taskResult?.rows?.[0]
        if (taskRow) {
          await emitWorkTaskEvent({
            taskId: `cleaning_task:${result.task_id}`,
            sourceType: 'cleaning_tasks',
            sourceRefIds: [result.task_id],
            eventType: 'TASK_UPDATED',
            changeScope: 'list',
            changedFields: ['guest_ready_notification', 'available_actions'],
            patch: {},
            causedByUserId: actorUserId,
            visibilityHints: buildCleaningTaskVisibilityHints(taskRow),
          })
        }
      } catch {}
    }
    return res.json(result)
  } catch (error: any) {
    if (error instanceof GuestReadyNotificationConflict) {
      const status = error.code === 'GUEST_READY_TASK_NOT_FOUND' ? 404 : 409
      return res.status(status).json({ code: error.code, message: guestReadyNotificationErrorMessage(error.code) })
    }
    if (['42P01', '42703'].includes(String(error?.code || ''))) {
      return res.status(503).json({ code: 'guest_ready_notification_schema_not_ready', message: '通知状态功能尚未完成数据库准备' })
    }
    return res.status(500).json({ code: 'guest_ready_notification_failed', message: '客人通知状态保存失败，请稍后重试' })
  }
})

const dailyNecessitiesStatusSchema = z.enum(['need_replace', 'replaced', 'no_action'])

router.get('/daily-necessities-options', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  try {
    if (!hasPg || !pgPool) return res.json([])
    const keyword = String((req.query as any)?.keyword || '').trim()
    const limitRaw = Number((req.query as any)?.limit)
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(120, Math.trunc(limitRaw))) : 80
    const values: any[] = []
    const where: string[] = [`COALESCE(is_active, true) = true`]
    if (keyword) {
      values.push(`%${keyword.toLowerCase()}%`)
      where.push(`(
        LOWER(COALESCE(item_name, '')) LIKE $${values.length}
        OR LOWER(COALESCE(sku, '')) LIKE $${values.length}
        OR LOWER(COALESCE(category, '')) LIKE $${values.length}
      )`)
    }
    const rows = await pgPool.query(
      `SELECT id, category, item_name, sku, unit, default_quantity
         FROM daily_items_price_list
        WHERE ${where.join(' AND ')}
        ORDER BY COALESCE(category, ''), item_name ASC
        LIMIT ${limit}`,
      values,
    )
    return res.json(
      (rows.rows || []).map((row: any) => ({
        id: String(row.id || ''),
        category: row.category ? String(row.category) : null,
        item_name: String(row.item_name || ''),
        sku: row.sku ? String(row.sku) : null,
        unit: row.unit ? String(row.unit) : null,
        default_quantity: row.default_quantity == null ? null : Number(row.default_quantity),
      })),
    )
  } catch (e: any) {
    const msg = String(e?.message || '')
    if (/relation\s+"?daily_items_price_list"?\s+does\s+not\s+exist/i.test(msg)) return res.json([])
    return res.status(500).json({ message: msg || 'daily_necessities_options_failed' })
  }
})

const feedbackCreateSchema = z
  .object({
    kind: z.enum(['maintenance', 'deep_cleaning', 'daily_necessities']),
    property_id: z.string().min(1),
    source_task_id: z.string().optional(),
    submit_id: z.string().trim().min(1).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    step_key: z.string().trim().min(1).max(120).optional(),
    client_item_id: z.string().trim().min(1).max(120).optional(),

    area: z.string().optional(),
    areas: z.array(z.string().min(1)).optional(),
    category: z.string().optional(),
    detail: z.string().optional(),
    invoice_description_en: z.string().optional(),
    media_urls: z.array(z.string().min(1)).optional(),

    items: z
      .array(
        z.object({
          area: z.string().min(1),
          category: z.string().min(1),
          detail: z.string().min(1),
          media_urls: z.array(z.string().min(1)).optional(),
        }),
      )
      .optional(),

    status: dailyNecessitiesStatusSchema.optional(),
    item_name: z.string().optional(),
    quantity: z
      .preprocess((v) => {
        if (v == null) return v
        if (typeof v === 'number') return v
        const n = Number(v)
        return Number.isFinite(n) ? n : v
      }, z.number().int())
      .optional(),
    note: z.string().optional(),
  })
  .strict()

const feedbackProjectCreateSchema = z
  .object({
    name: z.string().min(1),
    area: z.string().optional(),
    category: z.string().optional(),
    detail: z.string().optional(),
    note: z.string().optional(),
    submit_id: z.string().trim().min(1).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    step_key: z.string().trim().min(1).max(120).optional(),
    client_item_id: z.string().trim().min(1).max(120).optional(),
  })
  .strict()

const feedbackProjectPatchSchema = z
  .object({
    name: z.string().min(1).optional(),
    area: z.string().optional(),
    category: z.string().optional(),
    detail: z.string().optional(),
    note: z.string().optional(),
  })
  .strict()

const feedbackPatchSchema = z
  .object({
    area: z.string().optional(),
    areas: z.array(z.string().min(1)).optional(),
    category: z.string().optional(),
    detail: z.string().optional(),
    invoice_description_en: z.string().optional(),
    status: dailyNecessitiesStatusSchema.optional(),
    item_name: z.string().min(1).optional(),
    quantity: z
      .preprocess((v) => {
        if (v == null) return v
        if (typeof v === 'number') return v
        const n = Number(v)
        return Number.isFinite(n) ? n : v
      }, z.number().int().min(1))
      .optional(),
    note: z.string().optional(),
    media_urls: z.array(z.string().min(1)).optional(),
    repair_photo_urls: z.array(z.string().min(1)).optional(),
  })
  .strict()

const feedbackMoveSchema = z
  .object({
    target_kind: z.enum(['maintenance', 'deep_cleaning', 'daily_necessities']),
  })
  .strict()

const feedbackProjectCompleteSchema = z
  .object({
    note: z.string().optional(),
    detail: z.string().optional(),
    source_task_id: z.string().optional(),
    started_at: z.string().optional(),
    ended_at: z.string().optional(),
    before_photos: z.array(z.string().min(1)).optional(),
    after_photos: z.array(z.string().min(1)).optional(),
    submit_id: z.string().trim().min(1).max(IDEMPOTENCY_SUBMIT_ID_MAX_LENGTH).optional(),
    step_key: z.string().trim().min(1).max(120).optional(),
    client_item_id: z.string().trim().min(1).max(120).optional(),
  })
  .strict()

type PropertyFeedbackNotificationKind = 'maintenance' | 'deep_cleaning' | 'daily_necessities'

function propertyFeedbackKindLabel(kind: PropertyFeedbackNotificationKind) {
  if (kind === 'deep_cleaning') return '深度清洁'
  if (kind === 'daily_necessities') return '日用品'
  return '维修'
}

export async function notifyPropertyFeedbackCreated(params: {
  id: string
  kind: PropertyFeedbackNotificationKind
  propertyId: string
  sourceTaskId?: string | null
  photoUrls?: string[] | null
  summary?: string | null
  actorUserId?: string | null
}) {
  const id = String(params.id || '').trim()
  if (!id) return
  const sourceTaskId = String(params.sourceTaskId || '').trim()
  const label = propertyFeedbackKindLabel(params.kind)
  const summary = String(params.summary || '').trim()
  const photoUrls = Array.from(new Set((params.photoUrls || []).map((url) => String(url || '').trim()).filter(Boolean)))
  try {
    const propertyCode = await loadMzappPropertyCode(params.propertyId)
    await emitNotificationEvent({
      type: 'ISSUE_REPORTED',
      policyKey: 'issue_reported',
      entity: 'property_feedback',
      entityId: id,
      eventId: `ISSUE_REPORTED_property_feedback_${id}_created`,
      propertyId: params.propertyId,
      title: `房源问题反馈：${label}`,
      body: summary ? `收到新的${label}反馈：${summary}`.slice(0, 240) : `收到新的${label}反馈`,
      data: {
        entity: 'property_feedback',
        entityId: id,
        action: sourceTaskId ? 'open_task' : 'open_notice',
        kind: 'issue_reported',
        feedback_id: id,
        feedback_kind: params.kind,
        task_id: sourceTaskId || undefined,
        property_code: propertyCode || undefined,
        issue_title: label,
        issue_detail: summary || undefined,
        photo_url: photoUrls[0] || undefined,
        photo_urls: photoUrls,
      },
      actorUserId: String(params.actorUserId || '').trim() || null,
      excludeActor: false,
    })
  } catch (error: any) {
    console.error(`[mzapp] property_feedback_notification_failed feedback_id=${id} message=${String(error?.message || error || '')}`)
  }
}

function mapWorkStatus(raw: any): 'open' | 'in_progress' | 'resolved' | 'cancelled' {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'in_progress') return 'in_progress'
  if (s === 'pending_review' || s === 'review_pending' || s === 'awaiting_review' || s === 'completed' || s === 'done' || s === 'ready' || s === 'resolved' || s === 'closed') return 'resolved'
  if (s === 'canceled' || s === 'cancelled') return 'cancelled'
  return 'open'
}

function feedbackStatusWhereSql(alias: string, want: string[]) {
  const wants = new Set((want || []).map((s) => String(s || '').trim()).filter(Boolean))
  if (!wants.size) wants.add('open')
  const clauses: string[] = []
  if (wants.has('open')) clauses.push(`(${alias}.status IS NULL OR lower(${alias}.status) NOT IN ('in_progress','pending_review','review_pending','awaiting_review','completed','done','ready','closed','canceled','cancelled'))`)
  if (wants.has('in_progress')) clauses.push(`lower(COALESCE(${alias}.status, '')) = 'in_progress'`)
  if (wants.has('resolved')) clauses.push(`lower(COALESCE(${alias}.status, '')) IN ('pending_review','review_pending','awaiting_review','completed','done','ready','closed')`)
  if (wants.has('cancelled')) clauses.push(`lower(COALESCE(${alias}.status, '')) IN ('canceled','cancelled')`)
  return clauses.length ? `(${clauses.join(' OR ')})` : 'true'
}

// Property history keeps review separate and filters before LIMIT, so solved
// records cannot crowd an older outstanding report out of the active request.
export function propertyFeedbackHistoryStatusWhereSql(alias: 'm' | 'd', want: string[]) {
  const statuses = new Set(want)
  const clauses: string[] = []
  const status = `lower(COALESCE(${alias}.status, ''))`
  if (statuses.has('open')) clauses.push(`${status} IN ('','open','pending','pending_assignment','assigned','todo','unassigned')`)
  if (statuses.has('in_progress')) clauses.push(`${status} = 'in_progress'`)
  if (statuses.has('pending_review')) clauses.push(`${status} IN ('pending_review','review_pending','awaiting_review')`)
  if (statuses.has('resolved') || statuses.has('closed')) clauses.push(`${status} IN ('resolved','completed','done','ready','closed')`)
  return clauses.length ? `(${clauses.join(' OR ')})` : 'false'
}

const colTypeCache = new Map<string, 'jsonb' | 'text[]' | 'unknown'>()

async function getColumnType(table: string, column: string): Promise<'jsonb' | 'text[]' | 'unknown'> {
  if (!pgPool) return 'unknown'
  const key = `${table}.${column}`
  const cached = colTypeCache.get(key)
  if (cached) return cached
  try {
    const r = await pgPool.query(
      `SELECT data_type, udt_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = $1
          AND column_name = $2
        LIMIT 1`,
      [table, column],
    )
    const row = r.rows?.[0]
    const dataType = String(row?.data_type || '').trim().toLowerCase()
    const udt = String(row?.udt_name || '').trim().toLowerCase()
    const t: 'jsonb' | 'text[]' | 'unknown' =
      dataType === 'jsonb' || udt === 'jsonb' ? 'jsonb' : udt === '_text' ? 'text[]' : 'unknown'
    colTypeCache.set(key, t)
    return t
  } catch {
    colTypeCache.set(key, 'unknown')
    return 'unknown'
  }
}

function sha256Hex(input: string) {
  return crypto.createHash('sha256').update(input).digest('hex')
}

function normalizeForFingerprint(input: any) {
  const s0 = String(input ?? '').trim()
  if (!s0) return ''
  const s1 = s0.replace(/\s+/g, ' ')
  const s2 = s1.replace(/[，。！？、,.!?;:()（）【】\[\]{}'"“”‘’\-_/\\]+/g, ' ')
  return s2.replace(/\s+/g, ' ').trim().toLowerCase()
}

function makeFeedbackFingerprint(args: {
  kind: 'maintenance' | 'deep_cleaning'
  property_id: string
  area?: string
  category_detail?: string
  areas?: string[]
  detail?: string
}) {
  const pid = String(args.property_id || '').trim()
  const kind = args.kind
  const detail = normalizeForFingerprint(args.detail).slice(0, 160)
  if (kind === 'maintenance') {
    const area = String(args.area || '').trim()
    const cat = String(args.category_detail || '').trim()
    return sha256Hex([pid, kind, area, cat, detail].join('|'))
  }
  const areas = (args.areas || []).map((s) => String(s || '').trim()).filter(Boolean).sort()
  return sha256Hex([pid, kind, areas.join(','), detail].join('|'))
}

let propertyDailyNecessitiesColumnsEnsured = false
let propertyDailyNecessitiesColumnsEnsuring: Promise<void> | null = null

// Required by migration 20260806_property_feedback_history_access_control:
// created_by_user_id text, updated_by_user_id text, deleted_at timestamptz,
// deleted_by_user_id text. Request paths verify this contract instead of
// silently accepting a partly migrated feedback table.
async function assertPropertyFeedbackAccessColumns(client: any, table: string) {
  await client.query(`SELECT created_by_user_id, updated_by_user_id, deleted_at, deleted_by_user_id FROM ${table} LIMIT 0`)
}

async function ensurePropertyMaintenanceColumns() {
  if (!pgPool) throw new MaintenanceWorkflowSchemaNotReady()
  assertMaintenanceRuntimeSchemaReady()
  await assertMaintenanceWorkflowSchemaReady(pgPool)
  await assertPropertyFeedbackAccessColumns(pgPool, 'property_maintenance')
}

type InternalMaintenanceFeedbackSource = 'cleaning_feedback' | 'inspection_feedback' | 'manager_feedback'

class InternalMaintenanceFeedbackError extends Error {
  constructor(public statusCode: number, public code: string) {
    super(code)
  }
}

async function resolveInternalMaintenanceFeedbackOrigin(user: any, propertyId: string, rawSourceTaskId: any): Promise<{
  feedbackSource: InternalMaintenanceFeedbackSource
  sourceTaskId: string | null
}> {
  const sourceTaskId = String(rawSourceTaskId || '').trim()
  const isManager = canViewAll(user)
  if (!sourceTaskId) {
    if (isManager) return { feedbackSource: 'manager_feedback', sourceTaskId: null }
    throw new InternalMaintenanceFeedbackError(400, 'maintenance_feedback_source_task_required')
  }
  if (!pgPool) throw new InternalMaintenanceFeedbackError(500, 'pg_not_available')
  const access = await propertyFeedbackSourceTaskAccess(user, propertyId, sourceTaskId)
  if (!access.exists) throw new InternalMaintenanceFeedbackError(404, 'maintenance_feedback_source_task_not_found')
  if (!access.canCreate || !access.feedbackSource) {
    throw new InternalMaintenanceFeedbackError(403, 'maintenance_feedback_source_task_forbidden')
  }
  return { feedbackSource: access.feedbackSource, sourceTaskId }
}

async function createInternalMaintenanceFromFeedback(input: {
  id: string
  propertyId: string
  occurredAt: string
  details: string
  createdBy: string
  createdAt: string
  submitterName: string
  photoCast: '' | '::jsonb' | '::text[]'
  photoValue: any
  workNo: string
  area: string
  categoryDetail?: string | null
  invoiceDescriptionEn?: string | null
  fingerprint: string
  clientItemId?: string | null
  feedbackSource: InternalMaintenanceFeedbackSource
  sourceTaskId: string | null
}, transactionClient?: any) {
  if (!pgPool) throw new InternalMaintenanceFeedbackError(500, 'pg_not_available')
  if (!isMaintenanceRuntimeSchemaReady()) throw new MaintenanceRuntimeSchemaNotReady()
  await assertMaintenanceWorkflowSchemaReady(pgPool)
  const client = transactionClient || await pgPool.connect()
  const ownsTransaction = !transactionClient
  try {
    if (ownsTransaction) await client.query('BEGIN')
    const created = await client.query(
      `INSERT INTO property_maintenance(
        id, property_id, occurred_at, details, created_by, created_by_user_id, created_at,
        status, submitted_at, submitter_name, photo_urls, work_no, area,
        invoice_description_en, dedup_fingerprint, feedback_source, source_task_id, category_detail, client_item_id
      ) VALUES ($1,$2,$3,$4,$5,$5,$6,'pending_assignment',$7,$8,$9${input.photoCast},$10,$11,$12,$13,$14,$15,$16,$17)
      RETURNING *`,
      [
        input.id,
        input.propertyId,
        input.occurredAt,
        input.details,
        input.createdBy,
        input.createdAt,
        input.createdAt,
        input.submitterName,
        input.photoValue,
        input.workNo,
        input.area,
        input.invoiceDescriptionEn || null,
        input.fingerprint,
        input.feedbackSource,
        input.sourceTaskId,
        input.categoryDetail || null,
        input.clientItemId || null,
      ],
    )
    const row = created?.rows?.[0] || null
    if (!row) throw new InternalMaintenanceFeedbackError(500, 'maintenance_feedback_create_failed')
    await upsertMaintenanceWorkTask(client, 'internal', row)
    await insertMaintenanceWorkflowEvent(client, {
      domain: 'internal',
      recordId: input.id,
      eventType: 'created',
      fromStatus: '',
      toStatus: 'pending_assignment',
      actorUserId: input.createdBy,
      actorName: input.submitterName,
      reason: null,
      payload: {
        feedback_source: input.feedbackSource,
        source_task_id: input.sourceTaskId,
        property_id: input.propertyId,
      },
    })
    if (ownsTransaction) await client.query('COMMIT')
    return row
  } catch (error) {
    if (ownsTransaction) {
      try { await client.query('ROLLBACK') } catch {}
    }
    throw error
  } finally {
    if (ownsTransaction) client.release()
  }
}

class PropertyDeepCleaningSchemaNotReady extends Error {
  constructor() {
    super('property_deep_cleaning_schema_not_ready')
    this.name = 'PropertyDeepCleaningSchemaNotReady'
  }
}

/** The controlled migration owns DDL; request paths only verify the required projection. */
async function ensurePropertyDeepCleaningColumns(client: any = pgPool) {
  if (!client) throw new PropertyDeepCleaningSchemaNotReady()
  try {
    await client.query(`SELECT id, property_id, status, submitted_at, project_desc, started_at, ended_at,
      duration_minutes, photo_urls, repair_photo_urls, attachment_urls, work_no, completed_at,
      review_status, project_items, invoice_description_en, dedup_fingerprint, client_item_id,
      source_task_id, created_by_user_id, updated_by_user_id, deleted_at, deleted_by_user_id
      FROM property_deep_cleaning
      LIMIT 0`)
  } catch {
    throw new PropertyDeepCleaningSchemaNotReady()
  }
}

type FeedbackKind = 'maintenance' | 'deep_cleaning'
type PropertyFeedbackRecordKind = FeedbackKind | 'daily_necessities'

type PropertyFeedbackProjectItem = {
  id: string
  name: string
  area?: string | null
  category?: string | null
  detail?: string | null
  note?: string | null
  started_at?: string | null
  ended_at?: string | null
  duration_minutes?: number | null
  before_photos: string[]
  after_photos: string[]
  status: 'open' | 'completed'
  completed_by?: string | null
  completed_at?: string | null
}

function normalizeUrlArray(raw: any): string[] {
  if (!raw) return []
  const input = typeof raw === 'string' ? (() => {
    const s = String(raw || '').trim()
    if (!s) return []
    if (s.startsWith('[') || s.startsWith('{')) {
      try { return JSON.parse(s) } catch { return [s] }
    }
    return [s]
  })() : raw
  if (!Array.isArray(input)) return []
  return input.map((x) => String(x || '').trim()).filter(Boolean)
}

function safeJsonParse(raw: any) {
  if (raw == null) return null
  if (typeof raw === 'object') return raw
  const s = String(raw || '').trim()
  if (!s) return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function toIsoOrNull(raw: any) {
  const s = String(raw || '').trim()
  if (!s) return null
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}

function feedbackPhotoFallbacks(kind: FeedbackKind, fallback?: any) {
  const fallbackBefore = normalizeUrlArray(
    fallback?.photo_urls || fallback?.attachment_urls || (kind === 'deep_cleaning' ? fallback?.attachment_urls : null),
  )
  const fallbackAfter = kind === 'deep_cleaning'
    ? normalizeUrlArray(fallback?.repair_photo_urls)
    : Array.from(new Set([
      ...normalizeUrlArray(fallback?.completion_photo_urls),
      ...normalizeUrlArray(fallback?.repair_photo_urls || fallback?.attachment_urls),
    ]))
  return { fallbackBefore, fallbackAfter }
}

function summarizeProjectItems(kind: FeedbackKind, itemsRaw: any, fallback?: any) {
  const items = (Array.isArray(itemsRaw) ? itemsRaw : safeJsonParse(itemsRaw) || [])
    .map((it: any) => {
      const startedAt = toIsoOrNull(it?.started_at)
      const endedAt = toIsoOrNull(it?.ended_at)
      const duration0 = Number(it?.duration_minutes)
      const duration = Number.isFinite(duration0) && duration0 >= 0 ? Math.trunc(duration0) : null
      return {
        id: String(it?.id || '').trim() || require('uuid').v4(),
        name: String(it?.name || '').trim(),
        area: String(it?.area || '').trim() || null,
        category: String(it?.category || '').trim() || null,
        detail: String(it?.detail || '').trim() || null,
        note: String(it?.note || '').trim() || null,
        started_at: startedAt,
        ended_at: endedAt,
        duration_minutes: duration,
        before_photos: normalizeUrlArray(it?.before_photos),
        after_photos: normalizeUrlArray(it?.after_photos),
        status: String(it?.status || '').trim().toLowerCase() === 'completed' ? 'completed' : 'open',
        completed_by: String(it?.completed_by || '').trim() || null,
        completed_at: toIsoOrNull(it?.completed_at),
      } as PropertyFeedbackProjectItem
    })
    .filter((it: PropertyFeedbackProjectItem) => it.name || it.detail || it.note || it.before_photos.length || it.after_photos.length)

  if (!items.length && fallback) {
    const { fallbackBefore, fallbackAfter } = feedbackPhotoFallbacks(kind, fallback)
    const fallbackStatus = mapWorkStatus(fallback?.status) === 'resolved' ? 'completed' : 'open'
    const fallbackProject = {
      id: String(fallback?.id || '').trim() ? `legacy-${String(fallback.id).trim()}` : require('uuid').v4(),
      name:
        kind === 'deep_cleaning'
          ? String(fallback?.project_desc || '').trim() || '深度清洁'
          : String(fallback?.area || fallback?.category || '').trim() || '维修项目',
      area: kind === 'maintenance' ? String(fallback?.area || fallback?.category || '').trim() || null : null,
      category: null,
      detail: String(fallback?.details || fallback?.notes || fallback?.detail || fallback?.remark || '').trim() || null,
      note: String(fallback?.repair_notes || '').trim() || null,
      started_at: kind === 'deep_cleaning' ? toIsoOrNull(fallback?.started_at) : null,
      ended_at: kind === 'deep_cleaning' ? toIsoOrNull(fallback?.ended_at) : null,
      duration_minutes: kind === 'deep_cleaning' && Number.isFinite(Number(fallback?.duration_minutes)) ? Math.trunc(Number(fallback?.duration_minutes)) : null,
      before_photos: fallbackBefore,
      after_photos: fallbackAfter,
      status: fallbackStatus,
      completed_by: null,
      completed_at: toIsoOrNull(fallback?.completed_at),
    } as PropertyFeedbackProjectItem
    items.push(fallbackProject)
  }

  const names = items.map((it: PropertyFeedbackProjectItem) => it.name).filter(Boolean)
  const started = items.map((it: PropertyFeedbackProjectItem) => it.started_at).filter(Boolean).sort()[0] || null
  const ended = items.map((it: PropertyFeedbackProjectItem) => it.ended_at).filter(Boolean).sort().slice(-1)[0] || null
  const duration = items.reduce((sum: number, it: PropertyFeedbackProjectItem) => sum + (Number(it.duration_minutes) || 0), 0)
  const { fallbackBefore, fallbackAfter } = feedbackPhotoFallbacks(kind, fallback)
  const beforePhotos = Array.from(new Set([
    ...items.flatMap((it: PropertyFeedbackProjectItem) => it.before_photos),
    ...fallbackBefore,
  ]))
  const afterPhotos = Array.from(new Set([
    ...items.flatMap((it: PropertyFeedbackProjectItem) => it.after_photos),
    ...fallbackAfter,
  ]))
  const allCompleted = items.length > 0 && items.every((it: PropertyFeedbackProjectItem) => it.status === 'completed')
  const anyCompleted = items.some((it: PropertyFeedbackProjectItem) => it.status === 'completed')
  return {
    items,
    project_desc: names.join('；') || null,
    started_at: started,
    ended_at: ended,
    duration_minutes: duration > 0 ? duration : null,
    photo_urls: beforePhotos,
    repair_photo_urls: afterPhotos,
    status: allCompleted ? 'completed' : anyCompleted ? 'in_progress' : 'pending',
    completed_at: allCompleted ? (items.map((it: PropertyFeedbackProjectItem) => it.completed_at).filter(Boolean).sort().slice(-1)[0] || new Date().toISOString()) : null,
  }
}

async function syncFeedbackWorkTask(
  kind: FeedbackKind,
  id: string,
  status: string,
  client: any = pgPool,
  evidence?: { actorUserId?: string | null; completedAt?: string | null; completionPhotoUrls?: string[]; completionNote?: string | null },
) {
  if (!client) return
  const sourceType = kind === 'maintenance' ? 'property_maintenance' : 'property_deep_cleaning'
  const workStatus = mapWorkStatus(status)
  const existingResult = await client.query(
    `SELECT *
       FROM work_tasks
      WHERE source_type = $1
        AND source_id = $2
      LIMIT 1
      FOR UPDATE`,
    [sourceType, id],
  )
  const existing = existingResult?.rows?.[0] || null
  if (!existing) return
  const nextStatus = workStatus === 'resolved'
    ? 'done'
    : workStatus === 'cancelled'
      ? 'cancelled'
      : workStatus === 'in_progress'
        ? 'in_progress'
        : 'todo'
  const completionPhotoUrls = normalizeWorkTaskPhotoUrls(evidence?.completionPhotoUrls)
  await client.query(
    `UPDATE work_tasks
        SET status = $1,
            completion_photo_urls = CASE WHEN $2::boolean THEN $3::jsonb ELSE completion_photo_urls END,
            completion_note = CASE WHEN $2::boolean THEN $4 ELSE completion_note END,
            updated_at = now()
      WHERE id = $5`,
    [nextStatus, workStatus === 'resolved', JSON.stringify(completionPhotoUrls), evidence?.completionNote || null, String(existing.id)],
  )
  const terminal = workStatus === 'resolved' || workStatus === 'cancelled'
  const wasTerminal = dailyTaskWorkRecordProjection(existing).work_record_state !== 'active'
  if (terminal && !wasTerminal) {
    const occurredAt = evidence?.completedAt || new Date().toISOString()
    const workRecordDate = melbourneDateOnly(occurredAt)
    const recordState = workStatus === 'cancelled' ? 'cancelled' : 'pending_review'
    await emitWorkTaskEvent({
      taskId: `work_task:${String(existing.id)}`,
      sourceType: 'work_tasks',
      sourceRefIds: [String(existing.id), id],
      eventType: workStatus === 'cancelled' ? 'TASK_REMOVED' : 'TASK_COMPLETED',
      changeScope: 'membership',
      changedFields: [
        'status',
        'source_workflow_status',
        'completion_photo_urls',
        'completion_note',
        'completed_at',
        'work_record_visible',
        'work_record_state',
        'work_record_date',
        'original_scheduled_date',
        'work_record_read_only',
        'counts_as_active_task',
      ],
      patch: {
        status: nextStatus,
        source_workflow_status: recordState,
        completion_photo_urls: completionPhotoUrls,
        completion_note: evidence?.completionNote || null,
        completed_at: occurredAt,
        work_record_visible: Boolean(workRecordDate),
        work_record_state: recordState,
        work_record_date: workRecordDate,
        original_scheduled_date: dayOnly(existing.scheduled_date),
        work_record_read_only: true,
        counts_as_active_task: false,
      },
      payload: {
        execution_evidence: {
          kind: 'manager_feedback_completion',
          is_execution: false,
          actor_user_id: evidence?.actorUserId || null,
        },
      },
      occurredAt,
      causedByUserId: evidence?.actorUserId || null,
      visibilityHints: buildWorkTaskVisibilityHints(existing),
    }, client)
  }
}

async function ensurePropertyDailyNecessitiesColumns() {
  if (!pgPool) return
  if (propertyDailyNecessitiesColumnsEnsured) return
  if (propertyDailyNecessitiesColumnsEnsuring) return propertyDailyNecessitiesColumnsEnsuring
  propertyDailyNecessitiesColumnsEnsuring = (async () => {
    await pgPool.query(`CREATE TABLE IF NOT EXISTS property_daily_necessities (
        id text PRIMARY KEY,
        property_id text,
        created_by text,
        created_at timestamptz DEFAULT now()
      );`)
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS property_code text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS status text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS item_name text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS quantity integer;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS note text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS photo_urls jsonb;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS source_task_id text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS submitted_at timestamptz;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS submitter_name text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS invoice_description_en text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS dedup_fingerprint text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS updated_at timestamptz;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS created_by_user_id text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS updated_by_user_id text;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS deleted_at timestamptz;')
    await pgPool.query('ALTER TABLE property_daily_necessities ADD COLUMN IF NOT EXISTS deleted_by_user_id text;')
    await pgPool.query('CREATE INDEX IF NOT EXISTS idx_property_daily_necessities_prop ON property_daily_necessities(property_id);')
    await pgPool.query('CREATE INDEX IF NOT EXISTS idx_property_daily_necessities_status ON property_daily_necessities(status);')
    await pgPool.query('CREATE INDEX IF NOT EXISTS idx_property_daily_necessities_created_at ON property_daily_necessities(created_at);')
    propertyDailyNecessitiesColumnsEnsured = true
  })().catch((e) => {
    propertyDailyNecessitiesColumnsEnsured = false
    propertyDailyNecessitiesColumnsEnsuring = null
    throw e
  }).finally(() => {
    propertyDailyNecessitiesColumnsEnsuring = null
  })
  return propertyDailyNecessitiesColumnsEnsuring
}

router.get('/property-feedbacks', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const propertyId = String((req.query as any)?.property_id || '').trim()
  const propertyCode = String((req.query as any)?.property_code || '').trim()
  const sourceTaskId = String((req.query as any)?.source_task_id || '').trim()
  const propertyHistory = String(req.query.history_scope || '') === 'property'
  if (propertyHistory && !sourceTaskId) return res.status(400).json({ message: 'property_feedback_source_task_required' })
  if (!propertyId && !propertyCode) return res.status(400).json({ message: 'missing property_id' })

  const statusRaw = String((req.query as any)?.status || 'open,in_progress').trim()
  const want = statusRaw
    .split(',')
    .map((s) => String(s || '').trim())
    .filter(Boolean)

  const dailyStatusSet = new Set(['need_replace', 'replaced', 'no_action'])
  const dailyWanted = want.filter((s) => dailyStatusSet.has(String(s || '').trim()))
  const dailyFilter = dailyWanted.length ? dailyWanted : ['need_replace']

  const limit0 = Number((req.query as any)?.limit || 20)
  const limit = Number.isFinite(limit0) ? Math.max(1, Math.min(50, Math.trunc(limit0))) : 20
  const offset = propertyHistory ? Number(req.query.offset || 0) : 0
  if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ code: 'invalid_history_offset' })
  const fetchLimit = limit + offset

  try {
    if (!hasPg || !pgPool) return res.json([])
    const pool = pgPool
    // Resolve an exact property first so this company-wide internal read rule
    // cannot be widened by an arbitrary property identifier.
    const propertyResult = await pool.query(
      `SELECT id::text AS id, code
         FROM properties
        WHERE ($1::text IS NOT NULL AND id::text = $1)
          AND ($2::text IS NULL OR code = $2)
        UNION ALL
       SELECT id::text AS id, code
         FROM properties
        WHERE $1::text IS NULL AND $2::text IS NOT NULL AND code = $2
        LIMIT 2`,
      [propertyId || null, propertyCode || null],
    )
    const property = propertyResult?.rows?.[0] || null
    if (!property || propertyResult.rows.length !== 1) {
      return res.status(403).json({ message: 'forbidden_property_feedback' })
    }
    const scopedPropertyId = String(property.id || '').trim()
    if (sourceTaskId) {
      const sourceAccess = await propertyFeedbackSourceTaskAccess(user, scopedPropertyId, sourceTaskId)
      if (!sourceAccess.canViewHistory) return res.status(403).json({ message: 'forbidden_property_feedback_source_task' })
    } else if (!canViewAll(user)) {
      // Non-manager history is always bound to one exact cleaning source task.
      // Property/date inference would expose unrelated later reports.
      return res.status(400).json({ message: 'property_feedback_source_task_required' })
    }
    assertMaintenanceRuntimeSchemaReady()
    const canManageMaintenanceWorkflow = isPropertyFeedbackManager(user)
      || await userHasAnyPerm(user, [MAINTENANCE_WORKFLOW_MANAGE_PERMISSION])
    const feedbackCapabilityContext = { canManageMaintenanceWorkflow, propertyHistory }
    const unresolvedMaintSql = propertyHistory ? propertyFeedbackHistoryStatusWhereSql('m', want) : feedbackStatusWhereSql('m', want)
    const unresolvedDeepSql = propertyHistory ? propertyFeedbackHistoryStatusWhereSql('d', want) : feedbackStatusWhereSql('d', want)
    const settle = async (label: string, loader: () => Promise<any[]>) => {
      try {
        return { items: await loader(), error: null as string | null }
      } catch (e: any) {
        return { items: [] as any[], error: `${label}:unavailable` }
      }
    }
    const [maintenanceResult, deepResult, dailyResult] = await Promise.all([
      settle('maintenance', async () => {
        try {
          await ensurePropertyMaintenanceColumns()
        } catch {}
        const r = await pool.query(
          `SELECT m.*
             FROM property_maintenance m
            WHERE m.property_id::text = $1
              AND ($3::text IS NULL OR m.source_task_id::text = $3)
              AND m.deleted_at IS NULL
              AND (${unresolvedMaintSql})
            ORDER BY COALESCE(m.submitted_at, m.created_at) DESC NULLS LAST, m.id::text DESC
            LIMIT $2`,
          [scopedPropertyId, fetchLimit, propertyHistory ? null : sourceTaskId || null],
        )
        // Select the global history page before querying per-record lock evidence.
        // Legacy exact-source reads retain their existing response/error behavior.
        if (propertyHistory) return (r?.rows || []).map((row: any) => ({
          kind: 'maintenance' as const, id: String(row.id),
          created_at: row.submitted_at || row.created_at || null, row,
        }))
        return Promise.all((r?.rows || []).map(async (row: any) => propertyFeedbackResponseFromRow('maintenance', await enrichPropertyFeedbackLocks(pool, 'maintenance', row), user, feedbackCapabilityContext)))
      }),
      settle('deep_cleaning', async () => {
        try {
          await ensurePropertyDeepCleaningColumns()
        } catch {}
        const r = await pool.query(
          `SELECT d.*
             FROM property_deep_cleaning d
            WHERE d.property_id::text = $1
              AND ($3::text IS NULL OR d.source_task_id::text = $3)
              AND d.deleted_at IS NULL
              AND (${unresolvedDeepSql})
            ORDER BY COALESCE(d.submitted_at, d.created_at) DESC NULLS LAST, d.id::text DESC
            LIMIT $2`,
          [scopedPropertyId, fetchLimit, propertyHistory ? null : sourceTaskId || null],
        )
        // Select the global history page before querying per-record lock evidence.
        // Legacy exact-source reads retain their existing response/error behavior.
        if (propertyHistory) return (r?.rows || []).map((row: any) => ({
          kind: 'deep_cleaning' as const, id: String(row.id),
          created_at: row.submitted_at || row.created_at || null, row,
        }))
        return Promise.all((r?.rows || []).map(async (row: any) => propertyFeedbackResponseFromRow('deep_cleaning', await enrichPropertyFeedbackLocks(pool, 'deep_cleaning', row), user, feedbackCapabilityContext)))
      }),
      settle('daily_necessities', async () => {
        try {
          await ensurePropertyDailyNecessitiesColumns()
        } catch {}
        const params: any[] = [scopedPropertyId, propertyHistory ? dailyWanted : dailyFilter, fetchLimit, propertyHistory ? null : sourceTaskId || null]
        const r = await pool.query(
          `SELECT n.*
             FROM property_daily_necessities n
            WHERE n.property_id::text = $1
              AND ($4::text IS NULL OR n.source_task_id::text = $4)
              AND n.deleted_at IS NULL
              AND COALESCE(n.status, '') = ANY($2::text[])
            ORDER BY COALESCE(n.submitted_at, n.created_at) DESC NULLS LAST, n.id::text DESC
            LIMIT $3`,
          params,
        )
        // Select the global history page before querying per-record lock evidence.
        // Legacy exact-source reads retain their existing response/error behavior.
        if (propertyHistory) return (r?.rows || []).map((row: any) => ({
          kind: 'daily_necessities' as const, id: String(row.id),
          created_at: row.submitted_at || row.created_at || null, row,
        }))
        return Promise.all((r?.rows || []).map(async (row: any) => propertyFeedbackResponseFromRow('daily_necessities', await enrichPropertyFeedbackLocks(pool, 'daily_necessities', row), user, feedbackCapabilityContext)))
      }),
    ])
    const out = [
      ...maintenanceResult.items,
      ...deepResult.items,
      ...dailyResult.items,
    ]
    const errors = [
      maintenanceResult.error,
      deepResult.error,
      dailyResult.error,
    ].filter(Boolean) as string[]
    out.sort((a, b) => {
      const timestamp = (value: any) => Number.isFinite(Date.parse(String(value || ''))) ? Date.parse(String(value)) : 0
      const compare = (left: string, right: string) => left === right ? 0 : left < right ? -1 : 1
      return timestamp(b.created_at) - timestamp(a.created_at)
        || compare(b.kind, a.kind) || compare(b.id, a.id)
    })
    if ((propertyHistory || !out.length) && errors.length) return res.status(500).json({ message: 'property_feedbacks_failed', errors })
    const page = out.slice(offset, offset + limit)
    if (propertyHistory) {
      const enrichedPage = await settle('history', () => Promise.all(page.map(async (item: any) =>
        propertyFeedbackResponseFromRow(item.kind, await enrichPropertyFeedbackLocks(pool, item.kind, item.row), user, feedbackCapabilityContext),
      )))
      if (enrichedPage.error) return res.status(500).json({ message: 'property_feedbacks_failed', errors: [enrichedPage.error] })
      return res.json(enrichedPage.items)
    }
    return res.json(page)
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    return res.status(500).json({ message: e?.message || 'property_feedbacks_failed' })
  }
})

router.post('/property-feedbacks', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  const parsed = feedbackCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  try {
    if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
    const pool = pgPool
    if (parsed.data.kind !== 'maintenance') {
      const sourceTaskId = String(parsed.data.source_task_id || '').trim()
      if (!sourceTaskId) {
        if (!canViewAll(user)) return res.status(400).json({ code: 'property_feedback_source_task_required' })
      } else {
        const sourceAccess = await propertyFeedbackSourceTaskAccess(user, parsed.data.property_id, sourceTaskId)
        if (!sourceAccess.exists) return res.status(404).json({ code: 'property_feedback_source_task_not_found' })
        if (!sourceAccess.canCreate) return res.status(403).json({ code: 'property_feedback_source_task_forbidden' })
      }
    }
    const submitId = String(parsed.data.submit_id || '').trim()
    const stepKey = String(parsed.data.step_key || '').trim()
    const clientItemId = String(parsed.data.client_item_id || '').trim()
    const payloadHash = buildIdempotencyPayloadHash(parsed.data)
    const receiptScopeId = clientItemId || `${String(parsed.data.property_id || '').trim()}:${String(parsed.data.kind || '').trim()}`
    const receiptScope = submitId && stepKey
      ? {
          scopeType: 'property_feedback_create',
          scopeId: receiptScopeId,
          submitId,
          stepKey,
        }
      : null
    const respondReceipt = async (statusCode: number, body: any) => {
      if (receiptScope) {
        await saveIdempotentStepReceipt(pool, receiptScope, payloadHash, body)
      }
      return res.status(statusCode).json(body)
    }
    if (receiptScope) {
      await assertIdempotentStepReceiptsReady(pool)
      const receipt = await loadIdempotentStepReceipt(pool, receiptScope)
      if (receipt) {
        if (String(receipt.payload_hash || '') !== payloadHash) {
          return res.status(409).json({ message: 'idempotency_conflict', submit_id: submitId, step_key: stepKey, client_item_id: clientItemId || null })
        }
        return res.status(200).json(receipt.response_json || { ok: true })
      }
    }
    if (receiptScope && clientItemId && (parsed.data.kind === 'maintenance' || parsed.data.kind === 'deep_cleaning')) {
      const existing = await loadPropertyFeedbackByClientItemId(parsed.data.kind, parsed.data.property_id, clientItemId, pool)
      if (existing?.id) return res.status(200).json({ ok: true, id: String(existing.id), existing_id: String(existing.id) })
    }
    const now = new Date()
    const createdAt = now.toISOString()
    const occurredAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const submitterName = String(user.username || user.sub || '').trim() || 'unknown'
    const createdBy = String(user.sub || '').trim() || submitterName
    const id = require('uuid').v4()
    const duplicateWindowHours = 24

    if (parsed.data.kind === 'maintenance') {
      if (!isMaintenanceRuntimeSchemaReady()) {
        return res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })
      }
      try {
        await ensurePropertyMaintenanceColumns()
      } catch {}
      let origin: { feedbackSource: InternalMaintenanceFeedbackSource; sourceTaskId: string | null }
      try {
        origin = await resolveInternalMaintenanceFeedbackOrigin(user, parsed.data.property_id, parsed.data.source_task_id)
      } catch (error) {
        if (error instanceof InternalMaintenanceFeedbackError) {
          return res.status(error.statusCode).json({ code: error.code })
        }
        throw error
      }
      const photoType = await getColumnType('property_maintenance', 'photo_urls')
      const invoiceDescriptionEn = String((parsed.data as any).invoice_description_en || '').trim()
      const photoCast = photoType === 'jsonb' ? '::jsonb' : photoType === 'text[]' ? '::text[]' : ''

      const items = Array.isArray((parsed.data as any).items) && (parsed.data as any).items.length ? ((parsed.data as any).items as any[]) : null
      const prepared = (items || []).map((x) => ({
        area: String(x?.area || '').trim(),
        category: String(x?.category || '').trim(),
        detail: String(x?.detail || '').trim(),
        media_urls: Array.isArray(x?.media_urls) ? (x.media_urls as any[]) : [],
      }))

      if (items) {
        for (const it of prepared) {
          if (!it.area) return res.status(400).json({ message: 'missing area' })
          if (!it.detail) return res.status(400).json({ message: 'missing detail' })
        }
        for (const it of prepared) {
          const fingerprint = makeFeedbackFingerprint({
            kind: 'maintenance',
            property_id: parsed.data.property_id,
            area: it.area,
            category_detail: it.category,
            detail: it.detail,
          })
          const dup = await pgPool.query(
            `SELECT id
               FROM property_maintenance
              WHERE property_id = $1
                AND dedup_fingerprint = $2
                AND source_task_id::text IS NOT DISTINCT FROM $4::text
                AND (status IS NULL OR lower(status) NOT IN ('completed','done','ready','canceled','cancelled'))
                AND COALESCE(submitted_at, created_at) >= now() - ($3::int * interval '1 hour')
              ORDER BY COALESCE(submitted_at, created_at) DESC
              LIMIT 1`,
            [parsed.data.property_id, fingerprint, duplicateWindowHours, origin.sourceTaskId],
          )
          if (dup.rowCount) return await respondReceipt(200, { ok: true, existing_id: String(dup.rows[0].id) })
        }

        const createdIds: string[] = []
        const createdFeedbacks: Array<{ id: string; summary: string; photoUrls: string[] }> = []
        for (const it of prepared) {
          const rowId = require('uuid').v4()
          const workNo = makeWorkNo('R', occurredAt)
          const fingerprint = makeFeedbackFingerprint({
            kind: 'maintenance',
            property_id: parsed.data.property_id,
            area: it.area,
            category_detail: it.category,
            detail: it.detail,
          })
          const photoValue = photoType === 'jsonb' ? JSON.stringify(it.media_urls || []) : (it.media_urls || [])
          await createInternalMaintenanceFromFeedback({
            id: rowId,
            propertyId: parsed.data.property_id,
            occurredAt,
            details: it.detail,
            createdBy,
            createdAt,
            submitterName,
            photoCast,
            photoValue,
            workNo,
            area: it.area,
            categoryDetail: it.category || null,
            invoiceDescriptionEn: invoiceDescriptionEn || null,
            fingerprint,
            clientItemId: null,
            feedbackSource: origin.feedbackSource,
            sourceTaskId: origin.sourceTaskId,
          })
          createdIds.push(rowId)
          createdFeedbacks.push({ id: rowId, summary: it.detail, photoUrls: it.media_urls })
        }
        for (const feedback of createdFeedbacks) {
          await notifyPropertyFeedbackCreated({
            id: feedback.id,
            kind: 'maintenance',
            propertyId: parsed.data.property_id,
            sourceTaskId: origin.sourceTaskId,
            photoUrls: feedback.photoUrls,
            summary: feedback.summary,
            actorUserId: createdBy,
          })
        }
        return await respondReceipt(201, { ok: true, ids: createdIds })
      }

      const area = String(parsed.data.area || '').trim()
      const detail = String((parsed.data as any).detail || '').trim()
      const categoryDetail = String((parsed.data as any).category || '').trim()
      const singleInvoiceDescriptionEn = String((parsed.data as any).invoice_description_en || '').trim()
      if (!area) return res.status(400).json({ message: 'missing area' })
      if (!detail) return res.status(400).json({ message: 'missing detail' })
      const mediaUrls = (parsed.data as any).media_urls || []
      const photoValue = photoType === 'jsonb' ? JSON.stringify(mediaUrls) : mediaUrls
      const workNo = makeWorkNo('R', occurredAt)
      const fingerprint = makeFeedbackFingerprint({
        kind: 'maintenance',
        property_id: parsed.data.property_id,
        area,
        category_detail: categoryDetail,
        detail,
      })
      const createdOrExisting = await pgRunInTransaction(async (client: any) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`maintenance-feedback:${String(parsed.data.property_id)}:${String(origin.sourceTaskId || 'manager')}:${fingerprint}`])
        const dup = await client.query(
          `SELECT id
             FROM property_maintenance
            WHERE property_id = $1
              AND dedup_fingerprint = $2
              AND source_task_id::text IS NOT DISTINCT FROM $4::text
              AND (status IS NULL OR lower(status) NOT IN ('completed','done','ready','canceled','cancelled'))
              AND COALESCE(submitted_at, created_at) >= now() - ($3::int * interval '1 hour')
            ORDER BY COALESCE(submitted_at, created_at) DESC
            LIMIT 1`,
          [parsed.data.property_id, fingerprint, duplicateWindowHours, origin.sourceTaskId],
        )
        if (dup.rowCount) return { existingId: String(dup.rows[0].id) }
        const created = await createInternalMaintenanceFromFeedback({
          id,
          propertyId: parsed.data.property_id,
          occurredAt,
          details: detail,
          createdBy,
          createdAt,
          submitterName,
          photoCast,
          photoValue,
          workNo,
          area,
          categoryDetail: categoryDetail || null,
          invoiceDescriptionEn: singleInvoiceDescriptionEn || null,
          fingerprint,
          clientItemId: clientItemId || null,
          feedbackSource: origin.feedbackSource,
          sourceTaskId: origin.sourceTaskId,
        }, client)
        return { id: String(created.id) }
      })
      if (!createdOrExisting) throw new InternalMaintenanceFeedbackError(500, 'maintenance_feedback_create_failed')
      if (createdOrExisting.existingId) return await respondReceipt(200, { ok: true, existing_id: createdOrExisting.existingId })
      const createdId = String(createdOrExisting.id || id)
      void notifyPropertyFeedbackCreated({
        id: createdId,
        kind: 'maintenance',
        propertyId: parsed.data.property_id,
        sourceTaskId: origin.sourceTaskId,
        photoUrls: mediaUrls,
        summary: detail,
        actorUserId: createdBy,
      })
      return await respondReceipt(201, { ok: true, id })
    }

    if (parsed.data.kind === 'daily_necessities') {
      try {
        await ensurePropertyDailyNecessitiesColumns()
      } catch {}
      const status = String((parsed.data as any).status || '').trim()
      const itemName = String((parsed.data as any).item_name || '').trim()
      const quantity0 = (parsed.data as any).quantity
      const quantity = quantity0 == null ? NaN : Number(quantity0)
      const note = String((parsed.data as any).note || '').trim()
      const invoiceDescriptionEn = String((parsed.data as any).invoice_description_en || '').trim()
      const mediaUrls = Array.isArray((parsed.data as any).media_urls) ? (parsed.data as any).media_urls : []
      if (!dailyNecessitiesStatusSchema.safeParse(status).success) return res.status(400).json({ message: 'invalid status' })
      if (!itemName) return res.status(400).json({ message: 'missing item_name' })
      if (!Number.isFinite(quantity) || quantity < 1) return res.status(400).json({ message: 'invalid quantity' })
      if (!note && !mediaUrls.length) return res.status(400).json({ message: 'missing note' })

      const fingerprint = sha256Hex([parsed.data.property_id, status, normalizeForFingerprint(itemName), String(quantity), normalizeForFingerprint(note)].join('|'))
      const dup = await pgPool.query(
        `SELECT id
           FROM property_daily_necessities
          WHERE property_id = $1
            AND dedup_fingerprint = $2
            AND source_task_id::text IS NOT DISTINCT FROM $4::text
            AND COALESCE(submitted_at, created_at) >= now() - ($3::int * interval '1 hour')
          ORDER BY COALESCE(submitted_at, created_at) DESC
          LIMIT 1`,
        [parsed.data.property_id, fingerprint, duplicateWindowHours, parsed.data.source_task_id || null],
      )
      if (dup.rowCount) return await respondReceipt(200, { ok: true, existing_id: String(dup.rows[0].id) })

      await pgPool.query(
        `INSERT INTO property_daily_necessities(
        id, property_id, status, item_name, quantity, note, photo_urls,
          source_task_id, created_by, created_by_user_id, created_at, submitted_at, submitter_name, invoice_description_en, dedup_fingerprint
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$9,$10,$11,$12,$13,$14)
        RETURNING id`,
        [
          id,
          parsed.data.property_id,
          status,
          itemName,
          Math.trunc(quantity),
          note || null,
          JSON.stringify(mediaUrls),
          (parsed.data as any).source_task_id || null,
          createdBy,
          createdAt,
          createdAt,
          submitterName,
          invoiceDescriptionEn || null,
          fingerprint,
        ],
      )
      await notifyPropertyFeedbackCreated({
        id,
        kind: 'daily_necessities',
        propertyId: parsed.data.property_id,
        sourceTaskId: parsed.data.source_task_id,
        photoUrls: mediaUrls,
        summary: note || `${itemName} × ${Math.trunc(quantity)}`,
        actorUserId: createdBy,
      })
      return await respondReceipt(201, { ok: true, id })
    }

    const areas = parsed.data.areas || []
    if (!areas.length) return res.status(400).json({ message: 'missing areas' })
    const mediaUrls = parsed.data.media_urls || []
    if (!mediaUrls.length) return res.status(400).json({ message: 'missing photos' })
    const detail = String((parsed.data as any).detail || '').trim()
    const invoiceDescriptionEn = String((parsed.data as any).invoice_description_en || '').trim()
    if (!detail) return res.status(400).json({ message: 'missing detail' })
    await ensurePropertyDeepCleaningColumns(pool)
    const projectDesc = areas.join('、')
    const deepPhotoType = await getColumnType('property_deep_cleaning', 'photo_urls')
    const deepAttachType = await getColumnType('property_deep_cleaning', 'attachment_urls')
    const photoExpr = deepPhotoType === 'jsonb' ? '$12::jsonb' : deepPhotoType === 'text[]' ? '$12::text[]' : '$12'
    const attachExpr = deepAttachType === 'jsonb' ? '$13::jsonb' : deepAttachType === 'text[]' ? '$13::text[]' : '$13'
    const photoValue = deepPhotoType === 'jsonb' ? JSON.stringify(mediaUrls) : mediaUrls
    const attachValue = deepAttachType === 'jsonb' ? JSON.stringify(mediaUrls) : mediaUrls
    const workNo = makeWorkNo('DC', occurredAt)
    const fingerprint = makeFeedbackFingerprint({
      kind: 'deep_cleaning',
      property_id: parsed.data.property_id,
      areas,
      detail,
    })
    const dup = await pgPool.query(
      `SELECT id
         FROM property_deep_cleaning
        WHERE property_id = $1
          AND dedup_fingerprint = $2
          AND source_task_id::text IS NOT DISTINCT FROM $4::text
          AND (status IS NULL OR lower(status) NOT IN ('completed','done','ready','canceled','cancelled'))
          AND COALESCE(submitted_at, created_at) >= now() - ($3::int * interval '1 hour')
        ORDER BY COALESCE(submitted_at, created_at) DESC
        LIMIT 1`,
      [parsed.data.property_id, fingerprint, duplicateWindowHours, parsed.data.source_task_id || null],
    )
    if (dup.rowCount) return await respondReceipt(200, { ok: true, existing_id: String(dup.rows[0].id) })
      await pgPool.query(
      `INSERT INTO property_deep_cleaning(
        id, property_id, occurred_at, project_desc, details, created_by, created_by_user_id, created_at,
        status, submitted_at, submitter_name, work_no, photo_urls, attachment_urls, review_status, invoice_description_en, dedup_fingerprint, client_item_id, source_task_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,${photoExpr},${attachExpr},$14,$15,$16,$17,$18)
      RETURNING id`,
      [
        id,
        parsed.data.property_id,
        occurredAt,
        projectDesc,
        detail,
        createdBy,
        createdAt,
        'pending',
        createdAt,
        submitterName,
        workNo,
        photoValue,
        attachValue,
        'pending',
        invoiceDescriptionEn || null,
        fingerprint,
        clientItemId || null,
        parsed.data.source_task_id || null,
      ],
    )
    try {
      await pgPool.query(
        `UPDATE property_deep_cleaning
            SET work_no = COALESCE(NULLIF(work_no, ''), $2)
          WHERE id = $1`,
        [id, workNo],
      )
    } catch {}
    await notifyPropertyFeedbackCreated({
      id,
      kind: 'deep_cleaning',
      propertyId: parsed.data.property_id,
      sourceTaskId: parsed.data.source_task_id,
      photoUrls: mediaUrls,
      summary: detail,
      actorUserId: createdBy,
    })
    return await respondReceipt(201, { ok: true, id })
  } catch (e: any) {
    if (e instanceof IdempotentStepReceiptsNotReady) return res.status(503).json({ code: e.message })
    return res.status(500).json({ message: e?.message || 'property_feedbacks_create_failed' })
  }
})

async function loadPropertyFeedbackRow(kind: FeedbackKind, id: string, client: any = pgPool, lockForUpdate = false) {
  if (!client) return null
  const lockClause = lockForUpdate ? ' FOR UPDATE' : ''
  if (kind === 'maintenance') {
    await ensurePropertyMaintenanceColumns()
    const r = await client.query(
      `SELECT *, 'property_maintenance'::text AS feedback_source_table FROM property_maintenance WHERE id = $1 AND deleted_at IS NULL LIMIT 1${lockClause}`,
      [id],
    )
    return r.rows?.[0] || null
  }
  await ensurePropertyDeepCleaningColumns(client)
  const r = await client.query(`SELECT * FROM property_deep_cleaning WHERE id = $1 AND deleted_at IS NULL LIMIT 1${lockClause}`, [id])
  return r.rows?.[0] || null
}

/**
 * A stable mobile draft ID remains the durable fallback when a business write
 * commits but the receipt response is interrupted.
 */
async function loadPropertyFeedbackByClientItemId(kind: FeedbackKind, propertyId: string, clientItemId: string, client: any = pgPool) {
  if (!client) return null
  const stableId = String(clientItemId || '').trim()
  if (!stableId) return null
  if (kind === 'maintenance') {
    await assertMaintenanceWorkflowSchemaReady(client)
    const result = await client.query(
      `SELECT id FROM property_maintenance WHERE property_id = $1 AND client_item_id = $2 LIMIT 1`,
      [propertyId, stableId],
    )
    return result.rows?.[0] || null
  }
  await ensurePropertyDeepCleaningColumns(client)
  const result = await client.query(
    `SELECT id FROM property_deep_cleaning WHERE property_id = $1 AND client_item_id = $2 LIMIT 1`,
    [propertyId, stableId],
  )
  return result.rows?.[0] || null
}

function isPropertyFeedbackManager(user: any) {
  return hasRole(user, 'admin') || hasRole(user, 'offline_manager')
}

function isMaintenanceFeedbackDeleteManager(user: any) {
  return isPropertyFeedbackManager(user) || hasRole(user, 'customer_service')
}

function feedbackSourceType(kind: PropertyFeedbackRecordKind) {
  if (kind === 'maintenance') return 'property_maintenance'
  if (kind === 'deep_cleaning') return 'property_deep_cleaning'
  return 'property_daily_necessities'
}

function feedbackTaskKind(kind: PropertyFeedbackRecordKind) {
  if (kind === 'maintenance') return 'maintenance'
  if (kind === 'deep_cleaning') return 'deep_cleaning'
  return 'daily_necessities'
}

async function ensurePropertyFeedbackKindColumns(kind: PropertyFeedbackRecordKind, client: any = pgPool) {
  if (kind === 'maintenance') return ensurePropertyMaintenanceColumns()
  if (kind === 'deep_cleaning') return ensurePropertyDeepCleaningColumns(client)
  return ensurePropertyDailyNecessitiesColumns()
}

async function loadAnyPropertyFeedbackRow(kind: PropertyFeedbackRecordKind, id: string, client: any = pgPool) {
  if (!client) return null
  await ensurePropertyFeedbackKindColumns(kind, client)
  const table = feedbackSourceType(kind)
  const r = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND deleted_at IS NULL LIMIT 1 FOR UPDATE`, [id])
  return r.rows?.[0] || null
}

type PropertyFeedbackCapabilityContext = {
  canManageMaintenanceWorkflow?: boolean
  propertyHistory?: boolean
}

export { propertyFeedbackMutationLocked, enrichPropertyFeedbackLocks } from '../lib/propertyFeedbackPolicy'

export function propertyFeedbackCapabilities(
  user: any,
  kind: PropertyFeedbackRecordKind,
  row: any,
  context: PropertyFeedbackCapabilityContext = {},
) {
  const actorUserId = String(user?.sub || '').trim()
  const creatorUserId = String(row?.created_by_user_id || '').trim()
  const isManager = isPropertyFeedbackManager(user)
  const isMaintenanceManager = kind === 'maintenance' && (isManager || !!context.canManageMaintenanceWorkflow)
  const isAssignedExecutor = kind === 'maintenance'
    && Boolean(actorUserId && actorUserId === String(row?.assignee_id || '').trim())
  const canDeleteMaintenance = isMaintenanceFeedbackDeleteManager(user)
  const isCreator = Boolean(actorUserId && creatorUserId && actorUserId === creatorUserId)
  const maintenanceStatus = normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status)
  const mutationLocked = propertyFeedbackMutationLocked(row)
  return {
    can_edit_content: kind === 'maintenance' && maintenanceStatus === 'closed' ? false : isManager || (isCreator && !mutationLocked),
    can_edit_completion_content: kind === 'maintenance'
      && maintenanceStatus !== 'closed'
      && maintenanceStatus !== 'cancelled'
      && (isMaintenanceManager || isAssignedExecutor),
    can_correct_completion: kind === 'maintenance' && maintenanceStatus === 'closed' && isMaintenanceManager,
    can_delete: !mutationLocked && (canDeleteMaintenance || isCreator),
    mutation_locked: mutationLocked,
    // Moving categories can create a work item and change workflow projection;
    // it is deliberately manager-only even for the original submitter.
    can_move_category: isManager && kind !== 'maintenance' && !mutationLocked,
  }
}

function canMutatePropertyFeedbackContent(user: any, kind: PropertyFeedbackRecordKind, row: any) {
  return propertyFeedbackCapabilities(user, kind, row).can_edit_content
}

async function canAccessPropertyFeedbackRow(
  client: any,
  user: any,
  row: any,
  kind: PropertyFeedbackRecordKind,
  viewerSourceTaskId?: string,
) {
  const propertyId = String(row?.property_id || '').trim()
  if (!propertyId || !client) return false
  const property = await client.query('SELECT id::text AS id FROM properties WHERE id::text = $1 LIMIT 1', [propertyId])
  if (!property?.rowCount) return false
  const userId = String(user?.sub || '').trim()
  if (!userId) return false
  if (viewerSourceTaskId !== undefined) {
    if (!viewerSourceTaskId) return false
    return (await propertyFeedbackSourceTaskAccess(user, propertyId, viewerSourceTaskId, client)).canViewHistory
  }
  if (kind === 'maintenance' && String(row?.assignee_id || '').trim() === userId) return true
  const sourceTaskId = String(row?.source_task_id || '').trim()
  if (sourceTaskId) {
    try {
      return (await propertyFeedbackSourceTaskAccess(user, propertyId, sourceTaskId, client)).canViewHistory
    } catch {
      return false
    }
  }
  return canViewAll(user)
}

class PropertyFeedbackMutationError extends Error {
  constructor(public statusCode: number, public code: string) {
    super(code)
  }
}

export function propertyFeedbackResponseFromRow(
  kind: PropertyFeedbackRecordKind,
  row: any,
  user?: any,
  capabilityContext: PropertyFeedbackCapabilityContext = {},
) {
  if (!row) return null
  const capabilities = user ? propertyFeedbackCapabilities(user, kind, row, capabilityContext) : undefined
  if (kind === 'maintenance') {
    const summary = summarizeProjectItems('maintenance', row.project_items, capabilityContext.propertyHistory ? { ...row, attachment_urls: [] } : row)
    return {
      id: String(row.id),
      property_id: row.property_id ? String(row.property_id) : null,
      source_task_id: row.source_task_id ? String(row.source_task_id) : null,
      feedback_source: row.feedback_source ? String(row.feedback_source) : 'legacy',
      workflow_status: String(row.status || '').trim() || 'pending_assignment',
      kind: 'maintenance' as const,
      area: row.area || null,
      category: null,
      detail: String(row.details || ''),
      ...(canViewAll(user) && !capabilityContext.propertyHistory ? { invoice_description_en: row.invoice_description_en ? String(row.invoice_description_en) : null } : {}),
      media_urls: summary.photo_urls,
      completion_photo_urls: normalizeUrlArray(row.completion_photo_urls),
      repair_photo_urls: summary.repair_photo_urls,
      repair_notes: row.repair_notes ? String(row.repair_notes) : null,
      created_by_name: row.submitter_name || null,
      created_at: row.submitted_at || row.created_at || null,
      status: capabilityContext.propertyHistory && ['pending_review', 'review_pending', 'awaiting_review'].includes(String(row.status)) ? 'pending_review' : mapWorkStatus(row.status),
      review_status: row.review_status ? String(row.review_status) : null,
      completed_at: row.completed_at || summary.completed_at || null,
      project_items: capabilityContext.propertyHistory ? summary.items.map(({ id, name, area, detail, status, before_photos, after_photos }: PropertyFeedbackProjectItem) => ({ id, name, area, detail, status, before_photos, after_photos })) : summary.items,
      ...(capabilities ? { capabilities } : {}),
    }
  }
  if (kind === 'deep_cleaning') {
    const summary = summarizeProjectItems('deep_cleaning', row.project_items, row)
    return {
      id: String(row.id),
      property_id: row.property_id ? String(row.property_id) : null,
      source_task_id: row.source_task_id ? String(row.source_task_id) : null,
      kind: 'deep_cleaning' as const,
      areas: String(row.project_desc || '')
        .split('、')
        .map((s) => String(s || '').trim())
        .filter(Boolean),
      detail: String(row.details || row.notes || ''),
      ...(canViewAll(user) && !capabilityContext.propertyHistory ? { invoice_description_en: row.invoice_description_en ? String(row.invoice_description_en) : null } : {}),
      media_urls: summary.photo_urls,
      repair_photo_urls: summary.repair_photo_urls,
      repair_notes: row.repair_notes ? String(row.repair_notes) : null,
      created_by_name: row.submitter_name || null,
      created_at: row.submitted_at || row.created_at || null,
      status: capabilityContext.propertyHistory && ['pending_review', 'review_pending', 'awaiting_review'].includes(String(row.status)) ? 'pending_review' : mapWorkStatus(row.status),
      review_status: row.review_status ? String(row.review_status) : null,
      completed_at: row.completed_at || summary.completed_at || null,
      project_items: capabilityContext.propertyHistory ? summary.items.map(({ id, name, area, detail, status, before_photos, after_photos }: PropertyFeedbackProjectItem) => ({ id, name, area, detail, status, before_photos, after_photos })) : summary.items,
      ...(capabilities ? { capabilities } : {}),
    }
  }
  return {
    id: String(row.id),
    property_id: row.property_id ? String(row.property_id) : null,
    source_task_id: row.source_task_id ? String(row.source_task_id) : null,
    kind: 'daily_necessities' as const,
    status: String(row.status || '').trim(),
    item_name: row.item_name ? String(row.item_name) : null,
    quantity: row.quantity == null ? null : Number(row.quantity),
    note: row.note ? String(row.note) : null,
    detail: String(row.note || ''),
    ...(canViewAll(user) && !capabilityContext.propertyHistory ? { invoice_description_en: row.invoice_description_en ? String(row.invoice_description_en) : null } : {}),
    media_urls: Array.from(new Set([
      ...normalizeUrlArray(row.before_photo_urls),
      ...normalizeUrlArray(row.photo_urls),
    ])),
    repair_photo_urls: normalizeUrlArray(row.after_photo_urls),
    created_by_name: row.submitter_name || null,
    created_at: row.submitted_at || row.created_at || null,
    ...(capabilities ? { capabilities } : {}),
  }
}

function firstFeedbackArea(row: any, kind: PropertyFeedbackRecordKind) {
  if (kind === 'maintenance') return String(row.area || row.category_detail || '').trim()
  if (kind === 'deep_cleaning') {
    return String(row.project_desc || '')
      .split('、')
      .map((s) => String(s || '').trim())
      .filter(Boolean)[0] || ''
  }
  return ''
}

function feedbackDetailText(row: any, kind: PropertyFeedbackRecordKind) {
  if (kind === 'maintenance') return String(row.details || row.repair_notes || '').trim()
  if (kind === 'deep_cleaning') return String(row.details || row.notes || row.repair_notes || '').trim()
  return String(row.note || row.item_name || '').trim()
}

function feedbackBeforePhotos(row: any, kind: PropertyFeedbackRecordKind) {
  if (kind === 'deep_cleaning') {
    return Array.from(new Set([
      ...normalizeUrlArray(row.photo_urls),
      ...normalizeUrlArray(row.attachment_urls),
    ]))
  }
  return normalizeUrlArray(row.photo_urls)
}

function feedbackAfterPhotos(row: any, kind: PropertyFeedbackRecordKind) {
  if (kind === 'daily_necessities') return []
  return Array.from(new Set([
    ...normalizeUrlArray(row.completion_photo_urls),
    ...normalizeUrlArray(row.repair_photo_urls),
  ]))
}

async function deletePropertyFeedbackRecord(client: any, kind: PropertyFeedbackRecordKind, id: string, actorUserId: string) {
  const table = feedbackSourceType(kind)
  const maintenanceStatusSql = kind === 'maintenance' ? ", status = 'cancelled'" : ''
  const r = await client.query(
    `UPDATE ${table}
        SET deleted_at = now(),
            deleted_by_user_id = $2,
            updated_by_user_id = $2,
            updated_at = now()${maintenanceStatusSql}
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id`,
    [id, actorUserId],
  )
  await client.query(`DELETE FROM work_tasks WHERE source_type = $1 AND source_id = $2`, [feedbackSourceType(kind), id])
  return (r.rowCount || 0) > 0
}

async function insertMovedPropertyFeedbackRecord(client: any, targetKind: PropertyFeedbackRecordKind, sourceKind: PropertyFeedbackRecordKind, row: any) {
  // Keep a soft-deleted source record as audit history; a moved copy needs a
  // fresh ID so it can later move back without a primary-key collision.
  const id = require('uuid').v4()
  const propertyId = String(row.property_id || '').trim()
  const propertyCode = String(row.property_code || '').trim() || null
  const createdBy = String(row.created_by || '').trim() || null
  const createdByUserId = String(row.created_by_user_id || '').trim() || null
  const createdAt = row.created_at || new Date().toISOString()
  const submittedAt = row.submitted_at || createdAt
  const submitterName = String(row.submitter_name || '').trim() || null
  const invoiceDescriptionEn = String(row.invoice_description_en || '').trim() || null
  const area = firstFeedbackArea(row, sourceKind) || '其他'
  const detail = feedbackDetailText(row, sourceKind) || area || '问题反馈'
  const beforePhotos = feedbackBeforePhotos(row, sourceKind)
  const afterPhotos = feedbackAfterPhotos(row, sourceKind)
  const sourceStatus = mapWorkStatus(row.status)
  const completed = sourceStatus === 'resolved'
  const completedAt = completed ? (row.completed_at || new Date().toISOString()) : null
  const reviewStatus = completed ? String(row.review_status || 'pending') : (row.review_status ? String(row.review_status) : 'pending')

  await ensurePropertyFeedbackKindColumns(targetKind)
  if (targetKind === 'maintenance') {
    const beforeType = await getColumnType('property_maintenance', 'photo_urls')
    const afterType = await getColumnType('property_maintenance', 'repair_photo_urls')
    const beforeExpr = beforeType === 'text[]' ? '$10::text[]' : '$10::jsonb'
    const afterExpr = afterType === 'text[]' ? '$11::text[]' : '$11::jsonb'
    await client.query(
      `INSERT INTO property_maintenance(
        id, property_id, property_code, occurred_at, details, created_by, created_by_user_id, created_at,
        status, submitted_at, submitter_name, photo_urls, repair_photo_urls,
        repair_notes, area, work_no, completed_at, review_status, invoice_description_en, dedup_fingerprint
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$13,${beforeExpr},${afterExpr},$14,$15,$16,$17,$18,$19,$20)`,
      [
        id,
        propertyId,
        propertyCode,
        String(submittedAt || createdAt).slice(0, 10),
        detail,
        createdBy,
        createdByUserId,
        createdAt,
        completed ? 'completed' : sourceStatus === 'cancelled' ? 'cancelled' : sourceStatus === 'in_progress' ? 'in_progress' : 'pending',
        submittedAt,
        beforeType === 'text[]' ? beforePhotos : JSON.stringify(beforePhotos),
        afterType === 'text[]' ? afterPhotos : JSON.stringify(afterPhotos),
        submitterName,
        String(row.repair_notes || row.note || '').trim() || null,
        area,
        String(row.work_no || '').trim() || makeWorkNo('R', String(submittedAt || createdAt).slice(0, 10)),
        completedAt,
        reviewStatus,
        invoiceDescriptionEn,
        makeFeedbackFingerprint({ kind: 'maintenance', property_id: propertyId, area, detail }),
      ],
    )
    return id
  }

  if (targetKind === 'deep_cleaning') {
    const beforeType = await getColumnType('property_deep_cleaning', 'photo_urls')
    const attachmentType = await getColumnType('property_deep_cleaning', 'attachment_urls')
    const afterType = await getColumnType('property_deep_cleaning', 'repair_photo_urls')
    const beforeExpr = beforeType === 'text[]' ? '$11::text[]' : '$11::jsonb'
    const attachmentExpr = attachmentType === 'text[]' ? '$12::text[]' : '$12::jsonb'
    const afterExpr = afterType === 'text[]' ? '$13::text[]' : '$13::jsonb'
    await client.query(
      `INSERT INTO property_deep_cleaning(
        id, property_id, property_code, occurred_at, project_desc, details, notes, created_by, created_by_user_id, created_at,
        status, submitted_at, submitter_name, photo_urls, attachment_urls, repair_photo_urls,
        repair_notes, work_no, completed_at, review_status, invoice_description_en, dedup_fingerprint
      ) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$15,${beforeExpr},${attachmentExpr},${afterExpr},$16,$17,$18,$19,$20,$21)`,
      [
        id,
        propertyId,
        propertyCode,
        String(submittedAt || createdAt).slice(0, 10),
        area,
        detail,
        createdBy,
        createdByUserId,
        createdAt,
        completed ? 'completed' : sourceStatus === 'cancelled' ? 'cancelled' : sourceStatus === 'in_progress' ? 'in_progress' : 'pending',
        submittedAt,
        beforeType === 'text[]' ? beforePhotos : JSON.stringify(beforePhotos),
        attachmentType === 'text[]' ? beforePhotos : JSON.stringify(beforePhotos),
        afterType === 'text[]' ? afterPhotos : JSON.stringify(afterPhotos),
        submitterName,
        String(row.repair_notes || row.note || '').trim() || null,
        String(row.work_no || '').trim() || makeWorkNo('DC', String(submittedAt || createdAt).slice(0, 10)),
        completedAt,
        reviewStatus,
        invoiceDescriptionEn,
        makeFeedbackFingerprint({ kind: 'deep_cleaning', property_id: propertyId, areas: [area], detail }),
      ],
    )
    return id
  }

  const itemName = String(row.item_name || area || '问题反馈').trim() || '问题反馈'
  const quantity = Number.isFinite(Number(row.quantity)) && Number(row.quantity) > 0 ? Math.trunc(Number(row.quantity)) : 1
  const note = detail || itemName
  const dailyPhotos = Array.from(new Set([...beforePhotos, ...afterPhotos]))
  const photoType = await getColumnType('property_daily_necessities', 'photo_urls')
  const photoExpr = photoType === 'text[]' ? '$7::text[]' : '$7::jsonb'
  await client.query(
    `INSERT INTO property_daily_necessities(
      id, property_id, property_code, status, item_name, quantity, note, photo_urls,
      source_task_id, created_by, created_by_user_id, created_at, submitted_at, submitter_name, invoice_description_en, dedup_fingerprint
    ) VALUES ($1,$2,$3,$4,$5,$6,$8,${photoExpr},$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      propertyId,
      propertyCode,
      completed ? 'replaced' : 'need_replace',
      itemName,
      quantity,
      photoType === 'text[]' ? dailyPhotos : JSON.stringify(dailyPhotos),
      note,
      String(row.source_task_id || '').trim() || null,
      createdBy,
      createdByUserId,
      createdAt,
      submittedAt,
      submitterName,
      invoiceDescriptionEn,
      sha256Hex([propertyId, completed ? 'replaced' : 'need_replace', normalizeForFingerprint(itemName), String(quantity), normalizeForFingerprint(note)].join('|')),
    ],
  )
  return id
}

router.delete('/property-feedbacks/:kind/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const kind = String(req.params.kind || '').trim() as PropertyFeedbackRecordKind
  const id = String(req.params.id || '').trim()
  const propertyHistory = String(req.query.history_scope || '') === 'property'
  const viewerSourceTaskId = propertyHistory ? String(req.query.source_task_id || '').trim() : undefined
  if (kind !== 'maintenance' && kind !== 'deep_cleaning' && kind !== 'daily_necessities') return res.status(400).json({ message: 'invalid kind' })
  if (!id) return res.status(400).json({ message: 'missing id' })
  try {
    await ensurePropertyFeedbackKindColumns(kind)
    const actorUserId = String(user?.sub || '').trim()
    const deleted = await pgRunInTransaction(async (client: any) => {
      const loadedRow = await loadAnyPropertyFeedbackRow(kind, id, client)
      const row = loadedRow ? await enrichPropertyFeedbackLocks(client, kind, loadedRow) : null
      if (!row) return false
      if (!await canAccessPropertyFeedbackRow(client, user, row, kind, viewerSourceTaskId)) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      if (kind === 'maintenance' && normalizeMaintenanceWorkflowStatus(row.status, row.review_status) === 'cancelled') {
        throw new PropertyFeedbackMutationError(409, 'maintenance_cancel_required')
      }
      const capabilities = propertyFeedbackCapabilities(user, kind, row)
      if (!capabilities.can_delete) {
        if (kind === 'maintenance' && String(row.created_by_user_id || '').trim() === actorUserId) {
          throw new PropertyFeedbackMutationError(409, 'maintenance_cancel_required')
        }
        throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      }
      const didDelete = await deletePropertyFeedbackRecord(client, kind, id, actorUserId)
      if (didDelete && kind === 'maintenance') {
        await insertMaintenanceWorkflowEvent(client, {
          domain: 'internal',
          recordId: id,
          eventType: 'feedback_withdrawn',
          fromStatus: normalizeMaintenanceWorkflowStatus(row.status, row.review_status),
          toStatus: 'cancelled',
          actorUserId,
          actorName: String(user?.username || user?.sub || '').trim() || 'unknown',
          reason: 'feedback_withdrawn',
          payload: { property_id: String(row.property_id || '').trim() },
        })
      }
      return didDelete
    })
    if (!deleted) return res.status(404).json({ message: 'not found' })
    return res.json({ ok: true, deleted: true })
  } catch (e: any) {
    if (e instanceof PropertyFeedbackMutationError) return res.status(e.statusCode).json({ code: e.code })
    return res.status(500).json({ message: e?.message || 'property_feedback_delete_failed' })
  }
})

router.post('/property-feedbacks/:kind/:id/move', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!isPropertyFeedbackManager(user)) return res.status(403).json({ message: 'forbidden' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const sourceKind = String(req.params.kind || '').trim() as PropertyFeedbackRecordKind
  const id = String(req.params.id || '').trim()
  if (sourceKind !== 'maintenance' && sourceKind !== 'deep_cleaning' && sourceKind !== 'daily_necessities') return res.status(400).json({ message: 'invalid kind' })
  if (sourceKind === 'maintenance') return res.status(409).json({ code: 'maintenance_workflow_action_required' })
  if (!id) return res.status(400).json({ message: 'missing id' })
  const parsed = feedbackMoveSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const targetKind = parsed.data.target_kind as PropertyFeedbackRecordKind
  try {
    await ensurePropertyFeedbackKindColumns(sourceKind)
    await ensurePropertyFeedbackKindColumns(targetKind)
    const row = await pgRunInTransaction(async (client: any) => {
      const loadedSource = await loadAnyPropertyFeedbackRow(sourceKind, id, client)
      const sourceRow = loadedSource ? await enrichPropertyFeedbackLocks(client, sourceKind, loadedSource) : null
      if (!sourceRow) return null
      if (!await canAccessPropertyFeedbackRow(client, user, sourceRow, sourceKind)) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      if (!propertyFeedbackCapabilities(user, sourceKind, sourceRow).can_move_category) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      if (sourceKind === targetKind) return propertyFeedbackResponseFromRow(sourceKind, sourceRow, user)
      const movedId = await insertMovedPropertyFeedbackRecord(client, targetKind, sourceKind, sourceRow)
      await client.query(
        `UPDATE ${feedbackSourceType(targetKind)}
            SET updated_by_user_id = $2,
                updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [movedId, String(user?.sub || '').trim()],
      )
      await client.query(
        `UPDATE ${feedbackSourceType(sourceKind)}
            SET deleted_at = now(),
                deleted_by_user_id = $2,
                updated_by_user_id = $2,
                updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [id, String(user?.sub || '').trim()],
      )
      await client.query(
        `UPDATE work_tasks
            SET source_type = $1,
                task_kind = $2,
                source_id = $3,
                updated_at = now()
          WHERE source_type = $4
            AND source_id = $5`,
        [feedbackSourceType(targetKind), feedbackTaskKind(targetKind), movedId, feedbackSourceType(sourceKind), id],
      )
      const moved = await loadAnyPropertyFeedbackRow(targetKind, movedId, client)
      return propertyFeedbackResponseFromRow(targetKind, moved, user)
    })
    if (!row) return res.status(404).json({ message: 'not found' })
    return res.json({ ok: true, row })
  } catch (e: any) {
    if (e?.statusCode === 409 || String(e?.message || '') === 'target_conflict') return res.status(409).json({ message: 'target_conflict' })
    if (e instanceof PropertyFeedbackMutationError) return res.status(e.statusCode).json({ code: e.code })
    return res.status(500).json({ message: e?.message || 'property_feedback_move_failed' })
  }
})

function hasOnlyPropertyFeedbackContentFields(kind: PropertyFeedbackRecordKind, payload: Record<string, unknown>) {
  const allowed = kind === 'maintenance'
    ? new Set(['area', 'category', 'detail', 'note', 'media_urls', 'repair_photo_urls'])
    : kind === 'deep_cleaning'
      ? new Set(['areas', 'detail', 'media_urls'])
      : new Set(['item_name', 'quantity', 'note', 'media_urls'])
  return Object.keys(payload).every((key) => allowed.has(key))
}

router.patch('/property-feedbacks/:kind/:id', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!hasPg || !pgPool) return res.status(500).json({ message: 'pg not available' })
  const kind = String(req.params.kind || '').trim()
  const id = String(req.params.id || '').trim()
  const propertyHistory = String(req.query.history_scope || '') === 'property'
  const viewerSourceTaskId = propertyHistory ? String(req.query.source_task_id || '').trim() : undefined
  if (kind !== 'maintenance' && kind !== 'deep_cleaning' && kind !== 'daily_necessities') return res.status(400).json({ message: 'invalid kind' })
  if (kind === 'deep_cleaning' && ['status', 'review_status', 'assignee_id', 'completed_at', 'labor_cost', 'total_cost', 'pay_method', 'gst_type'].some((key) => Object.prototype.hasOwnProperty.call(req.body || {}, key))) {
    return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
  }
  const parsed = feedbackPatchSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  if (!hasOnlyPropertyFeedbackContentFields(kind, parsed.data)) return res.status(400).json({ code: 'feedback_content_fields_only' })
  if (kind === 'maintenance' && !Object.keys(parsed.data).length) {
    return res.status(400).json({ code: 'feedback_content_fields_required' })
  }
  try {
    if (kind === 'maintenance') {
      await ensurePropertyMaintenanceColumns()
      const beforeType = await getColumnType('property_maintenance', 'photo_urls')
      const afterType = await getColumnType('property_maintenance', 'repair_photo_urls')
      const beforeExpr = beforeType === 'text[]' ? '$5::text[]' : '$5::jsonb'
      const afterExpr = afterType === 'text[]' ? '$7::text[]' : '$7::jsonb'
      const canManageMaintenanceWorkflow = isPropertyFeedbackManager(user)
        || await userHasAnyPerm(user, [MAINTENANCE_WORKFLOW_MANAGE_PERMISSION])
      const capabilityContext = { canManageMaintenanceWorkflow, propertyHistory }
      const ordinaryContentFields = ['area', 'category', 'detail', 'media_urls']
      const completionContentFields = ['note', 'repair_photo_urls']
      const wantsOrdinaryContent = ordinaryContentFields.some((key) => Object.prototype.hasOwnProperty.call(parsed.data, key))
      const wantsCompletionContent = completionContentFields.some((key) => Object.prototype.hasOwnProperty.call(parsed.data, key))
      const updateResult = await pgRunInTransaction(async (client: any) => {
        const loadedRow = await loadPropertyFeedbackRow('maintenance', id, client, true)
        const row = loadedRow ? await enrichPropertyFeedbackLocks(client, 'maintenance', loadedRow) : null
        if (!row) throw new PropertyFeedbackMutationError(404, 'property_feedback_not_found')
        if (!await canAccessPropertyFeedbackRow(client, user, row, 'maintenance', viewerSourceTaskId)) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
        const capabilities = propertyFeedbackCapabilities(user, 'maintenance', row, capabilityContext)
        if (wantsOrdinaryContent && !capabilities.can_edit_content) {
          throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
        }
        if (wantsCompletionContent && !capabilities.can_edit_completion_content) {
          if (capabilities.can_correct_completion) {
            throw new PropertyFeedbackMutationError(409, 'maintenance_completion_edit_requires_workflow')
          }
          throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback_completion')
        }
        const nextArea = parsed.data.area !== undefined ? String(parsed.data.area || '').trim() : String(row.area || '').trim()
        const nextCategory = parsed.data.category !== undefined ? String(parsed.data.category || '').trim() : String(row.category_detail || '').trim()
        const nextDetail = parsed.data.detail !== undefined ? String(parsed.data.detail || '').trim() : String(row.details || '').trim()
        const nextNote = parsed.data.note !== undefined ? String(parsed.data.note || '').trim() : String(row.repair_notes || '').trim()
        const nextInvoiceDescriptionEn = String(row.invoice_description_en || '').trim()
        const nextMedia = parsed.data.media_urls !== undefined ? normalizeUrlArray(parsed.data.media_urls) : normalizeUrlArray(row.photo_urls)
        const nextRepairMedia = parsed.data.repair_photo_urls !== undefined ? normalizeUrlArray(parsed.data.repair_photo_urls) : normalizeUrlArray(row.repair_photo_urls)
        const nextCompletionEvidenceMedia = Array.from(new Set([
          ...normalizeUrlArray(row.completion_photo_urls),
          ...nextRepairMedia,
        ]))
        const workflowStatus = normalizeMaintenanceWorkflowStatus(row.status, row.review_status)
        if (wantsCompletionContent && workflowStatus === 'pending_review' && !nextCompletionEvidenceMedia.length) {
          throw new PropertyFeedbackMutationError(422, 'maintenance_completion_photo_required')
        }
        if (!nextArea || !nextDetail) throw new PropertyFeedbackMutationError(400, 'missing_maintenance_fields')
        const updated = await client.query(
          `UPDATE property_maintenance
              SET area = $2,
                  category_detail = $3,
                  details = $4,
                  photo_urls = ${beforeExpr},
                  repair_notes = $6,
                  repair_photo_urls = ${afterExpr},
                  invoice_description_en = $8,
                  updated_by_user_id = $9,
                  updated_at = now()
            WHERE id = $1
              AND deleted_at IS NULL
            RETURNING *`,
          [
            id,
            nextArea,
            nextCategory || null,
            nextDetail,
            beforeType === 'text[]' ? nextMedia : JSON.stringify(nextMedia),
            nextNote || null,
            afterType === 'text[]' ? nextRepairMedia : JSON.stringify(nextRepairMedia),
            nextInvoiceDescriptionEn || null,
            String(user?.sub || '').trim() || null,
          ],
        )
        const updatedRow = updated?.rows?.[0] || null
        if (!updatedRow) throw new PropertyFeedbackMutationError(404, 'property_feedback_not_found')
        return {
          row: propertyFeedbackResponseFromRow('maintenance', updatedRow, user, capabilityContext),
          sourceSummary: {
            id,
            details: nextDetail,
            repair_notes: nextNote || null,
            invoice_description_en: nextInvoiceDescriptionEn || null,
          },
        }
      })
      if (!updateResult) throw new Error('property_feedback_update_unavailable')
      await refreshAutoExpenseSourceSummary('maintenance', {
        ...updateResult.sourceSummary,
      })
      return res.json({ ok: true, row: updateResult.row })
    }
    const result = await pgRunInTransaction(async (client: any) => {
      const loadedRow = await loadAnyPropertyFeedbackRow(kind, id, client)
      const row = loadedRow ? await enrichPropertyFeedbackLocks(client, kind, loadedRow) : null
      if (!row) throw new PropertyFeedbackMutationError(404, 'property_feedback_not_found')
      if (!await canAccessPropertyFeedbackRow(client, user, row, kind, viewerSourceTaskId)) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      if (!canMutatePropertyFeedbackContent(user, kind, row)) throw new PropertyFeedbackMutationError(403, 'forbidden_property_feedback')
      if (kind === 'deep_cleaning') {
        const nextAreas = parsed.data.areas !== undefined ? parsed.data.areas.map((x) => String(x || '').trim()).filter(Boolean) : String(row.project_desc || '').split('、').map((x: string) => String(x || '').trim()).filter(Boolean)
        const nextDetail = parsed.data.detail !== undefined ? String(parsed.data.detail || '').trim() : String(row.details || row.notes || '').trim()
        const nextNote = parsed.data.note !== undefined ? String(parsed.data.note || '').trim() : String(row.repair_notes || '').trim()
        const nextInvoiceDescriptionEn = parsed.data.invoice_description_en !== undefined ? String(parsed.data.invoice_description_en || '').trim() : String(row.invoice_description_en || '').trim()
        const nextMedia = parsed.data.media_urls !== undefined ? normalizeUrlArray(parsed.data.media_urls) : normalizeUrlArray(row.photo_urls)
        const nextRepairMedia = parsed.data.repair_photo_urls !== undefined ? normalizeUrlArray(parsed.data.repair_photo_urls) : normalizeUrlArray(row.repair_photo_urls)
        // Content-only edits never complete, reopen or reset review of a source record.
        const nextStatus = row.status
        const nextReviewStatus = row.review_status
        const nextCompletedAt = row.completed_at
        if (!nextAreas.length || !nextDetail) throw new PropertyFeedbackMutationError(400, 'missing_deep_cleaning_fields')
        const beforeType = await getColumnType('property_deep_cleaning', 'photo_urls')
        const attachmentType = await getColumnType('property_deep_cleaning', 'attachment_urls')
        const afterType = await getColumnType('property_deep_cleaning', 'repair_photo_urls')
        const beforeExpr = beforeType === 'text[]' ? '$4::text[]' : '$4::jsonb'
        const attachmentExpr = attachmentType === 'text[]' ? '$5::text[]' : '$5::jsonb'
        const afterExpr = afterType === 'text[]' ? '$7::text[]' : '$7::jsonb'
        await client.query(
          `UPDATE property_deep_cleaning
              SET project_desc = $2,
                  details = $3,
                  notes = $3,
                  photo_urls = ${beforeExpr},
                  attachment_urls = ${attachmentExpr},
                  repair_notes = $6,
                  repair_photo_urls = ${afterExpr},
                  invoice_description_en = $8,
                  status = $9,
                  review_status = $10,
                  completed_at = $11,
                  updated_at = now()
            WHERE id = $1`,
          [
            id,
            nextAreas.join('、'),
            nextDetail,
            beforeType === 'text[]' ? nextMedia : JSON.stringify(nextMedia),
            attachmentType === 'text[]' ? nextMedia : JSON.stringify(nextMedia),
            nextNote || null,
            afterType === 'text[]' ? nextRepairMedia : JSON.stringify(nextRepairMedia),
            nextInvoiceDescriptionEn || null,
            nextStatus,
            nextReviewStatus,
            nextCompletedAt,
          ],
        )
        await refreshAutoExpenseSourceSummary('deep_cleaning', {
          id,
          project_desc: nextAreas.join('、'),
          details: nextDetail,
          notes: nextDetail,
          repair_notes: nextNote || null,
          invoice_description_en: nextInvoiceDescriptionEn || null,
        }, client)
        return ({
          ok: true,
          row: {
            id,
            property_id: row.property_id ? String(row.property_id) : null,
            kind: 'deep_cleaning',
            areas: nextAreas,
            detail: nextDetail,
            ...(canViewAll(user) ? { invoice_description_en: nextInvoiceDescriptionEn || null } : {}),
            note: nextNote || null,
            repair_notes: nextNote || null,
            media_urls: nextMedia,
            repair_photo_urls: nextRepairMedia,
            created_by_name: row.submitter_name ? String(row.submitter_name) : null,
            created_at: row.submitted_at || row.created_at || null,
            status: mapWorkStatus(nextStatus),
            review_status: nextReviewStatus,
            completed_at: nextCompletedAt,
          },
        })
      }
      const nextStatus = parsed.data.status !== undefined ? String(parsed.data.status || '').trim() : String(row.status || '').trim()
      const nextItemName = parsed.data.item_name !== undefined ? String(parsed.data.item_name || '').trim() : String(row.item_name || '').trim()
      const nextQuantity = parsed.data.quantity !== undefined ? Math.trunc(Number(parsed.data.quantity)) : Math.trunc(Number(row.quantity || 0))
      const nextNote = parsed.data.note !== undefined ? String(parsed.data.note || '').trim() : String(row.note || '').trim()
      const nextInvoiceDescriptionEn = parsed.data.invoice_description_en !== undefined ? String(parsed.data.invoice_description_en || '').trim() : String(row.invoice_description_en || '').trim()
      const nextMedia = parsed.data.media_urls !== undefined ? normalizeUrlArray(parsed.data.media_urls) : normalizeUrlArray(row.photo_urls)
      if (!dailyNecessitiesStatusSchema.safeParse(nextStatus).success) throw new PropertyFeedbackMutationError(400, 'invalid_status')
      if (!nextItemName) throw new PropertyFeedbackMutationError(400, 'missing_item_name')
      if (!Number.isFinite(nextQuantity) || nextQuantity < 1) throw new PropertyFeedbackMutationError(400, 'invalid_quantity')
      if (!nextNote && !nextMedia.length) throw new PropertyFeedbackMutationError(400, 'missing_note')
      const photoType = await getColumnType('property_daily_necessities', 'photo_urls')
      const photoExpr = photoType === 'text[]' ? '$6::text[]' : '$6::jsonb'
      await client.query(
        `UPDATE property_daily_necessities
            SET status = $2,
                item_name = $3,
                quantity = $4,
                note = $5,
                photo_urls = ${photoExpr},
                invoice_description_en = $7
          WHERE id = $1`,
        [id, nextStatus, nextItemName, nextQuantity, nextNote || null, photoType === 'text[]' ? nextMedia : JSON.stringify(nextMedia), nextInvoiceDescriptionEn || null],
      )
      return ({
        ok: true,
        row: {
          id,
          property_id: row.property_id ? String(row.property_id) : null,
          kind: 'daily_necessities',
          item_name: nextItemName,
          quantity: nextQuantity,
          note: nextNote || null,
          detail: nextNote || '',
          ...(canViewAll(user) ? { invoice_description_en: nextInvoiceDescriptionEn || null } : {}),
          media_urls: nextMedia,
          created_by_name: row.submitter_name ? String(row.submitter_name) : null,
          created_at: row.submitted_at || row.created_at || null,
          status: nextStatus,
        },
      })
    })
    return res.json(result)
  } catch (e: any) {
    if (e instanceof PropertyFeedbackMutationError) return res.status(e.statusCode).json({ code: e.code })
    return res.status(500).json({ message: e?.message || 'property_feedback_patch_failed' })
  }
})

function projectStatusFromItems(items: PropertyFeedbackProjectItem[]) {
  if (!items.length) return 'pending'
  if (items.every((it) => it.status === 'completed')) return 'completed'
  if (items.some((it) => it.status === 'completed')) return 'in_progress'
  return 'pending'
}

async function persistFeedbackProjects(
  kind: FeedbackKind,
  row: any,
  items: PropertyFeedbackProjectItem[],
  options?: { maintenanceCompletion?: { actorUserId: string; actorName: string }; actorUserId?: string | null },
  transactionClient?: any,
) {
  if (!pgPool) throw new Error('pg not available')
  const summary = summarizeProjectItems(kind, items)
  const currentMaintenanceStatus = kind === 'maintenance'
    ? normalizeMaintenanceWorkflowStatus(row?.status, row?.review_status)
    : null
  const shouldSubmitMaintenanceFeedback = kind === 'maintenance'
    && !!options?.maintenanceCompletion
    && summary.status === 'completed'
    && currentMaintenanceStatus !== 'pending_review'
    && currentMaintenanceStatus !== 'closed'
  const status = kind === 'maintenance'
    ? (shouldSubmitMaintenanceFeedback ? 'pending_review' : String(row?.status || '').trim() || 'pending_assignment')
    : projectStatusFromItems(summary.items)
  const sourceTable = kind === 'maintenance' ? 'property_maintenance' : 'property_deep_cleaning'
  const reviewStatus = kind === 'maintenance'
    ? (shouldSubmitMaintenanceFeedback ? 'pending' : (row?.review_status ? String(row.review_status) : null))
    : (status === 'completed' ? 'pending' : (row?.review_status ? String(row.review_status) : 'pending'))
  const completedAt = kind === 'maintenance'
    ? (shouldSubmitMaintenanceFeedback ? (summary.completed_at || new Date().toISOString()) : (row?.completed_at || null))
    : summary.completed_at
  const projectJson = JSON.stringify(summary.items)
  const beforeJson = JSON.stringify(summary.photo_urls)
  const afterJson = JSON.stringify(summary.repair_photo_urls)
  const ownsTransaction = !transactionClient
  const client = transactionClient || await pgPool.connect()
  const queryClient = client
  try {
    if (ownsTransaction) await client.query('BEGIN')
  if (kind === 'maintenance') {
    const beforeType = await getColumnType(sourceTable, 'photo_urls')
    const afterType = await getColumnType(sourceTable, 'repair_photo_urls')
    const completionType = await getColumnType(sourceTable, 'completion_photo_urls')
    const beforeExpr = beforeType === 'text[]' ? '$4::text[]' : '$4::jsonb'
    const afterExpr = afterType === 'text[]' ? '$5::text[]' : '$5::jsonb'
    const completionExpr = completionType === 'text[]' ? '$7::text[]' : '$7::jsonb'
    const updatedResult = await queryClient.query(
      `UPDATE property_maintenance
          SET project_items = $2::jsonb,
              details = COALESCE(NULLIF($3, ''), details),
              photo_urls = ${beforeExpr},
              repair_photo_urls = ${afterExpr},
              repair_notes = $6,
              completion_photo_urls = ${completionExpr},
              status = $8,
              completed_at = $9::timestamptz,
              review_status = $10,
              updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [
        row.id,
        projectJson,
        summary.project_desc || '',
        beforeType === 'text[]' ? summary.photo_urls : beforeJson,
        afterType === 'text[]' ? summary.repair_photo_urls : afterJson,
        String(row?.repair_notes || '').trim() || null,
        completionType === 'text[]' ? summary.repair_photo_urls : afterJson,
        status,
        completedAt,
        reviewStatus,
      ],
    )
    const updatedRow = updatedResult.rows?.[0]
    if (!updatedRow) throw new Error('maintenance_feedback_project_update_failed')
    if (shouldSubmitMaintenanceFeedback && client && options?.maintenanceCompletion) {
      await upsertMaintenanceWorkTask(client, 'internal', updatedRow)
      await insertMaintenanceWorkflowEvent(client, {
        domain: 'internal',
        recordId: String(row.id),
        eventType: 'feedback_completed',
        fromStatus: currentMaintenanceStatus || 'pending_assignment',
        toStatus: 'pending_review',
        actorUserId: options.maintenanceCompletion.actorUserId,
        actorName: options.maintenanceCompletion.actorName,
        reason: null,
        payload: {
          feedback_source: row?.feedback_source || 'legacy',
          source_task_id: row?.source_task_id || null,
          completion_photo_count: summary.repair_photo_urls.length,
        },
      })
    }
  } else {
    // Project names/details are editable, but project aggregation is not a
    // completion or review action. Keep canonical evidence and lifecycle intact.
    await queryClient.query(
      `UPDATE property_deep_cleaning
          SET project_items = $2::jsonb,
              project_desc = COALESCE(NULLIF($3, ''), project_desc),
              updated_at = now()
        WHERE id = $1`,
      [row.id, projectJson, summary.project_desc || ''],
    )
  }
  const loaded = await loadPropertyFeedbackRow(kind, String(row.id), queryClient)
  if (ownsTransaction) await client.query('COMMIT')
  return loaded
  } catch (error) {
    if (ownsTransaction && client) {
      try { await client.query('ROLLBACK') } catch {}
    }
    throw error
  } finally {
    if (ownsTransaction) client?.release()
  }
}

router.post('/property-feedbacks/:kind/:id/projects', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!isPropertyFeedbackManager(user)) return res.status(403).json({ code: 'forbidden_property_feedback_workflow' })
  const kind = String(req.params.kind || '').trim() as FeedbackKind
  const id = String(req.params.id || '').trim()
  if (kind !== 'maintenance' && kind !== 'deep_cleaning') return res.status(400).json({ message: 'invalid kind' })
  const parsed = feedbackProjectCreateSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  try {
    if (!pgPool) return res.status(500).json({ message: 'pg not available' })
    const submitId = String(parsed.data.submit_id || '').trim()
    const stepKey = String(parsed.data.step_key || '').trim()
    const clientItemId = String(parsed.data.client_item_id || '').trim()
    const payloadHash = buildIdempotencyPayloadHash(parsed.data)
    const receiptScope = submitId && stepKey
      ? {
          scopeType: 'property_feedback_project_create',
          scopeId: `${id}:${clientItemId || 'server'}`,
          submitId,
          stepKey,
        }
      : null
    const response = await pgRunInTransaction(async (client) => {
      const row = await loadPropertyFeedbackRow(kind, id, client, true)
      if (!row) return { statusCode: 404, body: { message: 'not found' } }
      if (!await canAccessPropertyFeedbackRow(client, user, row, kind)) return { statusCode: 403, body: { code: 'forbidden_property_feedback' } }
      if (receiptScope) {
        await assertIdempotentStepReceiptsReady(client)
        const receipt = await loadIdempotentStepReceipt(client, receiptScope)
        if (receipt) {
          if (String(receipt.payload_hash || '') !== payloadHash) {
            return { statusCode: 409, body: { message: 'idempotency_conflict', submit_id: submitId, step_key: stepKey, client_item_id: clientItemId || null } }
          }
          return { statusCode: 200, body: receipt.response_json || { ok: true } }
        }
      }
      const current = summarizeProjectItems(kind, row.project_items, row).items
      const requestedArea = String(parsed.data.area || '').trim()
      const requestedCategory = kind === 'maintenance' ? String(parsed.data.category || '').trim() : ''
      const requestedDetail = kind === 'maintenance' ? String(parsed.data.detail || '').trim() : ''
      const existingOpenMaintenanceProject = kind === 'maintenance' && requestedArea && requestedDetail
        ? current.find((candidate: PropertyFeedbackProjectItem) => (
          candidate.status !== 'completed'
          && String(candidate.area || '').trim() === requestedArea
          && String(candidate.category || '').trim() === requestedCategory
          && String(candidate.detail || '').trim() === requestedDetail
        ))
        : null
      if (existingOpenMaintenanceProject) {
        const body = { ok: true, item: existingOpenMaintenanceProject, row }
        if (receiptScope) await saveIdempotentStepReceipt(client, receiptScope, payloadHash, body)
        return { statusCode: 200, body }
      }
      const item: PropertyFeedbackProjectItem = {
        id: clientItemId || require('uuid').v4(),
        name: String(parsed.data.name || '').trim(),
        area: requestedArea || null,
        category: requestedCategory || null,
        detail: requestedDetail || null,
        note: String(parsed.data.note || '').trim() || null,
        started_at: null,
        ended_at: null,
        duration_minutes: null,
        before_photos: [],
        after_photos: [],
        status: 'open',
        completed_by: null,
        completed_at: null,
      }
      const updated = await persistFeedbackProjects(kind, row, [...current, item], undefined, client)
      const body = { ok: true, item, row: updated }
      if (receiptScope) await saveIdempotentStepReceipt(client, receiptScope, payloadHash, body)
      return { statusCode: 201, body }
    })
    if (!response) throw new Error('property_feedback_project_create_transaction_failed')
    return res.status(response.statusCode).json(response.body)
  } catch (e: any) {
    if (e instanceof IdempotentStepReceiptsNotReady) return res.status(503).json({ code: e.message })
    if (e instanceof PropertyDeepCleaningSchemaNotReady) return res.status(503).json({ code: e.message })
    return res.status(500).json({ message: e?.message || 'property_feedback_project_create_failed' })
  }
})

router.patch('/property-feedbacks/:kind/:id/projects/:projectId', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!isPropertyFeedbackManager(user)) return res.status(403).json({ code: 'forbidden_property_feedback_workflow' })
  const kind = String(req.params.kind || '').trim() as FeedbackKind
  const id = String(req.params.id || '').trim()
  const projectId = String(req.params.projectId || '').trim()
  if (kind !== 'maintenance' && kind !== 'deep_cleaning') return res.status(400).json({ message: 'invalid kind' })
  const parsed = feedbackProjectPatchSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  try {
    const row = await loadPropertyFeedbackRow(kind, id)
    if (!row) return res.status(404).json({ message: 'not found' })
    if (!await canAccessPropertyFeedbackRow(pgPool, user, row, kind)) return res.status(403).json({ code: 'forbidden_property_feedback' })
    const current = summarizeProjectItems(kind, row.project_items, row).items
    const found = current.find((it: PropertyFeedbackProjectItem) => it.id === projectId)
    if (!found) return res.status(404).json({ message: 'project_not_found' })
    Object.assign(found, {
      name: parsed.data.name !== undefined ? String(parsed.data.name || '').trim() : found.name,
      area: parsed.data.area !== undefined ? String(parsed.data.area || '').trim() || null : found.area,
      category: kind === 'maintenance' && parsed.data.category !== undefined ? String(parsed.data.category || '').trim() || null : found.category,
      detail: parsed.data.detail !== undefined ? String(parsed.data.detail || '').trim() || null : found.detail,
      note: parsed.data.note !== undefined ? String(parsed.data.note || '').trim() || null : found.note,
    })
    const updated = await persistFeedbackProjects(kind, row, current)
    return res.json({ ok: true, item: found, row: updated })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'property_feedback_project_patch_failed' })
  }
})

router.post('/property-feedbacks/:kind/:id/projects/:projectId/complete', async (req, res) => {
  const user = (req as any).user
  if (!user) return res.status(401).json({ message: 'unauthorized' })
  if (!isPropertyFeedbackManager(user)) return res.status(403).json({ code: 'forbidden_property_feedback_workflow' })
  const kind = String(req.params.kind || '').trim() as FeedbackKind
  if (String(kind) === 'deep_cleaning') return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
  const id = String(req.params.id || '').trim()
  const projectId = String(req.params.projectId || '').trim()
  if (kind !== 'maintenance' && kind !== 'deep_cleaning') return res.status(400).json({ message: 'invalid kind' })
  const parsed = feedbackProjectCompleteSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  try {
    if (!pgPool) return res.status(500).json({ message: 'pg not available' })
    const submitId = String(parsed.data.submit_id || '').trim()
    const stepKey = String(parsed.data.step_key || '').trim()
    const clientItemId = String(parsed.data.client_item_id || '').trim()
    const payloadHash = buildIdempotencyPayloadHash(parsed.data)
    const receiptScope = submitId && stepKey
      ? {
          scopeType: 'property_feedback_project_complete',
          scopeId: `${id}:${projectId}:${clientItemId || 'server'}`,
          submitId,
          stepKey,
        }
      : null
    const response = await pgRunInTransaction(async (client) => {
      const row = await loadPropertyFeedbackRow(kind, id, client, true)
      if (!row) return { statusCode: 404, body: { message: 'not found' } }
      if (!await canAccessPropertyFeedbackRow(client, user, row, kind)) return { statusCode: 403, body: { code: 'forbidden_property_feedback' } }
      if (receiptScope) {
        await assertIdempotentStepReceiptsReady(client)
        const receipt = await loadIdempotentStepReceipt(client, receiptScope)
        if (receipt) {
          if (String(receipt.payload_hash || '') !== payloadHash) {
            return { statusCode: 409, body: { message: 'idempotency_conflict', submit_id: submitId, step_key: stepKey, client_item_id: clientItemId || null } }
          }
          return { statusCode: 200, body: receipt.response_json || { ok: true } }
        }
      }
      const maintenanceCompletion = kind === 'maintenance'
        ? await resolveInternalMaintenanceFeedbackOrigin(user, String(row.property_id || '').trim(), row.source_task_id)
        : null
      const current = summarizeProjectItems(kind, row.project_items, row).items
      const found = current.find((it: PropertyFeedbackProjectItem) => it.id === projectId)
      if (!found) return { statusCode: 404, body: { message: 'project_not_found' } }
      const afterPhotos = normalizeUrlArray(parsed.data.after_photos)
      const beforePhotos = normalizeUrlArray(parsed.data.before_photos)
      const note = String(parsed.data.note || '').trim()
      if (!afterPhotos.length) return { statusCode: 400, body: { message: 'missing after_photos' } }
      if (kind === 'deep_cleaning') {
        const startedAt = toIsoOrNull(parsed.data.started_at)
        const endedAt = toIsoOrNull(parsed.data.ended_at)
        if (!startedAt || !endedAt) return { statusCode: 400, body: { message: 'missing started_or_ended_at' } }
        if (endedAt < startedAt) return { statusCode: 400, body: { message: 'ended_before_started' } }
        if (!beforePhotos.length) return { statusCode: 400, body: { message: 'missing before_photos' } }
        found.started_at = startedAt
        found.ended_at = endedAt
        found.duration_minutes = Math.max(0, Math.trunc((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 60000))
        found.before_photos = beforePhotos
        found.note = note || found.note
      } else if (beforePhotos.length) {
        found.before_photos = beforePhotos
      } else if (!found.before_photos.length) {
        found.before_photos = normalizeUrlArray(row.photo_urls)
      }
      if (parsed.data.detail !== undefined) found.detail = String(parsed.data.detail || '').trim() || found.detail
      found.after_photos = afterPhotos
      found.status = 'completed'
      found.completed_by = String(user.username || user.sub || '').trim() || 'unknown'
      found.completed_at = new Date().toISOString()
      if (note) found.note = note
      row.repair_notes = note || row.repair_notes || found.note || null
      const actorUserId = String(user.sub || '').trim() || 'unknown'
      const actorName = String(user.username || user.sub || '').trim() || 'unknown'
      const updated = await persistFeedbackProjects(kind, row, current, {
        actorUserId,
        ...(maintenanceCompletion
          ? {
              maintenanceCompletion: {
                actorUserId,
                actorName,
              },
            }
          : {}),
      }, client)
      const body = { ok: true, item: found, row: updated }
      if (receiptScope) await saveIdempotentStepReceipt(client, receiptScope, payloadHash, body)
      return { statusCode: 200, body }
    })
    if (!response) throw new Error('property_feedback_project_complete_transaction_failed')
    return res.status(response.statusCode).json(response.body)
  } catch (e: any) {
    if (e instanceof InternalMaintenanceFeedbackError) return res.status(e.statusCode).json({ code: e.code })
    if (e instanceof IdempotentStepReceiptsNotReady) return res.status(503).json({ code: e.message })
    if (e instanceof PropertyDeepCleaningSchemaNotReady) return res.status(503).json({ code: e.message })
    return res.status(500).json({ message: e?.message || 'property_feedback_project_complete_failed' })
  }
})

function urgencyRank(u: string) {
  const s = String(u || '').trim().toLowerCase()
  if (s === 'urgent') return 3
  if (s === 'high') return 2
  if (s === 'medium') return 1
  return 0
}
