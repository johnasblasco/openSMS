import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getDashboardStats,
  getCampaignAnalytics,
  getMessagesByDay,
  getDeviceStats,
  getContactEngagement,
  getCreditsHistory,
  getResponseTimeMetrics,
  exportCampaignReport,
} from '../controllers/analytics.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Dashboard overview
router.get('/dashboard/:workspaceId', getDashboardStats)

// Campaign analytics
router.get('/campaigns/:workspaceId', getCampaignAnalytics)
router.get('/campaigns/:campaignId/export', exportCampaignReport)

// Message statistics
router.get('/messages/:workspaceId/daily', getMessagesByDay)

// Device performance
router.get('/devices/:workspaceId', getDeviceStats)

// Contact engagement
router.get('/contacts/:workspaceId/engagement', getContactEngagement)

// Credits history
router.get('/credits/:workspaceId', getCreditsHistory)

// Conversation metrics
router.get('/conversations/:workspaceId/response-time', getResponseTimeMetrics)

export default router
