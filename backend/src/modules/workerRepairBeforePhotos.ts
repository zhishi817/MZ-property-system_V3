import { createHash } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { prepareWorkerPhotoEvidence, WorkerPhotoEvidenceError } from '../lib/workerPhotoEvidence'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { normalizeMaintenanceWorkflowStatus } from '../lib/maintenanceWorkflow'
import { isMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { hasR2, r2UploadImmutable } from '../r2'
import { loadWorkerMaintenanceCorrection } from './workerTaskCorrection'

type Db = { query: (sql: string, values?: any[]) => Promise<{ rows: any[] }> }
type User = { sub?: string; username?: string; role?: string; roles?: string[] }
const actor = (user?: User) => String(user?.sub || '').trim()
const roles = (user?: User) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])]
const worker = (user?: User) => roles(user).includes('maintenance_staff')
const manager = (user?: User) => roles(user).some(role => ['admin', 'offline_manager', 'customer_service'].includes(String(role)))
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export const REPAIR_BEFORE_PREFIX = 'mzapp/worker-repair-before/'
const allowed = ['assigned', 'in_progress']
const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, fields: 6, fieldSize: 320, files: 1, parts: 8 } })
const photoInput = z.discriminatedUnion('origin', [
  z.object({ origin: z.literal('gallery'), media_id: z.string().regex(uuid) }).strict(),
  z.object({ origin: z.literal('camera'), media_id: z.string().regex(uuid),
    captured_by_user_id: z.string().min(1).max(320),
    camera_launched_at: z.string().max(80), camera_returned_at: z.string().max(80),
  }).strict(),
])
export const workerRepairBeforePhotosRouter = Router()

class BeforePhotoError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}

function canonical(taskId: string) {
  const match = /^(property_maintenance|external_maintenance_orders):([a-zA-Z0-9_-]{1,180})$/.exec(taskId)
  return !match ? null : { type: match[1], id: match[2], internal: match[1] === 'property_maintenance' }
}

export function workerRepairBeforePhotoKey(taskId: string, userId: string, mediaId: string) {
  return `${REPAIR_BEFORE_PREFIX}${sha(taskId)}/${sha(userId)}/${mediaId}`
}

async function load(db: Db, taskId: string, lock: boolean) {
  const resource = canonical(taskId)
  if (!resource) return null
  const sourceSql = resource.internal
    ? `SELECT id,property_id::text AS property_id,assignee_id::text AS assignee_id,photo_urls,
          status,review_status,deleted_at,closed_at,cancelled_at FROM property_maintenance WHERE id::text=$1`
    : `SELECT id,assignee_id::text AS assignee_id,status,to_jsonb(e)->>'review_status' AS review_status,
          closed_at,cancelled_at FROM external_maintenance_orders e WHERE id::text=$1`
  const source = (await db.query(sourceSql + (lock ? ' FOR UPDATE' : ''), [resource.id])).rows[0]
  if (!source || source.deleted_at) return null
  const task = (await db.query(`SELECT id,property_id::text AS property_id,assignee_id::text AS assignee_id,status,photo_urls
    FROM work_tasks WHERE id::text=$1 AND source_type=$2 AND source_id::text=$3 AND task_kind='maintenance'${lock ? ' FOR UPDATE' : ''}`,
  [taskId, resource.type, resource.id])).rows[0]
  if (!task || (resource.internal ? (!source.property_id || source.property_id !== task.property_id) : task.property_id != null)) return null
  return { resource, source, task, photos: resource.internal ? source.photo_urls : task.photo_urls }
}

function mayAppend(found: NonNullable<Awaited<ReturnType<typeof load>>>, userId: string) {
  const { source, task } = found
  const sourceActive = allowed.includes(normalizeMaintenanceWorkflowStatus(source.status, source.review_status))
  return !!userId && userId === source.assignee_id && userId === task.assignee_id
    && sourceActive && allowed.includes(task.status) && !source.closed_at && !source.cancelled_at
    && !['approved', 'closed', 'pending', 'pending_review'].includes(String(source.review_status || '').toLowerCase())
}

export async function appendWorkerRepairBeforePhoto(db: Db, taskId: string, userId: string, mediaId: string) {
  const found = await load(db, taskId, true)
  if (!found || !mayAppend(found, userId)) throw new BeforePhotoError(404, 'repair_before_unavailable')
  if (!uuid.test(mediaId)) throw new BeforePhotoError(400, 'repair_before_invalid')
  const reference = workerRepairBeforePhotoKey(taskId, userId, mediaId)
  if (found.photos != null && !Array.isArray(found.photos)) throw new BeforePhotoError(409, 'repair_before_legacy_format')
  const photos = found.photos || []
  if (photos.includes(reference)) return { reference, before_photo_urls: photos }
  if (photos.length >= 50) throw new BeforePhotoError(422, 'repair_before_limit')
  const result = found.resource.internal
    ? await db.query(`UPDATE property_maintenance SET photo_urls=array_append(COALESCE(photo_urls,ARRAY[]::text[]),$2::text)
        WHERE id::text=$1 RETURNING photo_urls`, [found.resource.id, reference])
    : await db.query(`UPDATE work_tasks SET photo_urls=COALESCE(photo_urls,'[]'::jsonb) || jsonb_build_array($2::text)
        WHERE id::text=$1 RETURNING photo_urls`, [taskId, reference])
  return { reference, before_photo_urls: result.rows[0].photo_urls }
}

