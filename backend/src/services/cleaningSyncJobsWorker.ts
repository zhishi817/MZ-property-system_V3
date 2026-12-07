import { hasPg, pgPool } from '../dbAdapter'
import { ensureCleaningSyncJobsSchema } from './cleaningSyncJobsSchema'
import { cleaningSyncJobScope } from './cleaningSyncJobs'

export type CleaningSyncWorkerResult = { processed: number; ok: number; failed: number; reclaimed: number }

let schemaMissingLogged = false

function msEnv(name: string, defMs: number): number {
  const raw = Number(process.env[name] || defMs)
  if (!Number.isFinite(raw)) return defMs
  return Math.max(0, Math.floor(raw))
}

async function applyTxTimeouts(client: any) {
  const lockTimeoutMs = msEnv('CLEANING_SYNC_JOBS_LOCK_TIMEOUT_MS', 2000)
  const statementTimeoutMs = msEnv('CLEANING_SYNC_JOBS_STATEMENT_TIMEOUT_MS', 30000)
  const idleTimeoutMs = msEnv('CLEANING_SYNC_JOBS_IDLE_IN_TX_TIMEOUT_MS', 60000)
  if (lockTimeoutMs) await client.query(`SET LOCAL lock_timeout = ${lockTimeoutMs}`)
  if (statementTimeoutMs) await client.query(`SET LOCAL statement_timeout = ${statementTimeoutMs}`)
  if (idleTimeoutMs) await client.query(`SET LOCAL idle_in_transaction_session_timeout = ${idleTimeoutMs}`)
}

function backoffMinutes(attempts: number) {
  const n = Math.max(1, Number(attempts || 0))
  if (n <= 1) return 1
  if (n === 2) return 3
  if (n === 3) return 10
  if (n === 4) return 30
  return 60
}

function classifyError(e: any): { retriable: boolean; code: string; message: string } {
  const code = String(e?.code || '')
  const message = String(e?.message || '')
  const retriableCodes = new Set(['40001', '40P01', '55P03', '57014', '53300', '57P01', '57P02', '57P03'])
  const nonRetriableCodes = new Set(['23503', '23505', '42501', '42P01', '42703'])
  if (code === 'CLEANING_SCHEMA_MISSING' || code === 'JOB_INVALID') return { retriable: false, code, message }
  if (nonRetriableCodes.has(code)) return { retriable: false, code, message }
  if (retriableCodes.has(code)) return { retriable: true, code, message }
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'EPIPE') return { retriable: true, code, message }
  if (/timeout/i.test(message)) return { retriable: true, code, message }
  return { retriable: true, code, message }
}

export function __test_syncScopeForJob(job: any): 'full' | 'checkin_only' {
  return cleaningSyncJobScope(job?.payload_snapshot)
}

export function __test_syncOrderOptionsForJob(job: any): { scope: 'full' | 'checkin_only'; deleted: boolean } {
  return {
    scope: __test_syncScopeForJob(job),
    deleted: String(job?.action || '').trim() === 'deleted',
  }
}

export async function __test_dispatchCleaningSyncJob(
  job: any,
  client: any,
  syncOrderToCleaningTasks: (orderId: string, opts: any) => Promise<any>,
): Promise<any> {
  const id = String(job?.id || '')
  const orderId = String(job?.order_id || '')
  const action = String(job?.action || '')
  const syncOptions = __test_syncOrderOptionsForJob(job)
  if (action === 'deleted') {
    return syncOrderToCleaningTasks(orderId, { deleted: syncOptions.deleted, client, jobId: id, scope: syncOptions.scope })
  }
  return syncOrderToCleaningTasks(orderId, { client, jobId: id, scope: syncOptions.scope })
}

async function reclaimStuckRunning(timeoutMinutes: number): Promise<number> {
  if (!hasPg || !pgPool) return 0
  const m = Math.max(1, Number(timeoutMinutes || 10))
  const r = await pgPool.query(
    `UPDATE cleaning_sync_jobs
     SET status='pending',
         next_retry_at=now(),
         running_started_at=NULL,
         last_error_code='worker_timeout_reclaimed',
         last_error_message='running_job_reclaimed',
         updated_at=now()
     WHERE status='running'
       AND running_started_at IS NOT NULL
       AND running_started_at < now() - ($1 || ':minutes')::interval`,
    [String(m)]
  )
  return Number(r?.rowCount || 0)
}

