import type { PropertyFollowupSourceType } from './propertyFollowupPolicy'

type RecordValue = Record<string, unknown>
export type PropertyFollowupPreview = { area: string | null; summary: string | null; photo_count: number }

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : [] } catch { return [] }
  }
  return []
}

function compact(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

function notes(value: unknown): string {
  if (typeof value === 'string') {
    const raw = value.trim()
    if (/^[\[{"]/.test(raw)) {
      try { const parsed = JSON.parse(raw); if (parsed !== raw) return notes(parsed) } catch {}
    }
    return compact(raw) === '问题摘要' ? '' : compact(raw)
  }
  if (Array.isArray(value)) return unique(value.map(notes)).join('；')
  if (!value || typeof value !== 'object') return ''
  const row = value as RecordValue
  return [row.content, row.detail, row.summary, row.description, row.item, row.desc].map(compact).find(x => x && x !== '问题摘要') || ''
}

const knownAreas = new Set(['入户走廊', '走廊', '客厅', '厨房', '卧室', '阳台', '浴室', '卫生间', '洗衣房', '全屋', '其他'])
function unique(values: string[]) { return [...new Set(values.filter(Boolean))] }
function areaParts(value: unknown) { return unique(compact(value).split(/[、，,；;/]/).map(x => x.trim())) }
function onlyAreas(value: unknown) { const areas = areaParts(value); return areas.length > 0 && areas.every(x => knownAreas.has(x)) }

function mediaRefs(value: unknown): string[] {
  if (typeof value === 'string') {
    const s = value.trim()
    if (s.startsWith('[')) return list(s).flatMap(mediaRefs)
    return s ? [s] : []
  }
  if (Array.isArray(value)) return value.flatMap(mediaRefs)
  if (!value || typeof value !== 'object') return []
  const obj = value as RecordValue
  const ref = [obj.url, obj.src, obj.path].find(v => typeof v === 'string' && v.trim())
  return ref ? mediaRefs(ref) : []
}

export function propertyFollowupPreview(source: PropertyFollowupSourceType, record: RecordValue): PropertyFollowupPreview {
  const projects = list(record.project_items).filter((x): x is RecordValue => !!x && typeof x === 'object' && !Array.isArray(x))
  const positions = unique([
    ...areaParts(record.area),
    ...(source === 'property_deep_cleaning' && onlyAreas(record.category) ? areaParts(record.category) : []),
    ...projects.flatMap(item => areaParts(item.area)),
    ...(source === 'property_deep_cleaning' && onlyAreas(record.project_desc) ? areaParts(record.project_desc) : []),
  ])
  const isLocationOnly = (value: string) => onlyAreas(value) || positions.includes(value)
  const details = notes(record.details)
  const descriptions = unique(projects.map(item => {
    const name = compact(item.name)
    const detail = notes(item.detail)
    return detail && !isLocationOnly(detail) ? detail : name && !isLocationOnly(name) ? name : notes(item.note)
  }).filter(value => !isLocationOnly(value)))
  const quantity = Number(record.quantity)
  const summary = source === 'property_daily_necessities'
    ? [compact(record.item_name) || '日用品更换', ...(Number.isFinite(quantity) && quantity > 0 ? [`× ${quantity}`] : [])].join(' ')
    : descriptions.join('；')
      || (details && !isLocationOnly(details) ? details : '')
      || (source === 'property_deep_cleaning' && !isLocationOnly(compact(record.project_desc)) ? compact(record.project_desc) : '')
      || (source === 'property_maintenance' && !isLocationOnly(compact(record.category_detail)) ? compact(record.category_detail) : '')
      || notes(record.notes)
  const oldDeepPhotos = source === 'property_deep_cleaning' ? mediaRefs(record.attachment_urls).filter(ref => {
    const extension = ref.split(/[?#]/)[0].match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase()
    return !extension || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif', 'tif', 'tiff'].includes(extension)
  }) : []
  const photos = new Set([
    ...oldDeepPhotos,
    ...mediaRefs(record.photo_urls), ...mediaRefs(record.before_photo_urls), ...mediaRefs(record.after_photo_urls),
    ...mediaRefs(record.completion_photo_urls), ...mediaRefs(record.repair_photo_urls),
    ...projects.flatMap(item => [...mediaRefs(item.before_photos), ...mediaRefs(item.after_photos)]),
  ])
  return { area: positions.join('、').slice(0, 80) || null, summary: summary.slice(0, 160) || null, photo_count: photos.size }
}
