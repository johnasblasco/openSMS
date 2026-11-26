import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { readFileSync } from 'node:fs'
import { WebSocketServer, WebSocket } from 'ws'
import { neonConfig } from '@neondatabase/serverless'

test('persistent quotas are atomic, fail closed, and recover expired leases', { skip: !process.env.TEST_ABUSE_DATABASE_URL }, async t => {
  const url=new URL(process.env.TEST_ABUSE_DATABASE_URL!)
  assert.ok(url.password, 'Use a dummy password in the local trust-auth connection URL');
  assert.equal(url.hostname,'127.0.0.1');assert.ok(url.pathname.endsWith('_test'))
  process.env.DATABASE_URL=url.toString()
  const bridge=new WebSocketServer({host:'127.0.0.1',port:0})
  t.after(async()=>{for(const client of bridge.clients)client.terminate();await new Promise<void>(resolve=>bridge.close(()=>resolve()))})
  await new Promise<void>(resolve=>bridge.once('listening',resolve))
  bridge.on('connection',socket=>{
    const tcp=connect({host:url.hostname,port:Number(url.port)})
    socket.on('message',data=>tcp.write(data as Buffer))
    tcp.on('data',data=>{if(socket.readyState===WebSocket.OPEN)socket.send(data)})
    tcp.on('error',()=>socket.close());tcp.on('close',()=>socket.close());socket.on('close',()=>tcp.destroy())
  })
  const address=bridge.address();assert.ok(address && typeof address!=='string')
  neonConfig.wsProxy=()=>`127.0.0.1:${address.port}`;neonConfig.useSecureWebSocket=false;neonConfig.pipelineConnect=false
  const { gatewayPool }=await import('../src/db/index.js')
  t.after(async()=>{await gatewayPool.end()})
  try {
  const migration=readFileSync(new URL('../drizzle/0019_abuse_controls.sql',import.meta.url),'utf8')
  for(const sql of migration.split('--> statement-breakpoint').filter(s=>s.trim()))await gatewayPool.query(sql)
  await gatewayPool.query('TRUNCATE abuse_buckets,abuse_leases,ai_variation_cache')
  const {reserve,LimitError}=await import('../src/services/abuse-store.js')
  const rule={key:'concurrent',limit:3,seconds:60}
  const results=await Promise.allSettled(Array.from({length:12},()=>reserve([rule])))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,3)
  assert.equal(Number((await gatewayPool.query('SELECT used FROM abuse_buckets WHERE key=$1',['concurrent'])).rows[0].used),3)
  await assert.rejects(reserve([{key:'must-rollback',limit:10,seconds:60},rule]),LimitError)
  assert.equal((await gatewayPool.query('SELECT * FROM abuse_buckets WHERE key=$1',['must-rollback'])).rowCount,0)
  const release=await reserve([],'running')
  await assert.rejects(reserve([],'running'),LimitError)
  await release();await (await reserve([],'running'))()
  await gatewayPool.query("UPDATE abuse_buckets SET expires_at=clock_timestamp()-interval '1 second' WHERE key='concurrent'")
  await reserve([rule])
  const successfulLogin=await reserve([{key:'failed-logins',limit:1,seconds:900}])
  await successfulLogin.refund(['failed-logins']);await reserve([{key:'failed-logins',limit:1,seconds:900}])
  const {reserveAI,saveAIResult,loadAIResult}=await import('../src/services/ai-budget.js')
  process.env.AI_DAILY_BUDGET_USD='0.02';process.env.AI_MONTHLY_BUDGET_USD='0.02'
  const first=await reserveAI('one','gemini-3.5-flash-lite')
  await assert.rejects(reserveAI('one','gemini-3.5-flash-lite'),LimitError)
  await first();await (await reserveAI('two','gemini-3.5-flash-lite'))()
  await assert.rejects(reserveAI('three','gemini-3.5-flash-lite'),LimitError)
  await saveAIResult('one:hash',{source:'ai',alternatives:['a','b']})
  assert.equal((await loadAIResult('one:hash')).source,'ai');assert.equal(await loadAIResult('two:hash'),undefined)
  } catch(error) { console.error(error); throw error }
})
