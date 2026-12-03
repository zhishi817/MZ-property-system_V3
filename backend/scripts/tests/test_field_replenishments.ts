import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import express from 'express'
import sharp from 'sharp'

// Loopback-only route contract. Both database and storage are replaced before
// importing the product router; no fixture can reach a real account.
function stub(path: string, exports: any) {
  const key = require.resolve(path)
  require.cache[key] = { id: key, filename: key, loaded: true, exports } as any
}
type Row = { id: string; item_name: string; quantity: number; work_task_id: string | null }
let matched: Row[] = []
let stored: any[][] = []
let inserted: any[][] = []
let queries: string[] = []
let active = true
const receipts = new Map<string, any>()
const db = { async query(sql: string, params: any[] = []) {
  queries.push(sql)
  if (sql.includes('FROM properties')) return { rows: active ? [{ code: 'ROOM-1' }] : [] }
  if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
  if (sql.includes('FROM property_daily_necessities n')) return { rows: matched }
  if (sql.includes('FROM property_daily_necessities LIMIT 0')) return { rows: [] }
  if (sql.includes('FROM information_schema.columns')) return { rows: [{ udt_name: 'jsonb', data_type: 'jsonb' }] }
  if (sql.includes('FROM app_submit_receipts')) {
    const receipt = receipts.get(JSON.stringify(params))
    return { rows: receipt ? [receipt] : [] }
  }
  if (sql.includes('INSERT INTO app_submit_receipts')) {
    receipts.set(JSON.stringify(params.slice(1, 5)), { payload_hash: params[5], response_json: JSON.parse(params[6]) })
    return { rows: [] }
  }
  if (sql.includes('INSERT INTO property_daily_necessities')) {
    inserted.push(params)
    return { rows: [] }
  }
  throw new Error('Unexpected query')
} }
stub('../../src/auth', { userHasAnyPerm: async (user:any) => user.sub === 'inventory-viewer' })
stub('../../src/dbAdapter', { pgPool: db, pgRunInTransaction: (fn: (value: typeof db) => unknown) => fn(db) })
stub('../../src/lib/fieldWorkSelfReport', { loadFieldWorkSelfReporter: async (_db: unknown, user: any, prop: string, source: string) => {
  if (!['cleaner', 'inspector', 'repairer'].includes(user.sub) || prop !== 'prop-1') return null
  const internal = user.sub === 'repairer'
  if (source !== (internal ? 'work_task:repair-1' : 'cleaning-1')) return null
  return { id: user.sub, name: 'Fixture worker', sourceTaskId: source, sourceKind: internal ? 'internal_work' : 'cleaning' }
} })
stub('../../src/r2', { r2UploadImmutable: async (...args: any[]) => {
  stored.push(args)
  return { url: 'never-present-a-public-url', reused: false }
} })
const { fieldReplenishmentsRouter, canViewFieldReplenishmentProof } = require('../../src/modules/fieldReplenishments')
const operation1 = '0901a1e2-040a-42c4-acb0-9d81cd9318ac'
const operation2 = '0901a1e2-040a-42c4-acb0-9d81cd9318ad'

