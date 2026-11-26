import { authenticateDevice } from '../middleware/device-auth.middleware.js'
import { bindLegacyDevice } from '../middleware/legacy-device.middleware.js'
import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getConversations,
  deleteConversations,
  getConversationById,
  deleteConversationMessages,
  createConversation,
  sendMessage,
  receiveMessage,
  markAsRead,
  assignConversation,
} from '../controllers/conversation.controller.js'

const router = Router()

// Public route (for mobile app to send inbound messages)
router.post('/receive', authenticateDevice, bindLegacyDevice, receiveMessage)

// Authenticated routes
router.get('/', authenticate, getConversations)
router.delete('/', authenticate, deleteConversations)
router.delete('/:id/messages', authenticate, deleteConversationMessages)
router.get('/:id', authenticate, getConversationById)
router.post('/', authenticate, createConversation)
router.post('/:id/send', authenticate, sendMessage)
router.put('/:id/read', authenticate, markAsRead)
router.put('/:id/assign', authenticate, assignConversation)

export default router
