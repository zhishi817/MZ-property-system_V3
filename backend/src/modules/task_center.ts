import { isDeepCleaningExecutorEligibleRoleNames } from '../lib/deepCleaningWorkflow'
import { Router } from 'express'
import { z } from 'zod'
import { v4 as uuid } from 'uuid'
import { requireAnyPerm, requirePerm, userHasAnyPerm } from '../auth'
import { db } from '../store'
import { hasPg, pgPool } from '../dbAdapter'
import { activeCleaningTaskWhereSql, ensureCleaningSchemaV2, lockCleaningTurnoverKey, validCleaningTaskOrderWhereSql } from '../services/cleaningSync'
import {
  defaultInspectionModeForTaskType,
  deferredProjectionDate,
  effectiveInspectionMode,
  isInspectionModeAllowedForTask,
  mergeTurnoverTaskPlan,
  resolveBoardInspectionDueDate,
} from '../lib/cleaningInspection'
import { buildCleaningTurnoverDisplay, cleaningTaskNewCodeForDisplay, cleaningTaskOldCodeForDisplay } from '../lib/cleaningTurnoverDisplay'
import { projectDailyTaskStats, type DailyTaskStatsGroup } from '../lib/dailyTaskExecutionStats'
import {
  GUEST_READY_NOTIFICATION_PERMISSION,
  buildPriorTaskGuestReadyNotification,
  buildGuestReadyNotificationProjection,
  buildGuestReadyOutsideKeyProjection,
  buildTaskGuestReadyNotificationProjection,
  guestReadyNotificationAction,
  guestReadyOutsideKeyAction,
  hasCurrentGuestReadyReadinessEvidence,
  isGuestReadyNotificationCustomerServiceRole,
  isCurrentUnlinkedGuestReadyTaskProjection,
  isGuestReadyNotificationRequirementBindingCurrent,
  loadGuestReadyNotificationOrderStates,
  loadGuestReadyNotificationTaskStates,
  type GuestReadyNotificationAction,
  type GuestReadyNotificationProjection,
  type GuestReadyOutsideKeyAction,
  type GuestReadyOutsideKeyProjection,
} from '../lib/guestReadyNotification'
import { buildCleaningTaskVisibilityHints, buildWorkTaskVisibilityHints, emitWorkTaskEvent } from '../services/workTaskEvents'
import { emitNotificationEvent } from '../services/notificationEvents'
import { buildWebTaskCapabilityPayload, type WebTaskDisplayState, type WebTaskManagementAction } from '../lib/webTaskCapabilities'
import { autoCleaningAssignmentStatus, isAutoAssignableCleaningStatus, isCheckinSiteExecutionTask } from '../lib/cleaningAssignmentStatus'
import { buildDeferredInspectionCheckinArrangements, emitDeferredInspectionCheckinConflictAlerts, indexDeferredInspectionCheckinArrangements, isDeferredInspectionCheckinConflictRelevantChange, reconcileDeferredInspectionCheckinReplacement } from '../services/deferredInspectionCheckinConflict'
import { assignedTaskExecutorIds, isTaskExecutorEligibleRoleNames } from '../services/taskExecutorEligibility'
import { assertMaintenanceWorkflowSchemaReady } from '../lib/maintenanceWorkflowSchema'
import { assertMaintenanceRuntimeSchemaReady, MaintenanceRuntimeSchemaNotReady } from '../lib/maintenanceRuntimeSchema'
import { normalizeMaintenanceWorkflowStatus } from '../lib/maintenanceWorkflow'
import { insertMaintenanceWorkflowEvent, upsertMaintenanceWorkTask } from '../lib/maintenanceWorkflowStore'
import { requireR5TaskRuntimeSchema } from '../lib/r5RequestSchema'
import { inspectionAssignmentConflictPayload } from '../lib/inspectionAssignmentConflict'
import {
  projectDailyTaskExecution,
  projectTaskCenterManageableWorkTasks,
  projectVisibleDailyTasks,
} from '../lib/dailyTaskExecutionVisibility'
import {
  PROPERTY_FOLLOWUP_SOURCE_TYPES,
  canonicalizePropertyFollowupAssignmentForSave,
  isActivePropertyFollowupSource,
  isPropertyFollowupSourceType,
  parsePropertyFollowupTaskId,
  propertyFollowupTaskId,
  resolvePropertyFollowupAssignment,
  type PropertyFollowupSourceType,
} from '../lib/propertyFollowupPolicy'
import { propertyFollowupPreview, type PropertyFollowupPreview } from '../lib/propertyFollowupPreview'

export const router = Router()

type BoardMode = 'board' | 'region' | 'final'
type TaskSource = 'cleaning' | 'work'

const DEFAULT_SUMMARY_CHECKOUT_TIME = '10am'
const DEFAULT_SUMMARY_CHECKIN_TIME = '3pm'
const DEFERRED_ROW_KEY = 'deferred:holding'
const DEFERRED_ROW_TITLE = '未安排区域 / 后续处理'
const DEFERRED_INSPECTION_ROW_KEY = 'deferred:inspection'
const DEFERRED_INSPECTION_ROW_TITLE = '延期检查'
const COMPLETED_ROW_KEY = 'group:completed'
const COMPLETED_ROW_TITLE = '已完成'
const WORK_TASK_VISIBILITY_START = '2026-06-01'

type BoardTask = {
  item_key: string
  task_source: TaskSource
  task_id: string
  task_ids: string[]
  active_source_ids?: string[]
  superseded_source_ids?: string[]
  all_related_source_ids?: string[]
  task_kind: string
  source_type?: string | null
  source_id?: string | null
  property_id: string | null
  property_code: string | null
  property_region: string | null
  status: string
  checked_out_at?: string | null
  source_workflow_status?: string | null
  execution_list_visible?: boolean
  scheduled_date?: string | null
  urgency?: string | null
  title: string
  detail: string
  summary?: string | null
  followup_preview?: PropertyFollowupPreview
  followup_submitted_at?: string | null
  task_date: string
  assignee_id: string | null
  cleaner_id: string | null
  inspector_id: string | null
  sort_index?: number | null
  sort_index_cleaner?: number | null
  sort_index_inspector?: number | null
  order_id?: string | null
  order_code?: string | null
  checkin_sync_status?: 'pending' | 'synced' | null
  scheduled_at?: string | null
  auto_sync_enabled?: boolean
  has_key_photo?: boolean
  key_photo_uploaded_at?: string | null
  inspection_mode?: 'pending_decision' | 'same_day' | 'deferred' | 'self_complete' | 'checked_done' | null
  inspection_scope?: 'inspect_and_hang' | 'password_only' | null
  inspection_due_date?: string | null
  inspection_action_task_id?: string | null
  deferred_inspection_merged?: boolean
  deferred_inspection_task_id?: string | null
  deferred_inspection_checkin_task_id?: string | null
  deferred_inspection_original_checkout_date?: string | null
  deferred_inspection_effective_date?: string | null
  deferred_inspection_current_day_checkout?: boolean | null
  deferred_checkin_conflict?: boolean
  conflict_checkin_task_id?: string | null
  conflict_checkin_task_date?: string | null
  conflict_checkin_time?: string | null
  deferred_inspection_view?: boolean
  can_configure_inspection?: boolean
  old_code?: string | null
  new_code?: string | null
  password_authority?: {
    old_code_status?: string | null
    new_code_status?: string | null
    old_code_source_task_id?: string | null
    old_code_source_order_id?: string | null
    old_code_source_field?: string | null
  }
  nights?: number | null
  summary_checkout_time?: string | null
  summary_checkin_time?: string | null
  checkout_task_date?: string | null
  checkout_task_dates?: string[]
  keys_required?: number | null
  keys_required_checkout?: number | null
  keys_required_checkin?: number | null
  guest_special_request?: string | null
  guest_request_checkout?: string | null
  guest_request_checkin?: string | null
  guest_request_summary?: string | null
  order_id_checkout?: string | null
  order_id_checkin?: string | null
  is_late_checkout?: boolean
  is_early_checkin?: boolean
  is_late_checkin?: boolean
  display_conflicts?: any[]
  turnover_display?: any
  __superseded_sources?: any[]
  temporarily_skipped?: boolean
  skip_reason?: string | null
  skip_bucket?: string | null
  display_state?: WebTaskDisplayState
  management_actions?: WebTaskManagementAction[]
  daily_stats_group?: DailyTaskStatsGroup | null
  daily_stats_key?: string | null
  property_ready_for_guest_notification?: boolean
  guest_ready_checkin_task_id?: string | null
  guest_ready_notification?: GuestReadyNotificationProjection | null
  guest_ready_outside_key?: GuestReadyOutsideKeyProjection | null
  available_actions?: Array<GuestReadyNotificationAction | GuestReadyOutsideKeyAction>
}

type PropertyFollowupCandidate = BoardTask & {
  __work_title: string
  __work_summary: string | null
  __preview?: PropertyFollowupPreview
}

type BoardSubrow = {
  subrow_key: string
  tasks: BoardTask[]
}

type BoardRow = {
  row_key: string
  row_title: string
  row_type: 'region' | 'final_group' | 'deferred'
  row_order: number
  assignments: Record<string, any>
  subrow_order: string[]
  subrows: BoardSubrow[]
}

type TaskFlag = {
  task_source: TaskSource
  task_id: string
  temporarily_skipped: boolean
  skip_reason: string | null
  bucket: string | null
}

type BoardItemLayout = {
  task_source: TaskSource
  task_id: string
  row_key: string
  subrow_key: string
  item_order: number
}

type BoardRowMeta = {
  row_key: string
  board_mode: BoardMode
  row_type: 'region' | 'final_group' | 'deferred'
  row_title: string
  row_order: number
  assignments: Record<string, any>
  subrow_order: string[]
}

type TaskSaveDiff = {
  taskId: string
  changedFields: string[]
  pushChanges: string[]
  pushRecipientUserIds: string[]
  priority?: 'high' | 'medium' | 'low'
  arrangementRevision?: {
    version: 'mz031-v1'
    reasons: string[]
    before: Record<string, any>
    after: Record<string, any>
  }
}

type CleaningNotificationGroup = {
  key: string
  title: string | null
  tasks: any[]
  changes: string[]
  recipientUserIds: string[]
  priority?: 'high' | 'medium' | 'low'
}

const memoryTaskFlags = new Map<string, TaskFlag>()
let cleaningInspectionScopeEnsured = false
let cleaningInspectionScopeEnsuring: Promise<void> | null = null
let cleaningSortColumnsEnsured = false
let cleaningSortColumnsEnsuring: Promise<void> | null = null

async function ensureCleaningInspectionScopeColumn() {
  if (!hasPg || !pgPool) return
  if (cleaningInspectionScopeEnsured) return
  if (cleaningInspectionScopeEnsuring) return cleaningInspectionScopeEnsuring
  cleaningInspectionScopeEnsuring = pgPool.query(`ALTER TABLE cleaning_tasks ADD COLUMN IF NOT EXISTS inspection_scope text;`)
    .then(() => {
      cleaningInspectionScopeEnsured = true
    })
    .catch((error) => {
      cleaningInspectionScopeEnsured = false
      cleaningInspectionScopeEnsuring = null
      throw error
    })
    .finally(() => {
      cleaningInspectionScopeEnsuring = null
    })
  return cleaningInspectionScopeEnsuring
}

async function ensureCleaningSortColumns() {
  if (!hasPg || !pgPool) return
  if (cleaningSortColumnsEnsured) return
  if (cleaningSortColumnsEnsuring) return cleaningSortColumnsEnsuring
  cleaningSortColumnsEnsuring = pgPool.query(`
    ALTER TABLE cleaning_tasks ADD COLUMN IF NOT EXISTS sort_index_cleaner integer;
    ALTER TABLE cleaning_tasks ADD COLUMN IF NOT EXISTS sort_index_inspector integer;
  `)
    .then(() => {
      cleaningSortColumnsEnsured = true
    })
    .catch((error) => {
      cleaningSortColumnsEnsured = false
      cleaningSortColumnsEnsuring = null
      throw error
    })
    .finally(() => {
      cleaningSortColumnsEnsuring = null
    })
  return cleaningSortColumnsEnsuring
}

function normalizeInspectionScope(value: any): 'inspect_and_hang' | 'password_only' | null {
  const raw = text(value).toLowerCase()
  if (!raw) return null
  return raw === 'password_only' ? 'password_only' : 'inspect_and_hang'
}

function cleaningTaskHasTurnoverCounterpart(task: any, tasks: any[]): boolean {
  const kind = lower(task?.task_type ?? task?.type)
  if (kind !== 'checkout_clean' && kind !== 'checkin_clean') return false
  const oppositeKind = kind === 'checkout_clean' ? 'checkin_clean' : 'checkout_clean'
  const propertyId = text(task?.property_id)
  const taskDate = dayOnly(task?.task_date ?? task?.date)
  if (!propertyId || !taskDate) return false
  return tasks.some((candidate) => (
    String(candidate?.id || '') !== String(task?.id || '')
    && text(candidate?.property_id) === propertyId
    && dayOnly(candidate?.task_date ?? candidate?.date) === taskDate
    && lower(candidate?.task_type ?? candidate?.type) === oppositeKind
    && lower(candidate?.execution_state || (['cancelled', 'canceled'].includes(lower(candidate?.status)) ? 'cancelled' : 'active')) === 'active'
    && !['cancelled', 'canceled'].includes(lower(candidate?.status))
  ))
}

async function assertTaskCenterTurnoverInspectionScope(client: any, taskId: string, task: any, inspectionScope: any) {
  if (normalizeInspectionScope(inspectionScope) !== 'password_only') return
  const kind = lower(task?.task_type ?? task?.type)
  const oppositeKind = kind === 'checkout_clean'
    ? 'checkin_clean'
    : kind === 'checkin_clean'
      ? 'checkout_clean'
      : ''
  const propertyId = text(task?.property_id)
  const taskDate = dayOnly(task?.task_date ?? task?.date)
  if (!oppositeKind || !propertyId || !taskDate) return
  await lockCleaningTurnoverKey(client, propertyId, taskDate)
  const counterpart = await client.query(
    `SELECT 1
     FROM cleaning_tasks AS task
     WHERE task.id::text <> $1
       AND task.property_id::text = $2
       AND COALESCE(task.task_date, task.date)::date = $3::date
       AND lower(COALESCE(task.task_type, task.type, '')) = $4
       AND ${activeCleaningTaskWhereSql('task')}
     LIMIT 1`,
    [String(taskId), propertyId, taskDate, oppositeKind],
  )
  if (counterpart.rows?.length) throw new Error('turnover_requires_inspect_and_hang')
}
const memoryBoardItems = new Map<string, BoardItemLayout>()
const memoryBoardRows = new Map<string, BoardRowMeta>()

function dayOnly(v: any): string | null {
  const s = String(v ?? '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

function normId(v: any): string | null {
  const s = String(v ?? '').trim()
  return s ? s : null
}

function normStatus(v: any): string {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'keys_hung') return 'keys_hung'
  if (s === 'done' || s === 'completed' || s === 'ready') return 'done'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'in_progress') return 'in_progress'
  if (s === 'assigned') return 'assigned'
  return 'todo'
}

function normUrgency(v: any): string {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'low' || s === 'medium' || s === 'high' || s === 'urgent') return s
  return 'medium'
}

function text(v: any): string {
  return String(v ?? '').trim()
}

function lower(v: any): string {
  return text(v).toLowerCase()
}

function nullableText(v: any): string | null {
  const s = text(v)
  return s ? s : null
}

function assignmentAction(v: any): 'assign' | 'unassign' | null {
  const s = lower(v)
  return s === 'assign' || s === 'unassign' ? s : null
}

function dayText(v: any): string | null {
  const d = dayOnly(v)
  if (d) return d
  const s = text(v)
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}

function uniqTextList(items: any[]): string[] {
  return Array.from(new Set((items || []).map((item) => text(item)).filter(Boolean)))
}

function cleaningTaskLabel(taskTypeRaw: any) {
  const taskType = lower(taskTypeRaw)
  if (taskType === 'checkin_clean') return '入住任务'
  if (taskType === 'checkout_clean') return '退房任务'
  if (taskType === 'stayover_clean') return '入住中清洁任务'
  return '清洁任务'
}

function taskChangeLabel(change: string) {
  if (change === 'assignee') return '执行人'
  if (change === 'inspection') return '检查安排'
  if (change === 'date') return '日期'
  if (change === 'content') return '内容'
  if (change === 'status') return '状态'
  if (change === 'urgency') return '紧急度'
  return change
}

function taskChangeBody(changes: string[]) {
  const labels = uniqTextList(changes).map(taskChangeLabel)
  return labels.length ? `已更新：${labels.join('、')}` : '任务安排已更新'
}

function isImportantTaskStatus(statusRaw: any) {
  const status = lower(statusRaw)
  return status === 'done'
    || status === 'completed'
    || status === 'ready'
    || status === 'cancelled'
    || status === 'canceled'
    || status === 'keys_hung'
}

function assignmentStatusAction(value: any): 'set_keys_hung' | 'clear_keys_hung' | 'set_completed' | 'clear_completed' | null {
  const action = lower(value)
  if (action === 'set_keys_hung' || action === 'clear_keys_hung' || action === 'set_completed' || action === 'clear_completed') return action
  return null
}

type KeysHungUndoReceiptPayload = {
  version: 1
  task_id: string
  row_version: string
}

function encodeKeysHungUndoReceipt(taskIdRaw: any, rowVersionRaw: any): string | null {
  const taskId = text(taskIdRaw)
  const rowVersion = text(rowVersionRaw)
  if (!taskId || !rowVersion) return null
  const payload: KeysHungUndoReceiptPayload = { version: 1, task_id: taskId, row_version: rowVersion }
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

function decodeKeysHungUndoReceipt(valueRaw: any): KeysHungUndoReceiptPayload | null {
  const value = text(valueRaw)
  if (!value || value.length > 512) return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<KeysHungUndoReceiptPayload>
    const taskId = text(parsed?.task_id)
    const rowVersion = text(parsed?.row_version)
    if (parsed?.version !== 1 || !taskId || !rowVersion) return null
    return { version: 1, task_id: taskId, row_version: rowVersion }
  } catch {
    return null
  }
}

function keysHungUndoConflict(taskIdRaw: any) {
  return Object.assign(new Error('keys_hung_undo_conflict'), { taskId: text(taskIdRaw) })
}

function assertKeysHungUndoReceipt(before: any, assignment: any) {
  const receiptValue = text(assignment?.keys_hung_undo_receipt)
  if (!receiptValue) return
  const taskId = text(assignment?.task_id)
  const receipt = decodeKeysHungUndoReceipt(receiptValue)
  if (
    assignmentStatusAction(assignment?.status_action) !== 'clear_keys_hung'
    || !before
    || lower(before?.status) !== 'keys_hung'
    || !receipt
    || receipt.task_id !== taskId
    || receipt.row_version !== text(before?.keys_hung_row_version)
  ) {
    throw keysHungUndoConflict(taskId)
  }
}

function fallbackCleaningStatusForAssignment(assignment: any, before: any) {
  const cleanerAction = assignmentAction(assignment?.cleaner_assignment_action)
  const assigneeAction = assignmentAction(assignment?.assignee_assignment_action)
  const inspectorAction = assignmentAction(assignment?.inspector_assignment_action)
  const nextScope = normalizeInspectionScope(assignment?.inspection_scope ?? before?.inspection_scope)
  const pureCheckin = isCheckinSiteExecutionTask({
    task_type: before?.task_type ?? before?.type,
    inspection_scope: nextScope,
  })
  const nextCleaner = pureCheckin
    ? null
    : cleanerAction ? nullableText(assignment?.cleaner_id) : nullableText(before?.cleaner_id || before?.assignee_id)
  const nextAssignee = assigneeAction ? nullableText(assignment?.assignee_id) : nextCleaner
  const nextInspector = inspectorAction ? nullableText(assignment?.inspector_id) : nullableText(before?.inspector_id)
  return autoCleaningAssignmentStatus({
    task_type: before?.task_type ?? before?.type,
    inspection_scope: nextScope,
    assignee_id: pureCheckin
      ? (assigneeAction ? nullableText(assignment?.assignee_id) : nullableText(before?.assignee_id || before?.inspector_id))
      : nextAssignee,
    cleaner_id: nextCleaner,
    inspector_id: nextInspector,
  })
}

function cleaningStatusFromAction(before: any, assignment: any): string | null {
  const action = assignmentStatusAction(assignment?.status_action)
  if (!action) return null
  if (action === 'set_keys_hung') return 'keys_hung'
  if (action === 'set_completed') return 'completed'
  if (action === 'clear_keys_hung' || action === 'clear_completed') return fallbackCleaningStatusForAssignment(assignment, before)
  return null
}

function buildCleaningSaveDiff(before: any, assignment: any): TaskSaveDiff | null {
  const taskId = text(assignment?.task_id)
  if (!taskId || !before) return null
  const oldInspectionMode = nullableText(before.inspection_mode)
  const nextInspectionMode = nullableText(assignment.inspection_mode)
  const oldInspectionScope = normalizeInspectionScope(before.inspection_scope)
  const nextInspectionScope = normalizeInspectionScope(assignment.inspection_scope)
  const pureCheckin = isCheckinSiteExecutionTask({
    task_type: before?.task_type ?? before?.type,
    inspection_scope: nextInspectionScope,
  })
  const oldCleaner = pureCheckin ? null : nullableText(before.cleaner_id || before.assignee_id)
  const cleanerAction = assignmentAction(assignment.cleaner_assignment_action)
  const nextCleaner = pureCheckin ? null : (cleanerAction ? nullableText(assignment.cleaner_id) : oldCleaner)
  const oldAssignee = nullableText(before.assignee_id)
  const assigneeAction = assignmentAction(assignment.assignee_assignment_action)
  const nextAssignee = assigneeAction ? nullableText(assignment.assignee_id) : (pureCheckin ? oldAssignee : nextCleaner)
  const oldInspector = nullableText(before.inspector_id)
  const inspectorAction = assignmentAction(assignment.inspector_assignment_action)
  const effectiveStatusForInspector = lower(cleaningStatusFromAction(before, assignment) || before.status || assignment.status)
  const nextInspector = !inspectorAction
    ? oldInspector
    : effectiveStatusForInspector === 'keys_hung' && !nullableText(assignment.inspector_id)
    ? oldInspector
    : nullableText(assignment.inspector_id)
  const oldInspectionDueDate = dayText(before.inspection_due_date)
  const nextInspectionDueDate = dayText(assignment.inspection_due_date)
  const oldStatus = nullableText(before.status)
  const actionStatus = cleaningStatusFromAction(before, assignment)
  const touchingAssignees = !!(cleanerAction || assigneeAction || inspectorAction || oldInspectionMode !== nextInspectionMode || oldInspectionScope !== nextInspectionScope || oldInspectionDueDate !== nextInspectionDueDate)
  const autoStatus = !actionStatus && touchingAssignees && isAutoAssignableCleaningStatus(before.status)
    ? autoCleaningAssignmentStatus({
      task_type: before?.task_type ?? before?.type,
      inspection_scope: nextInspectionScope,
      assignee_id: nextAssignee,
      cleaner_id: pureCheckin ? null : nextCleaner,
      inspector_id: nextInspector,
    })
    : null
  const nextStatus = actionStatus || autoStatus
  const changedFields: string[] = []
  const pushChanges: string[] = []
  const recipients: any[] = []

  const cleanerChanged = oldCleaner !== nextCleaner
  if (cleanerChanged) {
    changedFields.push('cleaner_id')
    pushChanges.push('assignee')
    recipients.push(oldCleaner, nextCleaner)
  }
  if (oldAssignee !== nextAssignee) {
    changedFields.push('assignee_id')
    pushChanges.push('assignee')
    recipients.push(oldAssignee, nextAssignee)
  }

  if (oldInspector !== nextInspector) {
    changedFields.push('inspector_id')
    pushChanges.push('inspection')
    recipients.push(nextInspector)
  }
  if (oldInspectionMode !== nextInspectionMode) {
    changedFields.push('inspection_mode')
    pushChanges.push('inspection')
  }
  if (oldInspectionScope !== nextInspectionScope) {
    changedFields.push('inspection_scope')
    pushChanges.push('inspection')
  }
  if (oldInspectionDueDate !== nextInspectionDueDate) {
    changedFields.push('inspection_due_date')
    pushChanges.push('inspection')
  }
  if (nextStatus && oldStatus !== nextStatus) {
    changedFields.push('status')
    if (isImportantTaskStatus(nextStatus)) {
      pushChanges.push('status')
    }
  }

  if (pushChanges.some((change) => change === 'inspection' || change === 'status')) {
    recipients.push(nextCleaner, nextInspector)
  }

  if (!changedFields.length) return null
  const statusAction = assignmentStatusAction(assignment?.status_action)
  const reasons = uniqTextList([
    ...(statusAction === 'set_completed' ? ['management_closed'] : []),
    ...(statusAction === 'clear_completed' ? ['management_reopened'] : []),
    ...(statusAction === 'set_keys_hung' ? ['keys_hung_confirmed'] : []),
    ...(statusAction === 'clear_keys_hung' ? ['keys_hung_reopened'] : []),
    ...(oldInspectionDueDate !== nextInspectionDueDate ? ['inspection_due_date_changed'] : []),
    ...(oldInspectionMode !== nextInspectionMode ? ['inspection_mode_changed'] : []),
    ...(oldInspectionScope !== nextInspectionScope ? ['inspection_scope_changed'] : []),
    ...(oldCleaner !== nextCleaner || oldAssignee !== nextAssignee || oldInspector !== nextInspector ? ['assignment_changed'] : []),
  ])
  return {
    taskId,
    changedFields: uniqTextList(changedFields),
    pushChanges: uniqTextList(pushChanges),
    pushRecipientUserIds: uniqTextList(recipients),
    priority: pushChanges.includes('status') ? 'medium' : undefined,
    arrangementRevision: {
      version: 'mz031-v1',
      reasons,
      before: {
        scheduled_service_date: dayText(before.task_date ?? before.date),
        property_id: nullableText(before.property_id),
        cleaner_id: oldCleaner,
        assignee_id: oldAssignee,
        inspector_id: oldInspector,
        inspection_mode: oldInspectionMode,
        inspection_scope: oldInspectionScope,
        inspection_due_date: oldInspectionDueDate,
        status: oldStatus,
      },
      after: {
        scheduled_service_date: dayText(before.task_date ?? before.date),
        property_id: nullableText(before.property_id),
        cleaner_id: nextCleaner,
        assignee_id: nextAssignee,
        inspector_id: nextInspector,
        inspection_mode: nextInspectionMode,
        inspection_scope: nextInspectionScope,
        inspection_due_date: nextInspectionDueDate,
        status: nextStatus || oldStatus,
      },
    },
  }
}

