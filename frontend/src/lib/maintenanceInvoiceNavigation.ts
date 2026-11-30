export type MaintenanceListPosition = {
  page: number
  pageSize: number
  filterCode: string
  filterPropertyId?: string
  filterWorkNo: string
  filterSubmitter: string
  filterPayMethod?: string
  filterStatus?: string
  dates?: [string, string]
}
const prefix = 'mz_maintenance_invoice_return:'
const tokenPattern = /^[a-z0-9-]{8,60}$/i
const isoDate = /^\d{4}-\d{2}-\d{2}$/
type StorageSubset = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export function saveMaintenanceListPosition(storage: StorageSubset, token: string, position: MaintenanceListPosition) {
  if (!tokenPattern.test(token)) return
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => !!k && k.startsWith(prefix))
  for (const key of keys.slice(0, Math.max(0, keys.length - 15))) storage.removeItem(key)
  storage.setItem(prefix + token, JSON.stringify(position))
}

export function readMaintenanceListPosition(search: string, storage: Pick<Storage, 'getItem'>): MaintenanceListPosition | null {
  const params = new URLSearchParams(search)
  const token = params.get('list') || ''
  if (params.get('from') !== 'maintenance' || !tokenPattern.test(token)) return null
  try {
    const x = JSON.parse(storage.getItem(prefix + token) || 'null')
    if (!x || !Number.isSafeInteger(x.page) || x.page < 1 || ![10, 20, 50, 100].includes(x.pageSize)) return null
    const string = (v: unknown) => typeof v === 'string' ? v.slice(0, 200) : ''
    return {
      page: x.page, pageSize: x.pageSize,
      filterCode: string(x.filterCode), filterPropertyId: string(x.filterPropertyId) || undefined,
      filterWorkNo: string(x.filterWorkNo), filterSubmitter: string(x.filterSubmitter),
      filterPayMethod: string(x.filterPayMethod) || undefined, filterStatus: string(x.filterStatus) || undefined,
      dates: Array.isArray(x.dates) && x.dates.length === 2 && x.dates.every((v: unknown) => typeof v === 'string' && isoDate.test(v))
        ? [x.dates[0], x.dates[1]] : undefined,
    }
  } catch { return null }
}

export function maintenanceInvoiceQuery(search: string) {
  const input = new URLSearchParams(search)
  if (input.get('from') !== 'maintenance') return ''
  const output = new URLSearchParams({ from: 'maintenance' })
  const token = input.get('list') || ''
  if (tokenPattern.test(token)) output.set('list', token)
  return '?' + output.toString()
}
