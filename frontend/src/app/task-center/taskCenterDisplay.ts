type TaskCenterDisplayTask = {
  task_source?: string | null
  task_kind?: string | null
  title?: string | null
  detail?: string | null
  assignee_id?: string | null
  cleaner_id?: string | null
  inspector_id?: string | null
  deferred_checkin_conflict?: boolean
  deferred_inspection_view?: boolean
  inspection_mode?: string | null
  inspection_due_date?: string | null
  inspection_action_task_id?: string | null
  task_id?: string | null
  task_ids?: string[]
  active_source_ids?: string[]
  turnover_display?: {
    active_source_ids?: string[]
    stayed_nights?: number | null
    remaining_nights?: number | null
  } | null
  deferred_inspection_merged?: boolean
  deferred_inspection_original_checkout_date?: string | null
  deferred_inspection_effective_date?: string | null
  conflict_checkin_task_date?: string | null
  conflict_checkin_time?: string | null
  checkout_task_date?: string | null
  checkout_task_dates?: string[]
  execution_list_visible?: boolean
  daily_stats_group?: 'turnover' | 'inspection' | 'offline' | null
  daily_stats_key?: string | null
  guest_ready_notification?: {
    source_type?: 'orders' | 'cleaning_tasks'
    source_id?: string | null
    order_id?: string | null
    task_id?: string | null
    version?: number | null
    status?: 'not_notified' | 'notified'
    notified_at?: string | null
    notified_by_name?: string | null
    prior_task_notification?: {
      status?: 'not_notified' | 'notified'
      notified_at?: string | null
      notified_by_name?: string | null
      last_action?: 'mark' | 'revoke'
      last_action_at?: string | null
      last_actor_name?: string | null
    } | null
  } | null
  guest_ready_outside_key?: {
    order_id?: string | null
    version?: number | null
  } | null
  order_id_checkin?: string | null
}

type TaskCenterNightsDisplayTask = TaskCenterDisplayTask & {
  task_ids?: string[]
  nights?: number | null
}

export const TASK_CENTER_MAX_COLUMNS = 4
const TASK_CENTER_MIN_CARD_WIDTH = 320
const TASK_CENTER_SINGLE_COLUMN_WIDTH = 620
const TASK_CENTER_GRID_GAP = 8

function lower(value: string | null | undefined) {
  return String(value || '').trim().toLowerCase()
}

function uniqueText(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)))
}

export function guestReadyOperationId(params: {
  orderId?: unknown
  sourceType?: unknown
  sourceId?: unknown
  action: 'mark' | 'revoke' | 'register_outside_key' | 'cancel_outside_key'
  expectedVersion: unknown
}) {
  const sourceType = String(params.sourceType || 'orders').trim()
  const sourceId = String(params.sourceId ?? params.orderId ?? '').trim()
  const expectedVersion = Number(params.expectedVersion)
  if (!['orders', 'cleaning_tasks'].includes(sourceType)
    || !sourceId
    || !Number.isSafeInteger(expectedVersion)
    || expectedVersion < 0) return null
  return `guest-ready:${sourceType}:${params.action}:${expectedVersion}:${sourceId}`
}

type TaskCenterGuestReadyAction = {
  id?: string | null
  source_type?: string | null
  source_id?: string | null
}

export function taskCenterGuestReadyMutationTarget(task: TaskCenterDisplayTask, action: TaskCenterGuestReadyAction) {
  const orderIdCheckin = String(task.order_id_checkin || '').trim()
  const notification = task.guest_ready_notification
  const isStatusAction = ['record_guest_ready_notified', 'revoke_guest_ready_notified'].includes(String(action.id || '').trim())
  if (isStatusAction) {
    const sourceType = String(notification?.source_type || (orderIdCheckin ? 'orders' : '')).trim()
    const sourceId = String(notification?.source_id || (sourceType === 'orders' ? orderIdCheckin : notification?.task_id) || '').trim()
    const exactAuthority = sourceType === 'orders'
      ? Boolean(orderIdCheckin) && sourceId === orderIdCheckin
      : sourceType === 'cleaning_tasks'
        ? !orderIdCheckin && Boolean(sourceId) && String(notification?.task_id || '').trim() === sourceId
        : false
    if (!exactAuthority
      || String(action.source_type || '').trim() !== sourceType
      || String(action.source_id || '').trim() !== sourceId
      || notification?.version == null) return null
    return { sourceType: sourceType as 'orders' | 'cleaning_tasks', sourceId, expectedVersion: notification.version }
  }
  const outsideKeyOrderId = String(task.guest_ready_outside_key?.order_id || '').trim()
  if (!['register_guest_ready_outside_key', 'cancel_guest_ready_outside_key'].includes(String(action.id || '').trim())
    || !outsideKeyOrderId
    || outsideKeyOrderId !== orderIdCheckin
    || String(action.source_type || '').trim() !== 'orders'
    || String(action.source_id || '').trim() !== outsideKeyOrderId
    || task.guest_ready_outside_key?.version == null) return null
  return { sourceType: 'orders' as const, sourceId: outsideKeyOrderId, expectedVersion: task.guest_ready_outside_key.version }
}

