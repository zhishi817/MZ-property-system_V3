import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

type SyntheticTaskArgs = {
  id: string
  title: string
  cleaner: string
  inspector: string
  order: number
  assignee?: string | null
  checkinOnly?: boolean
  merged?: boolean
  urgent?: boolean
}

const staff = [
  { id: 'cleaner-tang', name: 'TEST-合成清洁员 Tang', kind: 'cleaner', is_active: true },
  { id: 'cleaner-ada', name: 'TEST-合成清洁员 Ada', kind: 'cleaner', is_active: true },
  { id: 'cleaner-other', name: 'TEST-合成清洁员 Other', kind: 'cleaner', is_active: true },
  { id: 'cleaner-checkin-a', name: 'TEST-合成入住来源 A', kind: 'cleaner', is_active: true },
  { id: 'cleaner-checkin-b', name: 'TEST-合成入住来源 B', kind: 'cleaner', is_active: true },
  { id: 'ins-flora', name: 'TEST-合成检查员 Flora', kind: 'inspector', is_active: true },
  { id: 'ins-second', name: 'TEST-合成检查员 Second', kind: 'inspector', is_active: true },
]

function task({
  id,
  title,
  cleaner,
  inspector,
  order,
  assignee = cleaner,
  checkinOnly = false,
  merged = false,
  urgent = false,
}: SyntheticTaskArgs) {
  return {
    item_key: `cleaning:${id}`,
    task_source: 'cleaning',
    task_id: id,
    task_ids: [id],
    source_type: 'cleaning_tasks',
    source_id: id,
    task_kind: checkinOnly ? 'checkin_clean' : 'checkout_clean',
    title,
    detail: 'MZ-143 TEST-纯合成混合卡型样本',
    summary: 'MZ-143 TEST-纯合成混合卡型样本',
    task_date: '2026-12-18',
    property_code: title,
    property_region: 'TEST-合成区域',
    status: 'assigned',
    urgency: urgent ? 'urgent' : 'medium',
    cleaner_id: cleaner,
    assignee_id: assignee,
    inspector_id: inspector,
    inspection_mode: 'same_day',
    inspection_scope: 'full',
    can_configure_inspection: true,
    deferred_inspection_merged: merged,
    sort_index_cleaner: order,
    sort_index_inspector: order,
    sort_index: checkinOnly ? order : null,
    scheduled_at: null,
    temporarily_skipped: false,
    display_conflicts: [],
    management_actions: [],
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
    row_key: 'group:ins-flora',
    row_title: 'TEST-合成检查员 Flora',
    row_type: 'final_group',
    row_order: 1,
    assignments: { inspector_id: 'ins-flora' },
    subrow_order: ['flora-first', 'flora-second'],
    subrows: [
      {
        subrow_key: 'flora-first',
        tasks: [
          task({ id: 'flora-tang-ordinary', title: 'TEST-Flora-Tang-普通', cleaner: 'cleaner-tang', inspector: 'ins-flora', order: 11 }),
          task({ id: 'flora-ada-urgent', title: 'TEST-Flora-Ada-优先任务', cleaner: 'cleaner-ada', inspector: 'ins-flora', order: 12, urgent: true }),
          task({ id: 'flora-tang-merged', title: 'TEST-Flora-Tang-入住合并', cleaner: 'cleaner-other', assignee: 'cleaner-tang', inspector: 'ins-flora', order: 13, checkinOnly: true, merged: true }),
        ],
      },
      {
        subrow_key: 'flora-second',
        tasks: [
          task({ id: 'flora-no-assignee-a', title: 'TEST-Flora-无执行人-A', cleaner: 'cleaner-checkin-a', assignee: null, inspector: 'ins-flora', order: 14, checkinOnly: true }),
          task({ id: 'flora-other-ordinary', title: 'TEST-Flora-Other-普通', cleaner: 'cleaner-other', inspector: 'ins-flora', order: 15 }),
          task({ id: 'flora-no-assignee-b', title: 'TEST-Flora-无执行人-B', cleaner: 'cleaner-checkin-b', assignee: null, inspector: 'ins-flora', order: 16, checkinOnly: true }),
        ],
      },
    ],
  },
  {
    row_key: 'group:ins-second',
    row_title: 'TEST-合成检查员 Second',
    row_type: 'final_group',
    row_order: 2,
    assignments: { inspector_id: 'ins-second' },
    subrow_order: ['second-only'],
    subrows: [
      {
        subrow_key: 'second-only',
        tasks: [
          task({ id: 'second-tang-ordinary', title: 'TEST-Second-Tang-普通', cleaner: 'cleaner-tang', inspector: 'ins-second', order: 21 }),
        ],
      },
    ],
  },
]

