import { routeSend } from './helpers/allocated-send.js'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { renderMessage, getCompanyName, getCompanyPhone } from '../src/utils/messagePlaceholders.js'

test('lead fields and your company phone use separate sources', () => {
  const recipient = { name: 'Maria Clara Santos', firstName: 'Maria', middleName: 'Clara', lastName: 'Santos', company: 'Lead Business', phoneNumber: '+639171111111', email: 'maria@example.test' }
  assert.equal(renderMessage('{{lead.first_name}}|{{lead.last_name}}|{{lead.name}}|{{lead.full_name}}|{{lead.phone}}|{{lead.phone_number}}|{{lead.email}}|{{lead.company_name}}|{{user.company_name}}|{{user.company_phone}}',
    recipient, 'Our Business', '+63281234567'),
  'Maria|Santos|Maria Clara Santos|Maria Clara Santos|+639171111111|+639171111111|maria@example.test|Lead Business|Our Business|+63281234567')
  assert.equal(renderMessage('{{lead.name}}|{{lead.phone}}|{{lead.email}}|{{lead.company_name}}', { name: null, company: null }, ''), '|||')
  assert.equal(renderMessage('{{ USER.COMPANY_PHONE }} / {{lead.phone}}', recipient, '', '{{lead.phone}}'), '{{lead.phone}} / +639171111111')
  for (const settings of [undefined, null, {}, { companyPhone: 5 }]) assert.equal(getCompanyPhone(settings), '')
  assert.equal(getCompanyPhone({ companyPhone: '+63281234567' }), '+63281234567')
})

test('personalizes names and keeps lead and account companies distinct', () => {
  assert.equal(renderMessage('Hi {{first_name}} {{last_name}} ({{full_name}}), this is {{user.company_name}} contacting {{lead.company_name}}.',
    { name: '  Maria Clara Santos  ', firstName: 'Maria', middleName: 'Clara', lastName: 'Santos', company: 'Lead Business' }, 'Our Business'),
  'Hi Maria Santos (Maria Clara Santos), this is Our Business contacting Lead Business.')
})

test('supports repeated placeholders, whitespace, and business name aliases', () => {
  assert.equal(renderMessage('{{ first_name }} / {{first_name}} / {{lead.business_name}} / {{user.business_name}}',
    { name: 'Neil', firstName: 'Neil', middleName: '', lastName: '', company: 'Lead Co' }, 'Account Co'), 'Neil / Neil / Lead Co / Account Co')
})

test('missing contact fields and single names do not send undefined or null', () => {
  assert.equal(renderMessage('{{first_name}}|{{last_name}}|{{full_name}}|{{lead.company_name}}', { name: null, company: null }, ''), '|||')
  assert.equal(renderMessage('{{first_name}}|{{last_name}}', { firstName: 'Neil', middleName: '', lastName: '', company: null }, ''), 'Neil|')
})

test('does not recursively substitute inserted values or interpret replacement patterns', () => {
  assert.equal(renderMessage('{{lead.company_name}} / {{unknown}} / {{user.company_name}}',
    { name: null, company: '{{user.company_name}} $&' }, '$1 Account'), '{{user.company_name}} $& / {{unknown}} / $1 Account')
})

test('reads account company only from a valid string setting', () => {
  for (const settings of [null, undefined, {}, { companyName: 5 }]) assert.equal(getCompanyName(settings), '')
  assert.equal(getCompanyName({ companyName: 'My Company', other: 'kept' }), 'My Company')
})

test('upstream square-bracket placeholders work alongside saved template placeholders', async () => {
  const { replacePlaceholders, getAvailablePlaceholders, hasPlaceholders, validatePlaceholders } = await import('../src/utils/placeholder.util.js')
  const contact = { name: 'Maria Santos', firstName: 'Maria', middleName: '', lastName: 'Santos', phoneNumber: '+639171111111', email: 'maria@example.test', company: 'Lead Co' }
  assert.equal(replacePlaceholders('[NAME] / [phone] / [Email] / [Company] / {{first_name}} / {{user.company_name}}', contact, 'Our Co'),
    'Maria Santos / +639171111111 / maria@example.test / Lead Co / Maria / Our Co')
  assert.deepEqual(getAvailablePlaceholders().filter(token => token.startsWith('[')), ['[Name]', '[Phone]', '[Email]', '[Company]'])
  assert.ok(getAvailablePlaceholders().includes('{{lead.middle_name}}'))
  assert.equal(hasPlaceholders('Hi [Name]'), true)
  assert.deepEqual(validatePlaceholders('[Name] [Unknown]'), ['[Unknown]'])
})

