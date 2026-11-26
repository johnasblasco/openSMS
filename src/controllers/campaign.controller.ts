import { Request, Response } from 'express'
import { db, gatewayDb } from '../db/index.js'
import { campaigns, messages, contacts, workspaces, jobs, statusEvents, devices, simLimits, workspaceUsers } from '../db/schema.js'
import { eq, and, desc, asc, count, sql, inArray, isNull } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { expandAllocation, allocationSchema } from '../utils/device-allocation.js'
import { z } from 'zod'
import { replacePlaceholders } from '../utils/placeholder.util.js'
import { getCompanyName, getCompanyPhone, getMessagePersonalizationIssue } from '../utils/messagePlaceholders.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'
import { ZodError } from 'zod'
import { resolveCampaignPacing, getCampaignGap, getCampaignWaitAfter } from '../utils/campaignPacing.js'

import { lockSendingWorkspace } from '../services/gateway-pacing.service.js'
import { approvedMessageVersions, assignMessageVersions } from '../utils/messageVariations.js'
import { nextCampaignSendTime, resolveCampaignSendWindow } from '../utils/campaign-send-window.js'

// Get all campaigns for a workspace
export const getCampaigns = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.query
    const { page = 1, limit = 20 } = req.query
    const userId = req.userId!

    if (!workspaceId) {
      return res.status(400).json({ message: 'Workspace ID is required' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId as string),
    })

    if (!workspace || !await canAccessWorkspace(workspace.id, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    const allCampaigns = await db.query.campaigns.findMany({
      where: eq(campaigns.workspaceId, workspaceId as string),
      limit: Number(limit),
      offset: (Number(page) - 1) * Number(limit),
      orderBy: [desc(campaigns.createdAt), desc(campaigns.id)],
      with: {
        createdBy: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    // Get total count
    const countResult = await db
      .select({ count: count() })
      .from(campaigns)
      .where(eq(campaigns.workspaceId, workspaceId as string))

    const total = countResult[0]?.count || 0

    res.json({
      campaigns: allCampaigns,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    })
  } catch (error) {
    console.error('Get campaigns error:', error)
    res.status(500).json({ message: 'Failed to fetch campaigns' })
  }
}

// Get single campaign
export const getCampaignById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, id),
      with: {
        createdBy: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, campaign.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspace.id, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    res.json({ campaign })
  } catch (error) {
    console.error('Get campaign error:', error)
    res.status(500).json({ message: 'Failed to fetch campaign' })
  }
}

// Create campaign
export const createCampaign = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, name, message, recipientIds } = req.body
    const messageVariationsEnabled = z.boolean().default(false).parse(req.body.messageVariationsEnabled)
    const userId = req.userId!
    const hasPacing = ['throttleEnabled', 'throttleCount', 'throttleInterval', 'suggestedGapSeconds', 'restAfterContacts', 'restDuration']
      .some(field => Object.prototype.hasOwnProperty.call(req.body, field))
    const pacing = hasPacing ? resolveCampaignPacing(req.body) : {
      throttleEnabled: true,
      throttleCount: 0,
      throttleInterval: 0,
      suggestedGapSeconds: 0,
      restAfterContacts: 0,
      restDuration: 0,
    }
    const sendWindow = resolveCampaignSendWindow(req.body)

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspaceId, userId)) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Get recipients count
    let totalRecipients = 0
    if (recipientIds && Array.isArray(recipientIds)) {
      totalRecipients = recipientIds.length
    }

    const [newCampaign] = await db
      .insert(campaigns)
      .values({
        workspaceId,
        name,
        message,
        messageVariationsEnabled,
        scheduledAt: null,
        ...sendWindow,
        status: 'draft',
        totalRecipients,
        sentCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        ...pacing,
        createdBy: userId,
      })
      .returning()

    res.status(201).json({
      message: 'Campaign created successfully',
      campaign: newCampaign,
    })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Create campaign error:', error)
    res.status(500).json({ message: 'Failed to create campaign' })
  }
}

