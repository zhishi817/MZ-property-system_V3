const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function main() {
  const base = new URL(process.env.MZ150_QA_URL || 'http://127.0.0.1:35150')
  assert.equal(base.protocol, 'http:')
  assert.equal(base.hostname, '127.0.0.1')
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const token = `fixture.${Buffer.from(JSON.stringify({ role: 'admin', sub: 'fixture' })).toString('base64url')}.fixture`
    await ctx.addCookies([{ name: 'auth', value: token, url: base.origin }])
    await ctx.addInitScript(value => localStorage.setItem('token', value), token)
    const employee = { id: 'fixture-staff', username: 'Fixture Employee', email: null, phone_au: null, role: 'cleaner', roles: ['cleaner'], color_hex: '#CCA991', contact_nickname: null }
    const writes = []
    await ctx.route(/^https?:\/\//, async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== base.origin) return route.abort()
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const api = url.pathname.slice(4)
      if (request.method() !== 'GET') {
        if (request.method() !== 'PATCH' || api !== '/rbac/users/fixture-staff') {
          writes.push({ unexpected: api })
          return route.fulfill({ status: 403, json: { message: 'unexpected fixture write' } })
        }
        const payload = request.postDataJSON()
        writes.push(payload)
        employee.contact_nickname = payload.contact_nickname
        return route.fulfill({ json: employee })
      }
      let result = []
      if (api === '/rbac/my-permissions') result = ['rbac.manage', 'menu.rbac']
      if (api === '/auth/me') result = { username: 'fixture-admin', role: 'admin' }
      if (api === '/rbac/users') result = [employee]
      if (api === '/rbac/roles') result = [{ id: 'cleaner', name: 'cleaner' }]
      return route.fulfill({ json: result })
    })
    const page = await ctx.newPage()
    await page.goto(new URL('/rbac', base).href, { timeout: 90000 })
    const row = page.getByRole('row').filter({ hasText: 'Fixture Employee' })
    const open = async () => {
      await row.getByRole('button', { name: /^编\s*辑$/ }).click()
      const modal = page.getByRole('dialog')
      const input = modal.getByRole('textbox', { name: /通讯录昵称/ })
      await input.waitFor()
      return { modal, input }
    }
    let { modal, input } = await open()
    assert.equal(await input.inputValue(), '')
    // Another admin changes roles while this dialog is open.
    employee.role = 'inspector'
    employee.roles = ['inspector', 'cleaner']
    await input.fill('小王')
    await modal.getByRole('button', { name: /OK|确\s*定/ }).click()
    await modal.waitFor({ state: 'hidden' })
    ;({ modal, input } = await open())
    assert.equal(await input.inputValue(), '小王')
    await input.fill('')
    await modal.getByRole('button', { name: /OK|确\s*定/ }).click()
    await modal.waitFor({ state: 'hidden' })
    ;({ modal, input } = await open())
    assert.equal(await input.inputValue(), '')
    assert.deepEqual(writes, [{ contact_nickname: '小王' }, { contact_nickname: null }])
    assert.deepEqual(employee.roles, ['inspector', 'cleaner'])
    await modal.getByRole('button', { name: /Cancel|取\s*消/ }).click()
    await modal.waitFor({ state: "hidden" });
    await page.getByRole('button', { name: /新建用户/ }).click()
    await page.getByRole('dialog').getByRole('textbox', { name: /通讯录昵称/ }).waitFor()
    console.log('MZ-150 real RBAC page / fixture API: edit, reopen, clear and create field passed')
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
