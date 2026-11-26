import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema.js'
import dotenv from 'dotenv'

// Load environment variables
dotenv.config()

const doFields = {
  DO_PG_USERNAME: process.env.DO_PG_USERNAME?.trim(),
  DO_PG_PASSWORD: process.env.DO_PG_PASSWORD,
  DO_PG_HOST: process.env.DO_PG_HOST?.trim(),
  DO_PG_PORT: process.env.DO_PG_PORT?.trim(),
  DO_PG_DATABASE: process.env.DO_PG_DATABASE?.trim(),
}

const useDigitalOcean = Object.values(doFields).some(value => Boolean(value?.trim()))
let poolConfig: ConstructorParameters<typeof Pool>[0]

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
    connectionTimeoutMillis: 5000,
  }
} else if (process.env.DATABASE_URL) {
  // Supports existing PostgreSQL URLs during transition.
  poolConfig = { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }
} else {
  throw new Error('Set DO_PG_* connection fields or DATABASE_URL')
}

// A regular PostgreSQL pool supports both DigitalOcean and Neon TCP endpoints.
export const gatewayPool = new Pool(poolConfig)
export const db = drizzle(gatewayPool, { schema })
export const gatewayDb = db
