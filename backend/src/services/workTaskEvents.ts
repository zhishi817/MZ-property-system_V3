import type { Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { Pool, PoolClient } from 'pg'
import { v4 as uuid } from 'uuid'
import { hasPg, pgPool } from '../dbAdapter'
import { assertR5TaskRuntimeSchemaReady } from '../lib/r5RequestSchema'
import { passwordAuditChangedFields, redactPasswordAuditValues } from '../lib/passwordAudit'

export type WorkTaskEventType =
  | 'TASK_CREATED'
  | 'TASK_UPDATED'
  | 'TASK_REMOVED'
  | 'TASK_ASSIGNMENT_CHANGED'
  | 'TASK_COMPLETED'
  | 'TASK_DETAIL_ASSET_CHANGED'

export type WorkTaskChangeScope = 'list' | 'detail' | 'membership'

type DbExecutor = { query: (sql: string, params?: any[]) => Promise<any> }

type WorkTaskEventRow = {
  id: string
  event_id: string
  sequence_no: string | number
  task_id: string
  task_version: string | number
  source_type: string
  source_ref_ids: string[] | null
  event_type: WorkTaskEventType
  change_scope: WorkTaskChangeScope
  changed_fields: string[] | null
  payload: any
  occurred_at: string
  caused_by_user_id: string | null
  visibility_hints: any
  created_at: string
}

export type WorkTaskEvent = {
  id: string
  event_id: string
  sequence_no: number
  task_id: string
  task_version: number
  source_type: string
  source_ref_ids: string[]
  event_type: WorkTaskEventType
  change_scope: WorkTaskChangeScope
  changed_fields: string[]
  payload: Record<string, any>
  occurred_at: string
  caused_by_user_id: string | null
  visibility_hints: Record<string, any> | null
  created_at: string
}

export type EmitWorkTaskEventInput = {
  taskId: string
  sourceType: string
  sourceRefIds?: string[]
  eventType: WorkTaskEventType
  changeScope: WorkTaskChangeScope
  changedFields?: string[]
  patch?: Record<string, any> | null
  payload?: Record<string, any> | null
  occurredAt?: string
  causedByUserId?: string | null
  visibilityHints?: Record<string, any> | null
}

function arrangementText(value: unknown) {
  const text = String(value ?? '').trim()
  return text || null
}

function arrangementDay(value: unknown) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? '').trim())
  return match?.[1] || null
}

/**
 * Append-only MZ-031 schedule/assignee snapshot shared by every cleaning-task
 * mutation path.  Status-only management actions deliberately return null:
 * they are not reschedules and must not hide the original planned row.
 */
export function buildMz031CleaningArrangementRevision(before: any, after: any, additionalReasons: string[] = []) {
  if (!before || !after) return null
  const beforeSnapshot = {
    scheduled_service_date: arrangementDay(before.task_date ?? before.date),
    property_id: arrangementText(before.property_id),
    cleaner_id: arrangementText(before.cleaner_id),
    assignee_id: arrangementText(before.assignee_id),
    inspector_id: arrangementText(before.inspector_id),
    inspection_mode: arrangementText(before.inspection_mode),
    inspection_scope: arrangementText(before.inspection_scope),
    inspection_due_date: arrangementDay(before.inspection_due_date),
    status: arrangementText(before.status),
  }
  const afterSnapshot = {
    scheduled_service_date: arrangementDay(after.task_date ?? after.date),
    property_id: arrangementText(after.property_id),
    cleaner_id: arrangementText(after.cleaner_id),
    assignee_id: arrangementText(after.assignee_id),
    inspector_id: arrangementText(after.inspector_id),
    inspection_mode: arrangementText(after.inspection_mode),
    inspection_scope: arrangementText(after.inspection_scope),
    inspection_due_date: arrangementDay(after.inspection_due_date),
    status: arrangementText(after.status),
  }
  const scheduleChanged = beforeSnapshot.scheduled_service_date !== afterSnapshot.scheduled_service_date
  const propertyChanged = beforeSnapshot.property_id !== afterSnapshot.property_id
  const assignmentChanged = beforeSnapshot.cleaner_id !== afterSnapshot.cleaner_id
    || beforeSnapshot.assignee_id !== afterSnapshot.assignee_id
    || beforeSnapshot.inspector_id !== afterSnapshot.inspector_id
  const inspectionPlanChanged = beforeSnapshot.inspection_mode !== afterSnapshot.inspection_mode
    || beforeSnapshot.inspection_scope !== afterSnapshot.inspection_scope
    || beforeSnapshot.inspection_due_date !== afterSnapshot.inspection_due_date
  const explicitReasons = Array.from(new Set(additionalReasons.map(arrangementText).filter(Boolean))) as string[]
  if (!scheduleChanged && !propertyChanged && !assignmentChanged && !inspectionPlanChanged && explicitReasons.length === 0) return null
  return {
    version: 'mz031-v1',
    reasons: [
      ...(scheduleChanged ? ['scheduled_service_date_changed'] : []),
      ...(propertyChanged ? ['property_changed'] : []),
      ...(assignmentChanged ? ['assignment_changed'] : []),
      ...(inspectionPlanChanged ? ['inspection_plan_changed'] : []),
      ...explicitReasons,
    ],
    before: beforeSnapshot,
    after: afterSnapshot,
  }
}

