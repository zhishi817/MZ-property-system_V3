import { API_BASE, authHeaders } from './api'

export type RepairSupplementSource = 'property_maintenance' | 'property_deep_cleaning'
export type RepairSupplement = { id: string; note: string | null; author_name: string | null; created_at: string; photo_urls: string[] }

const objectKey = /^mzapp\/worker-issue-supplements\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?:\.[A-Za-z0-9]+)?$/
const validSource = (source: string) => source === 'property_maintenance' || source === 'property_deep_cleaning'

export function repairSupplementTaskId(source: RepairSupplementSource, recordId: string) {
  return validSource(source) && /^[a-z0-9_-]{1,150}$/i.test(recordId) ? `${source}:${recordId}` : ''
}

export function repairSupplementPhotoPath(taskId: string, key: string) {
  if (!/^(property_maintenance|property_deep_cleaning):[a-z0-9_-]{1,150}$/i.test(taskId) || !objectKey.test(key)) return ''
  return '/cleaning-app/media/image?' + new URLSearchParams({ key, work_task_id: taskId, variant: 'thumbnail' }).toString()
}

async function privateGet(path: string, signal: AbortSignal) {
  const headers = authHeaders()
  if (!path || !API_BASE || !headers.Authorization) throw new Error('repair_supplements_unavailable')
  const response = await fetch(`${API_BASE}${path}`, { headers, signal, cache: 'no-store', redirect: 'error' })
  if (!response.ok) throw new Error('repair_supplements_unavailable')
  return response
}

export async function loadRepairSupplements(taskId: string, signal: AbortSignal): Promise<RepairSupplement[]> {
  if (!/^(property_maintenance|property_deep_cleaning):[a-z0-9_-]{1,150}$/i.test(taskId)) throw new Error('repair_supplements_invalid')
  const response = await privateGet(`/mzapp/work-tasks/${encodeURIComponent(taskId)}/repair-supplements`, signal)
  const data = await response.json()
  if (!Array.isArray(data?.issue_supplements)) throw new Error('repair_supplements_invalid')
  return data.issue_supplements.map((row: unknown) => {
    const entry = row as Partial<RepairSupplement> | null
    if (!entry || typeof entry.id !== 'string' || !entry.id || typeof entry.created_at !== 'string'
      || (entry.author_name != null && typeof entry.author_name !== 'string')
      || (entry.note != null && typeof entry.note !== 'string') || !Array.isArray(entry.photo_urls)) {
      throw new Error('repair_supplements_invalid')
    }
    const photos = entry.photo_urls
    if (photos.some(key => typeof key !== 'string' || !repairSupplementPhotoPath(taskId, key))) throw new Error('repair_supplements_invalid')
    return { id: entry.id, created_at: entry.created_at, author_name: entry.author_name ?? null, note: entry.note ?? null, photo_urls: [...new Set(photos)] }
  })
}

export async function loadRepairSupplementPhoto(taskId: string, key: string, signal: AbortSignal): Promise<Blob> {
  const response = await privateGet(repairSupplementPhotoPath(taskId, key), signal)
  const blob = await response.blob()
  if (!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(blob.type)) throw new Error('repair_supplements_invalid_image')
  return blob
}
