const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

function source(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8')
}

const privacy = source('src/app/privacy/page.tsx')
const terms = source('src/app/terms/page.tsx')
const draft = source('src/app/editorial/LegalDrafts.tsx')
const editorial = source('src/app/editorial/EditorialPage.tsx')
const stayForm = source('src/app/contact/StayEnquiryForm.tsx')
const homeForm = source('src/app/home/ContactForm.tsx')
const contactForm = source('src/app/contact/ContactPage.tsx')
const propertyDetail = source('src/app/properties/[id]/PropertyDetailClient.tsx')
const footer = source('src/app/home/SiteFooter.tsx')

test('privacy policy covers Australian privacy handling and confirmed contact details', () => {
  for (const text of [
    'Privacy Act 1988 (Cth)',
    'Australian Privacy Principles',
    'Information we collect',
    'Overseas disclosure',
    'Storage and security',
    'Access and correction',
    'Marketing choices',
    'Cookies and analytics',
    'Office of the Australian Information Commissioner (OAIC)',
  ]) assert.ok(draft.includes(text), `missing privacy content: ${text}`)
  for (const page of [draft]) {
    assert.match(page, /SITE_CONTACT\.email/)
    assert.match(page, /SITE_CONTACT\.address/)
    assert.doesNotMatch(page, /info@mzproperty\.com\.au|130 Gladstone St/)
  }
})

test('accommodation terms contain the requested stay, cancellation and late-checkout rules', () => {
  for (const text of [
    'Standard check-in is from 3:00 pm and standard check-out is by 10:00 am.',
    'Smoking, pets, parties and events are not permitted',
    'id="cancellation"',
    'within 48 hours of booking',
    '7 or more days before check-in',
    'more than 3 days but fewer than 7 days before check-in, 50%',
    'within 3 days of check-in, no refund',
    'late check-out up to 11:30 am may be arranged in advance for $20',
    'unapproved late check-out is charged at $40 per hour',
    'laws of Victoria, Australia',
  ]) assert.ok(draft.includes(text), `missing terms content: ${text}`)
  assert.doesNotMatch(draft, /unless we expressly agree otherwise|unless different terms were clearly disclosed/)
})

test('all public enquiry forms show privacy notice and property cancellation links to the terms section', () => {
  for (const form of [homeForm, contactForm, stayForm]) {
    assert.match(form, /href="\/privacy">Privacy Policy/)
  }
  assert.match(propertyDetail, /bookingContactHref/)
  assert.match(propertyDetail, /href="\/terms#cancellation"/)
  assert.match(footer, /<EditorialLinks section="legal"/)
})

test('public legal pages read approved CMS content, never draft code, and anchor Terms links', () => {
  assert.match(privacy, /loadEditorialPage\('legal', 'privacy'\)/)
  assert.match(terms, /loadEditorialPage\('legal', 'terms'\)/)
  for (const page of [privacy, terms]) {
    assert.match(page, /EditorialArticle kind=/)
    assert.doesNotMatch(page, /LegalDrafts|No refund is payable|do not sell personal information/i)
  }
  assert.match(editorial, /Coming soon/)
  assert.match(editorial, /kind === 'terms' && !preview \? 'cancellation'/)
})
