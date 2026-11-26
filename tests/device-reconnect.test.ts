import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { db } = await import('../src/db/index.js')
const { devices, deviceTokens } = await import('../src/db/schema.js')
const { exchangePairingCode } = await import('../src/controllers/gateway.controller.js')

test('the Android v1 exchange reuses the matching workspace device at the device limit', async () => {
  const identity = 'a'.repeat(64)
  const existing = { id: 'phone', workspaceId: 'workspace', installId: identity }
  const inserts: unknown[] = []
  const updates: any[] = []
  try {
    mock.method(db.query.pairingCodes, 'findFirst', async () => ({ id: 'code', workspaceId: 'workspace', expiresAt: new Date(Date.now()+60000) }) as any)
    mock.method(db.query.workspaces, 'findFirst', async () => ({ id: 'workspace', name: 'Office' }) as any)
    mock.method(db.query.devices, 'findFirst', async () => existing as any)
    mock.method(db.query.devices, 'findMany', async () => [existing] as any)
    mock.method(db.query.subscriptions, 'findFirst', async () => ({ plan: { maxDevices: 1 } }) as any)
    mock.method(db.query.simLimits, 'findMany', async () => [{ simSlot: 1 }] as any)
    mock.method(db, 'update', ((table: unknown) => ({ set: (data: any) => {
      if (table === devices) updates.push(data)
      return { where: () => ({ returning: async () => [existing] }) }
    } })) as any)
    mock.method(db, 'insert', ((table: unknown) => ({ values: () => { inserts.push(table); return Promise.resolve([]) } })) as any)
    const res: any = { code: 200, status(n: number) { this.code=n; return this }, json(body: any) { this.body=body; return this } }
    await exchangePairingCode({ headers: {}, body: { pairing_code: 'valid', device: { model: 'Phone', os_version: '16', install_id: identity } } } as any, res)
    assert.equal(res.code, 200)
    assert.equal(res.body.device_id, 'phone')
    assert.equal(updates[0].installId, identity)
    assert.ok(!inserts.includes(devices))
    assert.ok(inserts.includes(deviceTokens))
  } finally { mock.restoreAll() }
})
