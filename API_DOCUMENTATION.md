# TextBlast.ph API Documentation

## Base URL
```
http://localhost:5000/api
```

## Authentication
All endpoints (except auth endpoints) require JWT authentication via Bearer token in Authorization header:
```
Authorization: Bearer <jwt_token>
```

---

## 1. Authentication (`/api/auth`)

### Register
- **POST** `/api/auth/register`
- Body: `{ email, password, name }`
- Response: `{ user, token }`

### Login
- **POST** `/api/auth/login`
- Body: `{ email, password }`
- Response: `{ user, token }`

### Verify Email
- **POST** `/api/auth/verify-email`
- Body: `{ token }`
- Response: `{ message }`

---

## 2. Users (`/api/users`)

### Get Current User
- **GET** `/api/users/me`
- Response: User object (without password)

### Update Current User
- **PUT** `/api/users/me`
- Body: `{ name?, email? }`
- Response: Updated user object

### Change Password
- **PUT** `/api/users/me/password`
- Body: `{ currentPassword, newPassword }`
- Response: `{ message }`

### Get Workspace Users (Admin)
- **GET** `/api/users/workspace/:workspaceId`
- Response: Array of workspace members with user details

### Invite User to Workspace (Admin)
- **POST** `/api/users/workspace/:workspaceId/invite`
- Body: `{ email, role? }`
- Response: New membership object

### Update User Role (Admin)
- **PUT** `/api/users/workspace/:workspaceId/members/:userId`
- Body: `{ role }`
- Response: Updated membership

### Remove User from Workspace (Admin)
- **DELETE** `/api/users/workspace/:workspaceId/members/:userId`
- Response: `{ message }`

---

## 3. Workspaces (`/api/workspaces`)

### Get User Workspaces
- **GET** `/api/workspaces`
- Response: Array of workspaces user has access to

### Get Workspace Details
- **GET** `/api/workspaces/:id`
- Response: Workspace with owner and subscription details

### Create Workspace
- **POST** `/api/workspaces`
- Body: `{ name, settings? }`
- Response: New workspace object

### Update Workspace
- **PUT** `/api/workspaces/:id`
- Body: `{ name?, settings? }`
- Response: Updated workspace

### Delete Workspace
- **DELETE** `/api/workspaces/:id`
- Response: `{ message }`

### Switch Workspace
- **POST** `/api/workspaces/:id/switch`
- Response: Workspace details with new context

---

## 4. Subscriptions (`/api/subscriptions`)

### Get Available Plans
- **GET** `/api/subscriptions/plans`
- Query: `includeInactive=true`
- Response: Array of subscription plans

### Get Plan Details
- **GET** `/api/subscriptions/plans/:planId`
- Response: Plan object

### Get Workspace Subscription
- **GET** `/api/subscriptions/:workspaceId`
- Response: Current subscription with plan details

### Create Subscription
- **POST** `/api/subscriptions/:workspaceId`
- Body: `{ planId, startDate?, endDate? }`
- Response: New subscription object

### Update Subscription
- **PUT** `/api/subscriptions/:workspaceId/:subscriptionId`
- Body: `{ status?, smsCreditsRemaining? }`
- Response: Updated subscription

### Cancel Subscription
- **POST** `/api/subscriptions/:workspaceId/:subscriptionId/cancel`
- Response: `{ message, subscription }`

### Add SMS Credits
- **POST** `/api/subscriptions/:workspaceId/:subscriptionId/credits`
- Body: `{ amount }`
- Response: Updated subscription with credit log

---

## 5. Contacts (`/api/contacts`)

### Get Contacts
- **GET** `/api/contacts/:workspaceId`
- Query: `search?, tags?, limit?, offset?`
- Response: `{ contacts[], total, limit, offset }`

### Get Contact by ID
- **GET** `/api/contacts/:workspaceId/:contactId`
- Response: Contact object

### Create Contact
- **POST** `/api/contacts/:workspaceId`
- Body: `{ phoneNumber, name?, email?, tags?, customFields? }`
- Response: New contact

### Update Contact
- **PUT** `/api/contacts/:workspaceId/:contactId`
- Body: `{ phoneNumber?, name?, email?, tags?, customFields? }`
- Response: Updated contact

### Delete Contact (Soft)
- **DELETE** `/api/contacts/:workspaceId/:contactId`
- Response: `{ message }`