type SSEClient = {
  req: Request
  res: Response
  user: any
  pingTimer: NodeJS.Timeout
}

const DEFAULT_RESYNC_GAP = 100
const PING_INTERVAL_MS = 25000
const SECRET = process.env.JWT_SECRET || 'dev-secret'
const clients = new Set<SSEClient>()
let listenerStarted = false
let listenerStarting: Promise<void> | null = null
let listenerPool: Pool | null = null
let listenerClient: PoolClient | null = null
let listenerRetryTimer: NodeJS.Timeout | null = null
let devListenerParked = false
let devPoolObserved = false

function isDevDatabaseRuntime() {
  return process.env.APP_ENV?.trim().toLowerCase() === 'dev'
    && process.env.DATABASE_ROLE?.trim().toLowerCase() === 'dev'
}

function parkDevListener() {
  devListenerParked = true
  if (listenerRetryTimer) clearTimeout(listenerRetryTimer)
  listenerRetryTimer = null
}

function observeDevBusinessPool() {
  if (!isDevDatabaseRuntime() || !pgPool || devPoolObserved) return
  devPoolObserved = true
  // The main pool has already acquired a connection for real database work.
  // Never use a passive SSE retry, replay, or heartbeat to wake parked Neon.
  pgPool.on('acquire', () => {
    if (!devListenerParked || !clients.size) return
    void startWorkTaskEventListener(true).catch((error: any) => {
      try { console.error(`[work-task-events] listener_resume_failed message=${String(error?.message || '')}`) } catch {}
    })
  })
}

function buildListenerConnectionString() {
  const direct = String(process.env.DATABASE_DIRECT_URL || '').trim()
  if (direct) return direct
  const pooled = String(process.env.DATABASE_URL || '').trim()
  if (!pooled) return ''
  try {
    const url = new URL(pooled)
    if (/\.neon\.tech$/i.test(url.hostname)) {
      url.hostname = url.hostname.replace(/-pooler(?=\.)/i, '')
    }
    return url.toString()
  } catch {
    return pooled
  }
}

function getListenerPool() {
  if (listenerPool) return listenerPool
  const connectionString = buildListenerConnectionString()
  if (!connectionString) return null
  listenerPool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 1,
    idleTimeoutMillis: Number(process.env.PG_LISTENER_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_LISTENER_CONN_TIMEOUT_MS || process.env.PG_CONN_TIMEOUT_MS || 10000),
    keepAlive: true,
    application_name: 'mz-work-task-events-listener',
  })
  listenerPool.on('error', (error) => {
    try { console.error(`[work-task-events] listener_pool_error message=${String(error?.message || '')}`) } catch {}
  })
  return listenerPool
}

function scheduleListenerRestart() {
  if (!clients.size || listenerRetryTimer || (isDevDatabaseRuntime() && devListenerParked)) return
  const delay = Math.max(1000, Number(process.env.PG_LISTENER_RETRY_MS || 5000))
  listenerRetryTimer = setTimeout(() => {
    listenerRetryTimer = null
    void startWorkTaskEventListener().catch((error: any) => {
      try { console.error(`[work-task-events] listener_restart_failed message=${String(error?.message || '')}`) } catch {}
      scheduleListenerRestart()
    })
  }, delay)
  try { listenerRetryTimer.unref?.() } catch {}
}

function roleNamesOf(user: any) {
  const values = Array.isArray(user?.roles) ? user.roles : []
  const ids: string[] = values.map((x: any) => String(x || '').trim()).filter(Boolean)
  const primary = String(user?.role || '').trim()
  if (primary) ids.unshift(primary)
  return Array.from(new Set(ids)) as string[]
}

function getUserId(user: any) {
  const id = String(user?.sub || user?.id || '').trim()
  return id || null
}

