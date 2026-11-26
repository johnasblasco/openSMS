import { billingAccess } from '../middleware/billing-access.middleware.js'
import { Router } from 'express'
import { authenticate } from '../middleware/auth.middleware.js'
import {
  getTransactionHistory,
  getTransactionDetails,
  createTransaction,
  updateTransactionStatus,
  getBillingSummary,
  purchaseCreditsTopup,
  requestRefund,
  generateInvoice,
} from '../controllers/billing.controller.js'

const router = Router()

// All routes require authentication
router.use(authenticate)

// Workspace billing
router.get('/:workspaceId/summary', billingAccess, getBillingSummary)
router.get('/:workspaceId/transactions', billingAccess, getTransactionHistory)
router.post('/:workspaceId/transactions', billingAccess, createTransaction)
router.post('/:workspaceId/topup', billingAccess, purchaseCreditsTopup)

// Individual transaction operations
router.get('/transactions/:transactionId', billingAccess, getTransactionDetails)
router.put('/transactions/:transactionId/status', billingAccess, updateTransactionStatus)
router.post('/transactions/:transactionId/refund', billingAccess, requestRefund)
router.get('/transactions/:transactionId/invoice', billingAccess, generateInvoice)

export default router