export function buildWorkSaveDiff(before: any, assignment: any): TaskSaveDiff | null {
  const taskId = text(assignment?.task_id)
  if (!taskId || !before) return null
  const oldAssignee = nullableText(before.assignee_id)
  const assigneeAction = assignmentAction(assignment.assignee_assignment_action)
  const nextAssignee = assigneeAction ? nullableText(assignment.assignee_id) : oldAssignee
  const oldTitle = text(before.title)
  const nextTitle = text(assignment.title) || oldTitle
  const oldSummary = nullableText(before.summary)
  const nextSummary = nullableText(assignment.summary)
  const oldScheduledDate = dayText(before.scheduled_date)
  const nextScheduledDate = assignment.scheduled_date == null ? oldScheduledDate : dayText(assignment.scheduled_date)
  const oldStatus = nullableText(before.status)
  const nextStatus = assigneeAction && ['todo', 'assigned'].includes(lower(before.status))
    ? (nextAssignee ? 'assigned' : 'todo')
    : oldStatus
  const isOfflineTask = lower(before.task_kind) === 'offline' || lower(before.source_type) === 'cleaning_offline_tasks'
  const oldUrgency = isOfflineTask ? null : nullableText(before.urgency)
  const nextUrgency = isOfflineTask ? null : (nullableText(assignment.urgency) || oldUrgency)
  const changedFields: string[] = []
  const pushChanges: string[] = []
  const recipients: any[] = []

  const assigneeChanged = oldAssignee !== nextAssignee
  if (oldTitle !== nextTitle) {
    changedFields.push('title')
    pushChanges.push('content')
  }
  if (oldSummary !== nextSummary) {
    changedFields.push('summary')
    pushChanges.push('content')
  }
  if (oldScheduledDate !== nextScheduledDate) {
    changedFields.push('scheduled_date')
    pushChanges.push('date')
  }
  if (assigneeChanged) {
    changedFields.push('assignee_id')
    pushChanges.push('assignee')
    recipients.push(oldAssignee, nextAssignee)
  }
  if (oldStatus !== nextStatus) {
    changedFields.push('status')
    if (isImportantTaskStatus(nextStatus)) {
      pushChanges.push('status')
    }
  }
  if (!isOfflineTask && oldUrgency !== nextUrgency) {
    changedFields.push('urgency')
    pushChanges.push('urgency')
  }

  if (pushChanges.some((change) => change !== 'assignee')) {
    recipients.push(nextAssignee)
  }

  if (!changedFields.length) return null
  const onlyUrgency = pushChanges.length === 1 && pushChanges[0] === 'urgency'
  return {
    taskId,
    changedFields: uniqTextList(changedFields),
    pushChanges: uniqTextList(pushChanges),
    pushRecipientUserIds: uniqTextList(recipients),
    priority: onlyUrgency ? 'low' : 'medium',
  }
}

function normalizeBoardMode(_mode?: string | null): BoardMode {
  return 'board'
}

function propertyRegionKey(v: any): string {
  const s = text(v)
  return s ? s.toLowerCase() : ''
}

function parseJsonObject(v: any, fallback: Record<string, any> = {}): Record<string, any> {
  if (!v) return { ...fallback }
  if (typeof v === 'object' && !Array.isArray(v)) return { ...(v as any) }
  try {
    const parsed = JSON.parse(String(v))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { ...fallback }
  } catch {
    return { ...fallback }
  }
}

function parseJsonArray(v: any): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
  try {
    const parsed = JSON.parse(String(v ?? '[]'))
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : []
  } catch {
    return []
  }
}

function workSummaryText(raw: string | null | undefined): string {
  const s = text(raw)
  if (!s) return ''
  try {
    const j: any = JSON.parse(s)
    if (Array.isArray(j)) {
      const parts = j
        .flatMap((x) => {
          if (!x || typeof x !== 'object') return text(x)
          return [
            text((x as any).content),
            text((x as any).detail),
            text((x as any).summary),
            text((x as any).description),
          ]
        })
        .filter((part) => part && part !== '问题摘要')
      if (parts.length) return parts.join(' ')
      return ''
    }
    if (j && typeof j === 'object') {
      const c = [
        text((j as any).content),
        text((j as any).detail),
        text((j as any).summary),
        text((j as any).description),
      ].find((part) => part && part !== '问题摘要')
      if (c) return c
      return ''
    }
  } catch {}
  return s
}

function isInternalWorkRef(v: any): boolean {
  return /^(property_maintenance|property_deep_cleaning|work_tasks|cleaning_offline_tasks):[0-9a-f-]{8,}/i.test(text(v))
}

function isGeneratedWorkNo(v: any): boolean {
  return /^(R|DC)-\d{8}-[a-z0-9]+$/i.test(text(v))
}

function workTaskDisplayText(row: any): { title: string; detail: string } {
  const region = text(row?.property_region)
  const propertyCode = text(row?.property_code) || text(row?.property_id)
  const rawTitle = text(row?.title)
  const rawDetail = workSummaryText(row?.summary)
  const workRef = text(row?.id)
  const taskKind = lower(row?.task_kind)
  const hideGeneratedTitle = (taskKind === 'maintenance' || taskKind === 'deep_cleaning') && isGeneratedWorkNo(rawTitle)
  const title = propertyCode
    ? (region ? `${region} ${propertyCode}` : propertyCode)
    : (!hideGeneratedTitle && rawTitle ? rawTitle : '线下任务')
  const detailParts = [
    propertyCode && rawTitle && !hideGeneratedTitle && rawTitle !== title ? rawTitle : '',
    rawDetail && rawDetail !== rawTitle ? rawDetail : '',
  ].filter((part) => part && !isInternalWorkRef(part))
  const fallback = taskKind === 'maintenance' ? '维修任务' : (taskKind === 'deep_cleaning' ? '深度清洁' : '线下任务')
  return {
    title,
    detail: detailParts.join('，') || rawDetail || (!hideGeneratedTitle ? rawTitle : '') || fallback,
  }
}

function mapWorkTaskRowToBoardTask(row: any, date: string): BoardTask {
  const display = workTaskDisplayText(row)
  const maintenanceSourceStatus = text(row.maintenance_source_status)
  const maintenanceSourceReviewStatus = text(row.maintenance_source_review_status)
  const sourceWorkflowStatus = text(row.source_type) === 'property_maintenance'
    && (maintenanceSourceStatus || maintenanceSourceReviewStatus)
    ? normalizeMaintenanceWorkflowStatus(maintenanceSourceStatus, maintenanceSourceReviewStatus)
    : (row.source_workflow_status ? String(row.source_workflow_status) : null)
  return {
    item_key: `work:${String(row.id)}`,
    task_source: 'work' as const,
    task_id: String(row.id),
    task_ids: [String(row.id)],
    task_kind: String(row.task_kind || ''),
    source_type: row.source_type ? String(row.source_type) : null,
    source_id: row.source_id ? String(row.source_id) : null,
    property_id: row.property_id ? String(row.property_id) : null,
    property_code: row.property_code ? String(row.property_code) : null,
    property_region: row.property_region ? String(row.property_region) : null,
    status: normStatus(row.status),
    source_workflow_status: sourceWorkflowStatus,
    urgency: lower(row.task_kind) === 'offline' ? null : normUrgency(row.urgency),
    title: display.title,
    detail: display.detail,
    summary: row.summary != null ? String(row.summary || '') : null,
    scheduled_date: row.scheduled_date ? String(row.scheduled_date).slice(0, 10) : null,
    task_date: row.scheduled_date ? String(row.scheduled_date).slice(0, 10) : date,
    assignee_id: row.assignee_id ? String(row.assignee_id) : null,
    cleaner_id: null,
    inspector_id: null,
    sort_index: row.sort_index == null ? null : Number(row.sort_index),
  }
}

function dedupeBoardTasks(tasks: BoardTask[]): BoardTask[] {
  const out: BoardTask[] = []
  const seen = new Set<string>()
  for (const task of tasks) {
    const sourceType = text(task.source_type)
    const sourceId = text(task.source_id)
    const sourceKey = sourceType && sourceId ? `${sourceType}:${sourceId}` : ''
    const key = sourceKey || task.task_id
    if (seen.has(key)) continue
    seen.add(key)
    out.push(task)
  }
  return out
}

async function assertTaskCenterMaintenanceSchemaReady(executor: any = pgPool) {
  if (!hasPg || !executor) return
  assertMaintenanceRuntimeSchemaReady()
  try {
    await assertMaintenanceWorkflowSchemaReady(executor)
  } catch {
    throw new MaintenanceRuntimeSchemaNotReady()
  }
}

function sendMaintenanceRuntimeSchemaNotReady(res: any, error: unknown) {
  if (!(error instanceof MaintenanceRuntimeSchemaNotReady)) return false
  res.status(503).json({ code: 'maintenance_runtime_schema_not_ready' })
  return true
}

function originalFollowupTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null
  const timestamp = new Date(value)
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null
}

export async function loadPropertyFollowupCandidates(date: string, executor: any = pgPool, detailScopes: ReadonlySet<string> = new Set()): Promise<PropertyFollowupCandidate[]> {
  if (hasPg && executor) {
    await assertTaskCenterMaintenanceSchemaReady(executor)
    const tableResult = await executor.query(
    `SELECT
       to_regclass('public.property_maintenance') IS NOT NULL AS has_maintenance,
       to_regclass('public.property_deep_cleaning') IS NOT NULL AS has_deep_cleaning,
       to_regclass('public.property_daily_necessities') IS NOT NULL AS has_daily_necessities`,
    )
    const available = tableResult.rows?.[0] || {}
    const activeParts: string[] = []
    const previewColumn = (source: PropertyFollowupSourceType, sql: string) => !detailScopes.size
      ? ''
      : `, ${detailScopes.has(source) ? sql : 'NULL::jsonb'} AS followup_preview_fields`
    if (available.has_maintenance) {
      activeParts.push(`
      SELECT 'property_maintenance'::text AS source_type,
             m.id::text AS source_id,
             'maintenance'::text AS task_kind,
             COALESCE(p.id::text, m.property_id::text) AS property_id,
             COALESCE(NULLIF(m.work_no::text, ''), '维修任务') AS title,
             NULLIF(COALESCE(m.details::text, ''), '') AS summary,
             COALESCE(NULLIF(lower(m.urgency::text), ''), 'medium') AS urgency,
             NULLIF(BTRIM(m.assignee_id::text), '') AS source_assignee_id,
             m.eta::date AS source_scheduled_date,
             CASE
               WHEN lower(COALESCE(m.status::text, '')) IN ('in_progress', 'repairing', 'started') THEN 'in_progress'
               WHEN NULLIF(BTRIM(m.assignee_id::text), '') IS NOT NULL THEN 'assigned'
               ELSE 'todo'
             END AS source_task_status,
             COALESCE(m.submitted_at, m.created_at)::timestamptz AS followup_submitted_at
             ${previewColumn('property_maintenance', `jsonb_build_object(
               'area', m.area, 'category_detail', m.category_detail, 'details', m.details,
               'project_items', to_jsonb(m)->'project_items', 'photo_urls', m.photo_urls,
               'completion_photo_urls', m.completion_photo_urls, 'repair_photo_urls', m.repair_photo_urls
             )`)}
        FROM property_maintenance m
        LEFT JOIN properties p ON p.id::text = m.property_id::text OR upper(p.code::text) = upper(m.property_id::text)
       WHERE lower(COALESCE(m.status::text, 'pending')) NOT IN ('pending_review','review_pending','awaiting_review','completed','done','ready','canceled','cancelled','closed')
         AND lower(COALESCE(m.review_status::text, 'pending')) NOT IN ('pending_review','review_pending','awaiting_review','approved','closed','completed','done','ready')
         AND m.deleted_at IS NULL`)
    }
    if (available.has_deep_cleaning) {
      activeParts.push(`
      SELECT 'property_deep_cleaning'::text AS source_type,
             d.id::text AS source_id,
             'deep_cleaning'::text AS task_kind,
             COALESCE(p.id::text, d.property_id::text) AS property_id,
             COALESCE(NULLIF(d.work_no::text, ''), '深度清洁') AS title,
             NULLIF(COALESCE(d.project_desc::text, d.details::text, ''), '') AS summary,
             COALESCE(NULLIF(lower(d.urgency::text), ''), 'medium') AS urgency,
             NULLIF(BTRIM(d.assignee_id::text), '') AS source_assignee_id,
             d.eta::date AS source_scheduled_date,
             CASE
               WHEN lower(COALESCE(d.status::text, '')) IN ('in_progress', 'repairing', 'started') THEN 'in_progress'
               WHEN NULLIF(BTRIM(d.assignee_id::text), '') IS NOT NULL THEN 'assigned'
               ELSE 'todo'
             END AS source_task_status,
             COALESCE(d.submitted_at, d.created_at)::timestamptz AS followup_submitted_at
             ${previewColumn('property_deep_cleaning', `jsonb_build_object(
               'category', to_jsonb(d)->'category', 'project_desc', d.project_desc, 'details', d.details,
               'notes', to_jsonb(d)->'notes', 'attachment_urls', to_jsonb(d)->'attachment_urls',
               'project_items', to_jsonb(d)->'project_items', 'photo_urls', to_jsonb(d)->'photo_urls',
               'repair_photo_urls', to_jsonb(d)->'repair_photo_urls'
             )`)}
        FROM property_deep_cleaning d
        LEFT JOIN properties p ON p.id::text = d.property_id::text OR upper(p.code::text) = upper(d.property_id::text)
       WHERE lower(COALESCE(d.status::text, 'pending')) NOT IN ('pending_review','review_pending','awaiting_review','completed','done','ready','canceled','cancelled','closed')
         AND lower(COALESCE(d.review_status::text, 'pending')) NOT IN ('pending_review','review_pending','awaiting_review','approved','closed','completed','done','ready')
         AND d.deleted_at IS NULL`)
    }
    if (available.has_daily_necessities) {
      activeParts.push(`
      SELECT 'property_daily_necessities'::text AS source_type,
             n.id::text AS source_id,
             'daily_necessities'::text AS task_kind,
             COALESCE(p.id::text, n.property_id::text) AS property_id,
             COALESCE(NULLIF(n.item_name::text, ''), '日用品更换') AS title,
             NULLIF(CONCAT_WS('，', NULLIF(n.note::text, ''), CASE WHEN COALESCE(n.quantity, 0) > 0 THEN '数量 ' || n.quantity::text ELSE NULL END), '') AS summary,
             'medium'::text AS urgency,
             NULL::text AS source_assignee_id,
             NULL::date AS source_scheduled_date,
             NULL::text AS source_task_status,
             COALESCE(n.submitted_at, n.created_at)::timestamptz AS followup_submitted_at
             ${previewColumn('property_daily_necessities', `jsonb_build_object(
               'area', to_jsonb(n)->'area', 'item_name', n.item_name, 'quantity', n.quantity,
               'photo_urls', to_jsonb(n)->'photo_urls', 'before_photo_urls', to_jsonb(n)->'before_photo_urls',
               'after_photo_urls', to_jsonb(n)->'after_photo_urls'
             )`)}
        FROM property_daily_necessities n
        LEFT JOIN properties p ON p.id::text = n.property_id::text OR upper(p.code::text) = upper(n.property_id::text)
       WHERE lower(COALESCE(n.status::text, 'need_replace')) = 'need_replace'
         AND n.deleted_at IS NULL`)
    }
    if (!activeParts.length) return []
    const activeSql = activeParts.join('\nUNION ALL\n')
    const result = await executor.query(
      `WITH active AS (${activeSql}),
     checkout_properties AS (
       SELECT COALESCE(task_property.id::text, t.property_id::text) AS property_id,
              COALESCE(t.task_date, t.date)::date AS checkout_date
         FROM cleaning_tasks t
         LEFT JOIN properties task_property
           ON task_property.id::text = t.property_id::text
           OR upper(task_property.code::text) = upper(t.property_id::text)
         LEFT JOIN orders o ON o.id::text = t.order_id::text
        WHERE lower(COALESCE(t.task_type::text, '')) = 'checkout_clean'
          AND COALESCE(t.task_date, t.date)::date = $1::date
          AND ${activeCleaningTaskWhereSql('t')}
          AND ${validCleaningTaskOrderWhereSql('t', 'o')}
        GROUP BY COALESCE(task_property.id::text, t.property_id::text), COALESCE(t.task_date, t.date)::date
     ),
     projected AS (
       SELECT a.*,
              w.id::text AS existing_work_id,
              CASE
                WHEN a.source_type = 'property_maintenance' THEN a.source_assignee_id
                WHEN a.source_type = 'property_deep_cleaning'
                  THEN CASE
                    WHEN w.id IS NOT NULL THEN NULLIF(BTRIM(w.assignee_id::text), '')
                    ELSE a.source_assignee_id
                  END
                ELSE NULLIF(BTRIM(w.assignee_id::text), '')
              END AS assignee_id,
              CASE
                WHEN a.source_type = 'property_maintenance' THEN a.source_task_status
                WHEN a.source_type = 'property_deep_cleaning'
                  THEN CASE
                    WHEN a.source_task_status = 'in_progress' THEN 'in_progress'
                    WHEN CASE
                      WHEN w.id IS NOT NULL THEN NULLIF(BTRIM(w.assignee_id::text), '')
                      ELSE a.source_assignee_id
                    END IS NOT NULL THEN 'assigned'
                    ELSE 'todo'
                  END
                WHEN NULLIF(BTRIM(w.assignee_id::text), '') IS NOT NULL THEN 'assigned'
                ELSE 'todo'
              END AS task_status,
              COALESCE(
                a.source_scheduled_date,
                CASE
                  WHEN a.source_type = 'property_maintenance'
                    AND a.source_assignee_id IS NOT NULL THEN w.scheduled_date
                  WHEN a.source_type = 'property_deep_cleaning'
                    AND w.id IS NOT NULL
                    AND NULLIF(BTRIM(w.assignee_id::text), '') IS NOT NULL THEN w.scheduled_date
                  WHEN a.source_type = 'property_deep_cleaning'
                    AND w.id IS NULL
                    AND a.source_assignee_id IS NOT NULL THEN w.scheduled_date
                  WHEN a.source_type = 'property_daily_necessities'
                    AND NULLIF(BTRIM(w.assignee_id::text), '') IS NOT NULL THEN w.scheduled_date
                  ELSE NULL
                END,
                checkout.checkout_date
              ) AS scheduled_date,
              COALESCE(p.code::text, a.property_id) AS property_code,
              p.region::text AS property_region,
              w.sort_index
         FROM active a
         LEFT JOIN checkout_properties checkout ON checkout.property_id = a.property_id
         LEFT JOIN work_tasks w ON w.source_type = a.source_type AND w.source_id = a.source_id
         LEFT JOIN properties p ON p.id::text = a.property_id::text OR upper(p.code::text) = upper(a.property_id::text)
     )
     SELECT * FROM projected
      WHERE scheduled_date = $1::date
      ORDER BY followup_submitted_at ASC NULLS LAST,
               property_region ASC NULLS LAST, property_code ASC NULLS LAST, source_type ASC, source_id ASC`,
      [date],
    )
    return (result.rows || []).map((row: any) => {
      const taskId = propertyFollowupTaskId(row.source_type as PropertyFollowupSourceType, row.source_id)
      const mapped = mapWorkTaskRowToBoardTask({
        ...row,
        id: taskId,
        status: row.task_status,
      }, date)
      return {
        ...mapped,
        followup_submitted_at: originalFollowupTimestamp(row.followup_submitted_at),
        __work_title: String(row.title || ''),
        __work_summary: row.summary == null ? null : String(row.summary || ''),
        ...(detailScopes.has(row.source_type) ? { __preview: propertyFollowupPreview(row.source_type, row.followup_preview_fields ?? {}) } : {}),
      }
    })
  }

  const sourceRows: Array<{ sourceType: PropertyFollowupSourceType; row: any }> = [
    ...((((db as any).propertyMaintenance || []) as any[]).map((row) => ({ sourceType: 'property_maintenance' as const, row }))),
    ...((((db as any).propertyDeepCleaning || []) as any[]).map((row) => ({ sourceType: 'property_deep_cleaning' as const, row }))),
    ...((((db as any).propertyDailyNecessities || []) as any[]).map((row) => ({ sourceType: 'property_daily_necessities' as const, row }))),
  ]
  const properties = (((db as any).properties || []) as any[])
  const workTasks = (((db as any).workTasks || []) as any[])
  const cleaningTasks = (((db as any).cleaningTasks || []) as any[])
  const out: PropertyFollowupCandidate[] = []
  for (const { sourceType, row } of sourceRows) {
    if (!isActivePropertyFollowupSource({
      sourceType,
      status: row.status,
      reviewStatus: row.review_status,
      deletedAt: row.deleted_at,
    })) continue
    const sourceId = text(row.id)
    if (!sourceId) continue
    const property = properties.find((item) => text(item.id) === text(row.property_id) || lower(item.code) === lower(row.property_id || row.property_code)) || null
    const propertyId = text(property?.id || row.property_id)
    const existing = workTasks.find((item) => text(item.source_type) === sourceType && text(item.source_id) === sourceId) || null
    const hasCheckout = cleaningTasks.some((item) => lower(item.task_type) === 'checkout_clean'
      && dayOnly(item.task_date || item.date) === date
      && (text(item.property_id) === propertyId || lower(item.property_id) === lower(property?.code)))
    const sourceAssigneeId = sourceType === 'property_daily_necessities' ? '' : text(row.assignee_id)
    const existingAssigneeId = text(existing?.assignee_id)
    const assignmentState = resolvePropertyFollowupAssignment({
      sourceType,
      sourceAssigneeId,
      sourceStatus: row.status,
      workAssigneeId: existingAssigneeId,
      workProjectionExists: !!existing,
    })
    const scheduledDate = dayOnly(row.eta)
      || (assignmentState.assigneeId ? dayOnly(existing?.scheduled_date) : '')
      || (hasCheckout ? date : '')
    if (scheduledDate !== date) continue
    const assigneeId = assignmentState.assigneeId
    const taskKind = sourceType === 'property_maintenance'
      ? 'maintenance'
      : sourceType === 'property_deep_cleaning' ? 'deep_cleaning' : 'daily_necessities'
    const rawTitle = sourceType === 'property_daily_necessities'
      ? text(row.item_name) || '日用品更换'
      : text(row.work_no) || (sourceType === 'property_maintenance' ? '维修任务' : '深度清洁')
    const rawSummary = sourceType === 'property_daily_necessities'
      ? [text(row.note), Number(row.quantity || 0) > 0 ? `数量 ${Number(row.quantity)}` : ''].filter(Boolean).join('，')
      : text(sourceType === 'property_maintenance' ? row.details : (row.project_desc || row.details))
    const taskStatus = assignmentState.status
    const mapped = mapWorkTaskRowToBoardTask({
      id: propertyFollowupTaskId(sourceType, sourceId),
      task_kind: taskKind,
      source_type: sourceType,
      source_id: sourceId,
      property_id: propertyId || null,
      property_code: property?.code || row.property_code || null,
      property_region: property?.region || null,
      status: taskStatus,
      urgency: row.urgency || 'medium',
      title: rawTitle,
      summary: rawSummary || null,
      scheduled_date: scheduledDate,
      assignee_id: assigneeId,
      sort_index: existing?.sort_index ?? null,
    }, date)
    out.push({
      ...mapped,
      followup_submitted_at: originalFollowupTimestamp(row.submitted_at) ?? originalFollowupTimestamp(row.created_at),
      __work_title: rawTitle, __work_summary: rawSummary || null,
      ...(detailScopes.has(sourceType) ? { __preview: propertyFollowupPreview(sourceType, row) } : {}),
    })
  }
  // Keep insertion order for ties, and never treat an unknown time as today.
  const time = (task: PropertyFollowupCandidate) => task.followup_submitted_at ? Date.parse(task.followup_submitted_at) : Infinity
  return out.sort((a, b) => time(a) - time(b))
}

async function lockActivePropertyFollowupSources(
  executor: any,
  requested: Array<{ sourceType: PropertyFollowupSourceType; sourceId: string }>,
) {
  for (const sourceType of PROPERTY_FOLLOWUP_SOURCE_TYPES) {
    const sourceIds = Array.from(new Set(requested
      .filter((item) => item.sourceType === sourceType)
      .map((item) => item.sourceId))).sort((a, b) => a.localeCompare(b))
    if (!sourceIds.length) continue
    const tableName = sourceType === 'property_maintenance'
      ? 'property_maintenance'
      : sourceType === 'property_deep_cleaning'
        ? 'property_deep_cleaning'
        : 'property_daily_necessities'
    const reviewStatusColumn = sourceType === 'property_daily_necessities'
      ? 'NULL::text AS review_status'
      : 'review_status::text AS review_status'
    const result = await executor.query(
      `SELECT id::text AS id, status::text AS status, ${reviewStatusColumn}, deleted_at
         FROM ${tableName}
        WHERE id::text = ANY($1::text[])
        ORDER BY id::text
        FOR UPDATE`,
      [sourceIds],
    )
    const rowsById = new Map((result.rows || []).map((row: any) => [String(row.id), row]))
    const unavailable = sourceIds.some((sourceId) => {
      const row: any = rowsById.get(sourceId)
      return !row || !isActivePropertyFollowupSource({
        sourceType,
        status: row.status,
        reviewStatus: row.review_status,
        deletedAt: row.deleted_at,
      })
    })
    if (unavailable) throw new Error('property_followup_not_available')
  }
}

export async function materializePropertyFollowupAssignments(
  executor: any,
  date: string,
  assignments: Array<{ task_id: string }>,
  updatedBy: string,
) {
  const requested = assignments
    .map((assignment) => parsePropertyFollowupTaskId(assignment.task_id))
    .filter((item): item is NonNullable<ReturnType<typeof parsePropertyFollowupTaskId>> => !!item)
  if (!requested.length) return
  const requestedIds = new Set(requested.map((item) => propertyFollowupTaskId(item.sourceType, item.sourceId)))
  // Lock first, then rebuild candidates. The row lock keeps a concurrent
  // completed/closed/replaced transition from invalidating this save between
  // validation and materialization.
  await lockActivePropertyFollowupSources(executor, requested)
  const candidates = await loadPropertyFollowupCandidates(date, executor)
  const selected = candidates.filter((candidate) => requestedIds.has(candidate.task_id))
  if (selected.length !== requestedIds.size) throw new Error('property_followup_not_available')
  const rows = selected.map((candidate) => ({
    id: candidate.task_id,
    task_kind: candidate.task_kind,
    source_type: candidate.source_type,
    source_id: candidate.source_id,
    property_id: candidate.property_id,
    title: candidate.__work_title,
    summary: candidate.__work_summary,
    scheduled_date: candidate.scheduled_date || candidate.task_date,
    assignee_id: candidate.assignee_id,
    status: candidate.status,
    urgency: candidate.urgency || 'medium',
  }))
  await executor.query(
    `INSERT INTO work_tasks(
       id, task_kind, source_type, source_id, property_id, title, summary,
       scheduled_date, assignee_id, status, urgency, updated_by, created_at, updated_at
     )
     SELECT x.id, x.task_kind, x.source_type, x.source_id, x.property_id, x.title, x.summary,
            x.scheduled_date::date, x.assignee_id, x.status,
            CASE WHEN x.urgency IN ('low','medium','high','urgent') THEN x.urgency ELSE 'medium' END,
            $2, now(), now()
       FROM jsonb_to_recordset($1::jsonb) AS x(
         id text,
         task_kind text,
         source_type text,
         source_id text,
         property_id text,
         title text,
         summary text,
         scheduled_date text,
         assignee_id text,
         status text,
         urgency text
       )
     ON CONFLICT (source_type, source_id) DO NOTHING`,
    [JSON.stringify(rows), updatedBy || null],
  )
}

