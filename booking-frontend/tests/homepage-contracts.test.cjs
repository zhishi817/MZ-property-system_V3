const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

function loadTypeScriptModule(relativePath, replacements = {}) {
  const filename = path.resolve(__dirname, '..', relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
  const module = { exports: {} }
  const localRequire = (request) => Object.prototype.hasOwnProperty.call(replacements, request) ? replacements[request] : require(request)
  Function('module', 'exports', 'require', 'process', output)(module, module.exports, localRequire, process)
  return module.exports
}

const siteConfig = loadTypeScriptModule('src/lib/siteConfig.ts')
const propertyPresentation = loadTypeScriptModule('src/lib/publicPropertyPresentation.ts')
const homepage = loadTypeScriptModule('src/lib/homepage.ts', {
  './siteConfig': siteConfig,
  './publicPropertyPresentation': propertyPresentation,
})
const carousel = loadTypeScriptModule('src/lib/carouselMath.ts')
const homePageClient = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomePage.tsx'), 'utf8')
const testimonialCarousel = fs.readFileSync(path.resolve(__dirname, '../src/app/home/TestimonialCarousel.tsx'), 'utf8')
const guestTestimonials = fs.readFileSync(path.resolve(__dirname, '../src/lib/guestTestimonials.ts'), 'utf8')
const guestTestimonialData = loadTypeScriptModule('src/lib/guestTestimonials.ts')
const chatDemo = fs.readFileSync(path.resolve(__dirname, '../src/app/home/ChatDemo.tsx'), 'utf8')
const homepageServer = loadTypeScriptModule('src/lib/homepageServer.ts', {
  './homepage': homepage,
  './serverApi': {
    loadGuestSiteConfig: async () => { throw new Error('unexpected live config read') },
    loadGuestSiteProperties: async () => { throw new Error('unexpected live property read') },
  },
})

test('homepage property feed exposes only explicitly published public fields', () => {
  const rows = homepage.sanitizeHomepagePropertyFeed({ properties: [
    {
      id: 'stay-1',
      is_published: true,
      hero_title: 'City stay',
      public_region_label: 'Melbourne CBD',
      hero_image_url: 'https://images.example/stay.jpg',
      bedroom_count: 2,
      bathroom_count: 1,
      internal_owner_note: 'must never escape',
      nightly_cost: 999,
    },
    { id: 'draft', is_published: false, hero_title: 'Draft listing' },
  ] })
  assert.equal(rows.length, 1)
  assert.deepEqual(Object.keys(rows[0]).sort(), ['bathrooms', 'bedrooms', 'detailHref', 'id', 'imageUrl', 'region', 'title'])
  assert.equal(rows[0].detailHref, '/properties/stay-1')
  assert.equal('internal_owner_note' in rows[0], false)
})

test('homepage property feed respects published sort order and distinguishes ready from empty', () => {
  const payload = [
    { id: 'third', is_published: true, sort_order: 30, hero_title: 'Third' },
    { id: 'draft', is_published: false, sort_order: 0, hero_title: 'Draft' },
    { id: 'first', is_published: true, sort_order: 10, hero_title: 'First' },
    { id: 'second', is_published: true, sort_order: 20, hero_title: 'Second' },
    { id: 'fourth', is_published: true, sort_order: 40, hero_title: 'Fourth' },
  ]
  assert.deepEqual(homepage.homepagePropertyFeedFromPayload(payload).properties.map((property) => property.id), ['first', 'second', 'third'])
  assert.deepEqual(homepage.homepagePropertyFeedFromPayload([]), { status: 'empty', properties: [] })
})

test('manual homepage picks override general sort without exposing the rank as card data', () => {
  const payload = [
    { id: 'rank-two', is_published: true, homepage_feature_rank: 2, sort_order: 4, hero_title: 'Second selected stay' },
    { id: 'normal-first', is_published: true, sort_order: 1, hero_title: 'Normal order only' },
    { id: 'rank-one', is_published: true, homepage_feature_rank: 1, sort_order: 55, hero_title: 'First selected stay' },
    { id: 'never-published', is_published: false, homepage_feature_rank: 1, sort_order: 0, hero_title: 'Private draft' },
  ]
  const properties = homepage.homepagePropertyFeedFromPayload(payload).properties
  assert.deepEqual(properties.map(({ id }) => id), ['rank-one', 'rank-two'])
  assert(properties.every((property) => !('homepage_feature_rank' in property)))
})

test('the homepage can display all six manually ranked properties', () => {
  const six = Array.from({ length: 6 }, (_, index) => ({
    id: `stay-${6 - index}`, hero_title: `Stay ${6 - index}`, is_published: true, homepage_feature_rank: 6 - index,
  }))
  assert.deepEqual(homepage.sanitizeHomepagePropertyFeed(six).map(({ id }) => id), ['stay-1', 'stay-2', 'stay-3', 'stay-4', 'stay-5', 'stay-6'])
  assert.equal(homepage.sanitizeHomepagePropertyFeed(six.map(({ homepage_feature_rank, ...row }) => row)).length, 3)
  assert.equal(homepage.sanitizeHomepagePropertyFeed([{ ...six[0], is_new_listing: true }])[0].isNewListing, true)
})

test('homepage CMS mapping preserves approved Mission/address fallbacks and uses valid configured fields', () => {
  const configured = homepage.homepageContentFromPayload({
    banner_title: 'Configured homepage title',
    banner_subtitle: 'Configured homepage subtitle',
    hero_background_urls: ['/uploads/hero-one.jpg', 'javascript:alert(1)', 'https://images.example/hero-two.jpg'],
    brand_story: 'Configured public brand story.',
    contact_email: 'HELLO@EXAMPLE.COM',
    contact_phone: '+61 400 000 000',
    contact_whatsapp: '+61 411 111 111',
    contact_address: '130 Example St, Melbourne VIC',
  })
  assert.equal(configured.status, 'ready')
  assert.equal(configured.content.heroTitle, 'Configured homepage title')
  assert.deepEqual(configured.content.heroImages, ['/uploads/hero-one.jpg', 'https://images.example/hero-two.jpg'])
  assert.equal(configured.content.contactEmail, 'info@mzproperty.com.au')
  assert.equal(configured.content.contactPhone, '+61 434 782 499')
  assert.equal(configured.content.contactWhatsapp, 'https://wa.me/61434782499')
  assert.equal(configured.content.contactAddress, '130 Gladstone St, South Melbourne VIC 3205')
  assert.equal(configured.content.missionOwner, homepage.DEFAULT_HOMEPAGE_CONTENT.missionOwner)
  assert.equal(configured.content.missionGuest, homepage.DEFAULT_HOMEPAGE_CONTENT.missionGuest)

  const legacy = homepage.homepageContentFromPayload({
    banner_title: '安心入住墨尔本',
    banner_subtitle: '精选短租房源，适合商务出行、家庭入住和长期停留。',
    brand_story: 'MZ Property 提供真实房源、清晰沟通和本地化服务，让客人在预订前就知道自己会住进什么样的空间。',
    contact_address: '87 Gladstone St, South Melbourne, VIC 3205',
  })
  assert.equal(legacy.status, 'fallback')
  assert.deepEqual(legacy.content, homepage.DEFAULT_HOMEPAGE_CONTENT)
  assert.equal(homepage.homepageContentFromPayload(null, 'error').status, 'error')
})

test('homepage server adapters expose success, empty, failure and safe fallback contracts', async () => {
  const success = await homepageServer.loadHomepagePropertyFeed({
    loadProperties: async () => [{ id: 'stay-1', is_published: true, sort_order: 1, hero_title: 'Published stay' }],
  })
  assert.equal(success.status, 'ready')
  assert.equal(success.properties[0].id, 'stay-1')
  assert.equal((await homepageServer.loadHomepagePropertyFeed({ loadProperties: async () => [] })).status, 'empty')
  assert.equal((await homepageServer.loadHomepagePropertyFeed({ loadProperties: async () => { throw new Error('offline') } })).status, 'error')

  const content = await homepageServer.loadHomepageContent({ loadConfig: async () => ({ banner_title: 'CMS title' }) })
  assert.equal(content.status, 'ready')
  assert.equal(content.content.heroTitle, 'CMS title')
  const fallback = await homepageServer.loadHomepageContent({ loadConfig: async () => { throw new Error('offline') } })
  assert.equal(fallback.status, 'error')
  assert.equal(fallback.content.heroTitle, homepage.DEFAULT_HOMEPAGE_CONTENT.heroTitle)
})

test('homepage contact validation and normalization keep backend limits aligned', () => {
  assert.deepEqual(homepage.validateHomepageContact({ firstName: '', lastName: '', email: 'bad', message: '' }), {
    firstName: 'Enter your first name.',
    lastName: 'Enter your last name.',
    email: 'Enter a valid email address.',
    message: 'Tell us how we can help.',
  })
  assert.deepEqual(homepage.normalizeHomepageContact({
    firstName: ' Ada ', lastName: ' Lovelace ', email: ' ADA@EXAMPLE.COM ', message: ' Hello ',
  }), {
    firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', message: 'Hello',
  })
})

test('homepage search uses Melbourne calendar dates and rejects invalid stay ranges', () => {
  assert.equal(homepage.melbourneTodayISO(new Date('2026-01-01T13:30:00.000Z')), '2026-01-02')
  assert.equal(homepage.addIsoCalendarDays('2026-02-28', 1), '2026-03-01')
  assert.equal(homepage.addIsoCalendarDays('2026-12-31', 1), '2027-01-01')
  assert.equal(homepage.formatHomepageStayDate('2026-10-14'), '14 Oct 2026')
  assert.equal(homepage.formatHomepageStayDate(''), 'Select date')
  assert.deepEqual(homepage.validateHomepageSearch({
    area: 'docklands', checkin: '2026-10-02', checkout: '2026-10-02', guests: '9',
  }, '2026-10-01'), {
    checkout: 'Check-out must be after check-in.',
    guests: 'Choose between 1 and 8 guests.',
  })
  assert.deepEqual(homepage.validateHomepageSearch({
    area: 'all-melbourne', checkin: '2026-09-30', checkout: '2026-10-02', guests: '2',
  }, '2026-10-01'), {
    checkin: 'Check-in cannot be before today in Melbourne.',
  })
})

test('years in business changes only at the Melbourne October anniversary month', () => {
  assert.equal(homepage.mzYearsInBusiness(new Date('2026-09-15T02:00:00.000Z')), 7)
  assert.equal(homepage.mzYearsInBusiness(new Date('2026-10-01T00:00:00.000Z')), 8)
  assert.equal(homepage.mzYearsInBusiness(new Date('2027-01-01T00:00:00.000Z')), 8)
  assert.equal(homepage.mzYearsInBusiness(new Date('2027-09-30T13:30:00.000Z')), 8)
  assert.equal(homepage.mzYearsInBusiness(new Date('2027-09-30T14:30:00.000Z')), 9)
})

test('homepage restores the four approved Our Records figures and guest satisfaction wording', () => {
  assert.match(homePageClient, /value: initialYearsInBusiness[\s\S]*Years in[\s\S]*Business/)
  assert.match(homePageClient, /value: 121[\s\S]*Properties managed[\s\S]*to date/)
  assert.match(homePageClient, /value: 15800, suffix: '\+'[\s\S]*Reviews on[\s\S]*Airbnb/)
  assert.match(homePageClient, /value: 4\.8, suffix: '\/5'[\s\S]*Platform[\s\S]*Rating/)
  assert.match(homePageClient, /Exceptional Guest Satisfaction/)
  assert.match(homePageClient, /More than 15,800 guest reviews across our managed stays\./)
  assert.match(homePageClient, /Melbourne-based experience supporting property owners and guests since 2018\./)
  assert.doesNotMatch(homePageClient, /cumulative property total currently uses|pending business confirmation/i)
})

test('homepage cards remove bare internal unit numbers without changing the stored title', () => {
  const [property] = homepage.sanitizeHomepagePropertyFeed([{
    id: 'docklands-stay',
    is_published: true,
    hero_title: 'Waterfront 1BR Docklands Apt #6 Free Parking',
  }])
  assert.equal(property.title, 'Waterfront 1BR Docklands Apt Free Parking')
})

test('homepage search query normalization preserves only supported placeholder fields', () => {
  const normalized = homepage.homepageSearchFromQuery({
    area: 'unknown-area', checkin: ['2026-10-05', 'ignored'], checkout: '2026-10-08', guests: '3', unexpected: 'secret',
  })
  assert.deepEqual(normalized, { area: 'all-melbourne', checkin: '2026-10-05', checkout: '2026-10-08', guests: '3' })
  assert.equal(homepage.homepageSearchQuery(normalized), 'area=all-melbourne&checkin=2026-10-05&checkout=2026-10-08&guests=3')
})

test('testimonial swipe accepts a short fast flick and rebounds a short slow drag', () => {
  const fast = carousel.decideTestimonialSwipe({ deltaX: -25, deltaY: 1, velocityX: -0.19, viewportWidth: 390, horizontalLocked: true })
  assert.equal(fast.commit, true)
  assert.equal(fast.direction, 1)
  const slow = carousel.decideTestimonialSwipe({ deltaX: -25, deltaY: 1, velocityX: -0.08, viewportWidth: 390, horizontalLocked: true })
  assert.equal(slow.commit, false)
  const vertical = carousel.decideTestimonialSwipe({ deltaX: -70, deltaY: 120, velocityX: -0.8, viewportWidth: 390, horizontalLocked: false })
  assert.equal(vertical.commit, false)
})

test('guest testimonials preserve the published Ben copy and five-star labels', () => {
  assert.match(testimonialCarousel, /FEATURED_GUEST_TESTIMONIALS/)
  assert.match(testimonialCarousel, /Guest reviews/)
  assert.deepEqual(guestTestimonialData.FEATURED_GUEST_TESTIMONIALS.map(({ author, rating }) => ({ author, rating })), [
    { author: 'Jacinda', rating: 5 },
    { author: 'Justin', rating: 5 },
    { author: 'Ben', rating: 5 },
  ])
  assert.equal(
    guestTestimonialData.FEATURED_GUEST_TESTIMONIALS.find(({ author }) => author === 'Ben').body,
    'We stayed at 3 Airbnbs while in Melbourne and this was the best by far. Close to multiple tram stops, excellent accommodation with wonderful views — super responsive host and very good amenities in the house.',
  )
  assert.match(testimonialCarousel, /aria-label=\{`\$\{testimonial\.rating\} out of 5 stars`\}/)
  assert.match(testimonialCarousel, /\/homepage\/icon-star\.svg/)
  assert.match(guestTestimonials, /rating:\s*5/g)
})

test('homepage restores the non-live chat preview after the contact form', () => {
  assert.match(homePageClient, /import ChatDemo from ['"]\.\/ChatDemo['"]/)
  assert.ok(homePageClient.indexOf('<ChatDemo />') > homePageClient.indexOf('<ContactForm />'))
  assert.match(chatDemo, /Let&apos;s Chat!/)
  assert.match(chatDemo, /We&apos;d love to help\./)
  assert.match(chatDemo, /not connected to a live support service/)
  assert.match(chatDemo, /Please use the contact form/)
  assert.match(chatDemo, /Return to the form/)
  assert.match(chatDemo, /dialog\.showModal\(\)/)
  assert.doesNotMatch(chatDemo, /href=|fetch\(|postJSON/)
})

test('contact form keeps a stable submission id and only clears after durable success', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/app/home/ContactForm.tsx'), 'utf8')
  assert.match(source, /submissionIdRef\.current \|\| window\.crypto\.randomUUID\(\)/)
  assert.match(source, /if \(!response\?\.ok \|\| !response\.id\) throw/)
  assert.ok(source.indexOf('setValues(EMPTY_FORM)') > source.indexOf('if (!response?.ok || !response.id)'))
  assert.match(source, /Your details are still in the form, so you can try again/)
  assert.ok(source.indexOf("field('firstName'") < source.indexOf("field('lastName'"))
  assert.ok(source.indexOf("field('lastName'") < source.indexOf("field('email'"))
  assert.ok(source.indexOf("field('email'") < source.indexOf('<EnquiryTopics'))
  assert.ok(source.indexOf('<EnquiryTopics') < source.lastIndexOf('contact-message'))
  const catchBlock = source.match(/catch \{([\s\S]*?)\n\s*\} finally/)
  assert.ok(catchBlock, 'contact form should have an explicit failure branch')
  assert.doesNotMatch(catchBlock[1], /setValues\(EMPTY_FORM\)/)
})

test('homepage branding uses the original and reverse logos, a square favicon and the current footer address', () => {
  const layoutSource = fs.readFileSync(path.resolve(__dirname, '../src/app/layout.tsx'), 'utf8')
  const homeSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomePage.tsx'), 'utf8')
  const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.tsx'), 'utf8')
  const footerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/SiteFooter.tsx'), 'utf8')
  const homepageSource = fs.readFileSync(path.resolve(__dirname, '../src/lib/homepage.ts'), 'utf8')
  const stylesSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/home.module.css'), 'utf8')
  assert.match(layoutSource, /\/homepage\/mz-mark-v2\.svg\?v=20261017-1/)
  assert.doesNotMatch(layoutSource, /icons:\s*\{\s*icon:\s*['"]\/homepage\/brand-source\.png/)
  assert.match(headerSource, /const logoSrc = overHero && !open \? '\/mz-logo-reverse\.png' : '\/mz-logo\.png'/)
  assert.match(headerSource, /<img src=\{logoSrc\} alt="MZ Property" \/>/)
  assert.ok(fs.existsSync(path.resolve(__dirname, '../public/mz-logo-reverse.png')))
  const headerStyles = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.module.css'), 'utf8')
  assert.doesNotMatch(headerStyles, /\.brand img\s*\{[^}]*filter:/s)
  assert.doesNotMatch(headerStyles, /data-over-hero="true"[^}]*\.brand img/)
  assert.match(footerSource, /src="\/mz-logo\.png"/)
  assert.match(homeSource, /<SiteFooter content=\{content\}/)
  const siteConfigSource = fs.readFileSync(path.resolve(__dirname, '../src/lib/siteConfig.ts'), 'utf8')
  assert.match(footerSource, /SITE_CONTACT\.address/)
  assert.match(siteConfigSource, /130 Gladstone St, South Melbourne VIC 3205/)
  assert.match(siteConfigSource, /tel:\+61434782499/)
  assert.match(siteConfigSource, /https:\/\/wa\.me\/61434782499/)
  assert.doesNotMatch(homepageSource, /contactAddress:\s*['"]87 Gladstone St, South Melbourne/)
  assert.match(stylesSource, /footerBrand img\{[^}]*filter:var\(--filter-on-dark\)/)
})

test('Classic Burgundy homepage controls keep the shared action, type and form contracts', () => {
  const globalStyles = fs.readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8')
  const homeStyles = fs.readFileSync(path.resolve(__dirname, '../src/app/home/home.module.css'), 'utf8')
  const showcaseSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/PropertyShowcase.tsx'), 'utf8')

  assert.match(globalStyles, /\.ds-button\s*\{[\s\S]*?padding:\s*0 var\(--control-padding-x\)/)
  assert.match(globalStyles, /\.ds-button\s*\{[\s\S]*?font-size:\s*var\(--text-body\)/)
  assert.doesNotMatch(homeStyles, /\.availabilitySubmit\{[^}]*padding/)
  assert.match(homeStyles, /\.contactForm input,\.contactForm textarea\{[^}]*border:1px solid var\(--color-muted\)/)
  assert.doesNotMatch(homeStyles, /\.formRow\{grid-template-columns:1fr\}/)
  assert.doesNotMatch(homeStyles, /font-size:(?:1\.1875rem|1\.25rem|clamp\(2rem)/)
  assert.match(showcaseSource, /<span>Contact our team<\/span><img src="\/homepage\/icon-arrow-right\.svg" alt="" \/>/)
})

test('Our Story is a real shared-navigation route with approved factual copy', () => {
  const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.tsx'), 'utf8')
  const navigationSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/siteNavigation.ts'), 'utf8')
  const footerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/SiteFooter.tsx'), 'utf8')
  const homeSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomePage.tsx'), 'utf8')
  const storySource = fs.readFileSync(path.resolve(__dirname, '../src/app/our-story/OurStoryPage.tsx'), 'utf8')
  const storyStyles = fs.readFileSync(path.resolve(__dirname, '../src/app/our-story/ourStory.module.css'), 'utf8')
  const storyDefaults = fs.readFileSync(path.resolve(__dirname, '../src/app/our-story/story-defaults.json'), 'utf8')
  const backendDefaults = fs.readFileSync(path.resolve(__dirname, '../../backend/src/lib/story-defaults.json'), 'utf8')
  assert.deepEqual(JSON.parse(storyDefaults), JSON.parse(backendDefaults))
  const propertySource = fs.readFileSync(path.resolve(__dirname, '../src/app/properties/[id]/PropertyDetailClient.tsx'), 'utf8')

  for (const source of [navigationSource, footerSource]) assert.match(source, /['"]\/our-story['"]/)
  assert.match(navigationSource, /['"]\/properties['"]/)
  assert.match(navigationSource, /All Properties/)
  assert.match(navigationSource, /['"]\/#testimonials['"]/)
  assert.match(navigationSource, /['"]\/contact['"]/)
  assert.match(headerSource, /SITE_NAV_ITEMS/)
  assert.match(propertySource, /<HomeHeader \/>/)
  assert.match(propertySource, /<SiteFooter /)
  assert.match(storyStyles, /\.page main h2/)
  assert.doesNotMatch(storyStyles, /\.page h2/)
  assert.match(homeSource, /href="\/our-story">Read our story/)
  assert.match(storyDefaults, /In 2018, after selling his fish and chip shop in Melbourne/)
  assert.match(storyDefaults, /Built one property/)
  assert.doesNotMatch(storyDefaults, /Built one home/)
  assert.match(storyDefaults, /approximately 120 properties/)
  assert.match(storyDefaults, /every three months/)
  assert.match(storyDefaults, /no single review or process can guarantee a particular result/)
  assert.doesNotMatch(storyDefaults, /These are the working practices described by our team/)
  assert.equal((storySource.match(/<StoryImage/g) || []).length, 4)
  assert.doesNotMatch(storySource, /PhotoPlaceholder|Real photo needed/)
  for (const asset of ['beginning-apartment.jpg', 'growth-balcony.jpg', 'care-preparation.jpg', 'attention-to-detail.jpg']) assert.match(storyDefaults, new RegExp(asset.replace('.', '\\.')))
})

test('Contact is a real shared-navigation route using the durable enquiry boundary', () => {
  const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.tsx'), 'utf8')
  const navigationSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/siteNavigation.ts'), 'utf8')
  const footerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/SiteFooter.tsx'), 'utf8')
  const propertySource = fs.readFileSync(path.resolve(__dirname, '../src/app/properties/[id]/PropertyDetailClient.tsx'), 'utf8')
  const homepageSource = fs.readFileSync(path.resolve(__dirname, '../src/lib/homepage.ts'), 'utf8')
  const routeSource = fs.readFileSync(path.resolve(__dirname, '../src/app/contact/page.tsx'), 'utf8')
  const pageSource = fs.readFileSync(path.resolve(__dirname, '../src/app/contact/ContactPage.tsx'), 'utf8')

  for (const source of [navigationSource, footerSource]) assert.match(source, /['"]\/contact['"]/)
  assert.match(headerSource, /SITE_NAV_ITEMS/)
  assert.match(propertySource, /<HomeHeader \/>/)
  assert.match(propertySource, /<SiteFooter /)
  assert.match(routeSource, /Contact Us \| MZ Property/)
  assert.match(pageSource, /How can we help\?/)
  assert.match(pageSource, /For guests and property owners/)
  assert.match(pageSource, /Property area \/ suburb/)
  assert.match(pageSource, /Property type/)
  assert.match(pageSource, /Current use/)
  assert.match(pageSource, /Tell us a little more/)
  assert.ok(pageSource.indexOf("field('firstName'") < pageSource.indexOf("field('lastName'"))
  assert.ok(pageSource.indexOf("field('lastName'") < pageSource.indexOf("field('email'"))
  assert.ok(pageSource.indexOf("field('email'") < pageSource.indexOf("field('phone'"))
  assert.ok(pageSource.indexOf('<EnquiryTopics') > pageSource.indexOf("field('phone'"))
  assert.ok(pageSource.indexOf('<EnquiryTopics') < pageSource.indexOf('contact-preview-message'))
  assert.match(pageSource, /href="\/#properties"/)
  assert.match(pageSource, /Existing bookings/)
  assert.match(pageSource, /Let’s talk/)
  assert.match(pageSource, /Opening the conversation…/)
  assert.match(pageSource, /type="submit"/)
  assert.match(pageSource, /role="combobox"/)
  assert.match(pageSource, /role="listbox"/)
  assert.match(pageSource, /aria-selected=/)
  assert.doesNotMatch(pageSource, /Submit the form below|Send property enquiry|Saving…|<select/)
  assert.match(pageSource, /postJSON<[^>]+>\('\/public\/guest-site\/contact-messages'/)
  assert.match(pageSource, /inquiry_type:\s*'website_contact'/)
  assert.match(pageSource, /contact_topic:\s*values\.topic/)
  assert.match(pageSource, /submissionIdRef\.current \|\| window\.crypto\.randomUUID\(\)/)
  assert.match(pageSource, /if \(inFlightRef\.current\) return/)
  assert.match(pageSource, /Your details are still here, so you can try again/)
  assert.ok(pageSource.indexOf('setValues(EMPTY_VALUES)') > pageSource.indexOf("if (!response?.ok || !response.id) throw"))
  assert.match(pageSource, /DEFAULT_HOMEPAGE_CONTENT/)
  assert.doesNotMatch(pageSource, /EnglishDatePicker|checkIn|checkOut|name="guests"|enquiry-intent/)
  assert.match(pageSource, /SITE_CONTACT/)
  assert.doesNotMatch(pageSource, /fetch\s*\(/)
})

test('public routes use one shared responsive site header', () => {
  const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.tsx'), 'utf8')
  const headerStyles = fs.readFileSync(path.resolve(__dirname, '../src/app/home/HomeHeader.module.css'), 'utf8')
  const navigationSource = fs.readFileSync(path.resolve(__dirname, '../src/app/home/siteNavigation.ts'), 'utf8')
  const bookingLayoutSource = fs.readFileSync(path.resolve(__dirname, '../src/app/BookingLayout.tsx'), 'utf8')
  const propertySource = fs.readFileSync(path.resolve(__dirname, '../src/app/properties/[id]/PropertyDetailClient.tsx'), 'utf8')
  const placeholderSource = fs.readFileSync(path.resolve(__dirname, '../src/app/property-details/page.tsx'), 'utf8')

  for (const source of [bookingLayoutSource, propertySource]) assert.match(source, /HomeHeader/)
  assert.match(placeholderSource, /permanentRedirect\(`\/properties\?\$\{/)
  assert.match(headerSource, /isCurrentSiteNavigationItem/)
  assert.match(headerSource, /data-site-header/)
  assert.match(headerSource, /aria-controls="mz-primary-nav"/)
  assert.match(navigationSource, /pathname\.startsWith\('\/properties\/'\)/)
  assert.match(headerStyles, /--nav-header-height:\s*5rem/)
  assert.match(headerStyles, /@media \(max-width:\s*51\.25rem\)/)
  assert.match(headerStyles, /background:\s*var\(--color-cream\)/)
  assert.match(headerStyles, /min-height:\s*3\.5rem/)
  assert.match(headerStyles, /\.siteHeader\.compact/)
  assert.doesNotMatch(bookingLayoutSource, /navIconGlyph|menuPanel|menuItems/)
  assert.doesNotMatch(propertySource, /function PropertyHeader|property-primary-nav|const NAV_ITEMS/)
  assert.doesNotMatch(placeholderSource, /<header|className=\{s\.brand\}/)
})

test('homepage stay search opens the real property collection without claiming live availability', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/app/home/AvailabilitySearch.tsx'), 'utf8')
  assert.match(source, /const query = homepageSearchQuery\(values\)/)
  assert.match(source, /window\.history\.replaceState\(window\.history\.state, '', `\/\?\$\{query\}`\)/)
  assert.match(source, /router\.push\(`\/properties\?\$\{query\}`\)/)
  assert.match(source, /View matching properties/)
  assert.match(source, /Send an enquiry and our team will confirm availability and price quickly/)
  assert.doesNotMatch(source, /router\.push\(`\/property-details/)
})

test('public legal footer links never expose unfinished status copy', () => {
  const links = fs.readFileSync(path.resolve(__dirname, '../src/app/editorial/EditorialLinks.tsx'), 'utf8')
  assert.match(links, /<a href="\/terms">Terms &amp; Conditions<\/a>/)
  assert.match(links, /<a href="\/privacy">Privacy Policy<\/a>/)
  assert.doesNotMatch(links, /coming soon/i)
  // The unpublished policy page fallback is covered separately in legal-contracts.test.cjs.
})
