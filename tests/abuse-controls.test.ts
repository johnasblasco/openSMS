import { test } from 'node:test'
import assert from 'node:assert/strict'
process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { accountPolicy, requestBounds } = await import('../src/middleware/abuse.middleware.js')
const { bindLegacyDevice } = await import('../src/middleware/legacy-device.middleware.js')
const response = () => ({ code: 200, status(code: number) { this.code=code; return this }, json(body: unknown) { return this } })
test('sensitive route aliases share account policies and gateway traffic is separate', () => {
  assert.deepEqual(accountPolicy('POST','/api/auth/change-password'),accountPolicy('PUT','/api/users/me/password'))
  assert.equal(accountPolicy('POST','/api/campaigns/id/send').limit,5)
  assert.equal(accountPolicy('POST','/API/CAMPAIGNS/id/SEND/').limit,5)
  assert.equal(accountPolicy('POST','/api/conversations/id/send').limit,30)
  assert.equal(accountPolicy('POST','/api/contacts/import').lease,true)
  assert.equal(accountPolicy('PUT','/api/leads/id/bulk/status').lease,true)
  assert.equal(accountPolicy('GET','/api/analytics/campaigns/id/export').limit,5)
  assert.equal(accountPolicy('GET','/api/contacts').limit,300)
})
test('reject oversized pages and batches before handlers run', () => {
  for (const query of [{limit:'201'},{page:'-1'},{limit:['1','2']},{batchSize:'1e6'}]) {
    const res=response(); let called=false
    requestBounds({query, body:{}, path:'/contacts'} as any,res as any,()=>{called=true})
    assert.equal(res.code,400);assert.equal(called,false)
  }
  const res=response(); requestBounds({query:{},body:{contacts:Array(1001).fill({})},path:'/contacts/import'} as any,res as any,()=>assert.fail())
  assert.equal(res.code,400)
})
test('legacy device requests cannot cross device or account boundaries', () => {
  for (const req of [ {params:{id:'other'},body:{}}, {params:{},body:{workspaceId:'other'}} ]) {
    const res=response();bindLegacyDevice({...req,deviceId:'phone',device:{workspaceId:'own'}} as any,res as any,()=>assert.fail());assert.equal(res.code,403)
  }
  const req:any={params:{},body:{message:'Hi'},deviceId:'phone',device:{workspaceId:'own'},originalUrl:'/api/conversations/receive'}
  let called=false;bindLegacyDevice(req,response() as any,()=>{called=true})
  assert.ok(called);assert.equal(req.body.workspaceId,'own');assert.equal(req.body.deviceId,'phone')
})
