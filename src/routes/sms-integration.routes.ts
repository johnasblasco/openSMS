import { createHash, randomBytes } from 'node:crypto'
import { Router } from 'express'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, gatewayDb, gatewayPool } from '../db/index.js'
import { conversations, devices, inboundMessages, jobs, workspaces, smsIntegrationKeys } from '../db/schema.js'
import { sendMessage } from '../controllers/conversation.controller.js'
import { accountLimits } from '../middleware/abuse.middleware.js'
import { authenticate, AuthRequest } from '../middleware/auth.middleware.js'
import { lockSendingWorkspace } from '../services/gateway-pacing.service.js'

const router = Router()
const routeSchema = z.object({
  workspaceId: z.string().uuid(),
  deviceId: z.string().uuid(),
  simSlot: z.union([z.literal(1), z.literal(2)]),
})
const credentials = z.record(z.string().regex(/^[a-f0-9]{64}$/), routeSchema)
const outbound = z.object({
  to: z.string().regex(/^\+[1-9][0-9]{6,14}$/),
  message: z.string().trim().min(1).max(5000),
  requestId: z.string().uuid(),
}).strict()

router.get('/', (_req, res) => res.json({
  register: '/api/auth/register', login: '/api/auth/login', workspaces: '/api/workspaces',
  pair: '/api/devices/pairing/generate', keys: '/api/v1/sms/keys',
  messages: '/api/v1/sms/messages', inbox: '/api/v1/sms/inbox',
}))

router.post('/keys', authenticate, async (req: AuthRequest, res, next) => {
  const input = routeSchema.strict().safeParse(req.body)
  if (!input.success) return res.status(400).json({ message: 'Supply workspaceId, deviceId and simSlot.' })
  try {
    const route = input.data
    const [device] = await db.select({ id: devices.id }).from(devices)
      .innerJoin(workspaces, eq(devices.workspaceId, workspaces.id))
      .where(and(eq(devices.id, route.deviceId), eq(workspaces.id, route.workspaceId),
        eq(workspaces.ownerId, req.userId!), isNull(devices.removedAt)))
    if (!device) return res.sendStatus(404)
    const key = randomBytes(32).toString('base64url')
    const digest = createHash('sha256').update(key).digest('hex')
    const [record] = await db.insert(smsIntegrationKeys).values({ ...route, ownerId: req.userId!, digest })
      .returning({ id: smsIntegrationKeys.id })
    res.set('Cache-Control', 'no-store').status(201).json({ id: record.id, key })
  } catch (error) { next(error) }
})

router.delete('/keys/:id', authenticate, async (req: AuthRequest, res, next) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.sendStatus(400)
  try {
    const removed = await db.delete(smsIntegrationKeys).where(and(eq(smsIntegrationKeys.id, req.params.id),
      eq(smsIntegrationKeys.ownerId, req.userId!))).returning({ id: smsIntegrationKeys.id })
    res.sendStatus(removed.length ? 204 : 404)
  } catch (error) { next(error) }
})

router.use(async (req: AuthRequest, res, next) => {
  try {
    const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1]
    const routes = credentials.parse(JSON.parse(process.env.OPENSMS_INTEGRATIONS || '{}'))
    if (!token) return res.sendStatus(401)
    const digest = createHash('sha256').update(token).digest('hex')
    const stored = routes[digest] ? undefined : await db.query.smsIntegrationKeys.findFirst({
      where: eq(smsIntegrationKeys.digest, digest),
    })
    const route = stored || routes[digest]
    if (!route) return res.sendStatus(401)
    const [binding] = await db.select({ owner: workspaces.ownerId }).from(devices)
      .innerJoin(workspaces, eq(workspaces.id, devices.workspaceId))
      .where(and(eq(devices.workspaceId, route.workspaceId), eq(devices.id, route.deviceId), isNull(devices.removedAt)))
    if (!binding || (stored && binding.owner !== stored.ownerId)) return res.sendStatus(403)
    req.userId = binding.owner
    res.locals.dental = token.startsWith('dental_')
    res.locals.smsRoute = route
    return accountLimits(req, res, next)
  } catch (error) { next(error) }
})

