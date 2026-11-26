import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getUserWorkspaces,
  getWorkspaceById,
  createWorkspace,
  updateWorkspace,
  deleteWorkspace,
  inviteUserToWorkspace,
  removeUserFromWorkspace,
  getWorkspaceMembers,
} from '../controllers/workspace.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Workspace CRUD
router.get('/', getUserWorkspaces)
router.get('/:id', getWorkspaceById)
router.post('/', createWorkspace)
router.put('/:id', updateWorkspace)
router.delete('/:id', deleteWorkspace)

// Workspace members
router.get('/:id/members', getWorkspaceMembers)
router.post('/:id/invite', inviteUserToWorkspace)
router.delete('/:id/members/:memberId', removeUserFromWorkspace)

export default router
