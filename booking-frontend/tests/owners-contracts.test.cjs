const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const read = (relativePath) => fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8')
const owners = read('src/app/owners/page.tsx')
const ownersCss = read('src/app/owners/owners.module.css')
const contactForm = read('src/app/home/ContactForm.tsx')
const navigation = read('src/app/home/siteNavigation.ts')
const footer = read('src/app/home/SiteFooter.tsx')

test('owners page publishes the requested services, process, areas and confirmed site facts', () => {
  for (const service of ['Full management', 'Cleaning and quality inspections', 'Pricing', 'Guest communication', 'Maintenance coordination', 'Financial reporting']) assert.match(owners, new RegExp(service))
  for (const section of ['How it works', 'Service areas', 'Melbourne CBD', 'Southbank', 'Docklands', 'South Melbourne', 'St Kilda']) assert.match(owners, new RegExp(section))
  assert.match(owners, /Since 2018/)
  assert.match(owners, /120\+ homes/)
  assert.match(owners, /DEFAULT_HOMEPAGE_CONTENT\.storyIntro/)
  assert.match(owners, /canonical: `\$\{SITE_URL\}\/owners`/)
  assert.match(owners, /siteName: 'MZ Property'/)
  assert.match(owners, /twitter: \{/)
  assert.match(owners, /images: \['\/homepage\/brand-source\.png'\]/)
  assert.match(ownersCss, /@media \(max-width: 56\.25rem\)/)
  assert.match(ownersCss, /var\(--color-primary-dark\)/)
  assert.match(ownersCss, /var\(--color-sand\)/)
  assert.doesNotMatch(ownersCss, /var\(--burnt\)|var\(--sage\)/)
})

test('owners page reuses the durable enquiry component with management preselected', () => {
  assert.match(owners, /<ContactForm initialTopic="property_management" \/>/)
  assert.match(contactForm, /initialTopic\?: EnquiryTopic/)
  assert.match(contactForm, /\/public\/guest-site\/contact-messages/)
  assert.doesNotMatch(owners, /postJSON|fetch\(|\/public\/guest-site\//)
})

test('shared navigation and footer expose List your property on desktop and mobile', () => {
  assert.match(navigation, /\['\/owners', 'List your property'\]/)
  assert.match(footer, /href="\/owners">List your property/)
})
