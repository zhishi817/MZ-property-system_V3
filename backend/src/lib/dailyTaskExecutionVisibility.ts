export const DAILY_TASK_MANAGER_ROLES = ['admin', 'offline_manager', 'customer_service'] as const

export type DailyTaskExecutionCandidate = {
  source_type?: unknown
  task_kind?: unknown
  task_type?: unknown
  status?: unknown
  source_workflow_status?: unknown
  maintenance_workflow?: { status?: unknown } | null
  scheduled_date?: unknown
  task_date?: unknown
  date?: unknown
  assignee_id?: unknown
  cleaner_id?: unknown
  inspector_id?: unknown
  work_record_state?: unknown
  work_record_date?: unknown
  original_scheduled_date?: unknown
  completed_at?: unknown
}

export type DailyTaskExecutionVisibility = {
  visible: boolean
  reason: 'visible' | 'review_only' | 'terminal' | 'unscheduled' | 'unassigned'
}

export type DailyTaskExecutionVisibilityOptions = {
  includeManagerUnassignedOffline?: boolean
  includeManagerUnassignedStayoverCleaning?: boolean
}

export type DailyTaskWorkRecordState = 'active' | 'pending_review' | 'completed' | 'cancelled' | 'rescheduled' | 'reassigned'

export type DailyTaskWorkRecordProjection = {
  work_record_visible: boolean
  work_record_state: DailyTaskWorkRecordState
  work_record_date: string | null
  original_scheduled_date: string | null
  work_record_read_only: boolean
  counts_as_active_task: boolean
}

export type DailyTaskRoleRecordEvidence = {
  performedAt: string
  recordDate?: string | null
  listDate?: string
  actorUserId: string | null
  actorName?: string | null
  workRecordState?: Extract<DailyTaskWorkRecordState, 'pending_review'>
}

/** Keep physical handover history without inventing a cleaning/inspection audit. */
export function ordinaryKeyHandoverRecordEvidence(input: {
  taskType?: unknown
  inspectionMode?: unknown
  inspectionScope?: unknown
  executionState?: unknown
  status?: unknown
  handoverEvidence: DailyTaskRoleRecordEvidence[]
  completedRoleEvidence: DailyTaskRoleRecordEvidence[]
  activeInspectorId?: unknown
  activeInspectionDate?: unknown
  scheduledDate?: unknown
  inspectionDueDate?: unknown
  formalInspectionDate?: unknown
}): DailyTaskRoleRecordEvidence[] {
  if (!['checkout_clean', 'checkin_clean'].includes(normalized(input.taskType))) return []
  if (normalized(input.inspectionMode) === 'self_complete') return []
  if (normalized(input.taskType) === 'checkin_clean' && normalized(input.inspectionScope) === 'password_only') return []
  if (['cancelled', 'canceled', 'superseded', 'deleted'].includes(normalized(input.executionState))) return []
  if (['cancelled', 'canceled'].includes(normalized(input.status))) return []
  const seen = new Set<string>()
  return input.handoverEvidence.flatMap((evidence) => {
    const actor = String(evidence.actorUserId || '').trim()
    const date = dateOnly(evidence.recordDate)
    if (!actor || !date || !String(evidence.performedAt || '').trim()) return []
    const scheduledDate = dateOnly(input.scheduledDate)
    const dueDate = dateOnly(input.inspectionDueDate)
    // A late video supplement belongs with an already-submitted same-day
    // checkout inspection. It does not move a genuinely later inspection or
    // change the timestamp / business date of either evidence record.
    const listDate = normalized(input.taskType) === 'checkout_clean'
      && normalized(input.inspectionMode) === 'same_day'
      && scheduledDate && date > scheduledDate
      && (!dueDate || dueDate === scheduledDate)
      && dateOnly(input.formalInspectionDate) === scheduledDate
      ? scheduledDate
      : date
    // Same actor's active inspection already retains the physical fact; once
    // formally submitted its real audit remains the single historical card.
    if (actor === String(input.activeInspectorId || '').trim() && listDate === dateOnly(input.activeInspectionDate)) return []
    if (input.completedRoleEvidence.some((completion) => (
      String(completion.actorUserId || '').trim() === actor && [date, listDate].includes(dateOnly(completion.recordDate) || '')
    ))) return []
    const key = `${actor}|${listDate}`
    if (seen.has(key)) return []
    seen.add(key)
    return [listDate === date ? evidence : { ...evidence, listDate }]
  })
}