export function taskCenterTaskMatchesGuestReadyTarget(
  task: TaskCenterDisplayTask,
  sourceType: 'orders' | 'cleaning_tasks',
  sourceId: string,
  expectedVersion: unknown,
) {
  const notification = task.guest_ready_notification
  const statusAction: TaskCenterGuestReadyAction = {
    id: notification?.status === 'notified' ? 'revoke_guest_ready_notified' : 'record_guest_ready_notified',
    source_type: sourceType,
    source_id: sourceId,
  }
  const target = taskCenterGuestReadyMutationTarget(task, statusAction)
  const expected = Number(expectedVersion)
  return target?.sourceType === sourceType
    && target.sourceId === sourceId
    && Number.isSafeInteger(expected)
    && expected >= 0
    && Number(target.expectedVersion) === expected
}

function formatCheckoutDate(raw: string) {
  const text = String(raw || '').trim()
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return text
  return `${Number(match[2])}月${Number(match[3])}日`
}

export function isDeferredInspectionDisplayTask(task: TaskCenterDisplayTask) {
  if (lower(task.task_source) !== 'cleaning') return false
  return task.deferred_inspection_view === true || lower(task.inspection_mode) === 'deferred'
}

export function taskCenterBoardInspectionDueDate(params: {
  inspectionMode: string | null | undefined
  inspectionDueDate: string | null | undefined
  previousInspectionMode?: string | null
  previousInspectionDueDate?: string | null
}) {
  if (params.inspectionMode !== 'deferred') return null
  return params.inspectionDueDate
    || (params.previousInspectionMode === 'deferred' ? params.previousInspectionDueDate || null : null)
}

export function deferredInspectionCheckoutText(task: TaskCenterDisplayTask) {
  if (!isDeferredInspectionDisplayTask(task)) return ''
  const dates = uniqueText([
    ...(Array.isArray(task.checkout_task_dates) ? task.checkout_task_dates : []),
    task.checkout_task_date,
  ])
  if (!dates.length) return ''
  return `${dates.map(formatCheckoutDate).join('、')}退房`
}

export function cleaningTaskFlowLabelText(task: TaskCenterDisplayTask) {
  if (isDeferredInspectionDisplayTask(task)) {
    const checkoutText = deferredInspectionCheckoutText(task)
    return checkoutText ? `延期检查，${checkoutText}` : '延期检查'
  }
  const kind = lower(task.task_kind)
  if (kind === 'turnover') return '退房入住'
  if (kind === 'checkout_clean') return '退房'
  if (kind === 'checkin_clean') return '入住'
  if (kind === 'stayover_clean') return '入住中清洁'
  return String(task.detail || task.title || '任务安排').trim()
}

export function deferredInspectionConflictPresentation(task: TaskCenterDisplayTask) {
  if (task.deferred_checkin_conflict !== true) return null
  const checkinDate = String(task.conflict_checkin_task_date || '').trim() || '-'
  const checkinTime = String(task.conflict_checkin_time || '').trim()
  return {
    key: 'deferred-checkin-conflict',
    label: '入住冲突',
    tone: 'danger' as const,
    detail: `原定检查 ${String(task.inspection_due_date || '').trim() || '-'}；入住 ${checkinDate}${checkinTime ? ` ${checkinTime}` : ''}`,
  }
}

export function deferredInspectionMergePresentation(task: TaskCenterDisplayTask) {
  if (task.deferred_inspection_merged !== true) return null
  const originalCheckoutDate = String(task.deferred_inspection_original_checkout_date || '').trim()
  const effectiveInspectionDate = String(task.deferred_inspection_effective_date || '').trim()
  return {
    key: 'deferred-inspection-merged',
    label: '是延期检查',
    tone: 'info' as const,
    detail: originalCheckoutDate && effectiveInspectionDate
      ? `原退房 ${originalCheckoutDate} → 本次检查 ${effectiveInspectionDate}`
      : '',
  }
}

