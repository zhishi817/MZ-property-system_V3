import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const BOARD_DATE = '2026-12-22'
const ROW_PROPERTY_ID = '18900000-0000-4000-8000-000000000001'
const DIRECTORY_PROPERTY_ID = '18900000-0000-4000-8000-000000000002'
const UNKNOWN_PROPERTY_ID = '18900000-0000-4000-8000-000000000099'
const TASK_ID = '18920000-0000-4000-8000-000000000001'
const INSPECTOR_A_ID = '18910000-0000-4000-8000-000000000001'
const INSPECTOR_B_ID = '18910000-0000-4000-8000-000000000002'
const CLEANER_ID = '18910000-0000-4000-8000-000000000003'

const staff = [
  { id: INSPECTOR_A_ID, name: 'TEST 检查员 A（原安排）', kind: 'inspector', is_active: true },
  { id: INSPECTOR_B_ID, name: 'TEST 检查员 B（改派目标）', kind: 'inspector', is_active: true },
  { id: CLEANER_ID, name: 'TEST 清洁员', kind: 'cleaner', is_active: true },
]

const task = {
  item_key: `cleaning:${TASK_ID}`,
  task_source: 'cleaning',
  task_id: TASK_ID,
  task_ids: [TASK_ID],
  active_source_ids: [TASK_ID],
  superseded_source_ids: [],
  all_related_source_ids: [TASK_ID],
  task_kind: 'checkout_clean',
  source_type: 'cleaning_tasks',
  source_id: TASK_ID,
  property_id: ROW_PROPERTY_ID,
  property_code: 'TEST189-CONFLICT',
  property_region: 'TEST-MZ189-REGION',
  status: 'assigned',
  execution_list_visible: true,
  title: 'TEST189-CONFLICT',
  detail: 'MZ-189 纯合成冲突提示样本',
  summary: 'MZ-189 纯合成冲突提示样本',
  task_date: BOARD_DATE,
  assignee_id: CLEANER_ID,
  cleaner_id: CLEANER_ID,
  inspector_id: INSPECTOR_A_ID,
  sort_index: 1,
  sort_index_cleaner: 1,
  sort_index_inspector: 1,
  scheduled_at: null,
  auto_sync_enabled: false,
  inspection_mode: 'deferred',
  inspection_scope: 'inspect_and_hang',
  inspection_due_date: '2026-12-24',
  inspection_action_task_id: TASK_ID,
  deferred_inspection_merged: false,
  deferred_inspection_original_checkout_date: BOARD_DATE,
  deferred_inspection_effective_date: '2026-12-24',
  deferred_inspection_current_day_checkout: true,
  deferred_checkin_conflict: false,
  deferred_inspection_view: true,
  can_configure_inspection: true,
  checkout_task_date: BOARD_DATE,
  checkout_task_dates: [BOARD_DATE],
  summary_checkout_time: '10am',
  display_conflicts: [],
  management_actions: [
    { id: 'assign_inspector', label: '安排检查人员', placement: 'card', enabled: true, intent: 'assignment' },
    { id: 'set_inspection_mode', label: '设置检查方式', placement: 'drawer', enabled: true, intent: 'inspection' },
  ],
  display_state: {
    status_key: 'assigned',
    status_label: '已安排',
    status_tone: 'normal',
    badges: [],
    task_semantics: {
      is_task_ended: false,
      inspection_mode: 'deferred',
      inspection_mode_label: '延期检查',
      inspection_scope: 'inspect_and_hang',
      inspection_scope_label: '检查并挂钥匙',
    },
  },
}

const row = {
  row_key: 'region:TEST-MZ189-REGION',
  row_title: 'TEST189-CONFLICT',
  row_type: 'region',
  row_order: 10,
  assignments: { inspector_id: INSPECTOR_A_ID },
  subrow_order: ['subrow:default'],
  subrows: [{ subrow_key: 'subrow:default', tasks: [task] }],
}

