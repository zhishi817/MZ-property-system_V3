import { API_BASE, authHeaders } from '../../lib/api'
import { deepCleaningAreas, deepCleaningMediaRequest } from '../../lib/deepCleaningRecordDisplay'
import { maintenanceFeedbackMediaProxyUrl } from '../../lib/maintenanceFeedbackMedia'

export const FOLLOWUP_SOURCES = ['property_maintenance', 'property_deep_cleaning', 'property_daily_necessities'] as const
export type FollowupSource = typeof FOLLOWUP_SOURCES[number]
export type FollowupPreview = { area: string | null; summary: string | null; photo_count: number }

export type FollowupRecord = {
  id: string
  deleted_at?: string | null
  area?: unknown
  category?: unknown
  category_detail?: unknown
  project_desc?: unknown
  project_items?: unknown
  details?: unknown
  notes?: unknown
  note?: unknown
  repair_notes?: unknown
  item_name?: unknown
  quantity?: unknown
  photo_urls?: unknown
  before_photo_urls?: unknown
  after_photo_urls?: unknown
  completion_photo_urls?: unknown
  repair_photo_urls?: unknown
  attachment_urls?: unknown
  media_access_work_task_id?: string | null
}

const followupDateTimeFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Australia/Melbourne',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function formatFollowupSubmittedAt(value?: string | null): string | null {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? followupDateTimeFormatter.format(time) : null
}

export function followupDetailErrorText(error: unknown, source: FollowupSource): string {
  const { status, code } = (error ?? {}) as { status?: number; code?: string }
  if (status === 403) return '当前账号没有查看这条记录的权限。'
  if (status === 404 && (source !== 'property_daily_necessities' || code === 'daily_necessity_not_found')) {
    return '这条待办已不存在，请刷新列表。'
  }
  return '暂时无法读取详情，请稍后重试。'
}

export function followupSource(value: unknown): FollowupSource | null {
  return FOLLOWUP_SOURCES.find(source => source === value) || null
}

function text(value: unknown) { return typeof value === 'string' ? value.trim() : '' }
function unique(values: string[]) { return [...new Set(values.filter(Boolean))] }
function parsed(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const s = value.trim()
  if (/^[\[{"]/.test(s)) try { return JSON.parse(s) } catch {}
  return s
}
function description(value: unknown): string {
  const v = parsed(value)
  if (Array.isArray(v)) return unique(v.map(description)).join('\n')
  if (v && typeof v === 'object') {
    const item = v as Record<string, unknown>
    return [item.content, item.description, item.detail, item.summary, item.message, item.note, item.item, item.desc].map(text).find(x => x && x !== '问题摘要') || ''
  }
  return text(v) === '问题摘要' ? '' : text(v)
}
function photos(value: unknown): string[] {
  const v = parsed(value)
  if (Array.isArray(v)) return v.flatMap(photos)
  if (v && typeof v === 'object') {
    const row = v as Record<string, unknown>
    return [row.url, row.src, row.path].map(text).filter(Boolean).slice(0, 1)
  }
  return text(v) ? [text(v)] : []
}

export function followupDetailModel(source: FollowupSource, row: FollowupRecord) {
  const items = parsed(row.project_items)
  const projects = (Array.isArray(items) ? items : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
  const qty = Number(row.quantity)
  const item = text(row.item_name)
  const itemSummary = item && Number.isFinite(qty) && qty > 0 ? `${item} × ${qty}` : item
  const areas = unique([
    text(row.area),
    source === 'property_deep_cleaning' ? deepCleaningAreas(row) : '',
    ...projects.map(project => text(project.area)),
  ].join('、').split(/[、，,；;/]/).map(x => x.trim()))
  const original = source === 'property_daily_necessities' ? itemSummary
    : description(row.details)
      || (source === 'property_deep_cleaning' && !areas.includes(text(row.project_desc)) ? description(row.project_desc) : '')
      || text(row.category_detail)
  const projectNotes = projects.map(project => ({
    title: unique([text(project.area), text(project.name)]).join(' · '),
    detail: description(project.detail),
    note: description(project.note),
  })).filter(x => x.title || x.detail || x.note)
  const before = unique([...photos(row.photo_urls), ...photos(row.before_photo_urls), ...projects.flatMap(p => photos(p.before_photos))])
  const after = unique([...photos(row.completion_photo_urls), ...photos(row.repair_photo_urls), ...photos(row.after_photo_urls), ...projects.flatMap(p => photos(p.after_photos))])
  const recorded = new Set([...before, ...after])
  const otherPhotos = source === 'property_deep_cleaning' ? unique(photos(row.attachment_urls)).filter(ref => {
    const extension = ref.split(/[?#]/)[0].match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase()
    return !recorded.has(ref) && (!extension || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif', 'tif', 'tiff'].includes(extension))
  }) : []
  return {
    area: areas.join('、'), original, note: unique([description(row.notes), description(row.note), description(row.repair_notes)]).join('\n'),
    projectNotes, before, after, otherPhotos, photoCount: recorded.size + otherPhotos.length,
  }
}

export function followupPhotoUrl(reference: string, source: FollowupSource, row: FollowupRecord) {
  if (source === 'property_deep_cleaning') {
    const request = deepCleaningMediaRequest(reference, row)
    return request?.authenticated ? request.url : ''
  }
  // The namespace must reach the existing authorization gate unchanged.
  if (source === 'property_maintenance') return maintenanceFeedbackMediaProxyUrl(reference, row.id)
  if (/^r2:\/\//i.test(reference) && API_BASE) {
    return `${API_BASE}/cleaning-app/media/image?${new URLSearchParams({ key: reference })}`
  }
  return maintenanceFeedbackMediaProxyUrl(reference)
}

export async function loadFollowupPhoto(url: string, signal: AbortSignal) {
  if (!url) throw new Error('unsupported_photo_reference')
  const response = await fetch(url, { headers: authHeaders(), signal })
  if (!response.ok) throw new Error('protected_photo_unavailable')
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) throw new Error('invalid_photo_response')
  return URL.createObjectURL(blob)
}
