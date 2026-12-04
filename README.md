# TextBlast.ph Backend API

Multi-tenant SMS marketing platform backend built with Node.js, Express, and PostgreSQL (Drizzle ORM).

## 🚀 Features

- **Multi-tenant Architecture**: Workspace-based isolation for customers
- **Authentication & Authorization**: JWT-based auth with role-based access control
- **SMS Campaign Management**: Create, schedule, and track SMS campaigns
- **Contact Database**: Import, organize, and segment contacts with groups
- **Device Management**: Android app enrollment and multi-device support
- **Two-Way Conversations**: Unified inbox for SMS replies
- **CRM/Lead Pipeline**: Track and convert leads through sales funnel
- **Analytics & Reporting**: Campaign performance, delivery rates, engagement metrics
- **Billing & Subscriptions**: Credit-based billing with transaction tracking
- **Real-time Sync**: Device status updates and message delivery tracking

## 📁 Project Structure

```
Backend/
├── src/
│   ├── controllers/      # Business logic
│   │   ├── auth.controller.ts
│   │   ├── user.controller.ts
│   │   ├── workspace.controller.ts
│   │   ├── subscription.controller.ts
│   │   ├── contact.controller.ts
│   │   ├── group.controller.ts
│   │   ├── campaign.controller.ts
│   │   ├── device.controller.ts
│   │   ├── conversation.controller.ts
│   │   ├── analytics.controller.ts
│   │   ├── billing.controller.ts
│   │   └── lead.controller.ts
│   ├── routes/          # API endpoints
│   ├── db/              # Database configuration
│   │   ├── index.ts     # Drizzle client
│   │   └── schema.ts    # Database schema & relations
│   ├── middleware/      # Express middleware
│   │   └── auth.middleware.ts
│   ├── utils/           # Helper functions
│   └── server.ts        # Express app entry point
├── .env.example         # Environment variables template
├── API_DOCUMENTATION.md # Complete API reference
├── package.json
└── tsconfig.json
```

## 🛠️ Tech Stack

- **Runtime**: Node.js 20+
- **Framework**: Express.js
- **Language**: TypeScript
- **Database**: PostgreSQL (Neon)
- **ORM**: Drizzle ORM
- **Authentication**: JWT + bcryptjs
- **Validation**: (TODO: Zod)
- **Environment**: dotenv

## 📦 Installation

1. **Clone and navigate to backend**
```bash
cd Backend
```

2. **Install dependencies**
```bash
npm install
```

3. **Set up environment variables**
```bash
cp .env.example .env
```

Edit `.env`:
```env
# Server
PORT=5000
NODE_ENV=development

# Database (Neon PostgreSQL)
DATABASE_URL=postgresql://user:password@host:5432/textblast

# JWT
JWT_SECRET=your-super-secret-jwt-key-change-this
JWT_EXPIRES_IN=7d

# CORS
CORS_ORIGIN=http://localhost:5173
```

4. **Generate database migrations**
```bash
npm run db:generate
```

5. **Run migrations**
```bash
npm run db:migrate
```

6. **Start development server**
```bash
npm run dev
```

Server will run on `http://localhost:5000`

## 📜 Available Scripts

```json
{
  "dev": "tsx watch src/server.ts",
  "build": "tsc",
  "start": "node dist/server.js",
  "db:generate": "drizzle-kit generate",
  "db:migrate": "drizzle-kit migrate",
  "db:studio": "drizzle-kit studio"
}
```

## 🗃️ Database Schema

### Core Tables (16 tables)
1. **users** - User accounts with role-based access
2. **workspaces** - Multi-tenant workspace isolation
3. **workspace_users** - Many-to-many workspace membership
4. **plans** - Subscription plan definitions
5. **subscriptions** - Active workspace subscriptions
6. **contacts** - Contact database with soft delete
7. **contact_groups** - Contact segmentation
8. **contact_group_members** - Group membership mapping
9. **campaigns** - SMS campaign records
10. **messages** - Individual SMS message queue
11. **devices** - Enrolled Android devices
12. **conversations** - Two-way SMS threads
13. **conversation_messages** - Conversation message history
14. **leads** - CRM lead pipeline
15. **transactions** - Billing transaction log
16. **credits_log** - SMS credits audit trail

