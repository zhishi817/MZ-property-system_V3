import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type Locator } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

type SyntheticOrder = {
  id: string
  property_id: string
  property_code: string
  confirmation_code: string
  checkin: string
  checkout: string
  source: string
  status: string
  price: number
  cleaning_fee: number
  net_income: number
  nights: number
  email_header_at: string
}

const orderA: SyntheticOrder = {
  id: 'TEST-order-A',
  property_id: 'TEST-property-A',
  property_code: 'TEST-ROOM-A',
  confirmation_code: 'TEST-A',
  checkin: '2026-12-20',
  checkout: '2026-12-22',
  source: 'other',
  status: 'confirmed',
  price: 0,
  cleaning_fee: 0,
  net_income: 0,
  nights: 2,
  email_header_at: '2026-12-18T00:00:00.000Z',
}

const orderB: SyntheticOrder = {
  id: 'TEST-order-B',
  property_id: 'TEST-property-B',
  property_code: 'TEST-ROOM-B',
  confirmation_code: 'TEST-B',
  checkin: '2026-12-24',
  checkout: '2026-12-27',
  source: 'other',
  status: 'confirmed',
  price: 0,
  cleaning_fee: 0,
  net_income: 0,
  nights: 3,
  email_header_at: '2026-12-18T01:00:00.000Z',
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((next) => { resolve = next })
  return { promise, resolve }
}

type HeldDetail = {
  orderId: string
  response: SyntheticOrder
  started: ReturnType<typeof deferred>
  release: ReturnType<typeof deferred>
  finished: ReturnType<typeof deferred>
}

