import { Response } from 'express'
import { db } from '../db/index.js'
import { leads, contacts } from '../db/schema.js'
import { eq, and, ilike, desc, sql } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { ZodError } from 'zod'
import { getContactNameParts, getContactNameUpdate } from '../utils/contactNames.js'

/**
 * Get all leads for a workspace
 * GET /api/leads/:workspaceId
 */
export const getLeads = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { status, assignedTo, search, limit = '50', offset = '0' } = req.query

    let query = db.select({ lead: leads, contact: contacts }).from(leads)
      .leftJoin(contacts, and(eq(contacts.id, leads.contactId), eq(contacts.workspaceId, leads.workspaceId))) as any

    // Apply filters
    const filters = [eq(leads.workspaceId, workspaceId)]
    if (status) {
      filters.push(eq(leads.status, status as string))
    }
    if (assignedTo) {
      filters.push(eq(leads.assignedTo, assignedTo as string))
    }
    if (search) {
      filters.push(
        sql`(COALESCE(${contacts.name}, ${leads.name}) ILIKE ${'%' + search + '%'} OR ${leads.phoneNumber} ILIKE ${'%' + search + '%'})`
      )
    }

    query = query.where(and(...filters)!)

    const result = await query
      .orderBy(desc(leads.createdAt))
      .limit(parseInt(limit as string))
      .offset(parseInt(offset as string))

    // Get total count
    const totalCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(leads)
      .leftJoin(contacts, and(eq(contacts.id, leads.contactId), eq(contacts.workspaceId, leads.workspaceId)))
      .where(and(...filters))

    res.json({
      leads: result.map(({ lead, contact }: { lead: typeof leads.$inferSelect; contact: typeof contacts.$inferSelect | null }) => {
        const parts = getContactNameParts(contact || { name: lead.name })
        return { ...lead, name: parts.fullName, firstName: contact?.firstName ?? null, middleName: contact?.middleName ?? null, lastName: contact?.lastName ?? null }
      }),
      total: totalCount[0]?.count || 0,
      limit: parseInt(limit as string),
      offset: parseInt(offset as string),
    })
  } catch (error) {
    console.error('Get leads error:', error)
    res.status(500).json({ message: 'Failed to fetch leads' })
  }
}

/**
 * Get single lead details
 * GET /api/leads/:workspaceId/:leadId
 */
export const getLeadById = async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params

    const lead = await db.query.leads.findFirst({
      where: eq(leads.id, leadId),
      with: {
        contact: true,
        assignedTo: {
          columns: {
            password: false,
          },
        },
      },
    })

    if (!lead) {
      return res.status(404).json({ message: 'Lead not found' })
    }

    res.json({ ...lead, name: getContactNameParts(lead.contact || { name: lead.name }).fullName,
      firstName: lead.contact?.firstName ?? null, middleName: lead.contact?.middleName ?? null, lastName: lead.contact?.lastName ?? null })
  } catch (error) {
    console.error('Get lead by id error:', error)
    res.status(500).json({ message: 'Failed to fetch lead' })
  }
}

/**
 * Create a new lead
 * POST /api/leads/:workspaceId
 */
export const createLead = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { phoneNumber, email, status, source, assignedTo, value, notes, customFields } = req.body

    if (!phoneNumber) {
      return res.status(400).json({ message: 'Phone number is required' })
    }

    // Check if contact exists, if not create one
    let contact = await db.query.contacts.findFirst({
      where: and(
        eq(contacts.workspaceId, workspaceId),
        eq(contacts.phoneNumber, phoneNumber)
      ),
    })

    const nameUpdate = getContactNameUpdate(req.body, contact || {})
    const name = getContactNameParts({ ...contact, ...nameUpdate }).fullName
    if (!name) return res.status(400).json({ message: 'Enter the contact name fields or a full name' })
    let contactId = contact?.id

    if (!contact) {
      // Create new contact
      const [newContact] = await db
        .insert(contacts)
        .values({
          workspaceId,
          phoneNumber,
          ...nameUpdate,
          name,
          email: email || null,
        })
        .returning()
      
      contactId = newContact.id
      contact = newContact
    } else if (Object.keys(nameUpdate).length) {
      const [updatedContact] = await db.update(contacts).set({ ...nameUpdate, updatedAt: new Date() })
        .where(and(eq(contacts.id, contact.id), eq(contacts.workspaceId, workspaceId))).returning()
      contact = updatedContact
      await db.update(leads).set({ name, updatedAt: new Date() })
        .where(and(eq(leads.contactId, contactId!), eq(leads.workspaceId, workspaceId)))
    }

    // Create lead
    const [lead] = await db
      .insert(leads)
      .values({
        workspaceId,
        contactId,
        name,
        phoneNumber,
        email: email || null,
        status: status || 'new',
        source: source || 'manual',
        assignedTo: assignedTo || null,
        value: value || null,
        notes: notes || null,
        customFields: customFields || {},
      })
      .returning()

    res.status(201).json({ ...lead, firstName: contact?.firstName ?? null, middleName: contact?.middleName ?? null, lastName: contact?.lastName ?? null })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Create lead error:', error)
    res.status(500).json({ message: 'Failed to create lead' })
  }
}

/**
 * Update a lead
 * PUT /api/leads/:workspaceId/:leadId
 */
