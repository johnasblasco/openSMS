import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { verifyMessageSpacingSchema, verifyAbuseSchema } from './scripts/migration-checks.mjs'

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) })

const runMigrations = async () => {
  console.log('Running database migrations...')
  let pool
  let lock
  try {
    const doFields = {
      DO_PG_USERNAME: process.env.DO_PG_USERNAME?.trim(),
      DO_PG_PASSWORD: process.env.DO_PG_PASSWORD,
      DO_PG_HOST: process.env.DO_PG_HOST?.trim(),
      DO_PG_PORT: process.env.DO_PG_PORT?.trim(),
      DO_PG_DATABASE: process.env.DO_PG_DATABASE?.trim(),
    }
    const useDigitalOcean = Object.values(doFields).some(value => Boolean(value?.trim()))
    let poolConfig

    if (useDigitalOcean) {
      const missing = Object.entries(doFields).filter(([, value]) => !value?.trim()).map(([key]) => key)
      if (missing.length) throw new Error(`DigitalOcean PostgreSQL configuration is incomplete: ${missing.join(', ')}`)
      const port = Number(doFields.DO_PG_PORT)
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DO_PG_PORT must be a valid TCP port')
      const sslMode = (process.env.DO_PG_SSLMODE || 'require').trim().toLowerCase()
      if (!['disable', 'require', 'verify-ca', 'verify-full'].includes(sslMode)) {
        throw new Error('DO_PG_SSLMODE must be disable, require, verify-ca, or verify-full')
      }
      poolConfig = {
        user: doFields.DO_PG_USERNAME,
        password: doFields.DO_PG_PASSWORD,
        host: doFields.DO_PG_HOST,
        port,
        database: doFields.DO_PG_DATABASE,
        ssl: sslMode === 'disable' ? false : { rejectUnauthorized: sslMode !== 'require' },
        connectionTimeoutMillis: 10000,
      }
    } else if (process.env.DATABASE_URL) {
      poolConfig = { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 }
    } else {
      throw new Error('Set DO_PG_* connection fields or DATABASE_URL')
    }

    pool = new Pool(poolConfig)
    lock = await pool.connect()
    await lock.query("SET statement_timeout = '120s'")
    await lock.query("SELECT pg_advisory_lock(hashtextextended('textblast-schema-migration', 0))")
    const db = drizzle(pool)
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('./drizzle/', import.meta.url)) })
    const query = async text => (await lock.query(text)).rows
    await verifyMessageSpacingSchema(query)
    await verifyAbuseSchema(query)
    console.log('Database migrations completed successfully.')
  } catch (error) {
    const message = error?.message?.replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]') || 'Unknown database error'
    console.error('Database migration failed:', error?.code || error?.name || 'DatabaseError', message)
    process.exitCode = 1
  } finally {
    if (lock) {
      try { await lock.query("SELECT pg_advisory_unlock(hashtextextended('textblast-schema-migration', 0))") }
      finally { lock.release() }
    }
    if (pool) await pool.end()
  }
}

await runMigrations()
