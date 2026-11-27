import { Request, Response } from 'express'
import { db, gatewayDb } from '../db/index.js'
import { conversations, conversationMessages, workspaces, contacts, workspaceUsers, jobs, inboundMessages, devices, simLimits, statusEvents } from '../db/schema.js'
import { eq, and, desc, count, sql, inArray, isNull } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { getCompanyName, getCompanyPhone, getMessagePersonalizationIssue } from '../utils/messagePlaceholders.js'
import { replacePlaceholders } from '../utils/placeholder.util.js'
import { lockSendingWorkspace } from '../services/gateway-pacing.service.js'

async function canAccess(workspace: typeof workspaces.$inferSelect, userId: string) {
  if (workspace.ownerId === userId) return true
  return Boolean(await db.query.workspaceUsers.findFirst({ where: and(
    eq(workspaceUsers.workspaceId, workspace.id), eq(workspaceUsers.userId, userId)
  ) }))
}

// Get all conversations for a workspace
export const getConversations = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.query
    const { page = 1, limit = 50, unreadOnly } = req.query
    const userId = req.userId!

    if (!workspaceId) {
      return res.status(400).json({ message: 'Workspace ID is required' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId as string),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    let queryCondition: any = eq(conversations.workspaceId, workspaceId as string)
    if (unreadOnly === 'true') {
      queryCondition = and(queryCondition, eq(conversations.isRead, false))!
    }

    const { deviceId } = req.query
    if (deviceId) {
      if (typeof deviceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(deviceId))
        return res.status(400).json({ message: 'Invalid receiving device' })
      queryCondition = and(queryCondition, sql`exists (select 1 from inbound_messages i
        where i.conversation_id = ${conversations.id} and i.workspace_id = ${workspace.id}
        and i.device_id = ${deviceId}::uuid)`)
    }
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : ''
    if (search) {
      const pattern = `%${search}%`
      queryCondition = and(queryCondition, sql`(
        lower(${conversations.phoneNumber}) like ${pattern}
        or exists (select 1 from contacts c where c.id = ${conversations.contactId} and lower(coalesce(c.name, '')) like ${pattern})
        or exists (select 1 from conversation_messages m where m.conversation_id = ${conversations.id} and lower(m.message) like ${pattern})
        or exists (select 1 from inbound_messages i inner join devices d on d.id = i.device_id
          where i.conversation_id = ${conversations.id} and lower(concat_ws(' ', d.name, d.model, d.phone_number)) like ${pattern})
      )`)
    }

    const allConversations = await db.query.conversations.findMany({
      where: queryCondition,
      limit: Number(limit),
      offset: (Number(page) - 1) * Number(limit),
      orderBy: [desc(conversations.lastMessageAt)],
      with: {
        contact: true,
        messages: { limit: 1, orderBy: [desc(conversationMessages.createdAt), desc(conversationMessages.id)], columns: { message: true } },
        assignedTo: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    const receivingDevices = allConversations.length ? await db
      .selectDistinctOn([inboundMessages.conversationId], {
        conversationId: inboundMessages.conversationId, deviceId: devices.id, name: devices.name,
        model: devices.model, phoneNumber: devices.phoneNumber, simSlot: inboundMessages.simSlot,
      }).from(inboundMessages).innerJoin(devices, eq(devices.id, inboundMessages.deviceId))
      .where(and(eq(inboundMessages.workspaceId, workspace.id),
        inArray(inboundMessages.conversationId, allConversations.map(thread => thread.id)),
        typeof deviceId === 'string' ? eq(inboundMessages.deviceId, deviceId) : undefined))
      .orderBy(inboundMessages.conversationId, desc(inboundMessages.receivedAt), desc(inboundMessages.id)) : []
    const receivers = new Map(receivingDevices.map(row => [row.conversationId, row]))

    // Get total count
    const countResult = await db
      .select({ count: count() })
      .from(conversations)
      .where(queryCondition)

    const total = countResult[0]?.count || 0

    res.json({
      conversations: allConversations.map(t => ({ ...t, receiver: receivers.get(t.id) ?? null })),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    })
  } catch (error) {
    console.error('Get conversations error:', error)
    res.status(500).json({ message: 'Failed to fetch conversations' })
  }
}

// Remove selected inbox threads while preserving outbound job history.
export const deleteConversations = async (req: AuthRequest, res: Response) => {
  try {
    const conversationIds = req.body?.conversationIds
    if (!Array.isArray(conversationIds) || conversationIds.length < 1 || conversationIds.length > 100 ||
      conversationIds.some((value: unknown) => typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) ||
      new Set(conversationIds).size !== conversationIds.length) {
      return res.status(400).json({ message: 'Select between 1 and 100 valid conversations.' })
    }

    const selected = await db.select({ id: conversations.id, workspaceId: conversations.workspaceId })
      .from(conversations).where(inArray(conversations.id, conversationIds))
    if (selected.length !== conversationIds.length) return res.status(404).json({ message: 'One or more conversations were not found.' })
    const workspaceIds = [...new Set(selected.map(row => row.workspaceId))]
    if (workspaceIds.length !== 1) return res.status(400).json({ message: 'Select conversations from one workspace at a time.' })
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceIds[0]) })
    if (!workspace || !(await canAccess(workspace, req.userId!))) return res.status(403).json({ message: 'Access denied.' })

    await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspace.id)
      await tx.update(jobs).set({ conversationId: null }).where(and(
        eq(jobs.workspaceId, workspace.id), inArray(jobs.conversationId, conversationIds),
      ))
      await tx.update(inboundMessages).set({ conversationId: null }).where(and(
        eq(inboundMessages.workspaceId, workspace.id), inArray(inboundMessages.conversationId, conversationIds),
      ))
      await tx.delete(conversationMessages).where(inArray(conversationMessages.conversationId, conversationIds))
      await tx.delete(conversations).where(and(
        eq(conversations.workspaceId, workspace.id), inArray(conversations.id, conversationIds),
      ))
    })
    res.json({ deletedCount: selected.length })
  } catch (error) {
    console.error('Delete conversations error:', error)
    res.status(500).json({ message: 'Failed to delete selected conversations.' })
  }
}

