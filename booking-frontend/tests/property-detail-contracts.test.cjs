const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const clientPath = path.resolve(__dirname, '../src/app/properties/[id]/PropertyDetailClient.tsx')
const pagePath = path.resolve(__dirname, '../src/app/properties/[id]/page.tsx')
const placeholderPath = path.resolve(__dirname, '../src/app/property-details/page.tsx')
const availabilityRoutePath = path.resolve(__dirname, '../src/app/property-detail-data/[id]/route.ts')
const previewPagePath = path.resolve(__dirname, '../src/app/property-preview/page.tsx')
const previewClientPath = path.resolve(__dirname, '../src/app/property-preview/PropertyPreviewClient.tsx')
const client = fs.readFileSync(clientPath, 'utf8')
const page = fs.readFileSync(pagePath, 'utf8')
const placeholder = fs.readFileSync(placeholderPath, 'utf8')
const availabilityRoute = fs.readFileSync(availabilityRoutePath, 'utf8')
const previewPage = fs.readFileSync(previewPagePath, 'utf8')
const previewClient = fs.readFileSync(previewClientPath, 'utf8')
const guestTestimonials = fs.readFileSync(path.resolve(__dirname, '../src/lib/guestTestimonials.ts'), 'utf8')

test('property detail never creates a booking or collects payment', () => {
  assert.doesNotMatch(client, /Request Booking|Submit request|postJSON[^\n]+(?:bookings|payments)/)
  assert.doesNotMatch(client, /postJSON|\/public\/guest-site\/inquiries/)
  assert.match(client, /Selecting dates does not make a reservation/)
  assert.match(client, /Selecting dates does not create a booking/)
  assert.match(client, /Availability and all requests need confirmation/)
})

test('property detail preserves listing filters in its return link', () => {
  assert.match(client, /listingBackParams/)
  assert.match(client, /\['area', 'checkin', 'checkout', 'guests', 'bedrooms', 'type'\]/)
  assert.match(client, /href=\{listingBackHref\}/)
})

