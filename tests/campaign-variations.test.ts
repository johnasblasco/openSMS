import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

// Import controllers against an unreachable dummy database. Every DB call is mocked.
process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { db } = await import('../src/db/index.js')
const { messages, jobs } = await import('../src/db/schema.js')
const { sendCampaign } = await import('../src/controllers/campaign.controller.js')
const { generateCampaignVariations } = await import('../src/controllers/message-variations.controller.js')
const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const deviceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const secondDeviceId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const original = 'Hello {{lead.name}}, your appointment is today at 3 PM. Thank you.'
const alternatives = [original.replace('Hello', 'Hi'), original.replace('Thank you.', 'Thanks.')]
function response(): any { return { code: 200, body: null, status(n: number) { this.code = n; return this }, json(body: unknown) { this.body = body; return this } } }

test('generation checks workspace access and input before provider use; missing key returns basic versions', async () => {
  const oldKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = ''
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ ownerId: 'owner' }))
    mock.method(db.query.workspaceUsers, 'findFirst', async () => undefined)
    const req = { userId: 'owner', body: { workspaceId, message: original } }
    let res = response()
    await generateCampaignVariations({ ...req, userId: 'outsider' } as any, res)
    assert.equal(res.code, 403)
    for (const body of [{ workspaceId, message: '' }, { workspaceId: 'bad', message: original }, { workspaceId, message: 'a'.repeat(2001) }, { workspaceId, message: 'Hi {{lead.unknown}}' }]) {
      res = response()
      await generateCampaignVariations({ ...req, body } as any, res)
      assert.equal(res.code, 400)
    }
    res = response()
    await generateCampaignVariations(req as any, res)
    assert.equal(res.code, 200)
    assert.equal(res.body.source, 'basic')
    assert.deepEqual(res.body.alternatives, alternatives)
  } finally {
    mock.restoreAll()
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = oldKey
  }
})

test('approved variants are personalized once, balanced across devices and saved identically in history and jobs', async () => {
  const campaign = { id: 'campaign', workspaceId, status: 'draft', message: original, throttleEnabled: true }
  const recipients = Array.from({ length: 9 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name: `Recipient${index}`,
    phoneNumber: `+63900000000${index}`, company: null, consentStatus: 'consented', optedOutAt: null,
  }))
  const inserts = new Map<unknown, any[]>()
  let updates = 0, transactions = 0
  const request: any = { userId: 'owner', params: { id: campaign.id }, body: {
    contactIds: recipients.map(contact => contact.id), scheduledAt: null,
    deviceAllocation: [{ deviceId, simSlot: 1, count: 6 }, { deviceId: secondDeviceId, simSlot: 2, count: 3 }],
    messageVariations: { originalMessage: original, alternatives, reviewed: true },
  } }
  try {
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: workspaceId, ownerId: 'owner', settings: {} }))
    mock.method(db.query.contacts, 'findMany', async () => recipients)
    mock.method(db.query.devices, 'findMany', async () => [{ id: deviceId }, { id: secondDeviceId }])
    mock.method(db.query.simLimits, 'findMany', async () => [{ deviceId, simSlot: 1, present: true }, { deviceId: secondDeviceId, simSlot: 2, present: true }])
    mock.method(db, 'update', () => ({ set: () => { updates++; return { where: () => ({ returning: async () => [campaign] }) } } }))
    mock.method(db, 'insert', (table: unknown) => ({ values: (rows: any[]) => { inserts.set(table, rows); return {} } }))
    mock.method(db, 'transaction', async (run: any) => { transactions++; return run(db) })
    const res = response()
    await sendCampaign(request, res)
    assert.equal(res.code, 200)
    assert.equal(transactions, 1)
    const history = inserts.get(messages)!, queue = inserts.get(jobs)!
    assert.deepEqual(queue.map(job => job.body), history.map(message => message.message))
    assert.equal(history.length, 9)
    const variants = [original, ...alternatives]
    const indices = history.map((message, index) => {
      assert.equal(message.contactId, recipients[index].id)
      const variant = variants.findIndex(template => template.replace('{{lead.name}}', recipients[index].name) === message.message)
      assert.notEqual(variant, -1)
      return variant
    })
    assert.deepEqual(variants.map((_, index) => indices.filter(value => value === index).length), [3, 3, 3])
    for (const [device, count] of [[deviceId, 2], [secondDeviceId, 1]] as const) {
      for (let version = 0; version < 3; version++) assert.equal(queue.filter((job, index) => job.assignedDeviceId === device && indices[index] === version).length, count)
    }
    // Invalid review data is rejected before the compare-and-set and transaction.
    for (const bad of [
      { ...request.body.messageVariations, reviewed: false },
      { ...request.body.messageVariations, originalMessage: 'stale' },
      { ...request.body.messageVariations, alternatives: [original.replace('3 PM', '8 PM')] },
      { ...request.body.messageVariations, alternatives: [...alternatives, 'extra'] },
    ]) {
      inserts.clear(); updates = 0
      const rejected = response()
      await sendCampaign({ ...request, body: { ...request.body, messageVariations: bad } }, rejected)
      assert.equal(rejected.code, 400)
      assert.equal(inserts.size, 0)
      assert.equal(updates, 0)
      assert.equal(transactions, 1)
    }
  } finally { mock.restoreAll() }
})