### Import Contacts (CSV)
- **POST** `/api/contacts/:workspaceId/import`
- Body: `{ csvData, mapping }`
- Response: `{ imported, skipped, errors[] }`

### Export Contacts (CSV)
- **GET** `/api/contacts/:workspaceId/export`
- Response: CSV file download

---

## 6. Contact Groups (`/api/groups`)

### Get Groups
- **GET** `/api/groups/:workspaceId`
- Response: Array of groups with member counts

### Get Group by ID
- **GET** `/api/groups/:workspaceId/:groupId`
- Response: Group with members and contact details

### Create Group
- **POST** `/api/groups/:workspaceId`
- Body: `{ name, description? }`
- Response: New group

### Update Group
- **PUT** `/api/groups/:workspaceId/:groupId`
- Body: `{ name?, description? }`
- Response: Updated group

### Delete Group
- **DELETE** `/api/groups/:workspaceId/:groupId`
- Response: `{ message }`

### Add Contact to Group
- **POST** `/api/groups/:workspaceId/:groupId/members`
- Body: `{ contactId }`
- Response: New membership

### Bulk Add Contacts
- **POST** `/api/groups/:workspaceId/:groupId/members/bulk`
- Body: `{ contactIds[] }`
- Response: `{ message, addedCount, skippedCount }`

### Remove Contact from Group
- **DELETE** `/api/groups/:workspaceId/:groupId/members/:contactId`
- Response: `{ message }`

### Get Available Contacts
- **GET** `/api/groups/:workspaceId/:groupId/available-contacts`
- Response: Array of contacts not in group

---

## 7. Campaigns (`/api/campaigns`)

### Get Campaigns
- **GET** `/api/campaigns/:workspaceId`
- Query: `status?, limit?, offset?`
- Response: Array of campaigns

### Get Campaign by ID
- **GET** `/api/campaigns/:workspaceId/:campaignId`
- Response: Campaign with messages

### Create Campaign
- **POST** `/api/campaigns/:workspaceId`
- Body: `{ name, message, scheduledAt? }`
- Response: New campaign (draft status)

### Update Campaign
- **PUT** `/api/campaigns/:workspaceId/:campaignId`
- Body: `{ name?, message?, scheduledAt? }`
- Response: Updated campaign

### Delete Campaign
- **DELETE** `/api/campaigns/:workspaceId/:campaignId`
- Response: `{ message }`

### Send Campaign
- **POST** `/api/campaigns/:workspaceId/:campaignId/send`
- Body: `{ contactIds[], groupIds[]? }`
- Response: `{ message, campaign, messagesCreated }`

### Get Campaign Messages
- **GET** `/api/campaigns/:workspaceId/:campaignId/messages`
- Query: `status?, limit?, offset?`
- Response: Array of messages with status

---

## 8. Devices (`/api/devices`)

### Get Devices
- **GET** `/api/devices/:workspaceId`
- Response: Array of enrolled devices

### Get Device by ID
- **GET** `/api/devices/:workspaceId/:deviceId`
- Response: Device object

### Generate Enrollment Code
- **POST** `/api/devices/:workspaceId/enrollment-code`
- Response: `{ code, expiresAt }`

### Enroll Device (Mobile App)
- **POST** `/api/devices/enroll`
- Body: `{ code, name, phoneNumber?, model?, androidVersion? }`
- Response: `{ device, workspace, token }`

### Update Device
- **PUT** `/api/devices/:workspaceId/:deviceId`
- Body: `{ name?, status? }`
- Response: Updated device

### Sync Device Status (Mobile App)
- **POST** `/api/devices/:workspaceId/:deviceId/sync`
- Body: `{ batteryLevel?, signalStrength?, status? }`
- Response: Updated device

### Remove Device
- **DELETE** `/api/devices/:workspaceId/:deviceId`
- Response: `{ message }`

---

## 9. Conversations (`/api/conversations`)

### Get Conversations
- **GET** `/api/conversations/:workspaceId`
- Query: `unreadOnly?, assignedTo?, limit?, offset?`
- Response: Array of conversations

### Get Conversation by ID
- **GET** `/api/conversations/:workspaceId/:conversationId`
- Response: Conversation with messages and contact

### Get Conversation Messages
- **GET** `/api/conversations/:workspaceId/:conversationId/messages`
- Query: `limit?, offset?`
- Response: Array of messages