function assignmentTargetIds(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)))
}

export function taskCenterInspectionAssignmentTaskIds(task: TaskCenterDisplayTask) {
  const actionTaskId = String(task.inspection_action_task_id || '').trim()
  if (actionTaskId) return [actionTaskId]
  if (String(task.task_source || '').trim().toLowerCase() !== 'cleaning') {
    return assignmentTargetIds([task.task_id])
  }
  const active = assignmentTargetIds([
    ...(Array.isArray(task.turnover_display?.active_source_ids) ? task.turnover_display.active_source_ids : []),
    ...(Array.isArray(task.active_source_ids) ? task.active_source_ids : []),
  ])
  return active.length
    ? active
    : assignmentTargetIds(Array.isArray(task.task_ids) ? task.task_ids : [task.task_id])
}

function positiveNights(value: number | null | undefined) {
  const nights = Number(value)
  if (!Number.isFinite(nights) || nights <= 0) return null
  return Math.trunc(nights)
}

function showsCheckin(task: TaskCenterNightsDisplayTask) {
  const kind = lower(task.task_kind)
  if (kind === 'turnover' || kind === 'checkin_clean') return true
  if (kind === 'checkout_clean' || kind === 'stayover_clean') return false
  const text = `${String(task.title || '')} ${String(task.detail || '')}`
  if ((task.task_ids || []).length > 1) return true
  return text.includes('入住')
}

export function cleaningNightsDisplayLabels(task: TaskCenterNightsDisplayTask) {
  if (lower(task.task_source) !== 'cleaning' || task.deferred_inspection_view || !showsCheckin(task)) return []
  const kind = lower(task.task_kind)
  const display = task.turnover_display
  const remainingNights = positiveNights(display?.remaining_nights ?? task.nights)
  if (kind !== 'turnover') return remainingNights == null ? [] : [`住${remainingNights}晚`]

  const labels: string[] = []
  const stayedNights = positiveNights(display?.stayed_nights)
  if (stayedNights != null) labels.push(`已住 ${stayedNights}晚`)
  if (remainingNights != null) labels.push(`待住 ${remainingNights}晚`)
  return labels
}

export function taskCenterInspectionAssignmentPatch(params: {
  isPureCheckin: boolean
  inspectorId: string | null | undefined
  currentInspectionMode?: string | null
}): {
  assignee_id?: string | null
  cleaner_id?: string | null
  inspector_id: string | null
  inspection_mode: 'same_day' | 'pending_decision' | 'deferred'
} {
  const inspectorId = String(params.inspectorId || '').trim() || null
  const inspectionMode = params.currentInspectionMode === 'deferred'
    ? 'deferred' as const
    : inspectorId ? 'same_day' as const : 'pending_decision' as const
  if (params.isPureCheckin) {
    return {
      assignee_id: inspectorId,
      cleaner_id: null,
      inspector_id: null,
      inspection_mode: inspectionMode,
    }
  }
  return {
    inspector_id: inspectorId,
    inspection_mode: inspectionMode,
  }
}

export function hasTaskCenterRequiredExecutor(task: TaskCenterDisplayTask) {
  if (lower(task.task_source) !== 'cleaning') return Boolean(String(task.assignee_id || '').trim())
  if (lower(task.task_kind) === 'checkin_clean') {
    return Boolean(String(task.assignee_id || task.inspector_id || task.cleaner_id || '').trim())
  }
  return Boolean(String(task.cleaner_id || task.assignee_id || '').trim())
}

export function maintenanceDetailContentText(value: unknown) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === 'string') return parsed.trim()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const key of ['content', 'description', 'detail', 'message', 'note']) {
        const candidate = (parsed as Record<string, unknown>)[key]
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
      }
    }
  } catch {
    // Historical maintenance details are often plain text; preserve them unchanged.
  }
  return raw
}

export function taskCenterDailyGroupCounts(tasks: TaskCenterDisplayTask[]) {
  const keys = {
    turnover: new Set<string>(),
    inspection: new Set<string>(),
    offline: new Set<string>(),
  }
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const group = task.daily_stats_group
    const key = String(task.daily_stats_key || '').trim()
    if (!key || (group !== 'turnover' && group !== 'inspection' && group !== 'offline')) continue
    keys[group].add(key)
  }
  return { turnover: keys.turnover.size, inspection: keys.inspection.size, offline: keys.offline.size }
}