function toArray(values: any): string[] {
  if (!Array.isArray(values)) return []
  return Array.from(new Set(values.map((x) => String(x || '').trim()).filter(Boolean)))
}

function readAccessToken(req: Request) {
  const h = String(req.headers.authorization || '').trim()
  if (/^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, '').trim()
  const queryToken = String((req.query as any)?.access_token || '').trim()
  if (queryToken) return queryToken
  return ''
}

function resolveRequestUser(req: Request) {
  const existing = (req as any).user
  if (existing) return existing
  const token = readAccessToken(req)
  if (!token) return null
  try {
    const decoded = jwt.verify(token, SECRET)
    ;(req as any).user = decoded
    return decoded
  } catch {
    return null
  }
}

function normalizeEvent(row: WorkTaskEventRow): WorkTaskEvent {
  return {
    id: String(row.id || ''),
    event_id: String(row.event_id || ''),
    sequence_no: Number(row.sequence_no || 0),
    task_id: String(row.task_id || ''),
    task_version: Number(row.task_version || 0),
    source_type: String(row.source_type || ''),
    source_ref_ids: toArray(row.source_ref_ids),
    event_type: row.event_type,
    change_scope: row.change_scope,
    changed_fields: toArray(row.changed_fields),
    payload: row.payload && typeof row.payload === 'object' ? row.payload : {},
    occurred_at: String(row.occurred_at || ''),
    caused_by_user_id: row.caused_by_user_id ? String(row.caused_by_user_id) : null,
    visibility_hints: row.visibility_hints && typeof row.visibility_hints === 'object' ? row.visibility_hints : null,
    created_at: String(row.created_at || ''),
  }
}

function writeSSE(res: Response, event: string, data: any, id?: string) {
  if (id) res.write(`id: ${id}\n`)
  res.write(`event: ${event}\n`)
  res.write(`data: ${JSON.stringify(data)}\n\n`)
}

function isVisibleToUser(event: WorkTaskEvent, user: any) {
  const roles: string[] = roleNamesOf(user)
  const userId = getUserId(user)
  const hints = event.visibility_hints || {}
  const userIds = toArray(hints.user_ids)
  const roleNames = toArray(hints.role_names)
  if (roles.some((role) => roleNames.includes(role))) return true
  if (userId && userIds.includes(userId)) return true
  return false
}

async function fetchEventById(eventId: string) {
  if (!hasPg || !pgPool) return null
  assertR5TaskRuntimeSchemaReady()
  const result = await pgPool.query(`SELECT * FROM work_task_events WHERE event_id = $1 LIMIT 1`, [eventId])
  const row = result?.rows?.[0]
  return row ? normalizeEvent(row) : null
}

async function fetchEventsAfterSequence(sequenceNo: number, limit: number) {
  if (!hasPg || !pgPool) return []
  assertR5TaskRuntimeSchemaReady()
  const result = await pgPool.query(
    `SELECT * FROM work_task_events WHERE sequence_no > $1 ORDER BY sequence_no ASC LIMIT $2`,
    [sequenceNo, limit],
  )
  return (result?.rows || []).map(normalizeEvent)
}

async function countEventsAfterSequence(sequenceNo: number) {
  if (!hasPg || !pgPool) return 0
  assertR5TaskRuntimeSchemaReady()
  const result = await pgPool.query(`SELECT COUNT(*)::int AS count FROM work_task_events WHERE sequence_no > $1`, [sequenceNo])
  return Number(result?.rows?.[0]?.count || 0)
}

function broadcastEvent(event: WorkTaskEvent) {
  for (const client of clients) {
    try {
      if (!isVisibleToUser(event, client.user)) continue
      writeSSE(client.res, 'work_task_event', event, event.event_id)
    } catch {}
  }
}