// Get single conversation with messages
export const getConversationById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { page = 1, limit = 100 } = req.query
    const userId = req.userId!

    const conversation = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
      with: {
        contact: true,
        assignedTo: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, conversation.workspaceId),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(403).json({ message: 'Access denied' })
    }

    // Get messages
    const messages = await db.query.conversationMessages.findMany({
      where: eq(conversationMessages.conversationId, id),
      limit: Number(limit),
      offset: (Number(page) - 1) * Number(limit),
      orderBy: [desc(conversationMessages.createdAt), desc(conversationMessages.id)],
    })

    const requestedDeviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : undefined
    if (requestedDeviceId && !/^[0-9a-f-]{36}$/i.test(requestedDeviceId))
      return res.status(400).json({ message: 'Invalid receiving device.' })
    const incomingRoute = await db.query.inboundMessages.findFirst({
      where: and(eq(inboundMessages.workspaceId, workspace.id), eq(inboundMessages.conversationId, id),
        requestedDeviceId ? eq(inboundMessages.deviceId, requestedDeviceId) : undefined),
      orderBy: [desc(inboundMessages.receivedAt)], columns: { deviceId: true, simSlot: true },
    })
    const ids = messages.filter(m => m.direction === 'outbound').map(m => m.id)
    const replies = ids.length ? await db.select({ id: jobs.id, status: jobs.status }).from(jobs)
      .where(and(eq(jobs.conversationId, id), inArray(jobs.id, ids))) : []
    const statuses = new Map(replies.map(job => [job.id, job.status]))
    const digits = conversation.phoneNumber.replace(/[^0-9]/g, '')
    const numbers = [conversation.phoneNumber, digits, '+' + digits]
    if (/^(09[0-9]{9}|639[0-9]{9})$/.test(digits)) {
      const local = digits.slice(-10)
      numbers.push('0' + local, '+63' + local, '63' + local)
    }
    const campaign = await db.select({ id: jobs.id, message: jobs.body, status: jobs.status, createdAt: jobs.sentAt })
      .from(jobs).where(and(eq(jobs.workspaceId, workspace.id), eq(jobs.kind, 'campaign'),
        inArray(jobs.to, numbers), sql`${jobs.sentAt} IS NOT NULL`))
      .orderBy(desc(jobs.sentAt), desc(jobs.id)).limit(Number(limit)).offset((Number(page) - 1) * Number(limit))
    res.json({ conversation, incomingRoute, hasOlder: messages.length === Number(limit) || campaign.length === Number(limit), messages: [
      ...messages.map(m => ({ ...m, status: m.direction === 'outbound' ? statuses.get(m.id) ?? 'unknown' : m.status })),
      ...campaign.map(m => ({ ...m, direction: 'outbound', campaign: true })),
    ] })
  } catch (error) {
    console.error('Get conversation error:', error)
    res.status(500).json({ message: 'Failed to fetch conversation' })
  }
}

