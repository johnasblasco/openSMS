import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep, basename } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import { neonConfig } from '@neondatabase/serverless'
import { migrate } from 'drizzle-orm/neon-serverless/migrator'
import { and, eq, sql } from 'drizzle-orm'

// Run only against an explicitly supplied disposable LOCAL database. A tiny
// WebSocket-to-TCP bridge exercises the production Neon transaction driver.
test('gateway spacing with real PostgreSQL transactions', { skip: !process.env.TEST_GATEWAY_DATABASE_URL }, async t => {
  const url = new URL(process.env.TEST_GATEWAY_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname))
  assert.ok(url.pathname.endsWith('_test'), 'Use a disposable database ending in _test')
  process.env.DATABASE_URL = url.toString()
  process.env.JWT_SECRET = 'local-pacing-integration-secret'
  const bridge = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    for (const client of bridge.clients) client.terminate()
    await new Promise<void>(resolve => bridge.close(() => resolve()))
  })
  await new Promise<void>(resolve => bridge.once('listening', resolve))
  bridge.on('connection', socket => {
    const tcp = connect({ host: url.hostname, port: Number(url.port || 5432) })
    socket.on('message', data => tcp.write(data as Buffer))
    tcp.on('data', data => { if (socket.readyState === WebSocket.OPEN) socket.send(data) })
    tcp.on('error', () => socket.close())
    tcp.on('close', () => socket.close())
    socket.on('close', () => tcp.destroy())
    socket.on('error', () => tcp.destroy())
  })
  const address = bridge.address()
  assert.ok(address && typeof address !== 'string')
  neonConfig.wsProxy = () => `127.0.0.1:${address.port}`
  neonConfig.useSecureWebSocket = false
  neonConfig.pipelineConnect = false
  const { db, gatewayDb, gatewayPool } = await import('../src/db/index.js')
  // The heartbeat's device metadata update normally uses Neon HTTP. Route it
  // to the same local SQL database while exercising its actual query builder.
  mock.method(db, 'update', gatewayDb.update.bind(gatewayDb))
  t.after(() => gatewayPool.end())
  const schema = await import('../src/db/schema.js')
  const { users, workspaces, devices, simLimits, campaigns, jobs } = schema
  const { claimPacedJobs, normalizeSimGaps } = await import('../src/services/gateway-pacing.service.js')
  const { syncOutboundStatus, heartbeat, acknowledgeJobs } = await import('../src/controllers/gateway.controller.js')
  const jwt = (await import('jsonwebtoken')).default
  const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))
  const existing = await gatewayPool.query("SELECT to_regclass('public.jobs') AS table_name")
  if (!existing.rows[0].table_name) {
    await t.test('forward repair handles a newer ledger entry that skips migration 0008', async () => {
      const prefix = mkdtempSync(join(tmpdir(), 'textblast-migration-'))
      try {
        const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta/_journal.json'), 'utf8'))
        journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 8)
        mkdirSync(join(prefix, 'meta'))
        writeFileSync(join(prefix, 'meta/_journal.json'), JSON.stringify(journal))
        for (const entry of journal.entries) copyFileSync(join(migrationsFolder, `${entry.tag}.sql`), join(prefix, `${entry.tag}.sql`))
        await migrate(gatewayDb, { migrationsFolder: prefix })
        await gatewayPool.query("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('existing-newer-migration', 1794551587210)")
        const { verifyMessageSpacingSchema } = await import('../scripts/migration-checks.mjs')
        const query = async (text: string) => (await gatewayPool.query(text)).rows
        await assert.rejects(() => verifyMessageSpacingSchema(query), /jobs\.attempt_finished_at/)
        await migrate(gatewayDb, { migrationsFolder })
        await verifyMessageSpacingSchema(query)
        const applied = await gatewayPool.query('SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1')
        assert.equal(Number(applied.rows[0].created_at), JSON.parse(readFileSync(join(migrationsFolder, 'meta/_journal.json'), 'utf8')).entries.at(-1).when)
        // A second run is harmless and still validates the actual schema.
        await migrate(gatewayDb, { migrationsFolder })
        await verifyMessageSpacingSchema(query)
      } finally {
        assert.ok(resolve(prefix).startsWith(resolve(tmpdir()) + sep) && basename(prefix).startsWith('textblast-migration-'))
        rmSync(prefix, { recursive: true, force: true })
      }
    })
  } else {
    await migrate(gatewayDb, { migrationsFolder })
  }
  const response = () => {
    const res: any = { code: 200, body: null }
    res.status = (code: number) => { res.code = code; return res }
    res.json = (body: unknown) => { res.body = body; return res }
    return res
  }
  async function fixture() {
    const [user] = await gatewayDb.insert(users).values({ name: 'Local test', email: `${randomUUID()}@example.invalid`, password: 'not-a-real-password' }).returning()
    const [workspace] = await gatewayDb.insert(workspaces).values({ name: 'Local queue test', ownerId: user.id }).returning()
    const [device] = await gatewayDb.insert(devices).values({ workspaceId: workspace.id, name: 'Simulated gateway' }).returning()
    await gatewayDb.insert(simLimits).values([1, 2].map(simSlot => ({ deviceId: device.id, simSlot, present: true, dailyCap: 150, resetAt: new Date() })))
    const [campaign] = await gatewayDb.insert(campaigns).values({ workspaceId: workspace.id, name: 'Test', message: 'Test', createdBy: user.id, status: 'queued' }).returning()
    return { user, workspace, device, campaign }
  }
  async function addJob(f: Awaited<ReturnType<typeof fixture>>, slot = 1, options: Partial<typeof jobs.$inferInsert> = {}) {
    const [job] = await gatewayDb.insert(jobs).values({ workspaceId: f.workspace.id, campaignId: f.campaign.id, simSlot: slot,
      to: '+630000000000', body: 'Simulated only', scheduledFor: new Date(Date.now() - 3600000), ...options }).returning()
    return job
  }
  function request(device: typeof devices.$inferSelect, body: unknown) {
    mock.method(db.query.devices, 'findFirst', async () => device)
    return { headers: { authorization: `Bearer ${jwt.sign({ deviceId: device.id, type: 'device_access' }, process.env.JWT_SECRET!)}` }, body } as any
  }
  async function status(device: typeof devices.$inferSelect, jobId: string, state: string, eventId = randomUUID()) {
    const res = response()
    await syncOutboundStatus(request(device, { events: [{ event_id: eventId, job_id: jobId, status: state }] }), res)
    assert.equal(res.code, 200)
  }
  async function elapse(deviceId: string, campaignId: string, seconds: number) {
    await gatewayDb.execute(sql`UPDATE sim_limits SET last_sent_at = timezone('UTC', now()) - ${seconds} * interval '1 second', next_send_at = timezone('UTC', now()) - interval '1 second' WHERE device_id = ${deviceId}`)
    await gatewayDb.execute(sql`UPDATE jobs SET attempt_finished_at = timezone('UTC', now()) - ${seconds} * interval '1 second' WHERE campaign_id = ${campaignId} AND attempt_finished_at IS NOT NULL`)
  }
  try {
    await t.test('simultaneous claims serialize one campaign across two devices and SIMs', async () => {
      const f = await fixture()
      const first = await addJob(f, 1)
      await addJob(f, 2, { scheduledFor: new Date(first.scheduledFor!.getTime() + 60000) })
      const [other] = await gatewayDb.insert(devices).values({ workspaceId: f.workspace.id, name: 'Other gateway' }).returning()
      await gatewayDb.insert(simLimits).values([1,2].map(simSlot => ({ deviceId: other.id, simSlot, present: true })))
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => claimPacedJobs(i % 2 ? f.device : other, 3, 5)))
      assert.equal(results.flat().length, 1)
      assert.equal(results.flat()[0].id, first.id)
      const assigned = results.flat()[0].deviceId === f.device.id ? f.device : other
      await status(assigned, first.id, 'sent')
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      await elapse(assigned.id, f.campaign.id, 61)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
    })
    await t.test('one physical SIM is shared across campaigns and replies; replies have priority', async () => {
      const f = await fixture()
      await addJob(f)
      const reply = await addJob(f, 1, { kind: 'reply', campaignId: null })
      const claims = await Promise.all([claimPacedJobs(f.device, 3, 5), claimPacedJobs(f.device, 3, 5)])
      assert.deepEqual(claims.flat().map(job => job.id), [reply.id])
      await status(f.device, reply.id, 'failed')
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      await elapse(f.device.id, f.campaign.id, 46)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
    })
    await t.test('completed failures trigger recurring rest, with no catch-up burst', async () => {
      const f = await fixture()
      await gatewayDb.update(campaigns).set({ restAfterContacts: 2, restDuration: 1200 }).where(eq(campaigns.id, f.campaign.id))
      for (let i=0; i<3; i++) await addJob(f, i % 2 + 1, { scheduledFor: new Date(Date.now() - 3600000 + i * 60000) })
      let [job] = await claimPacedJobs(f.device, 3, 5)
      await status(f.device, job.id, 'sent')
      await elapse(f.device.id, f.campaign.id, 61)
      ;[job] = await claimPacedJobs(f.device, 3, 5)
      await status(f.device, job.id, 'failed')
      await elapse(f.device.id, f.campaign.id, 1199)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      await elapse(f.device.id, f.campaign.id, 1201)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
    })
    await t.test('duplicate and delayed status reports do not change counters or cooldown', async () => {
      const f = await fixture()
      const [job] = await (async () => { await addJob(f); return claimPacedJobs(f.device, 3, 5) })()
      const eventId = randomUUID()
      await Promise.all([status(f.device, job.id, 'sent', eventId), status(f.device, job.id, 'sent', eventId)])
      const before = await gatewayDb.query.simLimits.findFirst({ where: eq(simLimits.deviceId, f.device.id), orderBy: simLimits.simSlot })
      const finished = await gatewayDb.query.jobs.findFirst({ where: eq(jobs.id, job.id) })
      await status(f.device, job.id, 'sent')
      await status(f.device, job.id, 'delivered')
      await status(f.device, job.id, 'failed')
      await status(f.device, job.id, 'sending')
      const after = await gatewayDb.query.simLimits.findFirst({ where: eq(simLimits.id, before!.id) })
      const updated = await gatewayDb.query.jobs.findFirst({ where: eq(jobs.id, job.id) })
      const campaign = await gatewayDb.query.campaigns.findFirst({ where: eq(campaigns.id, f.campaign.id) })
      assert.equal(after!.sentToday, 1)
      assert.equal(after!.nextSendAt!.getTime(), before!.nextSendAt!.getTime())
      assert.equal(updated!.attemptFinishedAt!.getTime(), finished!.attemptFinishedAt!.getTime())
      assert.equal(campaign!.sentCount, 1)
      assert.equal(campaign!.deliveredCount, 1)
      assert.equal(campaign!.failedCount, 0)
      assert.equal(updated!.status, 'delivered')
      const ack = response()
      await acknowledgeJobs(request(f.device, { job_ids: [job.id] }), ack)
      assert.deepEqual(ack.body.accepted_job_ids, [])
    })
    await t.test('daily SIM cap does not block jobs and heartbeat cannot erase server spacing', async () => {
      const f = await fixture()
      await gatewayDb.update(simLimits).set({ dailyCap: 1, minGapS: 90, maxGapS: 120 }).where(eq(simLimits.deviceId, f.device.id))
      const first = await addJob(f)
      await addJob(f, 1, { scheduledFor: new Date(first.scheduledFor!.getTime() + 60000) })
      const [job] = await claimPacedJobs(f.device, 3, 5)
      await status(f.device, job.id, 'sent')
      await elapse(f.device.id, f.campaign.id, 3600)
      const res = response()
      await heartbeat(request(f.device, { sims: [{ slot: 1, min_gap_s: 15, max_gap_s: 20, sent_today: 0 }] }), res)
      assert.equal(res.code, 200)
      assert.equal(res.body.sim_limits.find((limit: any) => limit.slot === 1).min_gap_s, 90)
      assert.equal(res.body.sim_limits.find((limit: any) => limit.slot === 1).sent_today, 1)
      assert.equal(res.body.sim_limits.find((limit: any) => limit.slot === 1).daily_cap, 2147483647)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
      assert.deepEqual(normalizeSimGaps(45, 90, 15, 20), { minGapS: 45, maxGapS: 90 })
    })
    await t.test('three distinct failures pause the SIM, duplicates and heartbeats cannot unpause it', async () => {
      const f = await fixture()
      for (let i=0; i<4; i++) await addJob(f, 1, { scheduledFor: new Date(Date.now() - 3600000 + i * 60000) })
      for (let i=0; i<3; i++) {
        const [job] = await claimPacedJobs(f.device, 3, 5)
        assert.ok(job)
        await status(f.device, job.id, 'failed')
        await status(f.device, job.id, 'failed')
        const intermediate = response()
        await heartbeat(request(f.device, { sims: [{ slot: 1, paused: false }] }), intermediate)
        await elapse(f.device.id, f.campaign.id, 61)
      }
      const res = response()
      await heartbeat(request(f.device, { sims: [{ slot: 1, paused: false }] }), res)
      assert.equal(res.body.sim_limits.find((limit: any) => limit.slot === 1).paused, true)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      await heartbeat(request(f.device, { sims: [{ slot: 1, paused: true }] }), response())
      const resumed = response()
      await heartbeat(request(f.device, { sims: [{ slot: 1, paused: false }] }), resumed)
      assert.equal(resumed.body.sim_limits.find((limit: any) => limit.slot === 1).paused, false)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
    })
    await t.test('stricter SIM spacing and previous campaign cooldown apply to replies', async () => {
      const f = await fixture()
      await gatewayDb.update(simLimits).set({ minGapS: 120 }).where(eq(simLimits.deviceId, f.device.id))
      await addJob(f)
      const [first] = await claimPacedJobs(f.device, 3, 0)
      await status(f.device, first.id, 'sent')
      await addJob(f, 1, { kind: 'reply', campaignId: null })
      await elapse(f.device.id, f.campaign.id, 119)
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      await elapse(f.device.id, f.campaign.id, 121)
      assert.equal((await claimPacedJobs(f.device, 3, 5))[0].kind, 'reply')
    })
    await t.test('a configured five-second reply gap shortens consecutive one-to-one sends', async () => {
      const previous = process.env.OPENSMS_REPLY_GAP_SECONDS
      process.env.OPENSMS_REPLY_GAP_SECONDS = '5'
      try {
        const f = await fixture()
        await addJob(f, 1, { kind: 'reply', campaignId: null })
        const [first] = await claimPacedJobs(f.device, 0, 5)
        await status(f.device, first.id, 'sent')
        const limit = await gatewayDb.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId, f.device.id), eq(simLimits.simSlot, 1)) })
        const finished = await gatewayDb.query.jobs.findFirst({ where: eq(jobs.id, first.id) })
        assert.equal(limit!.nextSendAt!.getTime() - finished!.attemptFinishedAt!.getTime(), 5000)
        await addJob(f, 1, { kind: 'reply', campaignId: null })
        await elapse(f.device.id, f.campaign.id, 4)
        assert.equal((await claimPacedJobs(f.device, 0, 5)).length, 0)
        await elapse(f.device.id, f.campaign.id, 6)
        assert.equal((await claimPacedJobs(f.device, 0, 5)).length, 1)
      } finally {
        if (previous === undefined) delete process.env.OPENSMS_REPLY_GAP_SECONDS
        else process.env.OPENSMS_REPLY_GAP_SECONDS = previous
      }
    })
    await t.test('configured 10-second campaign gap overrides SIM defaults, including failures and rests', async () => {
      const f = await fixture()
      await gatewayDb.update(campaigns).set({ throttleCount: 50, throttleInterval: 600, suggestedGapSeconds: 10, restAfterContacts: 2, restDuration: 60 }).where(eq(campaigns.id, f.campaign.id))
      for (let i=0; i<3; i++) await addJob(f, i % 2 + 1, { scheduledFor: new Date(Date.now() - 3600000 + i * 1000) })
      const [first] = await claimPacedJobs(f.device, 100, 100)
      await status(f.device, first.id, 'sent')
      const limit = await gatewayDb.query.simLimits.findFirst({ where: eq(simLimits.deviceId, f.device.id), orderBy: simLimits.simSlot })
      const finished = await gatewayDb.query.jobs.findFirst({ where: eq(jobs.id, first.id) })
      assert.equal(limit!.nextSendAt!.getTime() - finished!.attemptFinishedAt!.getTime(), 10000)
      await elapse(f.device.id, f.campaign.id, 9)
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 0)
      await elapse(f.device.id, f.campaign.id, 11)
      const [second] = await claimPacedJobs(f.device, 100, 100)
      assert.ok(second)
      await status(f.device, second.id, 'failed')
      await elapse(f.device.id, f.campaign.id, 59)
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 0)
      await elapse(f.device.id, f.campaign.id, 61)
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 1)
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 0)
    })
    await t.test('campaigns ignore legacy SIM cooldowns but wait for their configured gap and group interval', async () => {
      const f = await fixture()
      await gatewayDb.update(campaigns).set({ throttleCount: 2, throttleInterval: 60, suggestedGapSeconds: 10,
        restAfterContacts: 10, restDuration: 300 }).where(eq(campaigns.id, f.campaign.id))
      for (let i = 0; i < 3; i++) await addJob(f, 1, { scheduledFor: new Date(Date.now() - 3600000 + i * 1000) })
      const [first] = await claimPacedJobs(f.device, 3, 0)
      await status(f.device, first.id, 'sent')
      await elapse(f.device.id, f.campaign.id, 9)
      await gatewayDb.update(simLimits).set({ minGapS: 120, nextSendAt: new Date(Date.now() + 120000) })
        .where(eq(simLimits.deviceId, f.device.id))
      assert.equal((await claimPacedJobs(f.device, 3, 0)).length, 0)
      await elapse(f.device.id, f.campaign.id, 11)
      await gatewayDb.update(simLimits).set({ nextSendAt: new Date(Date.now() + 120000) }).where(eq(simLimits.deviceId, f.device.id))
      const [second] = await claimPacedJobs(f.device, 3, 0)
      assert.ok(second, 'legacy 120-second cooldown must not override the 10-second campaign gap')
      await status(f.device, second.id, 'sent')
      await elapse(f.device.id, f.campaign.id, 49)
      assert.equal((await claimPacedJobs(f.device, 3, 0)).length, 0)
      await elapse(f.device.id, f.campaign.id, 51)
      assert.equal((await claimPacedJobs(f.device, 3, 0)).length, 1)
    })
    await t.test('legacy batch schedules with identical timestamps cannot burst', async () => {
      const f = await fixture()
      await gatewayDb.update(campaigns).set({ throttleEnabled: false, throttleCount: 10 }).where(eq(campaigns.id, f.campaign.id))
      const scheduledFor = new Date(Date.now() - 3600000)
      for (let i=0; i<4; i++) await addJob(f, i % 2 + 1, { scheduledFor })
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 1)
      assert.equal((await claimPacedJobs(f.device, 100, 100)).length, 0)
    })
    await t.test('unresolved expired claims are quarantined, never requeued or acknowledged late', async () => {
      const f = await fixture()
      await addJob(f)
      const [first] = await claimPacedJobs(f.device, 3, 5)
      await gatewayDb.update(jobs).set({ claimedAt: new Date(Date.now() - 6 * 60000) }).where(eq(jobs.id, first.id))
      mock.method(db.query.jobs, 'findMany', gatewayDb.query.jobs.findMany.bind(gatewayDb.query.jobs))
      const { retractStaleClaims } = await import('../src/services/job-queue.service.js')
      await retractStaleClaims()
      const expired = await gatewayDb.query.jobs.findFirst({ where: eq(jobs.id, first.id) })
      assert.equal(expired!.status, 'unknown')
      assert.ok(expired!.attemptFinishedAt)
      const res = response()
      await acknowledgeJobs(request(f.device, { job_ids: [first.id] }), res)
      assert.deepEqual(res.body.accepted_job_ids, [])
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
    })
    await t.test('daily counter rollover does not clear a pause or cooldown', async () => {
      const f = await fixture()
      await addJob(f, 1, { kind: 'reply', campaignId: null })
      await gatewayDb.update(simLimits).set({ sentToday: 150, resetAt: new Date(Date.now() - 2 * 86400000),
        nextSendAt: new Date(Date.now() + 60000) }).where(eq(simLimits.deviceId, f.device.id))
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 0)
      const limits = await gatewayDb.query.simLimits.findMany({ where: eq(simLimits.deviceId, f.device.id) })
      assert.ok(limits.every(limit => limit.sentToday === 0))
      await gatewayDb.update(simLimits).set({ nextSendAt: null }).where(eq(simLimits.deviceId, f.device.id))
      assert.equal((await claimPacedJobs(f.device, 3, 5)).length, 1)
    })
  } finally {
    mock.restoreAll()
  }
})