async function startListenerInternal() {
  if (!hasPg || !pgPool || !clients.size) return
  const pool = getListenerPool()
  if (!pool) return
  const client = await pool.connect()
  if (isDevDatabaseRuntime() && !clients.size) {
    client.release()
    return
  }
  listenerClient = client
  let released = false
  const release = (error?: Error) => {
    if (released) return
    released = true
    if (!isDevDatabaseRuntime() || listenerClient === client) {
      listenerStarted = false
      listenerStarting = null
      if (listenerClient === client) listenerClient = null
    }
    try { client.removeAllListeners('notification') } catch {}
    try { client.removeAllListeners('error') } catch {}
    try { client.removeAllListeners('end') } catch {}
    try { client.release(error) } catch {}
  }
  const listen = async () => {
    await client.query('LISTEN work_task_events')
  }
  client.on('notification', async (message: any) => {
    const eventId = String(message?.payload || '').trim()
    if (!eventId) return
    try {
      const event = await fetchEventById(eventId)
      if (event) broadcastEvent(event)
    } catch (error: any) {
      try { console.error(`[work-task-events] broadcast_failed message=${String(error?.message || '')}`) } catch {}
    }
  })
  client.once('error', (error: any) => {
    try { console.error(`[work-task-events] listener_error message=${String(error?.message || '')}`) } catch {}
    const active = listenerClient === client
    if (isDevDatabaseRuntime() && active && String(error?.code || '') === '57P01') parkDevListener()
    release(error instanceof Error ? error : undefined)
    if (!isDevDatabaseRuntime() || active) scheduleListenerRestart()
  })
  client.once('end', () => {
    const active = listenerClient === client
    if (isDevDatabaseRuntime() && active) parkDevListener()
    release()
    if (!isDevDatabaseRuntime() || active) scheduleListenerRestart()
  })
  try {
    await listen()
    if (isDevDatabaseRuntime() && (released || listenerClient !== client)) return
    listenerStarted = true
    if (isDevDatabaseRuntime() && devListenerParked) {
      devListenerParked = false
      // LISTEN cannot replay commits made during hibernation. Use the same
      // resync event as an oversized replay gap, but only after real traffic.
      for (const current of clients) {
        try { writeSSE(current.res, 'resync_required', { reason: 'dev_listener_resumed' }) } catch {}
      }
    }
  } catch (error: any) {
    // A PostgreSQL shutdown can reject the pending LISTEN query without
    // emitting a client error. Park before release clears the active attempt.
    if (isDevDatabaseRuntime() && listenerClient === client && String(error?.code || '') === '57P01') {
      parkDevListener()
    }
    release(error instanceof Error ? error : undefined)
    throw error
  }
}

export async function startWorkTaskEventListener(fromActivePool = false) {
  if (!hasPg || !pgPool || !clients.size) return
  if (isDevDatabaseRuntime() && devListenerParked && !fromActivePool) return
  assertR5TaskRuntimeSchemaReady()
  if (listenerStarted) return
  if (listenerStarting) return listenerStarting
  const attempt = startListenerInternal()
    .then(() => {
      if (!isDevDatabaseRuntime() || listenerStarting === attempt) listenerStarting = null
    })
    .catch((error) => {
      if (!isDevDatabaseRuntime() || listenerStarting === attempt) {
        listenerStarting = null
        listenerStarted = false
        if (isDevDatabaseRuntime() && String(error?.code || '') === '57P01') parkDevListener()
      }
      throw error
    })
  listenerStarting = attempt
  return attempt
}

async function stopWorkTaskEventListener() {
  if (listenerRetryTimer) clearTimeout(listenerRetryTimer)
  listenerRetryTimer = null
  listenerStarted = false
  listenerStarting = null
  const client = listenerClient
  listenerClient = null
  if (!client) return
  try { await client.query('UNLISTEN work_task_events') } catch {}
  try { client.removeAllListeners('notification') } catch {}
  try { client.removeAllListeners('error') } catch {}
  try { client.removeAllListeners('end') } catch {}
  try { client.release() } catch {}
}

