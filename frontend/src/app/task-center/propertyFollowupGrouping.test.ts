import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { describe, expect, it } from 'vitest'
import { acquireTaskCenterBrowserLease, stopTaskCenterBrowserServer } from '../../../test/taskCenterBrowserProcess'
import { groupPropertyFollowupsForDisplay } from './taskCenterDisplay'

const fixedNow = '2026-12-16T00:00:00.000Z'
const token = 'mz179-synthetic-admin-token'
const syntheticAccountName = 'TEST-MZ-179 Synthetic Admin'

const kindBySource = {
  property_maintenance: 'maintenance',
  property_deep_cleaning: 'deep_cleaning',
  property_daily_necessities: 'daily_necessities',
} as const

type SourceType = keyof typeof kindBySource

function followup({
  id,
  sourceType,
  region,
  propertyId,
  propertyCode,
  propertyTitle,
  submittedAt,
  summary,
  photoCount,
}: {
  id: string
  sourceType: SourceType
  region: string | null
  propertyId: string
  propertyCode: string
  propertyTitle: string
  submittedAt: string | null
  summary: string
  photoCount: number
}) {
  return {
    item_key: `followup:${sourceType}:${id}`,
    task_source: 'work',
    task_id: `${sourceType}:${id}`,
    task_ids: [`${sourceType}:${id}`],
    task_kind: kindBySource[sourceType],
    source_type: sourceType,
    source_id: id,
    property_id: propertyId,
    property_code: propertyCode,
    property_region: region,
    status: 'pending',
    title: propertyTitle,
    detail: summary,
    summary,
    followup_preview: { area: 'TEST-合成区域', summary, photo_count: photoCount },
    followup_submitted_at: submittedAt,
    task_date: '2026-12-16',
    assignee_id: null,
    cleaner_id: null,
    inspector_id: null,
    urgency: 'medium',
    scheduled_at: null,
    display_conflicts: [],
    management_actions: [{ id: 'assign_executor', label: '分配执行人', enabled: true }],
    display_state: {
      status_key: 'pending',
      status_label: '待分配',
      status_tone: 'pending',
      badges: [],
    },
  }
}

