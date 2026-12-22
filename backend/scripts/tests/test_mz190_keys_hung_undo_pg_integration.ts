import assert from 'node:assert/strict'
import path from 'node:path'
import express from 'express'
import { Client } from 'pg'

const connectionString = String(process.env.MZ190_TEST_DATABASE_URL || '').trim()
const productRoot = path.resolve(String(process.env.MZ190_PRODUCT_ROOT || path.resolve(__dirname, '../..')).trim())
const writeEnabled = String(process.env.MZ190_TEST_DATABASE_WRITE || '').trim().toLowerCase() === 'yes'
const taskA = 'TEST-MZ190-UNDO-A'
const taskB = 'TEST-MZ190-UNDO-B'
const propertyA = 'TEST-MZ190-UNDO-PROPERTY-A'
const propertyB = 'TEST-MZ190-UNDO-PROPERTY-B'
const businessDate = '2026-12-22'

function assertSafeLocalDatabase(target = connectionString) {
  if (!target) throw new Error('MZ190_TEST_DATABASE_URL is required')
  if (!writeEnabled) throw new Error('MZ190_TEST_DATABASE_WRITE=yes is required')
  if (String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production') {
    throw new Error('MZ-190 PostgreSQL test refuses NODE_ENV=production')
  }
  const url = new URL(target)
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('MZ-190 test requires PostgreSQL')
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname.toLowerCase())) {
    throw new Error('MZ-190 test accepts loopback PostgreSQL only')
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!/^mz190_test_[a-z0-9_]+$/i.test(database)) {
    throw new Error('MZ-190 test database name must start with mz190_test_')
  }
  for (const key of url.searchParams.keys()) {
    if (key.toLowerCase() !== 'sslmode') throw new Error(`MZ-190 test rejects connection parameter: ${key}`)
  }
  const sslModes = url.searchParams.getAll('sslmode')
  if (sslModes.length > 1 || (sslModes[0] && sslModes[0].toLowerCase() !== 'disable')) {
    throw new Error('MZ-190 test accepts only sslmode=disable')
  }
}