const day = {
  date: '2026-12-18',
  rows,
  property_followups: [],
  region_rows: [],
  final_group_rows: rows,
  deferred_rows: [],
  entry_readiness: {
    ready_for_final_grouping: true,
    unresolved_primary_count: 0,
    pending_inspection_count: 0,
    skipped_count: 0,
  },
}

const expectedTitles = [
  'TEST-Flora-Tang-普通',
  'TEST-Flora-Tang-入住合并',
  'TEST-Flora-Ada-优先任务',
  'TEST-Flora-无执行人-A',
  'TEST-Flora-无执行人-B',
  'TEST-Flora-Other-普通',
  'TEST-Second-Tang-普通',
]

const expectedSavedItemOrder = [
  'group:ins-flora:1:flora-ada-urgent',
  'group:ins-flora:2:flora-tang-merged',
  'group:ins-flora:3:flora-no-assignee-a',
  'group:ins-flora:4:flora-tang-ordinary',
  'group:ins-flora:5:flora-other-ordinary',
  'group:ins-flora:6:flora-no-assignee-b',
  'group:ins-second:1:second-tang-ordinary',
]

const expectedRefreshedTitles = [
  'TEST-Flora-Ada-优先任务',
  'TEST-Flora-Tang-入住合并',
  'TEST-Flora-Tang-普通',
  'TEST-Flora-无执行人-A',
  'TEST-Flora-无执行人-B',
  'TEST-Flora-Other-普通',
  'TEST-Second-Tang-普通',
]

