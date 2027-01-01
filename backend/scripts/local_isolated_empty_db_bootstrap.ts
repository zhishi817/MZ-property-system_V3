import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from 'pg'

const BACKEND_ROOT = path.resolve(__dirname, '..')
const MIGRATIONS_ROOT = path.join(BACKEND_ROOT, 'scripts', 'migrations')
const LEASE_MARKER_NAME = '.mz-local-bootstrap-lease.json'

type LocalBootstrapLease = {
  version: 1
  ticket: string
  run_id: string
  owner_uid: number
  temp_root: string
  data_directory: string
  database_name: string
  database_port: number
}

type BootstrapStep = {
  name: string
  file: string
  ownsTransaction?: boolean
}

const BOOTSTRAP_STEPS: BootstrapStep[] = [
  { name: 'legacy_base_snapshot', file: path.join(BACKEND_ROOT, 'scripts', 'schema_neon.sql') },
  { name: 'r5_request_schema', file: path.join(MIGRATIONS_ROOT, '20260902_r5_1_request_schema.sql'), ownsTransaction: true },
  { name: 'property_maintenance_base', file: path.join(MIGRATIONS_ROOT, '20261223_property_maintenance_base.sql'), ownsTransaction: true },
  { name: 'auth_sessions', file: path.join(MIGRATIONS_ROOT, '20261223_auth_sessions.sql'), ownsTransaction: true },
  { name: 'cleaning_feedback_manager_rbac', file: path.join(MIGRATIONS_ROOT, '20260419_cleaning_feedback_manager_perms.sql') },
  { name: 'user_roles', file: path.join(MIGRATIONS_ROOT, '20260328_user_roles.sql') },
  { name: 'mzapp_alerts', file: path.join(MIGRATIONS_ROOT, '20260321_mzapp_alerts.sql') },
  { name: 'cleaning_app_columns', file: path.join(MIGRATIONS_ROOT, '20260114_cleaning_app.sql') },
  { name: 'cleaning_execution_state', file: path.join(MIGRATIONS_ROOT, '20260629_cleaning_task_execution_state.sql') },
  { name: 'cleaning_sort_indexes', file: path.join(MIGRATIONS_ROOT, '20260320_add_cleaning_tasks_sort_indexes.sql') },
  { name: 'maintenance_runtime_schema', file: path.join(MIGRATIONS_ROOT, '20260903_maintenance_runtime_schema.sql'), ownsTransaction: true },
  { name: 'r5_task_runtime_schema', file: path.join(MIGRATIONS_ROOT, '20260902_r5_2a_core_task_schema.sql'), ownsTransaction: true },
  { name: 'property_guides_schema', file: path.join(MIGRATIONS_ROOT, '20260910_r5_2b_property_guides_schema.sql'), ownsTransaction: true },
  { name: 'personnel_settlement_phase1', file: path.join(MIGRATIONS_ROOT, '20260910_personnel_settlement_phase1.sql'), ownsTransaction: true },
  { name: 'personnel_settlement_payment_method', file: path.join(MIGRATIONS_ROOT, '20260930_personnel_settlement_payment_method.sql'), ownsTransaction: true },
  { name: 'personnel_settlement_carry_adjustments', file: path.join(MIGRATIONS_ROOT, '20261013_personnel_settlement_carry_adjustments.sql'), ownsTransaction: true },
  { name: 'guest_site_public_content', file: path.join(MIGRATIONS_ROOT, '20261001_guest_site_public_content_schema.sql'), ownsTransaction: true },
  { name: 'guest_site_contact_messages', file: path.join(MIGRATIONS_ROOT, '20261001_guest_site_contact_messages.sql'), ownsTransaction: true },
  { name: 'guest_site_amenity_selections', file: path.join(MIGRATIONS_ROOT, '20261002_guest_site_amenity_selections.sql'), ownsTransaction: true },
  { name: 'guest_site_amenity_templates', file: path.join(MIGRATIONS_ROOT, '20261002_guest_site_amenity_templates.sql'), ownsTransaction: true },
  { name: 'guest_site_stay_policies', file: path.join(MIGRATIONS_ROOT, '20261003_guest_site_stay_policies.sql'), ownsTransaction: true },
  { name: 'guest_site_first_publication', file: path.join(MIGRATIONS_ROOT, '20261202_guest_site_first_publication.sql'), ownsTransaction: true },
  { name: 'password_authority_schema', file: path.join(MIGRATIONS_ROOT, '20261101_mz091_password_authority.sql'), ownsTransaction: true },
]

