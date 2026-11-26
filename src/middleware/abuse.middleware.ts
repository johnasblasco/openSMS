import { Request, Response, NextFunction } from 'express'
import { reserve, digest, LimitError, Rule } from '../services/abuse-store.js'
import { AuthRequest } from './auth.middleware.js'
export function rejectLimit(res: Response, error: unknown) {
  if (error instanceof LimitError) return res.set('Retry-After', String(error.retryAfter)).status(429).json({ message: error.message, retryAfter: error.retryAfter })
  return res.status(503).json({ message: 'Usage protection is temporarily unavailable. Please try again later.' })
}
const rule = (key: string, limit: number, seconds: number): Rule => ({ key, limit, seconds })
export function accountPolicy(method: string, path: string) {
  path = path.toLowerCase().replace(/\/+$/, '')
  if (/change-password|\/me\/password$/.test(path)) return { name: 'password', limit: 5, seconds: 900 }
  if (/\/pairing\/generate$|\/generate-enrollment$|\/sim-test$/.test(path)) return { name: 'pairing-create', limit: 5, seconds: 600 }
  if (/\/campaigns\/[^/]+\/(send|reassign-pending)$/.test(path)) return { name: 'campaign-send', limit: 5, seconds: 60 }
  if (/\/conversations\/[^/]+\/send$/.test(path)) return { name: 'reply', limit: 30, seconds: 60 }
  if (/\/import$|\/bulk(?:\/|$)/.test(path)) return { name: 'bulk', limit: 5, seconds: 600, lease: true }
  if (/\/export$|\/invoice$/.test(path)) return { name: 'export', limit: 5, seconds: 600 }
  if (method !== 'GET' && /\/billing\/|\/subscriptions\//.test(path)) return { name: 'billing', limit: 5, seconds: 600 }
  if (method !== 'GET' && /\/invite$/.test(path)) return { name: 'invite', limit: 5, seconds: 3600 }
  return { name: method === 'GET' ? 'read' : 'write', limit: method === 'GET' ? 300 : 60, seconds: 60 }
}
export async function accountLimits(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const policy = accountPolicy(req.method, req.originalUrl.split('?')[0])
    const key = `account:${req.userId}:${policy.name}`
    const release = await reserve([rule(key, policy.limit, policy.seconds)], policy.lease ? `${key}:running` : undefined, 600)
    res.once('finish', () => { void release().catch(() => {}) })
    next()
  } catch (error) { rejectLimit(res, error) }
}
export async function publicLimits(req: Request, res: Response, next: NextFunction) {
  const trust = req.app.get('trust proxy fn') as ((address: string, index: number) => boolean) | undefined
  if (req.headers['x-forwarded-for'] && !trust?.(req.socket.remoteAddress || '', 0))
    return res.status(503).json({ message: 'Proxy configuration is unavailable. Please try again later.' })
  const path = req.path.toLowerCase().replace(/\/+$/, '')
  const ip = digest(req.ip || req.socket.remoteAddress || 'unknown')
  let rules: Rule[] = []
  if (path === '/auth/login' && req.method === 'POST') {
    const email = digest(String(req.body?.email ?? '').trim().toLowerCase().slice(0, 320))
    rules = [rule(`login-ip:${ip}`,30,900), rule(`login-pair:${ip}:${email}`,5,900),rule(`login-account:${email}`,30,900)]
  } else if (path === '/auth/register' && req.method === 'POST') rules = [rule(`register:${ip}`,5,3600)]
  else if (/\/(exchange|enroll)$/.test(path)) rules = [rule(`exchange:${ip}`,10,600)]
  else if (/\/token\/refresh$/.test(path)) rules = [rule(`refresh-ip:${ip}`,120,60),rule(`refresh-token:${digest(String(req.body?.refreshToken ?? req.body?.refresh_token ?? '').slice(0,4096))}`,10,60)]
  else if (/^\/subscriptions\/plans/.test(path) && req.method === 'GET') rules = [rule(`plans:${ip}`,60,60)]
  try {
    const reservation = await reserve([rule(`traffic:${ip}`,3000,60), ...rules])
    if (path === '/auth/login') res.once('finish', () => {
      if (res.statusCode < 400) void reservation.refund(rules.filter(r => !r.key.startsWith('login-ip:')).map(r => r.key)).catch(() => {})
    })
    next()
  } catch (error) { rejectLimit(res,error) }
}
export async function deviceLimits(req: Request, res: Response, next: NextFunction) {
  const route = req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '').split('/').pop() || 'device'
  const limit = route === 'heartbeat' ? 12 : route === 'claim' ? 120 : 300
  try { await reserve([rule(`device:${req.deviceId}:${route}`,limit,60)]); next() } catch(error) { rejectLimit(res,error) }
}
export function requestBounds(req: Request, res: Response, next: NextFunction) {
  for (const name of ['page','limit','batchSize']) {
    const value = req.query[name]
    if (value !== undefined && (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value)<1 || Number(value)>(name==='page'?100000:200)))
      return res.status(400).json({ message: `${name} must be an integer between 1 and ${name==='page'?100000:200}.` })
  }
  for (const [key,value] of Object.entries(req.body || {})) {
    if (Array.isArray(value) && value.length > (key==='contactIds' && /\/campaigns\//.test(req.path) ? 10000 : 1000))
      return res.status(400).json({ message: `Too many items in ${key}. Split this operation into smaller batches.` })
  }
  next()
}
