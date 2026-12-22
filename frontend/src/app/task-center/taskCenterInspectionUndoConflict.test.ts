import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const BOARD_DATE = '2026-12-22'
const INSPECTION_PROPERTY_ID = '18919000-0000-4000-8000-000000000001'
const INSPECTION_PROPERTY_CODE = 'TEST189190-CONFLICT'
const INSPECTION_TASK_ID = '18919000-0000-4000-8000-000000000002'
const UNDO_PROPERTY_ID = '18919000-0000-4000-8000-000000000003'
const UNDO_PROPERTY_CODE = 'TEST-MZ190-UNDO'
const UNDO_TASK_ID = '18919000-0000-4000-8000-000000000004'
const INSPECTOR_A_ID = '18919000-0000-4000-8000-000000000005'
const INSPECTOR_B_ID = '18919000-0000-4000-8000-000000000006'
const CLEANER_ID = '18919000-0000-4000-8000-000000000007'
const EXECUTOR_ID = '18919000-0000-4000-8000-000000000008'
const UNDO_RECEIPT = 'TEST-MZ190-SYNTHETIC-UNDO-RECEIPT'
const EXPECTED_CONFLICT = '检查安排冲突：房源 TEST189190-CONFLICT，检查日期 2026-12-24；同一房源同一检查日期只能安排一位检查员。'

const staff = [
  { id: INSPECTOR_A_ID, name: 'TEST 检查员 A（原安排）', kind: 'inspector', is_active: true },
  { id: INSPECTOR_B_ID, name: 'TEST 检查员 B（改派目标）', kind: 'inspector', is_active: true },
  { id: CLEANER_ID, name: 'TEST 清洁员', kind: 'cleaner', is_active: true },
  { id: EXECUTOR_ID, name: 'TEST 入住执行人', kind: 'executor', is_active: true },
]

