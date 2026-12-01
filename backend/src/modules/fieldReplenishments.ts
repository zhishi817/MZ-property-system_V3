import { createHash, randomUUID } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { pgPool, pgRunInTransaction } from '../dbAdapter'
import { userHasAnyPerm } from '../auth'
import { loadFieldWorkSelfReporter } from '../lib/fieldWorkSelfReport'
import { encodeCleaningImageToJpeg, isImageUploadCandidate } from '../lib/cleaningMediaImage'
import { assertIdempotentStepReceiptsReady, buildCanonicalIdempotencyPayloadHash, loadIdempotentStepReceipt, saveIdempotentStepReceipt } from '../lib/idempotentStepReceipts'
import { r2UploadImmutable } from '../r2'

export const fieldReplenishmentsRouter = Router()
const id = z.string().trim().min(1).max(200)
const context = z.object({ property_id: id, source_task_id: id, item_name: z.string().trim().min(1).max(160) })
const submission = context.extend({
  quantity: z.string().trim().regex(/^[1-9][0-9]{0,3}$/).transform(Number),
  note: z.string().trim().max(2000).optional(),
  operation_id: z.string().uuid(),
}).strict()

type Reporter = NonNullable<Awaited<ReturnType<typeof loadFieldWorkSelfReporter>>>
type Input = z.infer<typeof submission>
type Db = Parameters<typeof loadFieldWorkSelfReporter>[0]
type Existing = { existing_record_id: string; existing_work_task_id: string | null; quantity: number | null }
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const itemKey = (value: string) => value.normalize('NFKC').trim().toLowerCase()
export const FIELD_REPLENISHMENT_PROOF_PREFIX = 'mzapp/field-replenishments/'

/** The new namespace is never readable through the old generic feedback fallback. */
export async function canViewFieldReplenishmentProof(
  db: Db, user: any, row: any, key: string, requestedSource: string, requestedWorkTask: string,
) {
  const uid = String(user?.sub || '').trim()
  const actorId = String(row?.created_by_user_id || '').trim()
  const property = String(row?.property_id || '').trim()
  const source = String(row?.source_task_id || '').trim()
  if (!uid || !actorId || !property || !source || row?.feedback_source_type !== 'property_daily_necessities') return false
  const prefix = `${FIELD_REPLENISHMENT_PROOF_PREFIX}${digest(actorId)}/${digest(property)}/`
  if (!key.startsWith(prefix) || !z.string().uuid().safeParse(key.slice(prefix.length).replace(/\.jpg$/, '')).success
    || !key.endsWith('.jpg') || !Array.isArray(row.photo_urls) || !row.photo_urls.includes(key)
    || (requestedSource && requestedSource !== source)
    || (requestedWorkTask && `work_task:${requestedWorkTask}` !== source)) return false
  // Exactly the read permission already protecting the inventory replacement record.
  if (await userHasAnyPerm(user, ['inventory_daily_replacements.view','inventory.view','inventory.move'])) return true
  if (uid !== actorId) return false
  return !!await loadFieldWorkSelfReporter(db, user, property, source)
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 6, fieldSize: 2200, parts: 8 } }).single('file')

class FieldReplenishmentError extends Error {
  constructor(readonly status: number, readonly code: string, readonly info?: Existing) { super(code) }
}

async function findOriginal(db: Db, propertyId: string, itemName: string, actor: string): Promise<Existing | null> {
  // Ambiguous or another person's records block a new report; they never expose IDs or assignment.
  const result = await db.query(
    `SELECT n.id::text AS id,n.item_name,n.quantity,w.id::text AS work_task_id
       FROM property_daily_necessities n
       LEFT JOIN LATERAL (
         SELECT id FROM work_tasks
          WHERE source_type='property_daily_necessities' AND source_id::text=n.id::text
            AND property_id::text=$1 AND assignee_id::text=$2
            AND status IN ('assigned','in_progress','todo','pending','pending_assignment','open')
          ORDER BY id LIMIT 1
       ) w ON true
      WHERE n.property_id::text=$1 AND n.deleted_at IS NULL AND n.status='need_replace'`,
    [propertyId, actor],
  )
  const matches = result.rows.filter((row: any) => itemKey(String(row.item_name || '')) === itemKey(itemName))
  const row = matches.length === 1 ? matches[0] : undefined
  if (row?.work_task_id) return { existing_record_id: String(row.id), existing_work_task_id: String(row.work_task_id), quantity: Number(row.quantity) || null }
  if (matches.length) return { existing_record_id: '', existing_work_task_id: null, quantity: null }
  return null
}

async function activeProperty(db: Db, propertyId: string, lock: boolean) {
  const match = await db.query(
    `SELECT code FROM properties WHERE id::text=$1 AND archived IS DISTINCT FROM TRUE ${lock ? 'FOR SHARE' : ''}`,
    [propertyId],
  )
  if (match.rows.length !== 1) throw new FieldReplenishmentError(403, 'field_replenishment_forbidden')
  return String(match.rows[0].code || '')
}

