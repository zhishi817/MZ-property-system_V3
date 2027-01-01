import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

type RegionTaskArgs = {
  id: string
  cleaner: string
  inspector: string
  order: number
  kind?: 'turnover' | 'checkout_clean'
  urgent?: boolean
  lateCheckout?: boolean
  earlyCheckin?: boolean
}

const TEST_DATE = '2026-12-23'

const staff = [
  { id: 'P-01', name: 'TEST-P-01', kind: 'cleaner', is_active: true },
  { id: 'P-02', name: 'TEST-P-02', kind: 'cleaner', is_active: true },
  { id: 'P-03', name: 'TEST-P-03', kind: 'cleaner', is_active: true },
  { id: 'P-04', name: 'TEST-P-04', kind: 'cleaner', is_active: true },
  { id: 'P-05', name: 'TEST-P-05', kind: 'cleaner', is_active: true },
  { id: 'I-1', name: 'TEST-I-1', kind: 'inspector', is_active: true },
  { id: 'I-2', name: 'TEST-I-2', kind: 'inspector', is_active: true },
]

function regionTask({
  id,
  cleaner,
  inspector,
  order,
  kind = 'turnover',
  urgent = false,
  lateCheckout = false,
  earlyCheckin = false,
}: RegionTaskArgs) {
  const sourceCount = kind === 'turnover' ? 2 : 1
  return {
    item_key: `cleaning:${id}`,
    task_source: 'cleaning',
    task_id: id,
    task_ids: Array.from({ length: sourceCount }, (_, index) => `${id}-SOURCE-${index + 1}`),
    source_type: 'cleaning_tasks',
    source_id: `${id}-SOURCE-1`,
    task_kind: kind,
    title: `TEST-${id}`,
    detail: 'MZ-143 TEST-区域行脱敏关系回归',
    summary: 'MZ-143 TEST-区域行脱敏关系回归',
    task_date: TEST_DATE,
    property_id: `${id}-PROPERTY`,
    property_code: `TEST-${id}`,
    property_region: inspector === 'I-1' ? 'TEST-REGION-I1' : 'TEST-REGION-I2',
    status: 'assigned',
    urgency: urgent ? 'urgent' : 'medium',
    cleaner_id: cleaner,
    assignee_id: cleaner,
    inspector_id: inspector,
    inspection_mode: 'same_day',
    inspection_scope: 'full',
    can_configure_inspection: true,
    sort_index_cleaner: order,
    sort_index_inspector: order,
    sort_index: null,
    summary_checkout_time: lateCheckout ? '11:30am' : '10am',
    summary_checkin_time: earlyCheckin ? '2pm' : null,
    is_late_checkout: lateCheckout,
    is_early_checkin: earlyCheckin,
    temporarily_skipped: false,
    display_conflicts: [],
    management_actions: [{ id: 'assign_inspector', enabled: true }],
    display_state: {
      status_key: 'assigned',
      status_label: '已分配',
      status_tone: 'info',
      badges: urgent ? [{ id: 'urgent', label: '急单', tone: 'danger' }] : [],
    },
  }
}