export function selfCompleteKeyHandoverRecordEvidence(input: {
  taskType?: unknown
  inspectionMode?: unknown
  status?: unknown
  executionState?: unknown
  sourceKeyHandoverCompleted?: boolean
  hasCleanerCompletionEvidence?: boolean
  performedAt?: unknown
  actorUserId?: unknown
  actorName?: unknown
  currentAssigneeId?: unknown
  originalScheduledDate?: unknown
}): DailyTaskRoleRecordEvidence | null {
  if (normalized(input.inspectionMode) !== 'self_complete') return null
  if (normalized(input.taskType) !== 'checkout_clean') return null
  if (normalized(input.status) !== 'keys_hung') return null
  if (normalized(input.executionState || 'active') !== 'active') return null
  if (input.sourceKeyHandoverCompleted !== true || input.hasCleanerCompletionEvidence === true) return null

  const performedAt = String(input.performedAt ?? '').trim()
  const actorUserId = String(input.actorUserId ?? '').trim()
  const recordDate = dateOnly(input.originalScheduledDate)
  if (!performedAt || !actorUserId || !recordDate) return null

  return {
    performedAt,
    recordDate,
    actorUserId,
    actorName: String(input.actorName ?? '').trim() || null,
    // Exact-source key handover proves that work happened, but it is not a
    // cleaning-completion audit. Keep the immutable record honest until the
    // genuine completion evidence exists.
    workRecordState: 'pending_review',
  }
}

export function mergeRoleRecordEvidenceWithCancellation(input: {
  roleEvidence: DailyTaskRoleRecordEvidence[]
  cancelled?: boolean
  cancelledAt?: unknown
  currentAssigneeId?: unknown
}): DailyTaskRoleRecordEvidence[] {
  const combined = [...input.roleEvidence]
  const cancelledAt = String(input.cancelledAt ?? '').trim()
  if (input.cancelled === true && cancelledAt) {
    combined.push({
      performedAt: cancelledAt,
      actorUserId: String(input.currentAssigneeId ?? '').trim() || null,
    })
  }
  const seen = new Set<string>()
  return combined.filter((evidence) => {
    const performedAt = String(evidence?.performedAt ?? '').trim()
    const actorUserId = String(evidence?.actorUserId ?? '').trim() || null
    if (!performedAt) return false
    const key = `${performedAt}|${actorUserId || ''}`
    if (seen.has(key)) return false
    seen.add(key)
    evidence.performedAt = performedAt
    evidence.actorUserId = actorUserId
    return true
  })
}

export function evidenceBackedWorkRecordState(input: {
  cancelled?: boolean
  currentAssigneeId?: unknown
  evidenceActorUserId?: unknown
}): Extract<DailyTaskWorkRecordState, 'completed' | 'cancelled' | 'reassigned'> {
  if (input.cancelled === true) return 'cancelled'
  const currentAssigneeId = String(input.currentAssigneeId ?? '').trim()
  const evidenceActorUserId = String(input.evidenceActorUserId ?? '').trim()
  if (currentAssigneeId && evidenceActorUserId && currentAssigneeId !== evidenceActorUserId) return 'reassigned'
  return 'completed'
}

const REVIEW_ONLY_STATUSES = new Set(['pending_review', 'review_pending', 'awaiting_review'])
const TERMINAL_STATUSES = new Set(['cancelled', 'canceled', 'closed'])
const ASSIGNMENT_FIRST_SOURCES = new Set([
  'property_maintenance',
  'external_maintenance_orders',
  'property_deep_cleaning',
  'property_daily_necessities',
])
const REVIEW_COMPLETION_ALIAS_SOURCES = new Set([
  'property_maintenance',
  'external_maintenance_orders',
  'property_deep_cleaning',
])
const MAINTENANCE_REVIEW_ALIASES = new Set(['done', 'completed', 'ready'])
const COMPLETED_STATUSES = new Set(['done', 'completed', 'replaced', 'inspected', 'cleaned', 'restocked', 'keys_hung'])
const TURNOVER_TYPES = new Set(['turnover', 'checkout', 'checkin', 'checkout_clean', 'checkin_clean'])