export function guestReadyNotificationPresentation(task: TaskCenterDisplayTask, viewerRole?: string | null) {
  if (String(viewerRole || '').trim().toLowerCase() !== 'customer_service') return null
  const notification = task.guest_ready_notification
  if (!notification) return null
  const prior = notification.prior_task_notification
  const priorDetail = prior
    ? `关联订单前任务记录：${prior.status === 'notified' ? '已通知' : '已撤销'}${[prior.notified_by_name || prior.last_actor_name, prior.notified_at || prior.last_action_at].filter(Boolean).length ? `（${[prior.notified_by_name || prior.last_actor_name, prior.notified_at || prior.last_action_at].filter(Boolean).join(' · ')}）` : ''}；该历史不会自动覆盖订单状态。`
    : ''
  if (notification.status !== 'notified') {
    return { label: '客人未通知', tone: 'pending' as const, detail: priorDetail }
  }
  const actor = String(notification.notified_by_name || '').trim()
  const occurredAt = String(notification.notified_at || '').trim()
  const detail = [[actor, occurredAt].filter(Boolean).join(' · '), priorDetail].filter(Boolean).join('；')
  return { label: '已通知客人', tone: 'success' as const, detail }
}

export function resolveTaskCenterColumns(containerWidth: number) {
  const width = Number(containerWidth)
  if (!Number.isFinite(width) || width <= 0) return TASK_CENTER_MAX_COLUMNS
  if (width < TASK_CENTER_SINGLE_COLUMN_WIDTH) return 1
  const columns = Math.floor((width + TASK_CENTER_GRID_GAP) / TASK_CENTER_MIN_CARD_WIDTH)
  return Math.max(1, Math.min(TASK_CENTER_MAX_COLUMNS, columns))
}

/** Display-only projection used by the task board; source task objects stay authoritative. */
export function taskCenterSelfCompleteDisplayProjection<T>(
  tasks: readonly T[],
  isSelfComplete: (task: T) => boolean,
  taskKey: (task: T) => string,
) {
  const seen = new Set<string>()
  const projected: T[] = []
  for (const task of tasks) {
    if (!isSelfComplete(task)) continue
    const key = String(taskKey(task) || '').trim()
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    projected.push(task)
  }
  return {
    tasks: projected,
    acceptsDrop: false as const,
    offersRowAssignment: false as const,
  }
}

export type PropertyFollowupDisplayGroup<T> = {
  regionKey: string
  regionLabel: string
  taskCount: number
  properties: Array<{
    propertyKey: string
    propertyLabel: string
    tasks: T[]
  }>
}

type PropertyFollowupDisplaySelectors<T> = {
  region: (task: T) => unknown
  propertyId: (task: T) => unknown
  propertyCode: (task: T) => unknown
  propertyLabel: (task: T) => unknown
  sourceType: (task: T) => unknown
  submittedAt: (task: T) => unknown
}

function propertyFollowupKindRank(value: unknown) {
  const sourceType = lower(String(value || ''))
  if (sourceType === 'property_maintenance' || sourceType === 'maintenance') return 0
  if (sourceType === 'property_deep_cleaning' || sourceType === 'deep_cleaning') return 1
  if (sourceType === 'property_daily_necessities' || sourceType === 'daily_necessities') return 2
  return 3
}

function propertyFollowupSubmittedAt(value: unknown) {
  const timestamp = Date.parse(String(value || '').trim())
  return Number.isFinite(timestamp) ? timestamp : null
}

