const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { once } = require('node:events')

// This test may only address the private Unix socket and named DB created by run_guest_site.sh.
const socket = process.argv[2]
assert.match(socket || '', /^\/tmp\/mzguest-ci\.[A-Za-z0-9]+$/)
assert.equal(fs.lstatSync(path.join(socket, '.s.PGSQL.5432')).isSocket(), true)
assert.equal(process.env.DATABASE_URL, undefined)
const adapter = require('../../src/dbAdapter')
const { Pool } = require('pg')
const pool = new Pool({ host: socket, port: 5432, database: 'guest_site_editorial_test',
  user: require('node:os').userInfo().username, ssl: false, connectionTimeoutMillis: 2000 })
adapter.hasPg = true
adapter.pgPool = pool
const express = require('express')
const { publicRouter, adminRouter } = require('../../src/modules/guest_site')
const { warmupGuestSiteSchema } = require('../../src/lib/guestSiteSchema')

async function run() {
  await warmupGuestSiteSchema()
  const app = express()
  app.use(express.json())
  app.use('/cms', (req, _res, next) => {
    if (req.headers.authorization === 'Bearer fixture-admin') req.user = { role: 'admin', sub: 'fixture-admin' }
    if (req.headers.authorization === 'Bearer fixture-no-access') req.user = { role: 'fixture-no-access', sub: 'fixture-no-access' }
    next()
  }, adminRouter)
  app.use('/public', publicRouter)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const base = '/guest-site'
  async function request(url, method = 'GET', body, auth = 'fixture-admin') {
    const response = await fetch(origin + url, {
      method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, value: await response.json() }
  }
  const cms = '/cms' + base
  const pub = '/public' + base
  const story = '/content/our-story'
  const editorial = '/editorial'
  const copy = title => ({ title, summary: '', body: 'Fixture content only.' })
  const save = (route, revision, content) => request(cms + route + '/draft', 'PUT', { revision, content })
  const publish = (route, revision) => request(cms + route + '/publish', 'POST', { revision })
  try {
    assert.deepEqual((await request(pub + editorial + '/availability')).value, { terms: false, privacy: false, blog: false })
    for (const route of [story, editorial + '/legal/terms', editorial + '/legal/privacy', editorial + '/blog/fixture']) {
      assert.equal((await request(cms + route, 'GET', undefined, '')).status, 401)
      assert.equal((await request(cms + route + '/publish', 'POST', { revision: 0 }, 'fixture-no-access')).status, 403)
    }

    const initial = (await request(cms + story)).value
    const storyCopy = { ...initial.defaults, 'hero.title': 'Isolated Our Story' }
    assert.equal((await request(pub + story)).value.content, null)
    assert.equal((await publish(story, 0)).status, 409)
    assert.equal((await save(story, 0, { ...storyCopy, 'hero.image': 'javascript:invalid' })).status, 400)
    const storyRace = await Promise.all([save(story, 0, storyCopy), save(story, 0, storyCopy)])
    assert.deepEqual(storyRace.map(x => x.status).sort(), [200, 409])
    assert.equal((await request(pub + story)).value.content, null)
    assert.equal((await publish(story, 0)).status, 409)
    assert.equal((await publish(story, 1)).status, 200)
    assert.equal((await request(pub + story)).value.content['hero.title'], storyCopy['hero.title'])

    const terms = editorial + '/legal/terms'
    const privacy = editorial + '/legal/privacy'
    const blog = editorial + '/blog/fixture'
    const blogList = editorial + '/blog'
    const listRow = async () => (await request(cms + blogList)).value.items.find(row => row.slug === 'fixture')
    const termsRace = await Promise.all([save(terms, 0, copy('Terms')), save(terms, 0, copy('Terms'))])
    assert.deepEqual(termsRace.map(x => x.status).sort(), [200, 409])
    assert.equal((await save(privacy, 0, copy('Privacy'))).status, 200)
    assert.equal((await request(pub + terms)).status, 404)
    assert.equal((await publish(terms, 0)).status, 409)
    assert.equal((await publish(terms, 1)).status, 200)
    assert.equal((await request(pub + terms)).value.title, 'Terms')
    assert.equal((await request(pub + privacy)).status, 404)
    assert.equal((await publish(privacy, 1)).status, 200)
    assert.equal((await request(pub + privacy)).value.title, 'Privacy')

    assert.equal((await save(blog, 0, copy('Published version'))).status, 200)
    assert.equal((await request(pub + blog)).status, 404)
    assert.equal((await request(pub + blogList)).value.items.length, 0)
    assert.deepEqual(await listRow(), { slug: 'fixture', title: 'Published version', isPublished: false, hasDraft: true })
    assert.equal((await publish(blog, 1)).status, 200)
    assert.deepEqual(await listRow(), { slug: 'fixture', title: 'Published version', isPublished: true, hasDraft: false })
    assert.equal((await save(blog, 2, copy('Unpublished revision'))).status, 200)
    assert.equal((await request(pub + blog)).value.title, 'Published version')
    assert.equal((await request(pub + blogList)).value.items[0].title, 'Published version')
    const editing = await listRow()
    assert.equal(editing.isPublished && editing.hasDraft, true)
    assert.equal((await request(cms + blog + '/unpublish', 'POST', { revision: 3 })).status, 200)
    assert.equal((await request(pub + blog)).status, 404)
    assert.deepEqual(await listRow(), { slug: 'fixture', title: 'Unpublished revision', isPublished: false, hasDraft: true })

    // Bind the admin renderer to the exact boolean keys confirmed by the PostgreSQL-backed endpoint.
    const editor = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/app/guest-site/settings/EditorialEditor.tsx'), 'utf8')
    for (const flag of ['isPublished', 'hasDraft']) assert.match(editor, new RegExp('article\\.' + flag + '\\b'))
    assert.doesNotMatch(editor, /article\.(published|draft)\b/)
    console.log('Guest-site editorial: permissions, races, draft isolation, publish/unpublish and Blog status contract PASS')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => pool.end())
