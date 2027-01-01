// One integration test. Supply a fresh, private, socket-only MZ-202 PostgreSQL cluster.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Client } = require('pg')

test('MZ-202: same UID in two accounts stays independent through backfill and duplicate resolution', async () => {
  const dir = process.env.MZ202_PG_ROOT || ''
  assert.match(dir, /^\/private\/tmp\/mz202-pg-[a-zA-Z0-9]+$/)
  assert.equal(fs.realpathSync(dir), dir)
  assert.equal(fs.statSync(dir).uid, process.getuid())
  assert.equal(fs.statSync(dir).mode & 0o077, 0)
  assert.equal(fs.readFileSync(dir + '/owner', 'utf8').trim(), process.env.MZ202_RUN_ID)
  assert.ok(!process.env.DATABASE_URL && !process.env.PGSERVICE)
  const client = new Client({ host: dir, port: 49202, user: 'mz202_test', database: 'mz202_ephemeral',
    ssl: false, connectionTimeoutMillis: 4000, statement_timeout: 10000 })
  await client.connect()
  try {
    const verified = await client.query(`SELECT 1 WHERE current_database()='mz202_ephemeral'
      AND current_user='mz202_test' AND current_setting('data_directory')=$1
      AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
      AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)`, [dir + '/data'])
    assert.equal(verified.rowCount, 1)
    const adapter = require('../../src/dbAdapter')
    adapter.pgPool = client
    adapter.hasPg = true
    adapter.pgRunInTransaction = async () => {} // no downstream cleaning jobs
    const jobs = require('../../src/modules/jobs')
    const first = 'test@example.invalid'
    const second = 'testmz202@gmail.com'
    // Model both the baseline table constraint and deployed standalone indexes.
    await client.query(`
      CREATE TABLE schema_migrations(version text PRIMARY KEY);
      CREATE TABLE email_orders_raw (source text NOT NULL, account text, uid bigint, message_id text UNIQUE,
        header_date timestamptz, email_header_at timestamptz, envelope jsonb, html text, plain text,
        status text, subject text, sender text, confirmation_code text, guest_name text, listing_name text,
        checkin date, checkout date, price numeric, cleaning_fee numeric, net_income numeric, nights int,
        extra jsonb, created_at timestamptz DEFAULT now(), UNIQUE(source, uid));
      CREATE UNIQUE INDEX uq_email_orders_raw_source_uid ON email_orders_raw(source,uid);
      CREATE UNIQUE INDEX email_orders_raw_uq_source_uid ON email_orders_raw(source,uid);
      CREATE TABLE orders(id text, confirmation_code text);
      CREATE TABLE email_sync_items(account text, uid bigint, message_id text, header_date timestamptz,
        subject text, sender text, reason text, confirmation_code text, listing_name text, parse_preview text,
        parse_probe jsonb, status text, created_at timestamptz DEFAULT now());
      INSERT INTO email_orders_raw(source,uid,status) VALUES ('imap',5,'legacy')`)
    await client.query("INSERT INTO email_orders_raw(source,uid,account,message_id,status) VALUES ('imap',4,$1,'first','original')", [first])
    const sql = fs.readFileSync(path.join(__dirname, '../migrations/20270101_mz202_raw_account_uid.sql'), 'utf8')
    await client.query(sql)
    await client.query(sql)
    await client.query(`INSERT INTO email_sync_items(account,uid,message_id,status,confirmation_code)
      VALUES ($1,4,'second','failed','TST23XX83F'), ($1,5,NULL,'failed','TST23XX83G'),
             ($1,6,'first','failed','TST23XX83H')`, [second])
    const route = jobs.router.stack.find(l => l.route?.path === '/email-sync/backfill-raw-failed').route
    const run = () => route.stack.at(-1).handle({ body: { account: second } },
      { json: value => value, status: () => { throw Error('backfill failed') } })
    const result = await run()
    assert.equal(result.inserted, 2, 'independent account UID rows must survive backfill')
    assert.equal((await run()).inserted, 0)
    await client.query("INSERT INTO orders VALUES ('synthetic','TST23XX83F')")
    const source = ['From: test@airbnb.com','Subject: Reservation confirmed',
      'Date: Tue, 29 Sep 2026 10:05:00 +0000','Content-Type: text/html; charset=utf-8',
      '', '<html><body><p>TST23XX83F</p></body></html>'].join('\r\n')
    for (let i=0; i<2; i++) {
      const processed = await jobs.processMessage({user: second}, {uid:4,source}, {}, false, 'airbnb_email')
      assert.equal(processed.skipped_duplicate, true)
    }
    const rows = await client.query('SELECT account,uid::int,message_id,status FROM email_orders_raw ORDER BY uid, message_id NULLS FIRST, account NULLS FIRST')
    assert.deepEqual(rows.rows.map(r => Object.values(r)), [
      [first,4,'first','original'], [second,4,'second','resolved'],
      [null,5,null,'legacy'], [second,5,null,'parsed']])
    assert.equal((await client.query('SELECT 1 FROM orders')).rowCount, 1)
  } finally { await client.end() }
})