### Key Features
- **Multi-tenancy**: All customer data isolated by `workspace_id`
- **Soft Deletes**: Contacts use `isActive` flag
- **Relationships**: Drizzle relations for `.with()` queries
- **Enums**: PostgreSQL enums for status fields
- **Timestamps**: Auto-managed `createdAt` and `updatedAt`
- **JSONB Fields**: Flexible metadata and custom fields

## 🔐 Authentication Flow

1. **Register**: `POST /api/auth/register`
   - Creates user account
   - Returns JWT token

2. **Login**: `POST /api/auth/login`
   - Validates credentials
   - Returns JWT token

3. **Protected Routes**: Include JWT in header
   ```
   Authorization: Bearer <token>
   ```

4. **Token Payload**:
   ```typescript
   {
     userId: string,
     email: string,
     role: 'super_admin' | 'admin' | 'user'
   }
   ```

## 📊 API Endpoints Overview

### Module Breakdown
- **Auth** (2 endpoints): Register, Login
- **Users** (7 endpoints): Profile, Password, Workspace members
- **Workspaces** (6 endpoints): CRUD, Switch
- **Subscriptions** (8 endpoints): Plans, Subscribe, Credits
- **Contacts** (7 endpoints): CRUD, Import, Export
- **Groups** (9 endpoints): CRUD, Members, Bulk operations
- **Campaigns** (7 endpoints): CRUD, Send, Messages
- **Devices** (7 endpoints): Enrollment, Sync, Management
- **Conversations** (7 endpoints): Inbox, Reply, Assignment
- **Analytics** (8 endpoints): Dashboard, Reports, Export
- **Billing** (8 endpoints): Transactions, Top-up, Invoices
- **Leads** (10 endpoints): CRM pipeline, Convert, Bulk update

**Total**: 86+ API endpoints

See [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) for complete reference.

## 🔄 Key Workflows

### 1. Send SMS Campaign
```
1. Create campaign (draft)
2. Add recipients (contacts/groups)
3. Send campaign → creates message queue
4. Devices pull and send messages
5. Track delivery status
```

### 2. Device Enrollment
```
1. Generate 6-char enrollment code
2. Mobile app enters code
3. Device enrolled to workspace
4. Begins syncing and sending messages
```

### 3. Two-Way Conversation
```
1. Customer replies to SMS
2. Device forwards to backend (inbound)
3. Shows in conversation inbox
4. User replies via web
5. Device sends reply (outbound)
```

### 4. Lead Conversion
```
1. Inbound SMS creates lead
2. Assign to sales rep
3. Move through pipeline (new → contacted → qualified)
4. Convert to customer
5. Track in CRM analytics
```

## 🚦 Status Enums

### User Roles
- `super_admin` - Platform administrator
- `admin` - Workspace administrator
- `user` - Regular workspace member

### Subscription Status
- `trial` - Trial period
- `active` - Active subscription
- `cancelled` - Cancelled by user
- `expired` - Expired subscription

### Message Status
- `pending` - Created, not queued
- `queued` - Queued for sending
- `sent` - Sent by device
- `delivered` - Delivered to recipient
- `failed` - Failed to send

### Device Status
- `active` - Online and sending
- `inactive` - Enrolled but not active
- `offline` - Lost connection

### Lead Status
- `new` - Just created
- `contacted` - Initial contact made
- `qualified` - Qualified lead
- `converted` - Converted to customer
- `lost` - Lost/closed

## 🔧 Configuration

### CORS
Configure allowed origins in `.env`:
```env
CORS_ORIGIN=http://localhost:5173,https://app.textblast.ph
```

### JWT Expiration
```env
JWT_EXPIRES_IN=7d  # 7 days
```

### Database Pool
Neon PostgreSQL automatically manages connections.

## 📝 TODO

### High Priority
- [ ] Run Drizzle migrations on Neon PostgreSQL
- [ ] Add input validation with Zod
- [ ] Implement rate limiting
- [ ] Add comprehensive error logging (Winston)
- [ ] Email service integration (SendGrid/AWS SES)
- [ ] Payment gateway (PayMongo/Xendit)

