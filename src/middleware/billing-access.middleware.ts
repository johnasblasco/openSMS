import { Response, NextFunction } from 'express'
import { AuthRequest } from './auth.middleware.js'
import { db } from '../db/index.js'
import { transactions, workspaces, users } from '../db/schema.js'
import { eq } from 'drizzle-orm'
export async function billingAccess(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const actor = await db.query.users.findFirst({ where: eq(users.id, req.userId!) })
    const admin = actor && ['admin','super_admin'].includes(actor.role)
    const path = req.path.toLowerCase().replace(/\/+$/, '')
    const settlement = path.endsWith('/status') || (req.method === 'POST' && !!req.params.workspaceId && path.endsWith('/transactions'))
    if (settlement && !admin) return res.status(403).json({ message: 'Administrator access required' })
    const transaction = req.params.transactionId ? await db.query.transactions.findFirst({ where: eq(transactions.id, req.params.transactionId) }) : undefined
    const workspaceId = req.params.workspaceId || transaction?.workspaceId
    if (!workspaceId) return res.status(404).json({ message: 'Billing record not found' })
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId) })
    if (!workspace || (!admin && workspace.ownerId !== req.userId)) return res.status(403).json({ message: 'Access denied' })
    next()
  } catch { res.status(503).json({ message: 'Could not verify billing access' }) }
}
