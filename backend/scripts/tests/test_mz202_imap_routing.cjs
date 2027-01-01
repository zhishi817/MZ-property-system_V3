// Standalone, no network, mailbox or database. Run via node -r ts-node/register/transpile-only.
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

test('MZ-202: incremental sync and date lookup bind credentials to the configured provider', async () => {
  const env = process.env
  const load = Module._load
  const seen = []
  const gmail = 'testmz202@gmail.com'
  const legacy = 'test-mz202@example.invalid'
  const stop = new Error('stop at IMAP construction')
  const db = {
    connect: async () => db,
    release() {},
    query: async sql => ({ rows: sql.includes('pg_try_advisory_lock') ? [{ ok: true }] : [] })
  }
  class FakeImap {
    constructor(o) {
      seen.push([o.host, o.port, o.secure, o.auth.user, o.auth.pass === (o.auth.user === gmail ? 'synthetic-g' : 'synthetic-t')])
      if (o.auth.user === gmail && o.host !== 'imap.gmail.com') throw Error('Gmail routed to ' + o.host)
      if (seen.length === 2) throw stop
    }
    async connect() {}
    async mailboxOpen(folder) { seen[0].push(folder) }
    async search() { return [9, 4] }
    async logout() {}
  }
  try {
    process.env = { NODE_ENV: 'test', AIRBNB_IMAP_USER: legacy, AIRBNB_IMAP_PASS: 'synthetic-t',
      AIRBNB_IMAP_FOLDER: 'TestFolder', AIRBNB_GMAIL_SYNC_ENABLED: 'true', AIRBNB_GMAIL_USER: gmail, AIRBNB_GMAIL_APP_PASSWORD: 'synthetic-g' }
    Module._load = function (name, ...args) {
      if (name === 'imapflow') return { ImapFlow: FakeImap }
      if (name === '../dbAdapter') return { hasPg: true, pgPool: db, pgSelect: async () => [] }
      if (name === '../auth') return { requirePerm: () => () => {}, allowCronTokenOrPerm: () => () => {} }
      return load.call(this, name, ...args)
    }
    const jobs = require('../../src/modules/jobs')
    process.env.AIRBNB_IMAP_USER = gmail
    await assert.rejects(jobs.resolveUidSinceDate(gmail, '2026-12-31'), /gmail_requires_dedicated_config/)
    assert.equal(seen.length, 0)
    process.env.AIRBNB_IMAP_USER = legacy
    for (const [account, host, folder] of [[legacy, 'imap.exmail.qq.com', 'TestFolder'], [gmail, 'imap.gmail.com', 'INBOX']]) {
      seen.length = 0
      assert.equal(await jobs.resolveUidSinceDate(account, '2026-12-31'), 4)
      await assert.rejects(jobs.runEmailSyncJob({ account }), err => err === stop)
      const expected = [host, 993, true, account, true]
      assert.deepEqual(seen, [[...expected, folder], expected])
    }
  } finally {
    Module._load = load
    process.env = env
  }
})
