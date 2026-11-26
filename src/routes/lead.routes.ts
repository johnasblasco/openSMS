import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getLeads,
  getLeadById,
  createLead,
  updateLead,
  deleteLead,
  convertLead,
  assignLead,
  getLeadStats,
  bulkUpdateLeadStatus,
} from '../controllers/lead.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Lead management
router.get('/:workspaceId', getLeads)
router.get('/:workspaceId/stats', getLeadStats)
router.get('/:workspaceId/:leadId', getLeadById)
router.post('/:workspaceId', createLead)
router.put('/:workspaceId/:leadId', updateLead)
router.delete('/:workspaceId/:leadId', deleteLead)

// Lead actions
router.post('/:workspaceId/:leadId/convert', convertLead)
router.put('/:workspaceId/:leadId/assign', assignLead)

// Bulk operations
router.put('/:workspaceId/bulk/status', bulkUpdateLeadStatus)

export default router
