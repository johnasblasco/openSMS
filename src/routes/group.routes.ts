import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getGroups,
  getGroupById,
  createGroup,
  updateGroup,
  deleteGroup,
  addContactToGroup,
  removeContactFromGroup,
  bulkAddContactsToGroup,
  getAvailableContacts,
} from '../controllers/group.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Group management
router.get('/:workspaceId', getGroups)
router.get('/:workspaceId/:groupId', getGroupById)
router.post('/:workspaceId', createGroup)
router.put('/:workspaceId/:groupId', updateGroup)
router.delete('/:workspaceId/:groupId', deleteGroup)

// Group members
router.post('/:workspaceId/:groupId/members', addContactToGroup)
router.post('/:workspaceId/:groupId/members/bulk', bulkAddContactsToGroup)
router.delete('/:workspaceId/:groupId/members/:contactId', removeContactFromGroup)
router.get('/:workspaceId/:groupId/available-contacts', getAvailableContacts)

export default router
