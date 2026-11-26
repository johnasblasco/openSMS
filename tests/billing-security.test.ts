import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
process.env.DATABASE_URL='postgresql://test:test@example.invalid/test'
const {db,gatewayDb}=await import('../src/db/index.js')
const {transactions,subscriptions}=await import('../src/db/schema.js')
const {billingAccess}=await import('../src/middleware/billing-access.middleware.js')
const {updateTransactionStatus}=await import('../src/controllers/billing.controller.js')
function response() {return {code:200,body:null as any,status(code:number){this.code=code;return this},json(body:any){this.body=body;return this}}}
test('ordinary users cannot settle payments or access another account billing', async()=>{
  try {
    mock.method(db.query.users,'findFirst',async()=>({role:'user'}) as any)
    mock.method(db.query.workspaces,'findFirst',async()=>({ownerId:'other'}) as any)
    for(const req of [{method:'PUT',path:'/transactions/id/status',params:{transactionId:'id'}},{method:'PUT',path:'/transactions/id/STATUS/',params:{transactionId:'id'}},{method:'GET',path:'/own/summary',params:{workspaceId:'own'}}]) {
      const res=response();await billingAccess({...req,userId:'user'} as any,res as any,()=>assert.fail('Access must be denied'));assert.equal(res.code,403)
    }
  } finally {mock.restoreAll()}
})
test('repeated payment completion grants credits once and terminal state cannot be reopened',async()=>{
  const payment:any={id:'payment',status:'pending',type:'topup',workspaceId:'account',metadata:{credits:10}}
  const subscription:any={id:'subscription',smsCreditsRemaining:20}
  let logs=0
  const tx:any={select:()=>({from:(table:any)=>({where:()=>({for:async()=>[{...payment}],orderBy:()=>({limit:()=>({for:async()=>[{...subscription}]})})})})}),
    update:(table:any)=>({set:(values:any)=>({where:()=>{
      Object.assign(table===transactions?payment:subscription,values)
      return {returning:async()=>[{...payment}]}
    }})}),insert:()=>({values:async()=>{logs++}})}
  try {
    mock.method(gatewayDb,'transaction',async(fn:any)=>fn(tx))
    for(let i=0;i<2;i++) {const res=response();await updateTransactionStatus({params:{transactionId:'payment'},body:{status:'completed'}} as any,res as any);assert.equal(res.code,200)}
    assert.equal(subscription.smsCreditsRemaining,30);assert.equal(logs,1)
    const res=response();await updateTransactionStatus({params:{transactionId:'payment'},body:{status:'pending'}} as any,res as any);assert.equal(res.code,400)
  } finally {mock.restoreAll()}
})