function normalized(value: unknown) {
  return String(value ?? '').trim().toLowerCase()
}

function hasValue(value: unknown) {
  return Boolean(String(value ?? '').trim())
}

function scheduledDate(task: DailyTaskExecutionCandidate) {
  const value = Object.prototype.hasOwnProperty.call(task, 'scheduled_date')
    ? task.scheduled_date
    : (task.task_date || task.date)
  return normalized(value).slice(0, 10)
}

function dateOnly(value: unknown) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? '').trim())
  return match?.[1] || null
}

function sourceWorkflowStatus(task: DailyTaskExecutionCandidate) {
  return normalized(task.source_workflow_status || task.maintenance_workflow?.status || task.status)
}

export function isDailyTaskManagerRoleNames(roleNames: unknown) {
  const names = Array.isArray(roleNames)
    ? roleNames.map((value) => String(value ?? '').trim())
    : [String(roleNames ?? '').trim()]
  return names.some((name) => DAILY_TASK_MANAGER_ROLES.includes(name as typeof DAILY_TASK_MANAGER_ROLES[number]))
}

export function dailyTaskAllViewScopes(params: {
  requestedView: unknown
  roleNames: unknown
  permissionCodes?: unknown
}) {
  const requestedAll = String(params.requestedView ?? '').trim().toLowerCase() === 'all'
  const generic = requestedAll && isDailyTaskManagerRoleNames(params.roleNames)
  const permissions = Array.isArray(params.permissionCodes)
    ? params.permissionCodes.map((value) => String(value ?? '').trim())
    : []
  return {
    generic,
    cleaning: requestedAll && (generic || permissions.includes('cleaning.schedule.manage')),
  }
}

export function isTurnoverDailyExecutionTask(task: DailyTaskExecutionCandidate) {
  if (normalized(task.source_type) !== 'cleaning_tasks') return false
  return TURNOVER_TYPES.has(normalized(task.task_type)) || TURNOVER_TYPES.has(normalized(task.task_kind))
}

export function isStayoverDailyExecutionTask(task: DailyTaskExecutionCandidate) {
  if (normalized(task.source_type) !== 'cleaning_tasks') return false
  return normalized(task.task_type) === 'stayover_clean' || normalized(task.task_kind) === 'stayover_clean'
}

export function hasDailyTaskExecutor(task: DailyTaskExecutionCandidate) {
  const source = normalized(task.source_type)
  const kind = normalized(task.task_kind)
  if (source !== 'cleaning_tasks') return hasValue(task.assignee_id)
  if (kind === 'inspection') return hasValue(task.inspector_id) || hasValue(task.assignee_id)
  if (kind === 'cleaning') return hasValue(task.cleaner_id) || hasValue(task.assignee_id)
  return hasValue(task.assignee_id) || hasValue(task.cleaner_id) || hasValue(task.inspector_id)
}

export function isOrdinaryOfflineDailyTask(task: DailyTaskExecutionCandidate) {
  return normalized(task.task_kind) === 'offline'
    && !ASSIGNMENT_FIRST_SOURCES.has(normalized(task.source_type))
}

export function dailyTaskExecutionVisibility(
  task: DailyTaskExecutionCandidate,
  options: DailyTaskExecutionVisibilityOptions = {},
): DailyTaskExecutionVisibility {
  const source = normalized(task.source_type)
  const workflowStatus = sourceWorkflowStatus(task)

  if (REVIEW_ONLY_STATUSES.has(workflowStatus)) return { visible: false, reason: 'review_only' }
  if (TERMINAL_STATUSES.has(workflowStatus)) return { visible: false, reason: 'terminal' }
  if (REVIEW_COMPLETION_ALIAS_SOURCES.has(source) && MAINTENANCE_REVIEW_ALIASES.has(workflowStatus)) {
    return { visible: false, reason: 'review_only' }
  }
  if (ASSIGNMENT_FIRST_SOURCES.has(source) && workflowStatus === 'pending_assignment') {
    return { visible: false, reason: 'unassigned' }
  }
  if (!scheduledDate(task)) return { visible: false, reason: 'unscheduled' }
  if (!isTurnoverDailyExecutionTask(task) && !hasDailyTaskExecutor(task)) {
    if (options.includeManagerUnassignedStayoverCleaning === true && isStayoverDailyExecutionTask(task)) {
      return { visible: true, reason: 'visible' }
    }
    if (options.includeManagerUnassignedOffline === true && isOrdinaryOfflineDailyTask(task)) {
      return { visible: true, reason: 'visible' }
    }
    return { visible: false, reason: 'unassigned' }
  }
  return { visible: true, reason: 'visible' }
}

