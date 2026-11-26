import { createHash, randomUUID } from 'node:crypto'
import { gatewayPool } from '../db/index.js'
export type Rule = { key: string; limit: number; seconds: number; cost?: number }
export class LimitError extends Error {
  constructor(public retryAfter: number) { super(`Too many requests. Try again in ${retryAfter} seconds.`) }
}
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
// One transaction reserves all applicable quotas before any expensive work begins.
export async function reserve(rules: Rule[], leaseKey?: string, leaseSeconds = 120) {
  const client = await gatewayPool.connect()
  const token = randomUUID()
  const receipts: { key: string; cost: number; expires: string; used: number }[] = []
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL statement_timeout = '5s'")
    for (const key of [...new Set([...rules.map(r => r.key), ...(leaseKey ? [leaseKey] : [])])].sort())
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
    if (leaseKey) {
      const lease = await client.query(`INSERT INTO abuse_leases(key, token, expires_at) VALUES($1,$2,clock_timestamp()+$3*interval '1 second')
        ON CONFLICT(key) DO UPDATE SET token=EXCLUDED.token, expires_at=EXCLUDED.expires_at
        WHERE abuse_leases.expires_at <= clock_timestamp() RETURNING key`, [leaseKey, token, leaseSeconds])
      if (!lease.rowCount) throw new LimitError(leaseSeconds)
    }
    for (const rule of rules) {
      const result = await client.query(`INSERT INTO abuse_buckets(key,used,expires_at) VALUES($1,$2,clock_timestamp()+$3*interval '1 second')
        ON CONFLICT(key) DO UPDATE SET
        used=CASE WHEN abuse_buckets.expires_at<=clock_timestamp() THEN EXCLUDED.used ELSE abuse_buckets.used+EXCLUDED.used END,
        expires_at=CASE WHEN abuse_buckets.expires_at<=clock_timestamp() THEN EXCLUDED.expires_at ELSE abuse_buckets.expires_at END
        RETURNING used, expires_at::text AS expires_at, GREATEST(1,ceil(extract(epoch FROM expires_at-clock_timestamp()))) AS retry`, [rule.key, rule.cost ?? 1, rule.seconds])
      receipts.push({ key: rule.key, cost: rule.cost ?? 1, expires: result.rows[0].expires_at, used: Number(result.rows[0].used) })
      if (Number(result.rows[0].used) > rule.limit) throw new LimitError(Number(result.rows[0].retry))
    }
    await client.query('COMMIT')
    for (const receipt of receipts) {
      const rule = rules.find(r => r.key === receipt.key)!
      if (receipt.key.startsWith('ai:global:')) {
        const used = receipt.used
        if (used >= rule.limit * 0.8 && used - receipt.cost < rule.limit * 0.8) console.warn(`AI budget warning: ${receipt.key} reached 80% of reserved allowance`)
      }
    }
    return Object.assign(async () => { if (leaseKey) await gatewayPool.query('DELETE FROM abuse_leases WHERE key=$1 AND token=$2', [leaseKey, token]) }, {
      refund: async (keys: string[]) => {
        for (const receipt of receipts.filter(r => keys.includes(r.key)))
          await gatewayPool.query('UPDATE abuse_buckets SET used=GREATEST(0,used-$2) WHERE key=$1 AND expires_at=$3', [receipt.key,receipt.cost,receipt.expires])
      },
    })
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}
export async function cleanupAbuseRecords() {
  await gatewayPool.query('DELETE FROM abuse_buckets WHERE expires_at < clock_timestamp()')
  await gatewayPool.query('DELETE FROM abuse_leases WHERE expires_at < clock_timestamp()')
  await gatewayPool.query('DELETE FROM ai_variation_cache WHERE expires_at < clock_timestamp()')
}
