import { encodeCleaningImageToJpeg } from './cleaningMediaImage'
import { currentMzappTaskPhotoKeyFromReference } from './mzappTaskPhotoReference'
import { r2GetObjectByKeyDetailed, r2KeyFromUrl, type R2ObjectReadResult } from '../r2'

export type MaintenancePhotoMode = 'full' | 'compressed' | 'thumbnail'
type PhotoTarget = { kind: 'r2' | 'legacy'; value: string }
type PhotoResult = { status: 'ok'; body: Buffer } | { status: 'missing' | 'invalid' | 'temporary' }
type PhotoRow = { id: string; property_id?: string; source_task_id?: string; photo_urls?: unknown; completion_photo_urls?: unknown; repair_photo_urls?: unknown }

export const MAINTENANCE_RECORD_PDF_VERSION = 'maintenanceRecordPdf.v6.completePhotos'
const MAX_LEGACY_BYTES = 20 * 1024 * 1024
const SAFE_KEY = /^(?:cleaning|mzapp|maintenance|deep-cleaning|deep-cleaning-upload|inventory)\/[A-Za-z0-9_./-]+$/

function privateKey(value: string): string | null {
  const key = value.replace(/^\/+/, '')
  return key.length <= 1000 && SAFE_KEY.test(key) && !key.includes('..') ? key : null
}

function validLegacyPath(url: string) {
  const path = (url.split('?')[0] || '').replace(/^(?:https?:)?\/\/[^/]+/i, '')
  return !/[\\%\s]/.test(path) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(path)
}

function configuredApiOrigin() {
  try {
    return new URL(process.env.API_BASE || process.env.NEXT_PUBLIC_API_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').origin
  } catch {
    return ''
  }
}

/** Convert only references read from the selected repair row, not client-provided URLs. */
function photoTarget(raw: string): PhotoTarget | null {
  if (/^r2:/i.test(raw)) {
    const key = !/[%\s]/.test(raw) && currentMzappTaskPhotoKeyFromReference(raw)
    return key && privateKey(key) ? { kind: 'r2', value: key } : null
  }
  const direct = privateKey(raw)
  if (direct) return { kind: 'r2', value: direct }

  const apiOrigin = configuredApiOrigin()
  try {
    if (!validLegacyPath(raw)) return null
    const relativeUpload = /^\/uploads\/[A-Za-z0-9._-]+$/.test(raw)
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : relativeUpload ? `${apiOrigin}${raw}` : raw)
    if (url.username || url.password || url.hash || !/^https?:$/.test(url.protocol)) return null
    let normalized = url.href
    // A historical proxy URL is accepted only from the configured API. Resolve
    // its inner object through the same storage checks, never invoke the proxy.
    if (url.origin === apiOrigin && /^\/(?:public\/)?r2-image$/.test(url.pathname)) {
      const source = url.searchParams.get('url') || ''
      if (!validLegacyPath(source)) return null
      const inner = new URL(source)
      if (inner.protocol !== 'https:' || inner.username || inner.password || inner.hash) return null
      normalized = inner.href
    }
    const key = r2KeyFromUrl(normalized, { currentBucketOnly: true })
    if (key) return privateKey(key) ? { kind: 'r2', value: key } : null

    const asset = new URL(normalized)
    if (asset.origin === apiOrigin && /^\/uploads\/[A-Za-z0-9._-]+$/.test(asset.pathname) && !asset.search) {
      return { kind: 'legacy', value: asset.href }
    }
    // An old public R2 host is not an alias for our private bucket. Read only
    // its exact public asset (no redirects or credentials), never our same-key object.
    if (asset.protocol === 'https:' && !asset.port && !asset.search
      && /^[a-z0-9-]+\.r2\.dev$/i.test(asset.hostname) && privateKey(asset.pathname)) {
      return { kind: 'legacy', value: asset.href }
    }
  } catch {}
  return null
}

function storedReferences(value: unknown): string[] {
  if (value == null) return []
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    try { return storedReferences(JSON.parse(text)) } catch { return [text] }
  }
  if (!Array.isArray(value)) {
    if (typeof value === 'object') {
      const item = value as { url?: unknown; src?: unknown; path?: unknown }
      for (const candidate of [item.url, item.src, item.path]) {
        if (typeof candidate === 'string' && candidate.trim()) return [candidate.trim()]
      }
    }
    return ['[invalid stored photo reference]']
  }
  return value.flatMap(storedReferences)
}

export function maintenanceRecordPdfPhotoError(code: string, message: string) {
  return Object.assign(new Error(message), { code })
}

