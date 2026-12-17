import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'
import { taskCenterSelfCompleteDisplayProjection } from './taskCenterDisplay'

type SyntheticTaskArgs = {
  id: string
  title: string
  inspectionMode: 'self_complete' | 'same_day'
  status: 'pending' | 'assigned' | 'completed'
  cleaner?: string | null
}

const staff = [
  { id: 'cleaner-1', name: 'TEST-合成清洁员一', kind: 'cleaner', is_active: true },
]

function task({ id, title, inspectionMode, status, cleaner = null }: SyntheticTaskArgs) {
  return {
    item_key: `cleaning:${id}`,
    task_source: 'cleaning',
    task_id: id,
    task_ids: [id],
    active_source_ids: [id],
    source_type: 'cleaning_tasks',
    source_id: id,
    task_kind: 'checkout_clean',
    title,
    detail: 'MZ-178 纯合成显示样本',
    summary: 'MZ-178 纯合成显示样本',
    task_date: '2026-12-16',
    property_code: title,
    property_region: 'TEST-合成区域',
    status,
    urgency: 'medium',
    cleaner_id: cleaner,
    assignee_id: cleaner,
    inspector_id: null,
    inspection_mode: inspectionMode,
    inspection_scope: 'inspect_and_hang',
    can_configure_inspection: true,
    sort_index_cleaner: null,
    sort_index_inspector: null,
    sort_index: null,
    scheduled_at: null,
    temporarily_skipped: false,
    display_conflicts: [],
    management_actions: [],
    display_state: {
      status_key: status,
      status_label: status === 'completed' ? '已完成' : (cleaner ? '已分配' : '未分配'),
      status_tone: status === 'completed' ? 'success' : (cleaner ? 'info' : 'pending'),
      badges: [],
    },
  }
}

const rows = [
  {
    row_key: 'region:Melbourne',
    row_title: 'Melbourne',
    row_type: 'region',
    row_order: 1,
    assignments: {},
    subrow_order: ['region-default'],
    subrows: [{
      subrow_key: 'region-default',
      tasks: [
        task({ id: 'self-unassigned', title: 'TEST-合成-未派自完成', inspectionMode: 'self_complete', status: 'pending' }),
      ],
    }],
  },
  {
    row_key: 'deferred:holding',
    row_title: '后续处理',
    row_type: 'deferred',
    row_order: 2,
    assignments: {},
    subrow_order: ['deferred-default'],
    subrows: [{
      subrow_key: 'deferred-default',
      tasks: [
        task({ id: 'self-deferred', title: 'TEST-合成-后续自完成', inspectionMode: 'self_complete', status: 'pending', cleaner: 'cleaner-1' }),
        task({ id: 'regular-deferred', title: 'TEST-合成-普通后续任务', inspectionMode: 'same_day', status: 'assigned', cleaner: 'cleaner-1' }),
      ],
    }],
  },
  {
    row_key: 'group:completed',
    row_title: '已完成',
    row_type: 'final_group',
    row_order: 3,
    assignments: {},
    subrow_order: ['completed-default'],
    subrows: [{
      subrow_key: 'completed-default',
      tasks: [
        task({ id: 'self-assigned-done', title: 'TEST-合成-已完成自完成', inspectionMode: 'self_complete', status: 'completed', cleaner: 'cleaner-1' }),
      ],
    }],
  },
]