export async function saveFieldReplenishment(
  db: Db, actor: Reporter, propertyCode: string, input: Input, jpeg: Buffer,
  storeProof: typeof r2UploadImmutable = r2UploadImmutable,
) {
  const scope = { scopeType: 'field_replenishment', scopeId: actor.id, submitId: input.operation_id, stepKey: 'submit' }
  const fingerprint = buildCanonicalIdempotencyPayloadHash({ ...input, source_task_id: actor.sourceTaskId, proof_sha256: digest(jpeg) })
  await assertIdempotentStepReceiptsReady(db)
  // Lookup and creation also serialize for the same property/item across different callers.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope.scopeType, JSON.stringify([input.property_id, itemKey(input.item_name)])])
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', ['field_replenishment_operation', JSON.stringify([actor.id, input.operation_id])])
  const receipt = await loadIdempotentStepReceipt(db, scope)
  if (receipt) {
    if (receipt.payload_hash !== fingerprint) throw new FieldReplenishmentError(409, 'field_replenishment_operation_conflict')
    return typeof receipt.response_json === 'string' ? JSON.parse(receipt.response_json) : receipt.response_json
  }
  const found = await findOriginal(db, input.property_id, input.item_name, actor.id)
  if (found) throw new FieldReplenishmentError(409, 'field_replenishment_original_required', found)

  const col = await db.query(`SELECT data_type, udt_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='property_daily_necessities' AND column_name='photo_urls'`)
  const stored = col.rows[0]
  const cast = stored?.udt_name === '_text' ? 'text[]' : stored?.data_type === 'jsonb' ? 'jsonb' : null
  if (!cast) throw new FieldReplenishmentError(503, 'field_replenishment_schema_unavailable')

  // Verify the pre-existing target columns before uploading an irreversible proof object.
  await db.query('SELECT id,property_id,property_code,status,item_name,quantity,note,photo_urls,source_task_id,created_by,created_by_user_id,submitter_name,replacer_name,pay_method,submitted_at,replacement_at,created_at,updated_at FROM property_daily_necessities LIMIT 0')
  const proofKey = `${FIELD_REPLENISHMENT_PROOF_PREFIX}${digest(actor.id)}/${digest(input.property_id)}/${input.operation_id}.jpg`
  await storeProof(proofKey, 'image/jpeg', jpeg, fingerprint)
  const recordId = randomUUID()
  const photos = [proofKey]
  // Reuse the existing daily-necessities record; no charges, approvals or inventory movements.
  await db.query(
    `INSERT INTO property_daily_necessities (
      id,property_id,property_code,status,item_name,quantity,note,photo_urls,source_task_id,created_by,created_by_user_id,
      submitter_name,replacer_name,pay_method,submitted_at,replacement_at,created_at,updated_at
    ) VALUES ($1,$2,$3,'replaced',$4,$5,$6,$7::${cast},$8,$9,$9,$10,$10,NULL,now(),now(),now(),now())`,
    [recordId, input.property_id, propertyCode || null, input.item_name, input.quantity, input.note || null,
      cast === 'jsonb' ? JSON.stringify(photos) : photos,
      actor.sourceTaskId, actor.id, actor.name],
  )
  const result = { id: recordId, status: 'replaced' as const }
  await saveIdempotentStepReceipt(db, scope, fingerprint, result)
  return result
}

function fail(res: any, error: any) {
  if (error instanceof FieldReplenishmentError) return res.status(error.status).json({ code: error.code, ...accessResponse(error.info || null) })
  if (error?.code === 'IMAGE_FORMAT_UNSUPPORTED') return res.status(415).json({ code: 'field_replenishment_photo_invalid' })
  if (error?.code === 'CLEANING_MEDIA_IDEMPOTENCY_CONFLICT') return res.status(409).json({ code: 'field_replenishment_operation_conflict' })
  return res.status(503).json({ code: 'field_replenishment_unavailable' })
}

function accessResponse(original: Existing | null) {
  return {
    existing_work_task_id: original?.existing_work_task_id || null,
    blocked_by_existing: !!original && !original.existing_work_task_id,
    existing_quantity: original?.quantity ?? null,
  }
}

fieldReplenishmentsRouter.get('/field-replenishments', async (req: any, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.session_unverified) return res.status(503).json({ code: 'field_replenishment_unavailable' })
  if (!req.user?.sub) return res.status(401).json({ code: 'unauthorized' })
  const parsed = context.strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ code: 'field_replenishment_invalid' })
  if (!pgPool) return res.status(503).json({ code: 'field_replenishment_unavailable' })
  const { property_id, source_task_id, item_name } = parsed.data
  try {
    const actor = await loadFieldWorkSelfReporter(pgPool, req.user, property_id, source_task_id)
    if (!actor) throw new FieldReplenishmentError(403, 'field_replenishment_forbidden')
    await activeProperty(pgPool, property_id, false)
    return res.json(accessResponse(await findOriginal(pgPool, property_id, item_name, actor.id)))
  } catch (error) { return fail(res, error) }
})

fieldReplenishmentsRouter.post('/field-replenishments', (req: any, res) => {
  if (req.session_unverified) return res.status(503).json({ code: 'field_replenishment_unavailable' })
  if (!req.user?.sub) return res.status(401).json({ code: 'unauthorized' })
  if (!pgPool) return res.status(503).json({ code: 'field_replenishment_unavailable' })
  upload(req, res, async (uploadError: any) => {
    if (uploadError) return res.status(400).json({ code: 'field_replenishment_photo_invalid' })
    const parsed = submission.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ code: 'field_replenishment_invalid' })
    if (!req.file?.buffer || !isImageUploadCandidate(req.file.mimetype, req.file.originalname)) {
      return res.status(415).json({ code: 'field_replenishment_photo_invalid' })
    }
    const data = parsed.data
    try {
      // Resolve authorization again in the writing transaction; reject before uploading an object.
      const result = await pgRunInTransaction(async (db) => {
        const actor = await loadFieldWorkSelfReporter(db, req.user, data.property_id, data.source_task_id)
        if (!actor) throw new FieldReplenishmentError(403, 'field_replenishment_forbidden')
        const code = await activeProperty(db, data.property_id, true)
        const jpeg = await encodeCleaningImageToJpeg(req.file.buffer)
        return saveFieldReplenishment(db, actor, code, data, jpeg)
      })
      return res.json(result)
    } catch (error) { return fail(res, error) }
  })
})
