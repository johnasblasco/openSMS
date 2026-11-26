import { Response } from 'express'
import { gatewayDb, db } from '../db/index.js'
import { transactions, subscriptions, creditsLog, workspaces } from '../db/schema.js'
import { eq, desc, and } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'

/**
 * Get workspace billing history
 * GET /api/billing/:workspaceId/transactions
 */
export const getTransactionHistory = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { limit = '50' } = req.query

    const history = await db
      .select()
      .from(transactions)
      .where(eq(transactions.workspaceId, workspaceId))
      .orderBy(desc(transactions.createdAt))
      .limit(parseInt(limit as string))

    res.json(history)
  } catch (error) {
    console.error('Get transaction history error:', error)
    res.status(500).json({ message: 'Failed to fetch transaction history' })
  }
}

/**
 * Get single transaction details
 * GET /api/billing/transactions/:transactionId
 */
export const getTransactionDetails = async (req: AuthRequest, res: Response) => {
  try {
    const { transactionId } = req.params

    const transaction = await db.query.transactions.findFirst({
      where: eq(transactions.id, transactionId),
      with: {
        workspace: true,
        subscription: {
          with: {
            plan: true,
          },
        },
      },
    })

    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' })
    }

    res.json(transaction)
  } catch (error) {
    console.error('Get transaction details error:', error)
    res.status(500).json({ message: 'Failed to fetch transaction details' })
  }
}

/**
 * Create a new transaction (for payment processing)
 * POST /api/billing/:workspaceId/transactions
 */
export const createTransaction = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { amount, type, description, subscriptionId, paymentMethod, metadata } = req.body

    if (!amount || !type) {
      return res.status(400).json({ message: 'Amount and type are required' })
    }

    const [transaction] = await db
      .insert(transactions)
      .values({
        workspaceId,
        subscriptionId: subscriptionId || null,
        amount,
        currency: 'PHP',
        type,
        status: 'pending',
        paymentMethod: paymentMethod || null,
        description: description || null,
        metadata: metadata || {},
      })
      .returning()

    res.status(201).json(transaction)
  } catch (error) {
    console.error('Create transaction error:', error)
    res.status(500).json({ message: 'Failed to create transaction' })
  }
}

/**
 * Update transaction status (webhook or admin)
 * PUT /api/billing/transactions/:transactionId/status
 */
export const updateTransactionStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { transactionId } = req.params
    const { status, paymentReference } = req.body

    if (!status) {
      return res.status(400).json({ message: 'Status is required' })
    }

    if (!['completed','failed','cancelled'].includes(status)) return res.status(400).json({ message: 'Invalid terminal payment status' })
    const updated = await gatewayDb.transaction(async tx => {
      const [transaction] = await tx.select().from(transactions).where(eq(transactions.id, transactionId)).for('update')
      if (!transaction) throw new Error('Transaction not found')
      if (transaction.status === status) return transaction
      if (transaction.status !== 'pending') throw new Error('Transaction is already finalized')
      if (status === 'completed' && ['topup','subscription'].includes(transaction.type)) {
        const credits = Number((transaction.metadata as any)?.credits ?? 0)
        if (!Number.isSafeInteger(credits) || credits < 0) throw new Error('Invalid credits')
        const [subscription] = await tx.select().from(subscriptions).where(eq(subscriptions.workspaceId, transaction.workspaceId)).orderBy(desc(subscriptions.createdAt)).limit(1).for('update')
        if (!subscription) throw new Error('Subscription not found')
        const before = subscription.smsCreditsRemaining || 0
        await tx.update(subscriptions).set({ smsCreditsRemaining: before + credits, updatedAt: new Date() }).where(eq(subscriptions.id, subscription.id))
        await tx.insert(creditsLog).values({ workspaceId: transaction.workspaceId, amount: credits, type: 'purchase', description: 'Payment completed', relatedId: transactionId, balanceBefore: before, balanceAfter: before + credits })
      }
      const [result] = await tx.update(transactions).set({ status, ...(paymentReference && { paymentReference }) }).where(eq(transactions.id, transactionId)).returning()
      return result
    })

    res.json(updated)
  } catch (error) {
    console.error('Update transaction status error:', error)
    res.status(500).json({ message: 'Failed to update transaction status' })
  }
}

/**
 * Get workspace current billing summary
 * GET /api/billing/:workspaceId/summary
 */
