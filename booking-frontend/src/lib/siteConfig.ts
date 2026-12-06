export const SITE_URL = 'https://www.mzproperty.com.au'

export const SITE_CONTACT = {
  email: 'info@mzproperty.com.au',
  phoneDisplay: '+61 434 782 499',
  phoneHref: 'tel:+61434782499',
  whatsappHref: 'https://wa.me/61434782499',
  address: '130 Gladstone St, South Melbourne VIC 3205',
} as const

export const SITE_MAP_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(SITE_CONTACT.address)}`

export function serializeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}