### Medium Priority
- [ ] WebSocket for real-time updates
- [ ] Background job queue (BullMQ) for SMS distribution
- [ ] Redis caching for frequently accessed data
- [ ] API request logging and monitoring
- [ ] Automated testing (Jest/Vitest)
- [ ] API versioning (/v1/)

### Low Priority
- [ ] GraphQL API option
- [ ] OpenAPI/Swagger documentation
- [ ] Database backups automation
- [ ] Performance profiling
- [ ] Load testing

## 🐛 Debugging

### View Database with Drizzle Studio
```bash
npm run db:studio
```
Opens UI at `https://local.drizzle.studio`

### Check Server Health
```bash
curl http://localhost:5000/health
```

### Common Issues

**Database Connection Failed**
- Verify `DATABASE_URL` in `.env`
- Check Neon dashboard for connection string
- Ensure IP is whitelisted in Neon

**JWT Authentication Failed**
- Check `JWT_SECRET` is set
- Verify token in Authorization header
- Check token hasn't expired

**CORS Errors**
- Add frontend URL to `CORS_ORIGIN`
- Include `credentials: true` in frontend fetch

## 📄 License

Proprietary - TextBlast.ph © 2024

## 👥 Team

- **Backend Lead**: [Your Name]
- **Project**: TextBlast.ph SMS Marketing Platform

## 📞 Support

For questions or issues, contact the development team.

---

**Status**: ✅ Backend API Implementation Complete
**Last Updated**: 2024
**Version**: 1.0.0

## Use OpenSMS from another application

Open **/connect** on your OpenSMS server to pair a phone and create an app key. [Developer reference](docs/connect-reference.html)

For a dedicated conversational SMS installation, set `OPENSMS_REPLY_GAP_SECONDS=5` in the OpenSMS backend to shorten the gap between one-to-one replies. The setting accepts whole seconds from 5 to 3600. When unset, OpenSMS uses the SIM's existing reply pacing. Campaign pacing and an already scheduled cooldown still apply. Android job polling and carrier delivery add their own timing.

Pair a gateway phone with the clinic's OpenSMS workspace and select its active SIM. Give each clinic a dedicated workspace and sending line. An integration can read incoming SMS for its entire configured line, including messages started outside the dental app. Replies for which Android reports no SIM slot are excluded from the integration inbox.

Anyone can register through `POST /api/auth/register` and sign in through `POST /api/auth/login`. The public `GET /api/v1/sms` endpoint lists the onboarding routes. Create a workspace and pair your own phone. As its owner, use your login bearer token to call `POST /api/v1/sms/keys` with JSON containing `workspaceId`, `deviceId`, and `simSlot` (1 or 2). Save the returned `key` and `id`. To disconnect one app, call `DELETE /api/v1/sms/keys/{id}` with your owner token. Each app can have a separate key. Existing operator-configured credentials remain supported.

Store the original key in the calling application's backend environment. From that backend, call the OpenSMS HTTPS origin with `Authorization: Bearer <key>`. The browser calls your application's authenticated backend.

| Method and path | Behavior |
|---|---|
| POST /api/v1/sms/messages | Send JSON containing `to` in international format, `message`, and `requestId` (UUID). Save one UUID per intended SMS and reuse it on retry. HTTP 202 returns the queued job ID. |
| GET /api/v1/sms/messages/{id} | Read the job status for the configured line. |
| GET /api/v1/sms/inbox?page=1&limit=50 | Read replies newest first. Poll and deduplicate on message ID. Page through older results until reaching a previously processed ID. |

For example, a dental backend can enqueue an appointment reminder with the following request. Its gateway phone sends using its SIM balance or carrier plan.

```js
const response = await fetch(new URL('/api/v1/sms/messages', process.env.OPENSMS_URL), {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.OPENSMS_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    to: patient.phoneInternational,
    message: 'Your dental appointment is tomorrow at 10 AM. Reply to confirm.',
    requestId: reminder.smsRequestId,
  }),
})
if (!response.ok) throw new Error('OpenSMS returned ' + response.status)
const { id } = await response.json()
```
