import assert from 'node:assert/strict'
import { classifyCleaningDeleteOutcome, __test_dispatchCleaningSyncJob } from '../../src/services/cleaningSyncJobsWorker'

async function main() {
  const job = (count?: number) => ({ id: 'job', order_id: 'order', action: 'deleted', payload_snapshot: { delete_linked_task_count: count } })
  const result = (matchedTasks: number, cancelledTasks: number) => ({ matchedTasks, cancelledTasks })
  assert.deepEqual(classifyCleaningDeleteOutcome(job(2), result(2, 1)), { status: 'done', reason: 'delete_cancelled_with_history_preserved' })
  assert.deepEqual(classifyCleaningDeleteOutcome(job(2), result(2, 0)), { status: 'skipped', reason: 'delete_history_preserved' })
  assert.deepEqual(classifyCleaningDeleteOutcome(job(0), result(0, 0)), { status: 'skipped', reason: 'delete_no_linked_tasks' })
  assert.deepEqual(classifyCleaningDeleteOutcome(job(2), result(0, 0)), { status: 'failed', reason: 'delete_task_cleanup_unverified' })
  assert.deepEqual(classifyCleaningDeleteOutcome(job(2), result(2, 2)), { status: 'done', reason: 'delete_all_tasks_cancelled' })
  assert.equal(classifyCleaningDeleteOutcome(job(2), result(1, 1)).status, 'failed')
  assert.equal(classifyCleaningDeleteOutcome(job(), result(0, 0)).status, 'failed')
  const atomic = { ...job(2), payload_snapshot: { delete_linked_task_count: 2, delete_cleanup_receipt: result(2, 2) } }
  assert.deepEqual(classifyCleaningDeleteOutcome(atomic, result(0, 0)), { status: 'done', reason: 'delete_all_tasks_cancelled' })
  assert.equal(classifyCleaningDeleteOutcome({ ...atomic, payload_snapshot: { ...atomic.payload_snapshot, delete_cleanup_receipt: result(2, 3) } }, result(0, 0)).status, 'failed')

  assert.equal(classifyCleaningDeleteOutcome(job(0), undefined).status, 'failed')
  assert.equal(classifyCleaningDeleteOutcome({ ...job(), payload_snapshot: { sync_scope: 'checkin_only' } }, undefined).status, 'skipped')
  assert.equal(classifyCleaningDeleteOutcome({ ...job(), action: 'updated' }, undefined).status, 'done')
  const returned = await __test_dispatchCleaningSyncJob(job(2), null, async (_id, opts) => {
    assert.equal(opts.deleted, true)
    return result(0, 0)
  })
  assert.equal(classifyCleaningDeleteOutcome(job(2), returned).status, 'failed')
  console.log('MZ-148 delete outcome: 13 checks passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