const REQUIRED_MARKERS = [
  '20260902_r5_1_request_schema',
  '20261223_property_maintenance_base',
  '20261223_auth_sessions',
  '20260903_maintenance_runtime_schema',
  '20260902_r5_2a_core_task_schema',
  '20260910_r5_2b_property_guides_schema',
  '20260910_personnel_settlement_phase1',
  '20260930_personnel_settlement_payment_method',
  '20261013_personnel_settlement_carry_adjustments',
  '20261001_guest_site_public_content_schema',
  '20261001_guest_site_contact_messages',
  '20261002_guest_site_amenity_selections',
  '20261002_guest_site_amenity_templates',
  '20261003_guest_site_stay_policies',
  '20261202_guest_site_first_publication',
  '20261101_mz091_password_authority',
]

const REQUIRED_RELATIONS = [
  'properties',
  'users',
  'sessions',
  'roles',
  'role_permissions',
  'user_roles',
  'cleaning_tasks',
  'property_maintenance',
  'work_tasks',
  'work_task_events',
  'guest_site_property_displays',
  'schema_migrations',
]

function required(name: string): string {
  const value = String(process.env[name] || '').trim()
  if (!value) throw new Error(`${name.toLowerCase()}_required`)
  return value
}

function realpath(value: string): string {
  return fs.realpathSync(path.resolve(value))
}

function ownedPrivateDirectory(value: string, errorCode: string): string {
  try {
    const resolved = path.resolve(value)
    const link = fs.lstatSync(resolved)
    const stat = fs.statSync(resolved)
    if (link.isSymbolicLink() || !stat.isDirectory()) throw new Error(errorCode)
    if (typeof process.getuid !== 'function' || stat.uid !== process.getuid()) throw new Error(errorCode)
    if ((stat.mode & 0o077) !== 0) throw new Error(errorCode)
    return realpath(resolved)
  } catch {
    throw new Error(errorCode)
  }
}

function readLeaseMarker(markerPath: string): LocalBootstrapLease {
  try {
    const link = fs.lstatSync(markerPath)
    const stat = fs.statSync(markerPath)
    if (link.isSymbolicLink() || !stat.isFile()) throw new Error('lease_marker_invalid')
    if (typeof process.getuid !== 'function' || stat.uid !== process.getuid()) throw new Error('lease_marker_invalid')
    if ((stat.mode & 0o077) !== 0) throw new Error('lease_marker_invalid')
    const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as LocalBootstrapLease
    if (!marker || marker.version !== 1) throw new Error('lease_marker_invalid')
    return marker
  } catch {
    throw new Error('lease_marker_invalid')
  }
}

function sanitize(error: unknown, sensitive: string[]): string {
  let text = String((error as any)?.message || error || 'bootstrap_failed')
  text = text.replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]')
  for (const value of sensitive.filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.split(value).join('[redacted]')
  }
  return text
}

