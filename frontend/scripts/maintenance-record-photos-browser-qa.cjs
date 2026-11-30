const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { chromium } = require('playwright')
const sharp = require('../../backend/node_modules/sharp')

const base = new URL(process.env.MZ132_WEB_QA_URL || 'http://127.0.0.1:34981')
assert.equal(base.protocol, 'http:')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'fixture only supports loopback')
const refs = ['cleaning/media/before.jpg', ...[1, 2, 3, 4].map(n => `r2://fixture-maintenance/mzapp/after${n}.jpg`)]
const record = {
  id: 'fixture-repair', property_id: 'fixture-property', status: 'completed', work_no: 'FIXTURE-3102',
  property_code: '3102-FIXTURE', code: '3102-FIXTURE', details: 'Synthetic curtain repair',
  photo_urls: [refs[0]], completion_photo_urls: refs.slice(1), repair_photo_urls: null,
}

const json = (route, body, headers) => route.fulfill({ json: body, headers })

async function main() {
  const expectedPdf = await fs.readFile(process.env.MZ132_WEB_QA_PDF)
  const photos = await Promise.all(refs.map((_ref, n) => sharp({
    create: { width: 800 + n, height: 305 + n * 20, channels: 3, background: { r: 23 + n * 35, g: 55, b: 177 } },
  }).jpeg().toBuffer()))
  const browser = await chromium.launch({ channel: 'chromium' })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1470, height: 960 }, acceptDownloads: true })
    const token = `fixture.${Buffer.from(JSON.stringify({ role: 'admin', sub: 'fixture' })).toString('base64url')}.fixture`
    await ctx.addCookies([{ name: 'auth', value: token, url: base.origin }])
    await ctx.addInitScript(token => localStorage.setItem('token', token), token)
    const readRefs = new Set()
    const pdfRequests = []
    await ctx.route(/^https?:\/\//, async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== base.origin) return route.abort()
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const api = url.pathname.slice(4)
      if (api === '/auth/me') return json(route, { username: 'fixture', role: 'admin' })
      if (api === '/rbac/my-permissions') return json(route, ['property_maintenance.view'])
      if (api === '/crud/property_maintenance') return json(route, [record], { 'X-Total-Count': '1' })
      if (api === '/properties') return json(route, [{ id: record.property_id, code: record.code }])
      if (api === '/cleaning-app/media/image') {
        assert.equal(req.headers().authorization, `Bearer ${token}`)
        assert.equal(url.searchParams.get('maintenance_record_id'), 'fixture-repair')
        const key = url.searchParams.get('key')
        const index = refs.indexOf(key)
        if (index < 0) return route.fulfill({ status: 403 })
        readRefs.add(key)
        return route.fulfill({ contentType: 'image/jpeg', body: photos[index] })
      }
      if (api.startsWith('/maintenance/pdf-jobs/')) {
        assert.equal(req.headers().authorization, `Bearer ${token}`)
        pdfRequests.push(api)
        if (api.endsWith('/fixture-repair')) {
          assert.equal(req.method(), 'POST')
          return json(route, { job_id: 'fixture-job', status: 'queued' })
        }
        if (api.endsWith('/download')) return route.fulfill({ contentType: 'application/pdf', body: expectedPdf })
        return json(route, { id: 'fixture-job', status: 'success', stage: 'done', progress: 100 })
      }
      assert.equal(req.method(), 'GET', `unexpected write: ${api}`)
      return json(route, [])
    })
    const page = await ctx.newPage()
    await page.goto(new URL('/maintenance/records', base).href, { timeout: 90000 })
    const row = page.getByRole('row').filter({ hasText: record.work_no })
    await row.getByText(record.work_no, { exact: true }).first().click({ timeout: 30000 })
    const detail = page.locator('.ant-drawer-content').filter({ hasText: '维修后照片' })
    await detail.getByText('维修前照片', { exact: true }).waitFor()
    const thumbs = detail.locator('img[alt="维修照片"]')
    await thumbs.nth(4).waitFor()
    assert.equal(await thumbs.count(), 5)
    for (let i = 0; i < 5; i++) {
      await thumbs.nth(i).locator('..').locator('.ant-image-mask').click()
      const large = page.locator('.ant-image-preview-img').last()
      await large.waitFor({ state: 'visible' })
      const src = await large.getAttribute('src')
      assert.match(src, /^blob:/)
      await page.waitForFunction(({ src, w }) => Array.from(document.images).some(img => img.src === src && img.naturalWidth === w), { src, w: 800 + i })
      await page.locator('.ant-image-preview-close').last().click()
      await large.waitFor({ state: 'hidden' })
    }
    assert.deepEqual([...readRefs].sort(), [...refs].sort())
    await detail.getByRole('button', { name: 'Close', exact: true }).click()
    await detail.waitFor({ state: 'hidden' })
    await row.getByText('导出PDF', { exact: true }).click()
    const preview = page.getByRole('dialog').filter({ hasText: `Maintenance - ${record.work_no}` })
    await preview.locator('iframe[src^="blob:"]').waitFor()
    const exportButton = preview.getByRole('button', { name: /^导\s*出$/ })
    await exportButton.waitFor({ timeout: 3000 })
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      exportButton.click({ timeout: 4000 }),
    ])
    assert.equal(download.suggestedFilename(), `maintenance-${record.work_no}.pdf`)
    assert.deepEqual(await fs.readFile(await download.path()), expectedPdf)
    assert.deepEqual(pdfRequests, ['/maintenance/pdf-jobs/fixture-repair', '/maintenance/pdf-jobs/fixture-job', '/maintenance/pdf-jobs/fixture-job/download'])
    console.log('Maintenance records UI: five authenticated thumbnails and large previews, PDF preview and original download passed')
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
