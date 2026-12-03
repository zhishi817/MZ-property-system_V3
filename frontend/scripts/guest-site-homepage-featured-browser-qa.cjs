const assert = require('node:assert/strict')
const { chromium } = require('playwright')

const baseUrl = process.env.GUEST_SITE_ADMIN_QA_URL || 'http://127.0.0.1:3307'
assert.equal(new URL(baseUrl).hostname, '127.0.0.1', 'only test a local fixture')

async function check(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  const role = Buffer.from(JSON.stringify({ role: 'admin', sub: 'qa-admin' })).toString('base64url')
  await context.addCookies([{ name: 'auth', value: `qa.${role}.signature`, url: baseUrl }])
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  let picks = ['one', 'two']
  const saves = []
  await page.route('**/api/**', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const pathname = url.pathname.replace(/^\/api/, '')
    const response = (json) => route.fulfill({ json })
    if (pathname === '/auth/me') return response({ username: 'qa', role: 'admin' })
    if (pathname === '/rbac/my-permissions') return response(['guest_site_properties.view', 'guest_site_properties.write'])
    if (pathname === '/cms/guest-site/properties') return response([
      { id: 'one', code: 'QA-ONE', hero_title: 'Stay one', is_published: true },
      { id: 'two', code: 'QA-TWO', hero_title: 'Stay two', is_published: true },
      { id: 'three', code: 'QA-THREE', hero_title: 'Stay three', is_published: true },
      { id: 'draft', code: 'QA-DRAFT', hero_title: 'Draft stay', is_published: false },
    ])
    if (pathname === '/cms/guest-site/homepage-featured') {
      if (req.method() === 'PUT') {
        picks = req.postDataJSON().property_ids
        saves.push(picks)
      }
      return response({ property_ids: picks })
    }
    assert.equal(req.method(), 'GET', `unexpected write: ${pathname}`)
    return response([])
  })

  await page.goto(`${baseUrl}/guest-site/properties`, { waitUntil: 'domcontentloaded' })
  const save = page.getByRole('button', { name: '保存首页推荐' })
  const persist = () => Promise.all([page.waitForResponse((res) => res.url().endsWith('/homepage-featured') && res.request().method() === 'PUT'), save.click()])
  const up = page.getByRole('button', { name: '上移 QA-TWO · Stay two' })
  await up.click()
  assert.equal(await save.isEnabled(), true)
  await persist()
  await page.getByText('首页推荐已保存', { exact: true }).waitFor()
  assert.deepEqual(saves[0], ['two', 'one'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const list = page.getByRole('list', { name: '首页推荐展示顺序' })
  await list.getByRole('listitem').first().getByText('QA-TWO', { exact: true }).waitFor()
  const selector = page.getByRole('combobox', { name: '选择首页推荐房源' })
  await selector.click()
  await selector.fill('QA-DRAFT')
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-empty').waitFor()
  await selector.fill('QA-THREE')
  await page.locator('.ant-select-item-option').filter({ hasText: 'QA-THREE' }).click()
  await persist()
  await list.getByRole('listitem').nth(2).getByText('QA-THREE', { exact: true }).waitFor()
  assert.deepEqual(saves[1], ['two', 'one', 'three'])
  await page.getByRole('button', { name: '移除 QA-THREE · Stay three' }).click()
  await persist()
  assert.deepEqual(saves[2], ['two', 'one'])
  await page.getByRole('button', { name: '恢复自动排序' }).click()
  await persist()
  assert.deepEqual(saves[3], [])
  await context.close()
}

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  try {
    for (const width of [390, 1440]) await check(browser, width)
    console.log('Homepage featured editor passed at 390 and 1440 px with mock API.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
