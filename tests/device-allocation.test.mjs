import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expandAllocation } from '../src/utils/device-allocation.ts'
const a = '11111111-1111-4111-8111-111111111111'
const b = '22222222-2222-4222-8222-222222222222'
const row = (deviceId, simSlot, count) => ({ deviceId, simSlot, count })
test('each recipient has one device and SIM; batches alternate between lanes', () => {
  const result = expandAllocation([row(a, 1, 3), row(b, 2, 2)], 5)
  assert.deepEqual(result.map(item => item.assignedDeviceId), [a, b, a, b, a])
  assert.equal(result.filter(item => item.simSlot === 2).length, 2)
})
test('invalid or mismatched allocation is rejected before jobs are created', () => {
  for (const rows of [[], [row(a, 1, -1)], [row(a, 1, 1.5)], [row(a, 3, 5)],
    [row('invalid', 1, 5)], [row(a, 1, 2)], [row(a, 1, 2), row(a, 1, 3)]]) {
    assert.throws(() => expandAllocation(rows, 5))
  }
})
test('zero-count lanes never receive a job', () => {
  assert.deepEqual(expandAllocation([row(a, 1, 0), row(b, 2, 1)], 1), [{ assignedDeviceId: b, simSlot: 2 }])
})
