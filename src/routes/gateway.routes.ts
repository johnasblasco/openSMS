import { Router } from 'express'
import {
  claimJobs,
  acknowledgeJobs,
  syncOutboundStatus,
  syncInboundMessages,
  heartbeat,
} from '../controllers/gateway.controller.js'
import { authenticateDevice } from '../middleware/device-auth.middleware.js'
import { idempotency } from '../middleware/idempotency.middleware.js'

const router = Router()

// Apply device authentication to all routes
router.use(authenticateDevice)

// Gateway job endpoints (requires device auth token)
router.post('/jobs/claim', claimJobs)
router.post('/jobs/ack', idempotency({ required: false }), acknowledgeJobs)

// Status and message sync (requires device auth token + idempotency)
router.post('/sync-outbound-status', idempotency({ required: false }), syncOutboundStatus)
router.post('/sync-inbound-messages', idempotency({ required: false }), syncInboundMessages)

// Heartbeat (requires device auth token)
router.post('/heartbeat', heartbeat)

export default router
