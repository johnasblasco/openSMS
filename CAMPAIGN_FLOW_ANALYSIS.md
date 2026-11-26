# Campaign Flow Analysis - Message Sending Investigation

## 🔍 Issue Found

**Problem:** Campaign messages are NOT being sent to devices because the `sendCampaign` controller creates entries in the `messages` table but **DOES NOT** create entries in the `jobs` table.

The Gateway API requires jobs to be in the `jobs` table for devices to claim and process them.

---

## 📊 Current Flow (BROKEN)

```
1. User creates campaign → campaigns table (status: 'draft')
2. User sends campaign → sendCampaign() controller
3. Creates records in messages table (status: 'pending')
4. Updates campaign (status: 'sending' → 'queued')
5. ❌ STOPS HERE - No jobs created!
6. Device polls /api/v1/gateway/jobs/claim
7. ❌ Returns empty array (no jobs in jobs table)
8. Messages never sent
```

---

## ✅ Expected Flow (NEEDS FIXING)

```
1. User creates campaign → campaigns table (status: 'draft')
2. User sends campaign → sendCampaign() controller
3. Creates records in messages table (status: 'pending')
4. ✅ Creates records in jobs table (status: 'pending')
5. Updates campaign (status: 'sending' → 'queued')
6. Device polls /api/v1/gateway/jobs/claim
7. ✅ Returns pending jobs
8. Device sends SMS via native API
9. Device reports status via /api/v1/gateway/sync-status
10. Backend updates jobs → messages → campaigns
11. Campaign shows progress in real-time
```

---

## 📋 Database Tables

### campaigns
Stores campaign metadata
```typescript
{
  id: uuid
  name: string
  message: string
  status: 'draft' | 'queued' | 'sending' | 'sent' | 'completed' | 'failed'
  totalRecipients: number
  sentCount: number
  deliveredCount: number
  failedCount: number
}
```

### messages
Stores individual message attempts (historical record)
```typescript
{
  id: uuid
  campaignId: uuid (optional)
  phoneNumber: string
  message: string
  status: 'pending' | 'queued' | 'sent' | 'delivered' | 'failed'
  error: string (nullable)
  sentAt: timestamp
  deliveredAt: timestamp
}
```

### jobs ⚠️ **THIS IS THE MISSING PIECE**
Stores SMS jobs for device polling (queue)
```typescript
{
  id: uuid
  workspaceId: uuid
  campaignId: uuid (optional)
  conversationId: uuid (optional for replies)
  to: string (phone number)
  body: string (message text)
  kind: 'campaign' | 'reply'
  simSlot: number (optional)
  status: 'pending' | 'claimed' | 'acked' | 'sending' | 'sent' | 'delivered' | 'failed' | 'retracted'
  deviceId: uuid (assigned when claimed)
  errorCode: string
  errorMessage: string
  claimedAt: timestamp
  ackedAt: timestamp
  sentAt: timestamp
  deliveredAt: timestamp
}
```

---

## 🔧 Files Involved

### Controllers
- `campaign.controller.ts` - sendCampaign() **❌ Missing job creation**
- `gateway.controller.ts` - claimJobs(), acknowledgeJobs(), syncStatus()

### Services
- `job-queue.service.ts` - createBatchJobs() **✅ Ready to use**
- `background-jobs.service.ts` - Cleanup tasks

### Database
- `schema.ts` - Table definitions

---

## 🛠️ Fix Required

### In `campaign.controller.ts` → `sendCampaign()`

**Current Code (Lines 241-325):**
```typescript
export const sendCampaign = async (req: AuthRequest, res: Response) => {
  // ... validation ...
  
  // ✅ Create message entries
  const messageEntries = []
  for (const contactId of recipientIds) {
    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, contactId),
    })

    if (contact) {
      messageEntries.push({
        campaignId: id,
        workspaceId: campaign.workspaceId,
        contactId: contact.id,
        phoneNumber: contact.phoneNumber,
        message: campaign.message,
        status: 'pending' as const,
      })
    }
  }

  if (messageEntries.length > 0) {
    await db.insert(messages).values(messageEntries)
  }
  
  // ❌ MISSING: Create jobs for device polling!
  
  await db
    .update(campaigns)
    .set({
      status: 'queued',
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, id))
}
```

