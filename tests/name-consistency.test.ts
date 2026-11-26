import { routeSend } from './helpers/allocated-send.js'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { getMessagePersonalizationIssue, getUnsupportedMessagePlaceholders, renderMessage } from '../src/utils/messagePlaceholders.js'
import { getMissingMessageNameFields } from '../src/utils/contactNames.js'

const parts = { firstName: 'María José', middleName: 'Santos', lastName: "de la Cruz O'Neill" }
const fullName = "María José Santos de la Cruz O'Neill"
const response = () => {
  const res: any = { code: 200, body: null }
  res.status = (code: number) => { res.code = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  return res
}

test('names are never guessed and message validation catches missing or misspelled fields', () => {
  const legacy = { id: 'old', name: fullName }
  assert.equal(getMessagePersonalizationIssue('Hi {{lead.name}}', [legacy], {}), null)
  assert.match(getMessagePersonalizationIssue('Hi {{lead.first_name}}', [legacy], {})!.message, /only a full name/)
  assert.equal(renderMessage('{{first_name}}|{{middle_name}}|{{last_name}}|[Name]', { ...legacy, company: null }, ''), `|||${fullName}`)
  assert.equal(getMessagePersonalizationIssue('{{lead.middle_name}}', [{ ...parts, middleName: '' }], {}), null)
  assert.deepEqual(getMissingMessageNameFields('{{first_name}} {{lead.last_name}} [Name]', {}), ['First name', 'Last name', 'Full name'])
  assert.match(getMessagePersonalizationIssue('Hi {{lead.name}}', [{}], {})!.message, /missing name details/)
  assert.deepEqual(getUnsupportedMessagePlaceholders('{{ LEAD.FIRST_NAME }} {{lead.firstname}} {{lead.name'), ['{{lead.firstname}}', '{{lead.name'])
  assert.match(getMessagePersonalizationIssue('Hi {{lead.firstname}}', [parts], {})!.message, /Unsupported/)
  assert.equal(renderMessage('{{constructor}} {{__proto__}}', { company: null }, ''), '{{constructor}} {{__proto__}}')
})

test('campaign validation happens before writes, and a valid campaign queues exact compound names', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { jobs, messages } = await import('../src/db/schema.js')
  const { sendCampaign } = await import('../src/controllers/campaign.controller.js')
  const campaign = { id: 'campaign', workspaceId: 'workspace', status: 'draft', message: 'Hi {{lead.first_name}}' }
  let recipient: any = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: fullName, phoneNumber: '+639171111111' }
  const inserted = new Map<unknown, any>()
  let writes = 0
  const request = () => ({ userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'] } }) as any
  try {
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner', settings: {} }))
    mock.method(db.query.contacts, 'findMany', async () => [recipient])
    mock.method(db, 'update', () => ({ set: () => { writes++; return { where: () => ({ returning: async () => [{ id: 'campaign' }] }) } } }))
    mock.method(db, 'insert', (table: unknown) => ({ values: (rows: any) => { writes++; inserted.set(table, rows); return { returning: async () => rows } } }))
    let res = response()
    await routeSend(sendCampaign, db, mock, request(), res)
    assert.equal(res.code, 400)
    assert.deepEqual(res.body.contactIds, ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'])
    assert.equal(writes, 0)
    for (const badMessage of ['Hi {{lead.firstname}}', 'Hi {{lead.name']) {
      campaign.message = badMessage
      res = response()
      await routeSend(sendCampaign, db, mock, request(), res)
      assert.equal(res.code, 400)
      assert.equal(writes, 0)
    }
    campaign.message = 'Hi {{lead.name}} / [Name]'
    res = response()
    await routeSend(sendCampaign, db, mock, request(), res)
    assert.equal(res.code, 200)
    assert.equal(inserted.get(jobs)[0].body, `Hi ${fullName} / ${fullName}`)
    recipient = { ...recipient, ...parts }
    campaign.message = '{{lead.first_name}}|{{lead.middle_name}}|{{lead.last_name}}|{{lead.name}}'
    res = response()
    await routeSend(sendCampaign, db, mock, request(), res)
    assert.equal(res.code, 200)
    const expected = `${parts.firstName}|${parts.middleName}|${parts.lastName}|${fullName}`
    assert.equal(inserted.get(jobs)[0].body, expected)
    assert.equal(inserted.get(messages)[0].message, expected)
  } finally { mock.restoreAll() }
})

test('lead creation, lead edits, and contact edits keep the same verified name parts', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { contacts, leads } = await import('../src/db/schema.js')
  const { createLead, updateLead, getLeadById } = await import('../src/controllers/lead.controller.js')
  const { updateContact } = await import('../src/controllers/contact.controller.js')
  let contact: any = undefined
  let lead: any = undefined
  const request = (body: unknown) => ({ userId: 'owner', params: { workspaceId: 'workspace', leadId: 'lead', id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }, body }) as any
  try {
    mock.method(db.query.contacts, 'findFirst', async () => contact)
    mock.method(db.query.leads, 'findFirst', async () => lead ? { ...lead, contact } : undefined)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner' }))
    mock.method(db, 'insert', (table: unknown) => ({ values: (data: any) => ({ returning: async () => {
      if (table === contacts) { contact = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...data }; return [contact] }
      lead = { id: 'lead', ...data }; return [lead]
    } }) }))
    mock.method(db, 'update', (table: unknown) => ({ set: (data: any) => {
      if (table === contacts) contact = { ...contact, ...data }
      if (table === leads) lead = { ...lead, ...data }
      return { where: () => ({ returning: async () => [table === contacts ? contact : lead] }) }
    } }))
    let res = response()
    await createLead(request({ ...parts, phoneNumber: '+639171111111' }), res)
    assert.equal(res.code, 201)
    assert.equal(contact.name, fullName)
    assert.equal(res.body.firstName, parts.firstName)
    res = response()
    await updateLead(request({ middleName: '' }), res)
    assert.equal(res.code, 200)
    assert.equal(contact.middleName, '')
    assert.equal(lead.name, `${parts.firstName} ${parts.lastName}`)
    res = response()
    await updateContact(request({ lastName: 'García' }), res)
    assert.equal(res.code, 200)
    assert.equal(lead.name, `${parts.firstName} García`)
    lead.name = 'Stale cached label'
    res = response()
    await getLeadById(request({}), res)
    assert.equal(res.body.name, `${parts.firstName} García`)
    assert.equal(res.body.lastName, 'García')
  } finally { mock.restoreAll() }
})

