const assert = require('node:assert/strict')
const path = require('node:path')
const evidence = process.env.MZ_FOLLOWUP_QA_EVIDENCE_DIR
const { chromium } = require('playwright')
const sharp = require('../../backend/node_modules/sharp')

const base = new URL(process.env.MZ_FOLLOWUP_QA_URL || 'http://127.0.0.1:34991')
assert.equal(base.protocol, 'http:')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))

const fixtures = [
  { kind: 'deep_cleaning', source: 'property_deep_cleaning', id: 'deep-a', room: 'QA1201', area: '浴室', summary: '淋浴玻璃水垢',
    record: { id: 'deep-a', category: '浴室', details: '清掉淋浴玻璃内侧的水垢', notes: '重点清理下沿', media_access_work_task_id: 'work-deep-a',
      project_items: [{ area: '浴室', name: '淋浴玻璃', note: '做完拍同角度照片', before_photos: ['deep-cleaning/glass.jpg'] }] } },
  { kind: 'deep_cleaning', source: 'property_deep_cleaning', id: 'deep-b', room: 'QA1201', area: '浴室', summary: '洗手台污渍',
    record: { id: 'deep-b', project_desc: '浴室', details: '清洁洗手台边缘', photo_urls: ['deep-cleaning/sink.jpg'] } },
  { kind: 'maintenance', source: 'property_maintenance', id: 'repair-a', room: 'QA1506', area: '卧室', summary: '窗帘拉绳卡住',
    record: { id: 'repair-a', details: '{"content":"卧室窗帘拉绳卡住"}', photo_urls: ['cleaning/media/curtain-before.jpg'],
      completion_photo_urls: ['r2://qa-private/mzapp/curtain-after.jpg'] } },
  { kind: 'daily_necessities', source: 'property_daily_necessities', id: 'daily-a', room: 'QA1506', area: '卧室', summary: '枕头 × 1',
    record: { id: 'daily-a', item_name: '枕头', quantity: 1, note: '更换变形枕头', before_photo_urls: ['inventory/pillow-before.jpg'] } },
  { kind: 'daily_necessities', source: 'property_daily_necessities', id: 'daily-empty', room: 'QA2107', area: '', summary: '纸巾 × 2',
    record: { id: 'daily-empty', item_name: '纸巾', quantity: 2 } },
  { kind: 'daily_necessities', source: 'property_daily_necessities', id: 'daily-missing', room: 'QA1911', area: '', summary: '已删记录', missing: true },
  { kind: 'daily_necessities', source: 'property_daily_necessities', id: 'daily-denied', room: 'QA1910', area: '', summary: '不可查看', denied: true },
]

const sourceKeys = [
  'deep-cleaning/glass.jpg', 'deep-cleaning/sink.jpg', 'cleaning/media/curtain-before.jpg',
  'r2://qa-private/mzapp/curtain-after.jpg', 'inventory/pillow-before.jpg',
]