// Delete selected timeline entries and their corresponding queue/history rows.
export const deleteConversationMessages = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const messageIds = req.body?.messageIds
    if (!Array.isArray(messageIds) || messageIds.length < 1 || messageIds.length > 1000 ||
      messageIds.some((value: unknown) => typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) ||
      new Set(messageIds).size !== messageIds.length) {
      return res.status(400).json({ message: 'Select between 1 and 1000 valid messages.' })
    }
    const conversation = await db.query.conversations.findFirst({ where: eq(conversations.id, id) })
    if (!conversation) return res.status(404).json({ message: 'Conversation not found' })
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, conversation.workspaceId) })
    if (!workspace || !(await canAccess(workspace, req.userId!))) return res.status(403).json({ message: 'Access denied' })

    let deletedCount = 0
    await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspace.id)
      const selectedReplies = await tx.select({ id: jobs.id }).from(jobs).where(and(
        eq(jobs.conversationId, id), inArray(jobs.id, messageIds),
      ))
      const digits = conversation.phoneNumber.replace(/[^0-9]/g, '')
      const numbers = [conversation.phoneNumber, digits, '+' + digits]
      if (/^(09[0-9]{9}|639[0-9]{9})$/.test(digits)) {
        const local = digits.slice(-10)
        numbers.push('0' + local, '+63' + local, '63' + local)
      }
      const selectedJobs = await tx.select({ id: jobs.id }).from(jobs).where(and(
        eq(jobs.workspaceId, workspace.id), eq(jobs.kind, 'campaign'), inArray(jobs.id, messageIds), inArray(jobs.to, numbers),
      ))
      const jobIds = [...new Set([...selectedReplies, ...selectedJobs].map(job => job.id))]
      if (jobIds.length) {
        await tx.delete(statusEvents).where(inArray(statusEvents.jobId, jobIds))
        await tx.delete(jobs).where(inArray(jobs.id, jobIds))
      }
      const deletedMessages = await tx.delete(conversationMessages).where(and(
        eq(conversationMessages.conversationId, id), inArray(conversationMessages.id, messageIds),
      )).returning({ id: conversationMessages.id })
      deletedCount = new Set([...deletedMessages.map(row => row.id), ...jobIds]).size
    })
    res.json({ deletedCount })
  } catch (error) {
    console.error('Delete conversation messages error:', error)
    res.status(500).json({ message: 'Failed to delete selected messages' })
  }
}

