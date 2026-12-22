import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'

const fixedNow = '2026-12-21T00:00:00.000Z'
const token = 'mz188-synthetic-admin-token'
const syntheticAccountName = 'TEST-MZ-188 Synthetic Admin'

const staff = [
  { id: 'cleaner-a-21', name: 'TEST-清洁员 A-21', kind: 'cleaner', is_active: true },
  { id: 'inspector-a-21', name: 'TEST-检查员 A-21', kind: 'inspector', is_active: true },
  { id: 'inspector-b-21', name: 'TEST-检查员 B-21', kind: 'inspector', is_active: true },
  { id: 'cleaner-c-21', name: 'TEST-清洁员 C-21', kind: 'cleaner', is_active: true },
  { id: 'cleaner-a-22', name: 'TEST-清洁员 A-22', kind: 'cleaner', is_active: true },
  { id: 'inspector-a-22', name: 'TEST-检查员 A-22', kind: 'inspector', is_active: true },
  { id: 'assigned-worker', name: 'TEST-待办执行人', kind: 'executor', is_active: true },
]

type SourceType = 'property_maintenance' | 'property_deep_cleaning' | 'property_daily_necessities'

const kindBySource = {
  property_maintenance: 'maintenance',
  property_deep_cleaning: 'deep_cleaning',
  property_daily_necessities: 'daily_necessities',
} as const

function followup(params: {
  id: string
  sourceType: SourceType
  region: string | null
  propertyId: string
  propertyCode: string
  propertyTitle: string
  submittedAt: string
  summary: string
  assigned: boolean
}) {
  return {
    item_key: `followup:${params.sourceType}:${params.id}`,
    task_source: 'work',
    task_id: `${params.sourceType}:${params.id}`,
    task_ids: [`${params.sourceType}:${params.id}`],
    task_kind: kindBySource[params.sourceType],
    source_type: params.sourceType,
    source_id: params.id,
    property_id: params.propertyId,
    property_code: params.propertyCode,
    property_region: params.region,
    status: params.assigned ? 'assigned' : 'pending',
    title: params.propertyTitle,
    detail: params.summary,
    summary: params.summary,
    followup_preview: { area: 'TEST-合成位置', summary: params.summary, photo_count: 0 },
    followup_submitted_at: params.submittedAt,
    task_date: '2026-12-21',
    assignee_id: params.assigned ? 'assigned-worker' : null,
    cleaner_id: null,
    inspector_id: null,
    urgency: 'medium',
    scheduled_at: null,
    display_conflicts: [],
    management_actions: [{ id: 'assign_executor', label: '分配执行人', enabled: true }],
    display_state: {
      status_key: params.assigned ? 'assigned' : 'pending',
      status_label: '待处理',
      status_tone: 'pending',
      badges: [],
    },
  }
}

