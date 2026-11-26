import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { getContactNameParts, getContactNameUpdate } from '../src/utils/contactNames.js'
import { renderMessage } from '../src/utils/messagePlaceholders.js'

const parts = { firstName: 'Maria Clara', middleName: 'Santos', lastName: 'de la Cruz' }

test('explicit name parts preserve compound given names and surnames in every placeholder', () => {
  const contact = { name: 'An old display name', ...parts, company: null }
  assert.deepEqual(getContactNameParts(contact), { ...parts, fullName: 'Maria Clara Santos de la Cruz' })
  assert.equal(renderMessage('{{lead.first_name}}|{{lead.middle_name}}|{{lead.last_name}}|{{lead.name}}|{{first_name}}|{{middle_name}}|{{last_name}}|[Name]', contact, ''),
    'Maria Clara|Santos|de la Cruz|Maria Clara Santos de la Cruz|Maria Clara|Santos|de la Cruz|Maria Clara Santos de la Cruz')
  assert.equal(renderMessage('{{lead.middle_name}}|{{lead.name}}', { firstName: 'Maria Clara', middleName: '', lastName: 'de la Cruz', company: null }, ''), '|Maria Clara de la Cruz')
})

test('old full names remain intact, and no middle name is guessed', () => {
  assert.equal(getContactNameParts({ name: 'Maria Clara Santos de la Cruz' }).fullName, 'Maria Clara Santos de la Cruz')
  assert.equal(getContactNameParts({ name: 'Maria Clara Santos de la Cruz' }).middleName, '')
  assert.equal(getContactNameParts({ name: 'Maria Clara Santos de la Cruz' }).firstName, '')
  assert.equal(getContactNameParts({ name: 'Maria Clara Santos de la Cruz' }).lastName, '')
  assert.deepEqual(getContactNameUpdate({ email: 'new@example.test' }, { name: 'Neil' }), {})
  assert.throws(() => getContactNameUpdate({ middleName: 'Santos' }, { name: 'Maria Clara Santos de la Cruz' }))
})

test('create, partial name updates, and clearing name parts keep the display name consistent', () => {
  assert.deepEqual(getContactNameUpdate({ firstName: '  Maria Clara  ', middleName: ' Santos ', lastName: ' de la Cruz ' }), { ...parts, name: 'Maria Clara Santos de la Cruz' })
  assert.deepEqual(getContactNameUpdate({ middleName: '' }, parts), { ...parts, middleName: '', name: 'Maria Clara de la Cruz' })
  assert.deepEqual(getContactNameUpdate({ firstName: '', middleName: '', lastName: '' }, { ...parts, name: 'Old display' }), { firstName: '', middleName: '', lastName: '', name: null })
  assert.equal(getContactNameParts({ name: 'Old display', firstName: '', middleName: '', lastName: '' }).fullName, '')
  assert.deepEqual(getContactNameUpdate({ name: 'Older API Client' }, parts), { name: 'Older API Client', firstName: null, middleName: null, lastName: null })
  assert.deepEqual(getContactNameUpdate({ name: 'Maria Clara Santos de la Cruz' }, parts), { name: 'Maria Clara Santos de la Cruz' })
  for (const invalid of [{ firstName: 42 }, { middleName: 'x'.repeat(256) }, { firstName: 'a'.repeat(200), lastName: 'b'.repeat(200) }]) {
    assert.throws(() => getContactNameUpdate(invalid))
  }
})

test('contact create, edit, and bulk import persist name parts and retain legacy names on unrelated edits', async () => {
  process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
  const { db } = await import('../src/db/index.js')
  const { createContact, updateContact, importContacts } = await import('../src/controllers/contact.controller.js')
  let existing: any = undefined
  const writes: any[] = []
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  const request = (body: unknown) => ({ userId: 'owner', params: { id: 'contact' }, body }) as any
  try {
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', ownerId: 'owner' }))
    mock.method(db.query.contacts, 'findFirst', async () => existing)
    mock.method(db, 'insert', () => ({ values: (data: any) => {
      writes.push(data)
      return { returning: async () => [{ id: 'contact', ...data }] }
    } }))
    mock.method(db, 'update', () => ({ set: (data: any) => {
      writes.push(data)
      return { where: () => ({ returning: async () => [{ ...existing, ...data }] }) }
    } }))

    let res = response()
    await createContact(request({ workspaceId: 'workspace', phoneNumber: '+639171111111', ...parts }), res)
    assert.equal(res.code, 201)
    assert.equal(res.body.contact.name, 'Maria Clara Santos de la Cruz')
    assert.equal(res.body.contact.firstName, 'Maria Clara')
    assert.equal(res.body.contact.lastName, 'de la Cruz')
    existing = res.body.contact
    res = response()
    await updateContact(request({ middleName: '' }), res)
    assert.equal(res.code, 200)
    assert.equal(res.body.contact.middleName, '')
    assert.equal(res.body.contact.name, 'Maria Clara de la Cruz')

    existing = { id: 'old', workspaceId: 'workspace', name: 'Legacy Full Name', firstName: null, middleName: null, lastName: null }
    res = response()
    await updateContact(request({ email: 'updated@example.test' }), res)
    assert.equal(res.code, 200)
    assert.equal(res.body.contact.name, 'Legacy Full Name')
    assert.equal(Object.hasOwn(writes.at(-1), 'name'), false)
    res = response()
    await updateContact(request(parts), res)
    assert.equal(res.code, 200)
    assert.equal(res.body.contact.name, 'Maria Clara Santos de la Cruz')
    const previousWrites = writes.length
    res = response()
    await updateContact(request({ firstName: 123 }), res)
    assert.equal(res.code, 400)
    assert.equal(writes.length, previousWrites)

    existing = undefined
    res = response()
    await importContacts(request({ workspaceId: 'workspace', contacts: [
      { ...parts, phoneNumber: '+639171111112' },
      { name: 'Legacy CSV Name', phoneNumber: '+639171111113' },
    ] }), res)
    assert.equal(res.body.imported, 2)
    assert.equal(res.body.failed, 0)
    assert.equal(res.body.details.imported[0].middleName, 'Santos')
    assert.equal(res.body.details.imported[1].name, 'Legacy CSV Name')
  } finally { mock.restoreAll() }
})