test('reply API uses the same accurate name rendering and preflight as campaigns', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db, gatewayDb } = await import('../src/db/index.js')
  const { sendMessage } = await import('../src/controllers/conversation.controller.js')
  let contact: any = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: fullName, phoneNumber: '+639171111111' }
  const stored: any[] = []
  const request = (message: string) => ({ userId: 'owner', params: { id: 'conversation' }, body: { message, deviceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', simSlot: 2, requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } }) as any
  try {
    mock.method(db.query.conversations, 'findFirst', async () => ({ id: 'conversation', workspaceId: 'workspace', contactId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', phoneNumber: contact.phoneNumber }))
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner', settings: {} }))
    mock.method(db.query.contacts, 'findFirst', async () => contact)
    mock.method(db, 'select', () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ limit: async () => [{ slot: 2 }] }) }) }) }))
    mock.method(gatewayDb, 'transaction', async (run: any) => run({
      insert: () => ({ values: (data: any) => {
        stored.push(data)
        return { onConflictDoNothing: () => ({ returning: async () => [{ id: data.id }] }) }
      } }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
    }))
    let res = response()
    await sendMessage(request('Hi {{lead.first_name}}'), res)
    assert.equal(res.code, 400)
    assert.equal(stored.length, 0)
    contact = { ...contact, ...parts }
    res = response()
    await sendMessage(request('Hi {{lead.first_name}} {{lead.last_name}}'), res)
    assert.equal(res.code, 202)
    assert.equal(stored[0].kind, 'reply')
    assert.equal(stored[0].simSlot, 2)
    assert.equal(stored[1].id, stored[0].id)
    assert.equal(stored[1].status, 'pending')
    assert.equal(stored[1].message, `Hi ${parts.firstName} ${parts.lastName}`)
  } finally { mock.restoreAll() }
})

test('contact search covers each name part and uses the same filter for result counts', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { PgDialect } = await import('drizzle-orm/pg-core')
  const { getContacts } = await import('../src/controllers/contact.controller.js')
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const capture = (condition: any) => queries.push(new PgDialect().sqlToQuery(condition))
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner' }))
    mock.method(db.query.contacts, 'findMany', async (options: any) => { capture(options.where); return [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...parts, name: fullName }] })
    mock.method(db, 'select', () => ({ from: () => ({ where: async (condition: any) => { capture(condition); return [{ count: 1 }] } }) }))
    const res = response()
    await getContacts({ userId: 'owner', query: { workspaceId: 'workspace', search: 'José', page: 1, limit: 50 } } as any, res)
    assert.equal(res.code, 200)
    assert.equal(res.body.pagination.total, 1)
    assert.equal(res.body.contacts[0].firstName, parts.firstName)
    assert.deepEqual(queries[0], queries[1])
    for (const column of ['first_name', 'middle_name', 'last_name']) assert.ok(queries[0].sql.includes(`"${column}" ilike`))
    assert.ok(queries[0].params.includes('%José%'))
  } finally { mock.restoreAll() }
})
