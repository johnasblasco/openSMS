import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { PgDialect } from 'drizzle-orm/pg-core'

process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { db } = await import('../src/db/index.js')
const { changePassword } = await import('../src/controllers/password.controller.js')
const { default: authRoutes } = await import('../src/routes/auth.routes.js')
const response = () => {
  const res: any = { code: 200, body: null }
  res.status = (code: number) => { res.code = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  return res
}
const request = (body: unknown, userId: string | undefined = 'signed-in-user') => ({ userId, body }) as any

test('password-change route rejects missing or invalid authentication before accessing the database', async () => {
  try {
    const lookup = mock.method(db.query.users, 'findFirst', async () => { throw new Error('Database should not be called') })
    for (const authorization of [undefined, 'Bearer invalid-token']) {
      const res = response()
      await (authRoutes as any)({ method: 'POST', url: '/change-password', headers: { authorization } }, res, () => assert.fail('Route must require authentication'))
      assert.equal(res.code, 401)
    }
    assert.equal(lookup.mock.callCount(), 0)
  } finally { mock.restoreAll() }
})

test('password validation rejects malformed, short and bcrypt-truncated new passwords before database access', async () => {
  try {
    const lookup = mock.method(db.query.users, 'findFirst', async () => { throw new Error('Database should not be called') })
    for (const body of [undefined, {}, { currentPassword: 123, newPassword: 'valid-new-password' },
      { currentPassword: '', newPassword: 'valid-new-password' },
      { currentPassword: 'old-password', newPassword: 'short' },
      { currentPassword: 'old-password', newPassword: 'a'.repeat(73) },
      { currentPassword: 'old-password', newPassword: '😀'.repeat(19) }]) {
      const res = response()
      await changePassword(request(body), res)
      assert.equal(res.code, 400)
    }
    assert.equal(lookup.mock.callCount(), 0)
  } finally { mock.restoreAll() }
})

test('wrong current passwords and unchanged passwords cannot write or return password hashes', async () => {
  const hash = await bcrypt.hash('old-password', 10)
  try {
    mock.method(db.query.users, 'findFirst', async () => ({ id: 'signed-in-user', password: hash }))
    const update = mock.method(db, 'update', () => { throw new Error('No write expected') })
    for (const [currentPassword, newPassword, message] of [
      ['wrong-password', 'new-password', /Current password is incorrect/],
      ['old-password', 'old-password', /different/],
    ] as const) {
      const res = response()
      await changePassword(request({ currentPassword, newPassword }), res)
      assert.equal(res.code, 400) // Must not trigger the client's expired-session redirect.
      assert.match(res.body.message, message)
      assert.doesNotMatch(JSON.stringify(res.body), /\$2[aby]\$/)
    }
    assert.equal(update.mock.callCount(), 0)
  } finally { mock.restoreAll() }
})

test('successful change hashes the exact new password and updates only the authenticated user with a concurrency guard', async () => {
  const oldHash = await bcrypt.hash('old-password', 10)
  const newPassword = '  new password with spaces  '
  let written: any
  let condition: any
  let lookupCondition: any
  try {
    mock.method(db.query.users, 'findFirst', async (query: any) => { lookupCondition = query.where; return { id: 'signed-in-user', password: oldHash } })
    mock.method(db, 'update', () => ({ set: (data: any) => {
      written = data
      return { where: (where: any) => {
        condition = where
        return { returning: async () => [{ id: 'signed-in-user' }] }
      } }
    } }))
    const res = response()
    await changePassword(request({ currentPassword: 'old-password', newPassword, userId: 'another-user' }), res)
    assert.equal(res.code, 200)
    assert.deepEqual(res.body, { message: 'Password changed successfully.' })
    assert.notEqual(written.password, newPassword)
    assert.equal(await bcrypt.compare(newPassword, written.password), true)
    assert.equal(await bcrypt.compare('old-password', written.password), false)
    assert.equal(await bcrypt.compare(newPassword.trim(), written.password), false)
    assert.ok(written.updatedAt instanceof Date)
    const dialect = new PgDialect()
    assert.deepEqual(dialect.sqlToQuery(lookupCondition).params, ['signed-in-user'])
    assert.deepEqual(dialect.sqlToQuery(condition).params, ['signed-in-user', oldHash])
  } finally { mock.restoreAll() }
})

test('concurrent changes and database failures return safe errors rather than false success', async () => {
  const password = await bcrypt.hash('old-password', 10)
  try {
    mock.method(db.query.users, 'findFirst', async () => ({ id: 'signed-in-user', password }))
    mock.method(db, 'update', () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }))
    const res = response()
    await changePassword(request({ currentPassword: 'old-password', newPassword: 'new-password' }), res)
    assert.equal(res.code, 409)
    mock.method(db.query.users, 'findFirst', async () => { throw new Error('Private database information') })
    const failed = response()
    await changePassword(request({ currentPassword: 'old-password', newPassword: 'new-password' }), failed)
    assert.equal(failed.code, 500)
    assert.doesNotMatch(JSON.stringify(failed.body), /Private database information/)
  } finally { mock.restoreAll() }
})
