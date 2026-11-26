import { routeSend } from './helpers/allocated-send.js'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCampaignPacing, getRecipientSendTime, getCampaignGap, getCampaignWaitAfter } from '../src/utils/campaignPacing.js'
const start = new Date('2026-11-12T08:00:00Z')
const pacing = resolveCampaignPacing({})
const offset = (index: number, settings = pacing) => (getRecipientSendTime(index, start, settings).getTime() - start.getTime()) / 1000

test('sequential schedule uses batch interval/count and excludes final waits', () => {
  for (const [count, duration] of [[1,0],[99,1960],[100,1980],[101,3180],[200,5160]]) assert.equal(offset(count - 1), duration)
  assert.equal(offset(100) - offset(99), 1200)
  assert.equal(offset(101) - offset(100), 20)
  assert.equal(offset(100, { ...pacing, throttleInterval: 18000 }), 180000)
  const edited = resolveCampaignPacing({ throttleCount: 50, throttleInterval: 1200, restAfterContacts: 10, restDuration: 60 })
  assert.equal(getCampaignGap(edited), 20)
  assert.equal(offset(49, edited), 1140) // rests occur within the group
  assert.equal(getCampaignGap({ ...edited, throttleInterval: 1201 }), 20)
})
test('API rejects intervals shorter than their group duration and validates optional recurring rests', () => {
  for (const invalid of [{ throttleEnabled: false }, { throttleCount: 0 }, { throttleInterval: 0 }, { throttleInterval: 604801 }, { throttleInterval: 45.5 }, { throttleInterval: '60' }, { restDuration: 59 }, { restDuration: 604801 }, { suggestedGapSeconds: 0 }]) {
    assert.throws(() => resolveCampaignPacing(invalid, pacing))
  }
  for (const interval of [200,3601,604800]) assert.equal(resolveCampaignPacing({ throttleInterval: interval }).throttleInterval, interval)
  assert.equal(resolveCampaignPacing({ throttleCount: 50 }).throttleInterval, 1000)
  assert.equal(resolveCampaignPacing({ throttleCount: 50, suggestedGapSeconds: 30 }).throttleInterval, 1500)
  assert.throws(() => resolveCampaignPacing({ throttleCount: 10, throttleInterval: 600, suggestedGapSeconds: 120 }), /need at least 1200 seconds/)
  assert.deepEqual(resolveCampaignPacing({ name: 'unrelated' }, pacing), pacing)
  assert.throws(() => resolveCampaignPacing({}, { throttleEnabled: false, throttleCount: 10 }))
})

test('actual waits match scheduled gaps, group intervals and overlapping rests', () => {
  for (const settings of [
    resolveCampaignPacing({ throttleCount: 2, throttleInterval: 20, suggestedGapSeconds: 10, restAfterContacts: 10, restDuration: 300 }),
    resolveCampaignPacing({ throttleCount: 2, throttleInterval: 60, suggestedGapSeconds: 10, restAfterContacts: 3, restDuration: 60 }),
    resolveCampaignPacing({ throttleCount: 2, throttleInterval: 600, suggestedGapSeconds: 5, restAfterContacts: 2, restDuration: 60 }),
  ]) {
    assert.equal(getCampaignWaitAfter(0, settings), 0)
    for (let completed = 1; completed <= 12; completed++) {
      assert.equal(getCampaignWaitAfter(completed, settings), offset(completed, settings) - offset(completed - 1, settings))
    }
  }
})

test('campaign countdown follows configured pacing instead of saved SIM cooldowns', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { getCampaignMessages } = await import('../src/controllers/campaign.controller.js')
  const settings = resolveCampaignPacing({ throttleCount: 2, throttleInterval: 60, suggestedGapSeconds: 10, restAfterContacts: 4, restDuration: 300 })
  const finishedAt = new Date('2026-11-13T10:00:00Z')
  const campaign = { id: 'campaign', workspaceId: 'workspace', ...settings }
  let completed = 1
  try {
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner' }))
    mock.method(db.query.messages, 'findMany', async () => [])
    mock.method(db.query.jobs, 'findMany', async () => [
      ...Array.from({ length: completed }, (_, i) => ({ id: `done-${i}`, status: 'sent', attemptFinishedAt: finishedAt, createdAt: start })),
      { id: 'pending', status: 'pending', assignedDeviceId: 'phone', simSlot: 1, scheduledFor: start, createdAt: start },
    ])
    mock.method(db.query.jobs, 'findFirst', async () => undefined)
    mock.method(db.query.devices, 'findFirst', async () => ({ id: 'phone', name: 'Test phone', status: 'active' }))
    mock.method(db.query.simLimits, 'findFirst', async () => ({ present: true, paused: false, minGapS: 120,
      lastSentAt: finishedAt, nextSendAt: new Date(finishedAt.getTime() + 120000) }))
    for (const [count, expectedSeconds] of [[1, 10], [2, 50], [4, 300]]) {
      completed = count
      const res: any = { json(body: any) { this.body = body }, status(code: number) { this.code = code; return this } }
      await getCampaignMessages({ params: { id: campaign.id }, query: {}, userId: 'owner' } as any, res)
      assert.equal(res.body.pacingTracker.state, 'countdown')
      assert.equal(res.body.pacingTracker.nextSendAt, new Date(finishedAt.getTime() + expectedSeconds * 1000).toISOString())
    }
  } finally { mock.restoreAll() }
})