// Update campaign
export const updateCampaign = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { name, message, status } = req.body
    const messageVariationsEnabled = req.body.messageVariationsEnabled === undefined
      ? undefined : z.boolean().parse(req.body.messageVariationsEnabled)
    const userId = req.userId!

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, id),
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, campaign.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspace.id, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    // Don't allow editing sent campaigns
    if (campaign.status === 'sent' || campaign.status === 'sending' || campaign.status === 'queued' || campaign.status === 'completed') {
      return res.status(400).json({ message: 'Cannot edit campaign that is being sent or already sent' })
    }

    const hasPacingUpdate = ['throttleEnabled', 'throttleCount', 'throttleInterval', 'suggestedGapSeconds', 'restAfterContacts', 'restDuration']
      .some(field => Object.prototype.hasOwnProperty.call(req.body, field))
    // Legacy drafts can still be edited; sending requires reviewing their pace.
    const pacing = hasPacingUpdate ? resolveCampaignPacing(req.body, campaign) : {}
    const hasSendWindowUpdate = ['sendWindowEnabled', 'sendWindowStart', 'sendWindowEnd'].some(field => Object.prototype.hasOwnProperty.call(req.body, field))
    const sendWindow = hasSendWindowUpdate ? resolveCampaignSendWindow(req.body, campaign) : {}
    const [updated] = await db
      .update(campaigns)
      .set({
        name: name || campaign.name,
        message: message || campaign.message,
        ...(messageVariationsEnabled === undefined ? {} : { messageVariationsEnabled }),
        scheduledAt: null,
        status: status || campaign.status,
        ...pacing,
        ...sendWindow,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, id))
      .returning()

    res.json({
      message: 'Campaign updated successfully',
      campaign: updated,
    })
  } catch (error) {
    if (error instanceof ZodError) return res.status(400).json({ message: error.issues[0].message })
    console.error('Update campaign error:', error)
    res.status(500).json({ message: 'Failed to update campaign' })
  }
}

// Delete campaign
export const deleteCampaign = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, id),
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }

    if (!await canAccessWorkspace(campaign.workspaceId, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    // Share the claim/ack lock: either a claim completes first, or deletion
    // removes the queue before another phone can claim it. Roll back together.
    await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, campaign.workspaceId)
      const campaignJobs = await tx.query.jobs.findMany({ where: eq(jobs.campaignId, id) })
      const jobIds = campaignJobs.map(job => job.id)
      if (jobIds.length) await tx.delete(statusEvents).where(inArray(statusEvents.jobId, jobIds))
      await tx.delete(jobs).where(eq(jobs.campaignId, id))
      await tx.delete(messages).where(eq(messages.campaignId, id))
      await tx.delete(campaigns).where(eq(campaigns.id, id))
    })

    console.log(`Campaign ${id} and all related records deleted successfully`)
    res.json({ message: 'Campaign deleted successfully' })
  } catch (error) {
    console.error('Delete campaign error:', error)
    res.status(500).json({ message: 'Failed to delete campaign', error: error instanceof Error ? error.message : 'Unknown error' })
  }
}

// Delete selected campaigns in one workspace-scoped transaction.
export const deleteCampaignsBulk = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, campaignIds } = req.body || {}
    if (typeof workspaceId !== 'string' || !Array.isArray(campaignIds) || campaignIds.length < 1 || campaignIds.length > 1000 ||
      campaignIds.some((id: unknown) => typeof id !== 'string' || !z.string().uuid().safeParse(id).success) ||
      new Set(campaignIds).size !== campaignIds.length) {
      return res.status(400).json({ message: 'Select between 1 and 1000 valid campaigns.' })
    }
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const selected = await db.query.campaigns.findMany({ where: and(
      eq(campaigns.workspaceId, workspaceId), inArray(campaigns.id, campaignIds),
    ), columns: { id: true } })
    if (selected.length !== campaignIds.length) return res.status(404).json({ message: 'Some selected campaigns are no longer available. Refresh the list.' })

    await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspaceId)
      const rows = await tx.query.jobs.findMany({ where: inArray(jobs.campaignId, campaignIds), columns: { id: true } })
      const jobIds = rows.map(job => job.id)
      if (jobIds.length) await tx.delete(statusEvents).where(inArray(statusEvents.jobId, jobIds))
      await tx.delete(jobs).where(inArray(jobs.campaignId, campaignIds))
      await tx.delete(messages).where(inArray(messages.campaignId, campaignIds))
      await tx.delete(campaigns).where(and(eq(campaigns.workspaceId, workspaceId), inArray(campaigns.id, campaignIds)))
    })
    res.json({ deletedCount: campaignIds.length })
  } catch (error) {
    console.error('Bulk delete campaigns error:', error)
    res.status(500).json({ message: 'Failed to delete selected campaigns' })
  }
}