/** Display-only grouping; source tasks and their persisted order remain authoritative. */
export function groupPropertyFollowupsForDisplay<T>(
  tasks: readonly T[],
  selectors: PropertyFollowupDisplaySelectors<T>,
): PropertyFollowupDisplayGroup<T>[] {
  type IndexedTask = { task: T; index: number }
  type MutableProperty = { propertyKey: string; propertyLabel: string; tasks: IndexedTask[] }
  type MutableRegion = {
    regionKey: string
    regionLabel: string
    properties: MutableProperty[]
    propertyByKey: Map<string, MutableProperty>
  }

  const regions: MutableRegion[] = []
  const regionByKey = new Map<string, MutableRegion>()
  tasks.forEach((task, index) => {
    const regionLabel = String(selectors.region(task) || '').trim() || '未分区'
    const regionKey = `region:${regionLabel}`
    let region = regionByKey.get(regionKey)
    if (!region) {
      region = { regionKey, regionLabel, properties: [], propertyByKey: new Map() }
      regionByKey.set(regionKey, region)
      regions.push(region)
    }

    const propertyId = String(selectors.propertyId(task) || '').trim()
    const propertyCode = String(selectors.propertyCode(task) || '').trim()
    const propertyLabel = String(selectors.propertyLabel(task) || '').trim() || propertyCode || '未命名房源'
    const propertyKey = propertyId
      ? `id:${propertyId}`
      : propertyCode
        ? `code:${propertyCode}`
        : propertyLabel !== '未命名房源'
          ? `label:${propertyLabel}`
          : `task:${index}`
    let property = region.propertyByKey.get(propertyKey)
    if (!property) {
      property = { propertyKey, propertyLabel, tasks: [] }
      region.propertyByKey.set(propertyKey, property)
      region.properties.push(property)
    }
    property.tasks.push({ task, index })
  })

  return regions.map((region) => ({
    regionKey: region.regionKey,
    regionLabel: region.regionLabel,
    taskCount: region.properties.reduce((count, property) => count + property.tasks.length, 0),
    properties: region.properties.map((property) => ({
      propertyKey: property.propertyKey,
      propertyLabel: property.propertyLabel,
      tasks: [...property.tasks]
        .sort((a, b) => {
          const kindOrder = propertyFollowupKindRank(selectors.sourceType(a.task))
            - propertyFollowupKindRank(selectors.sourceType(b.task))
          if (kindOrder) return kindOrder
          const aSubmittedAt = propertyFollowupSubmittedAt(selectors.submittedAt(a.task))
          const bSubmittedAt = propertyFollowupSubmittedAt(selectors.submittedAt(b.task))
          if (aSubmittedAt != null && bSubmittedAt != null && aSubmittedAt !== bSubmittedAt) {
            return aSubmittedAt - bSubmittedAt
          }
          if (aSubmittedAt != null && bSubmittedAt == null) return -1
          if (aSubmittedAt == null && bSubmittedAt != null) return 1
          return a.index - b.index
        })
        .map(({ task }) => task),
    })),
  }))
}

/** Stable display-only projection across inspector-row subrows and visual priority segments. */
export function projectInspectorRowByCleaner<T>(
  tasks: readonly T[],
  cleanerKey: (task: T) => string,
): T[] {
  const groups = new Map<string, T[]>()
  const groupOrder: string[] = []
  tasks.forEach((task, index) => {
    const cleaner = String(cleanerKey(task) || '').trim()
    const groupKey = cleaner ? `cleaner:${cleaner}` : `ungrouped:${index}`
    const group = groups.get(groupKey)
    if (group) {
      group.push(task)
      return
    }
    groups.set(groupKey, [task])
    groupOrder.push(groupKey)
  })
  return groupOrder.flatMap((groupKey) => groups.get(groupKey) || [])
}

/** Stable display-only clustering. Unassigned/priority cards split compatible runs. */
export function groupInspectorRowByCleaner<T>(
  tasks: readonly T[],
  cleanerKey: (task: T) => string,
  priorityKey: (task: T) => string,
): T[] {
  const result: T[] = []
  let currentPriority: string | undefined
  const byCleaner = new Map<string, T[]>()
  const flush = () => {
    for (const group of byCleaner.values()) result.push(...group)
    byCleaner.clear()
  }
  for (const task of tasks) {
    const cleaner = cleanerKey(task)
    const priority = priorityKey(task)
    if (!cleaner || priority !== currentPriority) flush()
    currentPriority = priority
    if (!cleaner) {
      result.push(task)
      continue
    }
    const group = byCleaner.get(cleaner)
    if (group) group.push(task)
    else byCleaner.set(cleaner, [task])
  }
  flush()
  return result
}

/** A projected drop line need not be contiguous in the saved layout. */
export function taskCenterProjectedDropIndex(
  storedKeys: readonly string[],
  lineKeys: readonly string[],
  isFullLine: boolean,
): number | undefined {
  for (let index = lineKeys.length - 1; index >= 0; index -= 1) {
    const anchor = storedKeys.indexOf(lineKeys[index])
    if (anchor >= 0) return anchor + (isFullLine && index === lineKeys.length - 1 ? 0 : 1)
  }
  return undefined
}
