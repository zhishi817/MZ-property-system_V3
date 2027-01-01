import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { ChildProcess, spawn, spawnSync } from 'node:child_process'
import bcrypt from 'bcryptjs'
import { Client } from 'pg'

const ROOT = path.resolve(__dirname, '../../..')
const BACKEND_ROOT = path.join(ROOT, 'backend')
const NODE_MODULES = path.join(BACKEND_ROOT, 'node_modules')
const TS_NODE_REGISTER = path.join(NODE_MODULES, 'ts-node/register/transpile-only')
const REQUIRED_PG16_TOOLS = ['postgres', 'initdb', 'pg_ctl', 'createdb'] as const
const STANDARD_PG16_BIN_DIRECTORIES = [
  '/opt/homebrew/opt/postgresql@16/bin',
  '/usr/local/opt/postgresql@16/bin',
  '/Applications/Postgres.app/Contents/Versions/16/bin',
  '/Library/PostgreSQL/16/bin',
  '/usr/lib/postgresql/16/bin',
] as const
const TEST_TICKET = 'MZ-000'
const TEST_TICKET_SLUG = 'mz000'
const COMMAND_TIMEOUT_MS = 60_000
const IO_TIMEOUT_MS = 10_000

function validatePostgres16BinDirectory(value: string, source: string) {
  if (!path.isAbsolute(value)) throw new Error(`${source}_must_be_absolute:${value}`)
  let binDirectory: string
  let binDirectoryStat: fs.Stats
  try {
    binDirectory = fs.realpathSync(value)
    binDirectoryStat = fs.statSync(binDirectory)
  } catch (error) {
    throw new Error(`${source}_unavailable:${value}:${error instanceof Error ? error.message : String(error)}`)
  }
  if (!binDirectoryStat.isDirectory()) throw new Error(`${source}_not_directory:${binDirectory}`)

  for (const tool of REQUIRED_PG16_TOOLS) {
    const executable = path.join(binDirectory, tool)
    try {
      fs.accessSync(executable, fs.constants.X_OK)
    } catch {
      throw new Error(`${source}_tool_not_executable:${executable}`)
    }
    const result = spawnSync(executable, ['--version'], {
      env: { PATH: process.env.PATH || '' },
      encoding: 'utf8',
      timeout: IO_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    })
    const output = String(result.stdout || result.stderr || '').trim()
    const major = output.match(/\b(\d+)(?:\.\d+)?\b/)?.[1]
    if (result.error || result.status !== 0 || !/\bPostgreSQL\b/i.test(output) || major !== '16') {
      const reason = result.error instanceof Error ? `${result.error.name}:${result.error.message}` : ''
      throw new Error(`${source}_tool_version_refused:${tool}:exit=${String(result.status)}:signal=${String(result.signal)}:major=${major || 'unknown'}:reason=${reason}:output=${output.slice(-200)}`)
    }
  }
  return binDirectory
}

function resolvePostgres16BinDirectory() {
  const explicit = String(process.env.MZ_LOCAL_BOOTSTRAP_PG_BIN || '').trim()
  if (explicit) return validatePostgres16BinDirectory(explicit, 'explicit_pg16_bin')

  const rejected: string[] = []
  for (const candidate of STANDARD_PG16_BIN_DIRECTORIES) {
    if (!fs.existsSync(candidate)) continue
    try {
      return validatePostgres16BinDirectory(candidate, 'standard_pg16_bin')
    } catch (error) {
      rejected.push(error instanceof Error ? error.message : String(error))
    }
  }
  throw new Error(`postgresql_16_bin_not_found:checked=${STANDARD_PG16_BIN_DIRECTORIES.join(',')}:rejected=${rejected.join('|') || 'none'}:set_MZ_LOCAL_BOOTSTRAP_PG_BIN_to_an_absolute_pg16_bin_directory`)
}

