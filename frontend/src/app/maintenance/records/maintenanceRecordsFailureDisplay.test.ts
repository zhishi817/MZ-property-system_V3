import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../../test/taskCenterBrowserProcess'

const maintenanceRecord = {
  id: 'TEST-maintenance-record-0001',
  property_id: 'TEST-property-101',
  code: 'TEST-MAINT-101',
  work_no: 'TEST-MR-0001',
  category: 'general',
  details: 'TEST-Synthetic maintenance record',
  submitter_name: 'TEST-Read Only',
  submitted_at: '2026-12-18T01:00:00.000Z',
  urgency: 'normal',
  status: 'pending_assignment',
}

const maintenancePageTwoRecord = {
  ...maintenanceRecord,
  id: 'TEST-maintenance-record-0011',
  property_id: 'TEST-property-202',
  code: 'TEST-MAINT-202',
  work_no: 'TEST-MR-0011',
  details: 'TEST-Synthetic page two maintenance record',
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
      const request = http.get(`${base}/maintenance/records`, (response) => {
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

describe('MZ-183 maintenance records failure display and retry', () => {
  it('rejects failed or invalid reads and retries the original filters and page', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz183-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const blockedWrites: string[] = []
    const maintenanceResponses: string[] = []
    let externalRequestAttempts = 0
    let mode: 'records' | 'empty' | 'schema_not_ready' | 'non_array' | 'invalid_json' = 'records'
    let releaseCurrentFilterResponse!: () => void
    let markCurrentFilterRequestStarted!: () => void
    const currentFilterResponseRelease = new Promise<void>((resolve) => { releaseCurrentFilterResponse = resolve })
    const currentFilterRequestStarted = new Promise<void>((resolve) => { markCurrentFilterRequestStarted = resolve })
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
          COMMIT_REF: 'mz183-synthetic-page-regression',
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

        if (url.pathname === '/api/crud/property_maintenance') {
          const offset = Number(url.searchParams.get('offset') || 0)
          const query = String(url.searchParams.get('q') || '')
          const requestLabel = `offset=${offset}:q=${query || '-'}`
          if (query === 'TEST-CANCEL-NEW') {
            maintenanceResponses.push(`200:held_current:${requestLabel}`)
            markCurrentFilterRequestStarted()
            await currentFilterResponseRelease
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'x-total-count': '1' },
              body: JSON.stringify([maintenanceRecord]),
            })
            return
          }
          if (mode === 'schema_not_ready') {
            maintenanceResponses.push(`503:schema_not_ready:${requestLabel}`)
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'maintenance_runtime_schema_not_ready' }),
            })
            return
          }
          if (mode === 'non_array') {
            maintenanceResponses.push(`200:non_array:${requestLabel}`)
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'x-total-count': '0' },
              body: JSON.stringify({ items: [] }),
            })
            return
          }
          if (mode === 'invalid_json') {
            maintenanceResponses.push(`200:invalid_json:${requestLabel}`)
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'x-total-count': '0' },
              body: '{',
            })
            return
          }
          const records = mode === 'records'
            ? (offset >= 10 ? [maintenancePageTwoRecord] : [maintenanceRecord])
            : []
          maintenanceResponses.push(`200:${mode}:${requestLabel}`)
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'x-total-count': mode === 'records' ? '11' : '0' },
            body: JSON.stringify(records),
          })
          return
        }

        let body: unknown = {}
        if (url.pathname === '/api/properties') body = [{ id: 'TEST-property-101', code: 'TEST-MAINT-101' }]
        else if (url.pathname === '/api/rbac/users') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') body = { id: 'TEST-mz183-user', role: 'admin', name: 'TEST-MZ-183 Admin' }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window)
        ;(window as any).__mz183CancelledJsonStarted = false
        ;(window as any).__mz183CancelledJsonAborted = false
        window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
          const requestUrl = new URL(
            typeof input === 'string' || input instanceof URL ? String(input) : input.url,
            window.location.href,
          )
          if (
            requestUrl.pathname === '/api/crud/property_maintenance' &&
            requestUrl.searchParams.get('q') === 'TEST-CANCEL-OLD'
          ) {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'x-total-count': '1' }),
              json: () => new Promise((_resolve, reject) => {
                ;(window as any).__mz183CancelledJsonStarted = true
                const abort = () => {
                  ;(window as any).__mz183CancelledJsonAborted = true
                  reject(new DOMException('The operation was aborted.', 'AbortError'))
                }
                if (init?.signal?.aborted) abort()
                else init?.signal?.addEventListener('abort', abort, { once: true })
              }),
            } as Response
          }
          return originalFetch(input, init)
        }
      })
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)

      await page.goto(`${base}/maintenance/records`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      await page.getByText('TEST-MR-0001', { exact: true }).waitFor({ state: 'visible', timeout: 90_000 })

      mode = 'empty'
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 })
      const emptyState = page.locator('.ant-empty-description').filter({ hasText: /^No data$/ })
      const failureAlert = page.getByRole('alert').filter({ hasText: '维修记录加载失败，请重试' })
      const retryButton = page.locator('.ant-alert-action button').filter({ hasText: /重\s*试/ })
      const currentPage = page.locator('.ant-pagination-item-active')
      await emptyState.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await page.getByText('TEST-MR-0001', { exact: true }).count()).toBe(0)

      mode = 'non_array'
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 })
      await failureAlert.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await emptyState.count()).toBe(0)

      mode = 'records'
      await retryButton.waitFor({ state: 'visible', timeout: 30_000 })
      expect((await retryButton.innerText()).replace(/\s/g, '')).toBe('重试')
      await retryButton.click()
      await page.getByText('TEST-MR-0001', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      expect(await failureAlert.count()).toBe(0)

      const filterInput = page.getByPlaceholder('按工单号搜索')
      const filteredPageOne = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-FILTER' &&
        new URL(response.url()).searchParams.get('offset') === '0'
      ))
      await filterInput.fill('TEST-FILTER')
      await filteredPageOne
      await page.getByText('TEST-MR-0001', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })

      mode = 'schema_not_ready'
      const failedPageTwo = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-FILTER' &&
        new URL(response.url()).searchParams.get('offset') === '10'
      ))
      await page.locator('.ant-pagination-item').filter({ hasText: /^2$/ }).click()
      await failedPageTwo
      await failureAlert.waitFor({ state: 'visible', timeout: 30_000 })
      expect((await currentPage.innerText()).trim()).toBe('2')
      expect(await page.getByText('TEST-MR-0001', { exact: true }).count()).toBe(1)
      expect(await page.getByText('TEST-MR-0011', { exact: true }).count()).toBe(0)

      mode = 'records'
      const retriedPageTwo = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-FILTER' &&
        new URL(response.url()).searchParams.get('offset') === '10'
      ))
      await retryButton.click()
      await retriedPageTwo
      await page.getByText('TEST-MR-0011', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      expect((await currentPage.innerText()).trim()).toBe('2')
      expect(await page.getByText('TEST-MR-0001', { exact: true }).count()).toBe(0)
      expect(await failureAlert.count()).toBe(0)

      mode = 'invalid_json'
      const failedFilteredPageOne = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-FILTER-PARSE' &&
        new URL(response.url()).searchParams.get('offset') === '0'
      ))
      await filterInput.fill('TEST-FILTER-PARSE')
      await failedFilteredPageOne
      await failureAlert.waitFor({ state: 'visible', timeout: 30_000 })
      expect((await currentPage.innerText()).trim()).toBe('1')
      expect(await page.getByText('TEST-MR-0011', { exact: true }).count()).toBe(1)
      expect(await emptyState.count()).toBe(0)

      mode = 'empty'
      const retriedEmptyPage = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-FILTER-PARSE' &&
        new URL(response.url()).searchParams.get('offset') === '0'
      ))
      await retryButton.click()
      await retriedEmptyPage
      await emptyState.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await page.getByText('TEST-MR-0011', { exact: true }).count()).toBe(0)
      expect(await failureAlert.count()).toBe(0)

      await filterInput.fill('TEST-CANCEL-OLD')
      await page.waitForFunction(() => (window as any).__mz183CancelledJsonStarted === true)
      maintenanceResponses.push('200:aborted_json:offset=0:q=TEST-CANCEL-OLD')
      await filterInput.fill('TEST-CANCEL-NEW')
      await currentFilterRequestStarted
      await page.waitForFunction(() => (window as any).__mz183CancelledJsonAborted === true)
      expect(await failureAlert.count()).toBe(0)
      expect(await page.locator('[data-export-root="maintenance-records"] .ant-spin-spinning').count()).toBe(1)

      const currentFilterResponse = page.waitForResponse((response) => (
        response.url().includes('/api/crud/property_maintenance') &&
        new URL(response.url()).searchParams.get('q') === 'TEST-CANCEL-NEW'
      ))
      releaseCurrentFilterResponse()
      await currentFilterResponse
      await page.getByText('TEST-MR-0001', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      expect(await failureAlert.count()).toBe(0)
      expect(await page.locator('[data-export-root="maintenance-records"] .ant-spin-spinning').count()).toBe(0)

      expect(maintenanceResponses.some((value) => value.startsWith('200:records:offset=0'))).toBe(true)
      expect(maintenanceResponses.some((value) => value.startsWith('200:empty:offset=0'))).toBe(true)
      expect(maintenanceResponses.some((value) => value.startsWith('200:non_array:offset=0'))).toBe(true)
      expect(maintenanceResponses.some((value) => value.startsWith('503:schema_not_ready:offset=10:q=TEST-FILTER'))).toBe(true)
      expect(maintenanceResponses.some((value) => value.startsWith('200:records:offset=10:q=TEST-FILTER'))).toBe(true)
      expect(maintenanceResponses.some((value) => value.startsWith('200:invalid_json:offset=0:q=TEST-FILTER-PARSE'))).toBe(true)
      expect(maintenanceResponses).toContain('200:aborted_json:offset=0:q=TEST-CANCEL-OLD')
      expect(maintenanceResponses).toContain('200:held_current:offset=0:q=TEST-CANCEL-NEW')
      console.info(`MZ183_NETWORK_EVIDENCE maintenance_responses=${maintenanceResponses.join(',')} external_attempts=${externalRequestAttempts} blocked_api_writes=${blockedWrites.length} page_errors=${pageErrors.length}`)
      expect(externalRequestAttempts).toBe(0)
      expect(blockedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      releaseCurrentFilterResponse()
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120_000)
})
