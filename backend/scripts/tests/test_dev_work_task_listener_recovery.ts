import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import Module from 'node:module'

type Stream = { open: (lastId?: string, user?: string) => Promise<void>; close: () => void; output: string[] }
const target = require.resolve('../../src/services/workTaskEvents')
const assertRuntimeSchemaReady = () => {}
const shutdown = () => Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' })
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

async function scenario(appEnv: string, databaseRole: string, shutdownDuringFirstListen = false) {
  const oldEnv = { ...process.env }
  process.env.APP_ENV = appEnv
  process.env.DATABASE_ROLE = databaseRole
  process.env.DATABASE_DIRECT_URL = 'test-fixture'
  process.env.PG_LISTENER_RETRY_MS = '5000'

  let listenerConnects = 0
  let businessQueries = 0
  const listening: FakeClient[] = []
  const resets: Array<() => void> = []
  let timers: Array<() => void> = []
  let connectingFailure: Error | null = null
  const oldSetTimeout = global.setTimeout
  const oldClearTimeout = global.clearTimeout
  class FakeClient extends EventEmitter {
    async query(sql: string) {
      assert.match(sql, /^(UN)?LISTEN work_task_events$/)
      if (sql.startsWith('LISTEN ') && shutdownDuringFirstListen && listenerConnects === 1) throw shutdown()
    }
    release() {}
  }
  class FakePool extends EventEmitter {
    async connect() {
      listenerConnects++
      if (connectingFailure) {
        const e = connectingFailure
        connectingFailure = null
        throw e
      }
      const c = new FakeClient()
      listening.push(c)
      return c
    }
  }
  const main = Object.assign(new EventEmitter(), {
    async query(_sql: string, args: unknown[]) {
      businessQueries++
      main.emit('acquire')
      return { rows: args?.[0] === 'fixture-event' ? [{
        id: 'fixture-event', event_id: 'fixture-event',
        sequence_no: 1, task_id: 'fixture-task', source_type: 'cleaning_tasks',
        event_type: 'TASK_UPDATED', visibility_hints: { user_ids: ['staff-1'] },
      }] : [] }
    },
  })
  const loader = Module as any
  const oldLoad = loader._load
  const oldError = console.error
  let api: typeof import('../../src/services/workTaskEvents')
  delete require.cache[target]
  loader._load = function (name: string, parent: NodeModule, isMain: boolean) {
    if (parent?.filename === target) {
      if (name === '../dbAdapter') return { hasPg: true, pgPool: main }
      if (name === 'pg') return { Pool: FakePool }
      if (name === '../lib/r5RequestSchema') return { assertR5TaskRuntimeSchemaReady: assertRuntimeSchemaReady }
      if (name === 'jsonwebtoken') return { verify: () => null }
      if (name === 'uuid') return { v4: () => 'fixture-uuid' }
    }
    return oldLoad.call(this, name, parent, isMain)
  }
  try { api = require(target) } finally { loader._load = oldLoad }
  global.setTimeout = ((f: () => void, ms: number) => {
    assert.equal(ms, 5000)
    timers.push(f)
    return { unref() {}, fixture: f }
  }) as any
  global.clearTimeout = ((timer: any) => { timers = timers.filter((f) => f !== timer.fixture) }) as any
  console.error = () => {}

  function stream(): Stream {
    const req = Object.assign(new EventEmitter(), { headers: {} as Record<string, string>, query: {}, user: { sub: 'staff-1' } })
    const output: string[] = []
    const res = { setHeader() {}, flushHeaders() {}, write(chunk: string) { output.push(chunk) } }
    const close = () => req.emit('close')
    resets.push(close)
    return {
      async open(lastId, user) {
        if (lastId) req.headers['last-event-id'] = lastId
        if (user) req.user.sub = user
        await api.streamWorkTaskEvents(req as any, res as any)
        await flush()
      },
      close: () => { close() },
      output,
    }
  }

  try {
    const first = stream()
    await first.open()
    assert.equal(listenerConnects, 1)
    if (!shutdownDuringFirstListen) listening[0].emit('error', shutdown())
    if (appEnv !== 'dev' || databaseRole !== 'dev') {
      assert.equal(timers.length, 1, 'formal runtime retains existing retry')
      timers.shift()!()
      await flush()
      assert.equal(listenerConnects, 2)
      assert(!first.output.join('').includes('dev_listener_resumed'))
      return
    }

    assert.equal(timers.length, 0, 'Neon suspension must not arm the Dev retry timer')
    const second = stream()
    await second.open('old-event', 'staff-2')
    assert.equal(listenerConnects, 1, 'passive SSE connection cannot restart parked listener')
    assert.equal(businessQueries, 0, 'passive replay cannot wake the Dev database')
    assert(!second.output.join('').includes('resync_required'))

    connectingFailure = shutdown()
    main.emit('acquire')
    await flush()
    assert.equal(timers.length, 0, 'failed restart does not poll')
    assert.equal(listenerConnects, 2)
    assert(!first.output.join('').includes('resync_required'))

    main.emit('acquire')
    main.emit('acquire')
    await flush()
    assert.equal(listenerConnects, 3, 'concurrent business requests share one listener')
    for (const opened of [first, second]) {
      assert.equal(opened.output.filter((line) => line === 'event: resync_required\n').length, 1)
    }

    listening.at(-1)!.emit('notification', { payload: 'fixture-event' })
    await flush()
    assert(first.output.join('').includes('event: work_task_event'))
    assert(!second.output.join('').includes('fixture-task'), 'existing event visibility stays unchanged')
    listening.at(-1)!.emit('end')
    assert.equal(timers.length, 0)
    first.close()
    second.close()
    main.emit('acquire')
    await flush()
    assert.equal(listenerConnects, 3, 'no active streams means no reacquisition')
  } finally {
    for (const cleanup of resets) cleanup()
    global.setTimeout = oldSetTimeout
    global.clearTimeout = oldClearTimeout
    console.error = oldError
    process.env = oldEnv
    delete require.cache[target]
  }
}

async function run() {
  await scenario('dev', 'dev')
  await scenario('dev', 'dev', true)
  await scenario('prod', 'prod')
  await scenario('dev', 'prod')
  console.log('Dev task-list listener: parking, passive reconnect, restore, catch-up, visibility, and environment guards passed')
}

void run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