**Fixed Code (NEEDS IMPLEMENTATION):**
```typescript
import { createBatchJobs } from '../services/job-queue.service.js'

export const sendCampaign = async (req: AuthRequest, res: Response) => {
  // ... validation ...
  
  // ✅ Create message entries
  const messageEntries = []
  const jobRecipients = [] // NEW
  
  for (const contactId of recipientIds) {
    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, contactId),
    })

    if (contact) {
      messageEntries.push({
        campaignId: id,
        workspaceId: campaign.workspaceId,
        contactId: contact.id,
        phoneNumber: contact.phoneNumber,
        message: campaign.message,
        status: 'pending' as const,
      })
      
      // NEW: Prepare job data
      jobRecipients.push({
        to: contact.phoneNumber,
        body: campaign.message,
        simSlot: undefined, // Let device decide
      })
    }
  }

  if (messageEntries.length > 0) {
    await db.insert(messages).values(messageEntries)
    
    // ✅ NEW: Create jobs for device polling
    await createBatchJobs(
      campaign.workspaceId,
      id, // campaignId
      jobRecipients
    )
  }
  
  await db
    .update(campaigns)
    .set({
      status: 'queued',
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, id))
    
  res.json({
    message: 'Campaign queued for sending',
    queued: messageEntries.length,
  })
}
```

---

## 🔄 Complete Message Lifecycle

### 1. Campaign Creation
```sql
INSERT INTO campaigns (name, message, status) 
VALUES ('Sale', 'Get 50% off', 'draft')
```

### 2. Send Campaign (User clicks "Send")
```sql
-- Create message records (historical tracking)
INSERT INTO messages (campaignId, phoneNumber, message, status)
VALUES ('campaign-uuid', '+639171234567', 'Get 50% off', 'pending')

-- Create job records (device queue) ⚠️ MISSING
INSERT INTO jobs (workspaceId, campaignId, to, body, kind, status)
VALUES ('workspace-uuid', 'campaign-uuid', '+639171234567', 'Get 50% off', 'campaign', 'pending')

-- Update campaign status
UPDATE campaigns SET status = 'queued' WHERE id = 'campaign-uuid'
```

### 3. Device Polls for Jobs
```http
POST /api/v1/gateway/jobs/claim
Authorization: Bearer <device_token>
```

**Response:**
```json
{
  "jobs": [
    {
      "job_id": "job-uuid-1",
      "to": "+639171234567",
      "body": "Get 50% off",
      "sim_slot": 1,
      "kind": "campaign"
    }
  ]
}
```

**Backend Updates:**
```sql
UPDATE jobs 
SET status = 'claimed', deviceId = 'device-uuid', claimedAt = NOW()
WHERE id IN ('job-uuid-1', ...)
```

### 4. Device Acknowledges Jobs
```http
POST /api/v1/gateway/jobs/ack
{
  "job_ids": ["job-uuid-1"]
}
```

**Backend Updates:**
```sql
UPDATE jobs 
SET status = 'acked', ackedAt = NOW()
WHERE id IN ('job-uuid-1')
```

### 5. Device Sends SMS & Reports Status
```http
POST /api/v1/gateway/sync-status
{
  "events": [
    {
      "event_id": "evt-1",
      "job_id": "job-uuid-1",
      "status": "sent",
      "device_time": "2026-10-22T10:30:00Z"
    }
  ]
}
```

**Backend Updates:**
```sql
-- Update job
UPDATE jobs 
SET status = 'sent', sentAt = NOW()
WHERE id = 'job-uuid-1'

-- Update message
UPDATE messages
SET status = 'sent', sentAt = NOW()
WHERE campaignId = 'campaign-uuid' AND phoneNumber = '+639171234567'

-- Update campaign counters
UPDATE campaigns
SET sentCount = sentCount + 1
WHERE id = 'campaign-uuid'
```

### 6. Carrier Confirms Delivery
```http
POST /api/v1/gateway/sync-status
{
  "events": [
    {
      "event_id": "evt-2",
      "job_id": "job-uuid-1",
      "status": "delivered",
      "device_time": "2026-10-22T10:30:05Z"
    }
  ]
}
```

**Backend Updates:**
```sql
-- Update job
UPDATE jobs 
SET status = 'delivered', deliveredAt = NOW()
WHERE id = 'job-uuid-1'

-- Update message
UPDATE messages
SET status = 'delivered', deliveredAt = NOW()
WHERE campaignId = 'campaign-uuid' AND phoneNumber = '+639171234567'

-- Update campaign counters
UPDATE campaigns
SET deliveredCount = deliveredCount + 1
WHERE id = 'campaign-uuid'
```

---

## ⚙️ Gateway API Flow