function heldDetail(orderId: string, response: SyntheticOrder): HeldDetail {
  return {
    orderId,
    response,
    started: deferred(),
    release: deferred(),
    finished: deferred(),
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
      const request = http.get(`${base}/orders`, (response) => {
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

describe('MZ-184 order detail request ordering', () => {
  it('keeps the current drawer and its loading state owned by the latest open request', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz184-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const blockedWrites: string[] = []
    const detailCompletions: string[] = []
    const detailRequests: string[] = []
    const heldDetails: HeldDetail[] = []
    let externalRequestAttempts = 0
    let next: ChildProcess | null = null
    let browser: Browser | null = null
    let context: BrowserContext | null = null
    const lease = await acquireTaskCenterBrowserLease(sourceRoot)

    const queueHeldDetail = (orderId: string, response: SyntheticOrder) => {
      const control = heldDetail(orderId, response)
      heldDetails.push(control)
      return control
    }

    try {
      next = spawn(process.execPath, [path.join(sourceRoot, 'node_modules/next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], {
        cwd: sourceRoot,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_API_BASE_URL: apiBase,
          NEXT_PUBLIC_API_BASE_DEV: apiBase,
          COMMIT_REF: 'mz184-synthetic-page-regression',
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
        if (!['GET', 'HEAD'].includes(request.method())) {
          blockedWrites.push(`${request.method()} ${url.pathname}`)
          await route.abort('blockedbyclient')
          return
        }

        if (url.pathname === '/api/orders') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([orderA, orderB]) })
          return
        }
        const detailMatch = url.pathname.match(/^\/api\/orders\/(TEST-order-[AB])$/)
        if (detailMatch) {
          const orderId = detailMatch[1]
          detailRequests.push(orderId)
          const heldIndex = heldDetails.findIndex((entry) => entry.orderId === orderId)
          const control = heldIndex >= 0 ? heldDetails.splice(heldIndex, 1)[0] : null
          if (control) {
            control.started.resolve()
            await control.release.promise
          }
          const response = control?.response || (orderId === orderA.id ? orderA : orderB)
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) })
          detailCompletions.push(response.confirmation_code)
          control?.finished.resolve()
          return
        }
        if (/^\/api\/orders\/TEST-order-[AB]\/internal-deductions$/.test(url.pathname)) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
          return
        }

        let body: unknown = {}
        if (url.pathname === '/api/properties') body = [
          { id: orderA.property_id, code: orderA.property_code, archived: false },
          { id: orderB.property_id, code: orderB.property_code, archived: false },
        ]
        else if (url.pathname === '/api/finance') body = []
        else if (url.pathname === '/api/audits') body = { items: [], next_cursor: null }
        else if (url.pathname === '/api/config/dictionaries') body = {}
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'TEST-mz184-user', role: 'admin', name: 'TEST-MZ-184 Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      const rowA = page.getByRole('row').filter({ has: page.getByText('TEST-A', { exact: true }) })
      const rowB = page.getByRole('row').filter({ has: page.getByText('TEST-B', { exact: true }) })
      await rowA.waitFor({ state: 'visible', timeout: 90_000 })
      await rowB.waitFor({ state: 'visible', timeout: 90_000 })
      const drawer = page.locator('.ant-drawer-content').filter({ has: page.getByText('订单详情', { exact: true }) })
      const loading = drawer.getByText('加载中...', { exact: true })
      const closeDrawer = async () => {
        await drawer.locator('button.ant-drawer-close').click()
        await drawer.waitFor({ state: 'hidden', timeout: 30_000 })
      }
      const openOrder = async (row: Locator) => {
        await row.locator('td').first().click()
        await drawer.waitFor({ state: 'visible', timeout: 30_000 })
      }
      const settleUi = () => page.evaluate(() => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }))
      const drawerText = () => drawer.innerText()

      await openOrder(rowA)
      await loading.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-A')
      expect(await drawerText()).toContain('TEST-ROOM-A')
      expect(await drawerText()).toContain('20/12/2026')
      expect(await drawerText()).toContain('22/12/2026')
      await closeDrawer()

      await openOrder(rowB)
      await loading.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B')
      expect(await drawerText()).toContain('TEST-ROOM-B')
      expect(await drawerText()).toContain('24/12/2026')
      expect(await drawerText()).toContain('27/12/2026')
      await closeDrawer()

      const lateA = queueHeldDetail(orderA.id, orderA)
      await openOrder(rowA)
      await lateA.started.promise
      await closeDrawer()
      await openOrder(rowB)
      await loading.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B')
      lateA.release.resolve()
      await lateA.finished.promise
      await settleUi()
      expect(await drawerText()).toContain('TEST-B')
      expect(await drawerText()).toContain('TEST-ROOM-B')
      expect(await drawerText()).toContain('24/12/2026')
      expect(await drawerText()).toContain('27/12/2026')
      await closeDrawer()

      const oldA = queueHeldDetail(orderA.id, orderA)
      const currentB = queueHeldDetail(orderB.id, orderB)
      await openOrder(rowA)
      await oldA.started.promise
      await closeDrawer()
      await openOrder(rowB)
      await currentB.started.promise
      oldA.release.resolve()
      await oldA.finished.promise
      await settleUi()
      await loading.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B')
      currentB.release.resolve()
      await currentB.finished.promise
      await loading.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B')
      await closeDrawer()

      const staleSameOrder = queueHeldDetail(orderB.id, { ...orderB, confirmation_code: 'TEST-B-STALE' })
      const reopenedSameOrder = queueHeldDetail(orderB.id, { ...orderB, confirmation_code: 'TEST-B-REOPENED' })
      await openOrder(rowB)
      await staleSameOrder.started.promise
      await closeDrawer()
      await openOrder(rowB)
      await reopenedSameOrder.started.promise
      staleSameOrder.release.resolve()
      await staleSameOrder.finished.promise
      await settleUi()
      await loading.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B')
      expect(await drawerText()).not.toContain('TEST-B-STALE')
      reopenedSameOrder.release.resolve()
      await reopenedSameOrder.finished.promise
      await loading.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await drawerText()).toContain('TEST-B-REOPENED')

      expect(detailRequests.filter((id) => id === orderA.id).length).toBe(3)
      expect(detailRequests.filter((id) => id === orderB.id).length).toBe(5)
      expect(detailCompletions).toContain('TEST-B-REOPENED')
      console.info(`MZ184_NETWORK_EVIDENCE detail_requests=${detailRequests.join(',')} detail_completions=${detailCompletions.join(',')} external_attempts=${externalRequestAttempts} blocked_api_writes=${blockedWrites.length} page_errors=${pageErrors.length}`)
      expect(externalRequestAttempts).toBe(0)
      expect(blockedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      for (const control of heldDetails) control.release.resolve()
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120_000)
})