export async function canReadWorkerRepairBeforePhoto(db: Db, taskId: string, user: User, key: string) {
  if (!taskId || !actor(user) || (!worker(user) && !manager(user))) return false
  if (!key.startsWith(`${REPAIR_BEFORE_PREFIX}${sha(taskId)}/`)) return false
  const parts = key.slice(REPAIR_BEFORE_PREFIX.length).split('/')
  if (parts.length !== 3 || !/^[a-f0-9]{64}$/.test(parts[1]) || !uuid.test(parts[2])) return false
  const found = await load(db, taskId, false)
  if (!found || !Array.isArray(found.photos) || !found.photos.includes(key)) return false
  const uid = actor(user)
  if (manager(user) || (uid === found.source.assignee_id && uid === found.task.assignee_id)) return true
  if (!found.resource.internal) return false
  const correction = await loadWorkerMaintenanceCorrection(db, taskId, uid, false)
  return !!correction?.view.before_photo_urls.includes(key)
}

const route = '/work-tasks/:id/repair-before-photos'
const respond = (res: any, error: any) => error instanceof BeforePhotoError
  ? res.status(error.status).json({ code: error.code })
  : error?.code === 'CLEANING_MEDIA_IDEMPOTENCY_CONFLICT'
    ? res.status(409).json({ code: 'repair_before_retry_conflict' })
    : res.status(503).json({ code: 'repair_before_unavailable' })

workerRepairBeforePhotosRouter.get(route, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const user = (req as any).user as User
  try {
    if ((req as any).session_unverified) throw new BeforePhotoError(503, 'repair_before_unavailable')
    if (!worker(user) || !actor(user) || !pgPool || !hasR2 || !isMaintenanceRuntimeSchemaReady()) {
      throw new BeforePhotoError(404, 'repair_before_unavailable')
    }
    const found = await load(pgPool, req.params.id, false)
    if (!found || !mayAppend(found, actor(user))) throw new BeforePhotoError(404, 'repair_before_unavailable')
    return res.json({ can_append: true })
  } catch (error) { return respond(res, error) }
})

workerRepairBeforePhotosRouter.post(route, async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const user = (req as any).user as User
  try {
    if ((req as any).session_unverified) throw new BeforePhotoError(503, 'repair_before_unavailable')
    if (!worker(user) || !actor(user)) throw new BeforePhotoError(404, 'repair_before_unavailable')
    if (!pgPool || !hasR2 || !isMaintenanceRuntimeSchemaReady()) throw new BeforePhotoError(503, 'repair_before_unavailable')
    const found = await load(pgPool, req.params.id, false)
    if (!found || !mayAppend(found, actor(user))) throw new BeforePhotoError(404, 'repair_before_unavailable')
    multipart.single('file')(req, res, (error: any) => error
      ? res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'repair_before_invalid' }) : next())
  } catch (error) { return respond(res, error) }
}, async (req, res) => {
  const user = (req as any).user as User
  const taskId = req.params.id
  const input = photoInput.safeParse(req.body)
  const raw = req.file?.buffer
  try {
    if (!input.success || !raw?.length) throw new BeforePhotoError(400, 'repair_before_invalid')
    const data = input.data
    const userId = actor(user)
    const found = await load(pgPool!, taskId, false)
    if (!found || !mayAppend(found, userId)) throw new BeforePhotoError(404, 'repair_before_unavailable')
    if (data.origin === 'camera' && (data.captured_by_user_id !== userId || !user.username?.trim())) {
      throw new BeforePhotoError(422, 'repair_before_capture_metadata_invalid')
    }
    const photo = await prepareWorkerPhotoEvidence(raw, { origin: data.origin, actorId: userId, actorName: user.username, label: '维修',
      ...(data.origin === 'camera' ? { launched: data.camera_launched_at, returned: data.camera_returned_at } : {}),
    }).catch(error => {
      if (error instanceof WorkerPhotoEvidenceError) throw new BeforePhotoError(422, `repair_before_${error.code}`)
      throw error
    })
    const key = workerRepairBeforePhotoKey(taskId, userId, data.media_id)
    // Gallery fingerprints stay byte-for-byte compatible with resumable past uploads.
    const hash = createHash('sha256').update(key).update(raw)
    if (data.origin === 'camera') hash.update(JSON.stringify([data.origin, photo.embeddedShutterTime, user.username]))
    await r2UploadImmutable(key, photo.contentType, photo.buffer, hash.digest('hex'))
    return res.status(200).json(await pgRunInTransaction(db => appendWorkerRepairBeforePhoto(db, taskId, userId, data.media_id)))
  } catch (error) { return respond(res, error) }
})