test('guest controls avoid native menus and public location uses only the fuzzy region label', () => {
  assert.match(client, /function GuestStepper/)
  assert.doesNotMatch(client, /<select[^>]*Guests|property\?\.location_note|property\.location_note|property\?\.address|property\.address/)
  assert.match(client, /const mapRegion = String\(property\?\.public_region_label/)
  assert.match(client, /<ApproximateAreaMap region=\{mapRegion\}/)
  assert.match(client, /MAP_AREA_RADIUS_METRES = 500/)
  assert.match(client, /does not claim the property is inside the circle/)
  assert.match(client, /tile\.openstreetmap\.org/)
  assert.doesNotMatch(client, /geocod|location_note/)
})

test('unconfigured public data remains guest-friendly instead of being invented', () => {
  assert.match(client, /Featured guest testimonials from MZ Property stays/)
  assert.match(client, /Review our accommodation terms for the cancellation and refund policy/)
  assert.match(client, /href="\/terms#cancellation"/)
  assert.doesNotMatch(client, /not configured in the public listing data|No policy inferred/)
  assert.doesNotMatch(client, /Live PMS price|Not connected/)
})

test('current Chinese source labels have deterministic English display mappings', () => {
  for (const pair of [
    ['一房一卫', 'One-bedroom, one-bathroom apartment'],
    ['两房一卫', 'Two-bedroom, one-bathroom apartment'],
    ['整套房源', 'Entire apartment'],
    ['自行入住', 'Self check-in'],
    ['自助入住', 'Self check-in'],
    ['免费停车', 'Free parking'],
    ['游泳池', 'Swimming pool'],
    ['健身房', 'Gym'],
    ['桑拿房', 'Sauna'],
    ['禁止带宠物', 'No pets'],
    ['禁止吸烟', 'No smoking'],
    ['支持长住咨询', 'Long-stay enquiries welcome'],
  ]) {
    assert.match(client, new RegExp(`${pair[0]}: '${pair[1]}'`))
  }
  assert.match(client, /Contact our team for more details about this Melbourne stay/)
  assert.doesNotMatch(client, /pending English publication/)
  assert.match(client, /hasAdditionalDetails/)
  assert.match(client, /Contact our team to confirm any additional details/)
  assert.doesNotMatch(client, /\{property\.type \|\| 'Property overview'\}/)
  assert.match(client, /property\?\.booking_highlights/)
  assert.match(client, /overviewTags\.join/)
  assert.match(client, /const overviewTags = featureTags/)
  assert.doesNotMatch(client, /overviewTags = \[\.\.\.featureTags, \.\.\.bookingHighlights\]/)
  assert.match(client, /<h3>Booking notes<\/h3>/)
})

test('confirmed amenity DTO is grouped and booking rules remain request-only', () => {
  assert.match(client, /property\?\.amenity_items/)
  assert.match(client, /amenityGroups/)
  assert.match(client, /What this place offers/)
  assert.match(client, /id="before-arrival"/)
  assert.match(client, /Standard check-in and check-out times/)
  assert.match(client, /Early check-in/)
  assert.match(client, /No fee · Advance request/)
  assert.doesNotMatch(client, /From 11:30AM/)
  assert.match(client, /Late check-out/)
  assert.match(client, /Until 11:30AM · A\$20/)
  assert.match(client, /Luggage drop-off/)
  assert.doesNotMatch(client, /Payment timing|nothing is charged here/)
  assert.match(client, /Confirmed luggage drop-off does not mean the property is ready for check-in/)
  assert.match(client, /Frequently asked questions/)
  assert.match(client, /Can I check in early\?/)
  assert.match(client, /Can I check out late\?/)
  assert.match(client, /Can I drop off my luggage before check-in\?/)
  assert.match(client, /<h4>\{STAY_SERVICE_QUESTIONS\[service\.key\] \|\| service\.title\}<\/h4>/)
  assert.match(client, /data-faq-kind="stay-service"/)
  assert.doesNotMatch(client, /<h4>\{service\.title\}<\/h4>/)
  assert.doesNotMatch(client, /Ask before you arrive|Optional stay requests/)
  assert.doesNotMatch(client, /Request confirmed|Payment successful|charged automatically/)
})

test('effective stay policy drives services and the shared preview allowlist', () => {
  assert.match(client, /property\?\.stay_services/)
  assert.match(client, /publicStayServices/)
  assert.match(client, /stayServices\.map\(\(service\)/)
  assert.match(client, /Optional stay-request information has not been published for this property/)
  assert.match(client, /Array\.isArray\(value\) \? value : LEGACY_STAY_SERVICES/)
  assert.match(previewClient, /stay_services: stayServices\(raw\.stay_services\)/)
  assert.match(previewClient, /cancellation_policy: String\(raw\.cancellation_policy/)
  assert.match(previewClient, /STAY_SERVICE_KEYS/)
  assert.doesNotMatch(previewClient, /address:|location_note:|notes:/)
})

test('public pricing shows only a parsed optional starting price', () => {
  assert.match(client, /startingPriceDisplay\(property\?\.price_label\)/)
  assert.match(client, /startingPrice \? <p className=\{styles\.startingPrice\}/)
  assert.match(client, /startingPrice \? <small>\{startingPrice\}<\/small> : null/)
  assert.doesNotMatch(client, /Price confirmed by the team|Nightly rate|\{priceLabel \|\|/)
})

test('confirmed standard arrival times are displayed without mutating property data', () => {
  assert.match(client, /formatListingTime\(String\(property\?\.checkin_time \|\| ''\)\) \|\| '3PM'/)
  assert.match(client, /formatListingTime\(String\(property\?\.checkout_time \|\| ''\)\) \|\| '10AM'/)
  assert.doesNotMatch(client, /3:00 PM|10:00 AM|11:30 AM/)
})

test('amenities use semantic line icons instead of generic text glyphs', () => {
  assert.match(client, /function AmenityIcon/)
  for (const icon of ['kettle', 'toaster', 'microwave', 'oven', 'dishwasher', 'coffee-pod', 'pan', 'cutlery', 'plate', 'glass', 'utensils', 'knife', 'cutting-board', 'washing-machine', 'dryer', 'drying-rack', 'detergent', 'baby-cot', 'high-chair']) {
    assert.match(client, new RegExp(`['"]?${icon.replace('-', '\\-')}['"]?:`), `missing semantic ${icon} icon`)
  }
  assert.match(client, /data-amenity-summary/)
  assert.match(client, /data-amenity-expanded/)
  assert.match(client, /DESKTOP_AMENITY_SUMMARY_LIMIT/)
  assert.match(client, /MOBILE_AMENITY_SUMMARY_LIMIT/)
  assert.doesNotMatch(client, /amenityGroupHiddenDesktop|amenityGroupHiddenMobile/)
  assert.doesNotMatch(client, /return '[⌁❄◉◌◇⌑≈]'/)
})

test('dynamic route reads only the requested public property, returns 404 when absent and loads public contact config', () => {
  assert.match(page, /cache\(\(id: string\) => loadGuestSiteProperty\(id, 'en'\)\)/)
  assert.match(page, /loadProperty\(params\.id\)/)
  assert.match(page, /if \(!initialProperty\) notFound\(\)/)
  assert.match(page, /loadGuestSiteConfig\('en'\)/)
  assert.doesNotMatch(page, /loadGuestSiteProperties/)
})

test('date checks use a validated same-origin read-only availability route', () => {
  assert.match(client, /\/property-detail-data\//)
  assert.match(availabilityRoute, /export async function GET/)
  assert.doesNotMatch(availabilityRoute, /POST|PUT|PATCH|DELETE/)
  assert.match(availabilityRoute, /checkout <= checkin/)
})

test('admin draft preview reuses the detail renderer without a public draft fetch or persistent token', () => {
  assert.match(previewPage, /PropertyPreviewClient/)
  assert.match(previewClient, /<PropertyDetailClient[^>]+previewMode/)
  assert.match(previewClient, /event\.origin !== adminOrigin \|\| event\.source !== window\.parent/)
  assert.match(previewClient, /event\.data\?\.nonce !== nonce/)
  assert.match(previewClient, /window\.parent\.postMessage/)
  assert.match(previewClient, /is_published: false/)
  assert.match(previewClient, /No unpublished property content is stored or fetched by this route/)
  assert.doesNotMatch(`${previewPage}\n${previewClient}`, /loadGuestSiteProperty|loadGuestSiteConfig|localStorage|sessionStorage/)
  assert.match(client, /if \(previewMode\) \{ setAvailability\(null\); setAvailabilityPending\(false\); return \}/)
})

test('legacy no-id property route redirects to the public collection', () => {
  assert.match(placeholder, /homepageSearchFromQuery\(searchParams\)/)
  assert.match(placeholder, /homepageSearchQuery/)
  assert.match(placeholder, /permanentRedirect\(`\/properties\?\$\{/)
  assert.doesNotMatch(placeholder, /coming soon|placeholder/i)
})

test('guest booking requests preserve stay context through the shared contact form', () => {
  assert.match(client, /const canRequest = !previewMode/)
  assert.match(client, /availability\?\.available !== false/)
  assert.match(client, /bookingContactHref\(\{ property: displayTitle, propertyId, checkin: form\.checkin, checkout: form\.checkout, guests: form\.guests \}\)/)
  assert.match(client, /Request to book/)
  assert.match(client, /subject: 'Property enquiry'/)
  assert.doesNotMatch(client, /dialog === 'enquiry'|data-stay-enquiry|guest_email|guest_phone/)
})

test('default guest count and fallback house rules remain explicit', () => {
  assert.match(client, /: '2'/)
  for (const rule of ['No smoking', 'No pets', 'No parties or events', 'Check-in from', 'Check-out by']) assert.ok(client.includes(rule), rule)
  assert.match(client, /configuredHouseRules\.length \? configuredHouseRules/)
  assert.match(client, /configuredHouseRules\.length \? houseRules\.slice\(0, 2\) : houseRules/)
})

test('property reviews reuse typed featured testimonials until property-specific reviews are supplied', () => {
  assert.match(guestTestimonials, /export type GuestTestimonial/)
  assert.match(client, /propertyReviews\?: readonly GuestTestimonial\[\]/)
  assert.match(client, /FEATURED_GUEST_TESTIMONIALS/)
  assert.match(client, /showingFeaturedReviews \? FEATURED_GUEST_TESTIMONIALS : propertyReviews/)
  assert.match(client, /Guest reviews/)
  assert.doesNotMatch(client, /Not available yet|No property-specific review data is connected|Property reviews will appear here/)
})

test('contact stay links distinguish two listings sharing a public title', async () => {
  const { bookingContactHref, bookingSelectionFromQuery, contactPrefillFromQuery, validateBookingStay, melbourneBookingDate } = await import('../src/lib/bookingEnquiry.ts')
  const queryOf = (url) => Object.fromEntries(new URL(url, 'https://example.test').searchParams)
  const details = { property: 'Docklands Waterfront Apt', checkin: '2027-01-03', checkout: '2027-01-08', guests: '2' }
  const resolve = (propertyId) => bookingSelectionFromQuery(queryOf(bookingContactHref({ ...details, propertyId })))
  assert.deepEqual(resolve('listing-a'), { propertyId: 'listing-a', checkin: details.checkin, checkout: details.checkout, guests: '2' })
  assert.equal(resolve('listing-b').propertyId, 'listing-b')
  const help = queryOf(bookingContactHref({ ...details, subject: 'Property enquiry' }))
  assert.equal(bookingSelectionFromQuery(help), null)
  assert.equal(contactPrefillFromQuery(help).topic, 'booking')
  assert.equal(bookingSelectionFromQuery({ property_id: ['listing-a', 'listing-b'] }).propertyId, '')
  assert.equal(bookingSelectionFromQuery({ property_id: '../x' }).propertyId, '')
  assert.equal(validateBookingStay('2027-02-30', '2027-03-04', '2027-01-01'), false)
  assert.equal(validateBookingStay('2027-01-03', '2027-01-03', '2027-01-01'), false)
  assert.equal(validateBookingStay('2027-01-01', '2027-01-03', '2027-01-02'), false)
  assert.equal(validateBookingStay(details.checkin, details.checkout, '2027-01-02'), true)
  assert.equal(melbourneBookingDate(new Date('2026-11-30T13:05:00.000Z')), '2026-12-01')
})

test('booking submissions resolve the listing server-side and use the dedicated stay inbox', () => {
  const source = (relative) => fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8')
  const contact = source('src/app/contact/page.tsx')
  const generic = source('src/app/contact/ContactPage.tsx')
  const form = source('src/app/contact/StayEnquiryForm.tsx')
  assert.match(contact, /await loadGuestSiteProperty\(selection\.propertyId\)/)
  assert.match(contact, /listing\.id !== selection\.propertyId/)
  assert.match(contact, /invalidBooking/)
  assert.match(form, /postJSON[^\n]+\('\/public\/guest-site\/inquiries'/)
  assert.match(form, /property_id: booking\.propertyId,[\s\S]*checkin,[\s\S]*checkout,[\s\S]*guest_count: guestCount/)
  assert.match(form, /selected_dates_unavailable/)
  assert.doesNotMatch(form, /contact-messages/)
  assert.match(generic, /postJSON[^\n]+\('\/public\/guest-site\/contact-messages'/)
})