export async function applyTaskCenterMaintenanceAssignment(
  client: any,
  assignment: any,
  before: any,
  user: any,
): Promise<any | null> {
  const assignmentAction = String(assignment?.assignee_assignment_action || '').trim()
  if (!assignmentAction) return null
  if (!['assign', 'unassign'].includes(assignmentAction)) throw new Error('maintenance_transition_invalid')

  const sourceId = String(before?.source_id || '').trim()
  const sourceResult = await client.query('SELECT * FROM property_maintenance WHERE id::text=$1 FOR UPDATE', [sourceId])
  const sourceRow = sourceResult.rows?.[0] || null
  if (!sourceRow) throw new Error('maintenance_not_found')
  const sourceStatus = normalizeMaintenanceWorkflowStatus(sourceRow.status, sourceRow.review_status)
  if (!['pending_assignment', 'assigned', 'in_progress'].includes(sourceStatus)) {
    throw new Error('maintenance_transition_invalid')
  }

  const actorUserId = String(user?.sub || '').trim()
  const actorName = String(user?.username || '').trim() || null
  if (assignmentAction === 'unassign') {
    const previousAssigneeId = String(sourceRow.assignee_id || '').trim()
    if (!previousAssigneeId && sourceStatus === 'pending_assignment') return null
    if (!previousAssigneeId) throw new Error('maintenance_transition_invalid')
    const scheduledDate = dayOnly(sourceRow.eta) || dayOnly(before?.scheduled_date)
    if (!scheduledDate) throw new Error('property_followup_not_available')
    const updatedResult = await client.query(
      `UPDATE property_maintenance
          SET status='pending_assignment', assignee_id=NULL, assigned_at=NULL, assigned_by=NULL,
              started_at=NULL, eta=COALESCE(eta,$2::date), updated_at=now()
        WHERE id::text=$1
        RETURNING *`,
      [sourceId, scheduledDate],
    )
    const updated = updatedResult.rows?.[0] || null
    if (!updated) throw new Error('maintenance_not_found')
    await upsertMaintenanceWorkTask(client, 'internal', updated, { preserveUnassignedSchedule: true })
    await insertMaintenanceWorkflowEvent(client, {
      domain: 'internal',
      recordId: sourceId,
      eventType: 'unassigned',
      fromStatus: sourceStatus,
      toStatus: 'pending_assignment',
      actorUserId,
      actorName,
      reason: null,
      payload: { previous_assignee_id: previousAssigneeId, scheduled_date: scheduledDate, source: 'task_center' },
    })
  } else {
    const assigneeId = String(assignment.assignee_id || '').trim()
    if (!assigneeId) throw new Error('maintenance_assignee_required')
    const scheduledDate = assignment.scheduled_date == null ? null : dayOnly(assignment.scheduled_date)
    const updatedResult = await client.query(
      `UPDATE property_maintenance
          SET status='assigned', assignee_id=$2, assigned_at=now(), assigned_by=$3,
              eta=COALESCE($4::date, eta), updated_at=now()
        WHERE id::text=$1
        RETURNING *`,
      [sourceId, assigneeId, actorUserId || null, scheduledDate],
    )
    const updated = updatedResult.rows?.[0] || null
    if (!updated) throw new Error('maintenance_not_found')
    await upsertMaintenanceWorkTask(client, 'internal', updated)
    await insertMaintenanceWorkflowEvent(client, {
      domain: 'internal',
      recordId: sourceId,
      eventType: String(sourceRow.assignee_id || '').trim() && String(sourceRow.assignee_id || '').trim() !== assigneeId ? 'reassigned' : 'assigned',
      fromStatus: sourceStatus,
      toStatus: 'assigned',
      actorUserId,
      actorName,
      reason: null,
      payload: { assignee_id: assigneeId, source: 'task_center' },
    })
  }

  const projectionResult = await client.query(
    `SELECT * FROM work_tasks WHERE source_type='property_maintenance' AND source_id=$1 LIMIT 1`,
    [sourceId],
  )
  return projectionResult.rows?.[0] || null
}

export function applyMemoryTaskCenterMaintenanceAssignment(
  source: any,
  task: any,
  assignment: any,
  actorUserId: string,
): boolean {
  const assignmentAction = String(assignment?.assignee_assignment_action || '').trim()
  if (!assignmentAction) return false
  if (!['assign', 'unassign'].includes(assignmentAction)) throw new Error('maintenance_transition_invalid')
  const sourceStatus = normalizeMaintenanceWorkflowStatus(source?.status, source?.review_status)
  if (!['pending_assignment', 'assigned', 'in_progress'].includes(sourceStatus)) {
    throw new Error('maintenance_transition_invalid')
  }
  if (assignmentAction === 'unassign') {
    const previousAssigneeId = String(source?.assignee_id || '').trim()
    if (!previousAssigneeId && sourceStatus === 'pending_assignment') return false
    if (!previousAssigneeId) throw new Error('maintenance_transition_invalid')
    const scheduledDate = dayOnly(source?.eta) || dayOnly(task?.scheduled_date)
    if (!scheduledDate) throw new Error('property_followup_not_available')
    source.status = 'pending_assignment'
    source.assignee_id = null
    source.assigned_at = null
    source.assigned_by = null
    source.started_at = null
    source.eta = scheduledDate
    task.assignee_id = null
    task.status = 'todo'
    task.scheduled_date = scheduledDate
    return true
  }

  const assigneeId = String(assignment?.assignee_id || '').trim()
  if (!assigneeId) throw new Error('maintenance_assignee_required')
  source.status = 'assigned'
  source.assignee_id = assigneeId
  source.assigned_at = new Date().toISOString()
  source.assigned_by = actorUserId || null
  if (assignment.scheduled_date != null) source.eta = dayOnly(assignment.scheduled_date)
  task.assignee_id = assigneeId
  task.status = 'assigned'
  if (assignment.scheduled_date != null) task.scheduled_date = dayOnly(assignment.scheduled_date)
  return true
}

function legacyOfflineSourceId(taskId: unknown) {
  const value = String(taskId ?? '').trim()
  const prefix = 'cleaning_offline_tasks:'
  return value.startsWith(prefix) && value.length > prefix.length ? value.slice(prefix.length) : null
}

export async function materializeLegacyOfflineAssignments(
  executor: any,
  date: string,
  assignments: Array<{ task_id: string }>,
  updatedBy: string,
) {
  const requestedTaskIds = Array.from(new Set(assignments
    .map((assignment) => String(assignment.task_id || '').trim())
    .filter((taskId) => legacyOfflineSourceId(taskId))))
    .sort((a, b) => a.localeCompare(b))
  if (!requestedTaskIds.length) return
  if (!await hasCleaningOfflineTasksTable(executor)) throw new Error('offline_task_not_available')
  const sourceIds = requestedTaskIds.map((taskId) => legacyOfflineSourceId(taskId) as string)
  const sourceResult = await executor.query(
    `SELECT id::text AS id, status::text AS status, date::date AS scheduled_date
       FROM cleaning_offline_tasks
      WHERE id::text = ANY($1::text[])
      ORDER BY id::text
      FOR UPDATE`,
    [sourceIds],
  )
  const lockedSources = new Map((sourceResult.rows || []).map((row: any) => [String(row.id), row]))
  const assignmentsBySourceId = new Map(assignments
    .map((assignment) => [legacyOfflineSourceId(assignment.task_id), assignment] as const)
    .filter((item): item is [string, { task_id: string }] => !!item[0]))
  const invalidSource = sourceIds.some((sourceId) => {
    const source: any = lockedSources.get(sourceId)
    if (!source || dayOnly(source.scheduled_date) !== date) return true
    const status = lower(source.status)
    if (['cancelled', 'canceled', 'closed'].includes(status)) return true
    const assignment: any = assignmentsBySourceId.get(sourceId)
    return ['done', 'completed', 'ready'].includes(status)
      && !!String(assignment?.assignee_assignment_action || '').trim()
  })
  if (invalidSource) throw new Error('offline_task_not_available')
  const existingResult = await executor.query(
    'SELECT id::text AS id, source_type, source_id::text AS source_id FROM work_tasks WHERE id::text = ANY($1::text[])',
    [requestedTaskIds],
  )
  const existingIds = new Set<string>()
  for (const row of existingResult.rows || []) {
    const taskId = String(row.id)
    if (String(row.source_type || '') !== 'cleaning_offline_tasks'
      || String(row.source_id || '') !== legacyOfflineSourceId(taskId)) {
      throw new Error('offline_task_not_available')
    }
    existingIds.add(taskId)
  }
  const missingTaskIds = requestedTaskIds.filter((taskId) => !existingIds.has(taskId))
  if (!missingTaskIds.length) return
  const missingSourceIds = missingTaskIds.map((taskId) => legacyOfflineSourceId(taskId) as string)
  await executor.query(
    `INSERT INTO work_tasks(
       id, task_kind, source_type, source_id, property_id, title, summary,
       scheduled_date, assignee_id, status, updated_by, created_at, updated_at
     )
     SELECT 'cleaning_offline_tasks:' || t.id::text,
            'offline', 'cleaning_offline_tasks', t.id::text, t.property_id,
            COALESCE(t.title, ''), NULLIF(COALESCE(t.content, ''), ''), t.date::date,
            NULLIF(BTRIM(t.assignee_id::text), ''),
            CASE
              WHEN lower(COALESCE(t.status, 'todo')) IN ('done','completed','ready') THEN 'done'
              WHEN NULLIF(BTRIM(t.assignee_id::text), '') IS NOT NULL THEN 'assigned'
              ELSE 'todo'
            END,
            $2, COALESCE(t.created_at, t.updated_at, now()), COALESCE(t.updated_at, t.created_at, now())
       FROM cleaning_offline_tasks t
      WHERE t.id::text = ANY($1::text[])
     ON CONFLICT (source_type, source_id) DO NOTHING`,
    [missingSourceIds, updatedBy || null],
  )
}

async function hasCleaningOfflineTasksTable(executor: any = pgPool) {
  if (!hasPg || !executor) return false
  const result = await executor.query(`SELECT to_regclass('public.cleaning_offline_tasks') AS table_name`)
  return !!result?.rows?.[0]?.table_name
}

async function hasTaskCenterTable(tableName: 'task_center_task_flags' | 'task_center_board_items' | 'task_center_board_rows') {
  if (!hasPg || !pgPool) return false
  const result = await pgPool.query('SELECT to_regclass($1) AS table_name', [`public.${tableName}`])
  return !!result?.rows?.[0]?.table_name
}

export async function lockAndValidateTaskCenterAssignmentUsers(
  executor: any,
  assignedUserIds: string[],
  maintenanceAssignedUserIds: string[],
  deepCleaningAssignedUserIds: string[] = [],
) {
  const staffIds = Array.from(new Set([...assignedUserIds, ...maintenanceAssignedUserIds, ...deepCleaningAssignedUserIds]
    .map((value) => String(value || '').trim())
    .filter(Boolean)))
    .sort((a, b) => a.localeCompare(b))
  if (!staffIds.length) return
  const userResult = await executor.query(
    `SELECT id::text AS id, role
       FROM users
      WHERE id::text = ANY($1::text[])
      ORDER BY id::text
      FOR UPDATE`,
    [staffIds],
  )
  const roleResult = await executor.query(
    `SELECT user_id::text AS user_id, role_name
       FROM user_roles
      WHERE user_id::text = ANY($1::text[])
      ORDER BY user_id::text, role_name
      FOR SHARE`,
    [staffIds],
  )
  const roleNamesById = new Map<string, string[]>()
  for (const row of userResult.rows || []) {
    roleNamesById.set(String(row.id), [String(row.role || '')])
  }
  for (const row of roleResult.rows || []) {
    const id = String(row.user_id)
    const roles = roleNamesById.get(id)
    if (roles) roles.push(String(row.role_name || ''))
  }
  if (maintenanceAssignedUserIds.some((id) => !roleNamesById.has(String(id)))) {
    throw new Error('maintenance_assignee_not_found')
  }
  if (deepCleaningAssignedUserIds.some(id => !roleNamesById.has(String(id)) || !isDeepCleaningExecutorEligibleRoleNames(roleNamesById.get(String(id)) || []))) throw new Error('task_assignee_invalid')
  if (assignedUserIds.some((id) => !isTaskExecutorEligibleRoleNames(roleNamesById.get(String(id)) || []))) {
    throw new Error('task_assignee_invalid')
  }
}

async function ensureTaskCenterTables() {
  if (!hasPg || !pgPool) return
  await pgPool.query(`CREATE TABLE IF NOT EXISTS task_center_task_flags (
    task_date date NOT NULL,
    task_source text NOT NULL,
    task_id text NOT NULL,
    temporarily_skipped boolean NOT NULL DEFAULT false,
    skip_reason text,
    bucket text,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (task_date, task_source, task_id)
  );`)
  await pgPool.query(`CREATE TABLE IF NOT EXISTS task_center_board_items (
    task_date date NOT NULL,
    board_mode text NOT NULL,
    task_source text NOT NULL,
    task_id text NOT NULL,
    row_key text NOT NULL,
    lane_key text NOT NULL,
    item_order integer NOT NULL DEFAULT 0,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (task_date, board_mode, task_source, task_id)
  );`)
  await pgPool.query(`CREATE TABLE IF NOT EXISTS task_center_board_rows (
    task_date date NOT NULL,
    board_mode text NOT NULL,
    row_key text NOT NULL,
    row_type text NOT NULL,
    row_title text NOT NULL,
    row_order integer NOT NULL DEFAULT 0,
    assignments jsonb NOT NULL DEFAULT '{}'::jsonb,
    lane_order jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (task_date, board_mode, row_key)
  );`)
}

function canConfigureInspection(task: { task_type?: string | null; deferred_inspection_view?: boolean }) {
  if (task.deferred_inspection_view) return false
  const tt = lower(task.task_type)
  return tt === 'checkout_clean' || tt === 'turnover'
}

function isStayoverTask(task: { task_type?: string | null; task_kind?: string | null; title?: string | null }) {
  const taskType = lower(task.task_type || task.task_kind)
  const label = text(task.title)
  return taskType === 'stayover_clean' || label.includes('入住中清洁') || label.toLowerCase().includes('stayover')
}

function isCheckinOnlyTask(task: { task_type?: string | null; task_kind?: string | null; title?: string | null; task_ids?: string[] }) {
  if ((task.task_ids || []).length > 1) return false
  if (isStayoverTask(task)) return false
  const taskType = lower(task.task_type || task.task_kind)
  const label = text(task.title)
  return taskType === 'checkin_clean' || (label.includes('入住') && !label.includes('退房'))
}

function requiresCleanerAssignment(task: { task_type?: string | null; task_kind?: string | null; title?: string | null; task_ids?: string[] }) {
  return !isCheckinOnlyTask(task)
}

function inspectionModeOf(task: any) {
  return effectiveInspectionMode(task)
}

export function isTaskCenterPendingInspection(task: Pick<BoardTask,
  'task_source'
  | 'task_kind'
  | 'task_ids'
  | 'title'
  | 'status'
  | 'temporarily_skipped'
  | 'deferred_inspection_view'
  | 'inspection_mode'
  | 'inspection_scope'
  | 'assignee_id'
  | 'cleaner_id'
  | 'inspector_id'
>) {
  if (task.task_source !== 'cleaning') return false
  if (task.temporarily_skipped || task.deferred_inspection_view) return false
  if (isCompletedBoardStatus(task.status)) return false
  const mode = inspectionModeOf(task)
  if (mode === 'pending_decision') return true
  if (mode !== 'same_day' && mode !== 'deferred') return false
  const assignedInspectorId = isCheckinOnlyTask(task)
    ? task.assignee_id || task.inspector_id || task.cleaner_id
    : task.inspector_id
  return !text(assignedInspectorId)
}

function summaryText(task: any): { title: string; detail: string } {
  const region = text(task.property_region)
  const code = text(task.property_code) || text(task.property_id) || '-'
  const checkoutT = text(task.summary_checkout_time) || DEFAULT_SUMMARY_CHECKOUT_TIME
  const checkinT = text(task.summary_checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME
  const type = lower(task.task_type)
  const title = region ? `${region} ${code}` : code
  if (type === 'turnover') return { title, detail: `${checkoutT}退房 ${checkinT}入住` }
  if (type === 'checkout_clean') return { title, detail: `${checkoutT}退房` }
  if (type === 'checkin_clean') return { title, detail: `${checkinT}入住` }
  if (type === 'stayover_clean') return { title, detail: '入住中清洁' }
  return { title, detail: text(task.title) }
}

function inspectionSummaryText(task: any): { title: string; detail: string } {
  const region = text(task.property_region)
  const code = text(task.property_code) || text(task.property_id) || '-'
  const title = region ? `${region} ${code}` : code
  return { title, detail: '待检查' }
}

function mergedStatus(statuses: string[]) {
  const ss = statuses.map((s) => text(s) || 'pending')
  if (ss.length && ss.every((x) => x === 'cancelled')) return 'cancelled'
  if (ss.includes('pending')) return 'pending'
  if (ss.includes('assigned')) return 'assigned'
  if (ss.includes('in_progress')) return 'in_progress'
  if (ss.includes('keys_hung')) return 'keys_hung'
  if (ss.includes('completed')) return 'completed'
  if (ss.length) return ss[0]
  return 'pending'
}

function mergeCleaningTasks(list: BoardTask[]): BoardTask[] {
  const byProp = new Map<string, BoardTask[]>()
  for (const task of list) {
    const pid = text(task.property_id)
    const groupDate = task.deferred_inspection_view ? text(task.inspection_due_date) || task.task_date : task.task_date
    const deferredMergeKey = task.deferred_inspection_merged
      ? `${text(task.deferred_inspection_task_id)}:${text(task.deferred_inspection_checkin_task_id)}`
      : ''
    const groupKey = deferredMergeKey
      ? `${pid}|deferred-checkin:${deferredMergeKey}`
      : `${pid}|${task.deferred_inspection_view ? 'deferred' : 'normal'}:${groupDate || 'unknown'}`
    const arr = byProp.get(groupKey) || []
    arr.push(task)
    byProp.set(groupKey, arr)
  }
  const out: BoardTask[] = []
  const preferOrderLinked = (xs: BoardTask[]) => {
    const withOrder = xs.filter((x) => text(x.order_id))
    return withOrder.length ? withOrder : xs
  }
  const minPositiveSortIndex = (xs: Array<number | null | undefined>) => {
    const values = xs
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)
    return values.length ? Math.min(...values) : null
  }
  const checkinExecutionSortIndex = (task: BoardTask) => minPositiveSortIndex([task.sort_index_inspector, task.sort_index_cleaner])
  for (const items of byProp.values()) {
    const deferredDisplayMerge = items.find((task) => task.deferred_inspection_merged === true)
    if (deferredDisplayMerge) {
      const deferredTaskId = text(deferredDisplayMerge.deferred_inspection_task_id)
      const checkinTaskId = text(deferredDisplayMerge.deferred_inspection_checkin_task_id)
      const deferred = items.find((task) => task.deferred_inspection_view === true && task.task_ids.includes(deferredTaskId)) || null
      const checkin = items.find((task) => lower(task.task_kind) === 'checkin_clean' && task.task_ids.includes(checkinTaskId)) || null
      if (deferred && checkin && deferredTaskId && checkinTaskId) {
        const activeSourceIds = Array.from(new Set([
          ...(deferred.active_source_ids?.length ? deferred.active_source_ids : deferred.task_ids),
          ...(checkin.active_source_ids?.length ? checkin.active_source_ids : checkin.task_ids),
        ].filter(Boolean)))
        const supersededSourceIds = Array.from(new Set([
          ...(deferred.superseded_source_ids || []),
          ...(checkin.superseded_source_ids || []),
        ].filter(Boolean)))
        const checkinExecutorId = text(checkin.inspector_id || checkin.assignee_id) || null
        const checkinStatus = isAutoAssignableCleaningStatus(checkin.status)
          ? autoCleaningAssignmentStatus({
              task_type: 'checkin_clean',
              inspection_scope: checkin.inspection_scope,
              assignee_id: checkinExecutorId,
              inspector_id: checkin.inspector_id,
            })
          : checkin.status
        const effectiveDate = text(checkin.deferred_inspection_effective_date || checkin.task_date)
        const originalCheckoutDate = text(deferred.deferred_inspection_original_checkout_date || deferred.checkout_task_date)
        const mergedTurnoverDisplay = buildCleaningTurnoverDisplay({
          propertyId: checkin.property_id,
          taskDate: effectiveDate,
          checkoutTask: { ...deferred, taskId: deferredTaskId, taskType: 'checkout_clean', orderId: deferred.order_id },
          checkinTask: { ...checkin, taskId: checkinTaskId, taskType: 'checkin_clean', orderId: checkin.order_id },
          activeRows: [
            { ...deferred, taskId: deferredTaskId, taskType: 'checkout_clean', orderId: deferred.order_id },
            { ...checkin, taskId: checkinTaskId, taskType: 'checkin_clean', orderId: checkin.order_id },
          ],
          supersededRows: [...(deferred.__superseded_sources || []), ...(checkin.__superseded_sources || [])],
        })
        const checkinGuestRequest = text(checkin.guest_special_request) || null
        const checkinPriorityTurnoverDisplay = {
          ...mergedTurnoverDisplay,
          guest_request_checkin: checkinGuestRequest,
          guest_request_summary: checkinGuestRequest,
        }
        out.push({
          ...checkin,
          item_key: `cleaning:deferred-checkin:${deferredTaskId}:${checkinTaskId}`,
          task_id: `deferred-checkin:${deferredTaskId}:${checkinTaskId}`,
          task_ids: activeSourceIds,
          active_source_ids: activeSourceIds,
          superseded_source_ids: supersededSourceIds,
          all_related_source_ids: Array.from(new Set([...activeSourceIds, ...supersededSourceIds])),
          source_id: checkinTaskId,
          task_kind: 'checkin_clean',
          task_date: effectiveDate,
          detail: `${text(checkin.summary_checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME}入住`,
          status: checkinStatus,
          assignee_id: checkinExecutorId,
          cleaner_id: text(deferred.cleaner_id || deferred.assignee_id) || null,
          inspector_id: text(checkin.inspector_id) || null,
          sort_index: checkinExecutionSortIndex(checkin),
          sort_index_cleaner: deferred.sort_index_cleaner ?? null,
          sort_index_inspector: checkin.sort_index_inspector ?? checkin.sort_index_cleaner ?? null,
          order_id: checkin.order_id || null,
          order_id_checkout: deferred.order_id_checkout || deferred.order_id || null,
          order_id_checkin: checkin.order_id_checkin || checkin.order_id || null,
          guest_ready_checkin_task_id: checkinTaskId,
          inspection_mode: checkin.inspection_mode,
          inspection_scope: checkin.inspection_scope,
          inspection_due_date: null,
          inspection_action_task_id: checkinTaskId,
          deferred_inspection_merged: true,
          deferred_inspection_task_id: deferredTaskId,
          deferred_inspection_checkin_task_id: checkinTaskId,
          deferred_inspection_original_checkout_date: originalCheckoutDate || null,
          deferred_inspection_effective_date: effectiveDate || null,
          deferred_inspection_current_day_checkout: false,
          deferred_inspection_view: false,
          can_configure_inspection: true,
          checkout_task_date: originalCheckoutDate || null,
          checkout_task_dates: originalCheckoutDate ? [originalCheckoutDate] : [],
          guest_special_request: checkinGuestRequest,
          guest_request_checkin: checkinGuestRequest,
          guest_request_summary: checkinGuestRequest,
          summary_checkout_time: null,
          summary_checkin_time: checkin.summary_checkin_time,
          turnover_display: checkinPriorityTurnoverDisplay,
          deferred_checkin_conflict: false,
          conflict_checkin_task_id: null,
          conflict_checkin_task_date: null,
          conflict_checkin_time: null,
        })
        continue
      }
    }
    const deferreds = items.filter((x) => x.deferred_inspection_view === true)
    if (deferreds.length) {
      const first = deferreds[0]
      const ids = Array.from(new Set(deferreds.flatMap((x) => x.task_ids).filter(Boolean)))
      const activeSourceIds = Array.from(new Set(deferreds.flatMap((x) => x.active_source_ids?.length ? x.active_source_ids : x.task_ids).filter(Boolean)))
      const supersededSourceIds = Array.from(new Set(deferreds.flatMap((x) => x.superseded_source_ids || []).filter(Boolean)))
      const allRelatedSourceIds = Array.from(new Set([
        ...activeSourceIds,
        ...supersededSourceIds,
        ...deferreds.flatMap((x) => x.all_related_source_ids || []),
      ].filter(Boolean)))
      const checkoutTaskDates = uniqTextList(deferreds.flatMap((x) => x.checkout_task_dates?.length ? x.checkout_task_dates : [x.checkout_task_date]).filter(Boolean))
      const cleanerId = deferreds.every((x) => text(x.cleaner_id || x.assignee_id) === text(first.cleaner_id || first.assignee_id))
        ? (text(first.cleaner_id || first.assignee_id) || null)
        : null
      const assigneeId = deferreds.every((x) => text(x.assignee_id) === text(first.assignee_id))
        ? (text(first.assignee_id) || cleanerId)
        : cleanerId
      const inspectorId = deferreds.every((x) => text(x.inspector_id) === text(first.inspector_id))
        ? (text(first.inspector_id) || null)
        : null
      const deferredCheckinConflict = deferreds.find((task) => task.deferred_checkin_conflict)
      out.push({
        ...first,
        item_key: `cleaning:deferred:${ids.join(',')}`,
        task_id: `deferred:${ids.join(',')}`,
        task_ids: activeSourceIds.length ? activeSourceIds : ids,
        active_source_ids: activeSourceIds.length ? activeSourceIds : ids,
        superseded_source_ids: supersededSourceIds,
        all_related_source_ids: allRelatedSourceIds.length ? allRelatedSourceIds : ids,
        task_kind: 'deferred_inspection',
        title: first.title,
        detail: '待检查',
        status: mergedStatus(deferreds.map((x) => x.status)),
        checked_out_at: deferreds.find((x) => text(x.checked_out_at))?.checked_out_at || null,
        assignee_id: assigneeId,
        cleaner_id: cleanerId,
        inspector_id: inspectorId,
        sort_index: minPositiveSortIndex([...deferreds.map((x) => x.sort_index_inspector), ...deferreds.map((x) => x.sort_index_cleaner)]),
        sort_index_cleaner: minPositiveSortIndex(deferreds.map((x) => x.sort_index_cleaner)),
        sort_index_inspector: minPositiveSortIndex(deferreds.map((x) => x.sort_index_inspector)),
        checkin_sync_status: null,
        auto_sync_enabled: deferreds.every((x) => x.auto_sync_enabled !== false),
        has_key_photo: deferreds.some((x) => !!x.has_key_photo),
        key_photo_uploaded_at: deferreds.find((x) => text(x.key_photo_uploaded_at))?.key_photo_uploaded_at || null,
        summary_checkout_time: null,
        summary_checkin_time: null,
        checkout_task_date: checkoutTaskDates[0] || null,
        checkout_task_dates: checkoutTaskDates,
        deferred_checkin_conflict: !!deferredCheckinConflict,
        conflict_checkin_task_id: deferredCheckinConflict?.conflict_checkin_task_id || null,
        conflict_checkin_task_date: deferredCheckinConflict?.conflict_checkin_task_date || null,
        conflict_checkin_time: deferredCheckinConflict?.conflict_checkin_time || null,
        deferred_inspection_view: true,
        can_configure_inspection: false,
      })
      continue
    }
    const stayovers = items.filter((x) => lower(x.task_kind) === 'stayover_clean')
    const checkins = preferOrderLinked(items.filter((x) => lower(x.task_kind) === 'checkin_clean'))
    const checkouts = preferOrderLinked(items.filter((x) => lower(x.task_kind) === 'checkout_clean'))
    if (checkins.length && checkouts.length) {
      const all = [...checkins, ...checkouts]
      const ids = all.flatMap((x) => x.task_ids).filter(Boolean)
      const first = all[0]
      const turnoverPlan = mergeTurnoverTaskPlan(all.map((task) => ({
        task_type: task.task_kind,
        cleaner_id: task.cleaner_id,
        assignee_id: task.assignee_id,
        inspector_id: task.inspector_id,
        status: task.status,
        inspection_mode: task.inspection_mode,
        inspection_scope: task.inspection_scope,
        inspection_due_date: task.inspection_due_date,
      })))
      const autoSync = all.every((x) => x.auto_sync_enabled !== false)
      const checkout = checkouts[0]
      const checkin = checkins[0]
      const activeSourceIds = Array.from(new Set(all.flatMap((task) => task.active_source_ids?.length ? task.active_source_ids : task.task_ids).filter(Boolean)))
      const supersededSourceIds = Array.from(new Set(all.flatMap((task) => task.superseded_source_ids || []).filter(Boolean)))
      const allRelatedSourceIds = Array.from(new Set([
        ...activeSourceIds,
        ...supersededSourceIds,
        ...all.flatMap((task) => task.all_related_source_ids || []),
      ].filter(Boolean)))
      const turnoverDisplay = buildCleaningTurnoverDisplay({
        propertyId: first.property_id,
        taskDate: first.task_date,
        checkoutTask: { ...checkout, taskId: checkout.task_ids[0], taskType: checkout.task_kind, orderId: checkout.order_id },
        checkinTask: { ...checkin, taskId: checkin.task_ids[0], taskType: checkin.task_kind, orderId: checkin.order_id },
        activeRows: all.map((task) => ({ ...task, taskId: task.task_ids[0], taskType: task.task_kind, orderId: task.order_id })),
        supersededRows: all.flatMap((task) => task.__superseded_sources || []),
      })
      const mergedSummary = summaryText({
        property_region: first.property_region,
        property_code: first.property_code,
        property_id: first.property_id,
        task_type: 'turnover',
        title: '退房 入住',
        summary_checkout_time: turnoverDisplay.checkout_time || checkout.summary_checkout_time || DEFAULT_SUMMARY_CHECKOUT_TIME,
        summary_checkin_time: turnoverDisplay.checkin_time || checkin.summary_checkin_time || DEFAULT_SUMMARY_CHECKIN_TIME,
      })
      const mergedNights = turnoverDisplay.remaining_nights ?? checkin.nights ?? checkout.nights ?? first.nights ?? null
      const nightsText = mergedNights != null && Number(mergedNights) > 0 ? `住${Number(mergedNights)}晚` : ''
      out.push({
        ...first,
        item_key: `cleaning:${ids.join(',')}`,
        task_id: ids.join(','),
        task_ids: activeSourceIds,
        active_source_ids: activeSourceIds,
        superseded_source_ids: supersededSourceIds,
        all_related_source_ids: allRelatedSourceIds,
        task_kind: 'turnover',
        title: mergedSummary.title,
        detail: [mergedSummary.detail, nightsText].filter(Boolean).join('，'),
        status: turnoverPlan.status,
        checked_out_at: all.find((x) => text(x.checked_out_at))?.checked_out_at || null,
        assignee_id: turnoverPlan.assigneeId,
        cleaner_id: turnoverPlan.cleanerId,
        inspector_id: turnoverPlan.inspectorId,
        sort_index: null,
        sort_index_cleaner: minPositiveSortIndex(all.map((x) => x.sort_index_cleaner)),
        sort_index_inspector: minPositiveSortIndex(all.map((x) => x.sort_index_inspector)),
        checkin_sync_status: checkin.checkin_sync_status || null,
        order_id: null,
        order_id_checkout: turnoverDisplay.checkout_order_id,
        order_id_checkin: turnoverDisplay.checkin_order_id,
        guest_ready_checkin_task_id: checkin.task_ids[0] || checkin.source_id || null,
        auto_sync_enabled: autoSync,
        has_key_photo: all.some((x) => !!x.has_key_photo),
        key_photo_uploaded_at: all.find((x) => text(x.key_photo_uploaded_at))?.key_photo_uploaded_at || null,
        inspection_mode: turnoverPlan.inspectionMode,
        inspection_scope: turnoverPlan.inspectionScope,
        inspection_due_date: turnoverPlan.inspectionDueDate,
        old_code: turnoverDisplay.old_code,
        new_code: turnoverDisplay.new_code,
        password_authority: {
          old_code_status: turnoverDisplay.old_code_authority_status || 'needs_review',
          new_code_status: turnoverDisplay.new_code_authority_status || 'needs_review',
          old_code_source_task_id: turnoverDisplay.old_code_source_task_id || null,
          old_code_source_order_id: turnoverDisplay.old_code_source_order_id || null,
          old_code_source_field: turnoverDisplay.old_code_source_field || null,
        },
        guest_special_request: turnoverDisplay.guest_request_summary,
        guest_request_checkout: turnoverDisplay.guest_request_checkout,
        guest_request_checkin: turnoverDisplay.guest_request_checkin,
        guest_request_summary: turnoverDisplay.guest_request_summary,
        keys_required: Math.max(turnoverDisplay.keys_required_checkout || 0, turnoverDisplay.keys_required_checkin || 0, 1),
        keys_required_checkout: turnoverDisplay.keys_required_checkout,
        keys_required_checkin: turnoverDisplay.keys_required_checkin,
        nights: turnoverDisplay.remaining_nights,
        summary_checkout_time: turnoverDisplay.checkout_time || checkout.summary_checkout_time || null,
        summary_checkin_time: turnoverDisplay.checkin_time || checkin.summary_checkin_time || null,
        is_late_checkout: turnoverDisplay.is_late_checkout,
        is_early_checkin: turnoverDisplay.is_early_checkin,
        is_late_checkin: turnoverDisplay.is_late_checkin,
        display_conflicts: turnoverDisplay.conflicts,
        turnover_display: turnoverDisplay,
        can_configure_inspection: true,
        property_ready_for_guest_notification: all.some((task) => lower(task.status) === 'ready' || task.property_ready_for_guest_notification === true),
      })
      const rest = items.filter((x) => lower(x.task_kind) !== 'checkin_clean' && lower(x.task_kind) !== 'checkout_clean')
      out.push(...rest.map((task) => lower(task.task_kind) === 'checkin_clean' ? { ...task, sort_index: checkinExecutionSortIndex(task) } : task))
    } else {
      if (stayovers.length) out.push(...stayovers)
      const rest = items.filter((x) => !stayovers.includes(x))
      out.push(...rest.map((task) => lower(task.task_kind) === 'checkin_clean' ? { ...task, sort_index: checkinExecutionSortIndex(task) } : task))
    }
  }
  out.sort((a, b) =>
    propertyRegionKey(a.property_region).localeCompare(propertyRegionKey(b.property_region)) ||
    text(a.property_code).localeCompare(text(b.property_code)) ||
    text(a.title).localeCompare(text(b.title)) ||
    text(a.task_id).localeCompare(text(b.task_id)),
  )
  return out
}

