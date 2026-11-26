import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getContacts,
  getContactById,
  createContact,
  updateContact,
  deleteContact,
  importContacts,
  searchContacts,
  getContactStats,
} from '../controllers/contact.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Contact CRUD
router.get('/', getContacts)
router.get('/search', searchContacts)
router.get('/stats/:workspaceId', getContactStats)
router.get('/:id', getContactById)
router.post('/', createContact)
router.put('/:id', updateContact)
router.delete('/:id', deleteContact)

// Bulk operations
router.post('/import', importContacts)

export default router