function inspectionTask() {
  return {
    item_key: `cleaning:${INSPECTION_TASK_ID}`,
    task_source: 'cleaning',
    task_id: INSPECTION_TASK_ID,
    task_ids: [INSPECTION_TASK_ID],
    active_source_ids: [INSPECTION_TASK_ID],
    inspection_action_task_id: INSPECTION_TASK_ID,
    task_kind: 'checkout_clean',
    source_type: 'cleaning_tasks',
    source_id: INSPECTION_TASK_ID,
    property_id: INSPECTION_PROPERTY_ID,
    property_code: INSPECTION_PROPERTY_CODE,
    property_region: 'TEST-MZ189190-REGION',
    status: 'assigned',
    execution_list_visible: true,
    title: INSPECTION_PROPERTY_CODE,
    detail: 'TEST MZ-189/190 组合冲突检查卡',
    summary: 'TEST MZ-189/190 组合冲突检查卡',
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
}

function undoTask(status: 'assigned' | 'keys_hung') {
  return {
    item_key: `cleaning:${UNDO_TASK_ID}`,
    task_source: 'cleaning',
    task_id: UNDO_TASK_ID,
    task_ids: [UNDO_TASK_ID],
    active_source_ids: [UNDO_TASK_ID],
    inspection_action_task_id: UNDO_TASK_ID,
    task_kind: 'checkin_clean',
    source_type: 'cleaning_tasks',
    source_id: UNDO_TASK_ID,
    property_id: UNDO_PROPERTY_ID,
    property_code: UNDO_PROPERTY_CODE,
    property_region: 'TEST-MZ189190-REGION',
    title: UNDO_PROPERTY_CODE,
    detail: 'TEST MZ-189/190 组合冲突撤销卡',
    summary: 'TEST MZ-189/190 组合冲突撤销卡',
    task_date: '2026-12-23',
    status,
    assignee_id: EXECUTOR_ID,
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
}

function taskCenterDay(keysHungSaved: boolean) {
  const inspectionRow = {
    row_key: 'region:TEST-MZ189190-INSPECTION',
    row_title: 'TEST 检查冲突行',
    row_type: 'region',
    row_order: 10,
    assignments: { inspector_id: INSPECTOR_A_ID },
    subrow_order: ['subrow:inspection'],
    subrows: [{ subrow_key: 'subrow:inspection', tasks: [inspectionTask()] }],
  }
  const undoRow = {
    row_key: 'region:TEST-MZ189190-UNDO',
    row_title: 'TEST 撤销行',
    row_type: 'region',
    row_order: 20,
    assignments: {},
    subrow_order: ['subrow:undo'],
    subrows: [{ subrow_key: 'subrow:undo', tasks: [undoTask(keysHungSaved ? 'keys_hung' : 'assigned')] }],
  }
  return {
    date: BOARD_DATE,
    rows: [inspectionRow, undoRow],
    property_followups: [],
    region_rows: [inspectionRow, undoRow],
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

async function latestSaveNotice(page: Page): Promise<{ type?: string; message?: string }> {
  return page.evaluate(() => {
    const rows = JSON.parse(localStorage.getItem('mz-admin-notifications') || '[]')
    return rows.find((item: { id?: string }) => item.id === 'task-center-save-status') || {}
  })
}

async function waitForAriaChecked(locator: Locator, expected: 'true' | 'false', timeoutMs = 30_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await locator.getAttribute('aria-checked') === expected) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`switch did not reach aria-checked=${expected}`)
}

describe('MZ-189 + MZ-190 combined save error routing', () => {
  it('keeps the inspection conflict identity and dirty draft when the same save also contains a safe undo', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz189190-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const externalAttempts: string[] = []
    const unexpectedWrites: string[] = []
    const saveBodies: any[] = []
    let dayReads = 0
    let peerReads = 0
    let keysHungSaved = false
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
          COMMIT_REF: 'mz189190-synthetic-page-regression',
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
          const body = request.postDataJSON()
          saveBodies.push(body)
          if (saveBodies.length === 1) {
            keysHungSaved = true
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: true,
                changed_tasks: { cleaning: 1, work: 0, total: 1 },
                push_notifications: { recipients: 0 },
                layout_changed: false,
                keys_hung_undo_receipts: [{ task_id: UNDO_TASK_ID, receipt: UNDO_RECEIPT }],
              }),
            })
          } else {
            await route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                message: `同一房源同一检查日期只能有一位有效检查人员：${INSPECTION_PROPERTY_ID} · 2026-12-24`,
                code: 'inspection_assignment_property_date_conflict',
                property_id: INSPECTION_PROPERTY_ID,
                service_date: '2026-12-24',
                existing_inspector_id: INSPECTOR_A_ID,
                requested_inspector_id: INSPECTOR_B_ID,
              }),
            })
          }
          return
        }
        if (!['GET', 'HEAD'].includes(request.method())) {
          unexpectedWrites.push(`${request.method()} ${url.pathname}`)
          await route.abort('blockedbyclient')
          return
        }
        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') {
          dayReads += 1
          body = taskCenterDay(keysHungSaved)
        } else if (url.pathname === '/api/cleaning/tasks') {
          peerReads += 1
          body = [{
            id: UNDO_TASK_ID,
            property_id: UNDO_PROPERTY_ID,
            task_type: 'checkin_clean',
            task_date: '2026-12-23',
            status: keysHungSaved ? 'keys_hung' : 'assigned',
          }]
        } else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') body = staff
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = [
          { id: INSPECTION_PROPERTY_ID, code: INSPECTION_PROPERTY_CODE, region: 'TEST-MZ189190-REGION' },
          { id: UNDO_PROPERTY_ID, code: UNDO_PROPERTY_CODE, region: 'TEST-MZ189190-REGION' },
        ]
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'TEST-mz189190-admin', role: 'admin', name: 'TEST MZ-189/190 Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      let undoCard = page.locator(`[data-task-center-item-key="cleaning:${UNDO_TASK_ID}"]`)
      await undoCard.waitFor({ state: 'visible', timeout: 90_000 })
      await undoCard.click()
      let detail = page.getByRole('dialog').filter({ hasText: '任务详情' })
      await detail.waitFor({ state: 'visible', timeout: 30_000 })
      let targetCopy = detail.getByText(`本次目标：${UNDO_PROPERTY_CODE} · 入住 2026-12-23`, { exact: false })
      let keysHungSwitch = targetCopy.locator('..').locator('button.ant-switch')
      await keysHungSwitch.click()
      await waitForAriaChecked(keysHungSwitch, 'true')
      await detail.getByRole('button', { name: '应用修改' }).click()
      await detail.waitFor({ state: 'hidden', timeout: 30_000 })

      const saveButton = page.getByRole('button', { name: /保\s*存\s*安\s*排/ })
      await Promise.all([
        page.waitForResponse((response) => new URL(response.url()).pathname === '/api/task-center/save-board'),
        saveButton.click(),
      ])
      await page.getByText(new RegExp(`任务安排已保存；已挂钥匙：${UNDO_PROPERTY_CODE}`)).waitFor({ state: 'visible', timeout: 30_000 })
      await page.waitForFunction((taskId) => (
        document.querySelector(`[data-task-center-item-key="cleaning:${taskId}"]`)?.textContent?.includes('已挂钥匙')
      ), UNDO_TASK_ID)
      expect(saveBodies).toHaveLength(1)
      expect(saveBodies[0].cleaning_assignments).toEqual([
        expect.objectContaining({ task_id: UNDO_TASK_ID, status_action: 'set_keys_hung' }),
      ])

      const inspectionCard = page.locator(`[data-task-center-item-key="cleaning:${INSPECTION_TASK_ID}"]`)
      const assignmentRow = inspectionCard.locator('xpath=ancestor::*[@data-task-center-row-assignment="enabled"][1]')
      const assignmentSelect = assignmentRow.locator('.ant-select').filter({ hasText: 'TEST 检查员 A（原安排）' })
      await assignmentSelect.click()
      await page.locator('.ant-select-dropdown:visible').getByText('TEST 检查员 B（改派目标）', { exact: true }).click()
      await assignmentRow.locator('.ant-select-selection-item').filter({ hasText: 'TEST 检查员 B（改派目标）' }).waitFor()

      undoCard = page.locator(`[data-task-center-item-key="cleaning:${UNDO_TASK_ID}"]`)
      await undoCard.click()
      detail = page.getByRole('dialog').filter({ hasText: '任务详情' })
      await detail.waitFor({ state: 'visible', timeout: 30_000 })
      targetCopy = detail.getByText(`本次目标：${UNDO_PROPERTY_CODE} · 入住 2026-12-23`, { exact: false })
      expect(await targetCopy.innerText()).toContain('当前页面保留本次成功操作回执')
      keysHungSwitch = targetCopy.locator('..').locator('button.ant-switch')
      await waitForAriaChecked(keysHungSwitch, 'true')
      await keysHungSwitch.click()
      await waitForAriaChecked(keysHungSwitch, 'false')
      await detail.getByRole('button', { name: '应用修改' }).click()
      await detail.waitFor({ state: 'hidden', timeout: 30_000 })

      const readsBeforeConflict = dayReads
      const previousNotice = await latestSaveNotice(page)
      await Promise.all([
        page.waitForResponse((response) => new URL(response.url()).pathname === '/api/task-center/save-board'),
        saveButton.click(),
      ])
      await page.waitForFunction((previousMessage) => {
        const rows = JSON.parse(localStorage.getItem('mz-admin-notifications') || '[]')
        const current = rows.find((item: { id?: string }) => item.id === 'task-center-save-status')
        return Boolean(current?.message && current.message !== previousMessage)
      }, previousNotice.message)

      const notice = await latestSaveNotice(page)
      expect(notice).toMatchObject({ type: 'error', message: EXPECTED_CONFLICT })
      const toast = page.locator('.ant-message-notice-content:visible').filter({ hasText: EXPECTED_CONFLICT }).last()
      await toast.waitFor({ state: 'visible', timeout: 10_000 })
      expect(String(notice.message || '')).not.toContain(INSPECTION_PROPERTY_ID)
      expect(String(notice.message || '')).not.toContain('撤销结果未确认')
      expect(String(notice.message || '')).not.toContain('已刷新服务器状态')
      expect(dayReads).toBe(readsBeforeConflict)
      expect(saveBodies).toHaveLength(2)
      expect(saveBodies[1].cleaning_assignments).toEqual(expect.arrayContaining([
        expect.objectContaining({
          task_id: INSPECTION_TASK_ID,
          inspector_id: INSPECTOR_B_ID,
          inspector_assignment_action: 'assign',
        }),
        expect.objectContaining({
          task_id: UNDO_TASK_ID,
          status_action: 'clear_keys_hung',
          keys_hung_undo_receipt: UNDO_RECEIPT,
        }),
      ]))
      await assignmentRow.locator('.ant-select-selection-item').filter({ hasText: 'TEST 检查员 B（改派目标）' }).waitFor()
      await page.waitForTimeout(300)
      expect(saveBodies).toHaveLength(2)

      console.info(`MZ189190_NETWORK_EVIDENCE day_reads=${dayReads} peer_reads=${peerReads} save_requests=${saveBodies.length} external_attempts=${externalAttempts.length} page_errors=${pageErrors.length}`)
      expect(peerReads).toBe(1)
      expect(externalAttempts).toEqual([])
      expect(unexpectedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 180_000)
})
