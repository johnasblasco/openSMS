import { corsPolicy, configureProxy } from '../src/utils/httpPolicy.js'
import express from 'express'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { fileURLToPath } from 'node:url'
import { verifyMessageSpacingSchema } from '../scripts/migration-checks.mjs'

test('migration success requires all message-spacing columns to exist', async () => {
  await verifyMessageSpacingSchema(async () => [])
  await assert.rejects(() => verifyMessageSpacingSchema(async () => [
    { table_name: 'jobs', column_name: 'attempt_finished_at' },
    { table_name: 'sim_limits', column_name: 'next_send_at' },
  ]), /jobs\.attempt_finished_at, sim_limits\.next_send_at/)
})

test('schema verification propagates database errors instead of reporting success', async () => {
  await assert.rejects(() => verifyMessageSpacingSchema(async () => {
    throw new Error('Database unavailable')
  }), /Database unavailable/)
})

test('spacing migrations use one SQL command per Neon HTTP prepared statement', () => {
  const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) })
  for (const migration of migrations.slice(8)) {
    for (const statement of migration.sql) {
      const sql = statement.replace(/--[^\n]*/g, '').replace(/\$\$[\s\S]*?\$\$/g, 'DO_BODY').trim()
      if (!sql) continue
      assert.ok(sql.endsWith(';'))
      assert.equal(sql.slice(0, -1).includes(';'), false, 'Separate SQL commands with statement-breakpoint for Neon HTTP')
    }
  }
})

test('forward merge repair runs after the already deployed install-ID migration', () => {
  const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) })
  const pending = migrations.filter(migration => migration.folderMillis > 1794638000000)
  assert.ok(pending.length > 0)
  const repair = pending.flatMap(migration => migration.sql).join('\n')
  for (const column of ['attempt_finished_at', 'next_send_at', 'pause_acknowledged', 'suggested_gap_seconds', 'assigned_device_id', 'present']) {
    assert.ok(repair.includes(column), `Forward repair includes ${column}`)
  }
  assert.equal(new Set(migrations.map(migration => migration.folderMillis)).size, migrations.length)
})


test('migration gate verifies all shared quota and cache tables', async () => {
  const { verifyAbuseSchema } = await import('../scripts/migration-checks.mjs')
  await verifyAbuseSchema(async () => [])
  await assert.rejects(() => verifyAbuseSchema(async () => [{table_name:'abuse_buckets',column_name:'used'}]), /abuse-control schema is missing/)
})

test('browser can read retry timing and proxy trust uses resolved peer IPs only', async () => {
  assert.deepEqual(corsPolicy({CORS_ORIGIN:'https://app.example'}).exposedHeaders,['Retry-After'])
  const app=express()
  await configureProxy(app,{TRUSTED_PROXY_HOSTS:'coolify-proxy'},async host=>{assert.equal(host,'coolify-proxy');return [{address:'172.20.0.7'}]})
  const trust=app.get('trust proxy fn')
  assert.equal(trust('172.20.0.7',0),true);assert.equal(trust('172.20.0.8',0),false)
  const isolated=express();await assert.rejects(()=>configureProxy(isolated,{TRUSTED_PROXY_HOSTS:'proxy'},async()=>[{address:'not-an-ip'}]), /valid addresses/)
})
