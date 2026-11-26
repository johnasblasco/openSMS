import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { plans, subscriptions, workspaces } from '../db/schema.js'
import { eq, and } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'

// Get all available plans
export const getAllPlans = async (req: Request, res: Response) => {
  try {
    const activePlans = await db.query.plans.findMany({
      where: eq(plans.isActive, true),
    })

    res.json({ plans: activePlans })
  } catch (error) {
    console.error('Get plans error:', error)
    res.status(500).json({ message: 'Failed to fetch plans' })
  }
}

// Get plan by ID
export const getPlanById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params

    const plan = await db.query.plans.findFirst({
      where: eq(plans.id, id),
    })

    if (!plan) {
      return res.status(404).json({ message: 'Plan not found' })
    }

    res.json({ plan })
  } catch (error) {
    console.error('Get plan error:', error)
    res.status(500).json({ message: 'Failed to fetch plan' })
  }
}

// Create plan (Admin only)
export const createPlan = async (req: AuthRequest, res: Response) => {
  try {
    const { name, description, price, smsCredits, maxUsers, maxDevices, features } = req.body

    const [newPlan] = await db
      .insert(plans)
      .values({
        name,
        description,
        price,
        smsCredits,
        maxUsers: maxUsers || 1,
        maxDevices: maxDevices || 1,
        features: features || [],
        isActive: true,
      })
      .returning()

    res.status(201).json({
      message: 'Plan created successfully',
      plan: newPlan,
    })
  } catch (error) {
    console.error('Create plan error:', error)
    res.status(500).json({ message: 'Failed to create plan' })
  }
}

// Update plan (Admin only)
export const updatePlan = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const updates = req.body

    const plan = await db.query.plans.findFirst({
      where: eq(plans.id, id),
    })

    if (!plan) {
      return res.status(404).json({ message: 'Plan not found' })
    }

    const [updated] = await db
      .update(plans)
      .set(updates)
      .where(eq(plans.id, id))
      .returning()

    res.json({
      message: 'Plan updated successfully',
      plan: updated,
    })
  } catch (error) {
    console.error('Update plan error:', error)
    res.status(500).json({ message: 'Failed to update plan' })
  }
}

// Get workspace subscription
export const getWorkspaceSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const userId = req.userId!

    // Check if user has access to workspace
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.workspaceId, workspaceId),
      with: {
        plan: true,
      },
    })

    if (!subscription) {
      return res.status(404).json({ message: 'No active subscription' })
    }

    res.json({ subscription })
  } catch (error) {
    console.error('Get subscription error:', error)
    res.status(500).json({ message: 'Failed to fetch subscription' })
  }
}

// Create subscription for workspace
export const createSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { planId, startDate, endDate } = req.body
    const userId = req.userId!

    // Check if user owns the workspace
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can create subscription' })
    }

    // Get plan details
    const plan = await db.query.plans.findFirst({
      where: eq(plans.id, planId),
    })

    if (!plan) {
      return res.status(404).json({ message: 'Plan not found' })
    }

    // Check for existing subscription
    const existing = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.workspaceId, workspaceId),
    })

    if (existing) {
      return res.status(400).json({ message: 'Workspace already has an active subscription' })
    }

    const [newSubscription] = await db
      .insert(subscriptions)
      .values({
        workspaceId,
        planId,
        status: 'active',
        smsCreditsRemaining: plan.smsCredits,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      })
      .returning()

    res.status(201).json({
      message: 'Subscription created successfully',
      subscription: newSubscription,
    })
  } catch (error) {
    console.error('Create subscription error:', error)
    res.status(500).json({ message: 'Failed to create subscription' })
  }
}

// Update subscription
export const updateSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { status, smsCreditsRemaining } = req.body
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const [updated] = await db
      .update(subscriptions)
      .set({
        status,
        smsCreditsRemaining,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.workspaceId, workspaceId))
      .returning()

    res.json({
      message: 'Subscription updated successfully',
      subscription: updated,
    })
  } catch (error) {
    console.error('Update subscription error:', error)
    res.status(500).json({ message: 'Failed to update subscription' })
  }
}

// Cancel subscription
export const cancelSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can cancel subscription' })
    }

    const [cancelled] = await db
      .update(subscriptions)
      .set({
        status: 'cancelled',
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.workspaceId, workspaceId))
      .returning()

    res.json({
      message: 'Subscription cancelled successfully',
      subscription: cancelled,
    })
  } catch (error) {
    console.error('Cancel subscription error:', error)
    res.status(500).json({ message: 'Failed to cancel subscription' })
  }
}

// Deduct SMS credits
export const deductSmsCredits = async (workspaceId: string, count: number) => {
  try {
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.workspaceId, workspaceId),
    })

    if (!subscription) {
      throw new Error('No active subscription')
    }

    if ((subscription.smsCreditsRemaining || 0) < count) {
      throw new Error('Insufficient SMS credits')
    }

    const currentCredits = subscription.smsCreditsRemaining || 0

    await db
      .update(subscriptions)
      .set({
        smsCreditsRemaining: currentCredits - count,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, subscription.id))

    return true
  } catch (error) {
    console.error('Deduct credits error:', error)
    throw error
  }
}