// Send campaign. A reservation is independent of the device's temporary claim lease.
export const sendCampaign = async (req: AuthRequest, res: Response) => {
  let lockedCampaign: typeof campaigns.$inferSelect | undefined
  try {
    const { id } = req.params
    const campaign = await db.query.campaigns.findFirst({ where: eq(campaigns.id, id) })
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' })
    if (campaign.status !== 'draft') return res.status(400).json({ message: 'This campaign is already queued or sent. Create a new campaign to send again.' })
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, campaign.workspaceId) })
    const membership = workspace?.ownerId !== req.userId ? await db.query.workspaceUsers.findFirst({ where: and(
      eq(workspaceUsers.workspaceId, campaign.workspaceId), eq(workspaceUsers.userId, req.userId!)
    ) }) : undefined
    if (!workspace || (workspace.ownerId !== req.userId && !membership)) {
      return res.status(403).json({ message: 'Access denied' })
    }
    let messageVersions: string[]
    try {
      messageVersions = approvedMessageVersions(campaign.message, req.body.messageVariations)
    } catch (error) {
      return res.status(400).json({ message: error instanceof ZodError
        ? 'Review the original and up to two alternatives before sending.'
        : error instanceof Error ? error.message : 'Invalid message variations.' })
    }
    const requestedIds = [...new Set(z.array(z.string().uuid()).min(1).max(100000).parse(req.body.contactIds || req.body.recipientIds))]
    const selectedContacts = await db.query.contacts.findMany({ where: and(
      eq(contacts.workspaceId, campaign.workspaceId), eq(contacts.isActive, true), inArray(contacts.id, requestedIds)
    ) })
    if (selectedContacts.length !== requestedIds.length) return res.status(400).json({ message: 'Some recipients are unavailable in this workspace. Refresh your contacts.' })
    const optedOutCount = selectedContacts.filter(contact => contact.consentStatus === 'opted_out' || contact.optedOutAt !== null).length
    const missingConsentCount = selectedContacts.filter(contact => contact.consentStatus !== 'consented').length
    const eligibleContacts = selectedContacts.filter(contact => contact.consentStatus === 'consented' && contact.optedOutAt === null)
    if (!eligibleContacts.length) return res.status(400).json({ message: 'No selected contacts are eligible to receive messages. Record consent first and remove opted-out contacts.', eligibleRecipients: 0, excludedRecipients: selectedContacts.length, optedOutRecipients: optedOutCount, consentNotRecorded: missingConsentCount })
    const ids = eligibleContacts.map(contact => contact.id)
    const companyName = getCompanyName(workspace.settings)
    const companyPhone = getCompanyPhone(workspace.settings)
    const personalizationIssue = messageVersions.map(version => getMessagePersonalizationIssue(version, eligibleContacts, workspace.settings)).find(Boolean)
    if (personalizationIssue) return res.status(400).json(personalizationIssue)
    const byId = new Map(eligibleContacts.map(contact => [contact.id, contact]))
    // Explicit selection is required. Older web clients must refresh before sending.
    let assignments: ReturnType<typeof expandAllocation>
    try {
      assignments = expandAllocation(req.body.deviceAllocation, ids.length)
    } catch {
      return res.status(400).json({ message: 'Select devices and SIMs, and allocate every recipient before sending.' })
    }
    const allocation = allocationSchema.parse(req.body.deviceAllocation)
    const selectedIds = [...new Set(allocation.map(row => row.deviceId))]
    const selectedDevices = await db.query.devices.findMany({ where: and(
      inArray(devices.id, selectedIds), eq(devices.workspaceId, campaign.workspaceId), isNull(devices.removedAt)
    ) })
    if (selectedDevices.length !== selectedIds.length) return res.status(400).json({ message: 'A selected device is no longer in this workspace.' })
    const limits = await db.query.simLimits.findMany({ where: inArray(simLimits.deviceId, selectedIds) })
    for (const row of allocation) {
      const sim = limits.find(sim => sim.deviceId === row.deviceId && sim.simSlot === row.simSlot)
      if (!sim?.present || sim.paused) return res.status(400).json({ message: 'A selected SIM is missing or paused. Refresh the device selection.' })
    }
    const requestedSchedule = req.body.scheduledAt === undefined ? campaign.scheduledAt : req.body.scheduledAt
    if (requestedSchedule !== null && requestedSchedule !== undefined &&
      !(requestedSchedule instanceof Date) && typeof requestedSchedule !== 'string') {
      return res.status(400).json({ message: 'Choose a valid campaign date and time' })
    }
    const scheduledTime = requestedSchedule ? new Date(requestedSchedule) : null
    if (scheduledTime && !Number.isFinite(scheduledTime.getTime())) {
      return res.status(400).json({ message: 'Choose a valid campaign date and time' })
    }
    const now = Date.now()
    const futureScheduledTime = scheduledTime && scheduledTime.getTime() > now ? scheduledTime : null
    const start = futureScheduledTime || new Date(now)
    const pacing = resolveCampaignPacing({}, campaign)
    const assignedMessages = assignMessageVersions(messageVersions, assignments)
    const messageEntries = ids.map((contactId, index) => {
      const contact = byId.get(contactId)!
      return { campaignId: id, workspaceId: campaign.workspaceId, contactId,
        phoneNumber: contact.phoneNumber, message: replacePlaceholders(assignedMessages[index], contact, companyName, companyPhone), status: 'pending' as const }
    })
    let nextScheduledTime = start
    const jobEntries = messageEntries.map((message, index) => {
      nextScheduledTime = nextCampaignSendTime(nextScheduledTime, campaign.sendWindowStart || '07:00', campaign.sendWindowEnd || '21:00', campaign.sendWindowEnabled === true)
      const scheduledFor = nextScheduledTime
      if (index < messageEntries.length - 1) nextScheduledTime = new Date(nextScheduledTime.getTime() + getCampaignWaitAfter(index + 1, pacing) * 1000)
      return { campaignId: id, workspaceId: campaign.workspaceId, to: message.phoneNumber, body: message.message,
        ...assignments[index], kind: 'campaign' as const, status: 'pending' as const, scheduledFor }
    })
    // Compare-and-set prevents two clicks/clients from queuing the campaign twice.
    const [locked] = await db.update(campaigns).set({ status: 'sending', totalRecipients: ids.length, scheduledAt: futureScheduledTime, updatedAt: new Date() })
      .where(and(eq(campaigns.id, id), eq(campaigns.status, 'draft'))).returning()
    if (!locked) return res.status(409).json({ message: 'This campaign is already queued or sent. Create a retry campaign to send again.' })
    lockedCampaign = campaign
    // Keep message history, delivery jobs, and queued status atomic.
    await db.transaction(async tx => {
      await tx.insert(messages).values(messageEntries)
      await tx.insert(jobs).values(jobEntries)
      await tx.update(campaigns).set({ status: 'queued', totalRecipients: ids.length, scheduledAt: futureScheduledTime, updatedAt: new Date() }).where(eq(campaigns.id, id))
    })
    lockedCampaign = undefined
    return res.json({ message: 'Campaign queued for eligible contacts', queued: ids.length, eligibleRecipients: ids.length, excludedRecipients: requestedIds.length - ids.length, optedOutRecipients: optedOutCount, consentNotRecorded: missingConsentCount, deviceAllocation: allocation })
  } catch (error) {
    if (lockedCampaign) {
      await db.update(campaigns).set({ status: lockedCampaign.status, updatedAt: new Date() })
        .where(and(eq(campaigns.id, lockedCampaign.id), eq(campaigns.status, 'sending')))
    }
    if (error instanceof z.ZodError) return res.status(400).json({ message: 'Invalid campaign recipients or allocation.' })
    console.error('Send campaign error:', error)
    return res.status(500).json({ message: 'Failed to send campaign' })
  }
}

