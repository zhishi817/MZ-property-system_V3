import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const taskId = 'property_maintenance:TEST-MZ191-MAINT-001'
const sourceId = 'TEST-MZ191-MAINT-001'
const staffId = 'TEST-MZ191-STAFF-001'
const staffName = 'TEST-MZ-191 执行人'
const token = 'mz191-synthetic-loopback-token'

function followupTask(assigned: boolean) {
  return {
    item_key: `followup:property_maintenance:${sourceId}`,
    task_source: 'work',
    task_id: taskId,
    task_ids: [taskId],
    task_kind: 'maintenance',
    source_type: 'property_maintenance',
    source_id: sourceId,
    property_id: 'TEST-MZ191-PROPERTY-001',
    property_code: 'TEST191',
    property_region: 'TEST-Melbourne',
    status: assigned ? 'assigned' : 'todo',
    title: 'TEST191',
    detail: 'TEST 正常维修待办',
    summary: 'TEST 正常维修待办',
    followup_preview: { area: 'TEST 合成区域', summary: 'TEST 正常维修待办', photo_count: 0 },
    followup_submitted_at: '2026-12-21T09:00:00+11:00',
    task_date: '2026-12-22',
    assignee_id: assigned ? staffId : null,
    cleaner_id: null,
    inspector_id: null,
    urgency: 'medium',
    scheduled_at: null,
    display_conflicts: [],
    management_actions: [{ id: 'assign_executor', label: '分配执行人', enabled: true }],
    display_state: {
      status_key: assigned ? 'assigned' : 'todo',
      status_label: assigned ? '已安排' : '待分配',
      status_tone: assigned ? 'normal' : 'pending',
      badges: [],
    },
  }
}