export async function hasPendingCleaningSyncJobWork(timeoutMinutes: number): Promise<boolean> {
  if (!hasPg || !pgPool) return false
  const m = Math.max(1, Number(timeoutMinutes || 10))
  const r = await pgPool.query(
    `SELECT EXISTS (
        SELECT 1
        FROM cleaning_sync_jobs
        WHERE (status='pending' AND next_retry_at <= now())
           OR (
             status='running'
             AND running_started_at IS NOT NULL
             AND running_started_at < now() - ($1 || ':minutes')::interval
           )
      ) AS has_work`,
    [String(m)]
  )
  return !!(r?.rows?.[0]?.has_work)
}

async function claimJobs(limit: number): Promise<any[]> {
  if (!hasPg || !pgPool) return []
  const n = Math.max(1, Math.min(50, Number(limit || 10)))
  const client = await pgPool.connect()
  let locked = false
  try {
    client.on('error', (err: any) => {
      try { console.error(`[cleaning-sync][worker] client_error message=${String(err?.message || '')} code=${String(err?.code || '')}`) } catch {}
    })
    const lockKey = Number(process.env.CLEANING_SYNC_JOBS_LOCK_KEY || 246813580)
    const got = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [lockKey])
    locked = !!(got?.rows?.[0]?.ok)
    if (!locked) return []
    await client.query('BEGIN')
    await applyTxTimeouts(client)
    const r = await client.query(
      `WITH picked AS (
         SELECT id
         FROM cleaning_sync_jobs
         WHERE status='pending' AND next_retry_at <= now()
         ORDER BY next_retry_at ASC, created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       )
       UPDATE cleaning_sync_jobs j
       SET status='running',
           attempts=j.attempts+1,
           running_started_at=now(),
           updated_at=now()
       FROM picked
       WHERE j.id = picked.id
       RETURNING j.*`,
      [n]
    )
    await client.query('COMMIT')
    return r?.rows || []
  } catch (e: any) {
    try { await client.query('ROLLBACK') } catch {}
    throw e
  } finally {
    try { if (locked) await client.query('SELECT pg_advisory_unlock($1)', [Number(process.env.CLEANING_SYNC_JOBS_LOCK_KEY || 246813580)]) } catch {}
    try { client.release() } catch {}
  }
}

type JobOutcome = { status: 'done' | 'failed' | 'skipped'; reason: string | null }

export function classifyCleaningDeleteOutcome(job: any, result: any): JobOutcome {
  const options = __test_syncOrderOptionsForJob(job)
  if (!options.deleted) return { status: 'done', reason: null }
  if (options.scope !== 'full') return { status: 'skipped', reason: 'delete_scope_checkin_only' }
  const expected = job?.payload_snapshot?.delete_linked_task_count
  const receipt = job?.payload_snapshot?.delete_cleanup_receipt
  const hasCommittedReceipt = Number.isInteger(expected) && expected >= 0 && receipt?.matchedTasks === expected
    && Number.isInteger(receipt?.cancelledTasks) && receipt.cancelledTasks >= 0 && receipt.cancelledTasks <= expected
  const matched = hasCommittedReceipt ? receipt.matchedTasks : result?.matchedTasks
  const cancelled = hasCommittedReceipt ? receipt.cancelledTasks : result?.cancelledTasks
  if (Number.isInteger(matched) && matched > 0 && Number.isInteger(cancelled)
    && (!Number.isInteger(expected) || matched >= expected)) {
    return cancelled > 0
      ? { status: 'done', reason: cancelled === matched ? 'delete_all_tasks_cancelled' : 'delete_cancelled_with_history_preserved' }
      : { status: 'skipped', reason: 'delete_history_preserved' }
  }
  if (expected === 0 && matched === 0) return { status: 'skipped', reason: 'delete_no_linked_tasks' }
  // Old jobs lack a pre-delete count. Finding nothing after the FK has
  // cleared order_id is not proof that there was never anything to cancel.
  return { status: 'failed', reason: 'delete_task_cleanup_unverified' }
}