const rows = [
  {
    row_key: 'region:TEST-ROW-I1',
    row_title: 'TEST-ROW-I1',
    row_type: 'region',
    row_order: 1,
    assignments: { inspector_id: 'I-1' },
    subrow_order: ['S-1'],
    subrows: [{
      subrow_key: 'S-1',
      tasks: [
        regionTask({ id: 'A1', cleaner: 'P-01', inspector: 'I-1', order: 1 }),
        regionTask({ id: 'A2', cleaner: 'P-01', inspector: 'I-1', order: 2 }),
        regionTask({ id: 'B1', cleaner: 'P-02', inspector: 'I-1', order: 3, urgent: true }),
        regionTask({ id: 'A3', cleaner: 'P-01', inspector: 'I-1', order: 4, kind: 'checkout_clean' }),
        regionTask({ id: 'C1', cleaner: 'P-03', inspector: 'I-1', order: 5, kind: 'checkout_clean', lateCheckout: true }),
        regionTask({ id: 'B2', cleaner: 'P-02', inspector: 'I-1', order: 6 }),
        regionTask({ id: 'B3', cleaner: 'P-02', inspector: 'I-1', order: 7, earlyCheckin: true }),
      ],
    }],
  },
  {
    row_key: 'region:TEST-ROW-I2',
    row_title: 'TEST-ROW-I2',
    row_type: 'region',
    row_order: 2,
    assignments: { inspector_id: 'I-2' },
    subrow_order: ['S-1'],
    subrows: [{
      subrow_key: 'S-1',
      tasks: [
        regionTask({ id: 'D1', cleaner: 'P-04', inspector: 'I-2', order: 1 }),
        regionTask({ id: 'E1', cleaner: 'P-05', inspector: 'I-2', order: 2, lateCheckout: true }),
        regionTask({ id: 'D2', cleaner: 'P-04', inspector: 'I-2', order: 3 }),
      ],
    }],
  },
  {
    row_key: 'region:TEST-INCOMING',
    row_title: 'TEST-INCOMING',
    row_type: 'region',
    row_order: 3,
    assignments: { inspector_id: 'I-1' },
    subrow_order: ['S-1'],
    subrows: [{
      subrow_key: 'S-1',
      tasks: [
        regionTask({ id: 'X', cleaner: 'P-03', inspector: 'I-1', order: 1, kind: 'checkout_clean' }),
      ],
    }],
  },
]

const day = {
  date: TEST_DATE,
  rows,
  property_followups: [],
  region_rows: rows,
  final_group_rows: [],
  deferred_rows: [],
  entry_readiness: {
    ready_for_final_grouping: true,
    unresolved_primary_count: 0,
    pending_inspection_count: 0,
    skipped_count: 0,
  },
}

const expectedI1 = ['TEST-A1', 'TEST-A2', 'TEST-A3', 'TEST-B1', 'TEST-B2', 'TEST-B3', 'TEST-C1']
const expectedI2 = ['TEST-D1', 'TEST-D2', 'TEST-E1']
const expectedIncoming = ['TEST-X']
const cardBySourceId = new Map(rows.flatMap((row) => row.subrows.flatMap((subrow) => (
  subrow.tasks.flatMap((task) => task.task_ids.map((sourceId) => [sourceId, task.task_id] as const))
))))

async function reserveLoopbackPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Unable to reserve loopback port')
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  return address.port
}

