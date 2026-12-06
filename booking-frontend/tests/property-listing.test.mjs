import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_PROPERTY_LISTING_FILTERS,
  propertyDetailHref,
  propertyListingDateErrors,
  propertyListingFiltersFromSearchParams,
  propertyListingFiltersToSearchParams,
  propertyMatchesListingFilters,
  sanitizeGuestSiteProperties,
} from '../src/lib/propertyListing.ts'
import { bookingContactHref, contactPrefillFromQuery } from '../src/lib/bookingEnquiry.ts'
import { publicPropertyTitle, startingPriceDisplay } from '../src/lib/publicPropertyPresentation.ts'

function property(overrides = {}) {
  return {
    id: 'fixture',
    type: 'Apartment',
    capacity: 4,
    public_capacity_override: null,
    public_region_label: 'Docklands',
    hero_title: 'Fixture stay',
    short_description: 'Public description',
    long_description: '',
    hero_image_url: '/homepage/property-docklands.avif',
    gallery_urls: [],
    feature_tags: [],
    amenities: [],
    house_rules: [],
    sort_order: 1,
    is_published: true,
    bedroom_count: 2,
    bathroom_count: 1,
    bed_count: 2,
    ...overrides,
  }
}

test('public listing sanitizer excludes unpublished and archived rows and drops private fields', () => {
  const result = sanitizeGuestSiteProperties([
    property({ id: 'published', address: 'Private exact address', notes: 'Private note' }),
    property({ id: 'draft', is_published: false }),
    property({ id: 'archived', archived: true }),
  ])
  assert.equal(result.length, 1)
  assert.equal(result[0].id, 'published')
  assert.equal('address' in result[0], false)
  assert.equal('notes' in result[0], false)
  assert.equal('location_note' in result[0], false)
})

test('public listing titles remove bare internal unit numbers for display only', () => {
  assert.equal(publicPropertyTitle('Waterfront 1BR Docklands Apt #6 Free Parking'), 'Waterfront 1BR Docklands Apt Free Parking')
  assert.equal(publicPropertyTitle('Waterfront Apartment #6'), 'Waterfront Apartment')
  assert.equal(publicPropertyTitle('Waterfront 1BR Docklands Apt with FreeParking#2'), 'Waterfront 1BR Docklands Apt with Free Parking')
  assert.equal(publicPropertyTitle("Melbourne's #1 family stay"), "Melbourne's #1 family stay")
  assert.equal(publicPropertyTitle('Apartment #12/34 Collins Street'), 'Apartment #12/34 Collins Street')
})

test('default listing filters retain every published property', () => {
  assert.equal(DEFAULT_PROPERTY_LISTING_FILTERS.guests, '2')
  assert.equal(propertyListingFiltersFromSearchParams(new URLSearchParams()).guests, '2')
  assert.equal(propertyMatchesListingFilters(property({ capacity: 1 }), DEFAULT_PROPERTY_LISTING_FILTERS), false)
  assert.equal(propertyMatchesListingFilters(property({ capacity: 2 }), DEFAULT_PROPERTY_LISTING_FILTERS), true)
  assert.equal(propertyMatchesListingFilters(property({ bedroom_count: 0, type: 'House' }), DEFAULT_PROPERTY_LISTING_FILTERS), true)
})

test('starting price display accepts confirmed numeric labels and hides empty or stale legacy copy', () => {
  assert.equal(startingPriceDisplay('A$128'), 'From $128 / night')
  assert.equal(startingPriceDisplay('A$1280'), 'From $1,280 / night')
  assert.equal(startingPriceDisplay('1000'), 'From $1,000 / night')
  assert.equal(startingPriceDisplay('From $1,250.50 per night'), 'From $1,250.5 / night')
  assert.equal(startingPriceDisplay('2-night minimum from A$128'), '')
  assert.equal(startingPriceDisplay('A$128 per week'), '')
  assert.equal(startingPriceDisplay('A$0.50'), '')
  assert.equal(startingPriceDisplay('A$128（非实时，仅旧资料）'), '')
  assert.equal(startingPriceDisplay('Contact our team'), '')
})