// Create or get conversation
export const createConversation = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, contactId, phoneNumber } = req.body
    const userId = req.userId!

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Check if conversation already exists
    let existing = null
    if (contactId) {
      existing = await db.query.conversations.findFirst({
        where: and(
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.contactId, contactId)
        ),
      })
    } else if (phoneNumber) {
      existing = await db.query.conversations.findFirst({
        where: and(
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.phoneNumber, phoneNumber)
        ),
      })
    }

    if (existing) {
      return res.json({
        message: 'Conversation already exists',
        conversation: existing,
      })
    }

    // Create new conversation
    const [newConversation] = await db
      .insert(conversations)
      .values({
        workspaceId,
        contactId: contactId || null,
        phoneNumber: phoneNumber || '',
        isRead: true,
      })
      .returning()

    res.status(201).json({
      message: 'Conversation created successfully',
      conversation: newConversation,
    })
  } catch (error) {
    console.error('Create conversation error:', error)
    res.status(500).json({ message: 'Failed to create conversation' })
  }
}

// Send message (reply)
export const sendMessage = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { message } = req.body
    if (typeof message !== "string" || !message.trim()) return res.status(400).json({ message: "Enter a reply." })
    const userId = req.userId!

    const conversation = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
    })

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, conversation.workspaceId),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const recipient = await db.query.contacts.findFirst({
      where: and(eq(contacts.workspaceId, conversation.workspaceId), conversation.contactId ? eq(contacts.id, conversation.contactId) : eq(contacts.phoneNumber, conversation.phoneNumber)),
    })
    if (res.locals.dental && recipient?.consentStatus === 'opted_out') return res.status(409).json({message:'Recipient opted out.'})
    const personalizationIssue = getMessagePersonalizationIssue(message, recipient ? [recipient] : [{}], workspace.settings)
    if (personalizationIssue) return res.status(400).json(personalizationIssue)
    const personalizedMessage = replacePlaceholders(message, recipient || { phoneNumber: conversation.phoneNumber }, getCompanyName(workspace.settings), getCompanyPhone(workspace.settings))
    const { deviceId, simSlot, requestId } = req.body
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuid.test(deviceId) || !uuid.test(requestId) || !Number.isInteger(simSlot) || simSlot < 1) {
      return res.status(400).json({ message: 'Select a sending phone and SIM.' })
    }
    if (!/^\+?[0-9]{3,15}$/.test(conversation.phoneNumber.replace(/[ ()-]/g, ''))) {
      return res.status(400).json({ message: 'This sender does not have a replyable phone number.' })
    }
    const route = await db.select({ slot: simLimits.simSlot }).from(simLimits)
      .innerJoin(devices, eq(devices.id, simLimits.deviceId))
      .where(and(eq(devices.workspaceId, workspace.id), eq(devices.id, deviceId), isNull(devices.removedAt),
        eq(simLimits.simSlot, simSlot), eq(simLimits.present, true), eq(simLimits.paused, false))).limit(1)
    if (!route.length) return res.status(409).json({ message: 'This SIM is unavailable. Review the sending route.' })
    const accepted = await gatewayDb.transaction(async tx => {
      if (res.locals.dental) {
        const line = await tx.execute(sql`SELECT id FROM dental_lines WHERE key_id=${res.locals.smsRoute.id} AND revoked_at IS NULL FOR SHARE`)
        if (!line.rows.length) return false
      }
      const inserted = await tx.insert(jobs).values({ id: requestId, kind: 'reply', conversationId: id, workspaceId: workspace.id,
        to: conversation.phoneNumber, body: personalizedMessage, assignedDeviceId: deviceId, simSlot }).onConflictDoNothing().returning({ id: jobs.id })
      if (!inserted.length) {
        const prior = await tx.query.jobs.findFirst({ where: and(eq(jobs.id, requestId), eq(jobs.conversationId,id)) })
        return prior?.body === personalizedMessage && prior.assignedDeviceId === deviceId && prior.simSlot === simSlot
      }
      await tx.insert(conversationMessages).values({ id: requestId, conversationId: id, message: personalizedMessage, direction: 'outbound', status: 'pending' })
      await tx.update(conversations).set({ lastMessageAt: new Date(), updatedAt: new Date() }).where(eq(conversations.id,id))
      return true
    })
    if (!accepted) return res.status(409).json({ message: 'Reply request conflicts with another submission.' })
    res.status(202).json({ message: 'Reply queued', id: requestId })
  } catch (error) {
    console.error('Failed to queue conversation message')
    res.status(500).json({ message: 'Failed to send message' })
  }
}

