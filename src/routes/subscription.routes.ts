import { Router } from 'express'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import {
  getAllPlans,
  getPlanById,
  createPlan,
  updatePlan,
  getWorkspaceSubscription,
  createSubscription,
  updateSubscription,
  cancelSubscription,
} from '../controllers/subscription.controller.js'

const router = Router()

// Public routes - anyone can view plans
router.get('/plans', getAllPlans)
router.get('/plans/:id', getPlanById)

// Admin only - manage plans
router.post('/plans', authenticate, authorize('super_admin', 'admin'), createPlan)
router.put('/plans/:id', authenticate, authorize('super_admin', 'admin'), updatePlan)

// Workspace subscriptions - owner only
router.get('/workspace/:workspaceId', authenticate, getWorkspaceSubscription)
router.post('/workspace/:workspaceId', authenticate, createSubscription)
router.put('/workspace/:workspaceId', authenticate, updateSubscription)
router.post('/workspace/:workspaceId/cancel', authenticate, cancelSubscription)

export default router