export async function emitWorkTaskEvent(input: EmitWorkTaskEventInput, client?: DbExecutor) {
  if (!hasPg || !pgPool) return null
  assertR5TaskRuntimeSchemaReady()
  const executor = client || pgPool
  const eventId = uuid()
  const id = uuid()
  const occurredAt = input.occurredAt || new Date().toISOString()
  const versionResult = await executor.query(
    `INSERT INTO work_task_event_versions(task_id, last_version)
     VALUES($1, 1)
     ON CONFLICT (task_id) DO UPDATE SET last_version = work_task_event_versions.last_version + 1, updated_at = now()
     RETURNING last_version`,
    [input.taskId],
  )
  const taskVersion = Number(versionResult?.rows?.[0]?.last_version || 1)
  const seqResult = await executor.query(`SELECT nextval('work_task_events_sequence_no_seq') AS sequence_no`)
  const sequenceNo = Number(seqResult?.rows?.[0]?.sequence_no || 0)
  const sanitizedPatch = redactPasswordAuditValues(input.patch && typeof input.patch === 'object' ? input.patch : {})
  const sanitizedPayload = redactPasswordAuditValues(input.payload && typeof input.payload === 'object' ? input.payload : {})
  const redactedFields = Array.from(new Set([...sanitizedPatch.redactedFields, ...sanitizedPayload.redactedFields])).sort()
  const changedFields = passwordAuditChangedFields(input.changedFields, redactedFields)
  const payload = {
    task_id: input.taskId,
    source_type: input.sourceType,
    source_ref_ids: toArray(input.sourceRefIds),
    event_type: input.eventType,
    change_scope: input.changeScope,
    changed_fields: changedFields,
    patch: sanitizedPatch.value,
    ...sanitizedPayload.value,
    ...(redactedFields.length ? { credential_values_redacted: true, credential_fields: redactedFields } : {}),
    occurred_at: occurredAt,
    task_version: taskVersion,
    sequence_no: sequenceNo,
  }
  await executor.query(
    `INSERT INTO work_task_events(
      id, event_id, sequence_no, task_id, task_version, source_type, source_ref_ids,
      event_type, change_scope, changed_fields, payload, occurred_at, caused_by_user_id, visibility_hints
    ) VALUES($1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10::text[],$11::jsonb,$12::timestamptz,$13,$14::jsonb)`,
    [
      id,
      eventId,
      sequenceNo,
      input.taskId,
      taskVersion,
      input.sourceType,
      toArray(input.sourceRefIds),
      input.eventType,
      input.changeScope,
      changedFields,
      JSON.stringify(payload),
      occurredAt,
      input.causedByUserId || null,
      input.visibilityHints ? JSON.stringify(input.visibilityHints) : null,
    ],
  )
  await executor.query(`SELECT pg_notify('work_task_events', $1)`, [eventId])
  return {
    eventId,
    sequenceNo,
    taskVersion,
  }
}

export async function streamWorkTaskEvents(req: Request, res: Response) {
  if (!hasPg || !pgPool) return res.status(503).json({ message: 'pg_not_available' })
  const user = resolveRequestUser(req)
  if (!user) return res.status(401).json({ message: 'unauthorized' })

  assertR5TaskRuntimeSchemaReady()

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders?.()

  const pingTimer = setInterval(() => {
    try {
      writeSSE(res, 'ping', { t: Date.now() })
    } catch {}
  }, PING_INTERVAL_MS)

  const client: SSEClient = { req, res, user, pingTimer }
  clients.add(client)
  observeDevBusinessPool()
  void startWorkTaskEventListener().catch((error: any) => {
    try { console.error(`[work-task-events] listener_start_failed message=${String(error?.message || '')}`) } catch {}
    scheduleListenerRestart()
  })

  const cleanup = () => {
    clearInterval(pingTimer)
    clients.delete(client)
    if (!clients.size) void stopWorkTaskEventListener()
  }
  req.on('close', cleanup)
  req.on('end', cleanup)

  writeSSE(res, 'connected', { ok: true, t: Date.now() })

  const lastEventIdHeader = String(req.headers['last-event-id'] || '').trim()
  const lastEventIdQuery = String((req.query as any)?.last_event_id || '').trim()
  const lastEventId = lastEventIdHeader || lastEventIdQuery
  if (!lastEventId || (isDevDatabaseRuntime() && devListenerParked)) return

  const previous = await fetchEventById(lastEventId)
  if (!previous) {
    writeSSE(res, 'resync_required', { reason: 'last_event_id_not_found', last_event_id: lastEventId })
    return
  }

  const gap = await countEventsAfterSequence(previous.sequence_no)
  if (gap > DEFAULT_RESYNC_GAP) {
    writeSSE(res, 'resync_required', {
      reason: 'gap_too_large',
      last_event_id: lastEventId,
      gap,
      threshold: DEFAULT_RESYNC_GAP,
    })
    return
  }

  const events = await fetchEventsAfterSequence(previous.sequence_no, DEFAULT_RESYNC_GAP)
  for (const event of events) {
    if (!isVisibleToUser(event, user)) continue
    writeSSE(res, 'work_task_event', event, event.event_id)
  }
}

export function buildWorkTaskVisibilityHints(row: any) {
  const userIds = toArray([row?.assignee_id])
  return {
    user_ids: userIds,
    role_names: ['admin', 'offline_manager', 'customer_service'],
  }
}

export function buildCleaningTaskVisibilityHints(row: any) {
  const userIds = toArray([row?.assignee_id, row?.cleaner_id, row?.inspector_id])
  return {
    user_ids: userIds,
    role_names: ['admin', 'offline_manager', 'customer_service'],
  }
}
