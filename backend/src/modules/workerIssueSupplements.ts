import { createHash } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { userHasAnyPerm } from '../auth'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { deepCleaningIsAdmin, isDeepCleaningExecutorEligibleRoleNames } from '../lib/deepCleaningWorkflow'
import { buildCanonicalIdempotencyPayloadHash } from '../lib/idempotentStepReceipts'
import { MAINTENANCE_WORKFLOW_MANAGE_PERMISSION } from '../lib/maintenanceWorkflow'
import { isMaintenanceRuntimeSchemaReady } from '../lib/maintenanceRuntimeSchema'
import { WORKER_ISSUE_SUPPLEMENT_ENTITY as entity, WORKER_ISSUE_SUPPLEMENT_PREFIX as prefix } from '../lib/workerIssueSupplementIdentity'
import { prepareWorkerPhotoEvidence, WorkerPhotoEvidenceError } from '../lib/workerPhotoEvidence'
import { encodeCleaningImageToJpeg } from '../lib/cleaningMediaImage'
import { currentOfflineTaskPhotoKeyFromReference } from '../lib/mzappTaskPhotoReference'
import { correctionPhotoUrls } from '../lib/workerTaskCorrection'
import { hasR2, r2ExistsByKey, r2GetObjectByKey, r2UploadImmutable } from '../r2'

type Db = { query: (sql: string, values?: any[]) => Promise<{ rows: any[] }> }
type Actor = { id: string; name: string | null; username: string }
type User = { sub?: string; role?: string; roles?: string[] }
type Status = 'pending_assignment' | 'assigned' | 'in_progress' | 'pending_review' | 'closed'

const uuid = z.string().uuid().regex(/^[a-f0-9-]+$/)
const propertySchema = z.string().trim().min(1).max(160)
const inputSchema = z.object({
  property_id: propertySchema,
  supplement_id: uuid,
  note: z.string().trim().max(2500).optional(),
  after_photo_urls: z.array(z.string().min(1).max(400)).max(6).optional(),
}).strict().refine(input => !!input.note || !!input.after_photo_urls?.length)
const photoSchema = z.object({
  property_id: propertySchema, supplement_id: uuid, media_id: uuid, origin: z.enum(['gallery', 'camera']),
  captured_by_user_id: z.string().min(1).max(320).optional(), captured_at: z.string().min(1).max(80).optional(),
  camera_launched_at: z.string().min(1).max(80).optional(), camera_returned_at: z.string().min(1).max(80).optional(),
}).strict().refine(data => data.origin === 'camera' || ![data.captured_by_user_id, data.captured_at, data.camera_launched_at, data.camera_returned_at].some(x => x !== undefined))
const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, fields: 8, fieldSize: 420, files: 1, parts: 10 } })
const sha = (input: string | Buffer) => createHash('sha256').update(input).digest('hex')
const actorId = (user?: User) => String(user?.sub || '').trim()
const roleNames = (user?: User) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])]
const workerRole = (roles: unknown[]) => roles.includes('maintenance_staff') && isDeepCleaningExecutorEligibleRoleNames(roles)

class SupplementError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
const unavailable = (): never => { throw new SupplementError(404, 'worker_issue_unavailable') }
const readOnly = (): never => { throw new SupplementError(409, 'worker_issue_read_only') }
function fail(res: any, error: any) {
  if (error instanceof SupplementError) return res.status(error.status).json({ code: error.code })
  if (error?.code === 'CLEANING_MEDIA_IDEMPOTENCY_CONFLICT') return res.status(409).json({ code: 'worker_issue_photo_conflict' })
  return res.status(503).json({ code: 'worker_issue_supplement_unavailable' })
}
function ready() {
  if (!pgPool || !isMaintenanceRuntimeSchemaReady()) throw new SupplementError(503, 'worker_issue_supplement_unavailable')
  return pgPool
}
function canonical(taskId: string) {
  const m = /^(property_maintenance|property_deep_cleaning):([a-zA-Z0-9_-]{1,150})$/.exec(taskId)
  return m ? { table: m[1], sourceId: m[2], repair: m[1] === 'property_maintenance' } : null
}
export function publicIssueStatus(source: any): Status | null {
  const status = String(source.status || '').trim().toLowerCase()
  const review = String(source.review_status || '').trim().toLowerCase()
  if (['canceled', 'cancelled', 'deleted', 'archived'].includes(status) || source.cancelled_at) return null
  if (['approved', 'closed'].includes(review) || source.closed_at || status === 'closed') return 'closed'
  if (['pending_review', 'review_pending', 'awaiting_review'].includes(status)
    || (['completed', 'done', 'ready'].includes(status) && review === 'pending')) return 'pending_review'
  if (['completed', 'done', 'ready', 'approved'].includes(status)) return 'closed'
  if (status === 'assigned') return 'assigned'
  if (['in_progress', 'repairing', 'started'].includes(status)) return 'in_progress'
  if (['pending', 'pending_assignment', 'open', 'todo', 'reported'].includes(status)) return 'pending_assignment'
  return null
}

