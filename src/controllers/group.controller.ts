import { Response } from 'express'
import { db } from '../db/index.js'
import { contactGroups, contactGroupMembers, contacts } from '../db/schema.js'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'

/**
 * Get all contact groups
 * GET /api/groups/:workspaceId
 */
export const getGroups = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const groups = await db.query.contactGroups.findMany({
      where: eq(contactGroups.workspaceId, workspaceId),
    })

    // Get member count for each group
    const groupsWithCounts = await Promise.all(
      groups.map(async (group) => {
        const memberCount = await db
          .select({ count: sql<number>`count(*)` })
          .from(contactGroupMembers)
          .where(eq(contactGroupMembers.groupId, group.id))

        return {
          ...group,
          memberCount: memberCount[0]?.count || 0,
        }
      })
    )

    res.json(groupsWithCounts)
  } catch (error) {
    console.error('Get groups error:', error)
    res.status(500).json({ message: 'Failed to fetch groups' })
  }
}

/**
 * Get single group with members
 * GET /api/groups/:workspaceId/:groupId
 */
export const getGroupById = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const group = await db.query.contactGroups.findFirst({
      where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)),
      with: {
        members: {
          with: {
            contact: true,
          },
        },
      },
    })

    if (!group) {
      return res.status(404).json({ message: 'Group not found' })
    }

    res.json(group)
  } catch (error) {
    console.error('Get group by id error:', error)
    res.status(500).json({ message: 'Failed to fetch group' })
  }
}

/**
 * Create a new contact group
 * POST /api/groups/:workspaceId
 */
export const createGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const { name, description } = req.body

    if (!name) {
      return res.status(400).json({ message: 'Group name is required' })
    }

    const [group] = await db
      .insert(contactGroups)
      .values({
        workspaceId,
        name,
        description: description || null,
      })
      .returning()

    res.status(201).json(group)
  } catch (error) {
    console.error('Create group error:', error)
    res.status(500).json({ message: 'Failed to create group' })
  }
}

/**
 * Update a contact group
 * PUT /api/groups/:workspaceId/:groupId
 */
export const updateGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const { name, description } = req.body

    const [updated] = await db
      .update(contactGroups)
      .set({
        ...(name && { name }),
        ...(description !== undefined && { description }),
        updatedAt: new Date(),
      })
      .where(and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)))
      .returning()

    if (!updated) {
      return res.status(404).json({ message: 'Group not found' })
    }

    res.json(updated)
  } catch (error) {
    console.error('Update group error:', error)
    res.status(500).json({ message: 'Failed to update group' })
  }
}

/**
 * Delete a contact group
 * DELETE /api/groups/:workspaceId/:groupId
 */
export const deleteGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    // Delete all members first
    const group = await db.query.contactGroups.findFirst({ where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)) })
    if (!group) return res.status(404).json({ message: 'Group not found' })
    await db.delete(contactGroupMembers).where(eq(contactGroupMembers.groupId, groupId))

    // Delete group
    await db.delete(contactGroups).where(and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)))

    res.json({ message: 'Group deleted successfully' })
  } catch (error) {
    console.error('Delete group error:', error)
    res.status(500).json({ message: 'Failed to delete group' })
  }
}

/**
 * Add contact to group
 * POST /api/groups/:workspaceId/:groupId/members
 */
export const addContactToGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    const { contactId } = req.body
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    if (!contactId) return res.status(400).json({ message: 'Contact ID is required' })
    const group = await db.query.contactGroups.findFirst({ where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)) })
    const contact = await db.query.contacts.findFirst({ where: and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspaceId)) })
    if (!group || !contact) return res.status(404).json({ message: 'Group or contact not found in this workspace' })

    // Check if already a member
    const existing = await db.query.contactGroupMembers.findFirst({
      where: and(
        eq(contactGroupMembers.groupId, groupId),
        eq(contactGroupMembers.contactId, contactId)
      ),
    })

    if (existing) {
      return res.status(400).json({ message: 'Contact is already in this group' })
    }

    const [member] = await db
      .insert(contactGroupMembers)
      .values({
        groupId,
        contactId,
      })
      .returning()

    res.status(201).json(member)
  } catch (error) {
    console.error('Add contact to group error:', error)
    res.status(500).json({ message: 'Failed to add contact to group' })
  }
}

/**
 * Remove contact from group
 * DELETE /api/groups/:workspaceId/:groupId/members/:contactId
 */
export const removeContactFromGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId, contactId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const group = await db.query.contactGroups.findFirst({ where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)) })
    if (!group) return res.status(404).json({ message: 'Group not found' })

    await db
      .delete(contactGroupMembers)
      .where(
        and(
          eq(contactGroupMembers.groupId, groupId),
          eq(contactGroupMembers.contactId, contactId)
        )
      )

    res.json({ message: 'Contact removed from group' })
  } catch (error) {
    console.error('Remove contact from group error:', error)
    res.status(500).json({ message: 'Failed to remove contact from group' })
  }
}

/**
 * Bulk add contacts to group
 * POST /api/groups/:workspaceId/:groupId/members/bulk
 */
export const bulkAddContactsToGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    const { contactIds } = req.body
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    if (!contactIds || !Array.isArray(contactIds) || contactIds.length === 0) return res.status(400).json({ message: 'Contact IDs array is required' })
    const group = await db.query.contactGroups.findFirst({ where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)) })
    if (!group) return res.status(404).json({ message: 'Group not found' })
    const ownedContacts = await db.query.contacts.findMany({ where: and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, contactIds)) })
    if (ownedContacts.length !== contactIds.length) return res.status(400).json({ message: 'Some contacts do not belong to this workspace' })

    // Get existing members to avoid duplicates
    const existingMembers = await db
      .select()
      .from(contactGroupMembers)
      .where(eq(contactGroupMembers.groupId, groupId))

    const existingContactIds = new Set(existingMembers.map((m) => m.contactId))

    // Filter out existing members
    const newContactIds = contactIds.filter((id) => !existingContactIds.has(id))

    if (newContactIds.length === 0) {
      return res.status(400).json({ message: 'All contacts are already in this group' })
    }

    // Insert new members
    const values = newContactIds.map((contactId) => ({
      groupId,
      contactId,
    }))

    await db.insert(contactGroupMembers).values(values)

    res.json({
      message: `${newContactIds.length} contacts added to group`,
      addedCount: newContactIds.length,
      skippedCount: contactIds.length - newContactIds.length,
    })
  } catch (error) {
    console.error('Bulk add contacts to group error:', error)
    res.status(500).json({ message: 'Failed to bulk add contacts to group' })
  }
}

/**
 * Get contacts not in a specific group
 * GET /api/groups/:workspaceId/:groupId/available-contacts
 */
export const getAvailableContacts = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, groupId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const group = await db.query.contactGroups.findFirst({ where: and(eq(contactGroups.id, groupId), eq(contactGroups.workspaceId, workspaceId)) })
    if (!group) return res.status(404).json({ message: 'Group not found' })

    // Get contacts that are not in this group
    const availableContacts = await db.execute(sql`
      SELECT c.*
      FROM ${contacts} c
      WHERE c.workspace_id = ${workspaceId}
        AND c.is_active = true
        AND c.id NOT IN (
          SELECT contact_id 
          FROM ${contactGroupMembers}
          WHERE group_id = ${groupId}
        )
      ORDER BY c.name
    `)

    res.json(availableContacts.rows)
  } catch (error) {
    console.error('Get available contacts error:', error)
    res.status(500).json({ message: 'Failed to fetch available contacts' })
  }
}