### Device Polling Loop (Every 10 seconds)
```typescript
while (deviceActive) {
  // 1. Send heartbeat
  POST /api/v1/gateway/heartbeat
  
  // 2. Claim jobs
  const response = await POST /api/v1/gateway/jobs/claim
  const { jobs } = response.data
  
  if (jobs.length > 0) {
    // 3. Acknowledge immediately
    await POST /api/v1/gateway/jobs/ack {
      job_ids: jobs.map(j => j.job_id)
    }
    
    // 4. Send SMS via Android API
    for (const job of jobs) {
      const result = await sendSMSNatively(job.to, job.body, job.sim_slot)
      
      // 5. Report status
      await POST /api/v1/gateway/sync-status {
        events: [{
          event_id: uuid(),
          job_id: job.job_id,
          status: result.success ? 'sent' : 'failed',
          error_code: result.errorCode,
          device_time: new Date().toISOString()
        }]
      }
    }
  }
  
  await sleep(10000) // Poll interval
}
```

---

## 🧪 Testing Scenarios

### Scenario 1: Campaign with 3 recipients
```
1. Create campaign "Test"
2. Send to [Contact A, Contact B, Contact C]
3. Backend creates:
   - 3 messages in messages table
   - 3 jobs in jobs table ✅
4. Device polls
5. Device gets 3 jobs
6. Device sends 3 SMS
7. Device reports 3 status events
8. Campaign shows: sent=3, delivered=3
```

### Scenario 2: Device offline
```
1. Send campaign to 100 recipients
2. Backend creates 100 jobs (status: 'pending')
3. Device is offline (no polling)
4. Jobs stay in pending state
5. When device comes online:
   - Polls /jobs/claim
   - Gets up to 20 jobs (per rate limit)
   - Sends them
   - Polls again, gets next 20
   - Continues until all sent
```

### Scenario 3: Partial failure
```
1. Send campaign to 10 recipients
2. Device claims 10 jobs
3. Device sends:
   - 7 succeed (status: 'sent')
   - 3 fail (status: 'failed', error_code: 'NO_SIGNAL')
4. Campaign shows: sent=7, failed=3
5. Frontend displays:
   - Progress bar at 70%
   - Warning banner "3 messages failed"
   - View Details shows error reasons
```

---

## 📝 Implementation Checklist

- [ ] Import `createBatchJobs` in campaign.controller.ts
- [ ] Add job creation logic to `sendCampaign()` function
- [ ] Test with 1 recipient (smoke test)
- [ ] Test with 10 recipients
- [ ] Test with 100+ recipients (performance)
- [ ] Test device offline scenario
- [ ] Test device comes back online
- [ ] Test failure handling
- [ ] Verify campaign counters update correctly
- [ ] Verify frontend shows real-time progress
- [ ] Deploy to production

---

## 🚀 Deployment Impact

**Before Fix:**
- Campaigns get stuck in "queued" status
- Messages table has records but nothing happens
- Devices poll but get empty job arrays
- Users see no progress

**After Fix:**
- Campaigns progress through: queued → sending → sent
- Jobs are claimed and processed by devices
- Real-time progress bars update
- Messages deliver successfully
- Error tracking works

---

## 🔮 Future Enhancements

### Scheduled Campaigns
Currently `scheduledAt` field exists but is not used. Need:
- Cron job to check for campaigns with scheduledAt in the past
- Auto-trigger sendCampaign logic at scheduled time
- Update status from 'draft' to 'queued' automatically

### Rate Limiting
- Respect SIM daily limits (stored in sim_limits table)
- Don't create more jobs than SIM can handle
- Queue excess jobs for next day

### Retry Logic
- Detect retryable failures (GENERIC, NO_SIGNAL, CARRIER_TIMEOUT)
- Automatically recreate jobs for failed messages
- Max 3 retry attempts

### Smart Routing
- Multiple devices → distribute load
- Check device availability before assigning
- Prefer devices with lower queue counts
- SIM slot balancing

---

## 📞 Related Files

- `Backend/src/controllers/campaign.controller.ts` (needs fix)
- `Backend/src/controllers/gateway.controller.ts` (works correctly)
- `Backend/src/services/job-queue.service.ts` (ready to use)
- `Backend/src/db/schema.ts` (tables defined)
- `Frontend/src/pages/campaigns/Campaigns.tsx` (UI ready)

---

**Status:** ❌ BROKEN - Jobs not being created  
**Priority:** 🔴 HIGH - Core functionality broken  
**Effort:** ⚡ LOW - ~10 lines of code  
**Risk:** 🟢 LOW - Well-tested service exists

**Next Step:** Implement the fix in `campaign.controller.ts`