async function waitForServer(base: string, nextLogs: string[], timeoutMs = 90_000): Promise<void> {
  const started = Date.now()
  await new Promise<void>((resolve, reject) => {
    const poll = () => {
      const request = http.get(`${base}/task-center`, (response) => {
        response.resume()
        resolve()
      })
      request.on('error', () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Next server did not become ready\n${nextLogs.slice(-40).join('')}`))
          return
        }
        setTimeout(poll, 300)
      })
      request.setTimeout(1500, () => request.destroy())
    }
    poll()
  })
}

async function rowTitles(page: Page, rowKey: string): Promise<string[]> {
  const row = page.locator(`[data-task-center-row-key="${rowKey}"]`)
  await row.locator('[data-task-center-item-key]').first().waitFor({ state: 'visible', timeout: 90_000 })
  return row.locator('[data-task-center-item-key]').evaluateAll((elements) => elements.map((element) => (
    String(element.getAttribute('title') || '').split('\n')[0]
  )))
}

async function expectRowTitles(page: Page, rowKey: string, expected: string[]): Promise<void> {
  await page.waitForFunction(({ targetRowKey, targetTitles }) => {
    const row = document.querySelector(`[data-task-center-row-key="${targetRowKey}"]`)
    const titles = Array.from(row?.querySelectorAll('[data-task-center-item-key]') || []).map((element) => (
      String(element.getAttribute('title') || '').split('\n')[0]
    ))
    return JSON.stringify(titles) === JSON.stringify(targetTitles)
  }, { targetRowKey: rowKey, targetTitles: expected }, { timeout: 30_000 })
  expect(await rowTitles(page, rowKey)).toEqual(expected)
}

describe('MZ-143 region inspector row cleaner adjacency page wiring', () => {
  it('groups region cards by displayed cleaner and preserves the original second-line save position', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz143-region-synthetic-loopback-token'
    const nextLogs: string[] = []
    const blockedWrites: string[] = []
    const savePayloads: Array<Record<string, unknown>> = []
    const externalAttempts: string[] = []
    const pageErrors: string[] = []
    let dayReads = 0
    let next: ChildProcess | null = null
    let browser: Browser | null = null
    let context: BrowserContext | null = null
    const lease = await acquireTaskCenterBrowserLease(sourceRoot)

    try {
      next = spawn(process.execPath, [path.join(sourceRoot, 'node_modules/next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], {
        cwd: sourceRoot,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_API_BASE_URL: apiBase,
          NEXT_PUBLIC_API_BASE_DEV: apiBase,
          COMMIT_REF: 'mz143-region-synthetic-page-regression',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
      const recordLog = (chunk: Buffer) => {
        nextLogs.push(chunk.toString())
        if (nextLogs.length > 120) nextLogs.shift()
      }
      next.stdout?.on('data', recordLog)
      next.stderr?.on('data', recordLog)
      await waitForServer(base, nextLogs)

      browser = await chromium.launch({ headless: true })
      context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Australia/Melbourne' })
      await context.route('**/*', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
          externalAttempts.push(`${request.method()} ${url.origin}${url.pathname}`)
          await route.abort('blockedbyclient')
          return
        }
        if (!url.pathname.startsWith('/api/')) {
          await route.continue()
          return
        }
        if (request.method() === 'POST' && url.pathname === '/api/task-center/save-board') {
          savePayloads.push(JSON.parse(request.postData() || '{}') as Record<string, unknown>)
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, layout_changed: true, changed_tasks: { total: 0 } }),
          })
          return
        }
        if (!['GET', 'HEAD'].includes(request.method())) {
          blockedWrites.push(`${request.method()} ${url.pathname}`)
          await route.abort('blockedbyclient')
          return
        }
        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') {
          dayReads += 1
          body = structuredClone(day)
        } else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') {
          body = staff
        } else if (url.pathname === '/api/cleaning/staff') {
          body = []
        } else if (url.pathname === '/api/properties') {
          body = []
        } else if (url.pathname === '/api/rbac/my-permissions') {
          body = []
        } else if (url.pathname === '/api/auth/me') {
          body = { id: 'TEST-MZ143-ADMIN', role: 'admin', name: 'TEST-MZ143 Admin' }
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      await page.getByText('TEST-A1', { exact: true }).waitFor({ state: 'visible', timeout: 90_000 })
      await page.getByText('TEST-D1', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      await page.getByText('TEST-X', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })

      expect(await rowTitles(page, 'region:TEST-ROW-I1')).toEqual(expectedI1)
      expect(await rowTitles(page, 'region:TEST-ROW-I2')).toEqual(expectedI2)
      expect(await rowTitles(page, 'region:TEST-INCOMING')).toEqual(expectedIncoming)
      expect(await page.locator('[data-task-center-row-key="region:TEST-ROW-I1"] .ant-select').filter({ hasText: 'TEST-I-1' }).count()).toBe(1)
      expect(await page.locator('[data-task-center-row-key="region:TEST-ROW-I2"] .ant-select').filter({ hasText: 'TEST-I-2' }).count()).toBe(1)

      const urgentCard = page.locator('[data-task-center-item-key="cleaning:B1"]')
      const urgentBadge = urgentCard.getByText('急单', { exact: true })
      expect(await urgentCard.getAttribute('title')).not.toContain('急单')
      expect(await urgentBadge.count()).toBe(1)
      expect(await urgentBadge.isVisible()).toBe(true)
      expect(await page.locator('[data-task-center-item-key="cleaning:A1"]').innerText()).toContain('清洁顺序 1')
      expect(await page.locator('[data-task-center-item-key="cleaning:A2"]').innerText()).toContain('清洁顺序 2')

      const filter = page.getByPlaceholder('搜索房号或任务...')
      await filter.fill('TEST-B')
      await expectRowTitles(page, 'region:TEST-ROW-I1', ['TEST-B1', 'TEST-B2', 'TEST-B3'])
      await filter.clear()
      await expectRowTitles(page, 'region:TEST-ROW-I1', expectedI1)
      expect(await rowTitles(page, 'region:TEST-ROW-I2')).toEqual(expectedI2)

      const readsBeforeRefresh = dayReads
      const refresh = page.getByRole('button', { name: /刷\s*新/ })
      await Promise.all([
        page.waitForResponse((response) => new URL(response.url()).pathname === '/api/task-center/day'),
        refresh.click(),
      ])
      expect(dayReads).toBeGreaterThan(readsBeforeRefresh)
      expect(await rowTitles(page, 'region:TEST-ROW-I1')).toEqual(expectedI1)
      expect(await rowTitles(page, 'region:TEST-ROW-I2')).toEqual(expectedI2)
      expect(await rowTitles(page, 'region:TEST-INCOMING')).toEqual(expectedIncoming)

      await page.setViewportSize({ width: 720, height: 1000 })
      expect(await rowTitles(page, 'region:TEST-ROW-I1')).toEqual(expectedI1)
      expect(await rowTitles(page, 'region:TEST-ROW-I2')).toEqual(expectedI2)
      expect(await rowTitles(page, 'region:TEST-INCOMING')).toEqual(expectedIncoming)
      expect(await page.getByRole('button', { name: /保\s*存\s*安\s*排/ }).isDisabled()).toBe(true)

      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.waitForFunction(({ rowKey }) => {
        const lineSizes = Array.from(document.querySelectorAll(
          `[data-task-center-row-key="${rowKey}"][data-task-center-drop-target="enabled"]`,
        )).map((line) => line.querySelectorAll('[data-task-center-item-key]').length)
        return JSON.stringify(lineSizes) === JSON.stringify([3, 3, 1])
      }, { rowKey: 'region:TEST-ROW-I1' }, { timeout: 30_000 })

      const source = page.locator('[data-task-center-item-key="cleaning:X"]')
      const destination = page.locator(
        '[data-task-center-row-key="region:TEST-ROW-I1"][data-task-center-drop-target="enabled"]',
      ).nth(1)
      const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
      try {
        await source.dispatchEvent('dragstart', { dataTransfer })
        await destination.dispatchEvent('dragover', { dataTransfer })
        await destination.dispatchEvent('drop', { dataTransfer })
        await source.dispatchEvent('dragend', { dataTransfer })
      } finally {
        await dataTransfer.dispose()
      }

      const saveButton = page.getByRole('button', { name: /保\s*存\s*安\s*排/ })
      expect(await saveButton.isEnabled()).toBe(true)
      const saveResponse = page.waitForResponse((response) => (
        response.request().method() === 'POST'
        && new URL(response.url()).pathname === '/api/task-center/save-board'
      ))
      await saveButton.click()
      expect((await saveResponse).status()).toBe(200)
      await page.getByText('任务安排已保存', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      expect(savePayloads).toHaveLength(1)

      const items = Array.isArray(savePayloads[0].items)
        ? savePayloads[0].items as Array<Record<string, unknown>>
        : []
      const targetItems = items
        .filter((item) => item.row_key === 'region:TEST-ROW-I1')
        .sort((left, right) => Number(left.item_order) - Number(right.item_order))
      const itemOrderByCard = new Map<string, number>()
      for (const item of targetItems) {
        const card = cardBySourceId.get(String(item.task_id))
        expect(card).toBeDefined()
        const itemOrder = Number(item.item_order)
        if (itemOrderByCard.has(card!)) expect(itemOrder).toBe(itemOrderByCard.get(card!))
        else itemOrderByCard.set(card!, itemOrder)
      }
      expect([...itemOrderByCard.keys()]).toEqual(['A1', 'A2', 'B1', 'A3', 'C1', 'X', 'B2', 'B3'])
      expect([...itemOrderByCard.values()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
      expect(blockedWrites).toEqual([])
      expect(externalAttempts).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 150_000)
})