// Get campaign statistics
export const getCampaignStats = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, id),
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, campaign.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspace.id, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    // Jobs are the source of truth for delivery state; the original message rows are recipient records.
    const campaignJobs = await db.query.jobs.findMany({
      where: eq(jobs.campaignId, id),
    })

    const queuedStatuses = new Set(['claimed', 'acked', 'sending'])

    const stats = {
      total: campaign.totalRecipients,
      sent: campaign.sentCount,
      delivered: campaign.deliveredCount,
      failed: campaign.failedCount,
      pending: campaignJobs.filter(job => job.status === 'pending' || job.status === 'retracted').length,
      queued: campaignJobs.filter(job => queuedStatuses.has(job.status)).length,
    }

    res.json({ stats })
  } catch (error) {
    console.error('Get campaign stats error:', error)
    res.status(500).json({ message: 'Failed to fetch statistics' })
  }
}

// Get campaign messages
export const getCampaignMessages = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { page = 1, limit = 50, status } = req.query
    const userId = req.userId!

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, id),
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, campaign.workspaceId),
    })

    if (!workspace || !await canAccessWorkspace(workspace.id, userId)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const [messageRows, campaignJobs] = await Promise.all([
      db.query.messages.findMany({
        where: eq(messages.campaignId, id),
        orderBy: [asc(messages.createdAt), asc(messages.id)],
      }),
      db.query.jobs.findMany({
        where: eq(jobs.campaignId, id),
        orderBy: [asc(jobs.createdAt)],
      }),
    ])

    // Match each job to one recipient row. This also corrects stale "pending" rows created
    // before gateway status events were mirrored into the campaign message table.
    const jobsByRecipient = new Map<string, typeof campaignJobs>()
    for (const job of campaignJobs) {
      const recipientJobs = jobsByRecipient.get(job.to) ?? []
      recipientJobs.push(job)
      jobsByRecipient.set(job.to, recipientJobs)
    }

    const campaignMessages = messageRows.map(message => {
      const recipientJobs = jobsByRecipient.get(message.phoneNumber)
      const job = recipientJobs?.shift()
      if (!job) return message

      const statusByJob: Record<string, string> = {
        pending: 'pending',
        claimed: 'queued',
        acked: 'queued',
        sending: 'queued',
        sent: 'sent',
        delivered: 'delivered',
        failed: 'failed',
        unknown: 'queued',
        retracted: 'pending',
      }

      return {
        ...message,
        status: statusByJob[job.status] ?? message.status,
        deviceId: job.deviceId ?? message.deviceId,
        sentAt: job.sentAt ?? message.sentAt,
        deliveredAt: job.deliveredAt ?? message.deliveredAt,
        error: job.errorCode ?? message.error,
      }
    })

    const filteredMessages = status
      ? campaignMessages.filter(message => message.status === status)
      : campaignMessages
    const total = filteredMessages.length
    const pageSize = Number(limit)
    const offset = (Number(page) - 1) * pageSize
    const pagedMessages = filteredMessages.slice(offset, offset + pageSize)
    const pendingJobs = campaignJobs.filter(job => job.status === 'pending' || job.status === 'retracted')
      .sort((a, b) => (a.scheduledFor?.getTime() ?? a.createdAt.getTime()) - (b.scheduledFor?.getTime() ?? b.createdAt.getTime())
        || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    const activeJob = campaignJobs.find(job => ['claimed', 'acked', 'sending'].includes(job.status))
    const completedCount = campaignJobs.filter(job => job.attemptFinishedAt).length
    let pacingTracker: Record<string, unknown>
    if (activeJob) {
      pacingTracker = {
        state: activeJob.status === 'sending' ? 'sending' : 'waiting_for_phone',
        currentRecipient: completedCount + 1,
        totalRecipients: campaignJobs.length,
      }
    } else if (!pendingJobs.length) {
      pacingTracker = { state: 'complete', nextRecipient: null }
    } else {
      const nextJob = pendingJobs[0]
      const assignedDeviceId = nextJob.assignedDeviceId ?? nextJob.deviceId
      const slot = nextJob.simSlot || 1
      const [device, simLimit] = assignedDeviceId ? await Promise.all([
        db.query.devices.findFirst({ where: eq(devices.id, assignedDeviceId) }),
        db.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId, assignedDeviceId), eq(simLimits.simSlot, slot)) }),
      ]) : [undefined, undefined]
    const sourcePendingCount = campaignJobs.filter(job => job.status === 'pending' && (job.assignedDeviceId ?? job.deviceId) === assignedDeviceId).length
    const details = { nextRecipient: completedCount + 1, totalRecipients: campaignJobs.length, deviceName: device?.name, simSlot: slot,
      sourceDeviceId: assignedDeviceId, sourcePendingCount }
      if (!device || !simLimit?.present) {
        pacingTracker = { ...details, state: 'waiting_for_sim' }
      } else if (device.status !== 'active') {
        pacingTracker = { ...details, state: 'waiting_for_phone' }
      } else if (simLimit.paused) {
        pacingTracker = { ...details, state: 'paused' }
      } else {
        const otherActiveJob = await db.query.jobs.findFirst({ where: and(
          eq(jobs.deviceId, assignedDeviceId!), eq(jobs.simSlot, slot), sql`${jobs.status} IN ('claimed', 'acked', 'sending')`,
          sql`${jobs.campaignId} IS DISTINCT FROM ${id}`,
        ) })
        if (otherActiveJob) {
          pacingTracker = { ...details, state: 'waiting_for_queue' }
        } else {
          const gap = getCampaignGap(campaign)
          const waitAfterPrevious = getCampaignWaitAfter(completedCount, campaign)
          const campaignReadyAt = campaignJobs.filter(job => job.attemptFinishedAt)
            .sort((a, b) => b.attemptFinishedAt!.getTime() - a.attemptFinishedAt!.getTime())[0]?.attemptFinishedAt
          const scheduledAt = nextJob.scheduledFor?.getTime() ?? Date.now()
          // Match the gateway's campaign-specific spacing, including legacy
          // SIM rows with a longer saved next_send_at cooldown.
          const lastSendReadyAt = simLimit.lastSentAt
            ? simLimit.lastSentAt.getTime() + gap * 1000
            : 0
          const simReadyAt = lastSendReadyAt
          const campaignReadyTime = campaignReadyAt ? campaignReadyAt.getTime() + Math.max(0, waitAfterPrevious) * 1000 : 0
          const readyAt = new Date(Math.max(scheduledAt, simReadyAt, campaignReadyTime))
          const nextSend = nextCampaignSendTime(readyAt, campaign.sendWindowStart || '07:00', campaign.sendWindowEnd || '21:00', campaign.sendWindowEnabled === true)
          const waitingForWindow = nextSend.getTime() > readyAt.getTime()
          pacingTracker = { ...details, state: waitingForWindow ? 'waiting_for_window' : 'countdown', nextSendAt: nextSend.toISOString() }
        }
      }
    }

    res.json({
      messages: pagedMessages,
      pacingTracker,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    })
  } catch (error) {
    console.error('Get campaign messages error:', error)
    res.status(500).json({ message: 'Failed to fetch messages' })
  }
}

