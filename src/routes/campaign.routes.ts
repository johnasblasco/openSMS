import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import { generateCampaignVariations } from '../controllers/message-variations.controller.js'
import {
  getCampaigns,
  getCampaignById,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  deleteCampaignsBulk,
  sendCampaign,
  getCampaignStats,
  getCampaignMessages,
  reassignPendingCampaignJobs,
} from '../controllers/campaign.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)
router.post('/variations', generateCampaignVariations)

// Campaign CRUD
router.get('/', getCampaigns)
router.get('/:id', getCampaignById)
router.post('/', createCampaign)
router.put('/:id', updateCampaign)
router.delete('/bulk', deleteCampaignsBulk)
router.delete('/:id', deleteCampaign)

// Campaign actions
router.post('/:id/send', sendCampaign)
router.get('/:id/stats', getCampaignStats)
router.get('/:id/messages', getCampaignMessages)
router.post('/:id/reassign-pending', reassignPendingCampaignJobs)

export default router
