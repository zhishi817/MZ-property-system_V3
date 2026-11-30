import { API_BASE, authHeaders } from './api'

function cleanReference(value: unknown) {
  if (value && typeof value === 'object') {
    const item = value as { url?: unknown; src?: unknown; path?: unknown }
    const ref = [item.url, item.src, item.path].find((entry) => typeof entry === 'string' && entry.trim())
    return typeof ref === 'string' ? ref.trim() : ''
  }
  return typeof value === 'string' ? value.trim() : ''
}

export function maintenancePhotoReferences(value: unknown) {
  if (Array.isArray(value)) return value.map(cleanReference).filter(Boolean)
  const text = cleanReference(value)
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.map(cleanReference).filter(Boolean) : [text]
  } catch {
    return [text]
  }
}

export function authenticatedMaintenancePhotoReferences(value: unknown) {
  return maintenancePhotoReferences(value).filter((reference) => Boolean(maintenanceFeedbackMediaProxyUrl(reference)))
}

export function maintenanceAfterPhotoReferences(record: { completion_photo_urls?: unknown; repair_photo_urls?: unknown } | null | undefined) {
  return Array.from(new Set([
    ...maintenancePhotoReferences(record?.completion_photo_urls),
    ...maintenancePhotoReferences(record?.repair_photo_urls),
  ]))
}

function privateFeedbackObjectKey(reference: string) {
  const direct = reference.replace(/^\/+/, '')
  if (/^(cleaning|mzapp|maintenance|deep-cleaning|deep-cleaning-upload|inventory)\//.test(direct)) return direct
  if (!/^https?:\/\//i.test(reference)) return ''
  try {
    const match = new URL(reference).pathname.match(/\/(cleaning|mzapp|maintenance|deep-cleaning|deep-cleaning-upload|inventory)\/.+$/)
    return match ? match[0].replace(/^\/+/, '') : ''
  } catch {
    return ''
  }
}

export function maintenanceFeedbackMediaProxyUrl(referenceValue: unknown, maintenanceRecordId?: string) {
  const reference = cleanReference(referenceValue)
  // The server must check the storage namespace before resolving a canonical
  // reference; sending only the object key would discard that binding. Other
  // features retain their existing canonical-reference transport.
  const key = maintenanceRecordId && /^r2:\/\/[a-z0-9][a-z0-9._-]{0,119}\/mzapp\/[^%?#\s\\]+$/i.test(reference)
    ? reference
    : privateFeedbackObjectKey(reference)
  if (!reference || !key || !API_BASE) return ''
  const params = new URLSearchParams({ key })
  if (maintenanceRecordId) params.set('maintenance_record_id', maintenanceRecordId)
  return `${API_BASE}/cleaning-app/media/image?${params.toString()}`
}

export async function loadMaintenanceFeedbackMedia(referenceValue: unknown, signal?: AbortSignal, maintenanceRecordId?: string) {
  const reference = cleanReference(referenceValue)
  const proxyUrl = maintenanceFeedbackMediaProxyUrl(reference, maintenanceRecordId)
  if (!proxyUrl) {
    if (/^r2:/i.test(reference)) throw new Error('maintenance_feedback_media_invalid_reference')
    return { src: reference, revoke: false }
  }
  const response = await fetch(proxyUrl, { headers: authHeaders(), signal })
  if (!response.ok) throw new Error(`maintenance_feedback_media_${response.status}`)
  return { src: URL.createObjectURL(await response.blob()), revoke: true }
}
