import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const currentTaskId = 'TEST-checkin-20261224'
const peerTaskId = 'TEST-checkin-20261225'
const propertyId = 'TEST-property-mz190'
const propertyCode = 'TEST-MZ190'
const boardDate = '2026-12-22'

function taskCenterDay(status = 'assigned') {
  const task = {
    item_key: `cleaning:${currentTaskId}`,
    task_source: 'cleaning',
    task_id: currentTaskId,
    task_ids: [currentTaskId],
    active_source_ids: [currentTaskId],
    inspection_action_task_id: currentTaskId,
    task_kind: 'checkin_clean',
    source_type: 'cleaning_tasks',
    source_id: currentTaskId,
    property_id: propertyId,
    property_code: propertyCode,
    property_region: 'TEST-Melbourne',
    title: propertyCode,
    detail: 'TEST-MZ-190 纯入住合成样本',
    summary: 'TEST-MZ-190 纯入住合成样本',
    task_date: '2026-12-24',
    status,
    assignee_id: 'TEST-executor-mz190',
    cleaner_id: null,
    inspector_id: null,
    inspection_mode: 'same_day',
    inspection_scope: 'inspect_and_hang',
    inspection_due_date: null,
    can_configure_inspection: true,
    execution_list_visible: true,
    temporarily_skipped: false,
    display_conflicts: [],
    display_state: {
      status_key: status,
      status_label: status === 'keys_hung' ? '已挂钥匙' : '已分配',
      status_tone: status === 'keys_hung' ? 'success' : 'info',
      badges: [],
      task_semantics: {
        is_pure_checkin: true,
        is_cleaning_execution: false,
        is_key_handover: true,
        requires_cleaner: false,
        can_configure_inspection: true,
        is_keys_hung: status === 'keys_hung',
      },
    },
  }
  const row = {
    row_key: 'region:TEST-Melbourne',
    row_title: 'TEST-Melbourne',
    row_type: 'region',
    row_order: 1,
    assignments: {},
    subrow_order: ['subrow:default'],
    subrows: [{ subrow_key: 'subrow:default', tasks: [task] }],
  }
  return {
    date: boardDate,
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
}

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
      request.setTimeout(1_500, () => request.destroy())
    }
    poll()
  })
}