async function applySql(client: Client, step: BootstrapStep) {
  const sql = fs.readFileSync(step.file, 'utf8')
  if (step.ownsTransaction) {
    await client.query(sql)
    return
  }
  await client.query('BEGIN')
  try {
    await client.query(sql)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}

export async function runLocalIsolatedEmptyDatabaseBootstrap() {
  if (process.env.MZ_LOCAL_BOOTSTRAP_ALLOW !== '1') throw new Error('explicit_local_bootstrap_opt_in_required')
  if (/^(?:prod|production)$/i.test(String(process.env.NODE_ENV || ''))) throw new Error('production_node_env_refused')
  if (!['test', 'local'].includes(String(process.env.DATABASE_ROLE || '').toLowerCase())) throw new Error('local_test_database_role_required')

  const ticket = required('MZ_LOCAL_BOOTSTRAP_TICKET').toUpperCase()
  if (!/^MZ-[0-9]{3}$/.test(ticket)) throw new Error('ticket_invalid')
  const ticketSlug = ticket.toLowerCase().replace('-', '')
  const databaseNamePattern = new RegExp(`^${ticketSlug}_ephemeral_[a-z0-9_]+$`)
  const tempRootPattern = new RegExp(`^${ticketSlug}-pg-[a-z0-9]+$`, 'i')

  const rawUrl = required('DATABASE_URL')
  const expectedDatabase = required('MZ_LOCAL_BOOTSTRAP_EXPECTED_DATABASE')
  const expectedPort = Number(required('MZ_LOCAL_BOOTSTRAP_EXPECTED_PORT'))
  const expectedRunId = required('MZ_LOCAL_BOOTSTRAP_EXPECTED_RUN_ID')
  const expectedTempRoot = ownedPrivateDirectory(required('MZ_LOCAL_BOOTSTRAP_EXPECTED_TEMP_ROOT'), 'temp_root_invalid')
  const expectedDataDirectory = ownedPrivateDirectory(required('MZ_LOCAL_BOOTSTRAP_EXPECTED_DATA_DIR'), 'data_directory_invalid')
  const systemTempRoot = realpath(os.tmpdir())
  const url = new URL(rawUrl)
  const urlDatabase = decodeURIComponent(url.pathname.replace(/^\//, ''))

  if (!tempRootPattern.test(path.basename(expectedTempRoot))) throw new Error('temp_root_name_invalid')
  if (path.dirname(expectedTempRoot) !== systemTempRoot) throw new Error('temp_root_not_direct_system_temp_child')
  if (path.dirname(expectedDataDirectory) !== expectedTempRoot || path.basename(expectedDataDirectory) !== 'data') {
    throw new Error('data_directory_not_direct_child')
  }
  if (!/^[0-9a-f-]{36}$/i.test(expectedRunId)) throw new Error('run_id_invalid')
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('postgres_url_required')
  if (url.hostname !== '127.0.0.1') throw new Error('loopback_ipv4_required')
  if (!Number.isInteger(expectedPort) || expectedPort <= 0 || expectedPort === 5432) throw new Error('non_default_port_required')
  if (Number(url.port) !== expectedPort) throw new Error('database_port_mismatch')
  if (!databaseNamePattern.test(expectedDatabase) || urlDatabase !== expectedDatabase) throw new Error('database_name_mismatch')
  if (url.password) throw new Error('password_bearing_url_refused')

  const ownerUid = typeof process.getuid === 'function' ? process.getuid() : -1
  const lease = readLeaseMarker(path.join(expectedTempRoot, LEASE_MARKER_NAME))
  if (lease.ticket !== ticket
    || lease.run_id !== expectedRunId
    || lease.owner_uid !== ownerUid
    || lease.temp_root !== expectedTempRoot
    || lease.data_directory !== expectedDataDirectory
    || lease.database_name !== expectedDatabase
    || lease.database_port !== expectedPort) {
    throw new Error('lease_marker_mismatch')
  }

  const client = new Client({
    connectionString: rawUrl,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 5000,
    query_timeout: 45000,
    statement_timeout: 45000,
    application_name: 'mz_local_isolated_empty_bootstrap',
  } as any)

  const sensitive = [rawUrl, expectedDatabase, expectedTempRoot, expectedDataDirectory, expectedRunId]
  let completed = 0
  try {
    await client.connect()
    const identity = await client.query(`
      SELECT current_database() AS database_name,
             host(inet_server_addr()) AS server_host,
             inet_server_port() AS server_port,
             current_setting('data_directory') AS data_directory
    `)
    const row = identity.rows[0] || {}
    if (row.database_name !== expectedDatabase) throw new Error('connected_database_mismatch')
    if (row.server_host !== '127.0.0.1') throw new Error('connected_host_not_loopback')
    if (Number(row.server_port) !== expectedPort) throw new Error('connected_port_mismatch')
    if (realpath(String(row.data_directory || '')) !== expectedDataDirectory) throw new Error('postgres_data_directory_mismatch')

    const before = await client.query(`
      SELECT COUNT(*)::int AS relation_count
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    `)
    if (Number(before.rows[0]?.relation_count || 0) !== 0) throw new Error('database_not_empty')

    for (const step of BOOTSTRAP_STEPS) {
      await applySql(client, step)
      completed += 1
    }

    const markerResult = await client.query(
      'SELECT version FROM schema_migrations WHERE version = ANY($1::text[])',
      [REQUIRED_MARKERS],
    )
    const markers = new Set(markerResult.rows.map((item) => String(item.version)))
    const missingMarkers = REQUIRED_MARKERS.filter((marker) => !markers.has(marker))
    if (missingMarkers.length) throw new Error(`required_markers_missing:${missingMarkers.join(',')}`)

    const relationResult = await client.query(
      `SELECT requested.name
         FROM unnest($1::text[]) AS requested(name)
        WHERE to_regclass('public.' || requested.name) IS NULL`,
      [REQUIRED_RELATIONS],
    )
    if (relationResult.rows.length) {
      throw new Error(`required_relations_missing:${relationResult.rows.map((item) => item.name).join(',')}`)
    }

    const identityFingerprint = crypto
      .createHash('sha256')
      .update(`${ticket}|${expectedRunId}|${expectedDatabase}|127.0.0.1|${expectedPort}|${expectedDataDirectory}`)
      .digest('hex')
      .slice(0, 16)
    console.log(`MZ_LOCAL_BOOTSTRAP_OK ticket=${ticket} steps=${completed} identity=${identityFingerprint}`)
    return { ticket, completedSteps: completed, identityFingerprint }
  } catch (error) {
    throw new Error(`local_bootstrap_failed step=${completed + 1} reason=${sanitize(error, sensitive)}`)
  } finally {
    await client.end().catch(() => undefined)
  }
}

if (require.main === module) {
  runLocalIsolatedEmptyDatabaseBootstrap().catch((error) => {
    console.error(String((error as any)?.message || 'local_bootstrap_failed'))
    process.exit(1)
  })
}