test('booking contact links preserve stay context and contact prefill reads the supported query', () => {
  const href = bookingContactHref({
    property: 'Waterfront Apartment',
    checkin: '2027-01-10',
    checkout: '2027-01-14',
    guests: '3',
    subject: 'Check availability',
  })
  const params = new URL(href, 'https://www.mzproperty.com.au').searchParams
  assert.equal(params.get('property'), 'Waterfront Apartment')
  assert.equal(params.get('checkin'), '2027-01-10')
  assert.equal(params.get('checkout'), '2027-01-14')
  assert.equal(params.get('guests'), '3')
  assert.equal(params.get('subject'), 'Check availability')
  assert.equal(params.get('topic'), 'booking')
  assert.deepEqual(contactPrefillFromQuery(Object.fromEntries(params)), {
    topic: 'booking',
    message: 'Enquiry subject: Check availability\nProperty: Waterfront Apartment\nCheck-in: 2027-01-10\nCheck-out: 2027-01-14\nGuests: 3',
  })
})

test('combined filters enforce public area, capacity, bedroom and type rules', () => {
  const filters = {
    ...DEFAULT_PROPERTY_LISTING_FILTERS,
    area: 'docklands',
    guests: '4',
    bedrooms: '2',
    type: 'apartment',
  }
  assert.equal(propertyMatchesListingFilters(property({ capacity: 4 }), filters), true)
  assert.equal(propertyMatchesListingFilters(property({ capacity: 3 }), filters), false)
  assert.equal(propertyMatchesListingFilters(property({ bedroom_count: 1 }), filters), false)
  assert.equal(propertyMatchesListingFilters(property({ type: 'House' }), filters), false)
  assert.equal(propertyMatchesListingFilters(property({ public_region_label: 'St Kilda' }), filters), false)
})

test('Studio and conservative public type aliases are supported without changing stored data', () => {
  assert.equal(propertyMatchesListingFilters(
    property({ bedroom_count: 0, type: 'Unit' }),
    { ...DEFAULT_PROPERTY_LISTING_FILTERS, bedrooms: 'studio', type: 'apartment' },
  ), true)
  assert.equal(propertyMatchesListingFilters(
    property({ bedroom_count: 3, type: 'Townhouse' }),
    { ...DEFAULT_PROPERTY_LISTING_FILTERS, bedrooms: '3', type: 'house' },
  ), true)
})

test('URL filters round-trip and detail links preserve the listing return state', () => {
  const source = new URLSearchParams({
    area: 'Docklands',
    checkin: '2026-12-10',
    checkout: '2026-12-14',
    guests: '4',
    bedrooms: '2',
    type: 'apartment',
  })
  const filters = propertyListingFiltersFromSearchParams(source)
  assert.equal(propertyListingFiltersToSearchParams(filters).toString(), source.toString())
  const href = propertyDetailHref('property/id', filters)
  assert.match(href, /^\/properties\/property%2Fid\?/)
  const detailParams = new URL(href, 'http://example.test').searchParams
  for (const key of source.keys()) assert.equal(detailParams.get(key), source.get(key))
})

test('date validation is explicit and never claims availability', () => {
  assert.deepEqual(propertyListingDateErrors(
    { ...DEFAULT_PROPERTY_LISTING_FILTERS, checkin: '2026-12-10', checkout: '' },
    '2026-10-07',
  ), { checkout: 'Choose a check-out date.' })
  assert.deepEqual(propertyListingDateErrors(
    { ...DEFAULT_PROPERTY_LISTING_FILTERS, checkin: '2026-12-10', checkout: '2026-12-09' },
    '2026-10-07',
  ), { checkout: 'Check-out must be after check-in.' })
})