const expectedRefreshedItemKeys = [
  'cleaning:flora-ada-urgent',
  'cleaning:flora-tang-merged',
  'cleaning:flora-tang-ordinary',
  'cleaning:flora-no-assignee-a',
  'cleaning:flora-no-assignee-b',
  'cleaning:flora-other-ordinary',
  'cleaning:second-tang-ordinary',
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

async function cardSnapshot(page: Page) {
  return page.locator('[draggable="true"]').evaluateAll((elements) => elements.map((element) => ({
    itemKey: String(element.getAttribute('data-task-center-item-key') || ''),
    title: String(element.getAttribute('title') || '').split('\n')[0],
    text: String(element.textContent || '').replace(/\s+/g, ' ').trim(),
  })))
}

describe('MZ-143 mixed task-center card assignee adjacency page wiring', () => {
  it('groups by the person shown on mixed cards without crossing inspector rows and preserves save/refresh data', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz143-mixed-synthetic-loopback-token'
    const nextLogs: string[] = []
    const savePayloads: Array<Record<string, unknown>> = []
    const blockedWrites: string[] = []
    const originalTasksById = new Map(rows.flatMap((row) => row.subrows.flatMap((subrow) => (
      subrow.tasks.map((item) => [item.task_id, item] as const)
    ))))
    let persistedRows: typeof rows = structuredClone(rows)
    let dayReadCount = 0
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
          COMMIT_REF: 'mz143-mixed-synthetic-page-regression',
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
          await route.abort('blockedbyclient')
          return
        }
        if (!url.pathname.startsWith('/api/')) {
          await route.continue()
          return
        }
        if (request.method() === 'POST' && url.pathname === '/api/task-center/save-board') {
          const payload = JSON.parse(request.postData() || '{}') as Record<string, unknown>
          savePayloads.push(payload)
          const layoutRows = Array.isArray(payload.rows) ? payload.rows as Array<Record<string, unknown>> : []
          const layoutItems = Array.isArray(payload.items) ? payload.items as Array<Record<string, unknown>> : []
          const rowAssignments = Array.isArray(payload.row_assignments)
            ? payload.row_assignments as Array<Record<string, unknown>>
            : []
          if (!layoutRows.length || layoutItems.length !== originalTasksById.size) {
            throw new Error('Synthetic save payload did not contain the complete board layout')
          }
          const assignmentsByRow = new Map(rowAssignments.map((item) => [
            String(item.row_key || ''),
            item.assignments as Record<string, unknown> | undefined,
          ]))
          persistedRows = layoutRows
            .slice()
            .sort((left, right) => Number(left.row_order || 0) - Number(right.row_order || 0))
            .map((layoutRow) => {
              const rowKey = String(layoutRow.row_key || '')
              const originalRow = rows.find((item) => item.row_key === rowKey)
              if (!originalRow) throw new Error(`Synthetic save referenced unknown row: ${rowKey}`)
              const savedTasks = layoutItems
                .filter((item) => String(item.row_key || '') === rowKey)
                .sort((left, right) => Number(left.item_order || 0) - Number(right.item_order || 0))
                .map((item) => {
                  const taskId = String(item.task_id || '')
                  const originalTask = originalTasksById.get(taskId)
                  if (!originalTask) throw new Error(`Synthetic save referenced unknown task: ${taskId}`)
                  return structuredClone(originalTask)
                })
              return {
                ...structuredClone(originalRow),
                row_order: Number(layoutRow.row_order || originalRow.row_order),
                assignments: structuredClone(assignmentsByRow.get(rowKey) || originalRow.assignments),
                subrow_order: ['persisted-layout'],
                subrows: [{ subrow_key: 'persisted-layout', tasks: savedTasks }],
              }
            }) as typeof rows
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, changed_tasks: { total: 0 }, layout_changed: true }),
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
          dayReadCount += 1
          body = {
            ...day,
            rows: structuredClone(persistedRows),
            final_group_rows: structuredClone(persistedRows),
          }
        }
        else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') body = staff
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'mz143-synthetic-admin', role: 'admin', name: 'TEST-MZ-143 Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.getByText('TEST-Flora-Tang-普通', { exact: true }).waitFor({ state: 'visible', timeout: 90000 })
      await page.getByText('TEST-Second-Tang-普通', { exact: true }).waitFor({ state: 'visible', timeout: 30000 })

      const beforeSave = await cardSnapshot(page)
      expect(beforeSave.map((card) => card.title)).toEqual(expectedTitles)
      const urgentCard = page.locator('[data-task-center-item-key="cleaning:flora-ada-urgent"]')
      const urgentBadge = urgentCard.getByText('急单', { exact: true })
      expect(await urgentCard.getAttribute('title')).not.toContain('急单')
      expect(await urgentBadge.count()).toBe(1)
      expect(await urgentBadge.isVisible()).toBe(true)
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-Tang-普通')?.text).toContain('清洁顺序 11')
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-Tang-入住合并')?.text).toContain('执行顺序 13')
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-无执行人-A')?.text).toContain('执行顺序 14')
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-无执行人-A')?.text).toContain('TEST-合成检查员 Flora')
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-无执行人-B')?.text).toContain('执行顺序 16')
      expect(beforeSave.find((card) => card.title === 'TEST-Flora-无执行人-B')?.text).toContain('TEST-合成检查员 Flora')
      expect(beforeSave.find((card) => card.title === 'TEST-Second-Tang-普通')?.text).toContain('清洁顺序 21')

      const source = page.locator('[draggable="true"]').filter({ hasText: 'TEST-Flora-Tang-普通' }).first()
      const target = page.locator('[draggable="true"]').filter({ hasText: 'TEST-Flora-Other-普通' }).first()
      const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
      await source.dispatchEvent('dragstart', { dataTransfer })
      await target.dispatchEvent('dragover', { dataTransfer })
      await target.dispatchEvent('drop', { dataTransfer })
      await source.dispatchEvent('dragend', { dataTransfer })
      await page.waitForTimeout(500)
      expect(await page.getByRole('button', { name: '保存安排' }).isEnabled()).toBe(true)
      await page.getByRole('button', { name: '保存安排' }).click()
      await page.getByText('任务安排已保存', { exact: true }).waitFor({ state: 'visible', timeout: 30000 })
      expect(savePayloads).toHaveLength(1)

      const savePayload = savePayloads[0]
      const items = Array.isArray(savePayload.items) ? savePayload.items as Array<Record<string, unknown>> : []
      expect(items.map((item) => `${String(item.row_key)}:${String(item.item_order)}:${String(item.task_id)}`)).toEqual(expectedSavedItemOrder)
      const savedIds = items.map((item) => String(item.task_id)).sort()
      const expectedIds = rows.flatMap((row) => row.subrows.flatMap((subrow) => subrow.tasks.map((item) => item.task_id))).sort()
      expect(savedIds).toEqual(expectedIds)
      expect(savePayload.cleaning_assignments).toEqual([])
      const rowAssignments = Array.isArray(savePayload.row_assignments)
        ? savePayload.row_assignments as Array<{ row_key?: string; assignments?: { inspector_id?: string | null } }>
        : []
      expect(rowAssignments.map((item) => [item.row_key, item.assignments?.inspector_id ?? null])).toEqual([
        ['group:ins-flora', 'ins-flora'],
        ['group:ins-second', 'ins-second'],
      ])

      const dayReadsBeforeReload = dayReadCount
      expect(persistedRows.flatMap((row) => row.subrows.flatMap((subrow) => (
        subrow.tasks.map((item) => item.task_id)
      )))).toEqual([
        'flora-ada-urgent',
        'flora-tang-merged',
        'flora-no-assignee-a',
        'flora-tang-ordinary',
        'flora-other-ordinary',
        'flora-no-assignee-b',
        'second-tang-ordinary',
      ])

      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.getByText('TEST-Flora-Tang-普通', { exact: true }).waitFor({ state: 'visible', timeout: 90000 })
      expect(dayReadCount).toBeGreaterThan(dayReadsBeforeReload)
      const afterReload = await cardSnapshot(page)
      expect(afterReload.map((card) => card.title)).toEqual(expectedRefreshedTitles)
      expect(afterReload.map((card) => card.itemKey)).toEqual(expectedRefreshedItemKeys)
      expect(afterReload.find((card) => card.title === 'TEST-Flora-Ada-优先任务')?.text).toContain('清洁顺序 12')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-Tang-入住合并')?.text).toContain('执行顺序 13')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-Tang-普通')?.text).toContain('清洁顺序 11')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-无执行人-A')?.text).toContain('执行顺序 14')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-无执行人-B')?.text).toContain('执行顺序 16')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-Other-普通')?.text).toContain('清洁顺序 15')
      expect(afterReload.find((card) => card.title === 'TEST-Second-Tang-普通')?.text).toContain('清洁顺序 21')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-Tang-普通')?.text).toContain('TEST-合成清洁员 Tang')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-无执行人-A')?.text).toContain('TEST-合成检查员 Flora')
      expect(afterReload.find((card) => card.title === 'TEST-Flora-无执行人-B')?.text).toContain('TEST-合成检查员 Flora')
      expect(afterReload.find((card) => card.title === 'TEST-Second-Tang-普通')?.text).toContain('检查：TEST-合成检查员 Second')
      expect(savePayloads).toHaveLength(1)
      expect(blockedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120000)
})
