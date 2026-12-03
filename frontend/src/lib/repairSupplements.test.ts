import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadRepairSupplementPhoto, loadRepairSupplements, repairSupplementPhotoPath, repairSupplementTaskId, type RepairSupplementSource } from './repairSupplements'

const { headers } = vi.hoisted(() => ({ headers: vi.fn() }))
vi.mock('./api', () => ({ API_BASE: '/api', authHeaders: headers }))

const exact = 'property_maintenance:sample_a'
const deep = 'property_deep_cleaning:sample_a'
const key = 'mzapp/worker-issue-supplements/sample_a/sample_b.jpg'
const signal = new AbortController().signal
const fetchMock = vi.fn<[RequestInfo | URL, RequestInit?], Promise<Response>>()

beforeEach(() => {
  headers.mockReturnValue({ Authorization: 'Bearer synthetic-test-only' })
  fetchMock.mockReset().mockRejectedValue(new Error('Every network request is replaced in this test'))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('private original-record supplements', () => {
  it('binds canonical ids and only accepts the dedicated media keys', () => {
    expect(repairSupplementTaskId('property_maintenance', 'sample_a')).toBe(exact)
    expect(repairSupplementTaskId('property_deep_cleaning', 'sample_a')).toBe(deep)
    expect(repairSupplementTaskId('external_maintenance_orders' as RepairSupplementSource, 'sample_a')).toBe('')
    expect(repairSupplementTaskId('property_maintenance', 'a?/..')).toBe('')
    expect(repairSupplementPhotoPath(exact, key)).toBe('/cleaning-app/media/image?key=mzapp%2Fworker-issue-supplements%2Fsample_a%2Fsample_b.jpg&work_task_id=property_maintenance%3Asample_a&variant=thumbnail')
    for (const invalid of ['https://example.invalid/' + key, 'file:///tmp/x.jpg', '/'+key, 'mzapp/some-other/photo.jpg', 'mzapp/worker-issue-supplements/../a.jpg', key+'?raw=1']) {
      expect(repairSupplementPhotoPath(exact, invalid)).toBe('')
    }
    expect(repairSupplementPhotoPath('external_maintenance_orders:sample_a', key)).toBe('')
  })

  it('uses the existing bearer on the exact detail GET and projects only supplemental fields', async () => {
    const row = { id: 'row-a', created_at: '2026-11-23T00:00:00Z', note: 'example note', author_name: 'Example worker', photo_urls: [key], guest_phone: 'must-not-surface' }
    fetchMock.mockResolvedValueOnce(Response.json({ issue_supplements: [row] }))
    const result = await loadRepairSupplements(exact, signal)
    expect(result).toEqual([{ id: 'row-a', created_at: row.created_at, note: row.note, author_name: row.author_name, photo_urls: [key] }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/mzapp/work-tasks/property_maintenance%3Asample_a/repair-supplements', {
      headers: { Authorization: 'Bearer synthetic-test-only' }, signal, cache: 'no-store', redirect: 'error',
    })
  })

  it('distinguishes no supplements from errors and rejects a malformed media response', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ issue_supplements: [] }))
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ issue_supplements: [{ id: 'row', created_at: 'now', photo_urls: ['https://example.invalid/x.jpg'] }] }))
    await expect(loadRepairSupplements(deep, signal)).resolves.toEqual([])
    await expect(loadRepairSupplements(deep, signal)).rejects.toThrow('repair_supplements_unavailable')
    await expect(loadRepairSupplements(deep, signal)).rejects.toThrow('repair_supplements_invalid')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('requests raster bytes only and never falls back to another host or an unsigned URL', async () => {
    fetchMock.mockResolvedValueOnce(new Response('jpeg fixture', { headers: { 'content-type': 'image/jpeg' } }))
      .mockResolvedValueOnce(new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }))
    await expect(loadRepairSupplementPhoto(exact, key, signal)).resolves.toMatchObject({ type: 'image/jpeg' })
    await expect(loadRepairSupplementPhoto(exact, key, signal)).rejects.toThrow('repair_supplements_invalid_image')
    await expect(loadRepairSupplementPhoto(exact, 'https://example.invalid/x.jpg', signal)).rejects.toThrow('repair_supplements_unavailable')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/cleaning-app/media/image?'))).toBe(true)
  })

  it('does not even call the proxy if the authenticated session is missing', async () => {
    headers.mockReturnValue({})
    await expect(loadRepairSupplements(exact, signal)).rejects.toThrow()
    await expect(loadRepairSupplementPhoto(exact, key, signal)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
