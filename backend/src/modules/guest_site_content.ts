import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { requirePerm } from '../auth'
import { hasPg, pgPool } from '../dbAdapter'
import { assertGuestSiteSchemaReady } from '../lib/guestSiteSchema'

const prefix = '/guest-site/editorial'
const legalIds = { terms: 'editorial:legal:terms', privacy: 'editorial:legal:privacy' } as const
const blogPrefix = 'editorial:blog:'
const slugSchema = z.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const revision = z.number().int().min(0).max(2147483646)
const content = z.object({
  title: z.string().trim().min(1).max(180),
  summary: z.string().trim().max(320),
  body: z.string().trim().min(1).max(40000),
}).strict()
const dated = content.extend({ publishedAt: z.string().datetime(), updatedAt: z.string().datetime() })
const record = z.object({ revision, draft: content.nullable(), published: dated.nullable() })
const saveBody = z.object({ revision, content }).strict()
const actionBody = z.object({ revision }).strict()
type RecordData = z.infer<typeof record>
const empty: RecordData = { revision: 0, draft: null, published: null }

class EditorialError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}

function bind(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    res.set('Cache-Control', 'no-store')
    void fn(req, res).catch(error => {
      if (error instanceof EditorialError) return res.status(error.status).json({ message: error.code })
      if (error?.code === 'guest_site_schema_not_ready') return res.status(503).json({ message: 'editorial_storage_unavailable' })
      console.error('[guest-site/editorial] request failed', req.method, error?.code || error?.name)
      return res.status(500).json({ message: 'editorial_request_failed' })
    })
  }
}

function pool() {
  if (!hasPg || !pgPool) throw new EditorialError(503, 'editorial_storage_unavailable')
  assertGuestSiteSchemaReady()
  return pgPool
}

function rowId(req: Request) {
  const requested = req.params.key
  if (req.params.kind === 'legal' && (requested === 'terms' || requested === 'privacy')) return legalIds[requested]
  const slug = slugSchema.safeParse(requested)
  if (req.params.kind === 'blog' && slug.success) return blogPrefix + slug.data
  throw new EditorialError(404, 'editorial_not_found')
}

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const data = schema.safeParse(value)
  if (!data.success) throw new EditorialError(400, 'editorial_invalid_content')
  return data.data
}

async function read(id: string) {
  const rs = await pool().query('SELECT data FROM guest_site_configs WHERE id=$1', [id])
  return rs.rows[0] ? record.parse(rs.rows[0].data) : empty
}
async function write(id: string, req: Request, current: RecordData, next: RecordData) {
  const user = (req as Request & { user?: { sub?: string } }).user?.sub || null
  const values = [id, JSON.stringify(next), user]
  const result = current.revision === 0
    ? await pool().query('INSERT INTO guest_site_configs (id,data,updated_by) VALUES ($1,$2::jsonb,$3) ON CONFLICT (id) DO NOTHING', values)
    : await pool().query(
        "UPDATE guest_site_configs SET data=$2::jsonb, updated_by=$3, updated_at=now() WHERE id=$1 AND data->>'revision'=$4",
        [...values, String(current.revision)],
      )
  if (result.rowCount !== 1) throw new EditorialError(409, 'editorial_version_conflict')
}
function offset(req: Request) {
  const raw = req.query.page ?? '1'
  if (typeof raw !== 'string' || !/^[1-9]\d{0,3}$/.test(raw)) throw new EditorialError(400, 'editorial_invalid_page')
  return (Number(raw) - 1) * 20
}
async function blogList(req: Request, publishedOnly: boolean) {
  const query = publishedOnly
    ? `SELECT id, data->'published'->>'title' AS title, data->'published'->>'summary' AS summary,
                 data->'published'->>'publishedAt' AS "publishedAt"
         FROM guest_site_configs
         WHERE id LIKE 'editorial:blog:%' AND jsonb_typeof(data->'published') = 'object'
         ORDER BY data->'published'->>'publishedAt' DESC, id
         LIMIT 21 OFFSET $1`
    : `SELECT id, COALESCE(data->'draft'->>'title', data->'published'->>'title') AS title,
              jsonb_typeof(data->'draft') = 'object' AS "hasDraft",
              jsonb_typeof(data->'published') = 'object' AS "isPublished"
         FROM guest_site_configs
         WHERE id LIKE 'editorial:blog:%'
         ORDER BY updated_at DESC, id
         LIMIT 21 OFFSET $1`
  const { rows } = await pool().query(query, [offset(req)])
  const items = rows.slice(0, 20).map(({ id, ...rest }) => ({ slug: id.slice(blogPrefix.length), ...rest }))
  return { items, hasMore: rows.length > 20 }
}

