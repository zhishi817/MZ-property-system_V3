import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { Client } from 'pg'
import { maintenanceInvoiceIssueDate } from '../../src/lib/maintenanceInvoiceDraft'

async function main() {
  const url = new URL(String(process.env.DATABASE_URL || ''))
  const dataDir = String(process.env.MZ_INVOICE_TEST_DATA_DIR || '')
  assert.equal(process.env.MZ_INVOICE_TEST_EPHEMERAL, 'yes')
  assert.equal(url.protocol, 'postgresql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.ok(Number(url.port) >= 1024 && Number(url.port) !== 5432)
  assert.match(url.pathname, /^\/mz_invoice_qa_[a-z0-9_]+$/)
  assert.equal(url.search, '?sslmode=disable')
  assert.match(dataDir, /^\/tmp\/mz-invoice-pg\.[A-Za-z0-9]+\/data$/)
  const control = new Client({ connectionString: String(url) })
  await control.connect()
  let pool: any
  let server: any
  let closePdfBrowser: (() => Promise<void>) | undefined
  try {
    const result = await control.query('SHOW data_directory')
    assert.equal(fs.realpathSync(result.rows[0].data_directory), fs.realpathSync(dataDir))
    const { router, warmupInvoicesModule } = await import('../../src/modules/invoices')
    pool = (await import('../../src/dbAdapter')).pgPool
    const propertyOnly = process.env.MZ_INVOICE_TEST_WEB === 'property'
    const draftOnly = process.env.MZ_INVOICE_TEST_WEB === 'draft'
    const web = process.env.MZ_INVOICE_TEST_WEB === 'yes' || propertyOnly || draftOnly
    const frontendOrigin = process.env.MZ_INVOICE_TEST_FRONTEND_ORIGIN || 'http://localhost:3000'
    assert.match(frontendOrigin, /^http:\/\/(?:localhost|127\.0\.0\.1):[0-9]+$/)
    if (web) closePdfBrowser = (await import('../../src/lib/playwright')).resetChromiumBrowser
    await warmupInvoicesModule()
    await control.query(`
      CREATE TABLE properties (id text PRIMARY KEY, code text, landlord_id text, address text);
      CREATE TABLE landlords (id text PRIMARY KEY, name text, archived boolean, company_name text,
        email text, emails text[], abn text, phone text, property_ids text[]);
      CREATE TABLE property_maintenance (id text PRIMARY KEY, status text, pay_method text,
        property_id text, deleted_at timestamptz, work_no text, maintenance_amount numeric,
        has_parts boolean, parts_amount numeric, has_gst boolean, maintenance_amount_includes_gst boolean,
        invoice_description_en text, completed_at timestamptz);
      INSERT INTO landlords (id,name,archived) VALUES ('owner','Fixture owner',false);
      INSERT INTO properties VALUES ('prop','QA-001','owner','18 Fixture Avenue, Melbourne VIC 3000'),
        ('prop-other','QA-002','owner','28 Test Street, Melbourne VIC 3000');
      INSERT INTO invoice_companies (id,code,legal_name,abn,is_default,bank_account_name,payment_note)
        VALUES ('issuer','HO','  HOMIXA   SERVICE PTY LTD ','12345678900',false,'Should not display','Please transfer'),
          ('default-mz','MZ','Fixture generic company','12345678901',true,'Other bank','Other payment note');
      INSERT INTO property_maintenance (id,status,pay_method,property_id,maintenance_amount,has_gst,maintenance_amount_includes_gst,invoice_description_en)
        VALUES ('order-a','closed','landlord_pay','prop',88,true,true,'Replaced damaged blind cord'),
          ('order-b','closed','landlord_pay','prop-other',99,true,true,'Resealed shower'),
          ('rent','closed','rent_deduction','prop',33,false,false,'Not eligible'),
          ('review','completed','landlord_pay','prop',33,false,false,'Not reviewed'),
          ('draft','closed','landlord_pay','prop',55,false,false,'Existing draft'),
          ('old-fallback','closed','landlord_pay','prop',56,false,false,'Latest saved English'),
          ('issued','closed','landlord_pay','prop',55,false,false,'Existing issued'),
          ('missing-completion','closed','landlord_pay','prop',55,false,false,'Missing completion'),
          ('missing-issuer','closed','landlord_pay','prop',55,false,false,'Missing issuer'),
          ('order-browser','closed','landlord_pay','prop',80,true,false,'Browser test repair');
      UPDATE property_maintenance SET completed_at='2025-12-31T13:30:00Z' WHERE id <> 'missing-completion';
      INSERT INTO invoices (id,company_id,primary_source_type,primary_source_id,bill_to_name,status,invoice_no,total,amount_due,tax_total)
        VALUES ('draft-inv','issuer','work_order','draft','Fixture owner','draft',NULL,55,55,0),
          ('issued-inv','issuer','work_order','issued','Fixture owner','issued','HISTORICAL',55,55,0),
          ('fallback-inv','issuer','work_order','old-fallback','Fixture owner','draft',NULL,56,56,0);
      INSERT INTO invoice_line_items (id,invoice_id,description,quantity,unit_price,gst_type,tax_amount,line_subtotal,line_total,sort_order)
        VALUES ('fixture-draft-line','draft-inv','Draft work description',1,55,'GST_FREE',0,55,55,0),
          ('fallback-line','fallback-inv','Maintenance service (QA-001)',1,56,'GST_FREE',0,56,56,0);
    `)
    const fixtureToken = 'demo.' + Buffer.from(JSON.stringify({ role: 'admin', sub: 'isolated-qa' })).toString('base64url') + '.fixture'
    const app = express()
    app.use(express.json())
    // Test-only identity injection on a loopback ephemeral listener; real route authorization remains in place.
    app.use((req, _res, next) => {
      const cookie = (req.get('cookie') || '').split(';').map(x => x.trim()).includes('auth=' + fixtureToken)
      const role = req.get('x-test-role') || (web && (cookie || req.get('authorization') === 'Bearer ' + fixtureToken) ? 'admin' : undefined)
      if (role) (req as any).user = { role, sub: 'fixture-actor' }
      next()
    })
    app.use('/invoices', router)
    if (web) {
      app.use('/api/invoices', router)
      app.get('/api/crud/property_maintenance', async (req, res) => {
        const offset = Number(req.query.offset || 0)
        const fixtures = offset >= 10
          ? [{ id: 'order-a', property_id: 'prop', property_code: 'QA-001', work_no: 'Fixture-two', status: 'closed', pay_method: 'landlord_pay', maintenance_amount: 88 }]
          : [{ id: 'rent', property_id: 'prop', property_code: 'QA-001', work_no: 'Fixture-rent', status: 'closed', pay_method: 'rent_deduction', maintenance_amount: 33 }]
        res.set('X-Total-Count', '25').json(fixtures)
      })
      app.get('/api/auth/me', (_req, res) => res.json({ username: 'Isolated QA', role: 'admin' }))
      app.get('/api/properties', (_req, res) => res.json([{ id: 'prop', code: 'QA-001' }]))
      app.use('/api', (_req, res) => res.json([]))
      // Forward page/assets only to the existing Next development frontend. Business requests never reach its API.
      app.use(async (req, res) => {
        if (req.method !== 'GET' || !req.originalUrl.startsWith('/') || req.originalUrl.startsWith('//')) return res.sendStatus(404)
        try {
          const upstream = await fetch(frontendOrigin + req.originalUrl, { redirect: 'manual',
            headers: req.headers.cookie ? { cookie: req.headers.cookie } : {} })
          const contentType = upstream.headers.get('content-type')
          const location = upstream.headers.get('location')
          if (contentType) res.set('Content-Type', contentType)
          if (location) res.set('Location', location)
          res.status(upstream.status).send(Buffer.from(await upstream.arrayBuffer()))
        } catch { res.sendStatus(502) }
      })
    }
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const base = origin + '/invoices'
    if (web) process.env.FRONTEND_BASE_URL = origin
    async function call(path: string, method = 'GET', body?: unknown, role: string | null = 'admin') {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', ...(role ? { 'x-test-role': role } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { code: response.status, payload: await response.json() as any }
    }
    const prefill = (id: string, role?: string | null) => call('/work-order/' + id + '/archive-prefill', 'GET', undefined, role)
    const confirm = (id: string, body: any, role?: string | null) => call('/work-order/' + id + '/archive-invoice', 'POST', body, role)
    function reviewed(p: any, override = {}) {
      const d = p.draft
      return { review_key: p.review_key, company_id: d.company_id, bill_to_name: d.bill_to_name,
        bill_to_email: d.bill_to_email || '', bill_to_phone: d.bill_to_phone || '', bill_to_abn: d.bill_to_abn || '',
        bill_to_address: d.bill_to_address || '', notes: d.notes || '', terms: d.terms || '',
        description: d.line_items[0].description, ...override }
    }
    async function generate(id: string, role?: string | null) {
      const p = await prefill(id, role)
      if (p.code !== 200) return p
      return confirm(id, p.payload.draft ? reviewed(p.payload) : {}, role)
    }
    assert.equal((await generate('order-a', null)).code, 401)
    assert.equal((await generate('order-a', 'fixture_no_perms')).code, 403)
    assert.equal((await generate('rent')).code, 409)
    assert.equal((await generate('review')).code, 409)
    assert.equal((await generate('issued')).code, 409)
    const missingDate = await generate('missing-completion')
    assert.equal(missingDate.code, 409)
    assert.match(missingDate.payload.message, /完成时间/)
    await control.query("UPDATE invoice_companies SET status='inactive' WHERE id='issuer'")
    const missingIssuer = await generate('missing-issuer')
    assert.equal(missingIssuer.code, 409)
    assert.match(missingIssuer.payload.message, /Homixa/)
    assert.equal((await control.query("SELECT COUNT(*)::int AS count FROM invoices WHERE primary_source_id IN ('missing-completion','missing-issuer')")).rows[0].count, 0)
    await control.query("UPDATE invoice_companies SET status='active' WHERE id='issuer'")
    const reviewA = await prefill('order-a')
    const reviewB = await prefill('order-b')
    assert.equal(reviewA.code, 200)
    assert.deepEqual([reviewA.payload.draft.company_id, reviewA.payload.draft.service_date], ['issuer', '2026-01-01'])
    assert.equal(reviewA.payload.draft.invoice_no, undefined)
    assert.equal((await control.query('SELECT COUNT(*)::int AS n FROM invoice_number_sequences')).rows[0].n, 0)
    assert.equal((await control.query('SELECT COUNT(*)::int AS n FROM invoice_payment_events')).rows[0].n, 0)
    assert.equal((await confirm('order-a', {})).code, 400)
    assert.equal((await confirm('order-a', reviewed(reviewA.payload, { invoice_no: 'MANUAL' }))).code, 400)
    assert.equal((await confirm('order-b', reviewed(reviewA.payload))).code, 409)
    const results = await Promise.all([
      confirm('order-a', reviewed(reviewA.payload)), confirm('order-a', reviewed(reviewA.payload)),
      confirm('order-b', reviewed(reviewB.payload, { company_id: 'default-mz', bill_to_email: 'verified@example.test', notes: 'Fixture note' })),
    ])
    assert.deepEqual(results.slice(0, 2).map(r => r.code).sort(), [200, 201], JSON.stringify(results))
    assert.equal(results[2].code, 201, JSON.stringify(results))
    const a = results[0].payload.invoice_id
    assert.equal(results[1].payload.invoice_id, a)
    const first = (await call('/' + a)).payload
    const second = (await call('/' + results[2].payload.invoice_id)).payload
    assert.equal(first.status, 'paid')
    assert.equal(Number(first.amount_paid), 88)
    assert.equal(Number(first.amount_due), 0)
    const actualIssueDate = maintenanceInvoiceIssueDate()
    assert.equal(first.issue_date, actualIssueDate)
    assert.equal(first.company_id, 'issuer')
    assert.match(first.invoice_no, new RegExp('^HOINV' + actualIssueDate.slice(0, 4) + '[0-9]{4}$'))
    assert.equal(first.notes, 'Service date: 2026-01-01')
    assert.equal(second.company_id, 'default-mz')
    assert.equal(second.bill_to_email, 'verified@example.test')
    assert.equal(second.notes, 'Service date: 2026-01-01\nFixture note')
    assert.notEqual(first.invoice_no, second.invoice_no)
    assert.equal(first.payment_method, 'maintenance_owner_archive')
    assert.equal(first.line_items[0].description, 'Replaced damaged blind cord')
    await control.query("UPDATE property_maintenance SET completed_at=NULL WHERE id='order-a'")
    assert.deepEqual(await generate('order-a'), { code: 200, payload: { invoice_id: a } })
    const reused = (await call('/' + a)).payload
    assert.equal(reused.issue_date, actualIssueDate)
    assert.equal(reused.invoice_no, first.invoice_no)
    assert.equal(first.sent_at, null)
    assert.equal(first.due_date, null)
    assert.equal(first.sources[0].source_id, 'order-a')
    const firstAddress = 'QA-001 / 18 Fixture Avenue, Melbourne VIC 3000'
    const secondAddress = 'QA-002 / 28 Test Street, Melbourne VIC 3000'
    assert.equal(first.bill_to_address, firstAddress)
    assert.equal(second.bill_to_address, secondAddress)
    assert.equal((await control.query('SELECT bill_to_address FROM invoices WHERE id=$1', [a])).rows[0].bill_to_address, firstAddress)
    const previewCommaAddress = 'QA-001, 18 Fixture Avenue, Melbourne VIC 3000'
    await control.query('UPDATE invoices SET bill_to_address=$1 WHERE id=$2', [previewCommaAddress, a])
    assert.equal((await call('/' + a)).payload.bill_to_address, firstAddress)
    assert.equal((await control.query('SELECT bill_to_address FROM invoices WHERE id=$1', [a])).rows[0].bill_to_address, previewCommaAddress)
    await control.query('UPDATE invoices SET bill_to_address=$1 WHERE id=$2', [firstAddress, a])
    assert.deepEqual(await generate('draft'), { code: 200, payload: { invoice_id: 'draft-inv' } })
    assert.equal((await call('/draft-inv')).payload.status, 'paid')
    assert.equal((await call('/draft-inv')).payload.line_items[0].description, 'Draft work description')
    assert.equal((await generate('old-fallback')).code, 200)
    assert.equal((await call('/fallback-inv')).payload.line_items[0].description, 'Latest saved English')
    await control.query("UPDATE property_maintenance SET invoice_description_en='Post-issue change' WHERE id='old-fallback'")
    assert.equal((await generate('old-fallback')).code, 200)
    assert.equal((await call('/fallback-inv')).payload.line_items[0].description, 'Latest saved English')
    assert.equal((await call('/fallback-inv')).payload.bill_to_address, firstAddress)
    await control.query("UPDATE invoices SET bill_to_address=NULL WHERE id='fallback-inv'")
    assert.equal((await call('/fallback-inv')).payload.bill_to_address, firstAddress)
    assert.equal((await control.query("SELECT bill_to_address FROM invoices WHERE id='fallback-inv'")).rows[0].bill_to_address, null)
    assert.equal((await call('/issued-inv')).payload.status, 'issued')
    assert.equal((await call('/issued-inv')).payload.bill_to_address, null)
    const edited = await call('/' + a, 'PATCH', {
      bill_to_name: 'Corrected fixture owner', payment_method: 'bank_transfer', amount_paid: 0,
      line_items: [{ description: 'Corrected blind cord description', quantity: 1, unit_price: 88, gst_type: 'GST_INCLUDED_10' }],
    })
    assert.equal(edited.code, 200, JSON.stringify(edited))
    assert.equal(edited.payload.invoice_no, first.invoice_no)
    assert.equal(edited.payload.payment_method, first.payment_method)
    assert.equal(Number(edited.payload.amount_due), 0)
    assert.equal((await call('/' + a)).payload.line_items[0].description, 'Corrected blind cord description')
    const invalidEdit = await call('/' + a, 'PATCH', {
      line_items: [{ description: 'Wrong amount', quantity: 1, unit_price: 10, gst_type: 'GST_INCLUDED_10' }],
    })
    assert.equal(invalidEdit.code, 400)
    assert.equal((await call('/' + a)).payload.line_items[0].description, 'Corrected blind cord description')
    const prevented = await call('/' + a + '/restore-pending', 'POST', {})
    assert.equal(prevented.code, 409)
    const preserved = (await call('/' + a)).payload
    assert.equal(preserved.status, 'paid')
    assert.equal(Number(preserved.amount_due), 0)
    assert.equal(preserved.payment_method, 'maintenance_owner_archive')
    await control.query(`INSERT INTO invoices (id,company_id,bill_to_name,status,invoice_no,total,amount_paid,amount_due,payment_method)
      VALUES ('ordinary','issuer','Ordinary fixture owner','paid','ORDINARY-COLLECTION',50,50,0,'bank_transfer');
      UPDATE invoices SET primary_source_type='work_order', primary_source_id='order-a' WHERE id='ordinary';
      INSERT INTO invoice_line_items (id,invoice_id,description,quantity,unit_price,gst_type,tax_amount,line_subtotal,line_total,sort_order)
      VALUES ('ordinary-line','ordinary','Regular services',1,50,'GST_FREE',0,50,50,0)`)
    assert.equal((await call('/ordinary')).payload.bill_to_address, null)
    assert.equal((await call('/' + a, 'GET', undefined, 'fixture_no_perms')).code, 403)
    await control.query("UPDATE properties SET address=' ' WHERE id='prop-other'")
    assert.equal((await call('/' + results[2].payload.invoice_id)).payload.bill_to_address, secondAddress)
    await control.query('UPDATE invoices SET bill_to_address=NULL WHERE id=$1', [results[2].payload.invoice_id])
    assert.equal((await call('/' + results[2].payload.invoice_id)).payload.bill_to_address, 'QA-002')
    await control.query("UPDATE property_maintenance SET property_id='unlinked' WHERE id='order-b'")
    assert.equal((await call('/' + results[2].payload.invoice_id)).payload.bill_to_address, null)
    const reversible = await call('/ordinary/restore-pending', 'POST', {})
    assert.equal(reversible.code, 200)
    assert.equal(reversible.payload.status, 'issued')
    assert.equal(Number(reversible.payload.amount_due), 50)
    await control.query("UPDATE invoices SET status='paid', amount_paid=50, amount_due=0, payment_method='bank_transfer' WHERE id='ordinary'")
    const events = await control.query('SELECT invoice_id, count(*)::int AS count FROM invoice_payment_events GROUP BY invoice_id')
    assert.equal(events.rowCount, 5)
    assert.ok(events.rows.every(row => row.count === 1))
    assert.equal((await control.query("SELECT COUNT(*)::int AS count FROM invoices WHERE primary_source_id IN ('rent','review')")).rows[0].count, 0)
    assert.equal((await control.query("SELECT pay_method FROM property_maintenance WHERE id='order-a'")).rows[0].pay_method, 'landlord_pay')
    console.log('PASS: actual invoice routes on isolated PostgreSQL: permissions, eligibility, simultaneous issue, draft conversion, paid fields, edits, no duplicate events')
    if (web) {
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, serviceWorkers: 'block', acceptDownloads: true })
        await context.route(/^https?:\/\//, route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
        await context.addCookies([{ name: 'auth', value: fixtureToken, url: origin }])
        await context.addInitScript(token => localStorage.setItem('token', token), fixtureToken)
        const page = await context.newPage()
        const preview = page.frameLocator('iframe[title=invoice-preview]')
        async function assertProperty(address = firstAddress) {
          await preview.getByText(first.invoice_no, { exact: true }).waitFor({ timeout: 60000 })
          await preview.locator('.inv-band-left').getByText(address, { exact: true }).waitFor()
          assert.equal(await preview.getByText('Service Property', { exact: true }).count(), 0)
        }
        async function assertPrintAndDownload(address = firstAddress) {
          const printPage = await context.newPage()
          await printPage.goto(origin + '/public/invoice-print?invoice_id=' + encodeURIComponent(a))
          await printPage.locator('[data-invoice-ready="1"]').waitFor()
          await printPage.emulateMedia({ media: 'print' })
          await printPage.locator('.inv-band-left').getByText(address, { exact: true }).waitFor()
          await printPage.close()
          const download = page.waitForEvent('download', { timeout: 85000 })
          await page.getByRole('button', { name: '下载 PDF', exact: true }).click()
          const file = await download
          const filePath = await file.path()
          assert.ok(filePath)
          assert.ok(file.suggestedFilename().includes(first.invoice_no))
          assert.equal(fs.readFileSync(filePath).subarray(0, 5).toString(), '%PDF-')
          if (process.env.MZ_INVOICE_TEST_KEEP_PDF === 'yes') fs.copyFileSync(filePath, dataDir + '/../qa-invoice.pdf')
        }
        if (draftOnly) {
          const browserWork = 'order-browser'
          await page.goto(origin + '/finance/invoices/maintenance/' + browserWork + '?from=maintenance', { timeout: 60000 })
          await page.getByText('核对维修发票', { exact: true }).waitFor()
          await page.getByText(/HOMIXA.*SERVICE/i).first().waitFor()
          assert.equal(await page.getByLabel('发票号').inputValue(), '')
          assert.equal(await page.getByText('维修完成日', { exact: true }).count(), 1)
          assert.equal((await control.query('SELECT count(*)::int AS n FROM invoices WHERE primary_source_id=$1', [browserWork])).rows[0].n, 0)
          await page.getByLabel('邮箱', { exact: true }).fill('browser-corrected@example.test')
          const [result] = await Promise.all([
            page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/work-order/' + browserWork + '/archive-invoice') && r.request().method() === 'POST'),
            page.getByRole('button', { name: '确认开票并存为已付', exact: true }).click(),
          ])
          assert.equal(result.status(), 201, await result.text())
          await page.waitForURL('**/preview?from=maintenance')
          const saved = await result.json()
          const invoice = (await call('/' + saved.invoice_id)).payload
          await preview.getByText('Service date', { exact: true }).waitFor()
          await preview.getByText('browser-corrected@example.test', { exact: true }).waitFor()
          assert.equal(invoice.bill_to_email, 'browser-corrected@example.test')
          assert.equal(invoice.issue_date, maintenanceInvoiceIssueDate())
          assert.equal(invoice.notes, 'Service date: 2026-01-01')
          assert.equal(invoice.sent_at, null)
          assert.equal(invoice.status, 'paid')
          assert.equal(Number(invoice.amount_due), 0)
          console.log('PASS: real invoice editor opened prefill without numbering, saved edits on explicit confirmation, paid preview renders separate service date')
          return
        }
        if (propertyOnly) {
          await page.goto(origin + '/finance/invoices/' + encodeURIComponent(a) + '/preview?from=maintenance', { timeout: 60000 })
          await assertProperty()
          await page.getByRole('button', { name: '编辑发票', exact: true }).click()
          const input = page.getByRole('textbox', { name: '地址', exact: true })
          await input.waitFor({ timeout: 60000 })
          assert.equal(await input.inputValue(), firstAddress)
          const changedAddress = 'QA-001 / 18 Fixture Avenue, Melbourne VIC 3000 (Corrected)'
          await input.fill(changedAddress)
          const [changed] = await Promise.all([
            page.waitForResponse(r => new URL(r.url()).pathname === '/api/invoices/' + a && r.request().method() === 'PATCH'),
            page.getByRole('button', { name: '保存修改', exact: true }).click(),
          ])
          assert.equal(changed.status(), 200, await changed.text())
          await assertProperty(changedAddress)
          assert.equal((await call('/' + a)).payload.bill_to_address, changedAddress)
          await assertPrintAndDownload(changedAddress)
          console.log('PASS: Bill To contains the property, editor address is prefilled and editable, saved address appears in real preview and downloadable PDF')
          return
        }
        await page.goto(origin + '/maintenance/records', { timeout: 60000 })
        await page.getByText('Fixture-rent', { exact: true }).waitFor({ timeout: 60000 })
        assert.equal(await page.getByRole('button', { name: '生成发票', exact: true }).count(), 0)
        await page.locator('.ant-pagination-item-2').click()
        await page.getByText('Fixture-two', { exact: true }).waitFor()
        await page.getByRole('button', { name: '生成发票', exact: true }).click()
        await page.waitForURL('**/preview?from=maintenance&list=*', { timeout: 60000 })
        await assertProperty()
        await preview.getByText('No further payment is required.', { exact: true }).waitFor()
        assert.equal(await preview.getByText(/Please transfer|Should not display|Payment Instructions|Due date/).count(), 0)
        assert.match(await preview.locator('.inv-amount-due').innerText(), /Amount Due[\s\S]*\$0\.00[\s\S]*PAID/)
        assert.equal(await page.getByRole('button', { name: /确认开票/ }).count(), 0)
        const originalPreviewUrl = page.url()
        const openEditor = async () => {
          await page.getByRole('button', { name: '编辑发票', exact: true }).click()
          await page.waitForURL(new RegExp('/finance/invoices/' + a + '[?]'), { timeout: 60000 })
        }
        await openEditor()
        await page.getByRole('button', { name: '返回', exact: true }).click()
        await page.waitForURL(originalPreviewUrl)
        await openEditor()
        await page.getByRole('button', { name: /^取\s*消$/ }).click()
        await page.waitForURL(originalPreviewUrl)
        await openEditor()
        await page.getByText('Corrected blind cord description', { exact: true }).waitFor({ timeout: 60000 })
        await page.getByRole('button', { name: '编辑', exact: true }).click()
        const editor = page.getByRole('dialog', { name: '编辑项目' })
        await editor.getByPlaceholder('请输入项目标题').fill('Browser-corrected blind cord')
        await editor.getByRole('button', { name: /保\s*存/ }).click()
        const editUrl = page.url()
        const patchUrl = origin + '/api/invoices/' + a
        const rejectSave = (route: import('playwright').Route) => route.request().method() === 'PATCH'
          ? route.fulfill({ status: 409, json: { message: 'Fixture save rejected' } }) : route.fallback()
        await page.route(patchUrl, rejectSave)
        await page.getByRole('button', { name: '保存修改', exact: true }).click()
        await page.getByText('Fixture save rejected', { exact: true }).waitFor()
        assert.equal(page.url(), editUrl)
        await page.getByText('Browser-corrected blind cord', { exact: true }).waitFor()
        await page.unroute(patchUrl, rejectSave)
        const saveButton = page.locator('button.ant-btn-primary:not(.ant-btn-loading)').filter({ hasText: '保存修改' })
        await saveButton.waitFor({ timeout: 6000 })
        const [savedResponse] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname === '/api/invoices/' + a && r.request().method() === 'PATCH'),
          saveButton.click(),
        ])
        assert.equal(savedResponse.status(), 200, await savedResponse.text())
        await page.waitForURL(originalPreviewUrl, { timeout: 60000 })
        await preview.getByText('Browser-corrected blind cord', { exact: true }).waitFor()
        await page.reload()
        await preview.getByText(first.invoice_no, { exact: true }).waitFor()
        await preview.getByText('Browser-corrected blind cord', { exact: true }).waitFor()
        await preview.getByText('No further payment is required.', { exact: true }).waitFor()
        assert.equal(await preview.getByText(/Please transfer|Should not display|Payment Instructions|Due date/).count(), 0)
        assert.match(await preview.locator('.inv-amount-due').innerText(), /Amount Due[\s\S]*\$0\.00[\s\S]*PAID/)
        await assertPrintAndDownload()
        await page.getByRole('button', { name: /返回维修记录/ }).click()
        await page.getByText('Fixture-two', { exact: true }).waitFor()
        assert.equal(await page.locator('.ant-pagination-item-2.ant-pagination-item-active').count(), 1)
        const afterEdit = (await call('/' + a)).payload
        assert.equal(afterEdit.invoice_no, first.invoice_no)
        assert.equal(afterEdit.amount_paid, first.amount_paid)
        assert.equal(afterEdit.amount_due, first.amount_due)
        assert.equal(afterEdit.sent_at, null)
        assert.deepEqual((await control.query('SELECT invoice_id, count(*)::int AS count FROM invoice_payment_events GROUP BY invoice_id ORDER BY invoice_id')).rows,
          [...events.rows].sort((x, y) => x.invoice_id.localeCompare(y.invoice_id)))
        assert.equal((await control.query("SELECT pay_method FROM property_maintenance WHERE id='order-a'")).rows[0].pay_method, 'landlord_pay')
        await page.goto(origin + '/finance/invoices', { timeout: 60000 })
        await page.getByRole('row').filter({ hasText: first.invoice_no }).getByRole('button', { name: /详\s*情/ }).click({ timeout: 60000 })
        await page.getByText('单号：' + first.invoice_no, { exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: '恢复待付款' }).count(), 0)
        await page.getByRole('dialog', { name: '发票详情' }).locator('.ant-drawer-close').click()
        await page.getByRole('row').filter({ hasText: 'ORDINARY-COLLECTION' }).getByRole('button', { name: /详\s*情/ }).click()
        await page.getByRole('button', { name: '恢复待付款' }).waitFor()
        await page.goto(origin + '/finance/invoices/ordinary', { timeout: 60000 })
        await page.getByRole('button', { name: '返回', exact: true }).click()
        await page.waitForURL(origin + '/finance/invoices')
        console.log('PASS: actual Next pages with isolated data: editor back/cancel, failed save stays, automatic preview after save, reload and download, same number and balance, no extra payment event, page 2 return')
      } finally {
        await browser.close()
      }
    }
  } finally {
    if (closePdfBrowser) await closePdfBrowser()
    if (server) await new Promise<void>(resolve => server.close(() => resolve()))
    if (pool) await pool.end()
    await control.end()
  }
}

main().catch(e => { console.error(e); process.exitCode = 1 })
