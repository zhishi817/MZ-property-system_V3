const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

function source(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8')
}

const config = source('next.config.js')
const layout = source('src/app/layout.tsx')
const robots = source('src/app/robots.ts')
const sitemap = source('src/app/sitemap.ts')
const home = source('src/app/page.tsx')
const property = source('src/app/properties/[id]/page.tsx')
const notFound = source('src/app/not-found.tsx')
const inquirySuccessLayout = source('src/app/inquiry-success/layout.tsx')

test('www metadata, robots and sitemap use one canonical origin', () => {
  assert.match(source('src/lib/siteConfig.ts'), /SITE_URL = 'https:\/\/www\.mzproperty\.com\.au'/)
  assert.match(layout, /metadataBase: new URL\(SITE_URL\)/)
  assert.match(layout, /openGraph:/)
  assert.match(layout, /twitter:/)
  assert.match(robots, /sitemap: `\$\{SITE_URL\}\/sitemap\.xml`/)
  assert.match(sitemap, /loadGuestSiteProperties\('en', false\)/)
  assert.match(sitemap, /loadBlogPage\(page\)/)
  assert.match(sitemap, /catch \{[\s\S]*return \[\]/)
  for (const route of ['/properties', '/our-story', '/owners', '/contact', '/blog', '/privacy', '/terms']) {
    assert.ok(sitemap.includes(`'${route}'`), `missing sitemap route ${route}`)
  }
})

test('legacy Wix paths are explicit 301 redirects to current routes', () => {
  for (const [from, to] of [
    ['/copy-of-properties/:slug*', '/properties'],
    ['/ourstory', '/our-story'],
    ['/contact-us', '/contact'],
    ['/listing-with-us', '/owners'],
    ['/terms-and-conditions', '/terms'],
    ['/privacy-policy', '/privacy'],
  ]) {
    assert.ok(config.includes(`{ source: '${from}', destination: '${to}', statusCode: 301 }`), `missing 301 redirect ${from} -> ${to}`)
  }
})

test('homepage and property routes publish structured data and missing properties use the real 404', () => {
  assert.match(home, /'@type': \['Organization', 'LodgingBusiness'\]/)
  assert.match(property, /export async function generateMetadata/)
  assert.match(property, /'@type': 'VacationRental'/)
  assert.match(property, /if \(!initialProperty\) notFound\(\)/)
  assert.match(property, /alternates: \{ canonical: url \}/)
  assert.match(property, /openGraph:/)
  assert.match(property, /twitter:/)
  assert.match(notFound, /<EditorialShell>/)
  assert.match(notFound, /href="\/properties"/)
  assert.match(notFound, /href="\/contact"/)
})

test('transactional enquiry success is excluded from search indexes', () => {
  assert.match(inquirySuccessLayout, /robots: \{ index: false, follow: false \}/)
  assert.doesNotMatch(sitemap, /'\/inquiry-success'/)
})
