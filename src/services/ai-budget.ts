import { reserve } from './abuse-store.js'
export async function reserveAI(accountId: string, model: string) {
  // Reserve a conservative ceiling; never refund ambiguous/failed provider attempts.
  // Default ceiling applies only to this bounded text-only model request.
  const configured = process.env.AI_REQUEST_BUDGET_USD
  if (model !== 'gemini-3.5-flash-lite' && !configured) throw new Error('Model budget must be configured')
  const cost = Number(configured ?? '0.01')
  const dayCap = Number(process.env.AI_DAILY_BUDGET_USD ?? '1')
  const monthCap = Number(process.env.AI_MONTHLY_BUDGET_USD ?? '10')
  if (![cost, dayCap, monthCap].every(v => Number.isFinite(v) && v > 0)) throw new Error('Invalid AI budget')
  const now = new Date()
  const day = now.toISOString().slice(0,10), month = day.slice(0,7)
  const daySeconds = Math.ceil((Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)-now.getTime())/1000)
  const monthSeconds = Math.ceil((Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-now.getTime())/1000)
  return reserve([
    { key: `ai:${accountId}:minute`, limit: 3, seconds: 60 },
    { key: `ai:${accountId}:day:${day}`, limit: 50, seconds: daySeconds },
    { key: `ai:${accountId}:month:${month}`, limit: 1000, seconds: monthSeconds },
    { key: `ai:global:day:${day}`, limit: dayCap, cost, seconds: daySeconds },
    { key: `ai:global:month:${month}`, limit: monthCap, cost, seconds: monthSeconds },
  ], `ai:${accountId}:running`, 120)
}

export async function loadAIResult(key: string) {
  const { gatewayPool } = await import('../db/index.js')
  const result = await gatewayPool.query('SELECT result FROM ai_variation_cache WHERE key=$1 AND expires_at>clock_timestamp()', [key])
  return result.rows[0]?.result
}
export async function saveAIResult(key: string, result: unknown) {
  const { gatewayPool } = await import('../db/index.js')
  await gatewayPool.query(`INSERT INTO ai_variation_cache(key,result,expires_at) VALUES($1,$2,clock_timestamp()+interval '24 hours')
    ON CONFLICT(key) DO UPDATE SET result=EXCLUDED.result, expires_at=EXCLUDED.expires_at`, [key, JSON.stringify(result)])
}