async function readLegacyPhoto(url: string): Promise<PhotoResult> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'image/*' },
    })
    const contentType = response.headers.get('content-type') || ''
    const size = Number(response.headers.get('content-length') || 0)
    if (!response.ok || !/^image\//i.test(contentType) || size > MAX_LEGACY_BYTES || !response.body) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 404 || response.status === 410) return { status: 'missing' }
      if (response.status === 429 || response.status >= 500) return { status: 'temporary' }
      return { status: 'invalid' }
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_LEGACY_BYTES) {
        await reader.cancel().catch(() => {})
        return { status: 'invalid' }
      }
      chunks.push(value)
    }
    return bytes ? { status: 'ok', body: Buffer.concat(chunks, bytes) } : { status: 'missing' }
  } catch {
    return { status: 'temporary' }
  }
}

type Dependencies = {
  readR2: (key: string, signal: AbortSignal) => Promise<R2ObjectReadResult>
  readLegacy: (url: string) => Promise<PhotoResult>
}

export async function prepareMaintenanceRecordPdfPhotos(
  row: PhotoRow,
  initialMode: MaintenancePhotoMode,
  autoThumbnail: boolean,
  authorizeObject: (row: PhotoRow, key: string) => Promise<boolean>,
  dependencies: Dependencies = { readR2: r2GetObjectByKeyDetailed, readLegacy: readLegacyPhoto },
) {
  function unique(references: string[]) {
    return [...new Map(references.map(raw => {
      const target = photoTarget(raw)
      // Keep unsupported references in the manifest so they fail, not disappear.
      return [target ? `${target.kind}:${target.value}` : `invalid:${raw}`, target]
    })).values()]
  }
  const before = unique(storedReferences(row.photo_urls))
  const after = unique([...storedReferences(row.completion_photo_urls), ...storedReferences(row.repair_photo_urls)])
  const expectedCount = before.length + after.length
  if (!expectedCount) throw maintenanceRecordPdfPhotoError('NO_PHOTOS_TO_RENDER', '该维修记录没有照片，无法导出 PDF')
  const mode = autoThumbnail && expectedCount > 6 ? 'thumbnail' : initialMode
  const compression = mode === 'thumbnail' ? { maxEdge: 900, quality: 60 }
    : mode === 'compressed' ? { maxEdge: 1200, quality: 65 } : undefined

  const loaded: string[] = []
  let missing = 0
  let invalid = 0
  let temporary = 0
  // Work in small batches to bound concurrent object buffers and image decoding.
  const targets = [...before, ...after]
  for (let start = 0; start < targets.length; start += 3) {
    const batch = await Promise.all(targets.slice(start, start + 3).map(async (target) => {
      if (!target) { invalid++; return '' }
      let result: PhotoResult
      if (target.kind === 'r2') {
        let allowed: boolean
        try { allowed = await authorizeObject(row, target.value) } catch { temporary++; return '' }
        if (!allowed) { invalid++; return '' }
        const object = await dependencies.readR2(target.value, AbortSignal.timeout(15_000))
        result = object.status === 'ok'
          ? { status: 'ok', body: object.object.body }
          : { status: object.status === 'not_found' ? 'missing' : 'temporary' }
      } else {
        result = await dependencies.readLegacy(target.value)
      }
      if (result.status === 'temporary') { temporary++; return '' }
      if (result.status === 'missing' || (result.status === 'ok' && !result.body.length)) { missing++; return '' }
      if (result.status !== 'ok') { invalid++; return '' }
      try {
        const jpeg = await encodeCleaningImageToJpeg(result.body, compression)
        return `data:image/jpeg;base64,${jpeg.toString('base64')}`
      } catch {
        invalid++
        return ''
      }
    }))
    loaded.push(...batch)
  }
  if (missing || invalid) {
    throw maintenanceRecordPdfPhotoError('PHOTO_LOAD_INCOMPLETE',
      `维修 PDF 未生成：共 ${expectedCount} 张，缺失 ${missing} 张，格式或引用无法读取 ${invalid} 张${temporary ? `，暂时不可用 ${temporary} 张` : ''}。`)
  }
  if (temporary) {
    throw maintenanceRecordPdfPhotoError('MAINTENANCE_PHOTO_READ_TEMPORARY',
      `维修 PDF 照片暂时无法读取（${temporary}/${expectedCount} 张），请稍后重试。`)
  }
  return { mode, expectedCount, beforeUrls: loaded.slice(0, before.length), afterUrls: loaded.slice(before.length) }
}
