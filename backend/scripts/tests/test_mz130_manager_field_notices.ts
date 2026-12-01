import assert from 'node:assert/strict'
import { buildManagerFieldNotices } from '../../src/lib/managerFieldNotices'

const departing = { id: 'outgoing-task', order_id: 'outgoing-order', task_date: '2026-11-27' }
const arriving = { id: 'incoming-task', order_id: 'incoming-order', task_date: '2026-11-27' }
const timeOnly = buildManagerFieldNotices([
  { task: arriving, field: 'checkin_time', before: '3pm', after: '4pm' },
  { task: departing, field: 'keys_required', before: 2, after: 2 },
  { task: departing, field: 'guest_special_request', before: 'Outgoing', after: 'Outgoing' },
])
assert.deepEqual(timeOnly, [{
  taskId: arriving.id, orderId: arriving.order_id, taskDate: arriving.task_date,
  changes: ['time'], body: '入住时间：4pm（原：3pm）', inboxBody: '入住时间：4pm（原：3pm）',
}])
const both = buildManagerFieldNotices([
  { task: departing, field: 'checkout_time', before: '10am', after: '11am' },
  { task: arriving, field: 'guest_special_request', before: 'Incoming', after: null },
  { task: arriving, field: 'keys_required', before: 1, after: 2 },
  { task: arriving, field: 'new_code', before: 'synthetic-old', after: 'synthetic-new' },
])
assert.equal(both.length, 2)
assert.doesNotMatch(both[0].body, /钥匙|Incoming/)
assert.match(both[1].body, /客人需求：已清空/)
assert.match(both[1].body, /需挂钥匙套数：2（原：1）/)
assert.doesNotMatch(both[1].body, /synthetic/)
assert.match(both[1].inboxBody, /synthetic-new/)
console.log('MZ-130 notice payload: ok')
