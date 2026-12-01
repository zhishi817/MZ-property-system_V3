import { describe, expect, it, vi } from 'vitest'
import { followupDetailErrorText, followupDetailModel, followupPhotoUrl, followupSource, formatFollowupSubmittedAt, loadFollowupPhoto } from './propertyFollowupDetail'

describe('property follow-up details', () => {
  it('formats original submission time in Melbourne in both daylight and standard time', () => {
    expect(formatFollowupSubmittedAt('2026-11-15T23:11:17.417Z')).toBe('2026-11-16 10:11')
    expect(formatFollowupSubmittedAt('2026-07-15T23:11:17.417Z')).toBe('2026-07-16 09:11')
    expect(formatFollowupSubmittedAt(null)).toBeNull()
    expect(formatFollowupSubmittedAt('invalid')).toBeNull()
  })

  it('distinguishes a confirmed missing daily record from missing routes and other failures', () => {
    const source = 'property_daily_necessities'
    expect(followupDetailErrorText({ status: 404, code: 'daily_necessity_not_found' }, source)).toContain('已不存在')
    expect(followupDetailErrorText({ status: 404 }, source)).toContain('暂时')
    expect(followupDetailErrorText({ status: 500 }, source)).toContain('暂时')
    expect(followupDetailErrorText({ status: 403 }, source)).toContain('权限')
  })

  it('keeps two issues in the same bathroom separate and combines only that record’s photos', () => {
    const base = { id: 'deep-fixture-a', project_desc: '浴室', category: '浴室' }
    const first = followupDetailModel('property_deep_cleaning', {
      ...base, details: '原报深清说明',
      project_items: JSON.stringify([{ area: '浴室', name: '淋浴玻璃', detail: '玻璃下方水垢', note: '重点处理下沿',
        before_photos: ['deep-cleaning/first.jpg'], after_photos: ['deep-cleaning/after.jpg'] }]),
      photo_urls: ['deep-cleaning/first.jpg'],
      repair_photo_urls: ['deep-cleaning/after.jpg'],
      attachment_urls: ['deep-cleaning/first.jpg', 'deep-cleaning/other.jpg', 'deep-cleaning/notes.pdf'],
    })
    const second = followupDetailModel('property_deep_cleaning', {
      ...base, id: 'deep-fixture-b', details: '清洁洗手台', photo_urls: ['deep-cleaning/sink.jpg'],
    })
    expect(first).toMatchObject({ area: '浴室', original: '原报深清说明', photoCount: 3, before: ['deep-cleaning/first.jpg'], after: ['deep-cleaning/after.jpg'], otherPhotos: ['deep-cleaning/other.jpg'] })
    expect(first.projectNotes).toEqual([{ title: '浴室 · 淋浴玻璃', detail: '玻璃下方水垢', note: '重点处理下沿' }])
    expect(second).toMatchObject({ original: '清洁洗手台', before: ['deep-cleaning/sink.jpg'], photoCount: 1 })
    expect(followupDetailModel('property_deep_cleaning', base)).toMatchObject({ area: '浴室', original: '', photoCount: 0 })
  })

  it('supports maintenance legacy and canonical after photos and daily quantity, note and photos', () => {
    const privateRef = 'r2://fixture/mzapp/repair.jpg'
    expect(followupDetailModel('property_maintenance', {
      id: 'repair-fixture', details: '[{"content":"窗帘拉绳卡住"}]', completion_photo_urls: [privateRef],
      repair_photo_urls: [privateRef, 'maintenance/old.jpg'], repair_notes: '检查轨道',
    })).toMatchObject({ original: '窗帘拉绳卡住', after: [privateRef, 'maintenance/old.jpg'], note: '检查轨道', photoCount: 2 })
    expect(followupDetailModel('property_daily_necessities', { id: 'supply-fixture', item_name: '纸巾', quantity: 2, note: '请补到客厅', before_photo_urls: ['inventory/old.jpg'] }))
      .toMatchObject({ original: '纸巾 × 2', note: '请补到客厅', before: ['inventory/old.jpg'], after: [] })
    expect(followupSource('orders')).toBeNull()
  })

  it('uses only authenticated photo reads and preserves deep-cleaning and R2 context', async () => {
    expect(followupPhotoUrl('r2://fixture/mzapp/photo.jpg', 'property_maintenance', { id: 'repair-a' })).toContain('key=r2%3A%2F%2Ffixture%2Fmzapp')
    expect(followupPhotoUrl('deep-cleaning/old.jpg', 'property_deep_cleaning', { id: 'deep-a' })).toContain('deep_record_id=deep-a')
    expect(followupPhotoUrl('r2://fixture/mzapp/photo.jpg', 'property_deep_cleaning', { id: 'deep-a', media_access_work_task_id: 'work-a' })).toContain('work_task_id=work-a')
    expect(followupPhotoUrl('https://unknown.example/image.jpg', 'property_deep_cleaning', { id: 'deep-a' })).toBe('')
    expect(followupPhotoUrl('https://unknown.example/image.jpg', 'property_daily_necessities', { id: 'supply-fixture' })).toBe('')
    const fetchMock = vi.fn(async () => new Response('', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      await expect(loadFollowupPhoto('/api/cleaning-app/media/image?key=cleaning%2Ffixture.jpg', new AbortController().signal)).rejects.toThrow('protected_photo_unavailable')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally { vi.unstubAllGlobals() }
  })
})