### Send Reply
- **POST** `/api/conversations/:workspaceId/:conversationId/reply`
- Body: `{ message }`
- Response: New outbound message

### Mark as Read
- **PUT** `/api/conversations/:workspaceId/:conversationId/read`
- Response: Updated conversation

### Assign Conversation
- **PUT** `/api/conversations/:workspaceId/:conversationId/assign`
- Body: `{ userId }`
- Response: Updated conversation

### Receive Inbound SMS (Mobile App)
- **POST** `/api/conversations/:workspaceId/inbound`
- Body: `{ phoneNumber, message, receivedAt }`
- Response: `{ conversation, message, contact }`

---

## 10. Analytics (`/api/analytics`)

### Get Dashboard Stats
- **GET** `/api/analytics/dashboard/:workspaceId`
- Query: `startDate?, endDate?`
- Response: Overview statistics

### Get Campaign Analytics
- **GET** `/api/analytics/campaigns/:workspaceId`
- Query: `limit?`
- Response: Array of campaigns with delivery rates

### Get Daily Message Stats
- **GET** `/api/analytics/messages/:workspaceId/daily`
- Query: `days?`
- Response: Array of daily statistics

### Get Device Stats
- **GET** `/api/analytics/devices/:workspaceId`
- Response: Array of device performance metrics

### Get Contact Engagement
- **GET** `/api/analytics/contacts/:workspaceId/engagement`
- Query: `limit?`
- Response: Array of contact engagement metrics

### Get Credits History
- **GET** `/api/analytics/credits/:workspaceId`
- Query: `limit?`
- Response: Array of credit transactions

### Get Response Time Metrics
- **GET** `/api/analytics/conversations/:workspaceId/response-time`
- Response: Average response time and conversation stats

### Export Campaign Report
- **GET** `/api/analytics/campaigns/:campaignId/export`
- Response: CSV file download

---

## 11. Billing (`/api/billing`)

### Get Billing Summary
- **GET** `/api/billing/:workspaceId/summary`
- Response: Subscription, billing totals, recent transactions

### Get Transaction History
- **GET** `/api/billing/:workspaceId/transactions`
- Query: `limit?`
- Response: Array of transactions

### Get Transaction Details
- **GET** `/api/billing/transactions/:transactionId`
- Response: Transaction with workspace and subscription

### Create Transaction
- **POST** `/api/billing/:workspaceId/transactions`
- Body: `{ amount, type, description?, subscriptionId?, paymentMethod?, metadata? }`
- Response: New transaction

### Update Transaction Status
- **PUT** `/api/billing/transactions/:transactionId/status`
- Body: `{ status, paymentReference? }`
- Response: Updated transaction (auto-adds credits if completed)

### Purchase Credits Top-up
- **POST** `/api/billing/:workspaceId/topup`
- Body: `{ credits, paymentMethod? }`
- Response: `{ transaction, message }`

### Request Refund
- **POST** `/api/billing/transactions/:transactionId/refund`
- Body: `{ reason? }`
- Response: `{ refund, message }`

### Generate Invoice
- **GET** `/api/billing/transactions/:transactionId/invoice`
- Response: Invoice object (PDF generation placeholder)

---

## 12. Leads/CRM (`/api/leads`)

### Get Leads
- **GET** `/api/leads/:workspaceId`
- Query: `status?, assignedTo?, search?, limit?, offset?`
- Response: `{ leads[], total, limit, offset }`

### Get Lead Stats
- **GET** `/api/leads/:workspaceId/stats`
- Response: `{ total, byStatus[] }`

### Get Lead by ID
- **GET** `/api/leads/:workspaceId/:leadId`
- Response: Lead with contact and assigned user

### Create Lead
- **POST** `/api/leads/:workspaceId`
- Body: `{ name, phoneNumber, email?, status?, source?, assignedTo?, value?, notes?, customFields? }`
- Response: New lead (auto-creates contact if needed)

### Update Lead
- **PUT** `/api/leads/:workspaceId/:leadId`
- Body: `{ name?, phoneNumber?, email?, status?, assignedTo?, value?, notes?, customFields? }`
- Response: Updated lead

### Delete Lead
- **DELETE** `/api/leads/:workspaceId/:leadId`
- Response: `{ message }`

### Convert Lead
- **POST** `/api/leads/:workspaceId/:leadId/convert`
- Body: `{ notes? }`
- Response: `{ lead, message }`

