const assert = require('node:assert/strict')
const { chromium } = require('../../backend/node_modules/playwright')
const origin = new URL(process.env.STAY_ENQUIRY_QA_URL || 'http://127.0.0.1:3094')
assert.equal(origin.hostname, '127.0.0.1', 'UI test must use a loopback preview')
const propertyId = '5ae40dc4-51f0-4bac-9180-4105a0337906'
const receipt = '00000000-0000-4000-8000-000000000004'
const fixtureTitle = 'Development fixture Docklands 1BR'

// Start with --serve-fixture, then start Next dev with
// NEXT_PUBLIC_API_BASE_URL=/api INTERNAL_API_BASE_URL=http://127.0.0.1:44002
// and --hostname 127.0.0.1 --port 3094. Run this script without arguments for QA.
function runFixture() {
  const server = require('node:http').createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname
    const base = '/public/guest-site'
    const routes = {
      [base + '/properties/' + propertyId]: { id: propertyId, hero_title: fixtureTitle, public_region_label: 'Docklands', capacity: 2, bedroom_count: 1, bathroom_count: 1, is_published: true },
      [base + '/config']: {},
    }
    const fixture = req.method === 'GET' ? routes[pathname] : undefined
    res.writeHead(fixture ? 200 : 404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(fixture || { message: 'fixture only' }))
  })
  server.listen(44002, '127.0.0.1')
}

function future(days) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}
async function run(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 810 }, isMobile: width < 600, hasTouch: width < 600 })
  try {
    const checkin = future(3)
    const checkout = future(5)
    let blocked = false
    let fail = true
    const writes = []
    await page.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin.origin) return route.abort()
      if (url.pathname.startsWith('/property-detail-data/')) return route.fulfill({ json: { available: !blocked } })
      if (request.method() === 'POST' && url.pathname === '/api/public/guest-site/inquiries') {
        writes.push(request.postDataJSON())
        if (fail) return route.fulfill({ status: 400, json: { message: 'selected_dates_unavailable' } })
        return route.fulfill({ status: 201, json: { ok: true, id: receipt } })
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.abort()
      return route.continue()
    })
    const listing = `${origin.origin}/properties/${propertyId}?checkin=${checkin}&checkout=${checkout}&guests=2`
    const dialog = page.getByRole('dialog')
    const primary = dialog.getByRole('button', { name: 'Send enquiry', exact: true })
    await page.goto(listing)
    await page.locator('[data-date-dialog-trigger]:visible').click()
    await primary.click()
    assert.equal(writes.length, 0, 'opening the form must not send an enquiry')
    assert.match(await dialog.innerText(), /Development fixture Docklands 1BR[\s\S]*2 guests/)
    await primary.click()
    assert.equal(writes.length, 0, 'invalid form must not send an enquiry')
    await dialog.getByLabel('Name').fill('Dev Example')
    await dialog.getByLabel('Email').fill('fixture@example.com')
    await dialog.getByLabel('Phone').fill('0000000000')
    await primary.click()
    await dialog.getByRole('alert').getByText(/no longer available/).waitFor()
    assert.equal(await dialog.getByLabel('Name').inputValue(), 'Dev Example')
    fail = false
    await primary.click()
    await dialog.getByRole('heading', { name: 'Enquiry received' }).waitFor()
    assert.match(await dialog.innerText(), /No booking or payment has been made/)
    assert.match(await dialog.innerText(), new RegExp(receipt))
    assert.deepEqual(writes, Array(2).fill({ property_id: propertyId, checkin, checkout, guest_count: 2, guest_name: 'Dev Example', guest_phone: '0000000000', guest_email: 'fixture@example.com', message: '' }))
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await page.locator('[data-date-dialog-trigger]:visible').click()
    await dialog.getByRole('button', { name: 'View enquiry', exact: true }).click()
    assert.equal(await primary.count(), 0, 'success must not show another submit button')
    blocked = true
    await page.reload()
    await page.locator('[data-date-dialog-trigger]:visible').click()
    await dialog.getByText(/overlap a blocked range/).waitFor()
    assert.equal(await primary.count(), 0)
    assert.equal(writes.length, 2)
    console.log(`PASS ${width}px: validation, exact stay payload, server conflict, receipt, repeat and blocked-date controls`)
  } finally { await page.close() }
}
if (process.argv.includes('--serve-fixture')) runFixture()
else (async () => {
  const browser = await chromium.launch({ headless: true })
  try { for (const width of [390, 1280]) await run(browser, width) }
  finally { await browser.close() }
})().catch((error) => { console.error(error); process.exitCode = 1 })