// Receive inbound message (called by mobile app)
export const receiveMessage = async (req: Request, res: Response) => {
  try {
    const { workspaceId, phoneNumber, message, deviceId } = req.body

    if (!workspaceId || !phoneNumber || !message) {
      return res.status(400).json({ message: 'Missing required fields' })
    }

    // Find or create contact
    let contact = await db.query.contacts.findFirst({
      where: and(
        eq(contacts.workspaceId, workspaceId),
        eq(contacts.phoneNumber, phoneNumber)
      ),
    })

    if (!contact) {
      const [newContact] = await db
        .insert(contacts)
        .values({
          workspaceId,
          phoneNumber,
          isActive: true,
        })
        .returning()
      contact = newContact
    }

    // Apply carrier reply opt-outs at ingestion, before any later campaign can
    // select this contact. Scope the update to the authenticated device's workspace.
    const normalizedReply = String(message).trim().toLowerCase().replace(/[.!\s]+$/g, '')
    if (/^(stop|stopall|unsubscribe|cancel|end|quit|opt out|optout)$/.test(normalizedReply)) {
      await db.update(contacts).set({
        consentStatus: 'opted_out',
        optedOutAt: new Date(),
        optOutSource: 'inbound_sms',
        updatedAt: new Date(),
      }).where(and(eq(contacts.id, contact.id), eq(contacts.workspaceId, workspaceId)))
      contact = { ...contact, consentStatus: 'opted_out', optedOutAt: new Date(), optOutSource: 'inbound_sms' }
    }

    // Find or create conversation
    let conversation = await db.query.conversations.findFirst({
      where: and(
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.contactId, contact.id)
      ),
    })

    if (!conversation) {
      const [newConversation] = await db
        .insert(conversations)
        .values({
          workspaceId,
          contactId: contact.id,
          phoneNumber,
          isRead: false,
          lastMessageAt: new Date(),
        })
        .returning()
      conversation = newConversation
    } else {
      // Update existing conversation
      await db
        .update(conversations)
        .set({
          isRead: false,
          lastMessageAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversation.id))
    }

    // Create inbound message
    const [newMessage] = await db
      .insert(conversationMessages)
      .values({
        conversationId: conversation.id,
        message,
        direction: 'inbound',
        status: 'delivered',
      })
      .returning()

    res.json({
      message: 'Message received successfully',
      conversationMessage: newMessage,
    })
  } catch (error) {
    console.error('Receive message error:', error)
    res.status(500).json({ message: 'Failed to receive message' })
  }
}

// Mark conversation as read
export const markAsRead = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const conversation = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
    })

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, conversation.workspaceId),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(403).json({ message: 'Access denied' })
    }

    await db
      .update(conversations)
      .set({
        isRead: true,
        updatedAt: new Date(),
      })
      .where(and(eq(conversations.id, id), req.body?.lastMessageAt
        ? eq(conversations.lastMessageAt, new Date(req.body.lastMessageAt)) : undefined))

    res.json({ message: 'Marked as read' })
  } catch (error) {
    console.error('Mark as read error:', error)
    res.status(500).json({ message: 'Failed to mark as read' })
  }
}

// Assign conversation to user
export const assignConversation = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { assignedTo } = req.body
    const userId = req.userId!

    const conversation = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
    })

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, conversation.workspaceId),
    })

    if (!workspace || !(await canAccess(workspace, userId))) {
      return res.status(403).json({ message: 'Access denied' })
    }

    await db
      .update(conversations)
      .set({
        assignedTo: assignedTo || null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))

    res.json({ message: 'Conversation assigned successfully' })
  } catch (error) {
    console.error('Assign conversation error:', error)
    res.status(500).json({ message: 'Failed to assign conversation' })
  }
}