async function markOutcome(client: any, id: string, outcome: JobOutcome) {
  const reason = outcome.status === 'done' ? null : outcome.reason
  await client.query(
    `UPDATE cleaning_sync_jobs
     SET status=$2, running_started_at=NULL, last_error_code=$3, last_error_message=$3, updated_at=now()
     WHERE id=$1`,
    [id, outcome.status, reason],
  )
}

async function markFailedOrRetry(job: any, info: { retriable: boolean; code: string; message: string }) {
  const id = String(job?.id || '')
  const attempts = Number(job?.attempts || 0)
  const maxAttempts = Number(job?.max_attempts || 10)
  const willRetry = info.retriable && attempts < maxAttempts
  if (willRetry) {
    const nextMin = backoffMinutes(attempts)
    await pgPool!.query(
      `UPDATE cleaning_sync_jobs
       SET status='pending',
           next_retry_at=now() + ($2 || ':minutes')::interval,
           running_started_at=NULL,
           last_error_code=$3,
           last_error_message=$4,
           updated_at=now()
       WHERE id=$1`,
      [id, String(nextMin), info.code || null, info.message || null]
    )
    return
  }
  await pgPool!.query(
    `UPDATE cleaning_sync_jobs
     SET status='failed',
         running_started_at=NULL,
         last_error_code=$2,
         last_error_message=$3,
         updated_at=now()
     WHERE id=$1`,
    [id, info.code || null, info.message || null]
  )
}

async function runOne(job: any) {
  const id = String(job?.id || '')
  const orderId = String(job?.order_id || '')
  const action = String(job?.action || '')
  const syncOptions = __test_syncOrderOptionsForJob(job)
  const scope = syncOptions.scope
  if (!id || !orderId || !action) throw Object.assign(new Error('invalid_job'), { code: 'JOB_INVALID' })

  const client = await pgPool!.connect()
  try {
    await client.query('BEGIN')
    await applyTxTimeouts(client)
    if (action === 'deleted' && scope === 'full') {
      try { await client.query(`DELETE FROM finance_transactions WHERE ref_type='order' AND ref_id=$1`, [orderId]) } catch {}
      try { await client.query(`DELETE FROM company_incomes WHERE ref_type='order' AND ref_id=$1`, [orderId]) } catch {}
    }
    const { syncOrderToCleaningTasks } = require('./cleaningSync')
    const result = await __test_dispatchCleaningSyncJob(job, client, syncOrderToCleaningTasks)
    const outcome = classifyCleaningDeleteOutcome(job, result)
    await markOutcome(client, id, outcome)
    await client.query('COMMIT')
    return outcome
  } catch (e) {
    try { await client.query('ROLLBACK') } catch {}
    throw e
  } finally {
    try { client.release() } catch {}
  }
}

export async function processCleaningSyncJobsOnce(opts: { limit?: number; reclaim_timeout_minutes?: number } = {}): Promise<CleaningSyncWorkerResult> {
  if (!hasPg || !pgPool) return { processed: 0, ok: 0, failed: 0, reclaimed: 0 }
  try {
    await ensureCleaningSyncJobsSchema()
  } catch (e: any) {
    if (String(e?.code || '') === 'CLEANING_SCHEMA_MISSING') {
      if (!schemaMissingLogged) {
        schemaMissingLogged = true
        try { console.error('[cleaning-sync][worker] schema_missing table=cleaning_sync_jobs') } catch {}
      }
      return { processed: 0, ok: 0, failed: 0, reclaimed: 0 }
    }
    throw e
  }
  const reclaimMin = Math.max(1, Number(opts.reclaim_timeout_minutes || process.env.CLEANING_SYNC_JOBS_RECLAIM_MINUTES || 10))
  const reclaimed = await reclaimStuckRunning(reclaimMin).catch(() => 0)
  const jobs = await claimJobs(Number(opts.limit || 10))
  let ok = 0, failed = 0
  for (const job of jobs) {
    const jobId = String(job?.id || '')
    const orderId = String(job?.order_id || '')
    const action = String(job?.action || '')
    try {
      console.log(`[cleaning-sync][worker] run start jobId=${jobId} orderId=${orderId} action=${action} attempts=${Number(job?.attempts || 0)}`)
      const outcome = await runOne(job)
      console.log(`[cleaning-sync][worker] run ${outcome.status} jobId=${jobId} orderId=${orderId} action=${action} outcome=${outcome.reason || 'processed'}`)
      if (outcome.status === 'failed') failed++
      else ok++
    } catch (e: any) {
      const info = classifyError(e)
      console.log(`[cleaning-sync][worker] run failed jobId=${jobId} orderId=${orderId} action=${action} code=${info.code} retriable=${info.retriable} message=${info.message}`)
      await markFailedOrRetry(job, info).catch(() => {})
      failed++
    }
  }
  return { processed: jobs.length, ok, failed, reclaimed }
}