function taskCenterDay(assigned: boolean) {
  return {
    date: '2026-12-22',
    rows: [],
    property_followups: [followupTask(assigned)],
    region_rows: [],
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

type LayoutMetrics = {
  viewportWidth: number
  card: { left: number; right: number; width: number; clientWidth: number; scrollWidth: number }
  status: { left: number; right: number; width: number }
  select: { left: number; right: number; width: number }
  detail: { left: number; right: number; width: number }
}

async function layoutMetrics(page: Page, card: Locator): Promise<LayoutMetrics> {
  const status = card.getByText('待分配', { exact: true })
  const select = card.locator('.ant-select').first()
  const detail = card.getByRole('button', { name: /详情/ })
  const [cardBox, statusBox, selectBox, detailBox] = await Promise.all([
    card.boundingBox(), status.boundingBox(), select.boundingBox(), detail.boundingBox(),
  ])
  if (!cardBox || !statusBox || !selectBox || !detailBox) throw new Error('MZ-191 layout element was not measurable')
  const widths = await card.evaluate((element) => ({
    clientWidth: (element as HTMLElement).clientWidth,
    scrollWidth: (element as HTMLElement).scrollWidth,
  }))
  return {
    viewportWidth: page.viewportSize()?.width || 0,
    card: { left: cardBox.x, right: cardBox.x + cardBox.width, width: cardBox.width, ...widths },
    status: { left: statusBox.x, right: statusBox.x + statusBox.width, width: statusBox.width },
    select: { left: selectBox.x, right: selectBox.x + selectBox.width, width: selectBox.width },
    detail: { left: detailBox.x, right: detailBox.x + detailBox.width, width: detailBox.width },
  }
}

function expectContained(metrics: LayoutMetrics) {
  for (const child of [metrics.status, metrics.select, metrics.detail]) {
    expect(child.left).toBeGreaterThanOrEqual(metrics.card.left - 0.5)
    expect(child.right).toBeLessThanOrEqual(metrics.card.right + 0.5)
  }
  expect(metrics.card.scrollWidth).toBeLessThanOrEqual(metrics.card.clientWidth + 1)
}

describe('MZ-191 task-center property follow-up card layout', () => {
  it('keeps the unassigned status and executor control inside the maintenance card at desktop and narrow widths', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const saveRequests: any[] = []
    let externalRequestAttempts = 0
    let assigned = false
    let next: ChildProcess | null = null
    let browser: Browser | null = null
    let context: BrowserContext | null = null
    const lease = await acquireTaskCenterBrowserLease(sourceRoot)
    const evidenceDir = String(process.env.MZ191_EVIDENCE_DIR || '').trim()
    try {
      next = spawn(process.execPath, [path.join(sourceRoot, 'node_modules/next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], {
        cwd: sourceRoot,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_API_BASE_URL: apiBase,
          NEXT_PUBLIC_API_BASE_DEV: apiBase,
          COMMIT_REF: 'mz191-synthetic-page-regression',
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
          assigned = true
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, changed_tasks: { cleaning: 0, work: 1, total: 1 }, push_notifications: { recipients: 0 }, layout_changed: false }),
          })
          return
        }
        if (!['GET', 'HEAD'].includes(request.method())) {
          await route.abort('blockedbyclient')
          return
        }
        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') body = taskCenterDay(assigned)
        else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'maintenance_executor') body = [
          { id: staffId, name: staffName, kind: 'maintenance', is_active: true },
        ]
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'TEST-MZ191-ADMIN', role: 'admin', name: 'TEST-MZ-191 Admin' }
        else if (url.pathname === '/api/version') body = { frontend: '044696b', backend: '044696b', environment: 'synthetic' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      const card = page.locator(`[data-property-followup-item-key="followup:property_maintenance:${sourceId}"]`)
      await card.waitFor({ state: 'visible', timeout: 90_000 })
      await card.getByText('待分配', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      await card.getByText('选择执行人（不安排则保持待分配）', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })

      const desktop = await layoutMetrics(page, card)
      expectContained(desktop)
      if (evidenceDir) {
        fs.mkdirSync(evidenceDir, { recursive: true })
        await card.screenshot({ path: path.join(evidenceDir, 'mz191-card-1440.png') })
      }

      await page.setViewportSize({ width: 720, height: 1000 })
      await card.waitFor({ state: 'visible', timeout: 30_000 })
      const narrow = await layoutMetrics(page, card)
      expectContained(narrow)
      if (evidenceDir) await card.screenshot({ path: path.join(evidenceDir, 'mz191-card-720.png') })

      const executorSelect = card.locator('.ant-select').first()
      await executorSelect.click()
      await page.getByText(staffName, { exact: true }).click()
      await executorSelect.locator('.ant-select-selection-item', { hasText: staffName }).waitFor({ state: 'visible', timeout: 30_000 })
      await page.getByRole('button', { name: '保存安排' }).click()
      await page.getByText('任务安排已保存', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      await executorSelect.locator('.ant-select-selection-item', { hasText: staffName }).waitFor({ state: 'visible', timeout: 30_000 })

      expect(saveRequests).toHaveLength(1)
      expect(saveRequests[0].work_assignments).toEqual([
        expect.objectContaining({ task_id: taskId, assignee_id: staffId, assignee_assignment_action: 'assign' }),
      ])
      expect(externalRequestAttempts).toBe(0)
      expect(pageErrors).toEqual([])
      console.info(`MZ191_LAYOUT_EVIDENCE desktop_card=${desktop.card.width.toFixed(2)} desktop_status_overflow=${Math.max(0, desktop.status.right - desktop.card.right).toFixed(2)} desktop_select_overflow=${Math.max(0, desktop.select.right - desktop.card.right).toFixed(2)} narrow_card=${narrow.card.width.toFixed(2)} narrow_status_overflow=${Math.max(0, narrow.status.right - narrow.card.right).toFixed(2)} narrow_select_overflow=${Math.max(0, narrow.select.right - narrow.card.right).toFixed(2)} saves=${saveRequests.length} external_attempts=${externalRequestAttempts} page_errors=${pageErrors.length}`)
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 180_000)
})