describe('MZ-190 task-center keys-hung target guard', () => {
  it('shows the card target, confirms a same-property future check-in, and saves only the current card id', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz190-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const saveRequests: any[] = []
    let externalRequestAttempts = 0
    let peerChecks = 0
    let saved = false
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
          COMMIT_REF: 'mz190-synthetic-page-regression',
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
      context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      await context.addCookies([{ name: 'auth', value: token, url: base, sameSite: 'Lax' }])
      await context.route('**/*', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
          externalRequestAttempts += 1
          await route.abort('blockedbyclient')
          return
        }
        if (!url.pathname.startsWith('/api/')) {
          await route.continue()
          return
        }

        if (request.method() === 'POST' && url.pathname === '/api/task-center/save-board') {
          const payload = request.postDataJSON()
          saveRequests.push(payload)
          saved = true
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, changed_tasks: { cleaning: 1, work: 0, total: 1 }, push_notifications: { recipients: 0 }, layout_changed: false }),
          })
          return
        }
        if (!['GET', 'HEAD'].includes(request.method())) {
          await route.abort('blockedbyclient')
          return
        }

        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') body = taskCenterDay(saved ? 'keys_hung' : 'assigned')
        else if (url.pathname === '/api/cleaning/tasks') {
          peerChecks += 1
          body = [
            { id: currentTaskId, property_id: propertyId, task_type: 'checkin_clean', task_date: '2026-12-24', status: 'assigned' },
            { id: peerTaskId, property_id: propertyId, task_type: 'checkin_clean', task_date: '2026-12-25', status: 'pending' },
            { id: 'TEST-other-property', property_id: 'TEST-other-property', task_type: 'checkin_clean', task_date: '2026-12-26', status: 'pending' },
          ]
        } else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') body = [
          { id: 'TEST-executor-mz190', name: 'TEST-MZ-190 执行人', kind: 'executor', is_active: true },
        ]
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = [{ id: propertyId, code: propertyCode, region: 'TEST-Melbourne' }]
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'TEST-mz190-admin', role: 'admin', name: 'TEST-MZ-190 Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      const card = page.locator(`[data-task-center-item-key="cleaning:${currentTaskId}"]`)
      await card.waitFor({ state: 'visible', timeout: 90_000 })
      const boardDateInput = page.locator('.ant-picker input').first()
      await boardDateInput.waitFor({ state: 'visible', timeout: 90_000 })
      await boardDateInput.click()
      const calendar = page.locator('.ant-picker-dropdown:visible')
      const visibleDay = await calendar.locator('td.ant-picker-cell-in-view[title]').first().getAttribute('title')
      if (!visibleDay || !/^\d{4}-\d{2}-\d{2}$/.test(visibleDay)) throw new Error('Cannot identify the displayed calendar month')
      const [year, month] = visibleDay.split('-').map(Number)
      const [targetYear, targetMonth] = boardDate.split('-').map(Number)
      const offset = (targetYear - year) * 12 + targetMonth - month
      const navigate = calendar.locator(offset < 0 ? '.ant-picker-header-prev-btn' : '.ant-picker-header-next-btn')
      for (let step = 0; step < Math.abs(offset); step++) await navigate.click()
      await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url())
          return response.request().method() === 'GET'
            && url.pathname === '/api/task-center/day'
            && url.searchParams.get('date') === boardDate
        }),
        page.locator(`.ant-picker-dropdown:visible td[title="${boardDate}"] .ant-picker-cell-inner`).click(),
      ])
      expect(await boardDateInput.inputValue()).toBe(boardDate)

      await card.waitFor({ state: 'visible', timeout: 90_000 })
      await card.click()
      const detail = page.getByRole('dialog').filter({ hasText: '任务详情' })
      await detail.waitFor({ state: 'visible', timeout: 30_000 })
      const targetCopy = detail.getByText(`本次目标：${propertyCode} · 入住 2026-12-24`, { exact: false })
      await targetCopy.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await targetCopy.innerText()).not.toContain('2026-12-22')

      const keysHungSwitch = targetCopy.locator('..').locator('button.ant-switch')
      await keysHungSwitch.click()
      const confirmation = page.getByRole('dialog').filter({ hasText: '确认标记已挂钥匙？' })
      await confirmation.waitFor({ state: 'visible', timeout: 30_000 })
      const confirmationText = (await confirmation.innerText()).replace(/\s+/g, ' ')
      expect(confirmationText).toContain(`${propertyCode} · 入住 2026-12-24`)
      expect(confirmationText).toContain('2026-12-25')
      await page.keyboard.press('Escape')
      await confirmation.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await keysHungSwitch.getAttribute('aria-checked')).toBe('false')
      expect(saveRequests).toHaveLength(0)

      await keysHungSwitch.click()
      await confirmation.waitFor({ state: 'visible', timeout: 30_000 })
      await page.keyboard.press('Enter')
      await confirmation.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await keysHungSwitch.getAttribute('aria-checked')).toBe('true')
      await detail.getByRole('button', { name: '应用修改' }).click()
      await detail.waitFor({ state: 'hidden', timeout: 30_000 })

      const saveButton = page.getByRole('button', { name: '保存安排' })
      await saveButton.click()
      await page.getByText(`任务安排已保存；已挂钥匙：${propertyCode} · 入住 2026-12-24`, { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })

      expect(peerChecks).toBe(2)
      expect(saveRequests).toHaveLength(1)
      expect(saveRequests[0].date).toBe(boardDate)
      expect(saveRequests[0].date).not.toBe('2026-12-24')
      expect(saveRequests[0].cleaning_assignments).toEqual([
        expect.objectContaining({ task_id: currentTaskId, status_action: 'set_keys_hung' }),
      ])
      expect(saveRequests[0].cleaning_assignments).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ task_id: peerTaskId }),
      ]))
      console.info(`MZ190_NETWORK_EVIDENCE peer_checks=${peerChecks} save_requests=${saveRequests.length} external_attempts=${externalRequestAttempts} page_errors=${pageErrors.length}`)
      expect(externalRequestAttempts).toBe(0)
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 180_000)
})