async function prepareSchema(client: Client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY);
    INSERT INTO schema_migrations(version) VALUES
      ('20260902_r5_1_request_schema'),
      ('20260902_r5_2a_core_task_schema')
    ON CONFLICT (version) DO NOTHING;

    CREATE TABLE IF NOT EXISTS properties(
      id text PRIMARY KEY,
      code text,
      address text
    );
    CREATE TABLE IF NOT EXISTS orders(
      id text PRIMARY KEY,
      source text,
      property_id text,
      checkin date,
      checkout date,
      status text
    );
    CREATE TABLE IF NOT EXISTS users(
      id text PRIMARY KEY,
      username text,
      email text,
      display_name text,
      role text,
      property_scope text[]
    );
    CREATE TABLE IF NOT EXISTS user_roles(
      user_id text NOT NULL,
      role_name text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cleaning_tasks(
      id text PRIMARY KEY,
      property_id text,
      order_id text,
      task_type text,
      type text,
      task_date date,
      date date,
      status text,
      execution_state text,
      assignee_id text,
      cleaner_id text,
      inspector_id text,
      inspection_mode text,
      inspection_scope text,
      inspection_due_date date,
      inspection_replaced_by_checkin_task_id text,
      inspection_replaced_original_due_date date,
      linked_checkout_task_id text,
      checkin_time text,
      guest_ready_checkin_requirement_version bigint NOT NULL DEFAULT 0,
      source text,
      updated_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS work_tasks(
      id text PRIMARY KEY,
      task_kind text NOT NULL,
      source_type text NOT NULL,
      source_id text NOT NULL,
      property_id text,
      title text NOT NULL DEFAULT '',
      summary text,
      scheduled_date date,
      assignee_id text,
      status text NOT NULL DEFAULT 'todo',
      urgency text NOT NULL DEFAULT 'medium',
      updated_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(source_type, source_id)
    );
    CREATE SEQUENCE IF NOT EXISTS work_task_events_sequence_no_seq AS bigint;
    CREATE TABLE IF NOT EXISTS work_task_event_versions(
      task_id text PRIMARY KEY,
      last_version bigint NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS work_task_events(
      id text PRIMARY KEY,
      event_id text NOT NULL UNIQUE,
      sequence_no bigint NOT NULL UNIQUE,
      task_id text NOT NULL,
      task_version bigint NOT NULL,
      source_type text NOT NULL,
      source_ref_ids text[] NOT NULL DEFAULT '{}',
      event_type text NOT NULL,
      change_scope text NOT NULL,
      changed_fields text[] NOT NULL DEFAULT '{}',
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      occurred_at timestamptz NOT NULL,
      caused_by_user_id text,
      visibility_hints jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS work_task_action_audits(
      id text PRIMARY KEY,
      source_type text NOT NULL,
      source_id text NOT NULL,
      performed_as_action text NOT NULL,
      performed_at timestamptz NOT NULL DEFAULT now(),
      status_after text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    );
  `)
}

async function waitForEventCount(client: Client, expected: number) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const count = Number((await client.query(
      `SELECT COUNT(*)::int AS count FROM work_task_events WHERE task_id = ANY($1::text[])`,
      [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]],
    )).rows[0]?.count || 0)
    if (count === expected) return count
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const count = Number((await client.query(
    `SELECT COUNT(*)::int AS count FROM work_task_events WHERE task_id = ANY($1::text[])`,
    [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]],
  )).rows[0]?.count || 0)
  assert.equal(count, expected, 'timed out waiting for the exact synthetic event count')
  return count
}

async function snapshot(client: Client) {
  const tasks = (await client.query(
    `SELECT id, status, xmin::text AS row_version, updated_at::text AS updated_at
       FROM cleaning_tasks
      WHERE id = ANY($1::text[])
      ORDER BY id`,
    [[taskA, taskB]],
  )).rows
  const eventCount = Number((await client.query(
    `SELECT COUNT(*)::int AS count FROM work_task_events WHERE task_id = ANY($1::text[])`,
    [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]],
  )).rows[0]?.count || 0)
  const eventVersions = (await client.query(
    `SELECT task_id, last_version FROM work_task_event_versions
      WHERE task_id = ANY($1::text[])
      ORDER BY task_id`,
    [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]],
  )).rows
  const audits = Number((await client.query(
    `SELECT COUNT(*)::int AS count FROM work_task_action_audits
      WHERE source_type='cleaning_tasks' AND source_id = ANY($1::text[])`,
    [[taskA, taskB]],
  )).rows[0]?.count || 0)
  return { tasks, eventCount, eventVersions, audits }
}

function savePayload(taskId: string, action: 'set_keys_hung' | 'clear_keys_hung', receipt?: string) {
  return {
    date: businessDate,
    mode: 'board',
    rows: [{ row_key: 'region:test-mz190-undo', row_type: 'region', row_title: 'TEST MZ-190', row_order: 1 }],
    items: [],
    row_assignments: [],
    cleaning_assignments: [{
      task_id: taskId,
      inspection_mode: 'same_day',
      inspection_scope: 'inspect_and_hang',
      inspection_due_date: null,
      status_action: action,
      ...(receipt ? { keys_hung_undo_receipt: receipt } : {}),
    }],
    work_assignments: [],
    task_flags: [],
  }
}

async function main() {
  assertSafeLocalDatabase()
  const target = new URL(connectionString)
  process.env.NODE_ENV = 'test'
  process.env.DATABASE_URL = connectionString
  process.env.DATABASE_DIRECT_URL = ''
  process.env.NOTIFICATION_WORKER_ENABLED = 'false'
  process.env.NOTIFICATION_WORKER_RUN_ON_START = 'false'
  process.env.PDF_JOBS_MODE = 'disabled'
  process.env.PERSONNEL_SETTLEMENT_WEEKLY_ENABLED = 'false'

  const pgModule = require('pg')
  const NativePool = pgModule.Pool
  class Mz190LocalOnlyPool extends NativePool {
    constructor(config: any) {
      const configuredTarget = String(config?.connectionString || connectionString)
      assertSafeLocalDatabase(configuredTarget)
      super({ ...config, connectionString: configuredTarget, ssl: false })
    }
  }
  pgModule.Pool = Mz190LocalOnlyPool

  const admin = new Client({ connectionString, ssl: false })
  let runtimePool: any = null
  let server: ReturnType<express.Express['listen']> | null = null
  await admin.connect()
  try {
    const identity = (await admin.query(
      `SELECT current_database() AS database,
              host(inet_server_addr()) AS address,
              inet_server_port() AS port`,
    )).rows[0]
    assert.equal(identity.database, decodeURIComponent(target.pathname.replace(/^\//, '')))
    assert.ok(['127.0.0.1', '::1'].includes(String(identity.address || '')), `database is not loopback: ${String(identity.address || '')}`)
    assert.notEqual(Number(identity.port), 5432, 'default PostgreSQL port is forbidden')
    await prepareSchema(admin)
    await admin.query(`DELETE FROM work_task_events WHERE task_id = ANY($1::text[])`, [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]])
    await admin.query(`DELETE FROM work_task_event_versions WHERE task_id = ANY($1::text[])`, [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]])
    await admin.query(`DELETE FROM work_task_action_audits WHERE source_type='cleaning_tasks' AND source_id = ANY($1::text[])`, [[taskA, taskB]])
    await admin.query(`DELETE FROM cleaning_tasks WHERE id = ANY($1::text[])`, [[taskA, taskB]])
    await admin.query(`DELETE FROM properties WHERE id = ANY($1::text[])`, [[propertyA, propertyB]])
    await admin.query(
      `INSERT INTO properties(id, code, address) VALUES
         ($1, $1, 'TEST MZ-190 property A'),
         ($2, $2, 'TEST MZ-190 property B')`,
      [propertyA, propertyB],
    )
    await admin.query(
      `INSERT INTO cleaning_tasks(
         id, property_id, task_type, type, task_date, date, status, execution_state,
         inspection_mode, inspection_scope, source
       ) VALUES
         ($1, $3, 'checkin_clean', 'checkin_clean', $5::date, $5::date, 'assigned', 'active', 'same_day', 'inspect_and_hang', 'manual'),
         ($2, $4, 'checkin_clean', 'checkin_clean', $5::date, $5::date, 'assigned', 'active', 'same_day', 'inspect_and_hang', 'manual')`,
      [taskA, taskB, propertyA, propertyB, businessDate],
    )

    const [{ pgPool }, { warmupR5TaskRuntimeSchema }, { router }] = await Promise.all([
      import(`${productRoot}/src/dbAdapter`),
      import(`${productRoot}/src/lib/r5RequestSchema`),
      import(`${productRoot}/src/modules/task_center`),
    ])
    runtimePool = pgPool
    assert.ok(runtimePool, 'product PostgreSQL pool is required')
    await warmupR5TaskRuntimeSchema()

    const app = express()
    app.use(express.json())
    app.use((req: any, _res, next) => {
      req.user = { sub: 'TEST-MZ190-MANAGER', username: 'TEST-MZ190-MANAGER', role: 'admin', roles: ['admin'] }
      next()
    })
    app.use('/task-center', router)
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve, reject) => {
      server?.once('listening', resolve)
      server?.once('error', reject)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const endpoint = `http://127.0.0.1:${address.port}/task-center/save-board`
    const post = async (body: unknown) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const text = await response.text()
      return { status: response.status, body: text ? JSON.parse(text) : null }
    }
    const receiptFor = (response: any, taskId: string) => {
      const matches = Array.isArray(response?.keys_hung_undo_receipts)
        ? response.keys_hung_undo_receipts.filter((item: any) => String(item?.task_id || '') === taskId)
        : []
      assert.equal(matches.length, 1, `successful set_keys_hung must return one receipt for ${taskId}`)
      assert.ok(String(matches[0]?.receipt || ''), `receipt for ${taskId} must be non-empty`)
      return String(matches[0].receipt)
    }

    const firstSet = await post(savePayload(taskA, 'set_keys_hung'))
    process.stdout.write(`mz190 first set status=${firstSet.status} receipt_count=${Array.isArray(firstSet.body?.keys_hung_undo_receipts) ? firstSet.body.keys_hung_undo_receipts.length : 0}\n`)
    assert.equal(firstSet.status, 200)
    const firstReceiptA = receiptFor(firstSet.body, taskA)
    await waitForEventCount(admin, 1)

    const matchingUndo = await post(savePayload(taskA, 'clear_keys_hung', firstReceiptA))
    assert.equal(matchingUndo.status, 200)
    assert.equal(matchingUndo.body?.changed_tasks?.cleaning, 1)
    await waitForEventCount(admin, 2)
    assert.equal((await snapshot(admin)).tasks.find((row: any) => row.id === taskA)?.status, 'pending')

    const secondSet = await post(savePayload(taskA, 'set_keys_hung'))
    assert.equal(secondSet.status, 200)
    const secondReceiptA = receiptFor(secondSet.body, taskA)
    assert.notEqual(secondReceiptA, firstReceiptA, 'a later successful operation must return a new row-version receipt')
    await waitForEventCount(admin, 3)
    const beforeStaleUndo = await snapshot(admin)

    const staleUndo = await post(savePayload(taskA, 'clear_keys_hung', firstReceiptA))
    assert.equal(staleUndo.status, 409)
    assert.equal(staleUndo.body?.code, 'keys_hung_undo_conflict')
    assert.equal(staleUndo.body?.task_id, taskA)
    assert.equal(staleUndo.body?.refresh_required, true)
    assert.equal(Object.prototype.hasOwnProperty.call(staleUndo.body || {}, 'keys_hung_undo_receipts'), false, 'conflict must not mint a replacement receipt')
    assert.deepEqual(await snapshot(admin), beforeStaleUndo, 'stale receipt conflict must leave task, event version and audit state unchanged')

    const setB = await post(savePayload(taskB, 'set_keys_hung'))
    assert.equal(setB.status, 200)
    const receiptB = receiptFor(setB.body, taskB)
    await waitForEventCount(admin, 4)
    const beforeCrossTaskUndo = await snapshot(admin)

    const crossTaskUndo = await post(savePayload(taskA, 'clear_keys_hung', receiptB))
    assert.equal(crossTaskUndo.status, 409)
    assert.equal(crossTaskUndo.body?.code, 'keys_hung_undo_conflict')
    assert.equal(crossTaskUndo.body?.task_id, taskA)
    assert.equal(crossTaskUndo.body?.refresh_required, true)
    assert.deepEqual(await snapshot(admin), beforeCrossTaskUndo, 'another task receipt must not write either task, event version or audit state')

    process.stdout.write('test_mz190_keys_hung_undo_pg_integration: PASS (1 scenario, 3 guarded outcomes)\n')
  } finally {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()))
    if (runtimePool) await runtimePool.end()
    try {
      if ((await admin.query(`SELECT to_regclass('public.work_task_events') AS table_name`)).rows[0]?.table_name) {
        await admin.query(`DELETE FROM work_task_events WHERE task_id = ANY($1::text[])`, [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]])
      }
      if ((await admin.query(`SELECT to_regclass('public.work_task_event_versions') AS table_name`)).rows[0]?.table_name) {
        await admin.query(`DELETE FROM work_task_event_versions WHERE task_id = ANY($1::text[])`, [[`cleaning_task:${taskA}`, `cleaning_task:${taskB}`]])
      }
      if ((await admin.query(`SELECT to_regclass('public.work_task_action_audits') AS table_name`)).rows[0]?.table_name) {
        await admin.query(`DELETE FROM work_task_action_audits WHERE source_type='cleaning_tasks' AND source_id = ANY($1::text[])`, [[taskA, taskB]])
      }
      if ((await admin.query(`SELECT to_regclass('public.cleaning_tasks') AS table_name`)).rows[0]?.table_name) {
        await admin.query(`DELETE FROM cleaning_tasks WHERE id = ANY($1::text[])`, [[taskA, taskB]])
      }
      if ((await admin.query(`SELECT to_regclass('public.properties') AS table_name`)).rows[0]?.table_name) {
        await admin.query(`DELETE FROM properties WHERE id = ANY($1::text[])`, [[propertyA, propertyB]])
      }
    } finally {
      await admin.end()
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
