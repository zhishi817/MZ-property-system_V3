import { spawn, type ChildProcess } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const activeProperty = {
  id: 'TEST-property-active',
  code: 'TEST-A',
  address: 'TEST-Active Address',
  type: '一房一卫',
  capacity: 2,
  region: 'CBD',
  archived: false,
}

const archivedProperty = {
  id: 'TEST-property-archived',
  code: 'TEST-ARCHIVED',
  address: 'TEST-Archived Address',
  type: '一房一卫',
  capacity: 2,
  region: 'CBD',
  archived: true,
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((next) => { resolve = next })
  return { promise, resolve }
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
      const request = http.get(`${base}/properties`, (response) => {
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

describe('MZ-182 properties archived display request ordering', () => {
  it('keeps archived rows hidden when an older include-archived response arrives after the latest off response', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz182-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const blockedWrites: string[] = []
    let externalRequestAttempts = 0
    const propertyRequests: string[] = []
    const delayedTrueStarted = deferred()
    const releaseDelayedTrue = deferred()
    const delayedTrueFinished = deferred()
    const latestFalseFinished = deferred()
    let holdNextTrue = false
    let raceStarted = false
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
          COMMIT_REF: 'mz182-synthetic-page-regression',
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

        let body: unknown = {}
        if (url.pathname === '/api/properties') {
          const includeArchived = url.searchParams.get('include_archived') === 'true'
          propertyRequests.push(includeArchived ? 'true' : 'false')
          if (includeArchived && holdNextTrue) {
            holdNextTrue = false
            raceStarted = true
            delayedTrueStarted.resolve()
            await releaseDelayedTrue.promise
            body = [activeProperty, archivedProperty]
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
            delayedTrueFinished.resolve()
            return
          }
          body = includeArchived ? [activeProperty, archivedProperty] : [activeProperty]
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
          if (!includeArchived && raceStarted) latestFalseFinished.resolve()
          return
        }
        if (url.pathname === '/api/config/dictionaries') body = {}
        else if (url.pathname === '/api/landlords') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') {
          body = { id: 'TEST-mz182-admin', role: 'admin', name: 'TEST-MZ-182 Admin' }
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/properties`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      const toggle = page.locator('.ant-card-extra').getByRole('switch').first()
      const activeRow = page.getByText('TEST-A', { exact: true })
      const archivedRow = page.getByText('TEST-ARCHIVED', { exact: true })
      await activeRow.waitFor({ state: 'visible', timeout: 90_000 })
      expect(await toggle.getAttribute('aria-checked')).toBe('false')
      expect(await archivedRow.count()).toBe(0)

      const normalTrueResponse = page.waitForResponse((response) => (
        response.url().includes('/api/properties?include_archived=true')
      ))
      await toggle.click()
      await normalTrueResponse
      await archivedRow.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await toggle.getAttribute('aria-checked')).toBe('true')

      const normalFalseResponse = page.waitForResponse((response) => (
        response.url().includes('/api/properties?include_archived=false')
      ))
      await toggle.click()
      await normalFalseResponse
      await archivedRow.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await toggle.getAttribute('aria-checked')).toBe('false')

      holdNextTrue = true
      await toggle.click()
      await delayedTrueStarted.promise
      expect(await toggle.getAttribute('aria-checked')).toBe('true')

      await toggle.click()
      await latestFalseFinished.promise
      await archivedRow.waitFor({ state: 'hidden', timeout: 30_000 })
      expect(await toggle.getAttribute('aria-checked')).toBe('false')

      releaseDelayedTrue.resolve()
      await delayedTrueFinished.promise
      await page.evaluate(() => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }))

      expect(await toggle.getAttribute('aria-checked')).toBe('false')
      expect(await activeRow.count()).toBe(1)
      expect(await archivedRow.count()).toBe(0)
      expect(propertyRequests.slice(-4)).toEqual(['true', 'false', 'true', 'false'])
      expect(propertyRequests.slice(0, -4).length).toBeGreaterThanOrEqual(1)
      expect(propertyRequests.slice(0, -4).every((value) => value === 'false')).toBe(true)
      console.info(`MZ182_NETWORK_EVIDENCE external_attempts=${externalRequestAttempts} blocked_api_writes=${blockedWrites.length} page_errors=${pageErrors.length}`)
      expect(externalRequestAttempts).toBe(0)
      expect(blockedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120_000)
})

describe('MZ-169 management review', () => {
  it('shows both null rows with labels independently of the archive toggle', async () => {
    const sourceRoot = process.cwd()
    const port = await reserveLoopbackPort()
    const apiPort = await reserveLoopbackPort()
    const base = `http://127.0.0.1:${port}`
    const apiBase = `http://127.0.0.1:${apiPort}`
    const token = 'mz182-synthetic-loopback-token'
    const nextLogs: string[] = []
    const pageErrors: string[] = []
    const blockedWrites: string[] = []
    let externalRequestAttempts = 0
    const rows = ['ACTIVE', 'ARCHIVED', 'REVIEW'].flatMap((kind, index) =>
      ['PUBLISHED', 'DRAFT'].map((status) => {
        const code = 'TEST-MZ169-' + kind + '-' + status
        return { ...activeProperty, id: code, code, archived: [false, true, null][index], is_published: status === 'PUBLISHED' }
      }))
    const queries: string[] = []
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
          COMMIT_REF: 'mz182-synthetic-page-regression',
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

        let body: unknown = {}
        if (url.pathname === '/api/properties') {
          const includeArchived = url.searchParams.get('include_archived') === 'true'
          queries.push(url.search)
          body = rows.filter(r => includeArchived || r.archived === false || (r.archived === null && url.searchParams.get('include_pending_review') === 'true'))
        }
        if (url.pathname === '/api/config/dictionaries') body = {}
        else if (url.pathname === '/api/landlords') body = []
        else if (url.pathname === '/api/rbac/my-permissions') body = []
        else if (url.pathname === '/api/auth/me') {
          body = { id: 'TEST-mz182-admin', role: 'admin', name: 'TEST-MZ-182 Admin' }
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      })

      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.addInitScript((syntheticToken) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
      }, token)
      await page.goto(`${base}/properties`, { waitUntil: 'domcontentloaded', timeout: 90_000 })

      const toggle = page.locator('.ant-card-extra').getByRole('switch').first()
      const tableRows = page.locator('tbody tr[data-row-key]')
      for (const [step, count] of [4, 6, 4].entries()) {
        if (step) {
          const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/properties')
          await toggle.click()
          await response
        }
        await page.getByText('TEST-MZ169-ACTIVE-PUBLISHED', { exact: true }).waitFor()
        await page.waitForFunction(show => !!document.querySelector('tr[data-row-key="TEST-MZ169-ARCHIVED-DRAFT"]') === show, count === 6)
        console.info('MZ169', queries, await tableRows.count(), await page.getByText('待核查', { exact: true }).count())
        expect(await tableRows.count()).toBe(count)
        for (const row of rows) {
          const tr = tableRows.filter({hasText: row.code})
          expect(await tr.count()).toBe(row.archived === true && count === 4 ? 0 : 1)
          expect(await tr.getByText('待核查', {exact:true}).count()).toBe(row.archived === null ? 1 : 0)
        }
      }
      console.info(`MZ169_NETWORK_EVIDENCE external_attempts=${externalRequestAttempts} blocked_api_writes=${blockedWrites.length} page_errors=${pageErrors.length}`)
      expect(externalRequestAttempts).toBe(0)
      expect(blockedWrites).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await context?.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await stopTaskCenterBrowserServer(next)
      await lease.release()
    }
  }, 120_000)
})
