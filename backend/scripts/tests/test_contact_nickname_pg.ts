import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import express from 'express'
import type { AddressInfo } from 'net'

async function main() {
  const url = new URL(String(process.env.MZ150_TEST_DATABASE_URL || 'http://invalid'))
  assert.equal(process.env.MZ150_TEST_EPHEMERAL, 'yes')
  assert.equal(url.protocol, 'postgres:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.ok(Number(url.port) > 5432)
  assert.equal(url.pathname, '/mz150_test_nicknames')
  assert.equal(url.search, '')
  const pg = require('pg')
  const NativePool = pg.Pool
  pg.Pool = class extends NativePool {
    constructor(config: any) {
      assert.equal(config.connectionString, url.toString())
      super({ ...config, ssl: false })
    }
  }
  process.env.DATABASE_URL = url.toString()
  process.env.DATABASE_DIRECT_URL = url.toString()
  const { pgPool } = require('../../src/dbAdapter')
  const checked = (await pgPool.query("SELECT current_setting('data_directory') dir")).rows[0].dir
  assert.match(checked, /^\/tmp\/mz150-pg\.[A-Za-z0-9_-]+\/data$/)
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined
  try {
    await pgPool.query(`
      CREATE TABLE schema_migrations(version text PRIMARY KEY);
      INSERT INTO schema_migrations VALUES ('20260902_r5_1_request_schema'), ('20260902_r5_2a_core_task_schema');
      CREATE TABLE users(id text PRIMARY KEY,username text,role text,phone_au text,display_name text,avatar_url text,legal_name text,password_hash text);
      CREATE TABLE user_roles(user_id text, role_name text, PRIMARY KEY(user_id,role_name));
      INSERT INTO user_roles VALUES('u1','cleaner');
      INSERT INTO users VALUES ('u1','unchanged-login','cleaner',null,'Original display',null,'Fixture Legal Name','not-a-real-hash');
    `)
    const gates = require('../../src/lib/r5RequestSchema')
    await gates.warmupR5RequestSchema(); await gates.warmupR5TaskRuntimeSchema()
    const auth = require('../../src/auth')
    auth.requirePerm = (permission: string) => (req: express.Request, res: express.Response, next: express.NextFunction) =>
      permission === 'rbac.manage' && req.header('x-fixture-role') !== 'admin' ? res.sendStatus(403) : next()
    auth.invalidateUserAuthState = () => { throw new Error('nickname-only edit unexpectedly invalidated sessions') }
    const app = express()
    app.use(express.json())
    app.use((req: any, _res, next) => { req.user = { sub: 'fixture-user' }; next() })
    app.use('/rbac', require('../../src/modules/rbac').router)
    app.use('/users', require('../../src/modules/users').router)
    server = await new Promise<ReturnType<typeof app.listen>>(ok => {
      const instance = app.listen(0, '127.0.0.1', () => ok(instance))
    })
    const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const contacts = async () => {
      const r = await fetch(root + '/users/contacts')
      assert.equal(r.status, 200)
      return (await r.json() as any[])[0]
    }
    const patch = (value: string | null, admin = true) => fetch(root + '/rbac/users/u1', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-fixture-role': admin ? 'admin' : 'staff' },
      body: JSON.stringify({ contact_nickname: value }),
    })
    assert.equal((await contacts()).contact_nickname, null, 'old schema read must keep working')
    await pgPool.query(readFileSync(resolve(__dirname, '../migrations/20261205_mz150_contact_nickname.sql'), 'utf8'))
    assert.equal((await patch('不允许', false)).status, 403)
    assert.equal((await patch('字'.repeat(41))).status, 400)
    // Simulate a role update after the edit dialog's original user snapshot.
    await pgPool.query("UPDATE users SET role='inspector' WHERE id='u1'; INSERT INTO user_roles VALUES('u1','inspector')")
    assert.equal((await patch('  小王  ')).status, 200)
    assert.deepEqual((await pgPool.query("SELECT role_name FROM user_roles WHERE user_id='u1' ORDER BY role_name")).rows,
      [{ role_name: 'cleaner' }, { role_name: 'inspector' }])
    const contact = await contacts()
    assert.equal(contact.contact_nickname, '小王')
    assert.equal(contact.display_name, 'Original display')
    assert.equal(contact.username, 'unchanged-login')
    assert.equal(contact.role, 'inspector')
    assert.ok(!('legal_name' in contact) && !('password_hash' in contact))
    assert.equal((await patch('   ')).status, 200)
    assert.equal((await contacts()).contact_nickname, null)
    assert.equal((await pgPool.query("SELECT legal_name FROM users WHERE id='u1'")).rows[0].legal_name, 'Fixture Legal Name')
    console.log('MZ-150 real PostgreSQL + app routes: passed')
  } finally {
    if (server) await new Promise<void>(ok => server!.close(() => ok()))
    await pgPool.end()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