let eventTimer: ReturnType<typeof setTimeout> | null = null
let eventTimerDueAt = 0
let eventRunning = false
let eventRerunRequested = false
let eventRetryOnEmpty = false

function eventWorkerEnabled() {
  const jobsEnabled = String(process.env.CLEANING_SYNC_JOBS_ENABLED || 'true').trim().toLowerCase() === 'true'
  const eventEnabled = String(process.env.CLEANING_SYNC_JOBS_EVENT_ENABLED || 'true').trim().toLowerCase() === 'true'
  return jobsEnabled && eventEnabled
}

function setEventTimer(delayMs: number) {
  const delay = Math.max(0, Math.floor(delayMs))
  const dueAt = Date.now() + delay
  if (eventTimer && eventTimerDueAt <= dueAt) return
  if (eventTimer) clearTimeout(eventTimer)
  eventTimerDueAt = dueAt
  eventTimer = setTimeout(() => {
    eventTimer = null
    eventTimerDueAt = 0
    void runEventDrain()
  }, delay)
  try { (eventTimer as any).unref?.() } catch {}
}

async function runEventDrain() {
  if (!eventWorkerEnabled()) return
  if (eventRunning) {
    eventRerunRequested = true
    return
  }

  eventRunning = true
  const retryOnEmpty = eventRetryOnEmpty
  eventRetryOnEmpty = false
  eventRerunRequested = false
  let processed = 0
  let ok = 0
  let failed = 0
  let reclaimed = 0
  let moreWork = false

  try {
    const limit = Math.min(20, Math.max(1, Number(process.env.CLEANING_SYNC_JOBS_BATCH || 10)))
    const reclaimTimeoutMinutes = Math.min(120, Math.max(1, Number(process.env.CLEANING_SYNC_JOBS_RECLAIM_MINUTES || 10)))
    for (let round = 0; round < 20; round++) {
      const result = await processCleaningSyncJobsOnce({
        limit,
        reclaim_timeout_minutes: reclaimTimeoutMinutes,
      })
      processed += Number(result.processed || 0)
      ok += Number(result.ok || 0)
      failed += Number(result.failed || 0)
      reclaimed += Number(result.reclaimed || 0)
      moreWork = Number(result.processed || 0) >= limit
      if (!moreWork) break
    }
    if (processed > 0 || failed > 0 || reclaimed > 0) {
      console.log(`[cleaning-sync-jobs][event] processed=${processed} ok=${ok} failed=${failed} reclaimed=${reclaimed}`)
    }
  } catch (e: any) {
    console.error(`[cleaning-sync-jobs][event] error message=${String(e?.message || '')}`)
  } finally {
    eventRunning = false
  }

  if (eventRerunRequested || moreWork) {
    setEventTimer(25)
  } else if (retryOnEmpty && processed === 0) {
    // Enqueue usually runs inside a transaction. Retry once after COMMIT has had time to finish.
    scheduleCleaningSyncJobsKick(750, false)
  } else if (failed > 0) {
    // Keep retry latency low while this process is alive; the hourly cron remains the durable fallback.
    scheduleCleaningSyncJobsKick(61_000, false)
  }
}

export function scheduleCleaningSyncJobsKick(delayMs = 50, retryOnEmpty = true) {
  if (!eventWorkerEnabled()) return
  eventRetryOnEmpty = eventRetryOnEmpty || retryOnEmpty
  if (eventRunning) {
    eventRerunRequested = true
    return
  }
  setEventTimer(delayMs)
}