export function dailyTaskWorkRecordProjection(task: DailyTaskExecutionCandidate): DailyTaskWorkRecordProjection {
  const source = normalized(task.source_type)
  const explicitState = normalized(task.work_record_state)
  const workflowStatus = sourceWorkflowStatus(task)
  const explicitRecordDate = dateOnly(task.work_record_date)
  const completedDate = dateOnly(task.completed_at)
  const hasCompletionEvidence = Boolean(explicitRecordDate || completedDate)
  const explicitRecordState = ['pending_review', 'completed', 'cancelled', 'rescheduled', 'reassigned'].includes(explicitState)
    ? explicitState as DailyTaskWorkRecordState
    : null
  const state: DailyTaskWorkRecordState = explicitRecordState
    ? explicitRecordState
    : REVIEW_ONLY_STATUSES.has(workflowStatus)
      || (REVIEW_COMPLETION_ALIAS_SOURCES.has(source) && MAINTENANCE_REVIEW_ALIASES.has(workflowStatus))
      ? 'pending_review'
      : workflowStatus === 'cancelled' || workflowStatus === 'canceled'
        ? 'cancelled'
        : workflowStatus === 'closed'
          || COMPLETED_STATUSES.has(workflowStatus)
          || (workflowStatus === 'ready' && hasCompletionEvidence)
          ? 'completed'
          : 'active'
  const originalScheduledDate = dateOnly(task.original_scheduled_date) || scheduledDate(task) || null
  const recordDate = state === 'active'
    ? originalScheduledDate
    : explicitRecordDate || (state === 'cancelled' || state === 'rescheduled' ? originalScheduledDate : completedDate)
  return {
    work_record_visible: state !== 'active' && Boolean(recordDate),
    work_record_state: state,
    work_record_date: recordDate,
    original_scheduled_date: originalScheduledDate,
    work_record_read_only: state !== 'active',
    counts_as_active_task: state === 'active',
  }
}

export function projectDailyTaskExecution<T extends DailyTaskExecutionCandidate>(task: T): T & { execution_list_visible: boolean } {
  return {
    ...task,
    execution_list_visible: dailyTaskExecutionVisibility(task).visible,
  }
}

/**
 * The Web task center is also an assignment surface. A scheduled, active
 * offline task must remain visible there before an executor is assigned, while
 * the Mobile execution list continues to hide it until assignment.
 */
export function isTaskCenterManagementOnlyOfflineTask(task: DailyTaskExecutionCandidate) {
  return isOrdinaryOfflineDailyTask(task)
    && dailyTaskExecutionVisibility(task).reason === 'unassigned'
}

export function projectTaskCenterManageableWorkTasks<T extends DailyTaskExecutionCandidate>(tasks: T[]) {
  return tasks
    .map(projectDailyTaskExecution)
    .filter((task) => task.execution_list_visible || isTaskCenterManagementOnlyOfflineTask(task))
}

export function projectVisibleDailyTasks<T extends DailyTaskExecutionCandidate>(
  tasks: T[],
  options: DailyTaskExecutionVisibilityOptions = {},
) {
  return tasks
    .map((task) => ({
      ...task,
      execution_list_visible: dailyTaskExecutionVisibility(task, options).visible,
    }))
    .filter((task) => task.execution_list_visible)
}

/**
 * Task pages contain two server-authoritative surfaces: actionable execution
 * items and immutable work records.  A record is never made actionable merely
 * because it remains visible after review/completion/cancellation.
 */
export function projectDailyTaskListItems<T extends DailyTaskExecutionCandidate>(
  tasks: T[],
  options: DailyTaskExecutionVisibilityOptions = {},
) {
  return tasks
    .map((task) => {
      const record = dailyTaskWorkRecordProjection(task)
      return {
        ...task,
        ...record,
        execution_list_visible: record.work_record_visible
          ? false
          : dailyTaskExecutionVisibility(task, options).visible,
      }
    })
    .filter((task) => task.execution_list_visible || task.work_record_visible)
}
