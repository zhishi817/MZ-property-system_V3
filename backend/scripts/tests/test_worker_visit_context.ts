import assert from 'node:assert/strict'
import { createWorkerVisitContextHandler } from '../../src/modules/workerVisitContext'

async function main() {
  const date = '2026-11-22'
  const scheduled = { task_date: date, status: 'todo', inspection_mode: 'same_day' }
  const fixtures: Record<string, any> = {
    'internal-1': { source_type: 'property_maintenance', property_id: 'property-1', code: '123', address: 'Dev address', scheduled_date: date,
      wifi_ssid: 'test', wifi_password: ' has spaces ', access_guide_link: 'https://example.invalid/old', assignments: [
        { ...scheduled, task_type: 'checkout_clean', cleaner_id: 'c1', cleaner_name: 'Cleaner One', cleaner_phone_au: '0400 000 111', assignee_id: 'x', assignee_name: 'Wrong Person', assignee_phone_au: '0400000123', inspector_id: 'i1', inspector_name: 'Inspector One', inspector_phone_au: '02 5550 0111' },
        { ...scheduled, task_type: 'stayover_clean', cleaner_id: 'c1', cleaner_name: 'Cleaner One' },
        { ...scheduled, task_type: 'stayover_clean', cleaner_id: 'c3', cleaner_name: 'Cleaner One', cleaner_phone_au: '+61 400 000 222' },
        { ...scheduled, task_type: 'stayover_clean', cleaner_id: 'c4', cleaner_name: 'Missing Mobile', cleaner_phone_au: '0400;999' },
        { ...scheduled, task_type: 'checkin_clean', inspection_scope: 'inspect_and_hang', assignee_id: 'i4', assignee_name: 'Check-in Inspector', assignee_phone_au: '61400000333' },
        { ...scheduled, task_type: 'checkout_clean', task_date: '2026-11-20', inspection_mode: 'deferred', inspection_due_date: date, cleaner_id: 'c2', cleaner_name: 'Past Cleaner', inspector_id: 'i2', inspector_name: 'Deferred Inspector', inspector_phone_au: '(03) 5550 0111' },
        { ...scheduled, task_type: 'checkin_clean', inspection_scope: 'password_only', assignee_id: 'k1', assignee_name: 'Key Holder' },
        { ...scheduled, task_type: 'checkout_clean', inspection_mode: 'deferred', inspection_due_date: '2026-11-23', inspector_id: 'i3', inspector_name: 'Future Inspector', inspector_phone_au: '0400000444' },
      ] },
    'external-1': { source_type: 'external_maintenance_orders', scheduled_date: date, site_address: 'Test site', client_contact_name: 'Test Contact', client_contact_phone: '0000000000', start_time: '14:00', end_time: null, client_contact_email: 'private@example.invalid', site_access_code: 'do not return' },
    'internal-2': { source_type: 'property_maintenance', property_id: 'property-2', assignments: [] },
  }
  let calls = 0
  let guideCalls = 0
  const handler = createWorkerVisitContextHandler(async (query, values) => {
    calls++
    assert.match(query, /^\s*SELECT/)
    assert.match(query, /w.id::text = \$1 AND w.assignee_id::text = \$2/)
    assert.match(query, /m.assignee_id::text = \$2 AND m.deleted_at IS NULL/)
    assert.match(query, /e.assignee_id::text = \$2 AND e.status IN/)
    assert.match(query, /COALESCE\(t.task_date, t.date\) = w.scheduled_date OR t.inspection_due_date = w.scheduled_date/)
    assert.match(query, /execution_state/)
    assert.match(query, /t.property_id::text = p.id::text/)
    assert.match(query, /LEFT JOIN users c ON c.id::text = t.cleaner_id::text/)
    assert.match(query, /LEFT JOIN users i ON i.id::text = t.inspector_id::text/)
    assert.match(query, /LEFT JOIN users a ON a.id::text = t.assignee_id::text/)
    assert.doesNotMatch(query, /\b(INSERT|UPDATE|DELETE)\b/i)
    return { rows: values[1] === 'worker' && fixtures[values[0]] ? [fixtures[values[0]]] : [] }
  }, async (propertyId, currentLink) => {
    guideCalls++
    if (propertyId === 'property-2') return 'javascript:invalid'
    assert.deepEqual([propertyId, currentLink], ['property-1', 'https://example.invalid/old'])
    return 'https://example.invalid/current'
  })

  async function run(id: string, user?: any, session_unverified = false) {
    const result: { status: number; response?: any; headers: Record<string, string> } = { status: 200, headers: {} }
    await handler({ params: { id }, user, session_unverified } as any, {
      status(value: number) { result.status = value; return this },
      set(name: string, value: string) { result.headers[name] = value; return this },
      json(body: any) { result.response = body; return this },
    } as any)
    assert.equal(result.headers['Cache-Control'], 'private, no-store')
    return result
  }
  const worker = { sub: 'worker', roles: ['maintenance_staff'] }
  assert.equal((await run('internal-1')).status, 401)
  assert.equal((await run('internal-1', { sub: 'worker', role: 'cleaner' })).status, 403)
  assert.equal((await run('invalid id', worker)).status, 400)
  assert.deepEqual((await run('internal-1', worker, true)).response, { code: 'worker_visit_unavailable' })
  assert.equal((await run('external-1', worker, true)).status, 503)
  assert.equal(guideCalls, 0)
  assert.equal(calls, 0)
  assert.equal((await run('internal-1', { ...worker, sub: 'different-worker' })).status, 404)
  assert.equal((await run('closed-task', worker)).status, 404)
  assert.equal(guideCalls, 0)
  assert.deepEqual((await run('internal-1', worker)).response, {
    kind: 'internal', scheduled_date: date, property: { code: '123', address: 'Dev address', access_guide_link: 'https://example.invalid/current', wifi_ssid: 'test', wifi_password: ' has spaces ' },
    cleaners: ['Cleaner One', 'Missing Mobile'], inspectors: ['Inspector One', 'Check-in Inspector', 'Deferred Inspector'],
    cleaner_contacts: [
      { name: 'Cleaner One', phone_au: '+61400000111' }, { name: 'Cleaner One', phone_au: '+61400000222' },
      { name: 'Missing Mobile', phone_au: null },
    ],
    inspector_contacts: [
      { name: 'Inspector One', phone_au: '+61255500111' }, { name: 'Check-in Inspector', phone_au: '+61400000333' },
      { name: 'Deferred Inspector', phone_au: '+61355500111' },
    ],
  })
  assert.deepEqual((await run('external-1', worker)).response, {
    kind: 'external', scheduled_date: date, address: 'Test site', contact_name: 'Test Contact', contact_phone: '0000000000', start_time: '14:00', end_time: null,
  })
  assert.equal(guideCalls, 1)
  const unscheduled = (await run('internal-2', worker)).response
  assert.equal(unscheduled.property.access_guide_link, null)
  assert.equal(unscheduled.scheduled_date, null)
  assert.deepEqual([unscheduled.cleaners, unscheduled.inspectors, unscheduled.cleaner_contacts, unscheduled.inspector_contacts], [[], [], [], []])
  console.log('worker visit context handler contract passed')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
