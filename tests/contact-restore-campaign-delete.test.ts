import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
process.env.DATABASE_URL = 'postgresql://test:test@example.invalid/test'
const { db, gatewayDb } = await import('../src/db/index.js')
const { createContact, importContacts } = await import('../src/controllers/contact.controller.js')
const { deleteCampaign } = await import('../src/controllers/campaign.controller.js')
const { jobs, messages, campaigns, statusEvents } = await import('../src/db/schema.js')
const response = (): any => ({ code: 200, status(n: number) { this.code=n; return this }, json(body: any) { this.body=body; return this } })

for (const importing of [false, true]) test(`${importing ? 'import' : 'create'} restores a deleted contact without inserting another row`, async () => {
  try {
    mock.method(db.query.workspaces,'findFirst',async()=>({id:'workspace'}) as any)
    mock.method(db.query.contacts,'findFirst',async()=>({id:'existing',isActive:false,name:'Old Family',firstName:'Old',middleName:'',lastName:'Family'}) as any)
    let restored: any
    mock.method(db,'update', (()=>({set:(values:any)=>{ restored=values; return {where:()=>({returning:async()=>[{id:'existing',...values}]})} }})) as any)
    mock.method(db,'insert',(()=>{throw Error('Must reuse deleted row')}) as any)
    const contact={phoneNumber:'09123456789',firstName:'Restored'}
    const res=response()
    await (importing ? importContacts : createContact)({body:{workspaceId:'workspace',...(importing?{contacts:[contact]}:contact)}} as any,res)
    assert.equal(restored.isActive,true)
    assert.equal(restored.name,'Restored Family')
    assert.equal(restored.lastName,'Family')
    if (!importing) assert.equal(res.body.message,'Deleted contact restored successfully')
    assert.equal(importing?res.body.details.imported[0].id:res.body.contact.id,'existing')
  } finally { mock.restoreAll() }
})

test('active duplicate remains rejected',async()=>{
  try {
    mock.method(db.query.workspaces,'findFirst',async()=>({id:'workspace'}) as any)
    mock.method(db.query.contacts,'findFirst',async()=>({id:'existing',isActive:true}) as any)
    const res=response();await createContact({body:{workspaceId:'workspace',phoneNumber:'09123456789'}} as any,res)
    assert.equal(res.code,400)
  }finally{mock.restoreAll()}
})

test('deleting a sending campaign locks the workspace and removes its queue atomically',async()=>{
  try {
    mock.method(db.query.campaigns,'findFirst',async()=>({id:'campaign',workspaceId:'workspace',status:'sending'}) as any)
    mock.method(db.query.workspaces,'findFirst',async()=>({id:'workspace',ownerId:'owner'}) as any)
    const operations:unknown[]=[]
    const tx={select:()=>({from:()=>({where:()=>({for:async()=>{operations.push('lock')}})})}),query:{jobs:{findMany:async()=>[{id:'job'}]}},delete:(table:unknown)=>({where:async()=>{operations.push(table)}})}
    mock.method(gatewayDb,'transaction',(async(fn:any)=>fn(tx)) as any)
    const res=response();await deleteCampaign({params:{id:'campaign'},userId:'owner'} as any,res)
    assert.equal(res.code,200)
    assert.deepEqual(operations,['lock',statusEvents,jobs,messages,campaigns])
  }finally{mock.restoreAll()}
})