// Explicit recovery path: only pending sends reserved for the unavailable phone move.
export const reassignPendingCampaignJobs = async (req: AuthRequest, res: Response) => {
  try {
    const { id: campaignId } = req.params
    const { workspaceId, sourceDeviceId, replacementDeviceId, simSlot } = req.body as {
      workspaceId?: string; sourceDeviceId?: string; replacementDeviceId?: string; simSlot?: number
    }
    if (!workspaceId || !sourceDeviceId || !replacementDeviceId || !Number.isInteger(simSlot) || (simSlot !== 1 && simSlot !== 2)) {
      return res.status(400).json({ message: 'Workspace, source device, replacement device, and SIM slot are required.' })
    }
    const campaign = await db.query.campaigns.findFirst({ where: and(eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId)) })
    if (!campaign) return res.status(404).json({ message: 'Campaign not found.' })
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied.' })
    if (campaign.status !== 'queued' && campaign.status !== 'sending') return res.status(409).json({ message: 'Only an active campaign can be recovered.' })

    const [source, replacement, targetSim] = await Promise.all([
      db.query.devices.findFirst({ where: and(eq(devices.id, sourceDeviceId), eq(devices.workspaceId, workspaceId)) }),
      db.query.devices.findFirst({ where: and(eq(devices.id, replacementDeviceId), eq(devices.workspaceId, workspaceId), isNull(devices.removedAt)) }),
      db.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId, replacementDeviceId), eq(simLimits.simSlot, simSlot!)) }),
    ])
    if (!source || source.status === 'active' && !source.removedAt) return res.status(409).json({ message: 'The assigned phone is still active. Refresh campaign status before reassigning.' })
    if (!replacement || replacement.status !== 'active' || replacement.id === sourceDeviceId) return res.status(400).json({ message: 'Choose a different active phone in this workspace.' })
    if (!targetSim?.present || targetSim.paused) return res.status(400).json({ message: 'Choose a SIM that is present and not paused.' })

    const reassigned = await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspaceId)
      return tx.update(jobs).set({ assignedDeviceId: replacementDeviceId, simSlot: simSlot!, updatedAt: new Date() })
        .where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.campaignId, campaignId), eq(jobs.status, 'pending'),
          sql`COALESCE(${jobs.assignedDeviceId}, ${jobs.deviceId}) = ${sourceDeviceId}`))
        .returning({ id: jobs.id })
    })
    if (!reassigned.length) return res.status(409).json({ message: 'No pending messages remain assigned to that phone.' })
    return res.json({ reassignedCount: reassigned.length, replacementDeviceName: replacement.name, simSlot })
  } catch (error) {
    console.error('Reassign pending campaign jobs error:', error)
    return res.status(500).json({ message: 'Failed to reassign pending messages.' })
  }
}