async function main() {
  const images = await Promise.all(sourceKeys.map((_, index) => sharp({
    create: { width: 440 + index, height: 220 + index * 20, channels: 3, background: { r: 40 + index * 32, g: 124, b: 180 } },
  }).jpeg().toBuffer()))
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1536, height: 1000 } })
    const token = `fixture.${Buffer.from(JSON.stringify({ role: 'admin', sub: 'fixture' })).toString('base64url')}.fixture`
    await ctx.addCookies([{ name: 'auth', value: token, url: base.origin }])
    await ctx.addInitScript(value => localStorage.setItem('token', value), token)
    const recordReads = []
    const mediaReads = []
    const attemptedWrites = []
    let pauseGlass = false
    let releaseGlass
    let glassReturned
    let markGlassReturned
    const json = (route, body, status = 200) => route.fulfill({ json: body, status })
    await ctx.route(/^https?:\/\//, async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== base.origin) return route.abort()
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const api = url.pathname.slice(4)
      if (request.method() !== 'GET') {
        attemptedWrites.push(api)
        return json(route, { message: 'fixture blocks writes' }, 403)
      }
      if (api === '/auth/me') return json(route, { username: 'fixture-admin', role: 'admin' })
      if (api === '/rbac/my-permissions') return json(route, ['cleaning.task.assign', 'cleaning.schedule.manage'])
      if (api === '/task-center/day') {
        const date = url.searchParams.get('date')
        return json(route, {
          date, pool: [], groups: {}, tasks: [], rows: [], region_rows: [], final_group_rows: [], deferred_rows: [],
          property_followups: fixtures.map(x => ({
            item_key: x.id, task_id: `${x.source}:${x.id}`, task_ids: [`${x.source}:${x.id}`], task_kind: x.kind, status: 'todo',
            task_date: date, task_source: 'work', source_id: x.id, source_type: x.source,
            property_id: x.room, property_code: x.room, property_region: 'Melbourne', title: `Melbourne ${x.room}`, detail: x.area,
            management_actions: [{ id: 'assign_executor', enabled: true }],
            followup_submitted_at: x.id === 'daily-a' ? '2026-11-15T23:11:17.417Z' : null,
            followup_preview: x.denied ? undefined : { area: x.area || null, summary: x.summary, photo_count: x.id === 'repair-a' ? 2 : x.id === 'daily-empty' ? 0 : 1 },
          })),
        })
      }
      const match = api.match(/^\/crud\/([^/]+)\/([^/]+)$/)
      if (match) {
        const row = fixtures.find(x => x.source === match[1] && x.id === match[2])
        assert.ok(row)
        assert.equal(request.headers().authorization, `Bearer ${token}`)
        recordReads.push(row.id)
        if (row.id === 'deep-a' && pauseGlass) {
          await new Promise(resolve => { releaseGlass = resolve })
          const response = await json(route, row.record)
          markGlassReturned?.()
          return response
        }
        if (row.denied) return json(route, { message: 'forbidden' }, 403)
        if (row.missing) return json(route, { code: 'daily_necessity_not_found' }, 404)
        return json(route, row.record)
      }
      if (api === '/cleaning-app/media/image') {
        assert.equal(request.headers().authorization, `Bearer ${token}`)
        const key = url.searchParams.get('key') || url.searchParams.get('url')
        mediaReads.push(key)
        const index = sourceKeys.indexOf(key)
        assert.ok(index >= 0)
        if (index === 0) assert.equal(url.searchParams.get('work_task_id'), 'work-deep-a')
        if (index === 1) assert.equal(url.searchParams.get('deep_record_id'), 'deep-b')
        if (index === 2 || index === 3) assert.equal(url.searchParams.get('maintenance_record_id'), 'repair-a')
        if (index === 4) return json(route, { message: 'forbidden_media' }, 403)
        return route.fulfill({ contentType: 'image/jpeg', body: images[index] })
      }
      return json(route, [])
    })
    const page = await ctx.newPage()
    await page.goto(new URL('/task-center', base).href, { timeout: 90000 })
    const detailsButton = text => page.getByRole('button', { name: RegExp(text + ' 详情$') })
    const close = () => page.getByRole('dialog').getByRole('button', { name: /^关\s*闭$/ }).click()
    await detailsButton('淋浴玻璃水垢').waitFor({ timeout: 25000 })
    await detailsButton('洗手台污渍').waitFor()
    if (evidence) await page.getByText('退房日房源待办', { exact: true }).locator('../..').locator('..').screenshot({ path: path.join(evidence, '任务安排-实际页面.png') })
    assert.deepEqual(recordReads, [])
    assert.deepEqual(mediaReads, [], 'board must not load photo bytes')
    assert.equal(await page.getByText('2 张照片', { exact: false }).count(), 1)
    const firstAction = detailsButton('淋浴玻璃水垢')
    const buttonStyle = await firstAction.evaluate(button => {
      const css = getComputedStyle(button)
      const status = button.nextElementSibling
      const statusStyle = getComputedStyle(status)
      return {
        background: css.backgroundColor,
        statusBackground: statusStyle.backgroundColor,
        height: css.height,
        statusHeight: statusStyle.height,
        radius: css.borderRadius,
        statusRadius: statusStyle.borderRadius,
        verticalOffset: button.getBoundingClientRect().top - status.getBoundingClientRect().top,
      }
    })
    assert.equal(buttonStyle.background, 'rgb(239, 246, 255)')
    assert.notEqual(buttonStyle.background, buttonStyle.statusBackground)
    assert.equal(buttonStyle.height, '22px')
    assert.equal(buttonStyle.height, buttonStyle.statusHeight)
    assert.equal(buttonStyle.radius, buttonStyle.statusRadius)
    assert.equal(buttonStyle.verticalOffset, 0)
    await firstAction.press('Enter')
    await page.getByText('清掉淋浴玻璃内侧的水垢', { exact: true }).waitFor()
    const first = page.getByRole('img', { name: '处理前 1', exact: true })
    if (evidence) {
      await first.waitFor()
      await page.getByRole('dialog').screenshot({ path: path.join(evidence, '任务安排-实际详情.png') })
    }
    await first.locator('..').locator('.ant-image-mask').click()
    const big = page.locator('.ant-image-preview-img')
    await big.waitFor()
    assert.equal(await big.evaluate(img => img.naturalWidth), 440)
    await page.locator('.ant-image-preview-close').click()
    await close()
    await detailsButton('洗手台污渍').click()
    await page.getByText('清洁洗手台边缘', { exact: true }).waitFor()
    assert.equal(await page.getByText('清掉淋浴玻璃内侧的水垢', { exact: true }).count(), 0)
    await close()

    pauseGlass = true
    glassReturned = new Promise(resolve => { markGlassReturned = resolve })
    await detailsButton('淋浴玻璃水垢').click()
    while (!releaseGlass) await new Promise(resolve => setTimeout(resolve, 15))
    await close()
    await detailsButton('洗手台污渍').click()
    await page.getByText('清洁洗手台边缘', { exact: true }).waitFor()
    releaseGlass()
    await glassReturned
    await page.waitForTimeout(200)
    assert.equal(await page.getByText('清掉淋浴玻璃内侧的水垢', { exact: true }).count(), 0, 'stale detail cannot replace a reopened record')
    await close()

    await detailsButton('窗帘拉绳卡住').click()
    await page.getByRole('img', { name: '报修照片 1', exact: true }).waitFor()
    await page.getByRole('img', { name: '维修后照片 1', exact: true }).waitFor()
    await close()
    const pillowCard = detailsButton('枕头 × 1').locator('../../..')
    await pillowCard.getByText('提交于 2026-11-16 10:11').waitFor()
    assert.equal(await pillowCard.locator('time').getAttribute('datetime'), '2026-11-15T23:11:17.417Z')
    await detailsButton('枕头 × 1').click()
    await page.getByRole('dialog').getByText('提交于 2026-11-16 10:11').waitFor()
    await page.getByRole('dialog').getByText(/更换变形枕头/).waitFor()
    await page.getByText('照片暂无法查看', { exact: true }).waitFor()
    await close()
    await detailsButton('纸巾 × 2').click()
    await page.getByText('这条待办没有上传照片。', { exact: true }).waitFor()
    await close()
    await detailsButton('已删记录').click()
    await page.getByText('这条待办已不存在，请刷新列表。', { exact: true }).waitFor()
    await close()
    await detailsButton('暂无详情').click()
    await page.getByText('当前账号没有查看这条记录的权限。', { exact: true }).waitFor()
    assert.deepEqual(attemptedWrites, [])
    assert.deepEqual([...new Set(mediaReads)].sort(), sourceKeys.slice().sort())
    assert.deepEqual(recordReads, ['deep-a', 'deep-b', 'deep-a', 'deep-b', 'repair-a', 'daily-a', 'daily-empty', 'daily-missing', 'daily-denied'])
    console.log('Task Center: real browser, three detail types, same-room race, protected photos, empty, 403, and no writes passed')
  } finally { await browser.close() }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