const day = {
  date: BOARD_DATE,
  rows: [row],
  property_followups: [],
  region_rows: [row],
  final_group_rows: [],
  deferred_rows: [],
  entry_readiness: {
    ready_for_final_grouping: true,
    unresolved_primary_count: 0,
    pending_inspection_count: 0,
    skipped_count: 0,
  },
}

const properties = [
  {
    id: DIRECTORY_PROPERTY_ID,
    code: 'TEST189-DIRECTORY',
    address: 'TEST ONLY MZ-189 Directory Street',
    region: 'TEST-MZ189-REGION',
    archived: false,
  },
]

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

async function waitForServer(base: string, nextLogs: string[], timeoutMs = 90000): Promise<void> {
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

async function latestSaveNotice(page: Page): Promise<{ type?: string; message?: string }> {
  return page.evaluate(() => {
    const rows = JSON.parse(localStorage.getItem('mz-admin-notifications') || '[]')
    return rows.find((item: { id?: string }) => item.id === 'task-center-save-status') || {}
  })
}

describe('MZ-189 task-center inspection conflict display', () => {
  it('shows an authorized property code and API service date consistently without exposing property UUIDs', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz189-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const externalAttempts: string[] = []
    const unexpectedWrites: string[] = []
    const saveBodies: unknown[] = []
    let saveAttempt = 0
    let next: ChildProcess | null = null
    let browser: Browser | null = null
    let context: BrowserContext | null = null
    const lease = await acquireTaskCenterBrowserLease(sourceRoot)

    const conflicts = [
      {
        propertyId: ROW_PROPERTY_ID,
        serviceDate: '2026-12-24',
        expected: '检查安排冲突：房源 TEST189-CONFLICT，检查日期 2026-12-24；同一房源同一检查日期只能安排一位检查员。',
      },
      {
        propertyId: DIRECTORY_PROPERTY_ID,
        serviceDate: '2026-12-25',
        expected: '检查安排冲突：房源 TEST189-DIRECTORY，检查日期 2026-12-25；同一房源同一检查日期只能安排一位检查员。',
      },
      {
        propertyId: UNKNOWN_PROPERTY_ID,
        serviceDate: '2026-12-26',
        expected: '检查安排冲突：房源短码未能读取，检查日期 2026-12-26；同一房源同一检查日期只能安排一位检查员。',
      },
    ]

    try {
      next = spawn(process.execPath, [path.join(sourceRoot, 'node_modules/next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], {
        cwd: sourceRoot,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_API_BASE_URL: apiBase,
          NEXT_PUBLIC_API_BASE_DEV: apiBase,
          COMMIT_REF: 'mz189-synthetic-page-regression',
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
      context = await browser.newContext({ viewport: { width: 1450, height: 1000 }, timezoneId: 'Australia/Melbourne' })
      await context.addCookies([{ name: 'auth', value: token, url: base, sameSite: 'Lax' }])
      await context.route('**/*', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
          externalAttempts.push(`${request.method()} ${url.origin}`)
          await route.abort('blockedbyclient')
          return
        }
        if (!url.pathname.startsWith('/api/')) {
          await route.continue()
          return
        }
        if (request.method() === 'POST' && url.pathname === '/api/task-center/save-board') {
          saveBodies.push(request.postDataJSON())
          const conflict = conflicts[Math.min(saveAttempt, conflicts.length - 1)]
          saveAttempt += 1
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              message: `同一房源同一检查日期只能有一位有效检查人员：${conflict.propertyId} · ${conflict.serviceDate}`,
              code: 'inspection_assignment_property_date_conflict',
              property_id: conflict.propertyId,
              service_date: conflict.serviceDate,
              existing_inspector_id: INSPECTOR_A_ID,
              requested_inspector_id: INSPECTOR_B_ID,
            }),
          })
          return
        }
        if (!['GET', 'HEAD'].includes(request.method())) {
          unexpectedWrites.push(`${request.method()} ${url.pathname}`)
          await route.abort('blockedbyclient')
          return
        }
        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') body = day
        else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') body = staff
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = properties
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'mz189-synthetic-admin', role: 'admin', name: 'MZ-189 Synthetic Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.getByText('TEST189-CONFLICT', { exact: true }).waitFor({ state: 'visible', timeout: 90000 })

      const boardDateInput = page.locator('.ant-picker input').first()
      await boardDateInput.waitFor({ state: 'visible', timeout: 90000 })
      await boardDateInput.click()
      const calendar = page.locator('.ant-picker-dropdown:visible')
      const visibleDay = await calendar.locator('td.ant-picker-cell-in-view[title]').first().getAttribute('title')
      if (!visibleDay || !/^\d{4}-\d{2}-\d{2}$/.test(visibleDay)) throw new Error('Cannot identify the displayed calendar month')
      const [year, month] = visibleDay.split('-').map(Number)
      const [targetYear, targetMonth] = BOARD_DATE.split('-').map(Number)
      const offset = (targetYear - year) * 12 + targetMonth - month
      const navigate = calendar.locator(offset < 0 ? '.ant-picker-header-prev-btn' : '.ant-picker-header-next-btn')
      for (let step = 0; step < Math.abs(offset); step++) await navigate.click()
      await page.locator(`.ant-picker-dropdown:visible td[title="${BOARD_DATE}"] .ant-picker-cell-inner`).click()

      const card = page.locator(`[data-task-center-item-key="cleaning:${TASK_ID}"]`)
      await card.getByText('TEST189-CONFLICT', { exact: true }).waitFor({ state: 'visible', timeout: 90000 })
      expect(await page.locator('.ant-picker input').first().inputValue()).toBe(BOARD_DATE)

      const assignmentRow = card.locator('xpath=ancestor::*[@data-task-center-row-assignment="enabled"][1]')
      const assignmentSelect = assignmentRow.locator('.ant-select').filter({ hasText: 'TEST 检查员 A（原安排）' })
      await assignmentSelect.click()
      await page.locator('.ant-select-dropdown:visible').getByText('TEST 检查员 B（改派目标）', { exact: true }).click()
      await assignmentRow.locator('.ant-select-selection-item').filter({ hasText: 'TEST 检查员 B（改派目标）' }).waitFor()

      await page.getByPlaceholder('搜索房号或任务...').fill('TEST-NO-MATCH')
      expect(await card.count()).toBe(0)

      const saveButton = page.getByRole('button', { name: /保\s*存\s*安\s*排/ })
      for (const conflict of conflicts) {
        const previousNotice = await latestSaveNotice(page)
        await Promise.all([
          page.waitForResponse((response) => {
            const url = new URL(response.url())
            return response.request().method() === 'POST' && url.pathname === '/api/task-center/save-board'
          }),
          saveButton.click(),
        ])
        await page.waitForFunction((previousMessage) => {
          const rows = JSON.parse(localStorage.getItem('mz-admin-notifications') || '[]')
          const current = rows.find((item: { id?: string }) => item.id === 'task-center-save-status')
          return Boolean(current?.message && current.message !== previousMessage)
        }, previousNotice.message)
        const notice = await latestSaveNotice(page)
        const toast = page.locator('.ant-message-notice-content:visible').filter({ hasText: String(notice.message || '') }).last()
        await toast.waitFor({ state: 'visible', timeout: 10000 })
        const toastText = (await toast.innerText()).trim()
        expect(notice).toMatchObject({ type: 'error', message: conflict.expected })
        expect(toastText).toContain(conflict.expected)
        expect(toastText).not.toContain(conflict.propertyId)
        expect(String(notice.message || '')).not.toContain(conflict.propertyId)
      }

      expect(saveAttempt).toBe(3)
      expect(saveBodies).toHaveLength(3)
      expect(externalAttempts).toEqual([])
      expect(unexpectedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 180000)
})