export const updateLead = async (req: AuthRequest, res: Response) => {
  try {
    const { leadId, workspaceId } = req.params
    const { phoneNumber, email, status, assignedTo, value, notes, customFields } = req.body
    const existing = await db.query.leads.findFirst({
      where: and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)),
      with: { contact: true },
    })
    if (!existing) return res.status(404).json({ message: 'Lead not found' })
    const nameUpdate = getContactNameUpdate(req.body, existing.contact || { name: existing.name })
    let linkedContact = existing.contact
    if (Object.keys(nameUpdate).length) {
      if (!linkedContact) {
        linkedContact = await db.query.contacts.findFirst({ where: and(eq(contacts.workspaceId, workspaceId), eq(contacts.phoneNumber, existing.phoneNumber)) }) || null
      }
      if (linkedContact) {
        const [updatedContact] = await db.update(contacts).set({ ...nameUpdate, updatedAt: new Date() })
          .where(and(eq(contacts.id, linkedContact.id), eq(contacts.workspaceId, workspaceId))).returning()
        linkedContact = updatedContact
      } else {
        const [createdContact] = await db.insert(contacts).values({ workspaceId, phoneNumber: existing.phoneNumber, ...nameUpdate }).returning()
        linkedContact = createdContact
      }
      await db.update(leads).set({ name: getContactNameParts(linkedContact).fullName, updatedAt: new Date() })
        .where(and(eq(leads.contactId, linkedContact.id), eq(leads.workspaceId, workspaceId)))
    }

    const [updated] = await db
      .update(leads)
      .set({
        ...(linkedContact && { contactId: linkedContact.id, name: getContactNameParts(linkedContact).fullName }),
        ...(!linkedContact && nameUpdate.name !== undefined && { name: nameUpdate.name || '' }),
        ...(phoneNumber && { phoneNumber }),
        ...(email !== undefined && { email }),
        ...(status && { status }),
        ...(assignedTo !== undefined && { assignedTo }),
        ...(value !== undefined && { value }),
        ...(notes !== undefined && { notes }),
        ...(customFields && { customFields }),
        updatedAt: new Date(),
      })
      .where(and(eq(leads.id, leadId), eq(leads.workspaceId, workspaceId)))
      .returning()

    if (!updated) {
      return res.status(404).json({ message: 'Lead not found' })
    }

    res.json({ ...updated, firstName: linkedContact?.firstName ?? null, middleName: linkedContact?.middleName ?? null, lastName: linkedContact?.lastName ?? null })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Update lead error:', error)
    res.status(500).json({ message: 'Failed to update lead' })
  }
}

/**
 * Delete a lead
 * DELETE /api/leads/:workspaceId/:leadId
 */
export const deleteLead = async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params

    await db.delete(leads).where(eq(leads.id, leadId))

    res.json({ message: 'Lead deleted successfully' })
  } catch (error) {
    console.error('Delete lead error:', error)
    res.status(500).json({ message: 'Failed to delete lead' })
  }
}

/**
 * Convert lead to customer (mark as converted)
 * POST /api/leads/:workspaceId/:leadId/convert
 */
export const convertLead = async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params
    const { notes } = req.body

    const [converted] = await db
      .update(leads)
      .set({
        status: 'converted',
        notes: notes || null,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId))
      .returning()

    if (!converted) {
      return res.status(404).json({ message: 'Lead not found' })
    }

    res.json({
      lead: converted,
      message: 'Lead converted successfully',
    })
  } catch (error) {
    console.error('Convert lead error:', error)
    res.status(500).json({ message: 'Failed to convert lead' })
  }
}

/**
 * Assign lead to user
 * PUT /api/leads/:workspaceId/:leadId/assign
 */
export const assignLead = async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params
    const { userId } = req.body

    if (!userId) {
      return res.status(400).json({ message: 'User ID is required' })
    }

    const [updated] = await db
      .update(leads)
      .set({
        assignedTo: userId,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId))
      .returning()

    if (!updated) {
      return res.status(404).json({ message: 'Lead not found' })
    }

    res.json(updated)
  } catch (error) {
    console.error('Assign lead error:', error)
    res.status(500).json({ message: 'Failed to assign lead' })
  }
}

/**
 * Get lead pipeline statistics
 * GET /api/leads/:workspaceId/stats
 */
export const getLeadStats = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params

    const stats = await db.execute(sql`
      SELECT 
        status,
        COUNT(*) as count,
        SUM(value) as total_value
      FROM ${leads}
      WHERE workspace_id = ${workspaceId}
      GROUP BY status
    `)

    // Get total leads
    const total = await db
      .select({ count: sql<number>`count(*)` })
      .from(leads)
      .where(eq(leads.workspaceId, workspaceId))

    res.json({
      total: total[0]?.count || 0,
      byStatus: stats.rows,
    })
  } catch (error) {
    console.error('Get lead stats error:', error)
    res.status(500).json({ message: 'Failed to fetch lead statistics' })
  }
}

/**
 * Bulk update lead status
 * PUT /api/leads/:workspaceId/bulk/status
 */
export const bulkUpdateLeadStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { leadIds, status } = req.body

    if (!leadIds || !Array.isArray(leadIds) || leadIds.length === 0) {
      return res.status(400).json({ message: 'Lead IDs array is required' })
    }

    if (!status) {
      return res.status(400).json({ message: 'Status is required' })
    }

    await db
      .update(leads)
      .set({
        status,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leads.workspaceId, workspaceId),
          sql`${leads.id} = ANY(${leadIds})`
        )
      )

    res.json({
      message: `${leadIds.length} leads updated successfully`,
      updatedCount: leadIds.length,
    })
  } catch (error) {
    console.error('Bulk update lead status error:', error)
    res.status(500).json({ message: 'Failed to bulk update leads' })
  }
}