async function main() {
  const app = express()
  app.use((req: any, _res, next) => { if (req.headers['x-fixture-actor']) req.user = { sub: req.headers['x-fixture-actor'] }; req.session_unverified = req.headers['x-fixture-unverified'] === '1'; next() })
  app.use('/mzapp', fieldReplenishmentsRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mzapp/field-replenishments`
    const photo = await sharp({ create: { width: 12,height: 12,channels: 3,background: '#aaa' } }).jpeg().toBuffer()
    async function post(actor: string, extra: Record<string, string> = {}, includePhoto = true) {
      const data = new FormData()
      for (const [key, value] of Object.entries({
        property_id: 'prop-1', source_task_id: actor === 'repairer' ? 'work_task:repair-1' : 'cleaning-1',
        item_name: 'Soap', quantity: '3', note: 'Added in bathroom', operation_id: operation1, ...extra,
      })) data.append(key, value)
      if (includePhoto) data.append('file', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'test.jpg')
      const response = await fetch(endpoint, { method: 'POST',headers: { 'x-fixture-actor': actor },body: data })
      return { status: response.status, body: await response.json() as any }
    }
    async function check(actor: string, source: string, item = 'Soap') {
      const query = new URLSearchParams({property_id:'prop-1',source_task_id:source,item_name:item})
      const response = await fetch(`${endpoint}?${query}`, { headers: { 'x-fixture-actor': actor } })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return { status: response.status, body: await response.json() as any }
    }

    const beforeUnverified = queries.length
    const unverified = {'x-fixture-actor':'cleaner','x-fixture-unverified':'1'}
    assert.equal((await fetch(`${endpoint}?property_id=prop-1&source_task_id=cleaning-1&item_name=Soap`,{headers:unverified})).status,503)
    assert.equal((await fetch(endpoint,{method:'POST',headers:unverified})).status,503)
    assert.equal(queries.length,beforeUnverified)
    assert.equal(stored.length,0)
    assert.equal((await fetch(endpoint)).status, 401)
    assert.equal((await check('repairer', 'work_task:other')).status, 403)
    assert.equal((await post('stranger')).status, 403)
    assert.equal((await post('repairer', { property_id: 'other' })).status, 403)
    assert.equal((await post('cleaner', { assignee_id: 'other' })).status, 400)
    assert.equal((await post('cleaner', { price: '20' })).status, 400)
    assert.equal((await post('inspector', { quantity: '1.5' })).status, 400)
    assert.equal((await post('inspector', {}, false)).status, 415)
    active = false
    assert.equal((await post('inspector')).status, 403)
    active = true
    assert.equal(stored.length, 0)
    assert.equal(inserted.length, 0)

    matched = [{ id: 'record-1', item_name: 'ＳＯＡＰ', quantity: 2, work_task_id: 'original-work' }]
    assert.deepEqual((await check('inspector','cleaning-1')).body, { existing_work_task_id:'original-work', blocked_by_existing:false, existing_quantity:2 })
    const match = await post('inspector')
    assert.equal(match.status, 409)
    assert.equal(match.body.existing_work_task_id,'original-work')
    matched.push({ id:'record-2',item_name:'soap',quantity:5,work_task_id:null })
    assert.deepEqual((await check('inspector','cleaning-1')).body, { existing_work_task_id:null, blocked_by_existing:true, existing_quantity:null })
    assert.equal((await post('inspector')).status, 409)
    assert.equal(stored.length, 0)
    assert.equal(inserted.length, 0)

    matched = []
    for (const actor of ['cleaner','inspector','repairer']) {
      const created = await post(actor)
      assert.equal(created.status, 200, JSON.stringify(created.body))
      assert.equal(created.body.status,'replaced')
      assert.deepEqual(await post(actor), created)
      assert.equal((await post(actor, { quantity:'4' })).status, 409)
    }
    assert.equal(stored.length, 3)
    assert.equal(inserted.length, 3)
    assert.equal(inserted[2][8], 'repairer')
    assert.equal(inserted[2][7], 'work_task:repair-1')
    assert.equal(inserted[2][4], 3)
    assert.equal(JSON.parse(inserted[2][6])[0], stored[2][0])
    assert.match(stored[2][0], /^mzapp\/field-replenishments\/[a-f0-9]{64}\/[a-f0-9]{64}\//)
    assert.notEqual(stored[2][0], stored[0][0])
    const proof = stored[2][0]
    const row = { feedback_source_type:'property_daily_necessities',created_by_user_id:'repairer',
      source_task_id:'work_task:repair-1',property_id:'prop-1',photo_urls:[proof] }
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'repairer'},row,proof,'','repair-1'),true)
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'inventory-viewer'},row,proof,'',''),true)
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'cleaner'},row,proof,'',''),false)
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'repairer'},row,proof,'','elsewhere'),false)
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'inventory-viewer'}, {...row,property_id:'other'},proof,'',''),false)
    assert.equal(await canViewFieldReplenishmentProof(db,{sub:'inventory-viewer'}, {...row,photo_urls:[]},proof,'',''),false)

    assert.equal((await post('inspector', {operation_id:operation2})).status, 200)
    const insertSql = queries.find(sql=>sql.includes('INSERT INTO property_daily_necessities')) || ''
    assert.match(insertSql, /replacer_name,pay_method/)
    assert.match(insertSql, /\$10,\$10,NULL,now\(\)/)
    assert(queries.every(sql => !/\b(?:expense|settlement|payment|inventory|DDL|ALTER|DELETE|UPDATE work_tasks)\b/i.test(sql)), 'Do not touch financial, inventory or pre-existing task records')
    console.log('MZ-127 isolated replenishment HTTP route: scoped permissions, evidence, existing match, receipts and no financial effects passed.')
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