function taskDateInScope(taskDate: string | null, date: string, includeOverdue: boolean, includeFuture: boolean) {
  if (!taskDate) return false
  if (taskDate === date) return true
  if (includeOverdue && taskDate < date) return true
  if (includeFuture && taskDate > date) return true
  return false
}

async function loadCleaningTasks(date: string, includeOverdue: boolean, includeFuture: boolean): Promise<BoardTask[]> {
  if (hasPg && pgPool) {
    const dateScopes = [`((COALESCE(t.task_date, t.date)::date) = ($1::date))`]
    if (includeOverdue) dateScopes.push(`((COALESCE(t.task_date, t.date)::date) < ($1::date))`)
    if (includeFuture) dateScopes.push(`((COALESCE(t.task_date, t.date)::date) > ($1::date))`)
    const inspectionDueScopes = [`(t.inspection_due_date IS NOT NULL AND (t.inspection_due_date::date) <= ($1::date))`]
    if (includeFuture) inspectionDueScopes.push(`(t.inspection_due_date IS NOT NULL AND (t.inspection_due_date::date) > ($1::date))`)
    const r = await pgPool.query(
      `SELECT
         t.id,
         t.order_id,
         COALESCE(p_id.id::text, p_code.id::text, t.property_id::text) AS property_id,
         COALESCE(p_id.code::text, p_code.code::text) AS property_code,
         COALESCE(p_id.region::text, p_code.region::text) AS property_region,
         COALESCE(NULLIF(t.task_type, ''), NULLIF(t.type, '')) AS task_type,
         COALESCE(t.task_date, t.date)::text AS task_date,
         t.status,
         t.checked_out_at,
         t.assignee_id,
         t.cleaner_id,
         t.inspector_id,
         t.sort_index_cleaner,
         t.sort_index_inspector,
         t.inspection_mode,
         t.inspection_scope,
         t.inspection_due_date::text AS inspection_due_date,
         t.inspection_replaced_by_checkin_task_id::text AS inspection_replaced_by_checkin_task_id,
         t.linked_checkout_task_id::text AS linked_checkout_task_id,
         (checkin_conflict.id IS NOT NULL) AS deferred_checkin_conflict,
         checkin_conflict.id::text AS conflict_checkin_task_id,
         checkin_conflict.task_date::text AS conflict_checkin_task_date,
         checkin_conflict.checkin_time AS conflict_checkin_time,
         t.scheduled_at,
         t.key_photo_uploaded_at,
         key_media.task_id IS NOT NULL AS has_key_photo,
         t.checkout_time,
         t.checkin_time,
         t.nights_override,
         t.keys_required,
         t.guest_special_request,
         t.source,
         t.auto_sync_enabled,
         t.old_code,
         t.new_code,
         t.old_code_authority_status,
         t.new_code_authority_status,
         t.old_code_source_task_id,
         t.old_code_source_order_id,
         t.old_code_source_field,
         (o.confirmation_code::text) AS order_code,
         o.status::text AS order_status,
         o.checkin::text AS order_checkin,
         o.checkout::text AS order_checkout,
         o.note::text AS order_note,
         COALESCE(o.keys_required, t.keys_required, 1) AS order_keys_required,
         COALESCE(t.nights_override, o.nights) AS nights
       FROM cleaning_tasks t
       LEFT JOIN orders o ON (o.id::text) = (t.order_id::text)
       LEFT JOIN (
         SELECT DISTINCT task_id::text AS task_id
         FROM cleaning_task_media
         WHERE type = 'key_photo'
       ) key_media ON key_media.task_id = t.id::text
       LEFT JOIN properties p_id ON (p_id.id::text) = (t.property_id::text)
       LEFT JOIN properties p_code ON upper(p_code.code) = upper(t.property_id::text)
       LEFT JOIN LATERAL (
         SELECT ci.id, COALESCE(ci.task_date, ci.date)::text AS task_date, NULLIF(TRIM(ci.checkin_time), '') AS checkin_time
         FROM cleaning_tasks ci
         LEFT JOIN properties ci_property_by_id ON ci_property_by_id.id::text = ci.property_id::text
         LEFT JOIN properties ci_property_by_code ON upper(ci_property_by_code.code) = upper(ci.property_id::text)
         LEFT JOIN orders ci_order ON ci_order.id::text = ci.order_id::text
         WHERE lower(COALESCE(t.inspection_mode, '')) = 'deferred'
           AND t.inspection_due_date IS NOT NULL
           AND lower(COALESCE(t.status, '')) NOT IN ('inspected', 'done', 'completed', 'ready', 'keys_hung', 'cancelled', 'canceled')
           AND lower(COALESCE(ci.task_type, ci.type, '')) = 'checkin_clean'
           AND ci.id::text <> t.id::text
           AND COALESCE(ci.task_date, ci.date)::date >= COALESCE(t.task_date, t.date)::date
           AND COALESCE(ci.task_date, ci.date)::date <= t.inspection_due_date::date
           AND ${activeCleaningTaskWhereSql('ci')}
           AND ${validCleaningTaskOrderWhereSql('ci', 'ci_order')}
           AND COALESCE(ci_property_by_id.id::text, ci_property_by_code.id::text, ci.property_id::text)
               = COALESCE(p_id.id::text, p_code.id::text, t.property_id::text)
         ORDER BY COALESCE(ci.task_date, ci.date) ASC, ci.checkin_time ASC NULLS LAST, ci.id
         LIMIT 1
       ) checkin_conflict ON true
       WHERE (
           ${dateScopes.join('\n           OR ')}
           OR ${inspectionDueScopes.join('\n           OR ')}
         )
         AND ${activeCleaningTaskWhereSql('t')}
         AND ${validCleaningTaskOrderWhereSql('t', 'o')}
       ORDER BY COALESCE(t.task_date, t.date) ASC, COALESCE(p_id.code, p_code.code) NULLS LAST, t.id`,
      [date],
    )
    const tasks: BoardTask[] = []
    const rawRows = r?.rows || []
    const deferredInspectionArrangements = buildDeferredInspectionCheckinArrangements(rawRows)
    const deferredInspectionArrangementsByTaskId = indexDeferredInspectionCheckinArrangements(deferredInspectionArrangements)
    const activeTaskIds = Array.from(new Set(rawRows.map((row: any) => String(row?.id || '').trim()).filter(Boolean)))
    const supersededByReplacementId = new Map<string, any[]>()
    if (activeTaskIds.length) {
      const sr = await pgPool.query(
        `SELECT
           id::text AS id,
           superseded_by::text AS superseded_by,
           property_id::text AS property_id,
           COALESCE(NULLIF(task_type, ''), NULLIF(type, '')) AS task_type,
           COALESCE(task_date, date)::text AS task_date,
           checkout_time,
           checkin_time,
           keys_required,
           nights_override,
           guest_special_request,
           old_code,
          new_code,
          old_code_authority_status,
          new_code_authority_status,
          old_code_source_task_id,
          old_code_source_order_id,
          old_code_source_field
         FROM cleaning_tasks
         WHERE execution_state = 'superseded'
           AND superseded_by::text = ANY($1::text[])
         ORDER BY superseded_at DESC NULLS LAST, updated_at DESC NULLS LAST, id`,
        [activeTaskIds],
      )
      for (const row of sr?.rows || []) {
        const replacementId = text(row.superseded_by)
        if (!replacementId) continue
        const list = supersededByReplacementId.get(replacementId) || []
        list.push(row)
        supersededByReplacementId.set(replacementId, list)
      }
    }
    for (const row of rawRows) {
      const d = text(row.task_date).slice(0, 10)
      const rawType = text(row.task_type) || 'cleaning_task'
      const sourceId = String(row.id)
      const supersededSources = supersededByReplacementId.get(sourceId) || []
      const supersededSourceIds = supersededSources.map((x: any) => text(x.id)).filter(Boolean)
      const sourceIds = [sourceId]
      const inspectionMode = effectiveInspectionMode(row)
      const inspectionDueDate = dayOnly(row.inspection_due_date)
      const displayMergeArrangement = (deferredInspectionArrangementsByTaskId.get(sourceId) || [])
        .find((arrangement) => arrangement.display_merge_eligible)
        || null
      const label =
        rawType === 'checkout_clean' ? '退房' :
        rawType === 'checkin_clean' ? '入住' :
        rawType === 'stayover_clean' ? '入住中清洁' :
        rawType
      const projectionDate = deferredProjectionDate({
        inspectionMode,
        inspectionDueDate,
        dateFrom: date,
        dateTo: includeFuture ? '9999-12-31' : date,
        status: row.status,
      })
      if (taskDateInScope(d, date, includeOverdue, includeFuture)) {
        const sum = summaryText({
          property_region: row.property_region,
          property_code: row.property_code,
          property_id: row.property_id,
          task_type: rawType,
          title: label,
          summary_checkout_time: text(row.checkout_time) || DEFAULT_SUMMARY_CHECKOUT_TIME,
          summary_checkin_time: text(row.checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME,
        })
        tasks.push({
          item_key: `cleaning:${String(row.id)}`,
          task_source: 'cleaning',
          task_id: String(row.id),
          task_ids: sourceIds,
          source_type: 'cleaning_tasks',
          source_id: sourceId,
          active_source_ids: sourceIds,
          superseded_source_ids: supersededSourceIds,
          all_related_source_ids: Array.from(new Set([...sourceIds, ...supersededSourceIds])),
          __superseded_sources: supersededSources,
          task_kind: rawType,
          property_id: row.property_id ? String(row.property_id) : null,
          property_code: row.property_code ? String(row.property_code) : null,
          property_region: row.property_region ? String(row.property_region) : null,
          status: text(row.status) || 'pending',
          checked_out_at: row.checked_out_at ? String(row.checked_out_at) : null,
          title: sum.title,
          detail: sum.detail || label,
          task_date: d,
          assignee_id: row.assignee_id ? String(row.assignee_id) : null,
          cleaner_id: row.cleaner_id ? String(row.cleaner_id) : (row.assignee_id ? String(row.assignee_id) : null),
          inspector_id: row.inspector_id ? String(row.inspector_id) : null,
          sort_index_cleaner: row.sort_index_cleaner == null ? null : Number(row.sort_index_cleaner),
          sort_index_inspector: row.sort_index_inspector == null ? null : Number(row.sort_index_inspector),
          order_id: row.order_id ? String(row.order_id) : null,
          order_code: row.order_code ? String(row.order_code) : null,
          checkin_sync_status: rawType === 'checkin_clean' ? (row.order_id ? 'synced' : 'pending') : null,
          scheduled_at: row.scheduled_at ? String(row.scheduled_at) : null,
          auto_sync_enabled: row.auto_sync_enabled !== false,
          has_key_photo: !!row.has_key_photo,
          key_photo_uploaded_at: row.key_photo_uploaded_at ? String(row.key_photo_uploaded_at) : null,
          old_code: cleaningTaskOldCodeForDisplay(row),
          new_code: cleaningTaskNewCodeForDisplay(row),
          password_authority: {
            old_code_status: rawType === 'checkout_clean' ? (row.old_code_authority_status || 'needs_review') : 'not_applicable',
            new_code_status: rawType === 'checkin_clean' ? (row.new_code_authority_status || 'needs_review') : 'not_applicable',
            old_code_source_task_id: row.old_code_source_task_id || null,
            old_code_source_order_id: row.old_code_source_order_id || null,
            old_code_source_field: row.old_code_source_field || null,
          },
          guest_special_request: row.guest_special_request != null ? String(row.guest_special_request || '') : null,
          keys_required: row.order_keys_required == null ? (row.keys_required == null ? 1 : Number(row.keys_required)) : Number(row.order_keys_required),
          keys_required_checkout: rawType === 'checkout_clean' ? (row.order_keys_required == null ? (row.keys_required == null ? 1 : Number(row.keys_required)) : Number(row.order_keys_required)) : null,
          keys_required_checkin: rawType === 'checkin_clean' ? (row.order_keys_required == null ? (row.keys_required == null ? 1 : Number(row.keys_required)) : Number(row.order_keys_required)) : null,
          order_id_checkout: rawType === 'checkout_clean' && row.order_id ? String(row.order_id) : null,
          order_id_checkin: rawType === 'checkin_clean' && row.order_id ? String(row.order_id) : null,
          guest_ready_checkin_task_id: rawType === 'checkin_clean' ? sourceId : null,
          inspection_scope: rawType === 'checkin_clean' ? normalizeInspectionScope(row.inspection_scope) : null,
          nights: row.nights != null ? Number(row.nights) : null,
          summary_checkout_time: text(row.checkout_time) || DEFAULT_SUMMARY_CHECKOUT_TIME,
          summary_checkin_time: text(row.checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME,
          checkout_task_date: rawType === 'checkout_clean' ? d : null,
          checkout_task_dates: rawType === 'checkout_clean' ? [d] : [],
          inspection_mode: inspectionMode as any,
          inspection_due_date: inspectionDueDate,
          inspection_action_task_id: rawType === 'checkin_clean' && displayMergeArrangement
            ? displayMergeArrangement.checkin_task_id
            : null,
          deferred_inspection_merged: rawType === 'checkin_clean' && !!displayMergeArrangement,
          deferred_inspection_task_id: rawType === 'checkin_clean' && displayMergeArrangement
            ? displayMergeArrangement.deferred_task_id
            : null,
          deferred_inspection_checkin_task_id: rawType === 'checkin_clean' && displayMergeArrangement
            ? displayMergeArrangement.checkin_task_id
            : null,
          deferred_inspection_original_checkout_date: rawType === 'checkin_clean' && displayMergeArrangement
            ? displayMergeArrangement.original_checkout_date
            : null,
          deferred_inspection_effective_date: rawType === 'checkin_clean' && displayMergeArrangement
            ? displayMergeArrangement.effective_inspection_date
            : null,
          deferred_checkin_conflict: row.deferred_checkin_conflict === true,
          conflict_checkin_task_id: row.conflict_checkin_task_id ? String(row.conflict_checkin_task_id) : null,
          conflict_checkin_task_date: row.conflict_checkin_task_date ? String(row.conflict_checkin_task_date).slice(0, 10) : null,
          conflict_checkin_time: row.conflict_checkin_time ? String(row.conflict_checkin_time) : null,
          deferred_inspection_view: false,
          can_configure_inspection: rawType === 'checkout_clean' || rawType === 'checkin_clean',
          property_ready_for_guest_notification: lower(row.status) === 'ready',
          turnover_display: buildCleaningTurnoverDisplay({
            propertyId: row.property_id,
            taskDate: d,
            checkoutTask: rawType === 'checkout_clean' ? {
              ...row,
              taskId: sourceId,
              taskType: rawType,
              orderId: row.order_id,
              orderNote: row.order_note,
              orderKeysRequired: row.order_keys_required,
              orderCheckin: row.order_checkin,
              orderCheckout: row.order_checkout,
            } : null,
            checkinTask: rawType === 'checkin_clean' ? {
              ...row,
              taskId: sourceId,
              taskType: rawType,
              orderId: row.order_id,
              orderNote: row.order_note,
              orderKeysRequired: row.order_keys_required,
              orderCheckin: row.order_checkin,
              orderCheckout: row.order_checkout,
            } : null,
            activeRows: [{ ...row, taskId: sourceId, taskType: rawType, orderId: row.order_id, orderNote: row.order_note, orderKeysRequired: row.order_keys_required, orderCheckin: row.order_checkin, orderCheckout: row.order_checkout }],
            supersededRows: supersededSources,
          }),
        })
      }
      if (projectionDate && !(inspectionMode === 'deferred' && d === date && projectionDate === date)) {
        const sum = inspectionSummaryText({
          property_region: row.property_region,
          property_code: row.property_code,
          property_id: row.property_id,
        })
        tasks.push({
          item_key: `cleaning:${String(row.id)}::deferred_inspection:${projectionDate}`,
          task_source: 'cleaning',
          task_id: `${String(row.id)}::deferred_inspection:${projectionDate}`,
          task_ids: sourceIds,
          source_type: 'cleaning_tasks',
          source_id: sourceId,
          active_source_ids: sourceIds,
          superseded_source_ids: supersededSourceIds,
          all_related_source_ids: Array.from(new Set([...sourceIds, ...supersededSourceIds])),
          __superseded_sources: supersededSources,
          task_kind: 'deferred_inspection',
          property_id: row.property_id ? String(row.property_id) : null,
          property_code: row.property_code ? String(row.property_code) : null,
          property_region: row.property_region ? String(row.property_region) : null,
          status: text(row.status) || 'pending',
          checked_out_at: row.checked_out_at ? String(row.checked_out_at) : null,
          title: sum.title,
          detail: sum.detail,
          task_date: projectionDate,
          assignee_id: row.assignee_id ? String(row.assignee_id) : null,
          cleaner_id: row.cleaner_id ? String(row.cleaner_id) : (row.assignee_id ? String(row.assignee_id) : null),
          inspector_id: row.inspector_id ? String(row.inspector_id) : null,
          sort_index_cleaner: row.sort_index_cleaner == null ? null : Number(row.sort_index_cleaner),
          sort_index_inspector: row.sort_index_inspector == null ? null : Number(row.sort_index_inspector),
          order_id: row.order_id ? String(row.order_id) : null,
          order_code: row.order_code ? String(row.order_code) : null,
          checkin_sync_status: rawType === 'checkin_clean' ? (row.order_id ? 'synced' : 'pending') : null,
          scheduled_at: row.scheduled_at ? String(row.scheduled_at) : null,
          auto_sync_enabled: row.auto_sync_enabled !== false,
          has_key_photo: !!row.has_key_photo,
          key_photo_uploaded_at: row.key_photo_uploaded_at ? String(row.key_photo_uploaded_at) : null,
          old_code: cleaningTaskOldCodeForDisplay(row),
          new_code: cleaningTaskNewCodeForDisplay(row),
          password_authority: {
            old_code_status: rawType === 'checkout_clean' ? (row.old_code_authority_status || 'needs_review') : 'not_applicable',
            new_code_status: rawType === 'checkin_clean' ? (row.new_code_authority_status || 'needs_review') : 'not_applicable',
            old_code_source_task_id: row.old_code_source_task_id || null,
            old_code_source_order_id: row.old_code_source_order_id || null,
            old_code_source_field: row.old_code_source_field || null,
          },
          inspection_scope: rawType === 'checkin_clean' ? normalizeInspectionScope(row.inspection_scope) : null,
          nights: row.nights != null ? Number(row.nights) : null,
          checkout_task_date: d,
          checkout_task_dates: [d],
          summary_checkout_time: null,
          summary_checkin_time: null,
          inspection_mode: inspectionMode as any,
          inspection_due_date: inspectionDueDate,
          inspection_action_task_id: displayMergeArrangement?.checkin_task_id || null,
          deferred_inspection_merged: !!displayMergeArrangement,
          deferred_inspection_task_id: displayMergeArrangement?.deferred_task_id || null,
          deferred_inspection_checkin_task_id: displayMergeArrangement?.checkin_task_id || null,
          deferred_inspection_original_checkout_date: displayMergeArrangement?.original_checkout_date || null,
          deferred_inspection_effective_date: displayMergeArrangement?.effective_inspection_date || null,
          deferred_checkin_conflict: row.deferred_checkin_conflict === true,
          conflict_checkin_task_id: row.conflict_checkin_task_id ? String(row.conflict_checkin_task_id) : null,
          conflict_checkin_task_date: row.conflict_checkin_task_date ? String(row.conflict_checkin_task_date).slice(0, 10) : null,
          conflict_checkin_time: row.conflict_checkin_time ? String(row.conflict_checkin_time) : null,
          deferred_inspection_view: true,
          can_configure_inspection: false,
        })
      }
    }
    return mergeCleaningTasks(tasks)
  }
  const rows = (db.cleaningTasks as any[]).slice()
  const props = ((db as any).properties || []) as any[]
  const orders = ((db as any).orders || []) as any[]
  const arrangementRows = rows.map((row) => {
    const order = orders.find((candidate: any) => String(candidate.id) === String(row.order_id)) || null
    return {
      ...row,
      order_status: order?.status ?? row.order_status ?? null,
      order_checkin: order?.checkin ?? row.order_checkin ?? null,
      order_checkout: order?.checkout ?? row.order_checkout ?? null,
    }
  })
  const arrangementsByTaskId = indexDeferredInspectionCheckinArrangements(
    buildDeferredInspectionCheckinArrangements(arrangementRows),
  )
  const mapped: BoardTask[] = []
  for (const row of rows) {
    const taskDate = dayOnly(row.task_date || row.date)
    const prop = props.find((p: any) => String(p.id) === String(row.property_id) || lower(p.code) === lower(row.property_id)) || null
    const order = orders.find((o: any) => String(o.id) === String(row.order_id)) || null
    const inspectionMode = effectiveInspectionMode(row)
    const inspectionDueDate = dayOnly(row.inspection_due_date)
    const displayMergeArrangement = (arrangementsByTaskId.get(String(row.id)) || [])
      .find((arrangement) => arrangement.display_merge_eligible)
      || null
    const pushProjection = (projectionDate: string, deferredInspectionView: boolean) => {
      const sum = summaryText({
        property_region: prop?.region,
        property_code: prop?.code,
        property_id: row.property_id,
        task_type: row.task_type,
        summary_checkout_time: text(row.checkout_time) || DEFAULT_SUMMARY_CHECKOUT_TIME,
        summary_checkin_time: text(row.checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME,
      })
      mapped.push({
        item_key: deferredInspectionView
          ? `cleaning:${String(row.id)}::deferred_inspection:${projectionDate}`
          : `cleaning:${String(row.id)}`,
        task_source: 'cleaning',
        task_id: deferredInspectionView
          ? `${String(row.id)}::deferred_inspection:${projectionDate}`
          : String(row.id),
        task_ids: [String(row.id)],
        source_type: 'cleaning_tasks',
        source_id: String(row.id),
        task_kind: deferredInspectionView ? 'deferred_inspection' : (text(row.task_type) || 'cleaning_task'),
        property_id: row.property_id ? String(row.property_id) : null,
        property_code: prop?.code ? String(prop.code) : null,
        property_region: prop?.region ? String(prop.region) : null,
        status: text(row.status) || 'pending',
        checked_out_at: row.checked_out_at ? String(row.checked_out_at) : null,
        title: sum.title,
        detail: sum.detail,
        task_date: projectionDate,
        assignee_id: row.assignee_id ? String(row.assignee_id) : null,
        cleaner_id: row.cleaner_id ? String(row.cleaner_id) : (row.assignee_id ? String(row.assignee_id) : null),
        inspector_id: row.inspector_id ? String(row.inspector_id) : null,
        sort_index_cleaner: row.sort_index_cleaner == null ? null : Number(row.sort_index_cleaner),
        sort_index_inspector: row.sort_index_inspector == null ? null : Number(row.sort_index_inspector),
        order_id: row.order_id ? String(row.order_id) : null,
        order_id_checkout: lower(row.task_type) === 'checkout_clean' && row.order_id ? String(row.order_id) : null,
        order_id_checkin: lower(row.task_type) === 'checkin_clean' && row.order_id ? String(row.order_id) : null,
        guest_ready_checkin_task_id: lower(row.task_type) === 'checkin_clean' ? String(row.id) : null,
        order_code: order?.confirmation_code ? String(order.confirmation_code) : null,
        checkin_sync_status: lower(row.task_type) === 'checkin_clean' ? (row.order_id ? 'synced' : 'pending') : null,
        scheduled_at: row.scheduled_at ? String(row.scheduled_at) : null,
        auto_sync_enabled: row.auto_sync_enabled !== false,
        has_key_photo: false,
        key_photo_uploaded_at: null,
        old_code: cleaningTaskOldCodeForDisplay(row),
        password_authority: {
          old_code_status: lower(row.task_type || row.type) === 'checkout_clean' ? (row.old_code_authority_status || 'needs_review') : 'not_applicable',
          new_code_status: lower(row.task_type || row.type) === 'checkin_clean' ? (row.new_code_authority_status || 'needs_review') : 'not_applicable',
          old_code_source_task_id: row.old_code_source_task_id || null,
          old_code_source_order_id: row.old_code_source_order_id || null,
          old_code_source_field: row.old_code_source_field || null,
        },
        new_code: cleaningTaskNewCodeForDisplay(row),
        inspection_scope: lower(row.task_type) === 'checkin_clean' ? normalizeInspectionScope(row.inspection_scope) : null,
        nights: row.nights_override != null ? Number(row.nights_override) : null,
        summary_checkout_time: text(row.checkout_time) || DEFAULT_SUMMARY_CHECKOUT_TIME,
        summary_checkin_time: text(row.checkin_time) || DEFAULT_SUMMARY_CHECKIN_TIME,
        checkout_task_date: lower(row.task_type) === 'checkout_clean' ? (taskDate || date) : null,
        checkout_task_dates: lower(row.task_type) === 'checkout_clean' ? [taskDate || date] : [],
        inspection_mode: inspectionMode as any,
        inspection_due_date: inspectionDueDate,
        inspection_action_task_id: lower(row.task_type) === 'checkin_clean' && displayMergeArrangement
          ? displayMergeArrangement.checkin_task_id
          : deferredInspectionView ? (displayMergeArrangement?.checkin_task_id || null) : null,
        deferred_inspection_merged: !!displayMergeArrangement,
        deferred_inspection_task_id: displayMergeArrangement?.deferred_task_id || null,
        deferred_inspection_checkin_task_id: displayMergeArrangement?.checkin_task_id || null,
        deferred_inspection_original_checkout_date: displayMergeArrangement?.original_checkout_date || null,
        deferred_inspection_effective_date: displayMergeArrangement?.effective_inspection_date || null,
        deferred_inspection_view: deferredInspectionView,
        can_configure_inspection: !deferredInspectionView && (lower(row.task_type) === 'checkout_clean' || lower(row.task_type) === 'checkin_clean'),
        guest_special_request: row.guest_special_request != null ? String(row.guest_special_request) : null,
        guest_request_checkin: lower(row.task_type) === 'checkin_clean' && row.guest_special_request != null
          ? String(row.guest_special_request)
          : null,
        guest_request_summary: row.guest_special_request != null ? String(row.guest_special_request) : null,
        property_ready_for_guest_notification: lower(row.status) === 'ready',
      })
    }
    if (taskDateInScope(taskDate, date, includeOverdue, includeFuture)) {
      pushProjection(taskDate || date, false)
    }
    if (
      inspectionMode === 'deferred'
      && inspectionDueDate
      && inspectionDueDate !== taskDate
      && taskDateInScope(inspectionDueDate, date, includeOverdue, includeFuture)
    ) {
      pushProjection(inspectionDueDate, true)
    }
  }
  return mergeCleaningTasks(mapped)
}

async function loadWorkTasks(date: string, includeOverdue: boolean, includeUnscheduled: boolean, includeFuture: boolean): Promise<BoardTask[]> {
  if (hasPg && pgPool) {
    await assertTaskCenterMaintenanceSchemaReady()
    const terminalSet = ['cancelled', 'canceled', 'closed']
    const where: string[] = []
    const vals: any[] = [date, terminalSet, WORK_TASK_VISIBILITY_START]
    where.push(`w.scheduled_date = $1::date`)
    if (includeOverdue) where.push(`(w.scheduled_date IS NOT NULL AND w.scheduled_date < $1::date)`)
    if (includeUnscheduled) where.push(`(w.scheduled_date IS NULL)`)
    if (includeFuture) where.push(`(w.scheduled_date IS NOT NULL AND w.scheduled_date > $1::date)`)
    const sql = `
      SELECT
        w.*,
        COALESCE(p_id.code::text, p_code.code::text) AS property_code,
        COALESCE(p_id.region::text, p_code.region::text) AS property_region,
        NULL::text AS maintenance_source_status,
        NULL::text AS maintenance_source_review_status
      FROM work_tasks w
      LEFT JOIN properties p_id ON (p_id.id::text) = (w.property_id::text)
      LEFT JOIN properties p_code ON upper(p_code.code) = upper(w.property_id::text)
      WHERE lower(COALESCE(w.status, '')) <> ALL($2::text[])
        AND COALESCE(w.created_at::date, w.scheduled_date, $1::date) >= $3::date
        AND NOT (w.source_type = ANY($4::text[]))
        AND (${where.join(' OR ')})
      ORDER BY COALESCE(w.scheduled_date, $1::date) ASC,
               CASE WHEN lower(COALESCE(w.task_kind, '')) = 'offline' THEN NULL ELSE w.urgency END DESC NULLS LAST,
               w.updated_at DESC, w.id DESC
    `
    vals.push(PROPERTY_FOLLOWUP_SOURCE_TYPES)
    const r = await pgPool.query(sql, vals)
    const workTasks = (r?.rows || []).map((row: any) => mapWorkTaskRowToBoardTask(row, date))
    const legacyOfflineTasks: BoardTask[] = []
    if (await hasCleaningOfflineTasksTable()) {
      const offlineDateScopes = [`t.date::date = $1::date`]
      if (includeOverdue) offlineDateScopes.push(`t.date::date < $1::date`)
      if (includeFuture) offlineDateScopes.push(`t.date::date > $1::date`)
      const offlineResult = await pgPool.query(
        `SELECT t.*,
                COALESCE(p_id.code::text, p_code.code::text) AS property_code,
                COALESCE(p_id.region::text, p_code.region::text) AS property_region
           FROM cleaning_offline_tasks t
           LEFT JOIN properties p_id ON p_id.id::text = t.property_id::text
           LEFT JOIN properties p_code ON upper(p_code.code::text) = upper(t.property_id::text)
          WHERE (${offlineDateScopes.join(' OR ')})`,
        [date],
      )
      for (const row of offlineResult.rows || []) {
        legacyOfflineTasks.push(mapWorkTaskRowToBoardTask({
          id: `cleaning_offline_tasks:${String(row.id)}`,
          task_kind: 'offline',
          source_type: 'cleaning_offline_tasks',
          source_id: String(row.id),
          property_id: row.property_id || null,
          property_code: row.property_code || null,
          property_region: row.property_region || null,
          title: row.title,
          summary: row.content,
          scheduled_date: row.date,
          assignee_id: row.assignee_id || null,
          status: row.status,
        }, date))
      }
    }
    return projectTaskCenterManageableWorkTasks(dedupeBoardTasks([...workTasks, ...legacyOfflineTasks]))
  }
  const rows = (((db as any).workTasks || []) as any[]).slice()
  const workTasks = rows
    .filter((row: any) => {
      if (isPropertyFollowupSourceType(row.source_type)) return false
      const created = dayOnly(row.created_at || row.updated_at || row.scheduled_date)
      if (created && created < WORK_TASK_VISIBILITY_START) return false
      const scheduled = dayOnly(row.scheduled_date)
      if (scheduled === date) return true
      if (includeOverdue && scheduled && scheduled < date) return true
      if (includeUnscheduled && !scheduled) return true
      if (includeFuture && scheduled && scheduled > date) return true
      return false
    })
    .map((row: any) => {
      const display = workTaskDisplayText(row)
      return {
        item_key: `work:${String(row.id)}`,
        task_source: 'work' as const,
        task_id: String(row.id),
        task_ids: [String(row.id)],
        task_kind: String(row.task_kind || ''),
        source_type: row.source_type ? String(row.source_type) : null,
        source_id: row.source_id ? String(row.source_id) : null,
        property_id: row.property_id ? String(row.property_id) : null,
        property_code: null,
        property_region: null,
        status: normStatus(row.status),
        urgency: lower(row.task_kind) === 'offline' ? null : normUrgency(row.urgency),
        title: display.title,
        detail: display.detail,
        summary: row.summary != null ? String(row.summary || '') : null,
        task_date: dayOnly(row.scheduled_date) || date,
        scheduled_date: dayOnly(row.scheduled_date) || null,
        assignee_id: row.assignee_id ? String(row.assignee_id) : null,
        cleaner_id: null,
        inspector_id: null,
        sort_index: row.sort_index == null ? null : Number(row.sort_index),
      }
    })
  const offlineTasks = (((db as any).cleaningOfflineTasks || []) as any[])
    .filter((row: any) => {
      const scheduled = dayOnly(row.date)
      if (scheduled === date) return true
      if (includeOverdue && scheduled && scheduled < date) return true
      if (includeFuture && scheduled && scheduled > date) return true
      return false
    })
    .map((row: any) => mapWorkTaskRowToBoardTask({
      id: `cleaning_offline_tasks:${String(row.id)}`,
      task_kind: 'offline',
      source_type: 'cleaning_offline_tasks',
      source_id: String(row.id),
      property_id: row.property_id || null,
      property_code: null,
      property_region: null,
      title: row.title,
      summary: row.content,
      scheduled_date: row.date,
      assignee_id: row.assignee_id || null,
      status: row.status,
    }, date))
  return projectTaskCenterManageableWorkTasks(dedupeBoardTasks([...workTasks, ...offlineTasks]))
}

async function loadTaskFlags(date: string) {
  const keyOf = (taskSource: TaskSource, taskId: string) => `${date}|${taskSource}|${taskId}`
  const out = new Map<string, TaskFlag>()
  if (hasPg && pgPool) {
    if (!await hasTaskCenterTable('task_center_task_flags')) return out
    const r = await pgPool.query(
      `SELECT task_source, task_id, temporarily_skipped, skip_reason, bucket
       FROM task_center_task_flags
       WHERE task_date = $1::date`,
      [date],
    )
    for (const row of r?.rows || []) {
      out.set(keyOf(String(row.task_source) as TaskSource, String(row.task_id)), {
        task_source: String(row.task_source) as TaskSource,
        task_id: String(row.task_id),
        temporarily_skipped: row.temporarily_skipped === true,
        skip_reason: row.skip_reason != null ? String(row.skip_reason || '') : null,
        bucket: row.bucket != null ? String(row.bucket || '') : null,
      })
    }
    return out
  }
  for (const value of memoryTaskFlags.values()) {
    const parts = value.task_id.includes('|') ? [] : []
    void parts
  }
  for (const [key, value] of memoryTaskFlags.entries()) {
    if (!key.startsWith(`${date}|`)) continue
    out.set(key, value)
  }
  return out
}

async function loadBoardRows(date: string, mode: BoardMode) {
  const boardMode = normalizeBoardMode(mode)
  const out = new Map<string, BoardRowMeta>()
  if (hasPg && pgPool) {
    if (!await hasTaskCenterTable('task_center_board_rows')) return out
    const r = await pgPool.query(
      `SELECT row_key, board_mode, row_type, row_title, row_order, assignments, lane_order
       FROM task_center_board_rows
       WHERE task_date = $1::date AND board_mode = $2
       ORDER BY row_order ASC, row_key ASC`,
      [date, boardMode],
    )
    for (const row of r?.rows || []) {
      out.set(String(row.row_key), {
        row_key: String(row.row_key),
        board_mode: boardMode,
        row_type: (String(row.row_type) as any) || 'final_group',
        row_title: String(row.row_title || ''),
        row_order: Number(row.row_order || 0),
        assignments: parseJsonObject(row.assignments),
        subrow_order: parseJsonArray(row.lane_order),
      })
    }
    return out
  }
  for (const [key, value] of memoryBoardRows.entries()) {
    if (!key.startsWith(`${date}|${boardMode}|`)) continue
    out.set(value.row_key, value)
  }
  return out
}

async function loadBoardItems(date: string, mode: BoardMode) {
  const boardMode = normalizeBoardMode(mode)
  const out = new Map<string, BoardItemLayout>()
  if (hasPg && pgPool) {
    if (!await hasTaskCenterTable('task_center_board_items')) return out
    const r = await pgPool.query(
      `SELECT task_source, task_id, row_key, lane_key, item_order
       FROM task_center_board_items
       WHERE task_date = $1::date AND board_mode = $2`,
      [date, boardMode],
    )
    for (const row of r?.rows || []) {
      const taskSource = String(row.task_source) as TaskSource
      const taskId = String(row.task_id)
      out.set(`${taskSource}:${taskId}`, {
        task_source: taskSource,
        task_id: taskId,
        row_key: String(row.row_key || ''),
        subrow_key: String(row.lane_key || ''),
        item_order: Number(row.item_order || 0),
      })
    }
    return out
  }
  for (const [key, value] of memoryBoardItems.entries()) {
    if (!key.startsWith(`${date}|${boardMode}|`)) continue
    out.set(`${value.task_source}:${value.task_id}`, value)
  }
  return out
}

function defaultRegionRowKey(task: BoardTask) {
  if (task.deferred_inspection_view) return DEFERRED_INSPECTION_ROW_KEY
  if (task.task_source === 'cleaning' && isCompletedBoardStatus(task.status)) return COMPLETED_ROW_KEY
  if (task.task_source === 'cleaning' && inspectionModeOf(task) === 'deferred') return DEFERRED_INSPECTION_ROW_KEY
  const region = text(task.property_region)
  return region ? `region:${region}` : DEFERRED_ROW_KEY
}

function defaultSubrowKey() {
  return 'subrow:default'
}

function boardTaskKey(taskSource: TaskSource, taskId: string) {
  return `${taskSource}:${taskId}`
}

function rowTypeFromKey(rowKey: string): BoardRow['row_type'] {
  if (rowKey === DEFERRED_ROW_KEY || rowKey === DEFERRED_INSPECTION_ROW_KEY) return 'deferred'
  return rowKey.startsWith('group:') ? 'final_group' : 'region'
}

function defaultRowOrderFromKey(rowKey: string, rowType: BoardRow['row_type']) {
  if (rowKey === COMPLETED_ROW_KEY) return 2080
  if (rowKey === DEFERRED_INSPECTION_ROW_KEY) return 9998
  if (rowKey === DEFERRED_ROW_KEY) return 9999
  return rowType === 'final_group' ? 2000 : 1000
}

function rowTitleFromKey(rowKey: string) {
  if (rowKey === DEFERRED_ROW_KEY) return DEFERRED_ROW_TITLE
  if (rowKey === DEFERRED_INSPECTION_ROW_KEY) return DEFERRED_INSPECTION_ROW_TITLE
  if (rowKey === COMPLETED_ROW_KEY) return COMPLETED_ROW_TITLE
  if (rowKey.startsWith('region:')) return rowKey.slice('region:'.length) || '未分区'
  if (rowKey.startsWith('group:')) return '新增分组'
  return rowKey
}

function sortRows(rows: BoardRow[]) {
  rows.sort((a, b) => a.row_order - b.row_order || a.row_title.localeCompare(b.row_title))
  let finalIndex = 1
  for (const row of rows) {
    if (row.row_type !== 'final_group') continue
    if (row.row_key === COMPLETED_ROW_KEY) {
      row.row_title = COMPLETED_ROW_TITLE
      continue
    }
    if (!text(row.row_title) || row.row_title === '新增分组') {
      row.row_title = `第${finalIndex}组`
    }
    finalIndex += 1
  }
}

function isCompletedBoardStatus(status: any) {
  const s = text(status).toLowerCase()
  return s === 'done' || s === 'completed' || s === 'ready' || s === 'keys_hung'
}

function buildRows(params: {
  date: string
  tasks: BoardTask[]
  taskFlags: Map<string, TaskFlag>
  rowMetas: Map<string, BoardRowMeta>
  itemLayouts: Map<string, BoardItemLayout>
}) {
  const rows = new Map<string, BoardRow>()
  const deferredTasks: BoardTask[] = []
  const deferredInspectionTasks: BoardTask[] = []
  for (const task of params.tasks) {
    const rawIds = task.task_source === 'cleaning'
      ? Array.from(new Set([task.task_id, ...task.task_ids].map((taskId) => text(taskId)).filter(Boolean)))
      : [task.task_id]
    const matchFlags = rawIds
      .map((id) => params.taskFlags.get(`${params.date}|${task.task_source}|${id}`))
      .filter(Boolean) as TaskFlag[]
    const flag = matchFlags.find((x) => x.temporarily_skipped) || matchFlags[0] || null
    task.temporarily_skipped = flag?.temporarily_skipped === true
    task.skip_reason = flag?.skip_reason || null
    task.skip_bucket = flag?.bucket || null
    if (task.deferred_inspection_view === true) {
      deferredInspectionTasks.push(task)
      continue
    }
    const shouldDefer = task.temporarily_skipped || !text(task.property_region) || text(task.skip_bucket) === 'deferred'
    if (shouldDefer) {
      deferredTasks.push(task)
      continue
    }
    const layoutKeys = task.task_source === 'cleaning'
      ? [task.task_id, ...task.task_ids]
      : [task.task_id]
    const layout = Array.from(new Set(layoutKeys.map((taskId) => text(taskId)).filter(Boolean)))
      .map((taskId) => params.itemLayouts.get(boardTaskKey(task.task_source, taskId)))
      .find(Boolean)
    let rowKey = layout?.row_key || defaultRegionRowKey(task)
    if (rowKey === DEFERRED_ROW_KEY) rowKey = defaultRegionRowKey(task)
    const rowMeta = params.rowMetas.get(rowKey)
    const rowType = (rowMeta?.row_type || rowTypeFromKey(rowKey)) as 'region' | 'final_group' | 'deferred'
    const rowTitle = text(rowMeta?.row_title) || rowTitleFromKey(rowKey)
    const rowOrder = rowMeta?.row_order ?? defaultRowOrderFromKey(rowKey, rowType)
    const row = rows.get(rowKey) || {
      row_key: rowKey,
      row_title: rowTitle,
      row_type: rowType,
      row_order: rowOrder,
      assignments: rowMeta?.assignments || {},
      subrow_order: rowMeta?.subrow_order || [],
      subrows: [],
    }
    let subrowKey = layout?.subrow_key || defaultSubrowKey()
    if (!subrowKey) subrowKey = defaultSubrowKey()
    let subrow = row.subrows.find((x) => x.subrow_key === subrowKey)
    if (!subrow) {
      subrow = {
        subrow_key: subrowKey,
        tasks: [],
      }
      row.subrows.push(subrow)
    }
    ;(task as any).__item_order = layout?.item_order ?? subrow.tasks.length
    subrow.tasks.push(task)
    rows.set(rowKey, row)
  }
  const upsertDeferredRow = (rowKey: string, rowTitle: string, rowOrder: number, tasks: BoardTask[]) => {
    const rowMeta = params.rowMetas.get(rowKey)
    let row = rows.get(rowKey)
    if (!row) {
      row = {
        row_key: rowKey,
        row_title: rowMeta?.row_title || rowTitle,
        row_type: 'deferred',
        row_order: rowMeta?.row_order ?? rowOrder,
        assignments: rowMeta?.assignments || {},
        subrow_order: rowMeta?.subrow_order?.length ? rowMeta.subrow_order : [defaultSubrowKey()],
        subrows: [],
      }
      rows.set(rowKey, row)
    } else {
      row.row_type = 'deferred'
      row.row_title = text(row.row_title) || rowMeta?.row_title || rowTitle
      row.row_order = rowMeta?.row_order ?? row.row_order ?? rowOrder
      row.assignments = rowMeta?.assignments || row.assignments || {}
      row.subrow_order = row.subrow_order.length ? row.subrow_order : (rowMeta?.subrow_order?.length ? rowMeta.subrow_order : [defaultSubrowKey()])
    }
    const subrowKey = row.subrow_order[0] || defaultSubrowKey()
    let subrow = row.subrows.find((x) => x.subrow_key === subrowKey)
    if (!subrow) {
      subrow = {
        subrow_key: subrowKey,
        tasks: [],
      }
      row.subrows.push(subrow)
    }
    const existingKeys = new Set(row.subrows.flatMap((item) => item.tasks.map((task) => boardTaskKey(task.task_source, task.task_id))))
    for (const task of tasks) {
      const key = boardTaskKey(task.task_source, task.task_id)
      if (existingKeys.has(key)) continue
      existingKeys.add(key)
      subrow.tasks.push(task)
    }
  }
  upsertDeferredRow(DEFERRED_INSPECTION_ROW_KEY, DEFERRED_INSPECTION_ROW_TITLE, 9998, deferredInspectionTasks)
  upsertDeferredRow(DEFERRED_ROW_KEY, DEFERRED_ROW_TITLE, 9999, deferredTasks)
  for (const rowMeta of params.rowMetas.values()) {
    if (rowMeta.row_key === DEFERRED_ROW_KEY || rowMeta.row_key === DEFERRED_INSPECTION_ROW_KEY) continue
    if (rows.has(rowMeta.row_key)) continue
    const subrowKeys = rowMeta.subrow_order.length ? rowMeta.subrow_order : [defaultSubrowKey()]
    rows.set(rowMeta.row_key, {
      row_key: rowMeta.row_key,
      row_title: rowMeta.row_title,
      row_type: rowMeta.row_type,
      row_order: rowMeta.row_order,
      assignments: rowMeta.assignments,
      subrow_order: rowMeta.subrow_order,
      subrows: subrowKeys.map((subrowKey) => ({
        subrow_key: subrowKey,
        tasks: [],
      })),
    })
  }
  const boardRows = Array.from(rows.values())
  for (const row of boardRows) {
    const subrowOrder = row.subrow_order.length ? row.subrow_order : row.subrows.map((subrow) => subrow.subrow_key)
    for (const subrowKey of subrowOrder) {
      if (row.subrows.some((subrow) => subrow.subrow_key === subrowKey)) continue
      row.subrows.push({
        subrow_key: subrowKey,
        tasks: [],
      })
    }
    row.subrows.sort((a, b) => {
      const ia = subrowOrder.indexOf(a.subrow_key)
      const ib = subrowOrder.indexOf(b.subrow_key)
      const va = ia >= 0 ? ia : Number.MAX_SAFE_INTEGER
      const vb = ib >= 0 ? ib : Number.MAX_SAFE_INTEGER
      return va - vb || a.subrow_key.localeCompare(b.subrow_key)
    })
    for (const subrow of row.subrows) {
      subrow.tasks.sort((a: any, b: any) => Number(a.__item_order || 0) - Number(b.__item_order || 0) || a.title.localeCompare(b.title))
      for (const task of subrow.tasks as any[]) delete task.__item_order
    }
  }
  sortRows(boardRows)
  return { rows: boardRows }
}

function buildEntryReadiness(tasks: BoardTask[]) {
  const cleaningTasks = tasks.filter((task) => task.task_source === 'cleaning')
  const unresolvedPrimary = cleaningTasks.filter((task) => {
    if (task.temporarily_skipped || task.deferred_inspection_view) return false
    if (isCompletedBoardStatus(task.status)) return false
    if (!requiresCleanerAssignment(task)) return false
    return !text(task.cleaner_id || task.assignee_id)
  })
  const pendingInspection = cleaningTasks.filter(isTaskCenterPendingInspection)
  const skippedCount = cleaningTasks.filter((task) => task.temporarily_skipped).length
  return {
    ready_for_final_grouping: unresolvedPrimary.length === 0,
    unresolved_primary_count: unresolvedPrimary.length,
    pending_inspection_count: pendingInspection.length,
    skipped_count: skippedCount,
  }
}

function appendWebCapabilitiesToBoardTask(task: BoardTask, canManageSchedule: boolean): BoardTask {
  return {
    ...task,
    ...buildWebTaskCapabilityPayload(task, { canManageSchedule }),
  }
}

function appendWebCapabilitiesToRows(rows: BoardRow[], canManageSchedule: boolean): BoardRow[] {
  return rows.map((row) => ({
    ...row,
    subrows: row.subrows.map((subrow) => ({
      ...subrow,
      tasks: subrow.tasks.map((task) => appendWebCapabilitiesToBoardTask(task, canManageSchedule)),
    })),
  }))
}

function publicPropertyFollowupTask(task: PropertyFollowupCandidate, detailScopes: ReadonlySet<string>): BoardTask {
  const { __work_title: _workTitle, __work_summary: _workSummary, __preview, ...publicTask } = task
  return detailScopes.has(String(task.source_type)) && __preview ? { ...publicTask, followup_preview: __preview } : publicTask
}

export async function buildTaskCenterDay(
  date: string,
  includeOverdue: boolean,
  includeUnscheduled: boolean,
  includeFuture: boolean,
  canManageSchedule = false,
  canManageGuestReadyNotification = false,
  canAssignTask = canManageSchedule,
  followupDetailScopes: ReadonlySet<string> = new Set(),
) {
  const [cleaningTasks, workTasks, propertyFollowupCandidates, taskFlags, rowMetas, itemLayouts] = await Promise.all([
    loadCleaningTasks(date, false, false),
    loadWorkTasks(date, includeOverdue, includeUnscheduled, includeFuture),
    loadPropertyFollowupCandidates(date, pgPool, followupDetailScopes),
    loadTaskFlags(date),
    loadBoardRows(date, 'board'),
    loadBoardItems(date, 'board'),
  ])
  const visibleCleaningTasks = projectVisibleDailyTasks(cleaningTasks, {
    includeManagerUnassignedStayoverCleaning: true,
  })
  const guestReadyStatesByOrder = canManageGuestReadyNotification && hasPg && pgPool
    ? await loadGuestReadyNotificationOrderStates(pgPool, visibleCleaningTasks.map((task) => task.order_id_checkin))
    : new Map<string, any>()
  const guestReadyTaskIds = visibleCleaningTasks.map((task) => {
    const orderId = text(task.order_id_checkin)
    const orderState = orderId ? guestReadyStatesByOrder.get(orderId) : null
    return text(orderState?.current_checkin_task_id || task.guest_ready_checkin_task_id)
  })
  const guestReadyStatesByTask = canManageGuestReadyNotification && hasPg && pgPool
    ? await loadGuestReadyNotificationTaskStates(pgPool, guestReadyTaskIds)
    : new Map<string, any>()
  const projectedCleaningTasks = visibleCleaningTasks.map((task) => {
    const orderIdCheckin = text(task.order_id_checkin)
    const state = orderIdCheckin ? guestReadyStatesByOrder.get(orderIdCheckin) : null
    const guestReadyTaskId = text(state?.current_checkin_task_id || task.guest_ready_checkin_task_id)
    const taskState = guestReadyTaskId ? guestReadyStatesByTask.get(guestReadyTaskId) : null
    const currentCheckin = state?.current_checkin_count === 1
    const notificationBindingCurrent = isGuestReadyNotificationRequirementBindingCurrent({
      notifiedCheckinTaskId: state?.notified_checkin_task_id,
      notifiedRequirementVersion: state?.notified_requirement_version,
      currentCheckinTaskId: state?.current_checkin_task_id,
      currentRequirementVersion: state?.current_requirement_version,
      notifiedAt: state?.notified_at,
      latestLegacyAssignmentChangedAt: state?.latest_legacy_assignment_changed_at,
    })
    const guestReadyOutsideKey = canManageGuestReadyNotification && orderIdCheckin
      ? buildGuestReadyOutsideKeyProjection({
          orderId: orderIdCheckin,
          required: state?.outside_key_required,
          registeredAt: state?.outside_key_registered_at,
          registeredByUserId: state?.outside_key_registered_by_user_id,
          registeredByName: state?.outside_key_registered_by_name,
          version: state?.version,
          currentCheckin,
        })
      : null
    const priorTaskNotification = orderIdCheckin && taskState
      ? buildPriorTaskGuestReadyNotification({
          taskId: guestReadyTaskId,
          notifiedAt: taskState.notified_at,
          notifiedByUserId: taskState.notified_by_user_id,
          notifiedByName: taskState.notified_by_name,
          version: taskState.version,
          lastAction: taskState.last_action,
          lastActionAt: taskState.last_action_at,
          lastActorUserId: taskState.last_actor_user_id,
          lastActorName: taskState.last_actor_name,
        })
      : null
    const currentUnlinkedCheckin = isCurrentUnlinkedGuestReadyTaskProjection({
      orderId: orderIdCheckin,
      taskId: guestReadyTaskId,
      taskDate: task.task_date,
    })
    const guestReadyNotification = canManageGuestReadyNotification && orderIdCheckin
      ? buildGuestReadyNotificationProjection({
          orderId: orderIdCheckin,
          notifiedAt: state?.notified_at,
          notifiedByUserId: state?.notified_by_user_id,
          notifiedByName: state?.notified_by_name,
          version: state?.version,
          propertyReady: hasCurrentGuestReadyReadinessEvidence({
            propertyReady: task.property_ready_for_guest_notification === true || lower(task.status) === 'ready',
            currentCheckinTaskKeyHandoverComplete: taskState?.key_handover_complete === true,
          }),
          currentCheckin,
          automaticEarlyArrival: task.is_early_checkin === true,
          outsideKeyRequired: guestReadyOutsideKey?.required === true,
          notificationBindingCurrent,
          includeAllOrderBoundCheckins: true,
          priorTaskNotification,
        })
      : canManageGuestReadyNotification && guestReadyTaskId
        ? buildTaskGuestReadyNotificationProjection({
            taskId: guestReadyTaskId,
            notifiedAt: taskState?.notified_at,
            notifiedByUserId: taskState?.notified_by_user_id,
            notifiedByName: taskState?.notified_by_name,
            version: taskState?.version,
            lastAction: taskState?.last_action,
            lastActionAt: taskState?.last_action_at,
            lastActorUserId: taskState?.last_actor_user_id,
            lastActorName: taskState?.last_actor_name,
            keyHandoverComplete: taskState?.key_handover_complete === true,
            currentUnlinkedCheckin,
            notificationBindingCurrent: taskState?.notification_binding_current === true,
            unavailableReason: currentUnlinkedCheckin ? undefined : 'checkin_order_changed',
          })
        : null
    const guestAction = guestReadyNotificationAction(guestReadyNotification, canManageGuestReadyNotification)
    const outsideKeyAction = guestReadyOutsideKeyAction(guestReadyOutsideKey, canManageGuestReadyNotification)
    const guestReadyActions = [guestAction, outsideKeyAction].filter(
      (action): action is GuestReadyNotificationAction | GuestReadyOutsideKeyAction => !!action,
    )
    return {
      ...task,
      ...projectDailyTaskStats(task, { includeManagerUnassignedStayoverCleaning: true }),
      ...(guestReadyNotification ? { guest_ready_notification: guestReadyNotification } : {}),
      ...(guestReadyOutsideKey ? { guest_ready_outside_key: guestReadyOutsideKey } : {}),
      ...(guestReadyActions.length ? { available_actions: guestReadyActions } : {}),
    }
  })
  const projectedWorkTasks = workTasks.map((task) => ({
    ...task,
    ...projectDailyTaskExecution(task),
    ...projectDailyTaskStats(task, { includeTaskCenterManagementOnlyOffline: true }),
  }))
  const propertyFollowups = propertyFollowupCandidates.map((task) => ({
    ...task,
    ...projectDailyTaskExecution(task),
    ...projectDailyTaskStats(task),
  }))
  const regularWorkTasks = projectedWorkTasks
  const allTasks = [...projectedCleaningTasks, ...regularWorkTasks]
  const board = buildRows({
    date,
    tasks: allTasks.map((task) => ({ ...task })),
    taskFlags,
    rowMetas,
    itemLayouts,
  })
  const rows = appendWebCapabilitiesToRows(board.rows, canManageSchedule)
  const regularRows = rows.filter((row) => row.row_type !== 'deferred')
  const deferredRows = rows.filter((row) => row.row_type === 'deferred')
  const allBoardTasks = rows.flatMap((row) => row.subrows.flatMap((subrow) => subrow.tasks))
  const regularWorkTasksWithCapabilities = regularWorkTasks.map((task) => appendWebCapabilitiesToBoardTask(task, canManageSchedule))
  const propertyFollowupsWithCapabilities = canAssignTask
    ? propertyFollowups.map((task) => appendWebCapabilitiesToBoardTask(
        publicPropertyFollowupTask(task, followupDetailScopes),
        canAssignTask,
      ))
    : []
  return {
    date,
    pool: [],
    groups: {},
    tasks: regularWorkTasksWithCapabilities.map((task) => ({
      id: task.task_id,
      task_kind: task.task_kind,
      source_type: task.source_type || '',
      source_id: task.source_id || '',
      property_id: task.property_id,
      title: task.title,
      summary: task.summary || task.detail || null,
      scheduled_date: task.task_date,
      start_time: null,
      end_time: null,
	      assignee_id: task.assignee_id,
	      status: normStatus(task.status),
	      urgency: lower(task.task_kind) === 'offline' ? null : normUrgency(task.urgency),
	      sort_index: task.sort_index ?? null,
	      display_state: task.display_state,
      management_actions: task.management_actions,
      execution_list_visible: task.execution_list_visible,
      daily_stats_group: task.daily_stats_group,
      daily_stats_key: task.daily_stats_key,
      guest_ready_notification: task.guest_ready_notification || null,
      available_actions: task.available_actions || [],
    })),
    property_followups: propertyFollowupsWithCapabilities,
    rows,
    region_rows: regularRows,
    final_group_rows: regularRows.filter((row) => row.row_type === 'final_group'),
    deferred_rows: deferredRows,
    entry_readiness: buildEntryReadiness(allBoardTasks),
  }
}

const layoutSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mode: z.enum(['board', 'region', 'final']).optional().default('board'),
  rows: z.array(z.object({
    row_key: z.string().min(1),
    row_type: z.enum(['region', 'final_group', 'deferred']),
    row_title: z.string().optional(),
    row_order: z.number().int().optional(),
    subrow_order: z.array(z.string()).optional(),
    lane_order: z.array(z.string()).optional(),
  })).optional(),
  subrows: z.array(z.object({
    row_key: z.string().min(1),
    subrow_key: z.string().min(1),
    subrow_order: z.number().int().optional(),
  })).optional(),
  items: z.array(z.object({
    task_source: z.enum(['cleaning', 'work']),
    task_id: z.string().min(1),
    row_key: z.string().min(1),
    subrow_key: z.string().optional(),
    lane_key: z.string().optional(),
    item_order: z.number().int().optional(),
  })).optional(),
}).strict().refine((value) => (value.rows?.length || 0) > 0 || (value.subrows?.length || 0) > 0 || (value.items?.length || 0) > 0, {
  message: 'rows, subrows or items is required',
})

const rowAssignmentsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mode: z.enum(['board', 'region', 'final']).optional().default('board'),
  row_key: z.string().min(1),
  row_type: z.enum(['region', 'final_group', 'deferred']).optional(),
  row_title: z.string().optional(),
  row_order: z.number().int().optional(),
  subrow_order: z.array(z.string()).optional(),
  lane_order: z.array(z.string()).optional(),
  assignments: z.record(z.any()).default({}),
}).strict()

const taskFlagsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tasks: z.array(z.object({
    task_source: z.enum(['cleaning', 'work']),
    task_id: z.string().min(1),
    temporarily_skipped: z.boolean(),
    skip_reason: z.string().nullable().optional(),
    bucket: z.string().nullable().optional(),
  })).min(1),
}).strict()

const saveBoardSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mode: z.enum(['board', 'region', 'final']).optional().default('board'),
  rows: z.array(z.object({
    row_key: z.string().min(1),
    row_type: z.enum(['region', 'final_group', 'deferred']),
    row_title: z.string().optional(),
    row_order: z.number().int().optional(),
    subrow_order: z.array(z.string()).optional(),
    lane_order: z.array(z.string()).optional(),
  })).min(1),
  subrows: z.array(z.object({
    row_key: z.string().min(1),
    subrow_key: z.string().min(1),
    subrow_order: z.number().int().optional(),
  })).default([]),
  items: z.array(z.object({
    task_source: z.enum(['cleaning', 'work']),
    task_id: z.string().min(1),
    row_key: z.string().min(1),
    subrow_key: z.string().optional(),
    lane_key: z.string().optional(),
    item_order: z.number().int().optional(),
  })).default([]),
  row_assignments: z.array(z.object({
    row_key: z.string().min(1),
    assignments: z.record(z.any()).default({}),
  })).default([]),
  cleaning_assignments: z.array(z.object({
    task_id: z.string().min(1),
    assignee_id: z.string().min(1).nullable().optional(),
    assignee_assignment_action: z.enum(['assign', 'unassign']).optional(),
    cleaner_id: z.string().min(1).nullable().optional(),
    cleaner_assignment_action: z.enum(['assign', 'unassign']).optional(),
    inspector_id: z.string().min(1).nullable().optional(),
    inspector_assignment_action: z.enum(['assign', 'unassign']).optional(),
    inspection_mode: z.enum(['pending_decision', 'same_day', 'deferred', 'self_complete', 'checked_done']),
    inspection_mode_action: z.literal('set').optional(),
    inspection_scope: z.enum(['inspect_and_hang', 'password_only']).nullable().optional(),
    inspection_due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    status_action: z.enum(['set_keys_hung', 'clear_keys_hung', 'set_completed', 'clear_completed']).optional(),
    keys_hung_undo_receipt: z.string().trim().min(1).max(512).optional(),
    status: z.string().min(1).optional(),
    notification_group_key: z.string().min(1).optional(),
    notification_group_title: z.string().nullable().optional(),
  })).default([]),
  work_assignments: z.array(z.object({
    task_id: z.string().min(1),
    assignee_id: z.string().min(1).nullable().optional(),
    assignee_assignment_action: z.enum(['assign', 'unassign']).optional(),
    title: z.string().optional(),
    summary: z.string().nullable().optional(),
    scheduled_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    status: z.string().optional(),
    urgency: z.enum(['low', 'medium', 'high', 'urgent']).nullable().optional(),
  })).default([]),
  task_flags: z.array(z.object({
    task_source: z.enum(['cleaning', 'work']),
    task_id: z.string().min(1),
    temporarily_skipped: z.boolean(),
    skip_reason: z.string().nullable(),
    bucket: z.string().nullable(),
  })).default([]),
}).strict()

const deleteRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  row_key: z.string().min(1),
  mode: z.enum(['board', 'region', 'final']).optional().default('board'),
}).strict()

router.get('/day', requireAnyPerm(['cleaning.view', 'cleaning.schedule.manage', 'cleaning.task.assign']), async (req, res) => {
  const date = dayOnly((req.query as any)?.date)
  if (!date) return res.status(400).json({ message: 'invalid date' })
  const includeOverdue = String((req.query as any)?.include_overdue || '').trim() === '1'
  const includeUnscheduled = String((req.query as any)?.include_unscheduled || '').trim() !== '0'
  const includeFuture = String((req.query as any)?.include_future || '').trim() === '1'
  try {
    if (!hasPg && !Array.isArray((db as any).cleaningTasks)) {
      return res.json({ date, pool: [], groups: {}, tasks: [], property_followups: [], rows: [], region_rows: [], final_group_rows: [], deferred_rows: [], entry_readiness: { ready_for_final_grouping: true, unresolved_primary_count: 0, pending_inspection_count: 0, skipped_count: 0 } })
    }
    const user = (req as any).user || {}
    const [canAssignTask, canManageLayout, hasGuestReadyNotificationPermission] = await Promise.all([
      userHasAnyPerm(user, ['cleaning.task.assign']),
      userHasAnyPerm(user, ['cleaning.schedule.manage']),
      userHasAnyPerm(user, [GUEST_READY_NOTIFICATION_PERMISSION]),
    ])
    // Use the primary role and the same resource view codes as the existing
    // CRUD reads. Assignment permission alone cannot expose new descriptions or counts.
    const followupDetailScopes = new Set<string>()
    if (canAssignTask) {
      // Sequential lookups share the existing per-role permission snapshot.
      for (const resource of PROPERTY_FOLLOWUP_SOURCE_TYPES) {
        if (await userHasAnyPerm({ role: user.role }, [`${resource}.view`])) followupDetailScopes.add(resource)
      }
    }
    const canManageSchedule = canAssignTask || canManageLayout
    const canManageGuestReadyNotification = isGuestReadyNotificationCustomerServiceRole(user?.role)
      && hasGuestReadyNotificationPermission
    const payload = await buildTaskCenterDay(
      date,
      includeOverdue,
      includeUnscheduled,
      includeFuture,
      canManageSchedule,
      canManageGuestReadyNotification,
      canAssignTask,
      followupDetailScopes,
    )
    return res.json(payload)
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    if (['42P01', '42703'].includes(String(e?.code || ''))) {
      return res.status(503).json({ code: 'guest_ready_notification_schema_not_ready' })
    }
    return res.status(500).json({ message: e?.message || 'task_center_day_failed' })
  }
})