function assertNoBackendDotenvConfiguration() {
  if (String(process.env.DOTENV_CONFIG_PATH || '').trim()) throw new Error('dotenv_config_path_refused')
  if (String(process.env.DOTENV_KEY || '').trim()) throw new Error('dotenv_key_refused')
  const dotenvFiles = [
    path.join(BACKEND_ROOT, '.env.local'),
    path.join(BACKEND_ROOT, '.env'),
    path.join(BACKEND_ROOT, '.env.local.vault'),
    path.join(BACKEND_ROOT, '.env.vault'),
  ]
  const present = dotenvFiles.filter((file) => fs.existsSync(file)).map((file) => path.basename(file))
  if (present.length) throw new Error(`backend_dotenv_files_refused:${present.join(',')}`)
}

function command(name: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string, timeout = COMMAND_TIMEOUT_MS) {
  const result = spawnSync(name, args, { cwd, env, encoding: 'utf8', timeout, killSignal: 'SIGKILL' })
  if (result.error || result.status !== 0) {
    const reason = result.error instanceof Error ? `${result.error.name}:${result.error.message}` : ''
    throw new Error(`${path.basename(name)}_failed exit=${String(result.status)} signal=${String(result.signal)} reason=${reason} stderr=${String(result.stderr || '').trim().slice(-1000)}`)
  }
  return result
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}_timeout_${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function portExplicitlyRefused(port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    let settled = false
    const done = (released: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(released)
    }
    socket.once('connect', () => done(false))
    socket.once('error', (error: NodeJS.ErrnoException) => done(error.code === 'ECONNREFUSED'))
    socket.setTimeout(750, () => done(false))
  })
}

async function findAvailableLoopbackPort(excluded: ReadonlySet<number> = new Set()): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const port = crypto.randomInt(49_152, 65_536)
    if (excluded.has(port)) continue
    if (await portExplicitlyRefused(port)) return port
  }
  throw new Error('no_available_loopback_port_found')
}

function childExited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null
}

