import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { contacts, workspaces, leads } from '../db/schema.js'
import { eq, and, ilike, or, count } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { ZodError } from 'zod'
import { getContactNameUpdate } from '../utils/contactNames.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'

// Get all contacts for a workspace
export const getContacts = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.query
    const { search, tag, page = 1, limit = 50 } = req.query
    const userId = req.userId!

    if (!workspaceId) {
      return res.status(400).json({ message: 'Workspace ID is required' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId as string),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId as string, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    const searchTerm = typeof search === 'string' && search.trim() ? `%${search.trim()}%` : null
    const condition = and(
      eq(contacts.workspaceId, workspaceId as string), eq(contacts.isActive, true),
      searchTerm ? or(ilike(contacts.name, searchTerm), ilike(contacts.firstName, searchTerm), ilike(contacts.middleName, searchTerm), ilike(contacts.lastName, searchTerm), ilike(contacts.phoneNumber, searchTerm), ilike(contacts.email, searchTerm)) : undefined,
    )
    // Search and count use the same name fields and workspace scope.
    let query = db.query.contacts.findMany({
      where: condition,
      limit: Number(limit),
      offset: (Number(page) - 1) * Number(limit),
      orderBy: (contacts, { desc }) => [desc(contacts.createdAt), desc(contacts.id)],
    })

    const allContacts = await query

    // Get total count
    const countResult = await db
      .select({ count: count() })
      .from(contacts)
      .where(condition)

    const total = countResult[0]?.count || 0

    res.json({
      contacts: allContacts,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    })
  } catch (error) {
    console.error('Get contacts error:', error)
    res.status(500).json({ message: 'Failed to fetch contacts' })
  }
}

// Get single contact
export const getContactById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, id),
    })

    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, contact.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(contact.workspaceId, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    res.json({ contact })
  } catch (error) {
    console.error('Get contact error:', error)
    res.status(500).json({ message: 'Failed to fetch contact' })
  }
}

// Create contact
export const createContact = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, phoneNumber, email, company, tags, customFields, consentStatus, consentSource } = req.body
    const userId = req.userId!

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }
    if (consentStatus !== undefined && !['unknown', 'consented', 'opted_out'].includes(consentStatus)) return res.status(400).json({ message: 'Choose a valid consent status.' })
    if (consentStatus === 'consented' && (typeof consentSource !== 'string' || !consentSource.trim())) return res.status(400).json({ message: 'Record how consent was obtained.' })

    // Check for duplicate phone number in workspace, including soft-deleted rows.
    const existing = await db.query.contacts.findFirst({
      where: and(
        eq(contacts.workspaceId, workspaceId),
        eq(contacts.phoneNumber, phoneNumber)
      ),
    })

    if (existing?.isActive) {
      return res.status(400).json({ message: 'Contact with this phone number already exists' })
    }

    const values = {
        workspaceId,
        phoneNumber,
        ...getContactNameUpdate(req.body, existing ?? {}),
        email: email || null,
        company: company || null,
        tags: tags || [],
        customFields: customFields || {},
        consentStatus: existing?.optedOutAt ? 'opted_out' : (consentStatus || 'consented'),
        consentAt: existing?.optedOutAt ? existing.consentAt : (consentStatus || 'consented') === 'consented' ? new Date() : null,
        consentSource: existing?.optedOutAt ? existing.consentSource : (consentStatus || 'consented') === 'consented' ? (typeof consentSource === 'string' && consentSource.trim() ? consentSource.trim() : 'contact_added_for_customer_updates') : null,
        optedOutAt: existing?.optedOutAt || (consentStatus === 'opted_out' ? new Date() : null),
        optOutSource: existing?.optedOutAt ? existing.optOutSource : consentStatus === 'opted_out' ? 'manual' : null,
        isActive: true,
      }
    // Reuse a soft-deleted row so existing message/lead references remain valid.
    const [newContact] = existing
      ? await db.update(contacts).set({ ...values, updatedAt: new Date() }).where(and(eq(contacts.id, existing.id), eq(contacts.workspaceId, workspaceId))).returning()
      : await db.insert(contacts).values(values).returning()

    res.status(201).json({
      message: existing ? 'Deleted contact restored successfully' : 'Contact created successfully',
      contact: newContact,
    })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Create contact error:', error)
    res.status(500).json({ message: 'Failed to create contact' })
  }
}

