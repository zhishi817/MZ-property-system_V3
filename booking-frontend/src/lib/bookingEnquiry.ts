export type ContactTopic = 'booking' | 'property_management' | 'rent_while_selling' | 'staging' | 'other'

export type ContactPrefill = {
  topic: ContactTopic | ''
  message: string
}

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
  checkin,
  checkout,
  guests,
  subject = 'Request to book',
}: {
  property: string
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