const safeArea = /^(厨房|洗手间|卫生间|浴室|阳台|露台|客厅|餐厅|玄关|走廊|洗衣房|卧室[1-9]?|主卧|次卧|车库|前门|储藏室|书房|花园|厨房水槽|kitchen|bathroom|balcony|living room|dining room|hallway|laundry|bedroom(?: [1-9])?|entry|garage|patio|study|garden)$/i
const topics = [
  ['门锁', /门锁|门闩|door lock|deadbolt/i], ['空调', /空调|air con|air conditioner/i],
  ['照明', /照明|电灯|射灯|downlight/i], ['水龙头', /水龙头|faucet/i], ['排水', /排水|堵塞|drain/i],
  ['门窗', /门窗|折叠门|窗帘|folding door|window|curtain/i], ['墙面', /墙面|墙洞|补墙|墙皮|wall repair/i],
] as const
function publicArea(value: unknown) {
  const text = String(value || '').trim()
  return safeArea.test(text) ? text : null
}
function publicTitle(category: 'maintenance' | 'deep_cleaning', raw: unknown) {
  if (category === 'deep_cleaning') return '深度清洁问题'
  const topic = topics.find(([, regex]) => regex.test(String(raw || '')))?.[0]
  return topic ? `${topic}维修` : '维修问题'
}

// Task cards may project only the same screened original issue text, never notes,
// completion evidence or arbitrary project/area labels.
export function workerIssueCardDisplay(area: unknown, details: unknown) {
  const location = publicArea(area)
  const original = workerIssueOriginalDescription(details)
  const description = original && original.toLowerCase() !== location?.toLowerCase()
    && !publicArea(original) ? original : null
  return { area: location, description }
}