async function stopChild(child: ChildProcess | null): Promise<boolean> {
  if (!child || childExited(child)) return true
  try {
    child.kill('SIGTERM')
  } catch {
    return childExited(child)
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (childExited(child)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  try {
    child.kill('SIGKILL')
  } catch {
    return childExited(child)
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (childExited(child)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return childExited(child)
}

async function fetchJson(url: string, init?: RequestInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3_000)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const text = await response.text()
    let body: any = null
    try { body = JSON.parse(text) } catch { body = { raw: text.slice(0, 200) } }
    return { response, body }
  } finally {
    clearTimeout(timer)
  }
}

async function waitForReady(url: string, child: ChildProcess) {
  const deadline = Date.now() + 15_000
  let last: any = null
  while (Date.now() < deadline) {
    if (childExited(child)) throw new Error(`backend_exited_early exit=${String(child.exitCode)} signal=${String(child.signalCode)}`)
    try {
      last = await fetchJson(url)
      if (last.response.ok && last.body?.warmup?.status === 'ready') return last
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`backend_readiness_timeout:${JSON.stringify(last?.body || {})}`)
}

function validCleanupRoot(value: string, systemTempRoot: string) {
  try {
    const link = fs.lstatSync(value)
    const stat = fs.statSync(value)
    const canonical = fs.realpathSync(value)
    return !link.isSymbolicLink()
      && stat.isDirectory()
      && typeof process.getuid === 'function'
      && stat.uid === process.getuid()
      && (stat.mode & 0o077) === 0
      && path.dirname(canonical) === systemTempRoot
      && /^mz000-pg-[a-z0-9]+$/i.test(path.basename(canonical))
  } catch {
    return false
  }
}

async function main() {
  if (process.env.DATABASE_URL) throw new Error('run_with_database_environment_cleared')
  assertNoBackendDotenvConfiguration()
  if (typeof process.getuid !== 'function') throw new Error('local_uid_unavailable')
  const dependencyLink = fs.lstatSync(NODE_MODULES)
  const dependencyStat = fs.statSync(NODE_MODULES)
  if (dependencyLink.isSymbolicLink() || !dependencyStat.isDirectory()) throw new Error('physical_candidate_dependencies_required')

  const pgBin = resolvePostgres16BinDirectory()

  const systemTempRoot = fs.realpathSync(os.tmpdir())
  const tempRoot = fs.mkdtempSync(path.join(systemTempRoot, `${TEST_TICKET_SLUG}-pg-`))
  const dataDirectory = path.join(tempRoot, 'data')
  const socketDirectory = path.join(tempRoot, 'socket')
  const homeDirectory = path.join(tempRoot, 'home')
  const certificatePath = path.join(tempRoot, 'server.crt')
  const keyPath = path.join(tempRoot, 'server.key')
  const networkGuardPath = path.join(tempRoot, 'network-guard.cjs')
  const leaseMarkerPath = path.join(tempRoot, '.mz-local-bootstrap-lease.json')
  const runId = crypto.randomUUID()
  const suffix = path.basename(tempRoot).replace(/[^a-z0-9]/gi, '').toLowerCase()
  const databaseName = `${TEST_TICKET_SLUG}_ephemeral_${suffix}`
  const cleanEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH || '',
    HOME: homeDirectory,
    TMPDIR: systemTempRoot,
    LC_ALL: 'C',
    LANG: 'C',
  }

  let databasePort: number | null = null
  let backendPort: number | null = null
  let databaseUrl = ''
  let databaseStartAttempted = false
  let backendStartAttempted = false
  let backend: ChildProcess | null = null
  let client: Client | null = null
  let assertionsPassed = false
  let primaryError: unknown = null
  let backendOutput = ''

  const scrub = (value: unknown) => String(value || '')
    .replaceAll(databaseName, '[database]')
    .replaceAll(tempRoot, '[temp]')
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]')
    .slice(-2000)

  try {
    fs.mkdirSync(socketDirectory)
    fs.mkdirSync(homeDirectory)
    databasePort = await findAvailableLoopbackPort()
    backendPort = await findAvailableLoopbackPort(new Set([databasePort]))
    assert.notEqual(databasePort, 5432)
    assert.notEqual(backendPort, 5432)

    const username = os.userInfo().username
    databaseUrl = `postgresql://${encodeURIComponent(username)}@127.0.0.1:${databasePort}/${databaseName}`

    command(path.join(pgBin, 'initdb'), ['-D', dataDirectory, '-A', 'trust', '-U', username, '--no-locale'], cleanEnv)
    fs.writeFileSync(leaseMarkerPath, JSON.stringify({
      version: 1,
      ticket: TEST_TICKET,
      run_id: runId,
      owner_uid: process.getuid(),
      temp_root: fs.realpathSync(tempRoot),
      data_directory: fs.realpathSync(dataDirectory),
      database_name: databaseName,
      database_port: databasePort,
    }), { flag: 'wx', mode: 0o600 })

    command('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1',
      '-subj', '/CN=127.0.0.1', '-keyout', keyPath, '-out', certificatePath,
    ], cleanEnv, undefined, 15_000)
    fs.chmodSync(keyPath, 0o600)

    databaseStartAttempted = true
    command(path.join(pgBin, 'pg_ctl'), [
      '-D', dataDirectory,
      '-l', path.join(tempRoot, 'postgres.log'),
      '-o', `-h 127.0.0.1 -p ${databasePort} -k ${socketDirectory} -c ssl=on -c ssl_cert_file=${certificatePath} -c ssl_key_file=${keyPath}`,
      '-w', 'start',
    ], cleanEnv, undefined, 30_000)
    command(path.join(pgBin, 'createdb'), ['-h', '127.0.0.1', '-p', String(databasePort), '-U', username, databaseName], cleanEnv, undefined, 15_000)

    const bootstrap = command(process.execPath, [
      '-r', TS_NODE_REGISTER,
      path.join(BACKEND_ROOT, 'scripts', 'local_isolated_empty_db_bootstrap.ts'),
    ], {
      ...cleanEnv,
      NODE_PATH: NODE_MODULES,
      TS_NODE_PROJECT: path.join(BACKEND_ROOT, 'tsconfig.json'),
      NODE_ENV: 'test',
      DATABASE_ROLE: 'test',
      DATABASE_URL: databaseUrl,
      MZ_LOCAL_BOOTSTRAP_ALLOW: '1',
      MZ_LOCAL_BOOTSTRAP_TICKET: TEST_TICKET,
      MZ_LOCAL_BOOTSTRAP_EXPECTED_DATABASE: databaseName,
      MZ_LOCAL_BOOTSTRAP_EXPECTED_PORT: String(databasePort),
      MZ_LOCAL_BOOTSTRAP_EXPECTED_RUN_ID: runId,
      MZ_LOCAL_BOOTSTRAP_EXPECTED_TEMP_ROOT: tempRoot,
      MZ_LOCAL_BOOTSTRAP_EXPECTED_DATA_DIR: dataDirectory,
    }, BACKEND_ROOT)
    assert.match(bootstrap.stdout, /MZ_LOCAL_BOOTSTRAP_OK ticket=MZ-000/)

    client = new Client({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: IO_TIMEOUT_MS,
      query_timeout: IO_TIMEOUT_MS,
    })
    await withTimeout(client.connect(), IO_TIMEOUT_MS, 'pg_client_connect')

    const userId = crypto.randomUUID()
    const syntheticUsername = `${TEST_TICKET_SLUG}_admin_${suffix}`
    const syntheticPassword = crypto.randomBytes(24).toString('base64url')
    const passwordHash = await withTimeout(bcrypt.hash(syntheticPassword, 10), IO_TIMEOUT_MS, 'password_hash')
    await withTimeout(client.query(
      'INSERT INTO users(id, username, email, password_hash, role) VALUES($1,$2,$3,$4,$5)',
      [userId, syntheticUsername, `${syntheticUsername}@example.invalid`, passwordHash, 'admin'],
    ), IO_TIMEOUT_MS, 'insert_synthetic_user')
    await withTimeout(client.query(
      'INSERT INTO user_roles(user_id, role_name) VALUES($1,$2)',
      [userId, 'admin'],
    ), IO_TIMEOUT_MS, 'insert_synthetic_role')

    fs.writeFileSync(networkGuardPath, `
      const net = require('node:net')
      const original = net.Socket.prototype.connect
      net.Socket.prototype.connect = function (...args) {
        let options = typeof args[0] === 'object' ? args[0] : { port: args[0], host: args[1] }
        if (Array.isArray(options)) options = options[0]
        const host = String(options?.host || options?.hostname || '')
        if (options?.path || host === '127.0.0.1' || host === 'localhost' || host === '::1') {
          return original.apply(this, args)
        }
        throw new Error('local_bootstrap_external_network_denied')
      }
    `, { mode: 0o600 })

    backendStartAttempted = true
    backend = spawn(process.execPath, [
      '-r', networkGuardPath,
      '-r', TS_NODE_REGISTER,
      path.join(BACKEND_ROOT, 'src', 'index.ts'),
    ], {
      cwd: BACKEND_ROOT,
      env: {
        ...cleanEnv,
        NODE_PATH: NODE_MODULES,
        TS_NODE_PROJECT: path.join(BACKEND_ROOT, 'tsconfig.json'),
        NODE_ENV: 'test',
        APP_ENV: 'dev',
        DATABASE_ROLE: 'test',
        DATABASE_URL: databaseUrl,
        JWT_SECRET: crypto.randomBytes(32).toString('hex'),
        PORT_OVERRIDE: String(backendPort),
        MZ_DEV_PREVIEW: '1',
        DEV_PREVIEW_BIND_HOST: '127.0.0.1',
        MZ_DEV_PREVIEW_DISABLE_RUNTIME_DDL: '1',
        STARTUP_WARMUP_MODE: 'readonly',
        STARTUP_WARMUP_RETRIES: '1',
        ALLOWED_ORIGINS: `http://127.0.0.1:${backendPort}`,
        FRONTEND_BASE_URL: `http://127.0.0.1:${backendPort}`,
        FRONTEND_URL: `http://127.0.0.1:${backendPort}`,
        EMAIL_SYNC_SCHEDULE_ENABLED: 'false',
        EMAIL_SYNC_WATCHDOG_ENABLED: 'false',
        NOTIFICATION_WORKER_ENABLED: 'false',
        NOTIFICATION_WORKER_RUN_ON_START: 'false',
        CLEANING_SYNC_JOBS_ENABLED: 'false',
        CLEANING_SYNC_JOBS_EVENT_ENABLED: 'false',
        CLEANING_SYNC_RETRY_ENABLED: 'false',
        CLEANING_BACKFILL_FAST_ENABLED: 'false',
        CLEANING_BACKFILL_SLOW_ENABLED: 'false',
        JOB_RUNS_PRUNE_ENABLED: 'false',
        KEY_UPLOAD_SLA_ENABLED: 'false',
        KEY_UPLOAD_REMINDER_ENABLED: 'false',
        DAY_END_HANDOVER_REMINDER_ENABLED: 'false',
        PERSONNEL_SETTLEMENT_WEEKLY_ENABLED: 'false',
        FEATURE_CLEANING_APP: 'false',
        PDF_JOBS_MODE: 'disabled',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    backend.stdout?.on('data', (chunk) => { backendOutput += String(chunk).slice(-2000) })
    backend.stderr?.on('data', (chunk) => { backendOutput += String(chunk).slice(-2000) })
    await withTimeout(new Promise<void>((resolve, reject) => {
      backend?.once('spawn', resolve)
      backend?.once('error', reject)
    }), 3_000, 'backend_spawn')

    const baseUrl = `http://127.0.0.1:${backendPort}`
    const ready = await waitForReady(`${baseUrl}/health/ready`, backend)
    assert.equal(ready.response.status, 200)
    assert.equal(ready.body.status, 'ok')

    const config = await fetchJson(`${baseUrl}/health/config`)
    assert.equal(config.response.status, 200)
    assert.equal(config.body.database_role, 'test')
    assert.equal(config.body.bind_host, '127.0.0.1')
    assert.equal(config.body.runtime_ddl_disabled, true)

    const login = await fetchJson(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: syntheticUsername, password: syntheticPassword }),
    })
    assert.equal(login.response.status, 200)
    assert.equal(login.body.role, 'admin')
    assert.equal(typeof login.body.token, 'string')

    const me = await fetchJson(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${login.body.token}` },
    })
    assert.equal(me.response.status, 200)
    assert.equal(me.body.id, userId)

    const properties = await fetchJson(`${baseUrl}/properties`, {
      headers: { authorization: `Bearer ${login.body.token}` },
    })
    assert.equal(properties.response.status, 200)
    assert.ok(Array.isArray(properties.body))

    const maintenance = await fetchJson(`${baseUrl}/crud/property_maintenance`, {
      headers: { authorization: `Bearer ${login.body.token}` },
    })
    assert.equal(maintenance.response.status, 200)
    assert.ok(Array.isArray(maintenance.body))
    assert.equal(maintenance.body.length, 0)

    const counts = await withTimeout(client.query(`
      SELECT (SELECT COUNT(*)::int FROM users) AS users,
             (SELECT COUNT(*)::int FROM sessions) AS sessions,
             (SELECT COUNT(*)::int FROM properties) AS properties,
             (SELECT COUNT(*)::int FROM property_maintenance) AS maintenance
    `), IO_TIMEOUT_MS, 'read_synthetic_counts')
    assert.deepEqual(counts.rows[0], { users: 1, sessions: 1, properties: 0, maintenance: 0 })
    assertionsPassed = true
  } catch (error) {
    primaryError = error
    if (backendOutput) console.error(`MZ_LOCAL_BACKEND_OUTPUT=${scrub(backendOutput)}`)
  } finally {
    const cleanupErrors: string[] = []

    let backendStopped = !backendStartAttempted
    try {
      backendStopped = await withTimeout(stopChild(backend), IO_TIMEOUT_MS, 'backend_stop')
      if (!backendStopped) cleanupErrors.push('backend_stop_unconfirmed')
    } catch (error) {
      backendStopped = false
      cleanupErrors.push(`backend_stop:${scrub(error)}`)
    }

    let clientClosed = !client
    if (client) {
      try {
        await withTimeout(client.end(), IO_TIMEOUT_MS, 'pg_client_end')
        clientClosed = true
      } catch (error) {
        clientClosed = false
        cleanupErrors.push(`pg_client_end:${scrub(error)}`)
      }
    }

    let postgresStopped = !databaseStartAttempted
    if (databaseStartAttempted) {
      const stopped = spawnSync(path.join(pgBin, 'pg_ctl'), [
        '-D', dataDirectory, '-m', 'fast', '-w', 'stop',
      ], { env: cleanEnv, encoding: 'utf8', timeout: IO_TIMEOUT_MS, killSignal: 'SIGKILL' })
      postgresStopped = !stopped.error && stopped.status === 0
      if (!postgresStopped) cleanupErrors.push(`pg_ctl_stop exit=${String(stopped.status)} signal=${String(stopped.signal)}`)
    }

    const postgresPortReleased = databasePort == null
      ? !databaseStartAttempted
      : await portExplicitlyRefused(databasePort)
    const backendPortReleased = backendPort == null
      ? !backendStartAttempted
      : await portExplicitlyRefused(backendPort)
    if (!postgresPortReleased) cleanupErrors.push('postgres_port_not_released')
    if (!backendPortReleased) cleanupErrors.push('backend_port_not_released')

    const cleanupScopeValid = validCleanupRoot(tempRoot, systemTempRoot)
    if (!cleanupScopeValid) cleanupErrors.push('cleanup_scope_invalid')
    const resourcesStopped = backendStopped
      && clientClosed
      && postgresStopped
      && postgresPortReleased
      && backendPortReleased
      && cleanupScopeValid
      && cleanupErrors.length === 0

    let tempRemoved = false
    if (!primaryError && assertionsPassed && resourcesStopped) {
      try {
        await withTimeout(fs.promises.rm(tempRoot, { recursive: true, force: true }), IO_TIMEOUT_MS, 'temp_remove')
        tempRemoved = !fs.existsSync(tempRoot)
        if (!tempRemoved) cleanupErrors.push('temp_directory_still_exists')
      } catch (error) {
        cleanupErrors.push(`temp_remove:${scrub(error)}`)
      }
    }

    console.log(`MZ_LOCAL_RESOURCE_STOP backend=${backendStopped} client=${clientClosed} postgres=${postgresStopped}`)
    console.log(`MZ_LOCAL_PORTS_RELEASED postgres=${postgresPortReleased} backend=${backendPortReleased}`)
    console.log(`MZ_LOCAL_TEMP_REMOVED=${tempRemoved}`)
    if (!tempRemoved) console.error(`MZ_LOCAL_TEMP_RETAINED=${tempRoot}`)

    if (primaryError || !assertionsPassed || !resourcesStopped || !tempRemoved) {
      throw new Error(`local_bootstrap_regression_failed primary=${primaryError ? scrub(primaryError) : 'none'} assertions=${assertionsPassed} cleanup=${cleanupErrors.join('|') || 'none'} temp=${tempRoot}`)
    }
  }

  console.log('MZ_LOCAL_CASES=1 PASSED=1 FAILED=0')
  console.log('MZ_LOCAL_SYNTHETIC_ROWS users=1 sessions=1 properties=0 maintenance=0')
}

main().catch((error) => {
  console.error(String((error as any)?.message || error || 'local_bootstrap_regression_failed'))
  process.exit(1)
})