test('square-bracket placeholders leave missing optional details blank and never reprocess inserted values', async () => {
  const { replacePlaceholders } = await import('../src/utils/placeholder.util.js')
  assert.equal(replacePlaceholders('[Name] [Email] [Company]', { phoneNumber: '' }), '  ')
  assert.equal(replacePlaceholders('[Company] {{user.company_name}}', {
    name: 'Maria', phoneNumber: '', company: '[Name] {{first_name}} $&',
  }, 'Our Co'), '[Name] {{first_name}} $& Our Co')
})

test('template API validates input, scopes writes, and enforces workspace access', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { listTemplates, saveTemplate, deleteTemplate } = await import('../src/controllers/template.controller.js')
  const workspaceId = '11111111-1111-4111-8111-111111111111'
  const templateId = '22222222-2222-4222-8222-222222222222'
  const userId = '33333333-3333-4333-8333-333333333333'
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  const request = (body = {}, params = {}, query = {}) => ({ userId, body, params, query }) as any
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: workspaceId, ownerId: userId }))
    mock.method(db.query.workspaceUsers, 'findFirst', async () => undefined)
    const inserted: any[] = []
    mock.method(db, 'insert', () => ({ values: (data: unknown) => { inserted.push(data); return { returning: async () => [{ id: templateId, ...data as object }] } } }))
    let res = response()
    await saveTemplate(request({ workspaceId, title: '  Billing reminder  ', body: '  Hi {{first_name}}  ' }), res)
    assert.equal(res.code, 201)
    assert.equal(res.body.template.title, 'Billing reminder')
    assert.equal(inserted[0].workspaceId, workspaceId)
    assert.equal(inserted[0].createdBy, userId)

    for (const data of [{ title: ' ', body: 'Body' }, { title: 'Title', body: '  ' }, { title: 'a'.repeat(256), body: 'Body' }]) {
      res = response()
      await saveTemplate(request({ workspaceId, ...data }), res)
      assert.equal(res.code, 400)
    }
    assert.equal(inserted.length, 1)

    // A valid workspace member may use the shared templates.
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: workspaceId, ownerId: 'another-owner' }))
    mock.method(db.query.workspaceUsers, 'findFirst', async () => ({ userId, workspaceId }))
    res = response()
    await saveTemplate(request({ workspaceId, title: 'Member template', body: 'Hello' }), res)
    assert.equal(res.code, 201)

    mock.method(db.query.workspaceUsers, 'findFirst', async () => undefined)
    for (const [handler, req] of [
      [listTemplates, request({}, {}, { workspaceId })],
      [saveTemplate, request({ workspaceId, title: 'Title', body: 'Body' })],
      [saveTemplate, request({ workspaceId, title: 'Title', body: 'Body' }, { id: templateId })],
      [deleteTemplate, request({}, { id: templateId }, { workspaceId })],
    ] as const) {
      res = response()
      await handler(req, res)
      assert.equal(res.code, 403)
    }
  } finally { mock.restoreAll() }
})

