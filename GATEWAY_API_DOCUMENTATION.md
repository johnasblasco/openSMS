# Gateway API Documentation

Complete implementation of the TextBlast Gateway API for Android device communication.

## Base URL

```
Production: https://api.textblast.ph/api/v1
Development: http://localhost:5000/api/v1
```

## Overview

The Gateway API enables Android devices to:
- Authenticate and pair with workspaces
- Claim and send SMS jobs
- Report message status in batches
- Receive inbound messages
- Maintain heartbeat and configuration sync

## Authentication

All gateway endpoints (except `/devices/exchange` and `/devices/token/refresh`) require JWT authentication.

**Header Format:**
```
Authorization: Bearer <access_token>
```

**Token Expiry:**
- Access Token: 1 hour
- Refresh Token: 30 days

---

## Endpoints

### 1. Device Authentication

#### POST `/devices/exchange`

Exchange a pairing code for access/refresh tokens.

**Request:**
```json
{
  "pairing_code": "ABC123XY",
  "device": {
    "model": "Samsung Galaxy S21",
    "manufacturer": "Samsung",
    "os_version": "13",
    "app_version": "1.0.0"
  }
}
```

**Headers:**
```
Idempotency-Key: unique-key-123 (optional)
```

**Response (200):**
```json
{
  "device_id": "550e8400-e29b-41d4-a716-446655440000",
  "workspace": {
    "id": "660e8400-e29b-41d4-a716-446655440000",
    "name": "My Company"
  },
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Error Responses:**
- `400` - Missing pairing_code or device info
- `404` - Invalid or expired pairing code
- `410` - Pairing code already used

---

#### POST `/devices/token/refresh`

Refresh an expired access token using a refresh token.

**Request:**
```json
{
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Response (200):**
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Error Responses:**
- `400` - Missing refresh_token
- `401` - Invalid or expired refresh token
- `403` - Device not found or removed

---

#### POST `/devices/me/unpair`

Unpair device and revoke all tokens.

**Headers:**
```
Authorization: Bearer <access_token>
```

**Response (200):**
```json
{
  "message": "Device unpaired successfully"
}
```

**Error Responses:**
- `401` - Unauthorized (invalid/missing token)

---

### 2. Job Management

#### POST `/gateway/jobs/claim`

Claim pending jobs from the queue.

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request:**
```json
{
  "campaign_limit": 3,
  "reply_limit": 5
}
```

**Response (200):**
```json
{
  "jobs": [
    {
      "job_id": "550e8400-e29b-41d4-a716-446655440000",
      "to": "+639171234567",
      "body": "Hello! This is a test message.",
      "sim_slot": 1,
      "kind": "campaign"
    },
    {
      "job_id": "660e8400-e29b-41d4-a716-446655440001",
      "to": "+639181234567",
      "body": "Reply to your inquiry",
      "sim_slot": 2,
      "kind": "reply"
    }
  ]
}
```

**Notes:**
- Jobs are claimed for 5 minutes. Must be acknowledged within this time.
- Respects paused and missing SIM states. The backend no longer enforces a daily SIM quota.
- Returns empty array if no jobs available

**Error Responses:**
- `401` - Unauthorized

---

#### POST `/gateway/jobs/ack`

Acknowledge claimed jobs (confirm device received them).

**Headers:**
```
Authorization: Bearer <access_token>
Idempotency-Key: unique-key-456 (optional)
```

**Request:**
```json
{
  "job_ids": [
    "550e8400-e29b-41d4-a716-446655440000",
    "660e8400-e29b-41d4-a716-446655440001"
  ]
}
```

**Response (200):**
```json
{
  "accepted_job_ids": [
    "550e8400-e29b-41d4-a716-446655440000",
    "660e8400-e29b-41d4-a716-446655440001"
  ],
  "rejected_job_ids": []
}
```

**Notes:**
- Only jobs claimed by this device can be acknowledged
- Acknowledged jobs have 10 minutes to complete before being retracted

**Error Responses:**
- `400` - Invalid job_ids (must be non-empty array)
- `401` - Unauthorized

---

### 3. Status & Message Sync

#### POST `/gateway/sync-outbound-status`

Batch sync outbound SMS status events (up to 50 per request).

**Headers:**
```
Authorization: Bearer <access_token>
Idempotency-Key: unique-key-789 (optional)
```

**Request:**
```json
{
  "events": [
    {
      "event_id": "evt_550e8400",
      "job_id": "550e8400-e29b-41d4-a716-446655440000",
      "status": "sent",
      "device_time": "2026-10-22T10:30:00Z"
    },
    {
      "event_id": "evt_660e8400",
      "job_id": "660e8400-e29b-41d4-a716-446655440001",
      "status": "delivered",
      "device_time": "2026-10-22T10:31:00Z"
    },
    {
      "event_id": "evt_770e8400",
      "job_id": "770e8400-e29b-41d4-a716-446655440002",
      "status": "failed",
      "error_code": "NO_SERVICE",
      "parts_total": 1,
      "parts_ok": 0,
      "device_time": "2026-10-22T10:32:00Z"
    }
  ]
}
```

**Status Values:**
- `sending` - Device is sending
- `sent` - Carrier accepted
- `delivered` - Delivered to recipient
- `failed` - Failed to send
- `unknown` - Unknown state (device killed)

**Error Codes:**
- `SIM_DAILY_CAP` - SIM daily limit reached
- `SIM_PAUSED_NO_LOAD` - SIM paused (no load)
- `SIM_MISSING` - SIM not found
- `PERMISSION_DENIED` - SMS permission denied
- `NO_SERVICE` - No network service
- `RADIO_OFF` - Airplane mode or radio off
- `NULL_PDU` - Android returned null PDU
- `LIMIT_EXCEEDED` - Rate limit exceeded
- `GENERIC` - Generic error
- `OTHER` - Other error

**Response (200):**
```json
{
  "message": "Status synced successfully"
}
```

**Notes:**
- Duplicate events (same event_id) are ignored
- Limit: 50 events per request
- Events are idempotent by event_id

**Error Responses:**
- `400` - Invalid events array
- `401` - Unauthorized

---

#### POST `/gateway/sync-inbound-messages`

Batch sync inbound SMS messages (up to 50 per request).

**Headers:**
```
Authorization: Bearer <access_token>
Idempotency-Key: unique-key-101 (optional)
```

**Request:**
```json
{
  "messages": [
    {
      "message_id": "msg_550e8400",
      "from": "+639171234567",
      "body": "Thanks for the update!",
      "sim_slot": 1,
      "received_at": "2026-10-22T10:25:00Z"
    },
    {
      "message_id": "msg_660e8400",
      "from": "+639181234567",
      "body": "When will you deliver?",
      "sim_slot": 2,
      "received_at": "2026-10-22T10:26:00Z"
    }
  ]
}
```

**Response (200):**
```json
{
  "message": "Inbound messages synced successfully"
}
```

**Notes:**
- Duplicate messages (same message_id) are ignored
- Limit: 50 messages per request
- Automatically creates/updates conversations
- Messages are idempotent by message_id

**Error Responses:**
- `400` - Invalid messages array
- `401` - Unauthorized

---

### 4. Heartbeat

#### POST `/gateway/heartbeat`

Send device heartbeat with status and receive configuration.

**Headers:**
```
Authorization: Bearer <access_token>
```

**Request:**
```json
{
  "battery": {
    "level": 85,
    "charging": false
  },
  "network": {
    "type": "wifi",
    "connected": true
  },
  "sims": [
    {
      "slot": 1,
      "carrier": "Globe",
      "signal_level": 4
    },
    {
      "slot": 2,
      "carrier": "Smart",
      "signal_level": 3
    }
  ],
  "permissions": {
    "sms": true,
    "phone": true,
    "contacts": false
  },
  "queue": {
    "pending": 5,
    "sending": 2
  },
  "device_time": "2026-10-22T10:30:00Z"
}
```

**Response (200):**
```json
{
  "poll_interval_s": 10,
  "sim_limits": [
    {
      "slot": 1,
      "min_gap_s": 45,
      "max_gap_s": 90,
      "daily_cap": 150,
      "sent_today": 42,
      "paused": false
    },
    {
      "slot": 2,
      "min_gap_s": 45,
      "max_gap_s": 90,
      "daily_cap": 150,
      "sent_today": 38,
      "paused": false
    }
  ]
}
```

**Notes:**
- Heartbeat should be sent every `poll_interval_s` seconds
- Updates device status to "active"
- Devices without heartbeat for 5 minutes are marked "offline"

**Error Responses:**
- `401` - Unauthorized

---

## Rate Limiting & SIM Limits

### Per-SIM Configuration

Each SIM has individual rate limiting:

- **min_gap_s**: Minimum seconds between messages (default: 45s)
- **max_gap_s**: Maximum seconds between messages (default: 90s)
- **daily_cap**: Legacy compatibility field; returns `2147483647` and is not enforced by the backend
- **sent_today**: Current count (resets at midnight)
- **paused**: Whether SIM is paused

### Behavior

- Device randomizes delay between min_gap_s and max_gap_s
- Jobs are not blocked by `sent_today`; device spacing and paused/missing SIM checks still apply
- Paused SIMs don't receive jobs
- Daily counters reset at midnight (server timezone)

---

## Idempotency

The API supports idempotency via the `Idempotency-Key` header.

**Supported Endpoints:**
- `/devices/exchange`
- `/gateway/jobs/ack`
- `/gateway/sync-outbound-status`
- `/gateway/sync-inbound-messages`

**Behavior:**
- Same key + endpoint within 24 hours returns cached response
- Prevents duplicate processing
- Keys expire after 24 hours

**Example:**
```
Idempotency-Key: device-001_20261022_103000_sync
```

---

## Job Lifecycle

```
pending → claimed → acked → sending → sent → delivered
                                          ↓
                                       failed
```

### Timeouts

- **Claim timeout**: 5 minutes (if not acknowledged, returns to pending)
- **Ack timeout**: 10 minutes (if not status update, marked as retracted)

### Cleanup

Background jobs run every 5 minutes to:
- Retract stale claimed jobs (>5 min)
- Retract stale acknowledged jobs (>10 min)
- Mark devices offline (no heartbeat >5 min)
- Cleanup expired tokens, keys, pairing codes

---

## Error Handling

### Standard Error Response

```json
{
  "error": "Error type",
  "message": "Human-readable error message"
}
```

### HTTP Status Codes

- `200` - Success
- `400` - Bad Request (invalid input)
- `401` - Unauthorized (invalid/expired token)
- `403` - Forbidden (device removed/inactive)
- `404` - Not Found (pairing code not found)
- `410` - Gone (pairing code already used)
- `500` - Internal Server Error

---

## Testing with Postman

### 1. Setup Environment

Create a Postman environment with:
- `base_url`: `http://localhost:5000/api/v1`
- `access_token`: (will be set after exchange)
- `refresh_token`: (will be set after exchange)
- `device_id`: (will be set after exchange)

### 2. Get Pairing Code

First, create a pairing code via the admin panel or database:

```sql
INSERT INTO pairing_codes (workspace_id, code, api_base_url, expires_at)
VALUES (
  'your-workspace-id',
  'TEST1234',
  'http://localhost:5000/api/v1',
  NOW() + INTERVAL '1 hour'
);
```

### 3. Exchange Pairing Code

**Request:**
```
POST {{base_url}}/devices/exchange
Content-Type: application/json

{
  "pairing_code": "TEST1234",
  "device": {
    "model": "Samsung Galaxy S21",
    "manufacturer": "Samsung",
    "os_version": "13",
    "app_version": "1.0.0"
  }
}
```

**Tests Script:**
```javascript
pm.test("Status is 200", () => pm.response.to.have.status(200));
const response = pm.response.json();
pm.environment.set("access_token", response.access_token);
pm.environment.set("refresh_token", response.refresh_token);
pm.environment.set("device_id", response.device_id);
```

### 4. Claim Jobs

**Request:**
```
POST {{base_url}}/gateway/jobs/claim
Authorization: Bearer {{access_token}}
Content-Type: application/json

{
  "campaign_limit": 5,
  "reply_limit": 5
}
```

### 5. Acknowledge Jobs

**Request:**
```
POST {{base_url}}/gateway/jobs/ack
Authorization: Bearer {{access_token}}
Idempotency-Key: test-ack-{{$timestamp}}
Content-Type: application/json

{
  "job_ids": ["job-id-from-claim-response"]
}
```

### 6. Sync Status

**Request:**
```
POST {{base_url}}/gateway/sync-outbound-status
Authorization: Bearer {{access_token}}
Idempotency-Key: test-status-{{$timestamp}}
Content-Type: application/json

{
  "events": [
    {
      "event_id": "evt-{{$timestamp}}",
      "job_id": "job-id-from-claim",
      "status": "sent",
      "device_time": "{{$isoTimestamp}}"
    }
  ]
}
```

### 7. Heartbeat

**Request:**
```
POST {{base_url}}/gateway/heartbeat
Authorization: Bearer {{access_token}}
Content-Type: application/json

{
  "battery": { "level": 85, "charging": false },
  "network": { "type": "wifi", "connected": true },
  "sims": [
    { "slot": 1, "carrier": "Globe", "signal_level": 4 },
    { "slot": 2, "carrier": "Smart", "signal_level": 3 }
  ],
  "permissions": { "sms": true, "phone": true },
  "queue": { "pending": 0, "sending": 0 },
  "device_time": "{{$isoTimestamp}}"
}
```

---

## Implementation Notes

### Database Tables

- **jobs**: SMS job queue
- **sim_limits**: Per-SIM rate limiting
- **status_events**: Audit trail of status changes
- **inbound_messages**: Received SMS storage
- **device_tokens**: JWT token storage
- **pairing_codes**: One-time pairing codes
- **idempotency_keys**: Duplicate prevention

### Services

- **job-queue.service**: Job creation, batch operations, lifecycle management
- **background-jobs.service**: Cleanup, maintenance, daily resets

### Middleware

- **device-auth.middleware**: JWT authentication
- **idempotency.middleware**: Duplicate request prevention

---

## Support

For issues or questions:
- API Contract: See `API_CONTRACT.md`
- Implementation Plan: See `GATEWAY_API_IMPLEMENTATION_PLAN.md`
- Schema: See `src/db/schema.ts`