router.post('/messages', async (req: AuthRequest, res, next) => {
  const parsed = outbound.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: 'Supply to in international format, message and a UUID requestId.' })
  const { workspaceId, deviceId, simSlot } = routeSchema.parse(res.locals.smsRoute)
  const { to, message, requestId } = parsed.data
  try {
    const id = await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspaceId)
      const existing = await tx.query.conversations.findFirst({ where: and(eq(conversations.workspaceId, workspaceId), eq(conversations.phoneNumber, to)) })
      if (existing) return existing.id
      const [thread] = await tx.insert(conversations).values({ workspaceId, phoneNumber: to, isRead: true }).returning({ id: conversations.id })
      return thread.id
    })
    req.params.id = id
    req.body = { message, requestId, deviceId, simSlot }
    return sendMessage(req, res)
  } catch (error) { next(error) }
})

router.get('/messages/:id', async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.sendStatus(400)
  const route = routeSchema.parse(res.locals.smsRoute)
  try {
    const result = await db.query.jobs.findFirst({ where: and(eq(jobs.id, req.params.id),
      eq(jobs.workspaceId, route.workspaceId), eq(jobs.assignedDeviceId, route.deviceId), eq(jobs.simSlot, route.simSlot)),
      columns: { id: true, status: true, to: true } })
    return result ? res.json(result) : res.sendStatus(404)
  } catch (error) { next(error) }
})

router.get('/inbox', async (req, res, next) => {
  const route = routeSchema.parse(res.locals.smsRoute)
  const limit = Number(req.query.limit || 50)
  try {
    const line = res.locals.smsRoute.id && (await gatewayPool.query(
      'SELECT id,missing_slot FROM dental_lines WHERE key_id=$1 AND revoked_at IS NULL',[res.locals.smsRoute.id])).rows[0]
    if (res.locals.dental && !line) return res.sendStatus(401)
    if (line) {
      const cursor = req.query.cursor
      let position = '0'
      if (cursor !== undefined) {
        if (typeof cursor !== 'string' || cursor.length > 128) return res.sendStatus(400)
        const [id,pos,...rest] = Buffer.from(cursor,'base64url').toString().split('/')
        if (id !== line.id || rest.length || !/^[0-9]{1,18}$/.test(pos)) return res.sendStatus(400)
        position = pos
      }
      const {rows} = await gatewayPool.query(
        'SELECT f.position,m.id,m.from_number,m.body,m.received_at AS "receivedAt",m.sim_slot AS "simSlot" FROM dental_inbox f JOIN inbound_messages m ON m.id=f.message_id WHERE f.line_id=$1 AND f.position>$2 ORDER BY f.position LIMIT $3',
        [line.id,position,limit+1])
      const page=rows.slice(0,limit)
      const messages=page.map(({position,from_number,...m})=>{
        const number=String(from_number).replace(/[ ()-]/g,'')
        const fromNumber=/^09[0-9]{9}$/.test(number)?'+63'+number.slice(1):/^639[0-9]{9}$/.test(number)?'+'+number:number
        return {...m,fromNumber}
      })
      return res.json({messages,hasMore:rows.length>limit,nextCursor:Buffer.from(line.id+'/'+(page.at(-1)?.position ?? position)).toString('base64url'),
        syncIssue:line.missing_slot?'missing_sim_slot':null})
    }
    const messages = await db.query.inboundMessages.findMany({ where: and(eq(inboundMessages.workspaceId, route.workspaceId),
      eq(inboundMessages.deviceId, route.deviceId), eq(inboundMessages.simSlot, route.simSlot)),
      columns: { id: true, fromNumber: true, body: true, receivedAt: true },
      orderBy: [desc(inboundMessages.serverTime), desc(inboundMessages.id)], limit, offset: (Number(req.query.page || 1) - 1) * limit })
    res.json({ messages })
  } catch (error) { next(error) }
})

export default router