export const editorialAdminRouter = Router()
export const editorialPublicRouter = Router()

editorialAdminRouter.get(prefix + '/blog', requirePerm('guest_site_settings.view'), bind(async (req,res) =>
  res.json(await blogList(req,false))))
editorialAdminRouter.get(prefix + '/:kind/:key', requirePerm('guest_site_settings.view'), bind(async (req,res) =>
  res.json(await read(rowId(req)))))
editorialAdminRouter.put(prefix + '/:kind/:key/draft', requirePerm('guest_site_settings.write'), bind(async (req,res) => {
  const id = rowId(req)
  const payload = parse(saveBody, req.body)
  const current = await read(id)
  if (current.revision !== payload.revision) throw new EditorialError(409,'editorial_version_conflict')
  const next = { ...current, revision: current.revision + 1, draft: payload.content }
  await write(id, req, current, next)
  return res.json(next)
}))
editorialAdminRouter.post(prefix + '/:kind/:key/publish', requirePerm('guest_site_settings.write'), bind(async (req,res) => {
  const id = rowId(req)
  const payload = parse(actionBody, req.body)
  const current = await read(id)
  if (current.revision !== payload.revision) throw new EditorialError(409,'editorial_version_conflict')
  if (!current.draft) throw new EditorialError(409,'editorial_no_draft')
  const now = new Date().toISOString()
  const next = { revision: current.revision + 1, draft: null,
    published: { ...current.draft, publishedAt: current.published?.publishedAt || now, updatedAt: now } }
  await write(id, req, current, next)
  return res.json(next)
}))
editorialAdminRouter.post(prefix + '/blog/:key/unpublish', requirePerm('guest_site_settings.write'), bind(async (req,res) => {
  req.params.kind = 'blog'
  const id = rowId(req)
  const payload = parse(actionBody, req.body)
  const current = await read(id)
  if (current.revision !== payload.revision) throw new EditorialError(409,'editorial_version_conflict')
  if (!current.published) throw new EditorialError(409,'editorial_not_published')
  const { title, summary, body } = current.published
  const next = { revision: current.revision + 1, draft: current.draft || { title, summary, body }, published: null }
  await write(id, req, current, next)
  return res.json(next)
}))

editorialPublicRouter.get(prefix + '/availability', bind(async (_req,res) => {
  const { rows } = await pool().query(`SELECT
    EXISTS(SELECT 1 FROM guest_site_configs WHERE id=$1 AND jsonb_typeof(data->'published')='object') AS terms,
    EXISTS(SELECT 1 FROM guest_site_configs WHERE id=$2 AND jsonb_typeof(data->'published')='object') AS privacy,
    EXISTS(SELECT 1 FROM guest_site_configs WHERE id LIKE 'editorial:blog:%' AND jsonb_typeof(data->'published')='object') AS blog`,
  [legalIds.terms,legalIds.privacy])
  return res.json(rows[0] || { terms:false,privacy:false,blog:false })
}))
editorialPublicRouter.get(prefix + '/blog', bind(async (req,res) => res.json(await blogList(req,true))))
editorialPublicRouter.get(prefix + '/:kind/:key', bind(async (req,res) => {
  const {published} = await read(rowId(req))
  if (!published) return res.status(404).json({ message: 'editorial_not_published' })
  return res.json(published)
}))