export async function discoverWorkerIssues(db: Db, actor: string, propertyId: string, includeDescription = false) {
  const result = await db.query(`WITH sources AS (
     SELECT ('property_maintenance:' || m.id::text) AS id, 'maintenance' AS category, m.details,
       m.area AS area, m.status, m.review_status, m.assignee_id::text AS assignee_id,
       (to_jsonb(m)->>'closed_at') AS closed_at, (to_jsonb(m)->>'cancelled_at') AS cancelled_at,
       COALESCE(w.scheduled_date, m.eta, m.occurred_at, m.created_at::date)::text AS date
       FROM property_maintenance m LEFT JOIN work_tasks w ON w.id::text=('property_maintenance:' || m.id::text) AND w.source_type='property_maintenance'
       AND w.source_id::text=m.id::text AND w.property_id::text=m.property_id::text
       WHERE m.property_id::text=$1 AND m.deleted_at IS NULL
     UNION ALL
     SELECT ('property_deep_cleaning:' || d.id::text), 'deep_cleaning', d.details,
       coalesce(to_jsonb(d)->>'areas',d.project_desc), d.status, d.review_status, d.assignee_id::text,
       NULL::text, NULL::text, COALESCE(w.scheduled_date,d.eta,d.occurred_at,d.created_at::date)::text
       FROM property_deep_cleaning d LEFT JOIN work_tasks w ON w.id::text=('property_deep_cleaning:' || d.id::text) AND w.source_type='property_deep_cleaning'
       AND w.source_id::text=d.id::text AND w.property_id::text=d.property_id::text WHERE d.property_id::text=$1 AND d.deleted_at IS NULL
  ) SELECT sources.*${includeDescription ? `, NOT EXISTS (
       SELECT 1 FROM work_tasks candidate WHERE candidate.id::text=sources.id
       AND (candidate.source_type IS DISTINCT FROM split_part(sources.id,':',1)
         OR candidate.source_id::text IS DISTINCT FROM split_part(sources.id,':',2)
         OR candidate.property_id::text IS DISTINCT FROM $1)
     ) AS description_scope_ok` : ''} FROM sources WHERE id ~ '^property_(maintenance|deep_cleaning):[a-zA-Z0-9_-]{1,150}$'
     AND coalesce(cancelled_at,'')='' AND (lower(coalesce(status,'')) IN
     ('pending','pending_assignment','open','todo','reported','assigned','in_progress','repairing','started','pending_review','review_pending','awaiting_review','closed','completed','done','ready','approved')
     OR lower(coalesce(review_status,'')) IN ('approved','closed'))
     AND lower(coalesce(status,'')) NOT IN ('canceled','cancelled','deleted','archived')
     ORDER BY CASE WHEN lower(coalesce(review_status,'')) IN ('approved','closed')
       OR lower(coalesce(status,'')) IN ('closed','completed','done','ready','cancelled','canceled') AND coalesce(review_status,'')<>'pending'
       THEN 1 ELSE 0 END, date DESC NULLS LAST,id LIMIT 121`, [propertyId])
  const rows = result.rows.flatMap(row => {
    const status = publicIssueStatus(row)
    if (!status) return []
    const screened = includeDescription && row.description_scope_ok === true
      ? workerIssueCardDisplay(row.area, row.details).description : null
    const chars = screened ? Array.from(screened.replace(/\s+/gu, ' ')) : []
    const preview = chars.length > 160 ? chars.slice(0, 159).join('') + '…' : chars.join('') || null
    return [{ id: row.id, category: row.category, title: publicTitle(row.category, row.details),
      ...(includeDescription ? { description_preview: preview } : {}),
      area: publicArea(row.area), date: row.date || null, status,
      action: status === 'closed' ? 'view' : 'supplement', ownership: row.assignee_id === actor ? 'mine' : 'colleague' }]
  })
  return { issues: rows.slice(0, 120), truncated: result.rows.length > 120 }
}

async function loadActor(db: Db, user: User, lock: boolean): Promise<Actor> {
  const uid = actorId(user)
  if (!uid) throw new SupplementError(401, 'unauthorized')
  const row = (await db.query(`SELECT id,role,username,display_name FROM users WHERE id::text=$1 ${lock ? 'FOR SHARE' : ''}`, [uid])).rows[0]
  if (!row) throw new SupplementError(403, 'worker_issue_forbidden')
  const roles = (await db.query(`SELECT role_name FROM user_roles WHERE user_id::text=$1 ${lock ? 'FOR SHARE' : ''}`, [uid])).rows
  if (!workerRole([row.role, ...roles.map(r => r.role_name)])) throw new SupplementError(403, 'worker_issue_forbidden')
  const raw = String(row.display_name || row.username || '').trim()
  return { id: uid, name: raw && !raw.includes('@') ? raw.slice(0,80) : null, username: String(row.username || '').trim() }
}

