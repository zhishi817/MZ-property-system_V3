export type ContactTopic = 'booking' | 'property_management' | 'rent_while_selling' | 'staging' | 'other'

export type ContactPrefill = {
  topic: ContactTopic | ''
  message: string
}

export type BookingSelection = { propertyId: string; checkin: string; checkout: string; guests: string }
export type PublishedBookingSelection = BookingSelection & { title: string; capacity: number }

type QueryValue = string | string[] | undefined

function queryText(value: QueryValue, maxLength: number) {
  const first = Array.isArray(value) ? value[0] : value
  return String(first || '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function isoDate(value: QueryValue) {
  const date = queryText(value, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
}

function guestCount(value: QueryValue) {
  const guests = Number(queryText(value, 3))
  return Number.isInteger(guests) && guests >= 1 && guests <= 50 ? String(guests) : '2'
}

export function bookingContactHref({
  property,
  propertyId,
  checkin,
  checkout,
  guests,
  subject = 'Request to book',
}: {
  property: string
  propertyId?: string
  checkin?: string
  checkout?: string
  guests?: string
  subject?: string
}) {
  const params = new URLSearchParams()
  const safeProperty = queryText(property, 220)
  const safeCheckin = isoDate(checkin)
  const safeCheckout = isoDate(checkout)
  if (safeProperty) params.set('property', safeProperty)
  if (propertyId) params.set('property_id', propertyId)
  if (safeCheckin) params.set('checkin', safeCheckin)
  if (safeCheckout) params.set('checkout', safeCheckout)
  params.set('guests', guestCount(guests))
  params.set('subject', queryText(subject, 120) || 'Request to book')
  params.set('topic', 'booking')
  return `/contact?${params.toString()}`
}

export function contactPrefillFromQuery(query: Record<string, QueryValue> | undefined): ContactPrefill {
  const source = query || {}
  const property = queryText(source.property, 220)
  const checkin = isoDate(source.checkin || source['check-in'])
  const checkout = isoDate(source.checkout || source['check-out'])
  const guests = queryText(source.guests, 3) ? guestCount(source.guests) : ''
  const subject = queryText(source.subject, 120)
  const requestedTopic = queryText(source.topic, 40)
  const allowedTopics = new Set<ContactTopic>(['booking', 'property_management', 'rent_while_selling', 'staging', 'other'])
  const topic = allowedTopics.has(requestedTopic as ContactTopic)
    ? requestedTopic as ContactTopic
    : property || checkin || checkout || guests || subject
      ? 'booking'
      : ''
  const lines = [
    subject ? `Enquiry subject: ${subject}` : '',
    property ? `Property: ${property}` : '',
    checkin ? `Check-in: ${checkin}` : '',
    checkout ? `Check-out: ${checkout}` : '',
    guests ? `Guests: ${guests}` : '',
  ].filter(Boolean)
  return { topic, message: lines.join('\n').slice(0, 1500) }
}

// General enquiries do not have property_id. An invalid/stale booking link must
// not silently become a general contact message or select a property by title.
export function bookingSelectionFromQuery(query: Record<string, QueryValue> | undefined): BookingSelection | null {
  if (!query || !Object.prototype.hasOwnProperty.call(query, 'property_id')) return null
  const value = query.property_id
  const rawId = typeof value === 'string' ? value : ''
  const propertyId = /^[a-zA-Z0-9_-]{1,80}$/.test(rawId) ? rawId : ''
  return { propertyId, checkin: isoDate(query.checkin), checkout: isoDate(query.checkout), guests: guestCount(query.guests) }
}

export function isBookingDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00.000Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

// ISO string sorting is valid only after checking both are real calendar dates.
export function validateBookingStay(checkin: string, checkout: string, today: string) {
  return isBookingDate(checkin) && isBookingDate(checkout) && checkin >= today && checkout > checkin
}

export function melbourneBookingDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
