import dotenv from 'dotenv'
import { Pool } from 'pg'

dotenv.config()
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
  if (!['disable', 'require', 'verify-ca', 'verify-full'].includes(sslMode)) throw new Error('Invalid DO_PG_SSLMODE')
  poolConfig = {
    user: doFields.DO_PG_USERNAME,
    password: doFields.DO_PG_PASSWORD,
    host: doFields.DO_PG_HOST,
    port,
    database: doFields.DO_PG_DATABASE,
    ssl: sslMode === 'disable' ? false : { rejectUnauthorized: sslMode !== 'require' },
  }
} else if (process.env.DATABASE_URL) {
  poolConfig = { connectionString: process.env.DATABASE_URL }
} else {
  throw new Error('Set DO_PG_* connection fields or DATABASE_URL')
}

const pool = new Pool(poolConfig)
try {
  const { rows: [schema] } = await pool.query('SELECT to_regclass($1) AS migration_table, to_regclass($2) AS templates_table', ['drizzle.__drizzle_migrations', 'public.message_templates'])
  console.log(JSON.stringify(schema))
  if (schema.migration_table) {
    console.log(JSON.stringify((await pool.query('SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1')).rows))
  }
  const required = [
    ['campaigns', 'rest_after_contacts'], ['campaigns', 'rest_duration'],
    ['contacts', 'first_name'], ['contacts', 'middle_name'], ['contacts', 'last_name'],
  ]
  const { rows: columns } = await pool.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('campaigns', 'contacts')")
  const existing = new Set(columns.map(column => `${column.table_name}.${column.column_name}`))
  const missingColumns = required.filter(([table, column]) => !existing.has(`${table}.${column}`)).map(parts => parts.join('.'))
  console.log(JSON.stringify({ missingColumns, campaignAndContactSchemaReady: missingColumns.length === 0 }))
  if (missingColumns.length) process.exitCode = 1
} catch (error) {
  // Avoid logging connection details from driver errors.
  console.error('Database schema check failed:', error.code || error.name, error.message?.replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]'))
  process.exitCode = 1
} finally {
  await pool.end()
}
