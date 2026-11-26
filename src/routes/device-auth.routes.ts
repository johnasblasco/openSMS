import { Router } from 'express'
import {
  exchangePairingCode,
  refreshToken,
  unpairDevice,
} from '../controllers/gateway.controller.js'
import { authenticateDevice } from '../middleware/device-auth.middleware.js'
import { idempotency } from '../middleware/idempotency.middleware.js'

const router = Router()

// Device authentication endpoints (no auth required - uses pairing code or refresh token)
router.post('/exchange', idempotency({ required: false }), exchangePairingCode)
router.post('/token/refresh', refreshToken)

// Device management (requires device auth token)
router.post('/me/unpair', authenticateDevice, unpairDevice)

export default router