const propertyFollowups = [
  followup({ id: 'a-daily-assigned', sourceType: 'property_daily_necessities', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-20T11:00:00+11:00', summary: 'TEST-FILTER-ONLY-A 已派日用品', assigned: true }),
  followup({ id: 'a-deep-unassigned', sourceType: 'property_deep_cleaning', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-20T10:00:00+11:00', summary: 'TEST-FILTER-ONLY-A 未派深清', assigned: false }),
  followup({ id: 'b-deep-assigned', sourceType: 'property_deep_cleaning', region: 'TEST-Docklands', propertyId: 'property-b', propertyCode: 'TEST-B-202', propertyTitle: 'TEST-房源 B', submittedAt: '2026-12-20T09:00:00+11:00', summary: 'TEST-B 已派深清', assigned: true }),
  followup({ id: 'a-maintenance-assigned', sourceType: 'property_maintenance', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-20T08:00:00+11:00', summary: 'TEST-FILTER-ONLY-A 已派维修', assigned: true }),
  followup({ id: 'c-daily-unassigned', sourceType: 'property_daily_necessities', region: null, propertyId: 'property-c', propertyCode: 'TEST-C-303', propertyTitle: 'TEST-房源 C', submittedAt: '2026-12-20T07:00:00+11:00', summary: 'TEST-C 未派日用品', assigned: false }),
  followup({ id: 'a-maintenance-unassigned', sourceType: 'property_maintenance', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-20T06:00:00+11:00', summary: 'TEST-FILTER-ONLY-A 未派维修', assigned: false }),
]

function cleaningTask(params: {
  propertyId: string
  propertyCode: string
  title: string
  cleanerId: string | null
  inspectorId: string | null
  date: string
}) {
  return {
    item_key: `cleaning:${params.date}:${params.propertyId}`,
    task_source: 'cleaning',
    task_id: `cleaning-${params.date}-${params.propertyId}`,
    task_ids: [`cleaning-${params.date}-${params.propertyId}`],
    task_kind: 'turnover',
    property_id: params.propertyId,
    property_code: params.propertyCode,
    property_region: 'TEST-排班区域',
    status: 'pending',
    title: params.title,
    detail: 'TEST-完整所选日期名单来源',
    task_date: params.date,
    assignee_id: null,
    cleaner_id: params.cleanerId,
    inspector_id: params.inspectorId,
    inspection_mode: 'same_day',
    inspection_scope: 'inspect_and_hang',
    display_conflicts: [],
    management_actions: [],
    display_state: { status_key: 'pending', status_label: '待处理', status_tone: 'pending', badges: [] },
  }
}

function dayFor(date: string) {
  const nextDay = date === '2026-12-22'
  const tasks = nextDay
    ? [cleaningTask({ propertyId: 'property-a', propertyCode: 'TEST-A-101', title: 'TEST-第二天排班源', cleanerId: 'cleaner-a-22', inspectorId: 'inspector-a-22', date })]
    : [
        cleaningTask({ propertyId: 'property-a', propertyCode: 'TEST-A-101', title: 'TEST-第一天排班源 A', cleanerId: 'cleaner-a-21', inspectorId: 'inspector-a-21', date }),
        cleaningTask({ propertyId: 'property-b', propertyCode: 'TEST-B-202', title: 'TEST-第一天排班源 B', cleanerId: null, inspectorId: 'inspector-b-21', date }),
        cleaningTask({ propertyId: 'property-c', propertyCode: 'TEST-C-303', title: 'TEST-第一天排班源 C', cleanerId: 'cleaner-c-21', inspectorId: null, date }),
      ]
  return {
    date,
    rows: [{
      row_key: 'region:TEST-roster',
      row_title: 'TEST-完整排班名单',
      row_type: 'region',
      row_order: 1,
      assignments: {},
      subrow_order: ['subrow:default'],
      subrows: [{ subrow_key: 'subrow:default', tasks }],
    }],
    property_followups: propertyFollowups.map((task) => ({ ...task, task_date: date })),
    region_rows: [],
    final_group_rows: [],
    deferred_rows: [],
    entry_readiness: { ready_for_final_grouping: true, unresolved_primary_count: 0, pending_inspection_count: 0, skipped_count: 0 },
  }
}

async function unusedLoopbackPort() {
  return await new Promise<number>((resolve, reject) => {
    const server = http.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not allocate a loopback port'))
        return
      }
      server.close((error) => error ? reject(error) : resolve(address.port))
    })
  })
}

async function waitForServer(baseUrl: string, process: ChildProcess, log: () => string) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (process.exitCode !== null) throw new Error(`Next exited ${process.exitCode} before ready\n${log()}`)
    try {
      await new Promise<void>((resolve, reject) => {
        const request = http.get(`${baseUrl}/task-center`, (response) => {
          response.resume()
          resolve()
        })
        request.once('error', reject)
        request.setTimeout(1_500, () => request.destroy(new Error('poll timeout')))
      })
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  }
  throw new Error(`Next did not become ready\n${log()}`)
}

async function installSyntheticApi(page: Page, baseUrl: string, counters: {
  externalAttempts: number
  writeAttempts: number
  authReads: number
  dayReads: string[]
}) {
  await page.context().addCookies([{ name: 'auth', value: token, url: baseUrl, sameSite: 'Lax' }])
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.protocol !== 'blob:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) {
      counters.externalAttempts += 1
      await route.abort('blockedbyclient')
      return
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue()
      return
    }
    if (!['GET', 'HEAD'].includes(request.method())) {
      counters.writeAttempts += 1
      await route.abort('blockedbyclient')
      return
    }
    let body: unknown = {}
    if (url.pathname === '/api/task-center/day') {
      const date = url.searchParams.get('date') || ''
      counters.dayReads.push(date)
      body = dayFor(date)
    } else if (url.pathname === '/api/cleaning/staff') body = staff
    else if (url.pathname === '/api/properties') body = []
    else if (url.pathname === '/api/auth/me') {
      counters.authReads += 1
      body = { id: 'mz188-synthetic-admin', role: 'admin', name: syntheticAccountName }
    } else if (url.pathname === '/api/rbac/my-permissions') body = []
    else if (url.pathname === '/api/version') body = { frontend: '044696b38d1f3c240ceb88f1c89259fc0157830a', environment: 'synthetic' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

function sectionShape(page: Page, section: 'assigned' | 'unassigned') {
  return page.locator(`[data-property-followup-assignment-section="${section}"]`)
}

describe('MZ-188 property follow-up assignment sections', () => {
  it('renders assigned above unassigned, keeps each item once, and shows the complete selected-date cleaning roster', async () => {
    expect(syntheticAccountName.startsWith('TEST-')).toBe(true)
    expect(propertyFollowups.every((task) => task.title.startsWith('TEST-'))).toBe(true)

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mz188-page-test-'))
    const clockPath = path.join(tempRoot, 'fixed-clock.cjs')
    fs.writeFileSync(clockPath, [
      `'use strict'`,
      `const NativeDate = Date`,
      `const fixedNow = ${JSON.stringify(fixedNow)}`,
      `global.Date = new Proxy(NativeDate, {`,
      `  construct(target, args, newTarget) { return Reflect.construct(target, args.length ? args : [fixedNow], newTarget) },`,
      `  apply(target, thisArg, args) { return args.length ? Reflect.apply(target, thisArg, args) : new target(fixedNow).toString() },`,
      `})`,
      ``,
    ].join('\n'))

    const port = await unusedLoopbackPort()
    const baseUrl = `http://127.0.0.1:${port}`
    const apiBase = 'http://127.0.0.1:9'
    const counters = { externalAttempts: 0, writeAttempts: 0, authReads: 0, dayReads: [] as string[] }
    let serverLog = ''
    let browser: Browser | undefined
    let server: ChildProcess | null = null
    let lease: Awaited<ReturnType<typeof acquireTaskCenterBrowserLease>> | null = null

    try {
      lease = await acquireTaskCenterBrowserLease(process.cwd())
      server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
        cwd: process.cwd(),
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          NODE_ENV: 'development',
          NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${clockPath}`].filter(Boolean).join(' '),
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_API_BASE_URL: apiBase,
          NEXT_PUBLIC_API_BASE_DEV: apiBase,
          NEXT_PUBLIC_API_BASE: apiBase,
          COMMIT_REF: '044696b38d1f3c240ceb88f1c89259fc0157830a',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
      server.stdout?.on('data', (chunk) => { serverLog += String(chunk) })
      server.stderr?.on('data', (chunk) => { serverLog += String(chunk) })
      await waitForServer(baseUrl, server, () => serverLog.slice(-8_000))
      browser = await chromium.launch({ headless: true })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } })
      await context.addInitScript(({ syntheticToken, syntheticNow }) => {
        localStorage.setItem('token', syntheticToken)
        localStorage.setItem('role', 'admin')
        const NativeDate = Date
        globalThis.Date = new Proxy(NativeDate, {
          construct(target, args, newTarget) {
            return Reflect.construct(target, args.length ? args : [syntheticNow], newTarget)
          },
          apply(target, thisArg, args) {
            return args.length ? Reflect.apply(target, thisArg, args) : new target(syntheticNow).toString()
          },
        })
      }, { syntheticToken: token, syntheticNow: fixedNow })

      const page = await context.newPage()
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await installSyntheticApi(page, baseUrl, counters)
      await page.goto(`${baseUrl}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      await page.getByText('退房日房源待办', { exact: true }).waitFor({ state: 'visible', timeout: 90_000 })
      await page.getByText('TEST-FILTER-ONLY-A 已派维修', { exact: false }).waitFor({ state: 'visible', timeout: 30_000 })
      expect(page.url()).toBe(`${baseUrl}/task-center`)
      expect(counters.authReads).toBeGreaterThan(0)
      expect(counters.dayReads).toContain('2026-12-21')

      const sectionOrder = await page.locator('[data-property-followup-assignment-section]').evaluateAll((sections) => sections.map((section) => section.getAttribute('data-property-followup-assignment-section')))
      expect(sectionOrder).toEqual(['assigned', 'unassigned'])
      const assigned = sectionShape(page, 'assigned')
      const unassigned = sectionShape(page, 'unassigned')
      await assigned.waitFor({ state: 'visible' })
      await unassigned.waitFor({ state: 'visible' })
      expect(await assigned.locator('[data-property-followup-assignment-toggle]').getAttribute('aria-expanded')).toBe('true')
      expect(await unassigned.locator('[data-property-followup-assignment-toggle]').getAttribute('aria-expanded')).toBe('true')
      expect(await assigned.locator('[data-property-followup-assignment-toggle]').innerText()).toContain('已派工')
      expect(await assigned.locator('[data-property-followup-assignment-toggle]').innerText()).toContain('3 项')
      expect(await unassigned.locator('[data-property-followup-assignment-toggle]').innerText()).toContain('未派工')
      expect(await unassigned.locator('[data-property-followup-assignment-toggle]').innerText()).toContain('3 项')

      const assignedKeys = await assigned.locator('[data-property-followup-item-key]').evaluateAll((items) => items.map((item) => item.getAttribute('data-property-followup-item-key')))
      const unassignedKeys = await unassigned.locator('[data-property-followup-item-key]').evaluateAll((items) => items.map((item) => item.getAttribute('data-property-followup-item-key')))
      expect(assignedKeys).toEqual([
        'followup:property_maintenance:a-maintenance-assigned',
        'followup:property_daily_necessities:a-daily-assigned',
        'followup:property_deep_cleaning:b-deep-assigned',
      ])
      expect(unassignedKeys).toEqual([
        'followup:property_maintenance:a-maintenance-unassigned',
        'followup:property_deep_cleaning:a-deep-unassigned',
        'followup:property_daily_necessities:c-daily-unassigned',
      ])
      const allKeys = [...assignedKeys, ...unassignedKeys]
      expect(allKeys).toHaveLength(propertyFollowups.length)
      expect(new Set(allKeys)).toEqual(new Set(propertyFollowups.map((task) => task.item_key)))
      expect(await assigned.locator('[data-property-followup-property="id:property-a"]').count()).toBe(1)
      expect(await unassigned.locator('[data-property-followup-property="id:property-a"]').count()).toBe(1)

      for (const key of [...assignedKeys.slice(0, 2), ...unassignedKeys.slice(0, 2)]) {
        const card = page.locator(`[data-property-followup-item-key="${key}"]`)
        const cardText = await card.innerText()
        expect(cardText.indexOf('待处理')).toBeGreaterThanOrEqual(0)
        expect(cardText.indexOf('清洁：TEST-清洁员 A-21｜检查：TEST-检查员 A-21')).toBeGreaterThan(cardText.indexOf('待处理'))
      }
      expect(await page.locator('[data-property-followup-item-key="followup:property_deep_cleaning:b-deep-assigned"]').innerText()).toContain('清洁：没安排｜检查：TEST-检查员 B-21')
      expect(await page.locator('[data-property-followup-item-key="followup:property_daily_necessities:c-daily-unassigned"]').innerText()).toContain('清洁：TEST-清洁员 C-21｜检查：没安排')

      await assigned.locator('[data-property-followup-assignment-toggle]').click()
      expect(await assigned.locator('[data-property-followup-assignment-toggle]').getAttribute('aria-expanded')).toBe('false')
      expect(await assigned.locator('[data-property-followup-assignment-content]').count()).toBe(0)
      expect(await assigned.locator('[data-property-followup-assignment-toggle]').isVisible()).toBe(true)
      expect(await unassigned.locator('[data-property-followup-assignment-content]').isVisible()).toBe(true)
      await assigned.locator('[data-property-followup-assignment-toggle]').click()
      await unassigned.locator('[data-property-followup-assignment-toggle]').click()
      expect(await assigned.locator('[data-property-followup-assignment-content]').isVisible()).toBe(true)
      expect(await unassigned.locator('[data-property-followup-assignment-content]').count()).toBe(0)
      await unassigned.locator('[data-property-followup-assignment-toggle]').click()

      const search = page.getByPlaceholder('搜索房号或任务...')
      await search.fill('TEST-FILTER-ONLY-A')
      await page.getByText('TEST-第一天排班源 A', { exact: true }).waitFor({ state: 'hidden' })
      expect(await page.locator('[data-property-followup-item-key]').count()).toBe(4)
      const filteredRosters = await page.locator('[data-property-followup-roster]').allInnerTexts()
      expect(filteredRosters).toEqual(Array(4).fill('清洁：TEST-清洁员 A-21｜检查：TEST-检查员 A-21'))
      await search.clear()

      const currentDateTitle = page.getByText('2026-12-21', { exact: true })
      const navButtons = currentDateTitle.locator('..').getByRole('button')
      expect(await navButtons.count()).toBe(2)
      await navButtons.nth(1).click()
      await page.getByText('2026-12-22', { exact: true }).waitFor({ state: 'visible' })
      await page.getByText('清洁：TEST-清洁员 A-22｜检查：TEST-检查员 A-22', { exact: true }).first().waitFor({ state: 'visible' })
      expect(counters.dayReads).toContain('2026-12-22')
      expect(await page.locator('[data-property-followup-item-key="followup:property_maintenance:a-maintenance-assigned"] [data-property-followup-roster]').innerText()).toBe('清洁：TEST-清洁员 A-22｜检查：TEST-检查员 A-22')

      await page.setViewportSize({ width: 390, height: 844 })
      expect(await sectionShape(page, 'assigned').locator('[data-property-followup-assignment-toggle]').isVisible()).toBe(true)
      expect(await sectionShape(page, 'unassigned').locator('[data-property-followup-assignment-toggle]').isVisible()).toBe(true)
      const evidenceDir = String(process.env.MZ188_EVIDENCE_DIR || '').trim()
      if (evidenceDir) {
        fs.mkdirSync(evidenceDir, { recursive: true })
        await page.screenshot({ path: path.join(evidenceDir, 'mz188-narrow-synthetic.png'), fullPage: true })
        await page.setViewportSize({ width: 1440, height: 1100 })
        await page.screenshot({ path: path.join(evidenceDir, 'mz188-wide-synthetic.png'), fullPage: true })
      }

      console.log(`MZ188_NETWORK_EVIDENCE external_attempts=${counters.externalAttempts} blocked_api_writes=${counters.writeAttempts} page_errors=${pageErrors.length}`)
      expect(counters.externalAttempts).toBe(0)
      expect(counters.writeAttempts).toBe(0)
      expect(pageErrors).toEqual([])
      await context.close()
    } finally {
      try {
        await browser?.close().catch(() => {})
        await stopTaskCenterBrowserServer(server)
        await lease?.release()
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 250))
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }
  }, 180_000)
})