const propertyFollowups = [
  followup({ id: 'a-deep-new', sourceType: 'property_deep_cleaning', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-15T10:00:00+11:00', summary: 'TEST-深清较新记录', photoCount: 1 }),
  followup({ id: 'b-maintenance', sourceType: 'property_maintenance', region: 'TEST-Docklands', propertyId: 'property-b', propertyCode: 'TEST-B-202', propertyTitle: 'TEST-房源 B', submittedAt: '2026-12-15T09:00:00+11:00', summary: 'TEST-B 维修记录', photoCount: 1 }),
  followup({ id: 'a-maintenance-new', sourceType: 'property_maintenance', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-15T08:00:00+11:00', summary: 'TEST-维修较新记录', photoCount: 3 }),
  followup({ id: 'c-daily', sourceType: 'property_daily_necessities', region: null, propertyId: 'property-c', propertyCode: 'TEST-C-303', propertyTitle: 'TEST-房源 C', submittedAt: '2026-12-15T06:00:00+11:00', summary: 'TEST-无区域日用品记录', photoCount: 0 }),
  followup({ id: 'a-maintenance-old', sourceType: 'property_maintenance', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-15T07:00:00+11:00', summary: 'TEST-维修旧记录', photoCount: 2 }),
  followup({ id: 'a-daily', sourceType: 'property_daily_necessities', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: null, summary: 'TEST-日用品记录', photoCount: 0 }),
  followup({ id: 'a-deep-old', sourceType: 'property_deep_cleaning', region: 'TEST-Melbourne', propertyId: 'property-a', propertyCode: 'TEST-A-101', propertyTitle: 'TEST-房源 A', submittedAt: '2026-12-15T09:30:00+11:00', summary: 'TEST-深清旧记录', photoCount: 5 }),
]

const expectedKeys = [
  'followup:property_maintenance:a-maintenance-old',
  'followup:property_maintenance:a-maintenance-new',
  'followup:property_deep_cleaning:a-deep-old',
  'followup:property_deep_cleaning:a-deep-new',
  'followup:property_daily_necessities:a-daily',
  'followup:property_maintenance:b-maintenance',
  'followup:property_daily_necessities:c-daily',
]

const expectedVisibleTimes = new Map([
  ['followup:property_deep_cleaning:a-deep-new', '提交于 2026-12-15 10:00'],
  ['followup:property_maintenance:b-maintenance', '提交于 2026-12-15 09:00'],
  ['followup:property_maintenance:a-maintenance-new', '提交于 2026-12-15 08:00'],
  ['followup:property_daily_necessities:c-daily', '提交于 2026-12-15 06:00'],
  ['followup:property_maintenance:a-maintenance-old', '提交于 2026-12-15 07:00'],
  ['followup:property_deep_cleaning:a-deep-old', '提交于 2026-12-15 09:30'],
])

const day = {
  date: '2026-12-16',
  rows: [],
  property_followups: propertyFollowups,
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

async function installSyntheticApi(page: Page, baseUrl: string) {
  await page.context().addCookies([{ name: 'auth', value: token, url: baseUrl, sameSite: 'Lax' }])
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.protocol !== 'blob:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) {
      await route.abort('blockedbyclient')
      return
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue()
      return
    }
    if (!['GET', 'HEAD'].includes(route.request().method())) {
      await route.abort('blockedbyclient')
      return
    }
    let body: unknown = {}
    if (url.pathname === '/api/task-center/day') body = day
    else if (url.pathname === '/api/cleaning/staff') body = []
    else if (url.pathname === '/api/properties') body = []
    else if (url.pathname === '/api/auth/me') body = { id: 'mz179-synthetic-admin', role: 'admin', name: syntheticAccountName }
    else if (url.pathname === '/api/rbac/my-permissions') body = []
    else if (url.pathname === '/api/version') body = { frontend: 'd054405e', environment: 'synthetic' }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

describe('MZ-179 property follow-up display grouping', () => {
  it('wires the real task-center page to region/property/kind grouping without losing source tasks', async () => {
    expect(syntheticAccountName.startsWith('TEST-')).toBe(true)
    expect(propertyFollowups.every((task) => task.title.startsWith('TEST-'))).toBe(true)
    expect(propertyFollowups.filter((task) => task.property_region).every((task) => task.property_region?.startsWith('TEST-'))).toBe(true)

    const helperKeys = groupPropertyFollowupsForDisplay(propertyFollowups, {
      region: (task) => task.property_region,
      propertyId: (task) => task.property_id,
      propertyCode: (task) => task.property_code,
      propertyLabel: (task) => task.title,
      sourceType: (task) => task.source_type,
      submittedAt: (task) => task.followup_submitted_at,
    }).flatMap((region) => region.properties.flatMap((property) => property.tasks.map((task) => task.item_key)))
    expect(helperKeys).toEqual(expectedKeys)

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mz179-page-test-'))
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
          COMMIT_REF: 'd054405eab173b185009a99c7dd3beea6f4c4dee',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      })
      server.stdout?.on('data', (chunk) => { serverLog += String(chunk) })
      server.stderr?.on('data', (chunk) => { serverLog += String(chunk) })
      await waitForServer(baseUrl, server, () => serverLog.slice(-8_000))
      browser = await chromium.launch({ headless: true })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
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
      await installSyntheticApi(page, baseUrl)
      await page.goto(`${baseUrl}/task-center`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      await page.getByText('退房日房源待办', { exact: true }).waitFor({ state: 'visible', timeout: 90_000 })
      await page.getByText('TEST-无区域日用品记录', { exact: false }).waitFor({ state: 'visible', timeout: 30_000 })

      const bodyText = await page.locator('body').innerText()
      const renderedMarkerOrder = propertyFollowups
        .map((task) => ({ key: task.item_key, position: bodyText.indexOf(task.summary) }))
        .sort((left, right) => left.position - right.position)
      expect(renderedMarkerOrder.every((item) => item.position >= 0)).toBe(true)
      expect(renderedMarkerOrder.map((item) => item.key)).toEqual(expectedKeys)

      const domGrouping = await page.locator('[data-property-followup-region]').evaluateAll((regions) => regions.map((region) => ({
        region: region.getAttribute('data-property-followup-region'),
        properties: Array.from(region.querySelectorAll(':scope [data-property-followup-property]')).map((property) => ({
          property: property.getAttribute('data-property-followup-property'),
          label: property.getAttribute('aria-label'),
          keys: Array.from(property.querySelectorAll(':scope [data-property-followup-item-key]')).map((item) => item.getAttribute('data-property-followup-item-key')),
          sources: Array.from(property.querySelectorAll(':scope [data-property-followup-item-key]')).map((item) => item.getAttribute('data-property-followup-source')),
        })),
      })))

      expect(domGrouping).toEqual([
        { region: 'TEST-Melbourne', properties: [{ property: 'id:property-a', label: 'TEST-房源 A待办', keys: expectedKeys.slice(0, 5), sources: ['property_maintenance', 'property_maintenance', 'property_deep_cleaning', 'property_deep_cleaning', 'property_daily_necessities'] }] },
        { region: 'TEST-Docklands', properties: [{ property: 'id:property-b', label: 'TEST-房源 B待办', keys: [expectedKeys[5]], sources: ['property_maintenance'] }] },
        { region: '未分区', properties: [{ property: 'id:property-c', label: 'TEST-房源 C待办', keys: [expectedKeys[6]], sources: ['property_daily_necessities'] }] },
      ])
      const renderedKeys = domGrouping.flatMap((region) => region.properties.flatMap((property) => property.keys))
      expect(renderedKeys).toHaveLength(propertyFollowups.length)
      expect(new Set(renderedKeys)).toEqual(new Set(propertyFollowups.map((task) => task.item_key)))
      for (const task of propertyFollowups) {
        const card = page.locator(`[data-property-followup-item-key="${task.item_key}"]`)
        const expectedTime = expectedVisibleTimes.get(task.item_key)
        if (expectedTime) {
          const time = card.locator('time')
          expect(await time.count()).toBe(1)
          expect(await time.isVisible()).toBe(true)
          expect((await time.innerText()).trim()).toBe(expectedTime)
        } else {
          const missingTime = card.getByText('提交时间未记录', { exact: true })
          expect(await missingTime.count()).toBe(1)
          expect(await missingTime.isVisible()).toBe(true)
        }
      }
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
