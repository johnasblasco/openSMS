import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { PgDialect } from 'drizzle-orm/pg-core'

process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { db } = await import('../src/db/index.js')
const { updateCurrentUser, changePassword: legacyChangePassword } = await import('../src/controllers/user.controller.js')
const { changePassword } = await import('../src/controllers/password.controller.js')
const response = () => {
  const res: any = { code: 200, body: null }
  res.status = (code: number) => { res.code = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  return res
}

test('profile edits reject invalid names and emails before accessing the database', async () => {
  try {
    const lookup = mock.method(db.query.users, 'findFirst', async () => { throw new Error('No lookup expected') })
    const update = mock.method(db, 'update', () => { throw new Error('No write expected') })
    for (const body of [undefined, {}, { name: '' }, { name: '   ' }, { name: 'a'.repeat(256) }, { email: 'bad' }, { email: null }, { name: 42 }, { role: 'super_admin' }]) {
      const res = response()
      await updateCurrentUser({ userId: 'signed-in-user', body } as any, res)
      assert.equal(res.code, 400)
    }
    const res = response()
    await updateCurrentUser({ body: { name: 'Name' } } as any, res)
    assert.equal(res.code, 401)
    assert.equal(lookup.mock.callCount(), 0)
    assert.equal(update.mock.callCount(), 0)
  } finally { mock.restoreAll() }
})

test('profile edits trim values, update only the signed-in user, and cannot change role or expose password', async () => {
  let written: any
  let condition: any
  let returnedColumns: any
  try {
    mock.method(db.query.users, 'findFirst', async () => undefined)
    mock.method(db, 'update', () => ({ set: (data: any) => {
      written = data
      return { where: (where: any) => {
        condition = where
        return { returning: async (columns: any) => {
          returnedColumns = columns
          return [{ id: 'signed-in-user', name: data.name, email: data.email, role: 'user' }]
        } }
      } }
    } }))
    const res = response()
    await updateCurrentUser({ userId: 'signed-in-user', body: { id: 'another-user', name: '  Maria Clara de la Cruz  ', email: '  maria@example.com  ', role: 'super_admin', password: 'unexpected' } } as any, res)
    assert.equal(res.code, 200)
    assert.equal(res.body.name, 'Maria Clara de la Cruz')
    assert.equal(res.body.email, 'maria@example.com')
    assert.equal(written.role, undefined)
    assert.equal(written.password, undefined)
    assert.equal(returnedColumns.password, undefined)
    assert.equal(res.body.password, undefined)
    assert.deepEqual(new PgDialect().sqlToQuery(condition).params, ['signed-in-user'])
  } finally { mock.restoreAll() }
})

test('email conflicts leave the saved profile unchanged and return a useful form error', async () => {
  try {
    mock.method(db.query.users, 'findFirst', async () => ({ id: 'another-user' }))
    const update = mock.method(db, 'update', () => { throw new Error('No write expected') })
    const res = response()
    await updateCurrentUser({ userId: 'signed-in-user', body: { email: 'taken@example.com' } } as any, res)
    assert.equal(res.code, 400)
    assert.match(res.body.message, /Email already in use/)
    assert.equal(update.mock.callCount(), 0)
  } finally { mock.restoreAll() }
})

test('both password URLs use the same current-password verification and safe validation', () => {
  assert.equal(legacyChangePassword, changePassword)
})