async function sourceContext(db: Db, taskId: string, propertyId?: string, lock = false, includeEvidence = false) {
  const key = canonical(taskId)
  if (!key) return null
  if (lock && !key.repair) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deep_cleaning_workflow:${key.sourceId}`])
  const source = (await db.query(`SELECT r.id::text,r.property_id::text,r.assignee_id::text,r.status,r.review_status,
      to_jsonb(r)->>'closed_at' AS closed_at,to_jsonb(r)->>'cancelled_at' AS cancelled_at
      ${includeEvidence ? ",r.details,r.photo_urls,to_jsonb(r)->'repair_photo_urls' AS repair_photo_urls,to_jsonb(r)->'completion_photo_urls' AS completion_photo_urls" : ""}
    FROM ${key.table} r WHERE r.id::text=$1 AND r.deleted_at IS NULL ${lock ? 'FOR UPDATE OF r' : ''}`, [key.sourceId])).rows[0]
  if (!source?.property_id || (propertyId !== undefined && source.property_id !== propertyId)) return null
  const property = (await db.query(`SELECT id::text,archived FROM properties WHERE id::text=$1 ${lock ? 'FOR SHARE' : ''}`, [source.property_id])).rows[0]
  if (!property) return null
  const projection = (await db.query(`SELECT property_id::text,assignee_id::text,source_type,source_id::text
    FROM work_tasks WHERE id::text=$1 LIMIT 1 ${lock ? 'FOR SHARE' : ''}`, [taskId])).rows[0]
  if (projection && (projection.source_type !== key.table || projection.source_id !== key.sourceId || projection.property_id !== source.property_id)) return null
  return { key, source, property, projection, status: publicIssueStatus(source) }
}

function maySubmit(current: NonNullable<Awaited<ReturnType<typeof sourceContext>>>) {
  if (current.property.archived || !current.status || current.status === 'closed') return readOnly()
}
async function mayRead(user: User, current: NonNullable<Awaited<ReturnType<typeof sourceContext>>>) {
  const uid = actorId(user)
  if (!uid) return false
  if (current.key.repair ? await userHasAnyPerm(user, [MAINTENANCE_WORKFLOW_MANAGE_PERMISSION]) : deepCleaningIsAdmin(user)) return true
  return workerRole(roleNames(user)) && current.source.assignee_id === uid && current.projection?.assignee_id === uid
}

export function workerIssuePhotoKey(taskId: string, propertyId: string, uid: string, supplement: string, mediaId: string) {
  return `${prefix}${sha(taskId)}/${sha(propertyId)}/${sha(uid)}/${supplement}/${mediaId}`
}
const objectFingerprint = (body: Buffer, key: string) => createHash('sha256').update(key).update(body).digest('hex')

export async function saveWorkerIssueSupplement(db: Db, taskId: string, user: User, data: z.infer<typeof inputSchema>, exists = r2ExistsByKey) {
  // Deep-clean matches existing advisory → source order. Maintenance matches
  // existing source-row lock. The authoritative decision is ordered here.
  const current = await sourceContext(db, taskId, data.property_id, true)
  if (!current) return unavailable()
  const actor = await loadActor(db, user, true)
  const id = sha(JSON.stringify([taskId, actor.id, data.supplement_id]))
  const refs = data.after_photo_urls || []
  const payloadHash = buildCanonicalIdempotencyPayloadHash({ taskId, property: data.property_id, note: data.note || '', refs })
  const existing = (await db.query('SELECT after_json FROM audit_logs WHERE id=$1 AND entity=$2 AND entity_id=$3 AND actor_id=$4', [id, entity, taskId, actor.id])).rows[0]
  const result = { supplement_id: data.supplement_id, task_id: taskId, status: 'saved' as const }
  if (existing) {
    if (existing.after_json?.payload_hash !== payloadHash) throw new SupplementError(409, 'worker_issue_supplement_conflict')
    return result
  }
  maySubmit(current)
  if (new Set(refs).size !== refs.length) throw new SupplementError(422, 'worker_issue_photo_scope')
  for (const reference of refs) {
    const mediaId = reference.split('/').at(-1) || ''
    if (!uuid.safeParse(mediaId).success || reference !== workerIssuePhotoKey(taskId, data.property_id, actor.id, data.supplement_id, mediaId)) {
      throw new SupplementError(422, 'worker_issue_photo_scope')
    }
    const stored = await exists(reference)
    if (stored !== 'exists') throw new SupplementError(stored === 'unavailable' ? 503 : 422, 'worker_issue_photo_unavailable')
  }
  await db.query(`INSERT INTO audit_logs(id,entity,entity_id,action,actor_id,after_json,created_at)
                 VALUES($1,$2,$3,'append',$4,$5::jsonb,now())`, [id, entity, taskId, actor.id, JSON.stringify({
    property_id: data.property_id, supplement_id: data.supplement_id, payload_hash: payloadHash,
    note: data.note || null, author_name: actor.name, photo_urls: refs,
  })])
  return result
}

async function visibleSupplements(db: Db, taskId: string, propertyId: string) {
  return (await db.query(`SELECT id,created_at,after_json FROM audit_logs
    WHERE entity=$1 AND entity_id=$2 AND action='append' AND after_json->>'property_id'=$3 ORDER BY created_at DESC,id DESC LIMIT 100`,
  [entity, taskId, propertyId])).rows.map((item) => ({
    id: item.id, created_at: item.created_at, note: item.after_json.note, author_name: item.after_json.author_name,
    photo_urls: Array.isArray(item.after_json.photo_urls) ? item.after_json.photo_urls : [],
  }))
}

export async function canReadWorkerIssueSupplementPhoto(db: Db, taskId: string, user: User, key: string) {
  if (!key.startsWith(`${prefix}${sha(taskId)}/`)) return false
  const current = await sourceContext(db, taskId)
  if (!current || !await mayRead(user, current)) return false
  const found = await db.query(`SELECT id FROM audit_logs WHERE entity=$1 AND entity_id=$2 AND action='append'
    AND after_json->>'property_id'=$3 AND jsonb_typeof(after_json->'photo_urls')='array'
    AND (after_json->'photo_urls') ? $4 LIMIT 1`, [entity, taskId, current.source.property_id, key])
  return found.rows.length === 1
}

const route = '/worker-deep-clean-intake/issues/:id'
export const workerIssueSupplementsRouter = Router()

function workerIssueDescriptionText(raw: string): string | null {
  const value = raw.trimStart()
  const shape = value.normalize('NFKC').replace(/[\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/gu, '').trimStart()
  if (shape[0] !== '[' && shape[0] !== '{') return raw
  // Legacy issue details are a JSON array of objects with a text content field.
  // Never render the JSON itself or use another field as a description.
  // Ignore complete ordinary labels for classification only. Any remaining
  // structure still prevents a raw fallback, regardless of where it occurs.
  const remainder = shape.replace(/\[[^\[\]{}"\\\r\n]+\]/gu, '')
  const fieldLike = /"[^"\r\n]+"\s*:|[\p{L}\p{N}_.$-]+\s*[:=]\s*['"]/u.test(remainder)
  const plainLabels = remainder !== shape && !/[\[\]{}\\]/u.test(remainder) && !fieldLike
  if (value.length > 128_000) return plainLabels ? raw : null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    // Only a closed, plain-text label can fall back to text. Broken arrays
    // or objects (including those starting with a primitive) stay hidden.
    return plainLabels ? raw : null
  }
  if (!Array.isArray(parsed)) return null
  return parsed.flatMap(row => (
    row && typeof row === 'object' && !Array.isArray(row) && typeof row.content === 'string'
      ? [row.content] : []
  )).join('\n')
}

// This is the issue-identification view, not an assignee task detail.
// Keep recognizable issue text but drop entire lines/sentences with obvious
// access, guest, contact, account or street-address data (including wrapped
// secrets after a heading). No notes, structured fields or signed links.
export function workerIssueOriginalDescription(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = workerIssueDescriptionText(raw)
  if (text === null) return null
  const forbidden = /(?:密码|密碼|口令|(?:門禁|门禁)(?!按钮(?:松动|损坏|失灵|不灵)|按鈕(?:鬆動|損壞|失靈|不靈))|门锁密码|密码盒|取钥匙|钥匙盒|取鎖|鑰匙盒|房客|住客|客人|租客|入住|退房|联系|聯繫|电话|電話|手机|手機|地址|邮箱|郵箱|电子邮件|二维码|二維碼|账号|帳號|微信|微信號|开锁|開鎖|鑰匙位置|钥匙位置|wifi|wi-fi|password|passcode|door\s+code|access\s+code|lock\s*box|key\s*(?:safe|code|location|is|under|behind)|pin\s*(?:code|[:：=]|is\b)|credential|guest|tenant|check[ -]?(?:in|out)|e-?mail|phone|contact|address|https?:|www\.|@|\b\d{4,}\b|(?:\+?\d[ .()-]*){7,}|\b\d+\s+[a-z][a-z .'-]{0,50}\b(?:street|road|avenue|lane|drive|court|way|place|boulevard|terrace|cir|st|rd|ave|dr|ct)\b)/iu
  const value = text.normalize('NFKC').slice(0, 10000).replace(/[\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/gu, '')
  const sentences = value.match(/[^\r\n。;；!?！？]+[。;；!?！？]?/g) || []
  let continuation = false
  const visible: string[] = []
  for (const segment of sentences) {
    const line = segment.trim()
    if (!line) continue
    if (forbidden.test(line)) {
      continuation = /[:：=]$/.test(line)
      continue
    }
    if (continuation) { continuation = false; continue }
    visible.push(line)
  }
  return visible.join('\n').slice(0, 2500).trim() || null
}

function aCurrentStoredPhotoKey(ref: string) {
  const key = currentOfflineTaskPhotoKeyFromReference(ref) || ref
  return /^[a-zA-Z0-9][a-zA-Z0-9/_.-]{1,399}$/.test(key) && !key.includes('..') && !key.includes('//') ? key : null
}

export function workerIssueOriginalBeforePhotos(taskId: string, propertyId: string, source: {
  photo_urls: unknown; repair_photo_urls?: unknown; completion_photo_urls?: unknown
}) {
  const after = new Set([...correctionPhotoUrls(source.repair_photo_urls), ...correctionPhotoUrls(source.completion_photo_urls)].map(aCurrentStoredPhotoKey))
  const taskHash = sha(taskId), propertyHash = sha(propertyId)
  const activeRepairBefore = new RegExp(`^mzapp/worker-repair-before/${taskHash}/[a-f0-9]{64}/[a-f0-9-]{36}$`)
  const correctionBefore = new RegExp(`^mzapp/worker-corrections/${taskHash}/[a-f0-9]{64}/before/(camera|gallery)/[a-f0-9-]{36}$`)
  const visitBefore = new RegExp(`^mzapp/worker-deep-clean/[a-f0-9]{64}/${propertyHash}/[a-f0-9-]{36}/[a-f0-9-]{36}/before/[a-f0-9-]{36}$`)
  // Established upload formats only. Nonlocal public links, generic foreign
  // folders, other workflow media (especially after and access) never resolve.
  const legacyBefore = /^(?:maintenance\/|deep-cleaning\/|deep-cleaning-upload\/|mzapp\/|cleaning\/)\d{10,15}-[a-zA-Z0-9]+\.(?:jpe?g|png|webp|heic|heif)$/i
  const exact = new Map<string, string>()
  for (const ref of correctionPhotoUrls(source.photo_urls)) {
    const key = aCurrentStoredPhotoKey(ref)
    if (!key || after.has(key) || ![activeRepairBefore, correctionBefore, visitBefore, legacyBefore].some(pattern => pattern.test(key))) continue
    const photoId = sha(JSON.stringify([taskId, propertyId, key]))
    exact.set(photoId, key)
    if (exact.size === 24) break
  }
  return exact
}

async function selectedIssueContext(req: any) {
  const db = ready()
  if (req.session_unverified) throw new SupplementError(503, 'worker_issue_supplement_unavailable')
  const property = propertySchema.safeParse(req.query.property_id)
  if (!property.success) return unavailable()
  await loadActor(db, req.user, false)
  const found = await sourceContext(db, req.params.id, property.data, false, true)
  if (!found || found.property.archived || !found.status) return unavailable()
  return { found, propertyId: property.data, taskId: req.params.id as string }
}

workerIssueSupplementsRouter.get(route + '/detail', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const { found, propertyId, taskId } = await selectedIssueContext(req)
    const before = workerIssueOriginalBeforePhotos(taskId, propertyId, found.source)
    const base = `/mzapp/worker-deep-clean-intake/issues/${encodeURIComponent(taskId)}/before-photos`
    return res.json({
      id: taskId, description: workerIssueOriginalDescription(found.source.details),
      before_photos: Array.from(before.keys(), id => ({ id, url: `${base}/${id}?property_id=${encodeURIComponent(propertyId)}` })),
    })
  } catch (error) { return fail(res, error) }
})

workerIssueSupplementsRouter.get(route + '/before-photos/:photoId', async (req, res) => {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
  try {
    if (!/^[a-f0-9]{64}$/.test(req.params.photoId)) return unavailable()
    const { found, propertyId, taskId } = await selectedIssueContext(req)
    const key = workerIssueOriginalBeforePhotos(taskId, propertyId, found.source).get(req.params.photoId)
    if (!key || !hasR2) return unavailable()
    const photo = await r2GetObjectByKey(key)
    if (!photo?.body.length || photo.body.length > 20 * 1024 * 1024) return unavailable()
    const jpeg = await encodeCleaningImageToJpeg(photo.body, { maxEdge: 1600, quality: 82 }).catch(() => unavailable())
    // Role/association could change while the object was streaming from R2.
    const latest = await selectedIssueContext(req)
    if (workerIssueOriginalBeforePhotos(taskId, propertyId, latest.found.source).get(req.params.photoId) !== key) return unavailable()
    return res.type('image/jpeg').send(jpeg)
  } catch (error) { return fail(res, error) }
})

workerIssueSupplementsRouter.post(route + '/photos', async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const db = ready()
    if ((req as any).session_unverified || !hasR2) throw new SupplementError(503, 'worker_issue_supplement_unavailable')
    const user = (req as any).user as User
    await loadActor(db, user, false)
    const found = await sourceContext(db, req.params.id)
    if (!found) return unavailable()
    maySubmit(found)
    multipart.single('file')(req, res, error => error
      ? res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'worker_issue_photo_invalid' })
      : next())
  } catch (error) { return fail(res, error) }
}, async (req, res) => {
  try {
    const db = ready()
    const parsed = photoSchema.safeParse(req.body)
    if (!parsed.success || !req.file?.buffer?.length) throw new SupplementError(400, 'worker_issue_photo_invalid')
    const taskId = req.params.id
    const user = (req as any).user as User
    const input = parsed.data
    const actor = await loadActor(db, user, false)
    const found = await sourceContext(db, taskId, input.property_id)
    if (!found) return unavailable()
    maySubmit(found)
    const raw = req.file.buffer
    if (input.origin === 'camera' && (input.captured_by_user_id !== actor.id || !actor.username
      || !input.camera_launched_at || !input.camera_returned_at)) throw new SupplementError(422, 'worker_issue_capture_metadata_invalid')
    const prepared = await prepareWorkerPhotoEvidence(raw, {
      origin: input.origin, actorId: actor.id, actorName: actor.username,
      label: found.key.repair ? '维修' : '深度清洁', claimed: input.captured_at,
      launched: input.camera_launched_at, returned: input.camera_returned_at,
    }).catch(error => {
      if (error instanceof WorkerPhotoEvidenceError) throw new SupplementError(422, `worker_issue_${error.code}`)
      throw error
    })
    const key = workerIssuePhotoKey(taskId, input.property_id, actor.id, input.supplement_id, input.media_id)
    // Keep the original gallery fingerprint for already staged album retries.
    // Camera bytes + proven original instant + stamped identity are immutable.
    const fingerprint = input.origin === 'gallery' ? objectFingerprint(raw, key)
      : objectFingerprint(raw, JSON.stringify([key, 'camera', prepared.embeddedShutterTime, actor.username]))
    await r2UploadImmutable(key, prepared.contentType, prepared.buffer, fingerprint)
    const updated = await sourceContext(db, taskId, input.property_id)
    if (!updated) return unavailable()
    await loadActor(db, user, false)
    maySubmit(updated)
    return res.status(201).json({ reference: key })
  } catch (error) { return fail(res, error) }
})

workerIssueSupplementsRouter.post(route + '/supplements', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    ready()
    if ((req as any).session_unverified) throw new SupplementError(503, 'worker_issue_supplement_unavailable')
    const parsed = inputSchema.safeParse(req.body)
    if (!parsed.success) throw new SupplementError(400, 'worker_issue_supplement_invalid')
    return res.json(await pgRunInTransaction(db => saveWorkerIssueSupplement(db, req.params.id, (req as any).user, parsed.data)))
  } catch (error) { return fail(res, error) }
})

workerIssueSupplementsRouter.get('/work-tasks/:id/repair-supplements', async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const db = ready()
    if ((req as any).session_unverified) throw new SupplementError(503, 'worker_issue_supplement_unavailable')
    const found = await sourceContext(db, req.params.id)
    if (!found || !await mayRead((req as any).user, found)) return unavailable()
    return res.json({ issue_supplements: await visibleSupplements(db, req.params.id, found.source.property_id) })
  } catch (error) { return fail(res, error) }
})