// This route emits work-task events after its transaction.  Require the core
// task schema before any board mutation so a missing marker cannot return a
// successful save while its corresponding realtime events are dropped.
// Task Center's own legacy schema helpers remain outside R5-2A.
router.post('/save-board', requirePerm('cleaning.task.assign'), requireR5TaskRuntimeSchema, async (req, res) => {
  const parsed = saveBoardSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const payload = parsed.data
  const mode = normalizeBoardMode(payload.mode)
  const user = (req as any).user || {}
  const updatedBy = String(user.username || user.sub || '')
  const assignmentsByRow = new Map(payload.row_assignments.map((row) => [row.row_key, row.assignments || {}]))
  const rowMap = new Map<string, {
    row_key: string
    row_type: 'region' | 'final_group' | 'deferred'
    row_title: string
    row_order: number
    assignments: Record<string, any>
    subrow_order: string[]
  }>()
  for (const row of payload.rows) {
    rowMap.set(row.row_key, {
      row_key: row.row_key,
      row_type: row.row_type,
      row_title: row.row_title || rowTitleFromKey(row.row_key),
      row_order: Number(row.row_order || 0),
      assignments: assignmentsByRow.get(row.row_key) || {},
      subrow_order: row.subrow_order || row.lane_order || [],
    })
  }
  for (const subrow of payload.subrows) {
    const row = rowMap.get(subrow.row_key)
    if (row && !row.subrow_order.includes(subrow.subrow_key)) row.subrow_order.push(subrow.subrow_key)
  }
  for (const row of rowMap.values()) {
    if (!row.subrow_order.length) row.subrow_order = [defaultSubrowKey()]
  }
  let maintenanceWorkAssignmentIds = new Set<string>()
  const deepCleaningWorkAssignmentIds = new Set<string>()
  if (hasPg && pgPool && payload.work_assignments.length) {
    try {
      await assertTaskCenterMaintenanceSchemaReady()
      const sourceResult = await pgPool.query(
        `SELECT id::text AS id, source_type
           FROM work_tasks
          WHERE id::text = ANY($1::text[])`,
        [payload.work_assignments.map((item) => item.task_id)],
      )
      for (const row of sourceResult.rows || []) if (String(row.source_type) === 'property_deep_cleaning') deepCleaningWorkAssignmentIds.add(String(row.id))
      maintenanceWorkAssignmentIds = new Set((sourceResult.rows || [])
        .filter((row: any) => String(row.source_type || '') === 'property_maintenance')
        .map((row: any) => String(row.id)))
      for (const assignment of payload.work_assignments) {
        const parsedTaskId = parsePropertyFollowupTaskId(assignment.task_id)
        // A stored task's actual source wins over a misleading ID prefix.
        if (parsedTaskId?.sourceType === 'property_deep_cleaning' && !(sourceResult.rows || []).some((row:any) => String(row.id) === String(assignment.task_id))) deepCleaningWorkAssignmentIds.add(String(assignment.task_id))
        if (parsedTaskId?.sourceType === 'property_maintenance') {
          maintenanceWorkAssignmentIds.add(String(assignment.task_id))
        }
      }
    } catch (e: any) {
      if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
      return res.status(500).json({ message: e?.message || 'task_center_save_board_failed' })
    }
  } else if (payload.work_assignments.length) {
    maintenanceWorkAssignmentIds = new Set((((db as any).workTasks || []) as any[])
      .filter((row: any) => String(row.source_type || '') === 'property_maintenance')
      .map((row: any) => String(row.id)))
  }
  if (!hasPg || !pgPool) for (const row of ((db as any).workTasks || [])) if (String(row.source_type) === 'property_deep_cleaning') deepCleaningWorkAssignmentIds.add(String(row.id))
  const deepCleaningAssignedUserIds = payload.work_assignments.filter(item => deepCleaningWorkAssignmentIds.has(String(item.task_id)) && item.assignee_assignment_action === 'assign').map(item => String(item.assignee_id || '').trim()).filter(Boolean)
  const genericWorkAssignments = payload.work_assignments.filter((item) => !maintenanceWorkAssignmentIds.has(String(item.task_id)) && !deepCleaningWorkAssignmentIds.has(String(item.task_id)))
  const assignedUserIds = assignedTaskExecutorIds({
    cleaningAssignments: payload.cleaning_assignments,
    workAssignments: genericWorkAssignments,
  })
  const maintenanceAssignedUserIds = payload.work_assignments
    .filter((item) => maintenanceWorkAssignmentIds.has(String(item.task_id)) && item.assignee_assignment_action === 'assign')
    .map((item) => String(item.assignee_id || '').trim())
    .filter(Boolean)
  if (!hasPg || !pgPool) {
    const usersById = new Map<string, any>((db.users || []).map((item: any) => [String(item.id), item]))
    const missingMaintenanceUserId = maintenanceAssignedUserIds.find((id) => !usersById.has(id))
    if (missingMaintenanceUserId) return res.status(400).json({ message: '维修执行人员不存在' })
    if (deepCleaningAssignedUserIds.some(id => !usersById.has(id) || !isDeepCleaningExecutorEligibleRoleNames([usersById.get(id)?.role,...(usersById.get(id)?.roles || [])]))) return res.status(400).json({message:'无效的任务执行人员'})
    const invalidId = assignedUserIds.find((id) => {
      const user = usersById.get(id)
      if (!user) return true
      return !isTaskExecutorEligibleRoleNames([
        String(user.role || ''),
        ...((Array.isArray(user.roles) ? user.roles : []).map((role: any) => String(role || ''))),
      ])
    })
    if (invalidId) return res.status(400).json({ message: '无效的任务执行人员' })
  }
  try {
    if (hasPg && pgPool) {
      await ensureCleaningSchemaV2()
      await ensureCleaningInspectionScopeColumn()
      await ensureTaskCenterTables()
      const staffIds = Array.from(new Set([...assignedUserIds, ...maintenanceAssignedUserIds, ...deepCleaningAssignedUserIds]))
      if (staffIds.length) {
        const staffResult = await pgPool.query(
          `SELECT
             u.id::text AS id,
             u.role,
             COALESCE(ARRAY_AGG(DISTINCT ur.role_name) FILTER (WHERE ur.role_name IS NOT NULL), ARRAY[]::text[]) AS roles
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id::text
           WHERE u.id::text = ANY($1::text[])
           GROUP BY u.id`,
          [staffIds],
        )
        const roleNamesById = new Map<string, string[]>()
        for (const row of staffResult.rows || []) {
          const roles = [String(row.role || ''), ...(Array.isArray(row.roles) ? row.roles.map((item: any) => String(item || '')) : [])]
          roleNamesById.set(String(row.id), roles)
        }
        const missingMaintenanceUserId = maintenanceAssignedUserIds.find((id) => !roleNamesById.has(id))
        if (missingMaintenanceUserId) return res.status(400).json({ message: '维修执行人员不存在' })
        if (deepCleaningAssignedUserIds.some(id => !roleNamesById.has(id) || !isDeepCleaningExecutorEligibleRoleNames(roleNamesById.get(id) || []))) return res.status(400).json({message:'无效的任务执行人员'})
        const invalidId = assignedUserIds.find((id) => !isTaskExecutorEligibleRoleNames(roleNamesById.get(id) || []))
        if (invalidId) return res.status(400).json({ message: '无效的任务执行人员' })
      }
      const taskTypeById = new Map<string, {
        task_type: string | null
        property_id: string | null
        task_date: string | null
        inspection_scope: string | null
        has_turnover_counterpart: boolean
      }>()
      if (payload.cleaning_assignments.length) {
        const taskTypeResult = await pgPool.query(
          `SELECT task.id::text AS id,
                  task.task_type,
                  task.property_id::text AS property_id,
                  COALESCE(task.task_date, task.date)::date::text AS task_date,
                  task.inspection_scope,
                  EXISTS (
                    SELECT 1
                    FROM cleaning_tasks AS counterpart
                    WHERE counterpart.id <> task.id
                      AND counterpart.property_id::text = task.property_id::text
                      AND COALESCE(counterpart.task_date, counterpart.date)::date = COALESCE(task.task_date, task.date)::date
                      AND ${activeCleaningTaskWhereSql('counterpart')}
                      AND (
                        (lower(COALESCE(task.task_type, task.type, '')) = 'checkout_clean' AND lower(COALESCE(counterpart.task_type, counterpart.type, '')) = 'checkin_clean')
                        OR
                        (lower(COALESCE(task.task_type, task.type, '')) = 'checkin_clean' AND lower(COALESCE(counterpart.task_type, counterpart.type, '')) = 'checkout_clean')
                      )
                  ) AS has_turnover_counterpart
           FROM cleaning_tasks AS task
           WHERE task.id::text = ANY($1::text[])`,
          [payload.cleaning_assignments.map((item) => item.task_id)],
        )
        for (const row of taskTypeResult.rows || []) {
          taskTypeById.set(String(row.id), {
            task_type: row.task_type ? String(row.task_type) : null,
            property_id: row.property_id ? String(row.property_id) : null,
            task_date: dayOnly(row.task_date),
            inspection_scope: row.inspection_scope ? String(row.inspection_scope) : null,
            has_turnover_counterpart: row.has_turnover_counterpart === true,
          })
        }
        for (const assignment of payload.cleaning_assignments) {
          const taskMeta = taskTypeById.get(String(assignment.task_id))
          const nextScope = assignment.inspection_scope ?? taskMeta?.inspection_scope ?? null
          if (taskMeta?.has_turnover_counterpart && normalizeInspectionScope(nextScope) === 'password_only') {
            return res.status(400).json({ code: 'turnover_requires_inspect_and_hang', message: '同日退房入住任务必须检查后挂钥匙' })
          }
          if (isInspectionModeAllowedForTask({
            taskType: taskMeta?.task_type,
            inspectionScope: nextScope,
            inspectionMode: assignment.inspection_mode,
          })) {
            continue
          }
          return res.status(400).json({ message: '仅改密码任务不能设置为自完成或已检查' })
        }
      }
      const client = await pgPool.connect()
      const eventInputs: Parameters<typeof emitWorkTaskEvent>[0][] = []
      let layoutChanged = false
      let pushNotificationEvents = 0
      let pushNotificationRecipients = 0
      let changedCleaningTasks: any[] = []
      let changedWorkTasks: any[] = []
      const cleaningDiffById = new Map<string, TaskSaveDiff>()
      const workDiffById = new Map<string, TaskSaveDiff>()
      const maintenanceWorkAssignments: Array<{ assignment: any; before: any }> = []
      const cleaningAssignmentById = new Map<string, any>(payload.cleaning_assignments.map((item: any) => [String(item.task_id), item]))
      try {
        await client.query('BEGIN')
        await lockAndValidateTaskCenterAssignmentUsers(client, assignedUserIds, maintenanceAssignedUserIds, deepCleaningAssignedUserIds)
        const turnoverLockKeys = Array.from(new Set(payload.cleaning_assignments
          .map((assignment) => taskTypeById.get(String(assignment.task_id)))
          .filter((task) => !!task?.property_id && !!task?.task_date)
          .map((task) => `${task!.property_id}|${task!.task_date}`)))
          .sort()
        for (const key of turnoverLockKeys) {
          const separator = key.lastIndexOf('|')
          await lockCleaningTurnoverKey(client, key.slice(0, separator), key.slice(separator + 1))
        }
        await materializePropertyFollowupAssignments(
          client,
          payload.date,
          payload.work_assignments,
          updatedBy,
        )
        await materializeLegacyOfflineAssignments(client, payload.date, payload.work_assignments, updatedBy)
        if (payload.cleaning_assignments.length) {
          const beforeResult = await client.query(
            `SELECT id::text AS id,
                    xmin::text AS keys_hung_row_version,
                    task_type,
                    property_id,
                    task_date,
                    cleaner_id,
                    assignee_id,
                    inspector_id,
                    inspection_mode,
                    inspection_scope,
                    inspection_due_date,
                    status
             FROM cleaning_tasks
             WHERE id::text = ANY($1::text[])
             ORDER BY id::text
             FOR UPDATE`,
            [payload.cleaning_assignments.map((item) => item.task_id).sort((a, b) => a.localeCompare(b))],
          )
          const beforeById = new Map<string, any>((beforeResult.rows || []).map((row: any) => [String(row.id), row]))
          for (const assignment of payload.cleaning_assignments) {
            const before = beforeById.get(String(assignment.task_id))
            assertKeysHungUndoReceipt(before, assignment)
            await assertTaskCenterTurnoverInspectionScope(
              client,
              String(assignment.task_id),
              before,
              assignment.inspection_scope ?? before?.inspection_scope ?? null,
            )
            assignment.inspection_due_date = resolveBoardInspectionDueDate({
              inspectionMode: assignment.inspection_mode,
              requestedDueDate: assignment.inspection_due_date,
              previousDueDate: before?.inspection_due_date,
              previousInspectionMode: before?.inspection_mode,
              modeChangeAction: assignment.inspection_mode_action,
            })
            const actionStatus = cleaningStatusFromAction(before, assignment)
            if (actionStatus) {
              ;(assignment as any).status = actionStatus
            } else {
              delete (assignment as any).status
            }
            const diff = buildCleaningSaveDiff(before, assignment)
            if (diff) cleaningDiffById.set(diff.taskId, diff)
          }
        }
        if (payload.work_assignments.length) {
          const beforeResult = await client.query(
            `SELECT id::text AS id,
                    task_kind,
                    source_type,
                    source_id,
                    property_id,
                    title,
                    summary,
                    scheduled_date,
                    assignee_id,
                    status,
                    urgency
             FROM work_tasks
             WHERE id::text = ANY($1::text[])
             ORDER BY id::text
             FOR UPDATE`,
            [payload.work_assignments.map((item) => item.task_id).sort((a, b) => a.localeCompare(b))],
          )
          const beforeById = new Map<string, any>((beforeResult.rows || []).map((row: any) => [String(row.id), row]))
          for (const assignment of payload.work_assignments) {
            delete (assignment as any).status
            const before = beforeById.get(String(assignment.task_id))
            Object.assign(assignment, canonicalizePropertyFollowupAssignmentForSave(assignment, before))
            if (String(before?.source_type || '') === 'property_deep_cleaning') {
              const diff = buildWorkSaveDiff(before, assignment)
              if (diff?.changedFields.some((field) => ['assignee_id', 'scheduled_date', 'status'].includes(field))) {
                const sourceResult = await client.query('SELECT * FROM property_deep_cleaning WHERE id::text=$1 AND deleted_at IS NULL FOR UPDATE', [String(before.source_id)])
                const source = sourceResult.rows?.[0]
                if (!source || !['pending', 'pending_assignment', 'open', 'todo', 'assigned', 'in_progress'].includes(String(source.status || 'pending').toLowerCase())
                  || ['approved', 'closed'].includes(String(source.review_status || '').toLowerCase())) throw new Error('deep_cleaning_workflow_action_required')
                const nextAssignee = assignment.assignee_assignment_action === 'unassign'
                  ? null : assignment.assignee_assignment_action === 'assign' ? nullableText(assignment.assignee_id) : nullableText(source.assignee_id)
                // The existing board eligibility gate validated every newly assigned ID.
                await client.query(
                  `UPDATE property_deep_cleaning SET assignee_id=$2,
                     worker_name=(SELECT COALESCE(NULLIF(display_name,''),NULLIF(username,''),id::text) FROM users WHERE id::text=$2),
                     eta=COALESCE($3::date,eta), status=$4, updated_at=now() WHERE id::text=$1`,
                  [String(before.source_id), nextAssignee, assignment.scheduled_date == null ? null : dayText(assignment.scheduled_date), nextAssignee ? (String(source.status).toLowerCase() === 'in_progress' ? 'in_progress' : 'assigned') : 'pending'],
                )
              }
            }
            if (String(before?.source_type || '') === 'property_maintenance') {
              if (assignment.assignee_assignment_action === 'unassign') {
                assignment.scheduled_date = before?.scheduled_date ?? null
              }
              maintenanceWorkAssignments.push({ assignment, before })
              const diff = buildWorkSaveDiff(before, assignment)
              if (diff) workDiffById.set(diff.taskId, diff)
              continue
            }
            const diff = buildWorkSaveDiff(before, assignment)
            if (diff) workDiffById.set(diff.taskId, diff)
          }
        }
        const rowValues = Array.from(rowMap.values()).map((row) => ({
          row_key: row.row_key,
          row_type: row.row_type,
          row_title: row.row_title,
          row_order: row.row_order,
          assignments: row.assignments,
          lane_order: row.subrow_order,
        }))
        const rowLayoutResult = await client.query(
          `INSERT INTO task_center_board_rows(task_date, board_mode, row_key, row_type, row_title, row_order, assignments, lane_order, updated_by, updated_at)
           SELECT $1::date, $2, x.row_key, x.row_type, x.row_title, x.row_order, x.assignments, x.lane_order, $4, now()
           FROM jsonb_to_recordset($3::jsonb) AS x(
             row_key text,
             row_type text,
             row_title text,
             row_order integer,
             assignments jsonb,
             lane_order jsonb
           )
           ON CONFLICT (task_date, board_mode, row_key)
           DO UPDATE SET row_type=EXCLUDED.row_type, row_title=EXCLUDED.row_title, row_order=EXCLUDED.row_order, assignments=EXCLUDED.assignments, lane_order=EXCLUDED.lane_order, updated_by=EXCLUDED.updated_by, updated_at=now()
           WHERE task_center_board_rows.row_type IS DISTINCT FROM EXCLUDED.row_type
              OR task_center_board_rows.row_title IS DISTINCT FROM EXCLUDED.row_title
              OR task_center_board_rows.row_order IS DISTINCT FROM EXCLUDED.row_order
              OR task_center_board_rows.assignments IS DISTINCT FROM EXCLUDED.assignments
              OR task_center_board_rows.lane_order IS DISTINCT FROM EXCLUDED.lane_order
           RETURNING row_key`,
          [payload.date, mode, JSON.stringify(rowValues), updatedBy],
        )
        if (Number(rowLayoutResult.rowCount || 0) > 0) layoutChanged = true
        if (payload.items.length) {
          const itemLayoutResult = await client.query(
            `INSERT INTO task_center_board_items(task_date, board_mode, task_source, task_id, row_key, lane_key, item_order, updated_by, updated_at)
             SELECT $1::date, $2, x.task_source, x.task_id, x.row_key, x.lane_key, x.item_order, $4, now()
             FROM jsonb_to_recordset($3::jsonb) AS x(
               task_source text,
               task_id text,
               row_key text,
               lane_key text,
               item_order integer
             )
             ON CONFLICT (task_date, board_mode, task_source, task_id)
             DO UPDATE SET row_key=EXCLUDED.row_key, lane_key=EXCLUDED.lane_key, item_order=EXCLUDED.item_order, updated_by=EXCLUDED.updated_by, updated_at=now()
             WHERE task_center_board_items.row_key IS DISTINCT FROM EXCLUDED.row_key
                OR task_center_board_items.lane_key IS DISTINCT FROM EXCLUDED.lane_key
                OR task_center_board_items.item_order IS DISTINCT FROM EXCLUDED.item_order
             RETURNING task_source, task_id`,
            [
              payload.date,
              mode,
              JSON.stringify(payload.items.map((item) => ({
                task_source: item.task_source,
                task_id: item.task_id,
                row_key: item.row_key,
                lane_key: item.subrow_key || item.lane_key || defaultSubrowKey(),
                item_order: Number(item.item_order || 0),
              }))),
              updatedBy,
            ],
          )
          if (Number(itemLayoutResult.rowCount || 0) > 0) layoutChanged = true
        }
          if (payload.cleaning_assignments.length) {
            const result = await client.query(
              `WITH input AS (
                 SELECT *
                 FROM jsonb_to_recordset($1::jsonb) AS x(
                   task_id text,
                   assignee_id text,
                   assignee_assignment_action text,
                   cleaner_id text,
                   cleaner_assignment_action text,
                   inspector_id text,
                   inspector_assignment_action text,
                   inspection_mode text,
                   inspection_scope text,
                   inspection_due_date text,
                   status_action text,
                   status text
                 )
               ), inspection_management_boundaries AS MATERIALIZED (
                 SELECT
                   set_config('mz.inspection_management_closed_task_ids', $2, true) AS closed_setting,
                   set_config('mz.inspection_management_reopened_task_ids', $3, true) AS reopened_setting
               ), resolved AS (
                 SELECT
                   task.id AS existing_task_id,
                   task.status AS old_status,
                   task.cleaner_id AS old_cleaner_id,
                   task.assignee_id AS old_assignee_id,
                   task.inspector_id AS old_inspector_id,
                   task.inspection_mode AS old_inspection_mode,
                   task.inspection_scope AS old_inspection_scope,
                   task.inspection_due_date AS old_inspection_due_date,
                   input.status_action,
                   input.status,
                   CASE
                     WHEN input.cleaner_assignment_action IN ('assign', 'unassign') THEN input.cleaner_id
                     ELSE task.cleaner_id
                   END AS next_cleaner_id,
                   CASE
                     WHEN input.assignee_assignment_action IN ('assign', 'unassign') THEN input.assignee_id
                     WHEN input.cleaner_assignment_action IN ('assign', 'unassign') THEN input.cleaner_id
                     ELSE task.assignee_id
                   END AS next_assignee_id,
                   CASE
                     WHEN COALESCE(input.inspector_assignment_action, '') NOT IN ('assign', 'unassign') THEN task.inspector_id
                     WHEN (input.status_action = 'set_keys_hung' OR lower(COALESCE(task.status, '')) = 'keys_hung') AND input.inspector_id IS NULL
                       THEN task.inspector_id
                     ELSE input.inspector_id
                   END AS next_inspector_id,
                   input.inspection_mode AS next_inspection_mode,
                   input.inspection_scope AS next_inspection_scope,
                   CASE WHEN input.inspection_due_date IS NULL THEN NULL ELSE input.inspection_due_date::date END AS next_inspection_due_date,
                   (
                     lower(COALESCE(task.status, 'pending')) IN ('pending', 'assigned', 'todo', 'unassigned')
                     AND (
                       input.cleaner_assignment_action IN ('assign', 'unassign')
                       OR input.assignee_assignment_action IN ('assign', 'unassign')
                       OR input.inspector_assignment_action IN ('assign', 'unassign')
                       OR task.inspection_mode IS DISTINCT FROM input.inspection_mode
                       OR task.inspection_scope IS DISTINCT FROM input.inspection_scope
                       OR task.inspection_due_date::text IS DISTINCT FROM input.inspection_due_date
                     )
                   ) AS should_auto_status,
                   (
                     lower(COALESCE(task.task_type, task.type, '')) = 'checkin_clean'
                     AND COALESCE(NULLIF(input.inspection_scope, ''), task.inspection_scope, 'inspect_and_hang') IN ('inspect_and_hang', 'password_only')
                   ) AS is_checkin_site_execution
                 FROM cleaning_tasks AS task
                 JOIN input ON task.id::text = input.task_id
                 CROSS JOIN inspection_management_boundaries AS boundaries
                 WHERE boundaries.closed_setting IS NOT NULL
                   AND boundaries.reopened_setting IS NOT NULL
               ), computed AS (
                 SELECT
                   resolved.*,
                   CASE
                     WHEN resolved.status_action IN ('set_keys_hung', 'clear_keys_hung', 'set_completed', 'clear_completed')
                      AND NULLIF(COALESCE(resolved.status, ''), '') IS NOT NULL
                       THEN resolved.status
                     WHEN resolved.should_auto_status THEN
                       CASE
                         WHEN resolved.is_checkin_site_execution THEN
                           CASE
                             WHEN NULLIF(COALESCE(resolved.next_assignee_id, ''), '') IS NOT NULL
                               OR NULLIF(COALESCE(resolved.next_inspector_id, ''), '') IS NOT NULL
                               THEN 'assigned'
                             ELSE 'pending'
                           END
                         ELSE
                           CASE
                             WHEN NULLIF(COALESCE(resolved.next_cleaner_id, ''), '') IS NOT NULL
                               OR NULLIF(COALESCE(resolved.next_assignee_id, ''), '') IS NOT NULL
                               OR NULLIF(COALESCE(resolved.next_inspector_id, ''), '') IS NOT NULL
                               THEN 'assigned'
                             ELSE 'pending'
                           END
                       END
                     ELSE resolved.old_status
                   END AS next_status
                 FROM resolved
               )
               UPDATE cleaning_tasks AS task
               SET cleaner_id = computed.next_cleaner_id,
                   assignee_id = computed.next_assignee_id,
                   inspector_id = computed.next_inspector_id,
                   inspection_mode = computed.next_inspection_mode,
                   inspection_scope = computed.next_inspection_scope,
                   inspection_due_date = computed.next_inspection_due_date,
                   inspection_replaced_by_checkin_task_id = CASE
                     WHEN task.inspection_mode IS DISTINCT FROM computed.next_inspection_mode
                       OR task.inspection_due_date IS DISTINCT FROM computed.next_inspection_due_date
                     THEN NULL
                     ELSE task.inspection_replaced_by_checkin_task_id
                   END,
                   inspection_replaced_original_due_date = CASE
                     WHEN task.inspection_mode IS DISTINCT FROM computed.next_inspection_mode
                       OR task.inspection_due_date IS DISTINCT FROM computed.next_inspection_due_date
                     THEN NULL
                     ELSE task.inspection_replaced_original_due_date
                   END,
                   status = computed.next_status,
                   updated_at = now()
               FROM computed
               WHERE task.id = computed.existing_task_id
                 AND (
                   task.cleaner_id IS DISTINCT FROM computed.next_cleaner_id
                   OR task.assignee_id IS DISTINCT FROM computed.next_assignee_id
                   OR task.inspector_id IS DISTINCT FROM computed.next_inspector_id
                   OR task.inspection_mode IS DISTINCT FROM computed.next_inspection_mode
                   OR task.inspection_scope IS DISTINCT FROM computed.next_inspection_scope
                   OR task.inspection_due_date IS DISTINCT FROM computed.next_inspection_due_date
                   OR (
                     (task.inspection_mode IS DISTINCT FROM computed.next_inspection_mode
                       OR task.inspection_due_date IS DISTINCT FROM computed.next_inspection_due_date)
                     AND (task.inspection_replaced_by_checkin_task_id IS NOT NULL OR task.inspection_replaced_original_due_date IS NOT NULL)
                   )
                   OR task.status IS DISTINCT FROM computed.next_status
                 )
               RETURNING task.*, task.xmin::text AS keys_hung_row_version`,
            [
              JSON.stringify(payload.cleaning_assignments),
              JSON.stringify(payload.cleaning_assignments
                .filter((assignment) => assignmentStatusAction((assignment as any).status_action) === 'set_completed')
                .map((assignment) => String(assignment.task_id))),
              JSON.stringify(payload.cleaning_assignments
                .filter((assignment) => assignmentStatusAction((assignment as any).status_action) === 'clear_completed')
                .map((assignment) => String(assignment.task_id))),
            ],
          )
          changedCleaningTasks = result.rows || []
        }
          const genericWorkAssignments = payload.work_assignments.filter((assignment) => !maintenanceWorkAssignments.some((item) => item.assignment === assignment))
          if (genericWorkAssignments.length) {
            const result = await client.query(
              `UPDATE work_tasks AS task
               SET title = COALESCE(NULLIF(x.title, ''), task.title),
                   summary = x.summary,
                   scheduled_date = CASE WHEN x.scheduled_date IS NULL THEN task.scheduled_date ELSE x.scheduled_date::date END,
                   assignee_id = CASE
                     WHEN x.assignee_assignment_action IN ('assign', 'unassign') THEN x.assignee_id
                     ELSE task.assignee_id
                   END,
                   status = CASE
                     WHEN lower(COALESCE(task.status, 'todo')) IN ('todo', 'assigned')
                       THEN CASE
                         WHEN x.assignee_assignment_action IN ('assign', 'unassign')
                           THEN CASE WHEN NULLIF(COALESCE(x.assignee_id, ''), '') IS NULL THEN 'todo' ELSE 'assigned' END
                         ELSE task.status
                       END
                     ELSE task.status
                   END,
                 urgency = CASE
                   WHEN lower(COALESCE(task.task_kind, '')) = 'offline' THEN task.urgency
                   ELSE COALESCE(NULLIF(x.urgency, ''), task.urgency)
                 END,
                 updated_by = $2,
                 updated_at = now()
               FROM jsonb_to_recordset($1::jsonb) AS x(
                 task_id text,
                 assignee_id text,
                 assignee_assignment_action text,
                 title text,
                 summary text,
               scheduled_date text,
               status text,
               urgency text
             )
             WHERE task.id::text = x.task_id
               AND (
                 task.title IS DISTINCT FROM COALESCE(NULLIF(x.title, ''), task.title)
                 OR task.summary IS DISTINCT FROM x.summary
                 OR task.scheduled_date::text IS DISTINCT FROM CASE WHEN x.scheduled_date IS NULL THEN task.scheduled_date::text ELSE x.scheduled_date END
                   OR (
                     x.assignee_assignment_action IN ('assign', 'unassign')
                     AND task.assignee_id IS DISTINCT FROM x.assignee_id
                   )
                 OR (
                   lower(COALESCE(task.task_kind, '')) <> 'offline'
                   AND task.urgency IS DISTINCT FROM COALESCE(NULLIF(x.urgency, ''), task.urgency)
                 )
                 OR (
                     lower(COALESCE(task.status, 'todo')) IN ('todo', 'assigned')
                     AND x.assignee_assignment_action IN ('assign', 'unassign')
                     AND task.status IS DISTINCT FROM CASE WHEN NULLIF(COALESCE(x.assignee_id, ''), '') IS NULL THEN 'todo' ELSE 'assigned' END
                   )
                 )
             RETURNING task.*`,
            [JSON.stringify(genericWorkAssignments), updatedBy],
          )
          changedWorkTasks = result.rows || []
          if (changedWorkTasks.some((task: any) => String(task.source_type || '') === 'cleaning_offline_tasks') && await hasCleaningOfflineTasksTable()) {
            await client.query(
                `UPDATE cleaning_offline_tasks AS t
                 SET date = w.scheduled_date,
                     title = w.title,
                     content = COALESCE(w.summary, ''),
                     updated_at = now()
               FROM work_tasks w
               WHERE w.source_type = 'cleaning_offline_tasks'
                 AND t.id::text = w.source_id::text
                 AND w.id::text = ANY($1::text[])`,
              [changedWorkTasks.map((task: any) => String(task.id))],
            )
          }
        }
        for (const { assignment, before } of maintenanceWorkAssignments) {
          const projection = await applyTaskCenterMaintenanceAssignment(client, assignment, before, user)
          if (projection) changedWorkTasks.push(projection)
        }
        const workAssigneeIds = Array.from(new Set(changedWorkTasks.map((task: any) => String(task.assignee_id || '').trim()).filter(Boolean)))
        const workAssigneeNames = new Map<string, string>()
        if (workAssigneeIds.length) {
          try {
            const assigneeResult = await client.query(
              `SELECT id::text AS id,
                      COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(username), ''), NULLIF(TRIM(email), ''), id::text) AS name
               FROM users
               WHERE id::text = ANY($1::text[])`,
              [workAssigneeIds],
            )
            for (const row of assigneeResult?.rows || []) {
              workAssigneeNames.set(String(row.id), String(row.name || row.id || ''))
            }
          } catch {}
        }
        for (const task of changedWorkTasks) {
          const diff = workDiffById.get(String(task.id))
          if (!diff) continue
          const recipients = uniqTextList(diff.pushRecipientUserIds)
          if (!diff.pushChanges.length || !recipients.length) continue
          const assigneeId = String(task.assignee_id || '').trim()
          const actorId = String(user.sub || '').trim()
          const taskDate = task.scheduled_date ? String(task.scheduled_date).slice(0, 10) : payload.date
          const taskTitle = String(task.title || '').trim() || '线下任务'
          const taskSummary = String(task.summary || '').trim()
          const assigneeName = workAssigneeNames.get(assigneeId) || assigneeId
          try {
            const notificationResult = await emitNotificationEvent(
              {
                type: 'WORK_TASK_UPDATED',
                policyKey: 'work_task_updated',
                entity: 'work_task',
                entityId: String(task.id),
                propertyId: task.property_id ? String(task.property_id) : undefined,
                updatedAt: String(task.updated_at || '').trim() || new Date().toISOString(),
                title: '任务安排已更新',
                body: [
                  taskChangeBody(diff.pushChanges),
                  `任务：${taskTitle}`,
                  taskSummary ? `内容：${taskSummary}` : '',
                  `日期：${taskDate}`,
                ].filter(Boolean).join('\n'),
                changes: diff.pushChanges,
                data: {
                  entity: 'work_task',
                  entityId: String(task.id),
                  action: 'open_work_task',
                  kind: 'work_task_updated',
                  task_id: String(task.id),
                  task_title: taskTitle,
                  task_summary: taskSummary || null,
                  task_date: taskDate,
                  assignee_id: assigneeId,
                  assignee_name: assigneeName,
                  status: task.status,
                  ...(lower(task.task_kind) === 'offline' ? {} : { urgency: task.urgency }),
                },
                priority: diff.priority,
                actorUserId: actorId || null,
                recipientUserIds: recipients,
              },
              { operationId: uuid(), pgClient: client },
            )
            if (Number((notificationResult as any)?.sent || 0) > 0) {
              pushNotificationEvents += 1
              pushNotificationRecipients += Number((notificationResult as any).sent || 0)
            }
          } catch {}
        }
        if (payload.task_flags.length) {
          await client.query(
            `INSERT INTO task_center_task_flags(task_date, task_source, task_id, temporarily_skipped, skip_reason, bucket, updated_by, updated_at)
             SELECT $1::date, x.task_source, x.task_id, x.temporarily_skipped, x.skip_reason, x.bucket, $3, now()
             FROM jsonb_to_recordset($2::jsonb) AS x(
               task_source text,
               task_id text,
               temporarily_skipped boolean,
               skip_reason text,
               bucket text
             )
             ON CONFLICT (task_date, task_source, task_id)
             DO UPDATE SET temporarily_skipped=EXCLUDED.temporarily_skipped, skip_reason=EXCLUDED.skip_reason, bucket=EXCLUDED.bucket, updated_by=EXCLUDED.updated_by, updated_at=now()
             WHERE task_center_task_flags.temporarily_skipped IS DISTINCT FROM EXCLUDED.temporarily_skipped
                OR task_center_task_flags.skip_reason IS DISTINCT FROM EXCLUDED.skip_reason
                OR task_center_task_flags.bucket IS DISTINCT FROM EXCLUDED.bucket`,
            [payload.date, JSON.stringify(payload.task_flags), updatedBy],
          )
        }
        const actorId = String(user.sub || '').trim()
        const cleaningNotificationGroups = new Map<string, CleaningNotificationGroup>()
        const cleaningNotificationPriorityRank: Record<NonNullable<CleaningNotificationGroup['priority']>, number> = { low: 1, medium: 2, high: 3 }
        for (const task of changedCleaningTasks) {
          const diff = cleaningDiffById.get(String(task.id))
          if (!diff) continue
          const taskId = String(task.id)
          if (diff.pushChanges.length && diff.pushRecipientUserIds.length) {
            const assignment = cleaningAssignmentById.get(taskId) || {}
            const groupKey = text(assignment.notification_group_key) || taskId
            const groupTitle = nullableText(assignment.notification_group_title)
            let group = cleaningNotificationGroups.get(groupKey)
            if (!group) {
              group = {
                key: groupKey,
                title: groupTitle,
                tasks: [],
                changes: [],
                recipientUserIds: [],
                priority: undefined,
              }
              cleaningNotificationGroups.set(groupKey, group)
            }
            if (!group.title && groupTitle) group.title = groupTitle
            group.tasks.push(task)
            group.changes.push(...diff.pushChanges)
            group.recipientUserIds.push(...diff.pushRecipientUserIds)
            if (
              diff.priority
              && (!group.priority || cleaningNotificationPriorityRank[diff.priority] > cleaningNotificationPriorityRank[group.priority])
            ) {
              group.priority = diff.priority
            }
          }
          const membershipChanged = diff.changedFields.some((field) => [
            'cleaner_id',
            'assignee_id',
            'inspector_id',
            'inspection_mode',
            'inspection_scope',
            'inspection_due_date',
          ].includes(field))
          eventInputs.push({
            taskId: `cleaning_task:${taskId}`,
            sourceType: 'cleaning_tasks',
            sourceRefIds: [taskId],
            eventType: membershipChanged ? 'TASK_ASSIGNMENT_CHANGED' : 'TASK_UPDATED',
            changeScope: membershipChanged ? 'membership' : 'list',
            changedFields: diff.changedFields,
            patch: {
              cleaner_id: task.cleaner_id ?? null,
              assignee_id: task.assignee_id ?? null,
              inspector_id: task.inspector_id ?? null,
              inspection_mode: task.inspection_mode ?? null,
              inspection_scope: normalizeInspectionScope((task as any).inspection_scope),
              inspection_due_date: task.inspection_due_date ?? null,
              status: task.status,
            },
            payload: diff.arrangementRevision ? {
              arrangement_revision: {
                ...diff.arrangementRevision,
                guest_ready_requirement_version: Number(task.guest_ready_checkin_requirement_version || 0),
              },
            } : undefined,
            causedByUserId: String(user.sub || '').trim() || null,
            visibilityHints: buildCleaningTaskVisibilityHints(task),
          })
        }
        for (const group of cleaningNotificationGroups.values()) {
          const firstTask = group.tasks[0]
          if (!firstTask) continue
          const changes = uniqTextList(group.changes)
          const recipients = uniqTextList(group.recipientUserIds)
          if (!changes.length || !recipients.length) continue
          const taskIds = uniqTextList(group.tasks.map((task: any) => task.id))
          const taskTypes = uniqTextList(group.tasks.map((task: any) => task.task_type))
          const title = group.tasks.length > 1
            ? `${group.title || '清洁任务'}安排已更新`
            : `${cleaningTaskLabel(firstTask.task_type)}安排已更新`
          try {
            const notificationResult = await emitNotificationEvent(
              {
                type: 'CLEANING_TASK_UPDATED',
                policyKey: 'task_requirements_changed',
                entity: 'cleaning_task',
                entityId: String(firstTask.id),
                propertyId: firstTask.property_id ? String(firstTask.property_id) : undefined,
                updatedAt: String(firstTask.updated_at || '').trim() || new Date().toISOString(),
                changes,
                title,
                body: taskChangeBody(changes),
                data: {
                  entity: 'cleaning_task',
                  entityId: String(firstTask.id),
                  action: 'open_task',
                  kind: 'cleaning_task_updated',
                  group_key: group.key,
                  group_title: group.title || null,
                  task_id: String(firstTask.id),
                  task_ids: taskIds,
                  task_type: firstTask.task_type || null,
                  task_types: taskTypes,
                  task_date: firstTask.task_date ? String(firstTask.task_date).slice(0, 10) : null,
                  assignee_id: firstTask.assignee_id || null,
                  cleaner_id: firstTask.cleaner_id || null,
                  inspector_id: firstTask.inspector_id || null,
                  status: firstTask.status,
                },
                priority: group.priority,
                actorUserId: actorId || null,
                excludeActor: false,
                recipientUserIds: recipients,
              },
              { operationId: uuid(), pgClient: client },
            )
            if (Number((notificationResult as any)?.sent || 0) > 0) {
              pushNotificationEvents += 1
              pushNotificationRecipients += Number((notificationResult as any).sent || 0)
            }
          } catch (error: any) {
            console.error(`[task-center] cleaning_assignment_notification_failed group_key=${group.key} task_ids=${taskIds.join(',')} message=${String(error?.message || error || '')}`)
          }
        }
        const deferredInspectionConflictTaskIds = changedCleaningTasks
          .filter((task) => {
            const diff = cleaningDiffById.get(String(task.id))
            return !!diff && isDeferredInspectionCheckinConflictRelevantChange(diff.changedFields)
          })
          .map((task) => String(task.id || '').trim())
          .filter(Boolean)
        if (deferredInspectionConflictTaskIds.length) {
          await reconcileDeferredInspectionCheckinReplacement({
            taskIds: deferredInspectionConflictTaskIds,
            actorUserId: actorId || null,
            pgClient: client,
          })
          const conflictAlertResult = await emitDeferredInspectionCheckinConflictAlerts({
            taskIds: deferredInspectionConflictTaskIds,
            actorUserId: actorId || null,
            pgClient: client,
          })
          if (Number(conflictAlertResult?.sent || 0) > 0) {
            pushNotificationEvents += 1
            pushNotificationRecipients += Number(conflictAlertResult.sent || 0)
          }
        }
        for (const task of changedWorkTasks) {
          const diff = workDiffById.get(String(task.id))
          if (!diff) continue
          eventInputs.push({
            taskId: String(task.id),
            sourceType: String(task.source_type || 'work_tasks'),
            sourceRefIds: [String(task.source_id || task.id)],
            eventType: diff.changedFields.includes('assignee_id') ? 'TASK_ASSIGNMENT_CHANGED' : 'TASK_UPDATED',
            changeScope: diff.changedFields.includes('assignee_id') ? 'membership' : 'list',
            changedFields: diff.changedFields,
            patch: {
              title: task.title ?? '',
              summary: task.summary ?? null,
              scheduled_date: task.scheduled_date ? String(task.scheduled_date).slice(0, 10) : null,
              assignee_id: task.assignee_id ?? null,
              status: task.status,
              ...(lower(task.task_kind) === 'offline' ? {} : { urgency: task.urgency ?? null }),
            },
            payload: {
              task_title: task.title ?? '',
              task_summary: task.summary ?? null,
              task_date: task.scheduled_date ? String(task.scheduled_date).slice(0, 10) : null,
            },
            causedByUserId: String(user.sub || '').trim() || null,
            visibilityHints: buildWorkTaskVisibilityHints(task),
          })
        }
        await client.query('COMMIT')
      } catch (error) {
        try { await client.query('ROLLBACK') } catch {}
        throw error
      } finally {
        client.release()
      }
      if (eventInputs.length) {
        void Promise.allSettled(eventInputs.map((eventInput) => emitWorkTaskEvent(eventInput)))
          .then((results) => {
            const failed = results.filter((item) => item.status === 'rejected')
            if (failed.length) console.error(`[task-center] background_event_emit_failed count=${failed.length}`)
          })
          .catch((error: any) => {
            console.error(`[task-center] background_event_emit_failed message=${String(error?.message || error || '')}`)
          })
      }
      const keysHungUndoReceipts = changedCleaningTasks.flatMap((task) => {
        const assignment = cleaningAssignmentById.get(String(task.id))
        const arrangementRevision = cleaningDiffById.get(String(task.id))?.arrangementRevision
        if (
          assignmentStatusAction(assignment?.status_action) !== 'set_keys_hung'
          || lower(arrangementRevision?.before?.status) === 'keys_hung'
          || lower(arrangementRevision?.after?.status) !== 'keys_hung'
          || lower(task.status) !== 'keys_hung'
        ) return []
        const receipt = encodeKeysHungUndoReceipt(task.id, task.keys_hung_row_version)
        return receipt ? [{ task_id: String(task.id), receipt }] : []
      })
      return res.json({
        ok: true,
        rows: rowMap.size,
        items: payload.items.length,
        cleaning_assignments: payload.cleaning_assignments.length,
        work_assignments: payload.work_assignments.length,
        changed_tasks: {
          cleaning: changedCleaningTasks.length,
          work: changedWorkTasks.length,
          total: changedCleaningTasks.length + changedWorkTasks.length,
        },
        push_notifications: {
          events: pushNotificationEvents,
          recipients: pushNotificationRecipients,
        },
        realtime_events: eventInputs.length,
        layout_changed: layoutChanged,
        keys_hung_undo_receipts: keysHungUndoReceipts,
      })
    }

    const guardedMemoryUndo = payload.cleaning_assignments.find((assignment) => text((assignment as any).keys_hung_undo_receipt))
    if (guardedMemoryUndo) {
      return res.status(409).json({
        code: 'keys_hung_undo_conflict',
        task_id: String(guardedMemoryUndo.task_id),
        refresh_required: true,
      })
    }

    const memoryCleaningById = new Map((((db as any).cleaningTasks || []) as any[])
      .map((task) => [String(task.id), task]))
    for (const assignment of payload.cleaning_assignments) {
      const before = memoryCleaningById.get(String(assignment.task_id)) as any
      const nextScope = assignment.inspection_scope ?? before?.inspection_scope ?? null
      if (
        before
        && cleaningTaskHasTurnoverCounterpart(before, ((db as any).cleaningTasks || []) as any[])
        && normalizeInspectionScope(nextScope) === 'password_only'
      ) {
        return res.status(400).json({ code: 'turnover_requires_inspect_and_hang', message: '同日退房入住任务必须检查后挂钥匙' })
      }
      if (!isInspectionModeAllowedForTask({
        taskType: before?.task_type ?? before?.type,
        inspectionScope: nextScope,
        inspectionMode: assignment.inspection_mode,
      })) {
        return res.status(400).json({ message: '仅改密码任务不能设置为自完成或已检查' })
      }
      assignment.inspection_due_date = resolveBoardInspectionDueDate({
        inspectionMode: assignment.inspection_mode,
        requestedDueDate: assignment.inspection_due_date,
        previousDueDate: before?.inspection_due_date,
        previousInspectionMode: before?.inspection_mode,
        modeChangeAction: assignment.inspection_mode_action,
      })
    }
    for (const row of rowMap.values()) {
      memoryBoardRows.set(`${payload.date}|${mode}|${row.row_key}`, {
        row_key: row.row_key,
        board_mode: mode,
        row_type: row.row_type,
        row_title: row.row_title,
        row_order: row.row_order,
        assignments: row.assignments,
        subrow_order: row.subrow_order,
      })
    }
    for (const item of payload.items) {
      memoryBoardItems.set(`${payload.date}|${mode}|${item.task_source}|${item.task_id}`, {
        task_source: item.task_source,
        task_id: item.task_id,
        row_key: item.row_key,
        subrow_key: item.subrow_key || item.lane_key || defaultSubrowKey(),
        item_order: Number(item.item_order || 0),
      })
    }
      const cleaningById = new Map(payload.cleaning_assignments.map((item) => [item.task_id, item]))
      for (const task of ((db as any).cleaningTasks || []) as any[]) {
        const assignment = cleaningById.get(String(task.id))
        if (!assignment) continue
        const beforeStatus = task.status
        const touchingAssignees = !!(
          assignmentAction((assignment as any).cleaner_assignment_action)
          || assignmentAction((assignment as any).assignee_assignment_action)
          || assignmentAction((assignment as any).inspector_assignment_action)
          || task.inspection_mode !== assignment.inspection_mode
          || task.inspection_scope !== assignment.inspection_scope
          || dayText(task.inspection_due_date) !== dayText(assignment.inspection_due_date)
        )
        if (assignmentAction((assignment as any).cleaner_assignment_action)) {
          task.cleaner_id = (assignment as any).cleaner_id ?? null
          task.assignee_id = (assignment as any).cleaner_id ?? null
        }
        if (assignmentAction((assignment as any).assignee_assignment_action)) {
          task.assignee_id = (assignment as any).assignee_id ?? null
        }
        if (assignmentAction((assignment as any).inspector_assignment_action)) {
          task.inspector_id = (assignment as any).inspector_id ?? null
        }
        task.inspection_mode = assignment.inspection_mode
        task.inspection_scope = assignment.inspection_scope
        task.inspection_due_date = assignment.inspection_due_date
        if (assignmentStatusAction((assignment as any).status_action) && (assignment as any).status) {
          task.status = (assignment as any).status
        } else if (touchingAssignees && isAutoAssignableCleaningStatus(beforeStatus)) {
          task.status = autoCleaningAssignmentStatus({
            task_type: task.task_type ?? task.type,
            inspection_scope: task.inspection_scope,
            assignee_id: task.assignee_id,
            cleaner_id: task.cleaner_id,
            inspector_id: task.inspector_id,
          })
        }
      }
    const memoryPropertyAssignmentIds = new Set(payload.work_assignments
      .map((item) => parsePropertyFollowupTaskId(item.task_id))
      .filter((item): item is NonNullable<ReturnType<typeof parsePropertyFollowupTaskId>> => !!item)
      .map((item) => propertyFollowupTaskId(item.sourceType, item.sourceId)))
    if (memoryPropertyAssignmentIds.size) {
      const candidates = await loadPropertyFollowupCandidates(payload.date)
      const selected = candidates.filter((candidate) => memoryPropertyAssignmentIds.has(candidate.task_id))
      if (selected.length !== memoryPropertyAssignmentIds.size) throw new Error('property_followup_not_available')
      const memoryWorkTasks = (((db as any).workTasks || []) as any[])
      for (const candidate of selected) {
        if (memoryWorkTasks.some((task) => String(task.id) === candidate.task_id)) continue
        memoryWorkTasks.push({
          id: candidate.task_id,
          task_kind: candidate.task_kind,
          source_type: candidate.source_type,
          source_id: candidate.source_id,
          property_id: candidate.property_id,
          title: candidate.__work_title,
          summary: candidate.__work_summary,
          scheduled_date: candidate.scheduled_date || candidate.task_date,
          assignee_id: candidate.assignee_id,
          status: candidate.status,
          urgency: candidate.urgency || 'medium',
        })
      }
    }
    const memoryWorkTasks = (((db as any).workTasks || []) as any[])
    const memoryOfflineTasks = (((db as any).cleaningOfflineTasks || []) as any[])
    for (const assignment of payload.work_assignments) {
      const taskId = String(assignment.task_id || '').trim()
      const sourceId = legacyOfflineSourceId(taskId)
      if (!sourceId || memoryWorkTasks.some((task) => String(task.id) === taskId)) continue
      const source = memoryOfflineTasks.find((task) => String(task.id) === sourceId)
      const sourceStatus = lower(source?.status)
      const assignmentActionValue = String((assignment as any).assignee_assignment_action || '').trim()
      if (!source
        || dayOnly(source.date) !== payload.date
        || ['cancelled', 'canceled', 'closed'].includes(sourceStatus)
        || (['done', 'completed', 'ready'].includes(sourceStatus) && !!assignmentActionValue)) {
        throw new Error('offline_task_not_available')
      }
      memoryWorkTasks.push({
        id: taskId,
        task_kind: 'offline',
        source_type: 'cleaning_offline_tasks',
        source_id: sourceId,
        property_id: source.property_id || null,
        title: source.title || '',
        summary: source.content || null,
        scheduled_date: dayOnly(source.date),
        assignee_id: source.assignee_id || null,
        status: ['done', 'completed', 'ready'].includes(lower(source.status))
          ? 'done'
          : source.assignee_id ? 'assigned' : 'todo',
      })
    }
    const workById = new Map(payload.work_assignments.map((item) => [item.task_id, item]))
      for (const task of (((db as any).workTasks || []) as any[])) {
        const assignment = workById.get(String(task.id))
        if (!assignment) continue
        if (String(task.source_type || '') === 'property_deep_cleaning') {
          const diff = buildWorkSaveDiff(task, assignment)
          if (diff?.changedFields.some((field) => ['assignee_id', 'scheduled_date', 'status'].includes(field))) {
            const source = (((db as any).propertyDeepCleaning || []) as any[]).find((item) => String(item.id) === String(task.source_id))
            if (!source || !['pending', 'pending_assignment', 'open', 'todo', 'assigned', 'in_progress'].includes(String(source.status || 'pending').toLowerCase())
              || ['approved', 'closed'].includes(String(source.review_status || '').toLowerCase())) throw new Error('deep_cleaning_workflow_action_required')
            const nextAssignee = assignment.assignee_assignment_action === 'unassign' ? null
              : assignment.assignee_assignment_action === 'assign' ? nullableText(assignment.assignee_id) : nullableText(source.assignee_id)
            const assignedUser = (db.users || []).find((item: any) => String(item.id) === nextAssignee) as any
            source.assignee_id = nextAssignee
            source.worker_name = assignedUser?.display_name || assignedUser?.username || nextAssignee
            source.status = nextAssignee ? (String(source.status).toLowerCase() === 'in_progress' ? 'in_progress' : 'assigned') : 'pending'
            if (assignment.scheduled_date != null) source.eta = dayOnly(assignment.scheduled_date)
          }
        }
        if (String(task.source_type || '') === 'property_maintenance') {
          const assignmentActionValue = String((assignment as any).assignee_assignment_action || '').trim()
          if (!assignmentActionValue) continue
          const source = (((db as any).propertyMaintenance || []) as any[])
            .find((item: any) => String(item.id) === String(task.source_id))
          if (!source) throw new Error('maintenance_not_found')
          applyMemoryTaskCenterMaintenanceAssignment(source, task, assignment, String(user.sub || '').trim())
          continue
        }
        if (assignmentAction((assignment as any).assignee_assignment_action)) {
          task.assignee_id = (assignment as any).assignee_id ?? null
          if (['todo', 'assigned'].includes(String(task.status || 'todo').toLowerCase())) task.status = (assignment as any).assignee_id ? 'assigned' : 'todo'
        }
      }
    for (const task of payload.task_flags) {
      memoryTaskFlags.set(`${payload.date}|${task.task_source}|${task.task_id}`, {
        task_source: task.task_source,
        task_id: task.task_id,
        temporarily_skipped: task.temporarily_skipped,
        skip_reason: task.skip_reason,
        bucket: task.bucket,
      })
    }
    return res.json({ ok: true, rows: rowMap.size, items: payload.items.length, keys_hung_undo_receipts: [] })
  } catch (e: any) {
    if (sendMaintenanceRuntimeSchemaNotReady(res, e)) return
    if (e?.message === 'deep_cleaning_workflow_action_required') return res.status(409).json({ code: 'deep_cleaning_workflow_action_required' })
    const inspectionConflict = inspectionAssignmentConflictPayload(e)
    if (inspectionConflict) return res.status(409).json(inspectionConflict)
    if (e?.message === 'inspection_due_date_required') {
      return res.status(400).json({ message: '延期检查必须选择检查日期', code: 'inspection_due_date_required' })
    }
    if (e?.message === 'inspection_mode_change_confirmation_required') {
      return res.status(400).json({ message: '请在任务详情中明确修改延期检查安排', code: 'inspection_mode_change_confirmation_required' })
    }
    if (e?.message === 'turnover_requires_inspect_and_hang') {
      return res.status(400).json({ message: '同日退房入住任务必须检查后挂钥匙', code: 'turnover_requires_inspect_and_hang' })
    }
    if (e?.message === 'property_followup_not_available') {
      return res.status(409).json({ message: '房源待办已变化，请刷新后重试', code: 'property_followup_not_available' })
    }
    if (e?.message === 'offline_task_not_available') {
      return res.status(409).json({ message: '线下任务已变化，请刷新后重试', code: 'offline_task_not_available' })
    }
    if (e?.message === 'keys_hung_undo_conflict') {
      return res.status(409).json({
        code: 'keys_hung_undo_conflict',
        task_id: String(e?.taskId || ''),
        refresh_required: true,
      })
    }
    if (e?.message === 'maintenance_assignee_not_found') {
      return res.status(400).json({ message: '维修执行人员不存在', code: 'maintenance_assignee_not_found' })
    }
    if (e?.message === 'task_assignee_invalid') {
      return res.status(400).json({ message: '无效的任务执行人员', code: 'task_assignee_invalid' })
    }
    return res.status(500).json({ message: e?.message || 'task_center_save_board_failed' })
  }
})