test('campaign sends store and queue identical personalized bodies without sending a real SMS', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { sendCampaign } = await import('../src/controllers/campaign.controller.js')
  const { messages, jobs } = await import('../src/db/schema.js')
  const campaign = { id: 'campaign', workspaceId: 'workspace', status: 'draft', scheduledAt: null as Date | null, message: 'Hi {{first_name}}, {{user.company_name}} has a promo for [Company].', throttleEnabled: true, throttleCount: 1, throttleInterval: 60 }
  const recipients = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Maria Santos', firstName: 'Maria', middleName: '', lastName: 'Santos', company: 'Lead One', phoneNumber: '+639171111111' },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Neil Tolentino', firstName: 'Neil', middleName: '', lastName: 'Tolentino', company: 'Lead Two', phoneNumber: '+639172222222' },
  ]
  let companyName = 'Our Company'
  const inserts = new Map<unknown, any[]>()
  const updates: any[] = []
  let claimAllowed = true
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  try {
    mock.method(db.query.campaigns, 'findFirst', async () => campaign)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner', settings: { companyName } }))
    mock.method(db.query.contacts, 'findMany', async () => recipients)
    mock.method(db, 'update', () => ({ set: (data: unknown) => {
      updates.push(data)
      return { where: () => ({ returning: async () => claimAllowed ? [{ id: campaign.id }] : [] }) }
    } }))
    mock.method(db, 'insert', (table: unknown) => ({ values: (rows: any[]) => {
      inserts.set(table, rows)
      return { returning: async () => rows }
    } }))
    let res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111'], simSlot: 2 } } as any, res)
    assert.equal(res.code, 200)
    assert.equal(res.body.queued, 2)
    const history = inserts.get(messages)!
    const queued = inserts.get(jobs)!
    assert.deepEqual(history.map(row => row.message), [
      'Hi Maria, Our Company has a promo for Lead One.',
      'Hi Neil, Our Company has a promo for Lead Two.',
    ])
    assert.deepEqual(queued.map(row => row.body), history.map(row => row.message))
    assert.equal(queued[0].simSlot, 2)
    assert.equal(queued[1].scheduledFor.getTime() - queued[0].scheduledFor.getTime(), 60_000)
    assert.equal(updates[0].totalRecipients, 2)

    // The merged SIM split must preserve template personalization and throttling.
    for (const sim1Count of [0, 1, 2]) {
      inserts.clear()
      updates.length = 0
      res = response()
      await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: {
        contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111'], simSlot: 2,
        simDistribution: { sim1Count, sim2Count: 2 - sim1Count },
      } } as any, res)
      assert.equal(res.code, 200)
      assert.equal(res.body.queued, 2)
      const splitJobs = inserts.get(jobs)!
      assert.deepEqual(splitJobs.map(row => row.simSlot), [0, 1].map(index => index < sim1Count ? 1 : 2))
      assert.deepEqual(splitJobs.map(row => row.body), history.map(row => row.message))
      assert.equal(splitJobs[1].scheduledFor.getTime() - splitJobs[0].scheduledFor.getTime(), 60_000)
    }

    // The send request supplies a future schedule; drafts keep no schedule until confirmation.
    const scheduledAt = new Date(Date.now() + 86_400_000)
    campaign.scheduledAt = null
    for (const throttled of [true]) {
      campaign.throttleEnabled = throttled
      inserts.clear()
      updates.length = 0
      res = response()
      await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], scheduledAt: scheduledAt.toISOString() } } as any, res)
      assert.equal(res.code, 200)
      const scheduledJobs = inserts.get(jobs)!
      assert.equal(scheduledJobs[0].scheduledFor.getTime(), scheduledAt.getTime())
      assert.equal(scheduledJobs[1].scheduledFor.getTime(), scheduledAt.getTime() + (throttled ? 60_000 : 0))
    }

    // An explicit immediate-send choice clears any legacy draft schedule.
    campaign.scheduledAt = scheduledAt
    inserts.clear()
    updates.length = 0
    const confirmedAt = Date.now()
    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], scheduledAt: null } } as any, res)
    assert.equal(res.code, 200)
    assert.ok(inserts.get(jobs)![0].scheduledFor.getTime() >= confirmedAt)
    assert.equal(updates[0].scheduledAt, null)

    // A selected time that has passed at confirmation also starts now and is not stored as a future send time.
    inserts.clear()
    updates.length = 0
    const pastConfirmedAt = Date.now()
    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: {
      contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], scheduledAt: new Date(pastConfirmedAt - 60_000).toISOString(),
    } } as any, res)
    assert.equal(res.code, 200)
    assert.ok(inserts.get(jobs)![0].scheduledFor.getTime() >= pastConfirmedAt)
    assert.equal(updates[0].scheduledAt, null)

    // Invalid send times are rejected before the campaign or message queue is changed.
    for (const invalidScheduledAt of ['invalid date', 123]) {
      inserts.clear()
      updates.length = 0
      res = response()
      await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], scheduledAt: invalidScheduledAt } } as any, res)
      assert.equal(res.code, 400)
      assert.equal(inserts.size, 0)
      assert.equal(updates.length, 0)
    }

    // Confirming an already queued campaign cannot send it a second time.
    campaign.status = 'queued'
    inserts.clear()
    updates.length = 0
    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] } } as any, res)
    assert.equal(res.code, 400)
    assert.equal(inserts.size, 0)
    assert.equal(updates.length, 0)
    campaign.status = 'draft'
    claimAllowed = false
    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] } } as any, res)
    assert.equal(res.code, 409)
    assert.equal(inserts.size, 0)
    claimAllowed = true

    companyName = ''
    inserts.clear()
    updates.length = 0
    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] } } as any, res)
    assert.equal(res.code, 400)
    assert.match(res.body.message, /company name in Settings/)
    assert.equal(inserts.size, 0)
    assert.equal(updates.length, 0)

    res = response()
    await routeSend(sendCampaign, db, mock, { userId: 'owner', params: { id: 'campaign' }, body: { contactIds: ['outside-workspace'] } } as any, res)
    assert.equal(res.code, 400)
    assert.equal(inserts.size, 0)
  } finally { mock.restoreAll() }
})

