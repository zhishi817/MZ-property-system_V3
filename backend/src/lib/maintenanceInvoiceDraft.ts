export const MAINTENANCE_ARCHIVE_METHOD = 'maintenance_owner_archive'
export const MAINTENANCE_ARCHIVE_NOTE = 'Paid. No further payment is required.'

export const MAINTENANCE_ARCHIVE_COMPANY_NAME = 'homixa service pty ltd'

export function maintenanceInvoiceCompletionDate(completedAt?: unknown): string | null {
  // property_maintenance.completed_at is a timestamptz. Never substitute now
  // or the scheduled date, including when an old work order has no completion.
  // dbAdapter preserves PostgreSQL's timestamptz string, e.g.
  // "2025-12-31 13:30:00+00", rather than returning a JS Date.
  const raw = typeof completedAt === 'string' ? completedAt.trim() : ''
  const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw)
  const normalized = raw.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')
  const stamp = completedAt instanceof Date ? completedAt : timestamp ? new Date(normalized) : null
  if (!stamp || !Number.isFinite(stamp.getTime())) return null
  return maintenanceInvoiceIssueDate(stamp)
}

export function maintenanceInvoiceIssueDate(stamp = new Date()) {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(stamp)
  const part = (type: string) => parts.find(p => p.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function maintenanceInvoiceServiceDateSnapshot(notes: unknown) {
  return /^Service date: (\d{4}-\d{2}-\d{2})(?:\r?\n|$)/.exec(String(notes || ''))?.[1] || null
}

export function maintenanceInvoiceServiceNotes(date: string | null, notes?: string) {
  // Persist the service date as a separate printed line in the existing
  // notes snapshot, without tying issued paperwork to a mutable work order.
  const userNotes = String(notes || '').split(/\r?\n/).filter(line => !/^\s*service date\s*:/i.test(line)).join('\n').trim()
  return [date ? `Service date: ${date}` : null, userNotes].filter(Boolean).join('\n') || null
}

const text = (v: unknown) => String(v ?? '').trim()
const money = (v: unknown) => v == null || v === '' ? 0 : Number(v)

export function maintenanceInvoiceAddress(property: { code?: unknown; address?: unknown }, separator = ' / ') {
  const code = text(property.code).replace(/\s+/g, ' ')
  const address = text(property.address).replace(/\s+/g, ' ')
  if (!code || !address) return code || address || null
  const leading = address.slice(0, code.length)
  if (leading.toLowerCase() === code.toLowerCase() &&
      (address.length === code.length || /^[\s,/#-]/.test(address.slice(code.length)))) {
    const remainder = address.slice(code.length)
    const afterComma = remainder.match(/^\s*,\s*(.+)$/)
    return separator !== ', ' && afterComma ? `${leading}${separator}${afterComma[1]}` : address
  }
  return `${code}${separator}${address}`
}

export function maintenanceInvoiceLine(row: Record<string, unknown>, propertyCode: string) {
  const base = money(row.maintenance_amount)
  const parts = row.has_parts === true && row.maintenance_amount_includes_parts !== true ? money(row.parts_amount) : 0
  if (![base, parts].every(n => Number.isFinite(n) && n >= 0)) throw new Error('维修金额不正确，请先核对工单')
  const amount = Math.round((base + parts) * 100) / 100
  if (amount <= 0) throw new Error('维修金额必须大于零')
  const explicitDescription = text(row.invoice_description_en)
  let description = explicitDescription
  if (!description) {
    const raw = row.details
    let items: unknown = raw
    if (typeof raw === 'string') {
      try { items = JSON.parse(raw) } catch { items = raw }
    }
    const details = Array.isArray(items)
      ? items.map(x => typeof x === 'string' ? x : text(x?.content || x?.description || x?.detail)).join(' ')
      : typeof items === 'string' ? items : ''
    const source = details.trim()
    const translated = /浴室.*漏水.*打胶|浴室.*密封.*漏水/.test(source) ? 'Resealed the bathroom to address a water leak'
      : /更换.*窗帘.*(?:链|拉绳)/.test(source) ? 'Replaced the blind cord or chain'
      : /疏通.*马桶|马桶.*疏通/.test(source) ? 'Cleared a blocked toilet'
      : /^[\x20-\x7E]{5,200}$/.test(source) ? source : ''
    description = translated || 'Maintenance service'
  }
  if (!explicitDescription && propertyCode) description += ' (' + propertyCode + ')'
  const gst_type = row.has_gst !== true ? 'GST_FREE' : row.maintenance_amount_includes_gst === true ? 'GST_INCLUDED_10' : 'GST_10'
  return { description, quantity: 1, unit_price: amount, gst_type } as const
}