const day = {
  date: '2026-12-16',
  rows,
  property_followups: [],
  region_rows: rows.filter((row) => row.row_type !== 'deferred'),
  final_group_rows: rows.filter((row) => row.row_type === 'final_group'),
  deferred_rows: rows.filter((row) => row.row_type === 'deferred'),
  entry_readiness: {
    ready_for_final_grouping: false,
    unresolved_primary_count: 1,
    pending_inspection_count: 1,
    skipped_count: 0,
  },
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

describe('MZ-178 self-complete display row', () => {
  it('projects every visible self-complete card once, including deferred holding, without changing source cards or enabling row mutations', async () => {
    const cards = Object.freeze([
      Object.freeze({ itemKey: 'self-unassigned', inspectionMode: 'self_complete', status: 'pending', assignedTo: null, sourceIds: ['checkout-1'], rowKey: 'region:Melbourne', order: 1 }),
      Object.freeze({ itemKey: 'self-assigned-done', inspectionMode: 'self_complete', status: 'completed', assignedTo: 'cleaner-1', sourceIds: ['checkout-2'], rowKey: 'group:completed', order: 2 }),
      Object.freeze({ itemKey: 'regular', inspectionMode: 'same_day', status: 'assigned', assignedTo: 'cleaner-2', sourceIds: ['checkout-3'], rowKey: 'region:Melbourne', order: 3 }),
      Object.freeze({ itemKey: 'regular-done', inspectionMode: 'same_day', status: 'completed', assignedTo: 'cleaner-3', sourceIds: ['checkout-4'], rowKey: 'group:completed', order: 4 }),
      Object.freeze({ itemKey: 'mixed-self-checkin', inspectionMode: 'self_complete', status: 'assigned', assignedTo: 'cleaner-4', sourceIds: ['checkout-5', 'checkin-5'], rowKey: 'region:Docklands', order: 5 }),
      Object.freeze({ itemKey: 'self-deferred', inspectionMode: 'self_complete', status: 'pending', assignedTo: 'cleaner-5', sourceIds: ['checkout-6'], rowKey: 'deferred:holding', order: 6 }),
    ])

    const projection = taskCenterSelfCompleteDisplayProjection(
      [...cards, cards[4]],
      (card) => card.inspectionMode === 'self_complete',
      (card) => card.itemKey,
    )

    expect(projection.tasks.map((card) => card.itemKey)).toEqual([
      'self-unassigned',
      'self-assigned-done',
      'mixed-self-checkin',
      'self-deferred',
    ])
    expect(projection.tasks[0]).toBe(cards[0])
    expect(projection.tasks[1]).toBe(cards[1])
    expect(projection.tasks[2]).toBe(cards[4])
    expect(projection.tasks[2].sourceIds).toEqual(['checkout-5', 'checkin-5'])
    expect(projection.tasks[3]).toBe(cards[5])
    expect(projection.acceptsDrop).toBe(false)
    expect(projection.offersRowAssignment).toBe(false)
    expect(cards.map((card) => [card.itemKey, card.rowKey, card.status, card.order])).toEqual([
      ['self-unassigned', 'region:Melbourne', 'pending', 1],
      ['self-assigned-done', 'group:completed', 'completed', 2],
      ['regular', 'region:Melbourne', 'assigned', 3],
      ['regular-done', 'group:completed', 'completed', 4],
      ['mixed-self-checkin', 'region:Docklands', 'assigned', 5],
      ['self-deferred', 'deferred:holding', 'pending', 6],
    ])

    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz178-synthetic-loopback-token'
    const nextLogs: string[] = []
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
          COMMIT_REF: 'mz178-synthetic-page-regression',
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
        if (!['GET', 'HEAD'].includes(request.method())) {
          await route.abort('blockedbyclient')
          return
        }
        let body: unknown = {}
        if (url.pathname === '/api/task-center/day') body = day
        else if (url.pathname === '/api/cleaning/staff' && url.searchParams.get('scope') === 'task_executor') body = staff
        else if (url.pathname === '/api/cleaning/staff') body = []
        else if (url.pathname === '/api/properties') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'mz178-synthetic-admin', role: 'admin', name: 'MZ-178 Synthetic Admin' }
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

      const selfRow = page.locator('[data-task-center-row-key="display:self-complete"][data-task-center-row-assignment]')
      const deferredRow = page.locator('[data-task-center-row-key="deferred:holding"][data-task-center-row-assignment]')
      await selfRow.waitFor({ state: 'visible', timeout: 90000 })
      await deferredRow.waitFor({ state: 'visible', timeout: 30000 })

      const selfDeferred = '[data-task-center-item-key="cleaning:self-deferred"]'
      const regularDeferred = '[data-task-center-item-key="cleaning:regular-deferred"]'
      expect(await page.locator(selfDeferred).count()).toBe(1)
      expect(await selfRow.locator(selfDeferred).count()).toBe(1)
      expect(await deferredRow.locator(selfDeferred).count()).toBe(0)
      expect(await deferredRow.locator(regularDeferred).count()).toBe(1)
      expect(await selfRow.locator('[data-task-center-drop-target]').first().getAttribute('data-task-center-drop-target')).toBe('disabled')
      expect(await selfRow.getAttribute('data-task-center-row-assignment')).toBe('disabled')
      expect(await selfRow.getByRole('combobox').count()).toBe(0)
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120000)
})
