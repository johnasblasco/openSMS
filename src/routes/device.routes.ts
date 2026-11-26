import { authenticateDevice } from '../middleware/device-auth.middleware.js'
import { bindLegacyDevice } from '../middleware/legacy-device.middleware.js'
import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getDevices,
  resumeSim,
  queueSimTest,
  getDeviceById,
  generateEnrollment,
  enrollDevice,
  updateDeviceStatus,
  updateDevice,
  deleteDevice,
  syncDevice,
  updateMessageStatus,
} from '../controllers/device.controller.js'

const router = Router()

// Public routes (for mobile app)
router.post('/enroll', enrollDevice)
router.post('/:id/sync', authenticateDevice, bindLegacyDevice, syncDevice)
router.put('/:id/status', authenticateDevice, bindLegacyDevice, updateDeviceStatus)
router.put('/:deviceId/messages/:messageId/status', authenticateDevice, bindLegacyDevice, updateMessageStatus)

// Authenticated routes (for web dashboard)
router.post('/:id/sim-test', authenticate, queueSimTest)
router.post('/:id/sims/:slot/resume', authenticate, resumeSim)
router.get('/', authenticate, getDevices)
router.get('/:id', authenticate, getDeviceById)
router.post('/generate-enrollment', authenticate, generateEnrollment)
router.put('/:id', authenticate, updateDevice)
router.delete('/:id', authenticate, deleteDevice)

export default router