router.post('/layout', requirePerm('cleaning.task.assign'), async (req, res) => {
  const parsed = layoutSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const date = parsed.data.date
  const mode = normalizeBoardMode(parsed.data.mode)
  const rows = parsed.data.rows || []
  const subrows = parsed.data.subrows || []
  const items = parsed.data.items || []
  const user = (req as any).user || {}
  const rowMap = new Map<string, {
    row_key: string
    row_type: 'region' | 'final_group' | 'deferred'
    row_title?: string
    row_order?: number
    subrow_order: string[]
  }>()
  for (const row of rows) {
    rowMap.set(row.row_key, {
      row_key: row.row_key,
      row_type: row.row_type,
      row_title: row.row_title,
      row_order: row.row_order,
      subrow_order: row.subrow_order || row.lane_order || [],
    })
  }
  for (const subrow of subrows) {
    const hit = rowMap.get(subrow.row_key) || {
      row_key: subrow.row_key,
      row_type: (subrow.row_key === DEFERRED_ROW_KEY || subrow.row_key === DEFERRED_INSPECTION_ROW_KEY) ? 'deferred' : (subrow.row_key.startsWith('group:') ? 'final_group' : 'region'),
      row_title: rowTitleFromKey(subrow.row_key),
      row_order: undefined,
      subrow_order: [],
    }
    if (!hit.subrow_order.includes(subrow.subrow_key)) hit.subrow_order.push(subrow.subrow_key)
    rowMap.set(subrow.row_key, hit)
  }
  for (const row of rowMap.values()) {
    if (!row.subrow_order.length) row.subrow_order = [defaultSubrowKey()]
  }
  try {
    if (hasPg && pgPool) {
      await ensureTaskCenterTables()
      const client = await pgPool.connect()
      try {
        await client.query('BEGIN')
        const rowValues = Array.from(rowMap.values()).map((row) => ({
          row_key: row.row_key,
          row_type: row.row_type,
          row_title: row.row_title || rowTitleFromKey(row.row_key),
          row_order: Number(row.row_order || 0),
          lane_order: row.subrow_order || [],
        }))
        if (rowValues.length) {
          await client.query(
            `INSERT INTO task_center_board_rows(task_date, board_mode, row_key, row_type, row_title, row_order, assignments, lane_order, updated_by, updated_at)
             SELECT $1::date, $2, x.row_key, x.row_type, x.row_title, x.row_order, '{}'::jsonb, x.lane_order, $4, now()
             FROM jsonb_to_recordset($3::jsonb) AS x(
               row_key text,
               row_type text,
               row_title text,
               row_order integer,
               lane_order jsonb
             )
             ON CONFLICT (task_date, board_mode, row_key)
             DO UPDATE SET row_type=EXCLUDED.row_type, row_title=EXCLUDED.row_title, row_order=EXCLUDED.row_order, lane_order=EXCLUDED.lane_order, updated_by=EXCLUDED.updated_by, updated_at=now()`,
            [date, mode, JSON.stringify(rowValues), String(user.username || user.sub || '')],
          )
        }
        if (items.length) {
          await client.query(
            `INSERT INTO task_center_board_items(task_date, board_mode, task_source, task_id, row_key, lane_key, item_order, updated_by, updated_at)
             SELECT $1::date, $2, x.task_source, x.task_id, x.row_key, x.lane_key, x.item_order, $4, now()
             FROM jsonb_to_recordset($3::jsonb) AS x(
               task_source text,
               task_id text,
               row_key text,
               lane_key text,
               item_order integer
             )
             ON CONFLICT (task_date, board_mode, task_source, task_id)
             DO UPDATE SET row_key=EXCLUDED.row_key, lane_key=EXCLUDED.lane_key, item_order=EXCLUDED.item_order, updated_by=EXCLUDED.updated_by, updated_at=now()`,
            [
              date,
              mode,
              JSON.stringify(items.map((item) => ({
                task_source: item.task_source,
                task_id: item.task_id,
                row_key: item.row_key,
                lane_key: item.subrow_key || item.lane_key || defaultSubrowKey(),
                item_order: Number(item.item_order || 0),
              }))),
              String(user.username || user.sub || ''),
            ],
          )
        }
        await client.query('COMMIT')
      } catch (e) {
        try { await client.query('ROLLBACK') } catch {}
        throw e
      } finally {
        client.release()
      }
      return res.json({ ok: true, updated: items.length })
    }
    for (const row of rowMap.values()) {
      memoryBoardRows.set(`${date}|${mode}|${row.row_key}`, {
        row_key: row.row_key,
        board_mode: mode,
        row_type: row.row_type,
        row_title: row.row_title || rowTitleFromKey(row.row_key),
        row_order: Number(row.row_order || 0),
        assignments: memoryBoardRows.get(`${date}|${mode}|${row.row_key}`)?.assignments || {},
        subrow_order: row.subrow_order || [],
      })
    }
    for (const item of items) {
      memoryBoardItems.set(`${date}|${mode}|${item.task_source}|${item.task_id}`, {
        task_source: item.task_source,
        task_id: item.task_id,
        row_key: item.row_key,
        subrow_key: item.subrow_key || item.lane_key || defaultSubrowKey(),
        item_order: Number(item.item_order || 0),
      })
    }
    return res.json({ ok: true, updated: items.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'task_center_layout_failed' })
  }
})

router.post('/row-assignments', requirePerm('cleaning.task.assign'), async (req, res) => {
  const parsed = rowAssignmentsSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const payload = parsed.data
  const user = (req as any).user || {}
  const mode = normalizeBoardMode(payload.mode)
  try {
    if (hasPg && pgPool) {
      await ensureTaskCenterTables()
      await pgPool.query(
        `INSERT INTO task_center_board_rows(task_date, board_mode, row_key, row_type, row_title, row_order, assignments, lane_order, updated_by, updated_at)
         VALUES($1::date, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, now())
         ON CONFLICT (task_date, board_mode, row_key)
         DO UPDATE SET row_type=EXCLUDED.row_type, row_title=EXCLUDED.row_title, row_order=EXCLUDED.row_order, assignments=EXCLUDED.assignments, lane_order=EXCLUDED.lane_order, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [
          payload.date,
          mode,
          payload.row_key,
          payload.row_type || ((payload.row_key === DEFERRED_ROW_KEY || payload.row_key === DEFERRED_INSPECTION_ROW_KEY) ? 'deferred' : (payload.row_key.startsWith('group:') ? 'final_group' : 'region')),
          payload.row_title || rowTitleFromKey(payload.row_key),
          Number(payload.row_order || 0),
          JSON.stringify(payload.assignments || {}),
          JSON.stringify(payload.subrow_order || payload.lane_order || [defaultSubrowKey()]),
          String(user.username || user.sub || ''),
        ],
      )
      return res.json({ ok: true })
    }
    memoryBoardRows.set(`${payload.date}|${mode}|${payload.row_key}`, {
      row_key: payload.row_key,
      board_mode: mode,
      row_type: payload.row_type || ((payload.row_key === DEFERRED_ROW_KEY || payload.row_key === DEFERRED_INSPECTION_ROW_KEY) ? 'deferred' : (payload.row_key.startsWith('group:') ? 'final_group' : 'region')),
      row_title: payload.row_title || rowTitleFromKey(payload.row_key),
      row_order: Number(payload.row_order || 0),
      assignments: payload.assignments || {},
      subrow_order: payload.subrow_order || payload.lane_order || [defaultSubrowKey()],
    })
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'task_center_row_assignments_failed' })
  }
})

router.post('/task-flags', requirePerm('cleaning.task.assign'), async (req, res) => {
  const parsed = taskFlagsSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const user = (req as any).user || {}
  try {
    if (hasPg && pgPool) {
      await ensureTaskCenterTables()
      const client = await pgPool.connect()
      try {
        await client.query('BEGIN')
        for (const task of parsed.data.tasks) {
          await client.query(
            `INSERT INTO task_center_task_flags(task_date, task_source, task_id, temporarily_skipped, skip_reason, bucket, updated_by, updated_at)
             VALUES($1::date, $2, $3, $4, $5, $6, $7, now())
             ON CONFLICT (task_date, task_source, task_id)
             DO UPDATE SET temporarily_skipped=EXCLUDED.temporarily_skipped, skip_reason=EXCLUDED.skip_reason, bucket=EXCLUDED.bucket, updated_by=EXCLUDED.updated_by, updated_at=now()`,
            [parsed.data.date, task.task_source, task.task_id, task.temporarily_skipped, task.skip_reason || null, task.bucket || null, String(user.username || user.sub || '')],
          )
        }
        await client.query('COMMIT')
      } catch (e) {
        try { await client.query('ROLLBACK') } catch {}
        throw e
      } finally {
        client.release()
      }
      return res.json({ ok: true, updated: parsed.data.tasks.length })
    }
    for (const task of parsed.data.tasks) {
      memoryTaskFlags.set(`${parsed.data.date}|${task.task_source}|${task.task_id}`, {
        task_source: task.task_source,
        task_id: task.task_id,
        temporarily_skipped: task.temporarily_skipped,
        skip_reason: task.skip_reason || null,
        bucket: task.bucket || null,
      })
    }
    return res.json({ ok: true, updated: parsed.data.tasks.length })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'task_center_task_flags_failed' })
  }
})

async function createBoardRow(req: any, res: any) {
  const date = dayOnly((req.body || {}).date)
  if (!date) return res.status(400).json({ message: 'invalid date' })
  try {
    const rowKey = `group:${uuid()}`
    const user = (req as any).user || {}
    const boardMode = normalizeBoardMode('board')
    if (hasPg && pgPool) {
      await ensureTaskCenterTables()
      const orderRes = await pgPool.query(
        `SELECT COALESCE(MAX(row_order), 0)::int AS max_order
         FROM task_center_board_rows
         WHERE task_date = $1::date AND board_mode = $2`,
        [date, boardMode],
      )
      const nextOrder = Number(orderRes.rows?.[0]?.max_order || 0) + 100
      await pgPool.query(
        `INSERT INTO task_center_board_rows(task_date, board_mode, row_key, row_type, row_title, row_order, assignments, lane_order, updated_by, updated_at)
         VALUES($1::date, $2, $3, 'final_group', '', $4, '{}'::jsonb, $5::jsonb, $6, now())
         ON CONFLICT (task_date, board_mode, row_key)
         DO UPDATE SET row_order=EXCLUDED.row_order, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [date, boardMode, rowKey, nextOrder, JSON.stringify([defaultSubrowKey()]), String(user.username || user.sub || '')],
      )
      return res.json({ ok: true, row_key: rowKey })
    }
    const currentOrders = Array.from(memoryBoardRows.values())
      .filter((item) => item.board_mode === boardMode)
      .map((item) => Number(item.row_order || 0))
    const nextOrder = (currentOrders.length ? Math.max(...currentOrders) : 0) + 100
    memoryBoardRows.set(`${date}|${boardMode}|${rowKey}`, {
      row_key: rowKey,
      board_mode: boardMode,
      row_type: 'final_group',
      row_title: '',
      row_order: nextOrder,
      assignments: {},
      subrow_order: [defaultSubrowKey()],
    })
    return res.json({ ok: true, row_key: rowKey })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'task_center_create_row_failed' })
  }
}

router.post('/delete-row', requirePerm('cleaning.task.assign'), async (req, res) => {
  const parsed = deleteRowSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json(parsed.error.format())
  const { date, row_key: rowKey } = parsed.data
  const mode = normalizeBoardMode(parsed.data.mode)
  if (!rowKey.startsWith('group:')) return res.status(400).json({ message: 'only custom group rows can be deleted' })
  try {
    if (hasPg && pgPool) {
      await ensureTaskCenterTables()
      const itemRes = await pgPool.query(
        `SELECT COUNT(*)::int AS cnt
         FROM task_center_board_items
         WHERE task_date = $1::date AND board_mode = $2 AND row_key = $3`,
        [date, mode, rowKey],
      )
      if (Number(itemRes.rows?.[0]?.cnt || 0) > 0) {
        return res.status(400).json({ message: 'row_not_empty' })
      }
      await pgPool.query(
        `DELETE FROM task_center_board_rows
         WHERE task_date = $1::date AND board_mode = $2 AND row_key = $3`,
        [date, mode, rowKey],
      )
      return res.json({ ok: true })
    }
    const hasItems = Array.from(memoryBoardItems.entries()).some(([key, item]) => {
      return key.startsWith(`${date}|${mode}|`) && item.row_key === rowKey
    })
    if (hasItems) return res.status(400).json({ message: 'row_not_empty' })
    memoryBoardRows.delete(`${date}|${mode}|${rowKey}`)
    return res.json({ ok: true })
  } catch (e: any) {
    return res.status(500).json({ message: e?.message || 'task_center_delete_row_failed' })
  }
})

router.post('/create-row', requirePerm('cleaning.task.assign'), createBoardRow)
router.post('/create-final-row', requirePerm('cleaning.task.assign'), createBoardRow)
