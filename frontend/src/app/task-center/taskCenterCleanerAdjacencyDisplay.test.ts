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
  cleanerOrder: number
  urgency?: 'medium' | 'urgent'
  badge?: string | null
}

const staff = [
  { id: 'cleaner-x', name: 'TEST-合成清洁员 X', kind: 'cleaner', is_active: true },
  { id: 'cleaner-a-other', name: 'TEST-合成清洁员 A-其他', kind: 'cleaner', is_active: true },
  { id: 'cleaner-b-other', name: 'TEST-合成清洁员 B-其他', kind: 'cleaner', is_active: true },
  { id: 'ins-a', name: 'TEST-合成检查员 A', kind: 'inspector', is_active: true },
  { id: 'ins-b', name: 'TEST-合成检查员 B', kind: 'inspector', is_active: true },
]

function task({ id, title, cleaner, inspector, cleanerOrder, urgency = 'medium', badge = null }: SyntheticTaskArgs) {
  return {
    item_key: `cleaning:${id}`,
    task_source: 'cleaning',
    task_id: id,
    task_ids: [id],
    source_type: 'cleaning_tasks',
    source_id: id,
    task_kind: 'checkout_clean',
    title,
    detail: 'MZ-143 纯合成排序样本',
    summary: 'MZ-143 纯合成排序样本',
    task_date: '2026-12-15',
    property_code: title,
    property_region: 'TEST-合成区域',
    status: 'assigned',
    urgency,
    cleaner_id: cleaner,
    assignee_id: cleaner,
    inspector_id: inspector,
    inspection_mode: 'same_day',
    inspection_scope: 'full',
    can_configure_inspection: true,
    sort_index_cleaner: cleanerOrder,
    sort_index_inspector: cleanerOrder,
    sort_index: null,
    scheduled_at: null,
    temporarily_skipped: false,
    display_conflicts: [],
    management_actions: [],
    display_state: {
      status_key: 'assigned',
      status_label: '已分配',
      status_tone: 'info',
      badges: badge ? [{ id: badge, label: badge, tone: 'danger' }] : [],
    },
  }
}

const rows = [
  {
    row_key: 'group:ins-a',
    row_title: 'TEST-合成检查员 A',
    row_type: 'final_group',
    row_order: 1,
    assignments: { inspector_id: 'ins-a' },
    subrow_order: ['a-first', 'a-second'],
    subrows: [
      {
        subrow_key: 'a-first',
        tasks: [
          task({ id: 'a-x-01', title: 'TEST-合成-A-X-01', cleaner: 'cleaner-x', inspector: 'ins-a', cleanerOrder: 1 }),
          task({ id: 'a-other-01', title: 'TEST-合成-A-其他-01', cleaner: 'cleaner-a-other', inspector: 'ins-a', cleanerOrder: 2, urgency: 'urgent', badge: '急单' }),
        ],
      },
      {
        subrow_key: 'a-second',
        tasks: [
          task({ id: 'a-x-02', title: 'TEST-合成-A-X-02', cleaner: 'cleaner-x', inspector: 'ins-a', cleanerOrder: 3 }),
          task({ id: 'a-other-02', title: 'TEST-合成-A-其他-02', cleaner: 'cleaner-a-other', inspector: 'ins-a', cleanerOrder: 4 }),
        ],
      },
    ],
  },
  {
    row_key: 'group:ins-b',
    row_title: 'TEST-合成检查员 B',
    row_type: 'final_group',
    row_order: 2,
    assignments: { inspector_id: 'ins-b' },
    subrow_order: ['b-first', 'b-second'],
    subrows: [
      {
        subrow_key: 'b-first',
        tasks: [
          task({ id: 'b-x-01', title: 'TEST-合成-B-X-01', cleaner: 'cleaner-x', inspector: 'ins-b', cleanerOrder: 5 }),
          task({ id: 'b-other-01', title: 'TEST-合成-B-其他-01', cleaner: 'cleaner-b-other', inspector: 'ins-b', cleanerOrder: 6, urgency: 'urgent', badge: '急单' }),
        ],
      },
      {
        subrow_key: 'b-second',
        tasks: [
          task({ id: 'b-x-02', title: 'TEST-合成-B-X-02', cleaner: 'cleaner-x', inspector: 'ins-b', cleanerOrder: 7 }),
          task({ id: 'b-other-02', title: 'TEST-合成-B-其他-02', cleaner: 'cleaner-b-other', inspector: 'ins-b', cleanerOrder: 8 }),
        ],
      },
    ],
  },
]

const day = {
  date: '2026-12-15',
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
  'TEST-合成-A-X-01', 'TEST-合成-A-X-02', 'TEST-合成-A-其他-01', 'TEST-合成-A-其他-02',
  'TEST-合成-B-X-01', 'TEST-合成-B-X-02', 'TEST-合成-B-其他-01', 'TEST-合成-B-其他-02',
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

async function cardTitles(page: Page): Promise<string[]> {
  return page.locator('[draggable="true"]').evaluateAll((elements) => elements.map((element) => (
    String(element.getAttribute('title') || '').split('\n')[0]
  )))
}

describe('MZ-143 task-center cleaner adjacency page wiring', () => {
  it('renders interleaved subrows as inspector-local adjacent cleaner cards while preserving urgent markers', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz143-synthetic-loopback-token'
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
          COMMIT_REF: 'mz143-synthetic-page-regression',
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
        else if (url.pathname === '/api/auth/me') body = { id: 'mz143-synthetic-admin', role: 'admin', name: 'MZ-143 Synthetic Admin' }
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
      await page.getByText('TEST-合成-A-X-01', { exact: true }).waitFor({ state: 'visible', timeout: 90000 })
      await page.getByText('TEST-合成-B-X-02', { exact: true }).waitFor({ state: 'visible', timeout: 30000 })

      expect(await cardTitles(page)).toEqual(expectedTitles)
      for (const urgentTitle of ['TEST-合成-A-其他-01', 'TEST-合成-B-其他-01']) {
        const urgentCard = page.locator('[draggable="true"]').filter({ hasText: urgentTitle }).first()
        expect((await urgentCard.innerText()).replace(/\s+/g, ' ')).toContain('急单')
      }
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120000)
})
