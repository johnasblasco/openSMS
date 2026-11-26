import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
// Ensure importing the controller never connects to a configured deployment.
process.env.DATABASE_URL = 'postgresql://test:test@localhost/test'
const { db } = await import('../src/db/index.ts')
const { sendCampaign } = await import('../src/controllers/campaign.controller.ts')
const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const deviceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const contactId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const campaignId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const userId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const campaign = { id: campaignId, workspaceId, status: 'draft', message: 'Test', throttleEnabled: true }
function response() { return { statusCode: 200, body: null, status(n) { this.statusCode = n; return this }, json(body) { this.body = body; return this } } }
function setup() {
  db.query.campaigns.findFirst = async () => campaign
  db.query.workspaces.findFirst = async () => ({ id: workspaceId, ownerId: userId })
  db.query.workspaceUsers.findFirst = async () => undefined
  db.query.contacts.findMany = async () => [{ id: contactId, workspaceId, phoneNumber: '+639000000000', name: 'Test', consentStatus: 'consented', optedOutAt: null }]
  db.query.devices.findMany = async () => [{ id: deviceId, workspaceId }]
  db.query.simLimits.findMany = async () => [{ deviceId, simSlot: 2, present: true, paused: false }]
  return { userId, params: { id: campaignId }, body: { contactIds: [contactId],
    deviceAllocation: [{ deviceId, simSlot: 2, count: 1 }] } }
}
test('missing SIM is rejected before any writes', async () => {
  const req = setup(); db.query.simLimits.findMany = async () => []
  const res = response(); await sendCampaign(req, res)
  assert.equal(res.statusCode, 400); assert.match(res.body.message, /missing or paused/)
})
test('device outside workspace is rejected before writes', async () => {
  const req = setup(); db.query.devices.findMany = async () => []
  const res = response(); await sendCampaign(req, res)
  assert.equal(res.statusCode, 400); assert.match(res.body.message, /workspace/)
})
test('nonmembers cannot send a workspace campaign', async () => {
  const req = setup(); req.userId = deviceId
  const res = response(); await sendCampaign(req, res)
  assert.equal(res.statusCode, 403)
})
test('recipient outside workspace is rejected before writes', async () => {
  const req = setup(); db.query.contacts.findMany = async () => []
  const res = response(); await sendCampaign(req, res)
  assert.equal(res.statusCode, 400); assert.match(res.body.message, /recipients/)
})
test('selected device and SIM are persisted in the transactional job insert', async () => {
  const req = setup()
  const originalUpdate = db.update.bind(db)
  db.update = table => {
    const builder = originalUpdate(table)
    const originalSet = builder.set.bind(builder)
    builder.set = values => {
      const query = originalSet(values)
      if (values.status === 'sending') query.returning = async () => [campaign]
      return query
    }
    return builder
  }
  const writes = []
  db.transaction = async run => run({
    insert: table => ({ values: values => { writes.push(db.insert(table).values(values).toSQL()) } }),
    update: table => ({ set: values => ({ where: condition => { writes.push(db.update(table).set(values).where(condition).toSQL()) } }) }),
  })
  const res = response(); await sendCampaign(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(writes.length, 3)
  const insert = writes.find(write => write.sql.startsWith('insert into "jobs"'))
  assert.match(insert.sql, /assigned_device_id/)
  assert.ok(insert.params.includes(deviceId))
  assert.ok(insert.params.includes(2))
  assert.equal(res.body.queued, 1)
})


test('failed queue transaction returns an error and releases the sending state', async () => {
  const req = setup()
  const updates = []
  const transactionalWrites = []
  try {
    mock.method(db, 'update', () => ({ set: values => {
      updates.push(values)
      return { where: () => ({ returning: async () => [campaign] }) }
    } }))
    mock.method(db, 'insert', () => { throw new Error('Writes must use the transaction') })
    mock.method(db, 'transaction', async run => run({
      insert: table => ({ values: async values => {
        transactionalWrites.push({ table, values })
        if (transactionalWrites.length === 2) throw new Error('Job insert failed')
      } }),
      update: () => { throw new Error('Must not mark queued after a failed insert') },
    }))
    mock.method(console, 'error', () => {})
    const res = response()
    await sendCampaign(req, res)
    assert.equal(res.statusCode, 500)
    assert.equal(transactionalWrites.length, 2)
    assert.deepEqual(updates.map(value => value.status), ['sending', 'draft'])
  } finally { mock.restoreAll() }
})
