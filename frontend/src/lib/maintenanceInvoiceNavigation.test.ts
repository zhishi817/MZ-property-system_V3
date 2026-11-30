import { describe, expect, it } from 'vitest'
import { maintenanceInvoiceQuery, readMaintenanceListPosition, saveMaintenanceListPosition } from './maintenanceInvoiceNavigation'
function memory() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) || null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) }, key: (i: number) => [...map.keys()][i] || null, get length() { return map.size } }
}
describe('maintenance invoice return position', () => {
  it('restores the same filtered page, including after editing, with no search text in the URL', () => {
    const storage = memory()
    const position = { page: 4, pageSize: 20, filterCode: '', filterWorkNo: 'WO-4', filterSubmitter: 'tester', filterPropertyId: 'p1', filterStatus: 'closed', filterPayMethod: 'landlord_pay', dates: ['2026-11-01', '2026-11-30'] as [string,string] }
    saveMaintenanceListPosition(storage, 'return-token-1', position)
    const query = maintenanceInvoiceQuery('?from=maintenance&list=return-token-1')
    expect(maintenanceInvoiceQuery(query)).toBe(query)
    expect(query).not.toContain('tester')
    expect(readMaintenanceListPosition(query, storage)).toEqual(position)
    expect((position.page-1)*position.pageSize).toBe(60)
  })
  it('keeps different returns separate and ignores unknown or unsafe parameters', () => {
    const storage = memory()
    const snapshot = { page: 2, pageSize: 10, filterCode: '', filterWorkNo: '', filterSubmitter: '' }
    saveMaintenanceListPosition(storage, 'return-first', snapshot)
    saveMaintenanceListPosition(storage, 'return-second', { ...snapshot, page: 3 })
    expect(readMaintenanceListPosition('?from=maintenance&list=return-first', storage)?.page).toBe(2)
    expect(readMaintenanceListPosition('?from=maintenance&list=return-second', storage)?.page).toBe(3)
    expect(readMaintenanceListPosition('?from=maintenance&list=unknown-token', storage)).toBeNull()
    expect(maintenanceInvoiceQuery('?from=maintenance&list=//other.example&url=https://other.example')).toBe('?from=maintenance')
    expect(maintenanceInvoiceQuery('?from=finance&list=return-first')).toBe('')
  })
})