export const getBillingSummary = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params

    // Get current subscription with plan details
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.workspaceId, workspaceId),
      with: {
        plan: true,
      },
      orderBy: desc(subscriptions.createdAt),
    })

    if (!subscription) {
      return res.status(404).json({ message: 'No active subscription found' })
    }

    // Get total spent (completed transactions)
    const completedTransactions = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.workspaceId, workspaceId),
          eq(transactions.status, 'completed')
        )
      )

    const totalSpent = completedTransactions.reduce((sum, t) => sum + t.amount, 0)

    // Get pending transactions
    const pendingTransactions = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.workspaceId, workspaceId),
          eq(transactions.status, 'pending')
        )
      )

    res.json({
      subscription: {
        plan: subscription.plan,
        status: subscription.status,
        smsCreditsRemaining: subscription.smsCreditsRemaining,
        startDate: subscription.startDate,
        endDate: subscription.endDate,
      },
      billing: {
        totalSpent,
        currency: 'PHP',
        pendingTransactions: pendingTransactions.length,
      },
      recentTransactions: completedTransactions.slice(0, 5),
    })
  } catch (error) {
    console.error('Get billing summary error:', error)
    res.status(500).json({ message: 'Failed to fetch billing summary' })
  }
}

/**
 * Purchase SMS credits top-up
 * POST /api/billing/:workspaceId/topup
 */
export const purchaseCreditsTopup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { credits, paymentMethod } = req.body

    if (!Number.isSafeInteger(credits) || credits <= 0 || credits > 1000000) {
      return res.status(400).json({ message: 'Valid credits amount required' })
    }

    // Calculate cost (example: 1 credit = 1 peso)
    const costPerCredit = 1 // PHP 1.00 per SMS
    const totalAmount = credits * costPerCredit

    // Create transaction
    const [transaction] = await db
      .insert(transactions)
      .values({
        workspaceId,
        amount: totalAmount,
        currency: 'PHP',
        type: 'topup',
        status: 'pending',
        paymentMethod: paymentMethod || 'pending',
        description: `Top-up ${credits} SMS credits`,
        metadata: { credits },
      })
      .returning()

    res.status(201).json({
      transaction,
      message: 'Top-up transaction created. Please proceed with payment.',
    })
  } catch (error) {
    console.error('Purchase credits topup error:', error)
    res.status(500).json({ message: 'Failed to create top-up transaction' })
  }
}

/**
 * Request refund for a transaction
 * POST /api/billing/transactions/:transactionId/refund
 */
export const requestRefund = async (req: AuthRequest, res: Response) => {
  try {
    const { transactionId } = req.params
    const { reason } = req.body

    const transaction = await db.query.transactions.findFirst({
      where: eq(transactions.id, transactionId),
    })

    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' })
    }

    if (transaction.status !== 'completed') {
      return res.status(400).json({ message: 'Only completed transactions can be refunded' })
    }

    // Create refund transaction
    const [refund] = await db
      .insert(transactions)
      .values({
        workspaceId: transaction.workspaceId,
        amount: -transaction.amount, // Negative amount for refund
        currency: transaction.currency,
        type: 'refund',
        status: 'pending',
        description: `Refund for transaction ${transactionId}: ${reason || 'No reason provided'}`,
        metadata: { originalTransactionId: transactionId, reason },
      })
      .returning()

    res.status(201).json({
      refund,
      message: 'Refund request submitted successfully',
    })
  } catch (error) {
    console.error('Request refund error:', error)
    res.status(500).json({ message: 'Failed to process refund request' })
  }
}

/**
 * Generate invoice for a transaction
 * GET /api/billing/transactions/:transactionId/invoice
 */
export const generateInvoice = async (req: AuthRequest, res: Response) => {
  try {
    const { transactionId } = req.params

    const transaction = await db.query.transactions.findFirst({
      where: eq(transactions.id, transactionId),
      with: {
        workspace: true,
      },
    })

    if (!transaction) {
      return res.status(404).json({ message: 'Transaction not found' })
    }

    // Generate invoice data (in real app, this would be a PDF)
    const invoice = {
      invoiceNumber: `INV-${transaction.id.slice(0, 8).toUpperCase()}`,
      date: transaction.createdAt,
      workspace: transaction.workspace,
      items: [
        {
          description: transaction.description || transaction.type,
          amount: transaction.amount,
          currency: transaction.currency,
        },
      ],
      total: transaction.amount,
      status: transaction.status,
      paymentMethod: transaction.paymentMethod,
      paymentReference: transaction.paymentReference,
    }

    res.json(invoice)
  } catch (error) {
    console.error('Generate invoice error:', error)
    res.status(500).json({ message: 'Failed to generate invoice' })
  }
}
