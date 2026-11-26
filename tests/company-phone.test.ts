import { routeSend } from './helpers/allocated-send.js'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

test('workspace company phone is validated, saved, and used independently of recipient phone', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { workspaces, messages, jobs } = await import('../src/db/schema.js')
  const { updateWorkspace } = await import('../src/controllers/workspace.controller.js')
  const { sendCampaign } = await import('../src/controllers/campaign.controller.js')
  const settings = { companyName: '', companyPhone: '', timezone: 'Asia/Manila' }
  const campaign = { id: 'campaign', workspaceId: 'workspace', message: 'Hi {{lead.name}}, your phone is {{lead.phone}}. Call us at {{user.company_phone}}.', status: 'draft' }
  const inserted = new Map<unknown, any>()
  let writes = 0
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  const sendRequest = () => ({ userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'] } }) as any
  const saveRequest = (companyPhone: unknown, userId = 'owner') => ({ userId, params: { id: 'workspace' }, body: { settings: { companyPhone } } }) as any
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner', settings }))
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.contacts, 'findMany', async () => [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Legacy cached name', firstName: 'Maria Clara', middleName: 'Santos', lastName: 'de la Cruz', phoneNumber: '+639171111111' }])
    mock.method(db, 'update', (table: unknown) => ({ set: (data: any) => {
      writes++
      if (table === workspaces) Object.assign(settings, data.settings)
      return { where: () => ({ returning: async () => [{ id: 'workspace', ...data }] }) }
    } }))
    mock.method(db, 'insert', (table: unknown) => ({ values: (data: any) => {
      inserted.set(table, data)
      return { returning: async () => data }
    } }))
    let res = response()
    await routeSend(sendCampaign, db, mock, sendRequest(), res)
    assert.equal(res.code, 400)
    assert.match(res.body.message, /company phone/)
    assert.equal(writes, 0)
    assert.equal(inserted.size, 0)

    for (const invalid of [null, 42, 'x'.repeat(51)]) {
      res = response()
      await updateWorkspace(saveRequest(invalid), res)
      assert.equal(res.code, 400)
    }
    res = response()
    await updateWorkspace(saveRequest('+63 2 8123 4567', 'another-user'), res)
    assert.equal(res.code, 403)
    assert.equal(writes, 0)

    res = response()
    await updateWorkspace(saveRequest('  +63 2 8123 4567  '), res)
    assert.equal(res.code, 200)
    assert.deepEqual(settings, { companyName: '', companyPhone: '+63 2 8123 4567', timezone: 'Asia/Manila' })

    res = response()
    await routeSend(sendCampaign, db, mock, sendRequest(), res)
    assert.equal(res.code, 200) // A phone-only message does not require a company name.
    const expected = 'Hi Maria Clara Santos de la Cruz, your phone is +639171111111. Call us at +63 2 8123 4567.'
    assert.equal(inserted.get(jobs)[0].body, expected)
    assert.equal(inserted.get(messages)[0].message, expected)
  } finally { mock.restoreAll() }
})
