import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getCurrentUser,
  updateCurrentUser,
  changePassword,
  getWorkspaceUsers,
  inviteUserToWorkspace,
  updateWorkspaceUserRole,
  removeUserFromWorkspace,
} from '../controllers/user.controller.js'

const router = Router()

// Current user routes
router.get('/me', authenticate, getCurrentUser)
router.put('/me', authenticate, updateCurrentUser)
router.put('/me/password', authenticate, changePassword)

// Workspace user management (admin only)
router.get('/workspace/:workspaceId', authenticate, getWorkspaceUsers)
router.post('/workspace/:workspaceId/invite', authenticate, inviteUserToWorkspace)
router.put('/workspace/:workspaceId/members/:userId', authenticate, updateWorkspaceUserRole)
router.delete('/workspace/:workspaceId/members/:userId', authenticate, removeUserFromWorkspace)

export default router
