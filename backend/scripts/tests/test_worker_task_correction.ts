import assert from 'node:assert/strict'
import { canWorkerCorrectMaintenance, correctionPhotoUrls, isNewWorkerCorrectionMediaKey, workerCorrectionMediaKey, workerCorrectionRevision } from '../../src/lib/workerTaskCorrection'

const own = { actorId: 'worker-a', taskAssigneeId: 'worker-a', recordAssigneeId: 'worker-a', status: 'pending_review',
  reviewStatus: 'pending', actorWhoSubmitted: 'worker-a', lastWorkflowType: 'executor_completed', expenseLocked: false }
assert.equal(canWorkerCorrectMaintenance(own), true)
for (const fields of [{ actorId: 'stranger' }, { recordAssigneeId: 'worker-b' }, { taskAssigneeId: null },
  { actorWhoSubmitted: 'manager' }, { reviewStatus: 'approved' }, { expenseLocked: true },
  { status: 'closed' }, { status: 'cancelled' }, { terminalEvidence: true }, { projectItems: [{ id: 'preserve-bundle' }] }]) {
  assert.equal(canWorkerCorrectMaintenance({ ...own, ...fields }), false, JSON.stringify(fields))
}
const rejected = { ...own, status: 'pending_assignment', reviewStatus: 'rejected', lastWorkflowType: 'review_rejected', taskAssigneeId: null, recordAssigneeId: null }
assert.equal(canWorkerCorrectMaintenance(rejected), true)
assert.equal(canWorkerCorrectMaintenance({ ...rejected, lastWorkflowType: 'assigned' }), false)
assert.equal(canWorkerCorrectMaintenance({ ...rejected, actorWhoSubmitted: '' }), false)
assert.equal(canWorkerCorrectMaintenance({ ...rejected, recordAssigneeId: 'someone-else' }), false)
const mediaId = '00000000-0000-0000-0000-000000000001'
const key = workerCorrectionMediaKey('task-a', 'worker-a', 'before', 'gallery', mediaId)
const input = { value: key, taskId: 'task-a', actorId: 'worker-a', stage: 'before' as const }
assert.equal(isNewWorkerCorrectionMediaKey(input), true)
assert.equal(isNewWorkerCorrectionMediaKey({ ...input, stage: 'after' }), false)
assert.equal(isNewWorkerCorrectionMediaKey({ ...input, taskId: 'task-b' }), false)
assert.equal(isNewWorkerCorrectionMediaKey({ ...input, actorId: 'worker-b' }), false)
assert.equal(isNewWorkerCorrectionMediaKey({ ...input, value: key + '/evil' }), false)
assert.deepEqual(correctionPhotoUrls('["a","b","a",2,""]'), ['a', 'b'])
assert.notEqual(workerCorrectionRevision({ id: 'r', details: 'old' }, {}), workerCorrectionRevision({ id: 'r', details: 'new' }, {}))
console.log('worker correction ownership, state, reference and version tests passed')
