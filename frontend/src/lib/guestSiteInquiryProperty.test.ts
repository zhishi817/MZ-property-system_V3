import { describe, expect, it } from 'vitest'
import { getGuestSiteInquiryPropertyLabel } from './guestSite'

describe('guest-site inquiry property label', () => {
  const address = '883 Collins Street, Docklands'

  it('distinguishes different apartments sharing the same street address', () => {
    expect([
      getGuestSiteInquiryPropertyLabel({ property_id: 'first', property_code: '8832202', property_address: address }),
      getGuestSiteInquiryPropertyLabel({ property_id: 'second', property_code: '831402', property_address: address }),
    ]).toEqual([
      { primary: '8832202', secondary: address },
      { primary: '831402', secondary: address },
    ])
  })

  it('keeps an identifier visible when a property code is absent', () => {
    expect(getGuestSiteInquiryPropertyLabel({ property_id: 'test-id', property_code: ' ', property_address: address }))
      .toEqual({ primary: address, secondary: '房源 ID：test-id' })
    expect(getGuestSiteInquiryPropertyLabel({ property_id: 'test-id' }))
      .toEqual({ primary: 'test-id', secondary: '' })
  })

  it('shows a code without an address and labels an unlinked property honestly', () => {
    expect(getGuestSiteInquiryPropertyLabel({ property_id: 'test-id', property_code: ' A1202 ' }))
      .toEqual({ primary: 'A1202', secondary: '' })
    expect(getGuestSiteInquiryPropertyLabel({ property_id: '' }))
      .toEqual({ primary: '未关联房源', secondary: '' })
  })
})