test('campaign API saves edited intervals, queues matching times and accepts disabled rests', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { campaigns, messages, jobs } = await import('../src/db/schema.js')
  const { createCampaign, updateCampaign, sendCampaign } = await import('../src/controllers/campaign.controller.js')
  const settings = { ...pacing, throttleCount: 50, throttleInterval: 600, suggestedGapSeconds: 10, restAfterContacts: 3 }
  const campaign = { id: 'campaign', workspaceId: 'workspace', name: 'Paced', message: 'Hello', status: 'draft', ...settings }
  const recipients = Array.from({ length: 7 }, (_, i) => ({ id: `cccccccc-cccc-4ccc-8ccc-${String(i).padStart(12, '0')}`, phoneNumber: `+63917000000${i}`, consentStatus: 'consented', optedOutAt: null }))
  const inserts = new Map<unknown, any>()
  const updates: any[] = []
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  const request = (body: unknown) => ({ userId: 'owner', params: { id: campaign.id }, body }) as any
  try {
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner', settings: {} }))
    mock.method(db.query.contacts, 'findMany', async () => recipients)
    mock.method(db, 'insert', (table: unknown) => ({ values: (data: any) => {
      inserts.set(table, data)
      return { returning: async () => Array.isArray(data) ? data : [{ ...campaign, ...data }] }
    } }))
    mock.method(db, 'update', () => ({ set: (data: any) => {
      updates.push(data)
      return { where: () => ({ returning: async () => [{ ...campaign, ...data }] }) }
    } }))

    let res = response()
    await createCampaign(request({ workspaceId: 'workspace', name: 'Paced', message: 'Hello', ...settings }), res)
    assert.equal(res.code, 201)
    assert.equal(inserts.get(campaigns).restAfterContacts, 3)
    assert.equal(inserts.get(campaigns).restDuration, 1200)
    res = response()
    await updateCampaign(request({ restAfterContacts: 0, restDuration: 0 }), res)
    assert.equal(res.code, 200)
    assert.equal(updates.at(-1).restAfterContacts, 0)
    assert.equal(updates.at(-1).restDuration, 0)
    res = response()
    await updateCampaign(request({ throttleCount: 50, throttleInterval: 1500, suggestedGapSeconds: 30 }), res)
    assert.equal(res.code, 200)
    assert.equal(updates.at(-1).throttleCount, 50)
    assert.equal(updates.at(-1).throttleInterval, 1500)
    assert.equal(updates.at(-1).suggestedGapSeconds, 30)
    const updateCount = updates.length
    res = response()
    await updateCampaign(request({ restAfterContacts: -1 }), res)
    assert.equal(res.code, 400)
    assert.equal(updates.length, updateCount)

    res = response()
    await routeSend(sendCampaign, db, mock, request({ contactIds: recipients.map(contact => contact.id), scheduledAt: start.toISOString(), simDistribution: { sim1Count: 3, sim2Count: 4 } }), res)
    assert.equal(res.code, 200)
    const queued = inserts.get(jobs)
    const first = queued[0].scheduledFor.getTime()
    assert.deepEqual(queued.map((job: any) => (job.scheduledFor.getTime() - first) / 1000), [0, 10, 20, 1220, 1230, 1240, 2440])
    assert.deepEqual(queued.map((job: any) => job.simSlot), [1, 2, 1, 2, 1, 2, 2])
    assert.equal(inserts.get(messages).length, 7)
  } finally { mock.restoreAll() }
})