### Assign Lead
- **PUT** `/api/leads/:workspaceId/:leadId/assign`
- Body: `{ userId }`
- Response: Updated lead

### Bulk Update Lead Status
- **PUT** `/api/leads/:workspaceId/bulk/status`
- Body: `{ leadIds[], status }`
- Response: `{ message, updatedCount }`

---

## Database Schema

### Core Tables
1. **users** - User accounts
2. **workspaces** - Multi-tenant workspaces
3. **workspace_users** - Workspace membership
4. **plans** - Subscription plans
5. **subscriptions** - Active subscriptions
6. **contacts** - Contact database
7. **contact_groups** - Contact grouping
8. **contact_group_members** - Group membership
9. **campaigns** - SMS campaigns
10. **messages** - Individual SMS messages
11. **devices** - Enrolled Android devices
12. **conversations** - Two-way SMS threads
13. **conversation_messages** - Conversation history
14. **leads** - CRM lead pipeline
15. **transactions** - Billing transactions
16. **credits_log** - SMS credits audit trail

### Key Features
- Multi-tenant with workspace isolation
- Soft delete for contacts (`isActive` flag)
- Device enrollment with 6-char alphanumeric codes
- Campaign queue system with status tracking
- Two-way conversations with assignment
- Credit-based billing with transaction log
- Lead pipeline with conversion tracking

---

## Error Responses

All endpoints return standard error format:
```json
{
  "message": "Error description"
}
```

### Common HTTP Status Codes
- `200` OK - Success
- `201` Created - Resource created
- `400` Bad Request - Invalid input
- `401` Unauthorized - Missing/invalid token
- `403` Forbidden - Insufficient permissions
- `404` Not Found - Resource doesn't exist
- `500` Internal Server Error - Server error

---

## Workflow Examples

### 1. Send Campaign
```
1. POST /api/campaigns/:workspaceId (create draft)
2. PUT /api/campaigns/:workspaceId/:campaignId (edit)
3. POST /api/campaigns/:workspaceId/:campaignId/send (queue messages)
4. GET /api/campaigns/:workspaceId/:campaignId/messages (track status)
```

### 2. Device Enrollment
```
1. POST /api/devices/:workspaceId/enrollment-code (generate code)
2. POST /api/devices/enroll (mobile app enrolls with code)
3. POST /api/devices/:workspaceId/:deviceId/sync (periodic sync)
```

### 3. Two-Way Conversation
```
1. POST /api/conversations/:workspaceId/inbound (mobile receives SMS)
2. GET /api/conversations/:workspaceId (user sees unread)
3. GET /api/conversations/:workspaceId/:conversationId/messages (read thread)
4. POST /api/conversations/:workspaceId/:conversationId/reply (send reply)
5. PUT /api/conversations/:workspaceId/:conversationId/read (mark read)
```

---

## Environment Variables

```env
# Server
PORT=5000
NODE_ENV=development

# Database
DATABASE_URL=postgresql://user:pass@host:5432/textblast

# JWT
JWT_SECRET=your-secret-key
JWT_EXPIRES_IN=7d

# CORS
CORS_ORIGIN=http://localhost:5173
```

---

## Next Steps for Implementation

### Backend TODO:
- [ ] Create Drizzle migration files from schema
- [ ] Run migrations on Neon PostgreSQL
- [ ] Test all endpoints with Postman/Thunder Client
- [ ] Add rate limiting middleware
- [ ] Add input validation middleware (Zod)
- [ ] Implement email service (verification, notifications)
- [ ] Implement payment gateway integration (PayMongo/Xendit)
- [ ] Add WebSocket support for real-time updates
- [ ] Set up background job queue (BullMQ) for SMS sending
- [ ] Add comprehensive error logging (Winston)

### Mobile App TODO:
- [ ] Implement device enrollment flow
- [ ] Background service for SMS sending
- [ ] SMS receiver for inbound messages
- [ ] Periodic sync with backend
- [ ] Battery optimization
- [ ] Notification for new campaigns

### Frontend TODO:
- [ ] Dashboard with analytics
- [ ] Contact management UI
- [ ] Campaign composer
- [ ] Conversation inbox
- [ ] Device management
- [ ] Billing and subscription pages
- [ ] User/workspace management
- [ ] Lead pipeline kanban board
