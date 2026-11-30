import { describe, expect, it, vi } from 'vitest'
import { authenticatedMaintenancePhotoReferences, loadMaintenanceFeedbackMedia, maintenanceAfterPhotoReferences, maintenanceFeedbackMediaProxyUrl, maintenancePhotoReferences } from './maintenanceFeedbackMedia'

describe('maintenanceFeedbackMediaProxyUrl', () => {
  it('uses the authenticated proxy for a recorded cleaning object key', () => {
    expect(maintenanceFeedbackMediaProxyUrl('cleaning/feedback-before.jpg')).toContain('cleaning-app/media/image?key=cleaning%2Ffeedback-before.jpg')
  })

  it('extracts a private feedback key from a legacy R2 URL', () => {
    expect(maintenanceFeedbackMediaProxyUrl('https://media.example.test/private/mzapp/feedback-after.jpg')).toContain('key=mzapp%2Ffeedback-after.jpg')
  })

  it('uses the authenticated proxy for recorded maintenance keys and legacy URLs', () => {
    expect(maintenanceFeedbackMediaProxyUrl('maintenance/feedback-after.jpg')).toContain('key=maintenance%2Ffeedback-after.jpg')
    expect(maintenanceFeedbackMediaProxyUrl('https://media.example.test/private/maintenance/feedback-after.jpg')).toContain('key=maintenance%2Ffeedback-after.jpg')
  })

  it('uses the authenticated proxy for historical deep-cleaning keys and URLs', () => {
    expect(maintenanceFeedbackMediaProxyUrl('deep-cleaning/feedback-before.jpg')).toContain('key=deep-cleaning%2Ffeedback-before.jpg')
    expect(maintenanceFeedbackMediaProxyUrl('https://media.example.test/private/deep-cleaning-upload/feedback-after.jpg')).toContain('key=deep-cleaning-upload%2Ffeedback-after.jpg')
  })

  it('uses the authenticated proxy for daily-replacement inventory keys and legacy URLs', () => {
    expect(maintenanceFeedbackMediaProxyUrl('inventory/daily-after.jpg')).toContain('key=inventory%2Fdaily-after.jpg')
    expect(maintenanceFeedbackMediaProxyUrl('https://media.example.test/private/inventory/daily-before.jpg')).toContain('key=inventory%2Fdaily-before.jpg')
  })

  it('does not proxy public or malformed references', () => {
    expect(maintenanceFeedbackMediaProxyUrl('/uploads/maintenance.jpg')).toBe('')
    expect(maintenanceFeedbackMediaProxyUrl('')).toBe('')
  })

  it('fails closed by excluding photo references without an authenticated proxy path', () => {
    expect(authenticatedMaintenancePhotoReferences([
      'maintenance/feedback-after.jpg',
      'https://untrusted.example.test/maintenance.jpg',
      '/uploads/maintenance.jpg',
    ])).toEqual(['maintenance/feedback-after.jpg'])
  })

  it('includes executor completion photos before legacy repair photos in the web detail view', () => {
    expect(maintenanceAfterPhotoReferences({
      completion_photo_urls: '["mzapp/maintenance-completion.jpg"]',
      repair_photo_urls: ['mzapp/maintenance-completion.jpg', 'cleaning/legacy-repair.jpg'],
    })).toEqual(['mzapp/maintenance-completion.jpg', 'cleaning/legacy-repair.jpg'])
  })

  it('falls back to legacy repair photos when the canonical completion list is empty', () => {
    expect(maintenanceAfterPhotoReferences({
      completion_photo_urls: [],
      repair_photo_urls: ['maintenance/historical-after.jpg'],
    })).toEqual(['maintenance/historical-after.jpg'])
  })
})

describe('stored maintenance photo reads', () => {
  it('retains the entire private namespace reference for the authorized backend, never using it as an image URL', async () => {
    const canonical = 'r2://fixture-storage/mzapp/repair-after.jpg'
    const recorded = maintenanceAfterPhotoReferences({
      completion_photo_urls: JSON.stringify([canonical]),
      repair_photo_urls: ['cleaning/legacy-after.jpg'],
    })
    expect(recorded).toEqual([canonical, 'cleaning/legacy-after.jpg'])
    expect(maintenancePhotoReferences('[{"url":"cleaning/media/before.jpg"}]')).toEqual(['cleaning/media/before.jpg'])
    const fetchMock = vi.fn(async () => new Response(new Blob(['synthetic-photo'], { type: 'image/jpeg' })))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => 'fixture-token' })
    try {
      const photo = await loadMaintenanceFeedbackMedia(recorded[0], undefined, 'fixture-repair')
      expect(photo.src).toMatch(/^blob:/)
      expect(photo.revoke).toBe(true)
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/cleaning-app/media/image?key=r2%3A%2F%2Ffixture-storage%2Fmzapp%2Frepair-after.jpg&maintenance_record_id=fixture-repair'),
        expect.objectContaining({ headers: { Authorization: 'Bearer fixture-token' } }),
      )
      URL.revokeObjectURL(photo.src)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not fall back when the server rejects a foreign namespace or when a private reference is malformed', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      await expect(loadMaintenanceFeedbackMedia('r2://unknown-storage/mzapp/sample.jpg', undefined, 'fixture-repair')).rejects.toThrow('maintenance_feedback_media_403')
      await expect(loadMaintenanceFeedbackMedia('r2://fixture-storage/mzapp/sample.jpg?bad=1', undefined, 'fixture-repair')).rejects.toThrow('invalid_reference')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
