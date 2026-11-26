import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { users, workspaceUsers } from '../db/schema.js'
import { eq, and } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { z } from 'zod'

// Keep both supported password URLs on the same verification and validation path.
export { changePassword } from './password.controller.js'

const profileUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Enter your full name.').max(255).optional(),
  email: z.string().trim().email('Enter a valid email address.').max(255).optional(),
}).refine(value => value.name !== undefined || value.email !== undefined, 'Enter a name or email to update.')

/**
 * Get current user profile
 * GET /api/users/me
 */
export const getCurrentUser = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!
    
    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: {
        password: false, // Exclude password
      },
    })

    if (!user) {
      return res.status(404).json({ message: 'User not found' })
    }

    res.json(user)
  } catch (error) {
    console.error('Get current user error:', error)
    res.status(500).json({ message: 'Failed to fetch user' })
  }
}

/**
 * Update current user profile
 * PUT /api/users/me
 */
export const updateCurrentUser = async (req: AuthRequest, res: Response) => {
  if (!req.userId) return res.status(401).json({ message: 'Authentication required' })
  const input = profileUpdateSchema.safeParse(req.body)
  if (!input.success) return res.status(400).json({ message: input.error.issues[0].message })
  try {
    const userId = req.userId!
    const { name, email } = input.data

    // Check if email is already taken by another user
    if (email) {
      const existingUser = await db.query.users.findFirst({
        where: and(
          eq(users.email, email),
          // Not the current user
        ),
      })

      if (existingUser && existingUser.id !== userId) {
        return res.status(400).json({ message: 'Email already in use' })
      }
    }

    const [updatedUser] = await db
      .update(users)
      .set({
        ...(name !== undefined && { name }),
        ...(email !== undefined && { email }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({ id: users.id, name: users.name, email: users.email, role: users.role, emailVerified: users.emailVerified, createdAt: users.createdAt, updatedAt: users.updatedAt })

    if (!updatedUser) return res.status(404).json({ message: 'User not found' })
    res.json(updatedUser)
  } catch (error) {
    if ((error as { code?: string }).code === '23505') return res.status(400).json({ message: 'Email already in use' })
    console.error('Update user error:', error)
    res.status(500).json({ message: 'Failed to update user' })
  }
}

/**
 * Get workspace users (Admin only)
 * GET /api/users/workspace/:workspaceId
 */
export const getWorkspaceUsers = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const userId = req.userId!

    // Check if user has access to this workspace
    const membership = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, workspaceId),
        eq(workspaceUsers.userId, userId)
      ),
    })

    if (!membership) {
      return res.status(403).json({ message: 'Access denied' })
    }

    // Get all users in this workspace
    const members = await db.query.workspaceUsers.findMany({
      where: eq(workspaceUsers.workspaceId, workspaceId),
      with: {
        user: {
          columns: {
            password: false,
          },
        },
      },
    })

    res.json(members)
  } catch (error) {
    console.error('Get workspace users error:', error)
    res.status(500).json({ message: 'Failed to fetch workspace users' })
  }
}

/**
 * Invite user to workspace (Admin only)
 * POST /api/users/workspace/:workspaceId/invite
 */
export const inviteUserToWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { email, role = 'member' } = req.body
    const inviterId = req.userId!

    // Check if inviter is admin of this workspace
    const inviterMembership = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, workspaceId),
        eq(workspaceUsers.userId, inviterId)
      ),
    })

    if (!inviterMembership || inviterMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only admins can invite users' })
    }

    // Check if user exists
    const user = await db.query.users.findFirst({
      where: eq(users.email, email),
    })

    if (!user) {
      return res.status(404).json({ message: 'User not found. They need to sign up first.' })
    }

    // Check if user is already in workspace
    const existingMembership = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, workspaceId),
        eq(workspaceUsers.userId, user.id)
      ),
    })

    if (existingMembership) {
      return res.status(400).json({ message: 'User is already in this workspace' })
    }

    // Add user to workspace
    const [newMembership] = await db
      .insert(workspaceUsers)
      .values({
        workspaceId,
        userId: user.id,
        role,
      })
      .returning()

    res.status(201).json(newMembership)
  } catch (error) {
    console.error('Invite user error:', error)
    res.status(500).json({ message: 'Failed to invite user' })
  }
}

/**
 * Update user role in workspace (Admin only)
 * PUT /api/users/workspace/:workspaceId/members/:userId
 */
export const updateWorkspaceUserRole = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, userId: targetUserId } = req.params
    const { role } = req.body
    const adminId = req.userId!

    // Check if requester is admin
    const adminMembership = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, workspaceId),
        eq(workspaceUsers.userId, adminId)
      ),
    })

    if (!adminMembership || adminMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only admins can update user roles' })
    }

    // Update role
    const [updated] = await db
      .update(workspaceUsers)
      .set({ role })
      .where(
        and(
          eq(workspaceUsers.workspaceId, workspaceId),
          eq(workspaceUsers.userId, targetUserId)
        )
      )
      .returning()

    if (!updated) {
      return res.status(404).json({ message: 'User not found in workspace' })
    }

    res.json(updated)
  } catch (error) {
    console.error('Update user role error:', error)
    res.status(500).json({ message: 'Failed to update user role' })
  }
}

/**
 * Remove user from workspace (Admin only)
 * DELETE /api/users/workspace/:workspaceId/members/:userId
 */
export const removeUserFromWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, userId: targetUserId } = req.params
    const adminId = req.userId!

    // Check if requester is admin
    const adminMembership = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, workspaceId),
        eq(workspaceUsers.userId, adminId)
      ),
    })

    if (!adminMembership || adminMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only admins can remove users' })
    }

    // Cannot remove workspace owner
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaceUsers.workspaceId, workspaceId),
    })

    if (workspace && workspace.ownerId === targetUserId) {
      return res.status(400).json({ message: 'Cannot remove workspace owner' })
    }

    // Remove user
    await db
      .delete(workspaceUsers)
      .where(
        and(
          eq(workspaceUsers.workspaceId, workspaceId),
          eq(workspaceUsers.userId, targetUserId)
        )
      )

    res.json({ message: 'User removed from workspace' })
  } catch (error) {
    console.error('Remove user error:', error)
    res.status(500).json({ message: 'Failed to remove user' })
  }
}