test('company settings validate, trim and preserve existing workspace preferences', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { updateWorkspace } = await import('../src/controllers/workspace.controller.js')
  let ownerId = 'owner'
  const updates: any[] = []
  const request = (companyName: unknown) => ({ userId: 'owner', params: { id: 'workspace' }, body: { settings: { companyName } } }) as any
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', name: 'Workspace', ownerId, settings: { timezone: 'Asia/Manila', companyName: 'Old Company' } }))
    mock.method(db, 'update', () => ({ set: (data: unknown) => {
      updates.push(data)
      return { where: () => ({ returning: async () => [{ id: 'workspace', ...data as object }] }) }
    } }))
    let res = response()
    await updateWorkspace(request('  New Company  '), res)
    assert.equal(res.code, 200)
    assert.deepEqual(res.body.workspace.settings, { timezone: 'Asia/Manila', companyName: 'New Company' })
    for (const value of [8, null, 'x'.repeat(256)]) {
      res = response()
      await updateWorkspace(request(value), res)
      assert.equal(res.code, 400)
    }
    ownerId = 'another-owner'
    res = response()
    await updateWorkspace(request('Not Allowed'), res)
    assert.equal(res.code, 403)
    assert.equal(updates.length, 1)
  } finally { mock.restoreAll() }
})

test('creating and editing campaign drafts does not assign a send schedule', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { createCampaign, updateCampaign } = await import('../src/controllers/campaign.controller.js')
  const { campaigns } = await import('../src/db/schema.js')
  const existing = { id: 'campaign', workspaceId: 'workspace', name: 'Reminder', message: 'Hello', status: 'draft', scheduledAt: new Date('2026-12-01T08:30:00.000Z') as Date | null }
  const writes: { table: unknown; data: any }[] = []
  const request = (body: unknown) => ({ userId: 'owner', params: { id: 'campaign' }, body }) as any
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner' }))
    mock.method(db.query.campaigns, 'findFirst', async () => existing)
    mock.method(db, 'insert', (table: unknown) => ({ values: (data: unknown) => {
      writes.push({ table, data })
      return { returning: async () => [{ id: 'campaign', ...data as object }] }
    } }))
    mock.method(db, 'update', (table: unknown) => ({ set: (data: unknown) => {
      writes.push({ table, data })
      return { where: () => ({ returning: async () => [{ ...existing, ...data as object }] }) }
    } }))
    let res = response()
    await createCampaign(request({ workspaceId: 'workspace', name: 'Reminder', message: 'Hello', scheduledAt: '2026-12-01T08:30:00.000Z' }), res)
    assert.equal(res.code, 201)
    assert.equal(res.body.campaign.status, 'draft')
    assert.equal(res.body.campaign.scheduledAt, null)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].table, campaigns)
    assert.equal((writes[0].data as any).scheduledAt, null)

    res = response()
    await updateCampaign(request({ name: 'Updated name', scheduledAt: '2026-12-01T08:30:00.000Z' }), res)
    assert.equal(res.code, 200)
    assert.equal(res.body.campaign.scheduledAt, null)
    existing.status = 'queued'
    writes.length = 0
    res = response()
    await updateCampaign(request({ name: 'Cannot change sent campaign' }), res)
    assert.equal(res.code, 400)
    assert.equal(writes.length, 0)
  } finally { mock.restoreAll() }
})
