import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { Express } from 'express'
import type { CorsOptions } from 'cors'

type Resolver = (hostname: string) => Promise<{ address: string }[]>
const resolveHost: Resolver = hostname => lookup(hostname, { all: true })
export async function configureProxy(app: Express, env = process.env, resolve: Resolver = resolveHost) {
  const cidrs = (env.TRUSTED_PROXIES || '').split(',').map(s => s.trim()).filter(Boolean)
  if (cidrs.length) { app.set('trust proxy', cidrs); return () => {} }
  if (env.RENDER === 'true' && !env.TRUSTED_PROXY_HOSTS?.trim()) {
    app.set('trust proxy', 1)
    return () => {}
  }
  const hosts = (env.TRUSTED_PROXY_HOSTS ?? env.DEFAULT_COOLIFY_PROXY_HOST ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!hosts.length) { app.set('trust proxy', false); return () => {} }
  const refresh = async () => {
    const addresses = (await Promise.all(hosts.map(resolve))).flat().map(row => row.address)
    if (!addresses.length || addresses.some(address => !isIP(address))) throw new Error('Trusted proxy DNS did not return valid addresses')
    // Trust only resolved peers, not a hop count or an entire Docker/private subnet.
    app.set('trust proxy', [...new Set(addresses)])
  }
  await refresh()
  const timer = setInterval(() => { void refresh().catch(() => {
    app.set('trust proxy', false)
    console.error('Trusted proxy DNS refresh failed; forwarded requests will be refused until recovery.')
  }) }, 30000)
  timer.unref()
  return () => clearInterval(timer)
}
export function corsPolicy(env = process.env): CorsOptions {
  return {
    origin: env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',').map(s => s.trim()) : ['http://localhost:5173'],
    credentials: true,
    exposedHeaders: ['Retry-After'],
  }
}
