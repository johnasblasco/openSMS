import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import { authenticateDevice } from '../middleware/deviceAuth.middleware.js'
import {
  generatePairingQR,
  exchangePairingCode,
  refreshDeviceToken,
  unpairDevice,
  getPairingStatus,
} from '../controllers/pairing.controller.js'

const router = Router()

// Web dashboard routes (require user authentication)
router.post('/generate', authenticate, generatePairingQR)
router.get('/:code/status', authenticate, getPairingStatus)

// Mobile app routes (public or device auth)
router.post('/exchange', exchangePairingCode) // Public - no auth
router.post('/token/refresh', refreshDeviceToken) // Public - uses refresh token
router.post('/me/unpair', authenticateDevice, unpairDevice) // Requires device auth

export default router