// Update contact
export const updateContact = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { email, company, tags, customFields, consentStatus, consentSource } = req.body
    const userId = req.userId!

    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, id),
    })

    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, contact.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(contact.workspaceId, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    if (consentStatus !== undefined && !['unknown', 'consented', 'opted_out'].includes(consentStatus)) {
      return res.status(400).json({ message: 'Choose a valid consent status.' })
    }
    if (consentStatus === 'consented' && (typeof consentSource !== 'string' || !consentSource.trim())) {
      return res.status(400).json({ message: 'Record how consent was obtained.' })
    }

    const nameUpdate = getContactNameUpdate(req.body, contact)
    const [updated] = await db
      .update(contacts)
      .set({
        ...nameUpdate,
        email: email !== undefined ? email : contact.email,
        company: company !== undefined ? company : contact.company,
        tags: tags !== undefined ? tags : contact.tags,
        customFields: customFields !== undefined ? customFields : contact.customFields,
        ...(consentStatus === 'consented' ? { consentStatus, consentAt: new Date(), consentSource: consentSource.trim(), optedOutAt: null, optOutSource: null } : {}),
        ...(consentStatus === 'opted_out' ? { consentStatus, optedOutAt: new Date(), optOutSource: 'manual' } : {}),
        ...(consentStatus === 'unknown' ? { consentStatus, consentAt: null, consentSource: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, id))
      .returning()

    if (Object.prototype.hasOwnProperty.call(nameUpdate, 'name')) {
      await db.update(leads).set({ name: updated.name || '', updatedAt: new Date() })
        .where(and(eq(leads.contactId, id), eq(leads.workspaceId, contact.workspaceId)))
    }
    res.json({
      message: 'Contact updated successfully',
      contact: updated,
    })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Update contact error:', error)
    res.status(500).json({ message: 'Failed to update contact' })
  }
}

// Delete contact (soft delete)
export const deleteContact = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const contact = await db.query.contacts.findFirst({
      where: eq(contacts.id, id),
    })

    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, contact.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(contact.workspaceId, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    await db
      .update(contacts)
      .set({
        isActive: false,
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, id))

    res.json({ message: 'Contact deleted successfully' })
  } catch (error) {
    console.error('Delete contact error:', error)
    res.status(500).json({ message: 'Failed to delete contact' })
  }
}

// Bulk import contacts from CSV
export const importContacts = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, contacts: contactsData } = req.body
    const userId = req.userId!

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (!Array.isArray(contactsData) || contactsData.length === 0) {
      return res.status(400).json({ message: 'Invalid contacts data' })
    }

    const imported: any[] = []
    const failed: any[] = []

    for (const contactData of contactsData) {
      try {
        const { phoneNumber, email, company, tags, customFields } = contactData

        if (!phoneNumber) {
          failed.push({ data: contactData, reason: 'Missing phone number' })
          continue
        }

        // Check for duplicate
        const existing = await db.query.contacts.findFirst({
          where: and(
            eq(contacts.workspaceId, workspaceId),
            eq(contacts.phoneNumber, phoneNumber)
          ),
        })

        if (existing?.isActive) {
          failed.push({ data: contactData, reason: 'Duplicate phone number' })
          continue
        }

        const values = {
            workspaceId,
            phoneNumber,
            ...getContactNameUpdate(contactData, existing ?? {}),
            email: email || null,
            company: company || null,
            tags: tags || [],
            customFields: customFields || {},
            consentStatus: existing?.optedOutAt ? 'opted_out' : 'consented',
            consentAt: existing?.consentAt || new Date(),
            consentSource: existing?.consentSource || 'contact_imported_for_customer_updates',
            optedOutAt: existing?.optedOutAt || null,
            optOutSource: existing?.optOutSource || null,
            isActive: true,
          }
        const [newContact] = existing
          ? await db.update(contacts).set({ ...values, updatedAt: new Date() }).where(and(eq(contacts.id, existing.id), eq(contacts.workspaceId, workspaceId))).returning()
          : await db.insert(contacts).values(values).returning()

        imported.push(newContact)
      } catch (error) {
        failed.push({ data: contactData, reason: error instanceof ZodError ? error.issues[0].message : 'Import error' })
      }
    }

    res.json({
      message: 'Import completed',
      imported: imported.length,
      failed: failed.length,
      details: {
        imported,
        failed,
      },
    })
  } catch (error) {
    console.error('Import contacts error:', error)
    res.status(500).json({ message: 'Failed to import contacts' })
  }
}

// Search contacts
export const searchContacts = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, query } = req.query
    const userId = req.userId!

    if (!workspaceId || !query) {
      return res.status(400).json({ message: 'Workspace ID and search query are required' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId as string),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId as string, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    const searchTerm = `%${query}%`
    const results = await db.query.contacts.findMany({
      where: and(
        eq(contacts.workspaceId, workspaceId as string),
        eq(contacts.isActive, true),
        or(
          ilike(contacts.name, searchTerm),
          ilike(contacts.firstName, searchTerm),
          ilike(contacts.middleName, searchTerm),
          ilike(contacts.lastName, searchTerm),
          ilike(contacts.phoneNumber, searchTerm),
          ilike(contacts.email, searchTerm)
        )
      ),
      limit: 50,
    })

    res.json({ contacts: results })
  } catch (error) {
    console.error('Search contacts error:', error)
    res.status(500).json({ message: 'Failed to search contacts' })
  }
}

// Get contact statistics
export const getContactStats = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const userId = req.userId!

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Get total count
    const countResult = await db
      .select({ count: count() })
      .from(contacts)
      .where(and(
        eq(contacts.workspaceId, workspaceId),
        eq(contacts.isActive, true)
      ))

    const total = countResult[0]?.count || 0

    // TODO: Add more statistics (by tag, recent additions, etc.)

    res.json({
      total,
      active: total, // For now, same as total
      tags: [], // TODO: Aggregate by tags
    })
  } catch (error) {
    console.error('Get contact stats error:', error)
    res.status(500).json({ message: 'Failed to fetch statistics' })
  }
}
