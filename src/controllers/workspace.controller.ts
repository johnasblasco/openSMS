import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { workspaces, workspaceUsers, users } from '../db/schema.js'
import { eq, and } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { z } from 'zod'

// Get all workspaces for the authenticated user
export const getUserWorkspaces = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!

    // Get workspaces where user is owner
    const ownedWorkspaces = await db.query.workspaces.findMany({
      where: eq(workspaces.ownerId, userId),
      with: {
        owner: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    // Get workspaces where user is a member
    const memberWorkspaces = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        ownerId: workspaces.ownerId,
        settings: workspaces.settings,
        createdAt: workspaces.createdAt,
        updatedAt: workspaces.updatedAt,
        role: workspaceUsers.role,
      })
      .from(workspaceUsers)
      .innerJoin(workspaces, eq(workspaceUsers.workspaceId, workspaces.id))
      .where(eq(workspaceUsers.userId, userId))

    res.json({
      ownedWorkspaces,
      memberWorkspaces,
    })
  } catch (error) {
    console.error('Get workspaces error:', error)
    res.status(500).json({ message: 'Failed to fetch workspaces' })
  }
}

// Get single workspace by ID
export const getWorkspaceById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Check if user has access
    const hasAccess = workspace.ownerId === userId || 
      await db.query.workspaceUsers.findFirst({
        where: and(
          eq(workspaceUsers.workspaceId, id),
          eq(workspaceUsers.userId, userId)
        ),
      })

    if (!hasAccess) {
      return res.status(403).json({ message: 'Access denied' })
    }

    res.json(workspace)
  } catch (error) {
    console.error('Get workspace error:', error)
    res.status(500).json({ message: 'Failed to fetch workspace' })
  }
}

// Create new workspace
export const createWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { name, settings } = req.body
    const userId = req.userId!

    const [newWorkspace] = await db
      .insert(workspaces)
      .values({
        name,
        ownerId: userId,
        settings: settings || {},
      })
      .returning()

    res.status(201).json({
      message: 'Workspace created successfully',
      workspace: newWorkspace,
    })
  } catch (error) {
    console.error('Create workspace error:', error)
    res.status(500).json({ message: 'Failed to create workspace' })
  }
}

// Update workspace
export const updateWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const input = z.object({
      name: z.string().trim().min(1).max(255).optional(),
      settings: z.object({
        companyName: z.string().trim().max(255).optional(),
        companyPhone: z.string().trim().max(50).optional(),
      }).catchall(z.unknown()).optional(),
    }).safeParse(req.body)
    if (!input.success) return res.status(400).json({ message: input.error.issues[0].message })

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can update' })
    }

    const [updated] = await db
      .update(workspaces)
      .set({
        name: input.data.name ?? workspace.name,
        settings: input.data.settings ? { ...(workspace.settings as Record<string, unknown> || {}), ...input.data.settings } : workspace.settings,
        updatedAt: new Date(),
      })
      .where(eq(workspaces.id, id))
      .returning()

    res.json({
      message: 'Workspace updated successfully',
      workspace: updated,
    })
  } catch (error) {
    console.error('Update workspace error:', error)
    res.status(500).json({ message: 'Failed to update workspace' })
  }
}

// Delete workspace
export const deleteWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can delete' })
    }

    await db.delete(workspaces).where(eq(workspaces.id, id))

    res.json({ message: 'Workspace deleted successfully' })
  } catch (error) {
    console.error('Delete workspace error:', error)
    res.status(500).json({ message: 'Failed to delete workspace' })
  }
}

// Invite user to workspace
export const inviteUserToWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { email, role } = req.body
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can invite users' })
    }

    // Find user by email
    const invitedUser = await db.query.users.findFirst({
      where: eq(users.email, email),
    })

    if (!invitedUser) {
      return res.status(404).json({ message: 'User not found' })
    }

    // Check if already a member
    const existing = await db.query.workspaceUsers.findFirst({
      where: and(
        eq(workspaceUsers.workspaceId, id),
        eq(workspaceUsers.userId, invitedUser.id)
      ),
    })

    if (existing) {
      return res.status(400).json({ message: 'User is already a member' })
    }

    const [member] = await db
      .insert(workspaceUsers)
      .values({
        workspaceId: id,
        userId: invitedUser.id,
        role: role || 'member',
      })
      .returning()

    res.status(201).json({
      message: 'User invited successfully',
      member,
    })
  } catch (error) {
    console.error('Invite user error:', error)
    res.status(500).json({ message: 'Failed to invite user' })
  }
}

// Remove user from workspace
export const removeUserFromWorkspace = async (req: AuthRequest, res: Response) => {
  try {
    const { id, memberId } = req.params
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (workspace.ownerId !== userId) {
      return res.status(403).json({ message: 'Only workspace owner can remove users' })
    }

    await db
      .delete(workspaceUsers)
      .where(
        and(
          eq(workspaceUsers.workspaceId, id),
          eq(workspaceUsers.userId, memberId)
        )
      )

    res.json({ message: 'User removed successfully' })
  } catch (error) {
    console.error('Remove user error:', error)
    res.status(500).json({ message: 'Failed to remove user' })
  }
}

// Get workspace members
export const getWorkspaceMembers = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, id),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Check if user has access
    const hasAccess = workspace.ownerId === userId || 
      await db.query.workspaceUsers.findFirst({
        where: and(
          eq(workspaceUsers.workspaceId, id),
          eq(workspaceUsers.userId, userId)
        ),
      })

    if (!hasAccess) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const members = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: workspaceUsers.role,
        joinedAt: workspaceUsers.createdAt,
      })
      .from(workspaceUsers)
      .innerJoin(users, eq(workspaceUsers.userId, users.id))
      .where(eq(workspaceUsers.workspaceId, id))

    res.json({ members })
  } catch (error) {
    console.error('Get members error:', error)
    res.status(500).json({ message: 'Failed to fetch members' })
  }
}
