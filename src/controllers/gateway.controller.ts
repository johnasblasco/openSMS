import { getCampaignGap } from '../utils/campaignPacing.js'
import { Request, Response } from 'express'
import { db, gatewayDb } from '../db/index.js'
import { claimPacedJobs, configuredReplyGapSeconds, lockSendingWorkspace, normalizeSimGaps, resetDeviceDay } from '../services/gateway-pacing.service.js'
import {
  devices,
  deviceTokens,
  pairingCodes,
  jobs,
  campaigns,
  messages,
  simLimits,
  statusEvents,
  inboundMessages,
  idempotencyKeys,
  workspaces,
  conversations,
  contacts,
  subscriptions,
  conversationMessages,
} from '../db/schema.js'
import { eq, and, or, sql, inArray, gt, lte, isNull, asc } from 'drizzle-orm'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { createWorkspaceDeviceUnderLimit, WorkspaceDeviceLimitError } from '../services/workspace-device-limit.service.js'

const JWT_SECRET = process.env.JWT_SECRET!
const ACCESS_TOKEN_EXPIRES_IN = '1h' // 1 hour
const REFRESH_TOKEN_EXPIRES_IN = '30d' // 30 days

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

// Generate JWT tokens for device authentication
function generateTokens(deviceId: string) {
  const accessToken = jwt.sign(
    { deviceId, type: 'device_access' },
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN }
  )
  
  const refreshToken = jwt.sign(
    { deviceId, type: 'device_refresh' },
    JWT_SECRET,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN }
  )
  
  return {
    accessToken,
    refreshToken,
    accessExpiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
    refreshExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
  }
}

// Verify device JWT token
function verifyDeviceToken(token: string): { deviceId: string; type: string } | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any
    return { deviceId: decoded.deviceId, type: decoded.type }
  } catch {
    return null
  }
}

// Extract device from Authorization header
async function getDeviceFromToken(req: Request): Promise<any> {
  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) {
    return null
  }

  const token = authHeader.substring(7)
  const decoded = verifyDeviceToken(token)
  
  if (!decoded || decoded.type !== 'device_access') {
    return null
  }

  const device = await db.query.devices.findFirst({
    where: and(eq(devices.id, decoded.deviceId), isNull(devices.removedAt)),
  })

  return device
}

// Hash token for storage (we store hashed versions)
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

// ============================================================================
// DEVICE AUTHENTICATION ENDPOINTS
// ============================================================================

/**
 * POST /api/v1/devices/exchange
 * Exchange pairing code for access/refresh tokens
 */
export const exchangePairingCode = async (req: Request, res: Response) => {
  try {
    const { pairing_code, device: deviceInfo } = req.body
    const idempotencyKey = req.headers['idempotency-key'] as string

    // Validate input
    if (!pairing_code) {
      return res.status(400).json({ error: 'pairing_code is required' })
    }

    if (!deviceInfo || !deviceInfo.model || !deviceInfo.os_version) {
      return res.status(400).json({ error: 'device info (model, os_version) is required' })
    }

    // Find pairing code
    const pairingRecord = await db.query.pairingCodes.findFirst({
      where: eq(pairingCodes.code, pairing_code),
    })

    if (!pairingRecord) {
      return res.status(404).json({ error: 'Invalid or expired pairing code' })
    }

    // Check if already used
    if (pairingRecord.usedAt) {
      return res.status(410).json({ error: 'Pairing code already used or expired' })
    }

    // Check if expired
    if (new Date() > pairingRecord.expiresAt) {
      return res.status(410).json({ error: 'Pairing code expired' })
    }

    // Get workspace
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, pairingRecord.workspaceId),
    })

    if (!workspace) {
      return res.status(500).json({ error: 'Workspace not found' })
    }

    const installId = typeof deviceInfo.install_id === 'string' && /^[a-zA-Z0-9-]{16,64}$/.test(deviceInfo.install_id)
      ? deviceInfo.install_id.toLowerCase() : null
    const matchingDevice = installId ? await db.query.devices.findFirst({ where: and(
      eq(devices.workspaceId, workspace.id), eq(devices.installId, installId), isNull(devices.removedAt)
    ) }) : undefined
    const reconnectId = matchingDevice?.id || pairingRecord.deviceId
    if (reconnectId && !matchingDevice) {
      const target = await db.query.devices.findFirst({ where: and(
        eq(devices.id, reconnectId), eq(devices.workspaceId, workspace.id), isNull(devices.removedAt)
      ) })
      if (!target) return res.status(400).json({ error: 'Device is no longer available for reconnecting' })
    }

    // Check device limit for workspace
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.workspaceId, pairingRecord.workspaceId),
      with: {
        plan: true,
      },
    })

    if (subscription && subscription.plan) {
      const activeDevices = await db.query.devices.findMany({
        where: and(
          eq(devices.workspaceId, pairingRecord.workspaceId),
          or(
            eq(devices.status, 'active'),
            eq(devices.status, 'offline')
          )
        ),
      })

      const maxDevices = Math.min(subscription.plan.maxDevices || 1, 30)
      
      // If re-pairing existing device, don't count it
      if (!reconnectId && activeDevices.length >= maxDevices) {
        return res.status(402).json({ 
          error: 'Device limit reached',
          message: `Your plan allows ${maxDevices} device(s). Upgrade to add more.`
        })
      }
    }

    const claimed = await db.update(pairingCodes).set({ usedAt: new Date() })
      .where(and(eq(pairingCodes.id, pairingRecord.id), isNull(pairingCodes.usedAt), gt(pairingCodes.expiresAt, new Date())))
      .returning({ id: pairingCodes.id })
    if (!claimed.length) return res.status(410).json({ message: 'Pairing code used or expired' })

    // Create or update device
    let device: any
    if (reconnectId) {
      // Update existing device
      const [updated] = await db
        .update(devices)
        .set({
          installId,
          model: deviceInfo.model,
          osVersion: deviceInfo.os_version,
          manufacturer: deviceInfo.manufacturer,
          appVersion: deviceInfo.app_version,
          status: 'active',
          lastHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(devices.id, reconnectId))
        .returning()
      device = updated
    } else {
      // Create new device
      device = await createWorkspaceDeviceUnderLimit({
          workspaceId: pairingRecord.workspaceId,
          name: `${deviceInfo.manufacturer || ''} ${deviceInfo.model || 'Android Device'}`.trim(),
          installId,
          model: deviceInfo.model,
          osVersion: deviceInfo.os_version,
          manufacturer: deviceInfo.manufacturer,
          appVersion: deviceInfo.app_version,
          apiBaseUrl: pairingRecord.apiBaseUrl,
          status: 'active',
          lastHeartbeatAt: new Date(),
        })
    }

    // Generate tokens
    const { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt } = generateTokens(device.id)

    // Store tokens
    await db.insert(deviceTokens).values({
      deviceId: device.id,
      accessToken,
      refreshToken,
      accessTokenExpiresAt: accessExpiresAt,
      refreshTokenExpiresAt: refreshExpiresAt,
      lastUsedAt: new Date(),
    })

    // Mark pairing code as used
    await db
      .update(pairingCodes)
      .set({
        deviceId: device.id,
        usedAt: new Date(),
      })
      .where(eq(pairingCodes.id, pairingRecord.id))

    // Initialize SIM limits for dual SIM
    const existingLimits = await db.query.simLimits.findMany({
      where: eq(simLimits.deviceId, device.id),
    })

    if (existingLimits.length === 0) {
      await db.insert(simLimits).values([
        {
          deviceId: device.id,
          simSlot: 1,
          minGapS: 45,
          maxGapS: 90,
          dailyCap: 2147483647,
          sentToday: 0,
          paused: false,
        },
        {
          deviceId: device.id,
          simSlot: 2,
          minGapS: 45,
          maxGapS: 90,
          dailyCap: 2147483647,
          sentToday: 0,
          paused: false,
        },
      ])
    }

    res.status(200).json({
      device_id: device.id,
      workspace: {
        id: workspace.id,
        name: workspace.name,
      },
      access_token: accessToken,
      refresh_token: refreshToken,
    })
  } catch (error) {
    if (error instanceof WorkspaceDeviceLimitError) {
      return res.status(409).json({ code: 'DEVICE_LIMIT_REACHED', error: error.message })
    }
    console.error('Exchange pairing code error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

/**
 * POST /api/v1/devices/token/refresh
 * Refresh access token using refresh token
 */
export const refreshToken = async (req: Request, res: Response) => {
  try {
    const { refresh_token } = req.body

    if (!refresh_token) {
      return res.status(400).json({ error: 'refresh_token is required' })
    }

    // Verify refresh token
    const decoded = verifyDeviceToken(refresh_token)
    if (!decoded || decoded.type !== 'device_refresh') {
      return res.status(401).json({ error: 'Invalid or expired refresh token' })
    }

    // Check if token exists in database
    const tokenRecord = await db.query.deviceTokens.findFirst({
      where: eq(deviceTokens.refreshToken, refresh_token),
    })

    if (!tokenRecord || new Date() > tokenRecord.refreshTokenExpiresAt) {
      return res.status(401).json({ error: 'Invalid or expired refresh token' })
    }

    // Check if device still exists and is active
    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, decoded.deviceId), isNull(devices.removedAt)),
    })

    if (!device) {
      return res.status(403).json({ error: 'Device not found or removed' })
    }

    // Generate new token pair
    const { accessToken, refreshToken: newRefreshToken, accessExpiresAt, refreshExpiresAt } = 
      generateTokens(device.id)

    // Update token record
    await db
      .update(deviceTokens)
      .set({
        accessToken,
        refreshToken: newRefreshToken,
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
        lastUsedAt: new Date(),
      })
      .where(eq(deviceTokens.id, tokenRecord.id))

    res.status(200).json({
      access_token: accessToken,
      refresh_token: newRefreshToken,
    })
  } catch (error) {
    console.error('Refresh token error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

/**
 * POST /api/v1/devices/me/unpair
 * Unpair device (revoke all tokens)
 */
export const unpairDevice = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    // Delete all tokens for this device
    await db.delete(deviceTokens).where(eq(deviceTokens.deviceId, device.id))

    // Mark device as inactive
    await db
      .update(devices)
      .set({
        status: 'inactive',
        updatedAt: new Date(),
      })
      .where(eq(devices.id, device.id))

    res.status(200).json({ message: 'Device unpaired successfully' })
  } catch (error) {
    console.error('Unpair device error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

// ============================================================================
// JOB MANAGEMENT ENDPOINTS
// ============================================================================

/**
 * POST /api/v1/gateway/jobs/claim
 * Claim pending jobs from queue
 */
export const claimJobs = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const { campaign_limit = 3, reply_limit = 5 } = req.body
    if (![campaign_limit, reply_limit].every(value => Number.isInteger(value) && value >= 0 && value <= 100)) {
      return res.status(400).json({ error: 'Claim limits must be integers between 0 and 100.' })
    }
    const jobsToReturn = await claimPacedJobs(device, campaign_limit, reply_limit)

    // Format response
    const jobsResponse = jobsToReturn.map(job => ({
      job_id: job.id,
      to: job.to,
      body: job.body,
      sim_slot: job.simSlot || 1,
      kind: job.kind,
    }))

    res.status(200).json({ jobs: jobsResponse })
  } catch (error) {
    console.error('Claim jobs error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

/**
 * POST /api/v1/gateway/jobs/ack
 * Acknowledge claimed jobs
 */
export const acknowledgeJobs = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const { job_ids } = req.body

    if (!Array.isArray(job_ids) || job_ids.length === 0) {
      return res.status(400).json({ error: 'job_ids must be a non-empty array' })
    }

    const validJobIds = await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, device.workspaceId)
      const accepted = await tx.update(jobs).set({ status: 'acked', ackedAt: new Date(), updatedAt: new Date() })
        .where(and(inArray(jobs.id, job_ids), eq(jobs.deviceId, device.id), eq(jobs.status, 'claimed')))
        .returning({ id: jobs.id })
      return accepted.map(job => job.id)
    })

    // Jobs that weren't found or already processed
    const rejectedJobIds = job_ids.filter(id => !validJobIds.includes(id))

    res.status(200).json({
      accepted_job_ids: validJobIds,
      rejected_job_ids: rejectedJobIds,
    })
  } catch (error) {
    console.error('Acknowledge jobs error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

// ============================================================================
// STATUS & MESSAGE SYNC ENDPOINTS
// ============================================================================

/**
 * POST /api/v1/gateway/sync-outbound-status
 * Batch sync outbound SMS status events
 */
export const syncOutboundStatus = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const { events } = req.body

    if (!Array.isArray(events)) {
      return res.status(400).json({ error: 'events must be an array' })
    }

    // Limit to 50 events as per contract
    const eventsToProcess = events.slice(0, 50)

    await gatewayDb.transaction(async db => {
      await lockSendingWorkspace(db, device.workspaceId)
      await resetDeviceDay(db, device.id)
      for (const event of eventsToProcess) {
        const { event_id, job_id, status, error_code, parts_total, parts_ok, device_time } = event

        if (typeof event_id !== 'string' || typeof job_id !== 'string' || typeof status !== 'string') {
          continue // Skip invalid events
        }

        // Validate status (contract: SENDING, SENT, DELIVERED, FAILED, UNKNOWN)
        const validStatuses = ['sending', 'sent', 'delivered', 'failed', 'unknown']
        const normalizedStatus = status.toLowerCase() as 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown'

        if (!validStatuses.includes(normalizedStatus)) {
          console.warn(`Invalid status received: ${status}, skipping event ${event_id}`)
          continue
        }

        // Check if event already processed (idempotency)
        const existingEvent = await db.query.statusEvents.findFirst({
          where: eq(statusEvents.id, event_id),
        })

        if (existingEvent) {
          continue // Already processed
        }

        // Get the job to check SIM slot for failure tracking
        const job = await db.query.jobs.findFirst({
          where: and(eq(jobs.id, job_id), eq(jobs.deviceId, device.id)),
        })

        if (!job) continue
        // Only forward transitions affect counters or cooldowns. Distinct event
        // IDs reporting the same outcome must also be harmless.
        if (job.status === normalizedStatus || job.status === 'delivered' || job.status === 'failed'
          || job.status === 'pending' || job.status === 'retracted'
          || (job.status === 'sent' && normalizedStatus !== 'delivered')
          || (job.status === 'unknown' && !['sent', 'delivered'].includes(normalizedStatus))) continue
        const completedAt = new Date()
        const firstCompletion = !job.attemptFinishedAt && normalizedStatus !== 'sending'
        const firstSuccess = ['sent', 'delivered'].includes(normalizedStatus) && !['sent', 'delivered'].includes(job.status)

        // Insert status event
        await db.insert(statusEvents).values({
          id: event_id,
          jobId: job_id,
          deviceId: device.id,
          status: normalizedStatus,
          errorCode: error_code || null,
          partsTotal: parts_total || null,
          partsOk: parts_ok || null,
          deviceTime: device_time ? new Date(device_time) : null,
          serverTime: new Date(),
        })

        // Update job status
        const updateData: any = {
          status: normalizedStatus,
          updatedAt: new Date(),
        }

        if (firstCompletion) updateData.attemptFinishedAt = completedAt

        if (error_code) {
          updateData.errorCode = error_code
        }

        if (parts_total) {
          updateData.partsTotal = parts_total
        }

        if (parts_ok !== undefined) {
          updateData.partsOk = parts_ok
        }

        if (normalizedStatus === 'sent' || normalizedStatus === 'delivered') {
          updateData.sentAt = job?.sentAt || new Date()
        }

        if (normalizedStatus === 'delivered') {
          updateData.deliveredAt = new Date()
        }

        if (device_time) {
          updateData.deviceTime = new Date(device_time)
        }

        await db
          .update(jobs)
          .set(updateData)
          .where(and(
            eq(jobs.id, job_id),
            eq(jobs.deviceId, device.id)
          ))

        // Update campaign counters if this job belongs to a campaign
        if (job && job.campaignId) {
          // Keep the campaign detail rows in sync with gateway job status. Match one recipient row
          // at a time so duplicate phone numbers in a campaign remain separate sends.
          const messageStatus = normalizedStatus === 'sending' || normalizedStatus === 'unknown'
            ? 'queued'
            : normalizedStatus
          const lookupStatuses = normalizedStatus === 'delivered'
            ? ['sent', 'queued', 'pending'] as const
            : ['queued', 'pending'] as const

          let campaignMessage: typeof messages.$inferSelect | undefined
          for (const lookupStatus of lookupStatuses) {
            campaignMessage = await db.query.messages.findFirst({
              where: and(
                eq(messages.campaignId, job.campaignId),
                eq(messages.phoneNumber, job.to),
                eq(messages.status, lookupStatus),
              ),
              orderBy: [asc(messages.createdAt)],
            })
            if (campaignMessage) break
          }

          if (campaignMessage) {
            const messageUpdate: any = {
              status: messageStatus,
              deviceId: device.id,
              error: normalizedStatus === 'failed'
                ? (error_code || 'SMS send failed')
                : normalizedStatus === 'unknown'
                  ? 'Delivery status is unknown'
                  : null,
            }
            if (normalizedStatus === 'sent' || normalizedStatus === 'delivered') {
              messageUpdate.sentAt = new Date()
            }
            if (normalizedStatus === 'delivered') {
              messageUpdate.deliveredAt = new Date()
            }

            await db
              .update(messages)
              .set(messageUpdate)
              .where(eq(messages.id, campaignMessage.id))
          }

          if (firstSuccess) {
            await db
              .update(campaigns)
              .set({
                sentCount: sql`${campaigns.sentCount} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(campaigns.id, job.campaignId))
          }
          if (normalizedStatus === 'delivered') {
            await db
              .update(campaigns)
              .set({
                deliveredCount: sql`${campaigns.deliveredCount} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(campaigns.id, job.campaignId))
          } else if (normalizedStatus === 'failed') {
            await db
              .update(campaigns)
              .set({
                failedCount: sql`${campaigns.failedCount} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(campaigns.id, job.campaignId))
          }

          // Update campaign status to 'completed' if all jobs are done
          const campaignStats = await db.query.jobs.findMany({
            where: eq(jobs.campaignId, job.campaignId),
          })

          const allDone = campaignStats.every(j =>
            ['sent', 'delivered', 'failed', 'unknown'].includes(j.status)
          )

          if (allDone) {
            await db
              .update(campaigns)
              .set({
                status: 'completed',
                updatedAt: new Date(),
              })
              .where(eq(campaigns.id, job.campaignId))
          }
        }

        // Keep a shared cooldown for the physical SIM, including failed attempts.
        // Delivery receipts cannot move it or reset a later failure streak.
        if (firstCompletion || firstSuccess) {
          const simLimit = await db.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId, device.id), eq(simLimits.simSlot, job.simSlot || 1)) })
          const campaign = job.campaignId ? await db.query.campaigns.findFirst({ where: eq(campaigns.id, job.campaignId) }) : undefined
          const gap = campaign ? getCampaignGap(campaign) : configuredReplyGapSeconds() ?? Math.max(simLimit?.minGapS || 1, 20)
          const failures = normalizedStatus === 'failed' ? (simLimit?.consecutiveFailures || 0) + 1
            : normalizedStatus === 'unknown' ? Math.max(3, simLimit?.consecutiveFailures || 0) : 0
          await db.update(simLimits).set({
            ...(firstCompletion ? { lastSentAt: completedAt, nextSendAt: new Date(completedAt.getTime() + gap * 1000),
              consecutiveFailures: failures, paused: Boolean(simLimit?.paused) || failures >= 3,
              ...(!simLimit?.paused && failures >= 3 ? { pauseAcknowledged: false } : {}) } : {}),
            ...(firstSuccess ? { sentToday: sql`${simLimits.sentToday} + 1` } : {}),
            updatedAt: new Date(),
          }).where(and(eq(simLimits.deviceId, device.id), eq(simLimits.simSlot, job.simSlot || 1)))
        }
      }
    })

    res.status(200).json({ message: 'Status synced successfully' })
  } catch (error) {
    console.error('Sync outbound status error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

/**
 * POST /api/v1/gateway/sync-inbound-messages
 * Batch sync inbound SMS messages
 */
export const syncInboundMessages = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const { messages: inboundMsgs } = req.body
    const idempotencyKey = req.headers['idempotency-key'] as string

    if (!Array.isArray(inboundMsgs)) {
      return res.status(400).json({ error: 'messages must be an array' })
    }

    // Limit to 50 messages as per contract
    const messagesToProcess = inboundMsgs.slice(0, 50)

    for (const msg of messagesToProcess) {
      const { message_id, from, body, sim_slot, received_at } = msg

      if (!message_id || !from || !body) {
        continue // Skip invalid messages
      }

      await gatewayDb.transaction(async tx => {
        await lockSendingWorkspace(tx, device.workspaceId)
        // Check if message already exists (idempotency)
        const existingMsg = await tx.query.inboundMessages.findFirst({
          where: eq(inboundMessages.id, message_id),
        })

        if (existingMsg) {
          if (existingMsg.workspaceId === device.workspaceId && existingMsg.deviceId === device.id &&
              existingMsg.simSlot === null && (sim_slot === 1 || sim_slot === 2) &&
              existingMsg.fromNumber === from && existingMsg.body === body) {
            await tx.update(inboundMessages).set({ simSlot: sim_slot }).where(eq(inboundMessages.id, existingMsg.id))
          }
          return // Already processed
        }

        const normalizedReply = String(body).trim().toLowerCase().replace(/[.!\s]+$/g, '')
        const isOptOut = /^(stop|stopall|unsubscribe|cancel|end|quit|opt out|optout)$/.test(normalizedReply)
        let contact = await tx.query.contacts.findFirst({ where: and(
          eq(contacts.workspaceId, device.workspaceId), eq(contacts.phoneNumber, from),
        ) })
        if (!contact) {
          const [created] = await tx.insert(contacts).values({ workspaceId: device.workspaceId, phoneNumber: from, isActive: true }).returning()
          contact = created
        }
        if (isOptOut) {
          await tx.update(contacts).set({ consentStatus: 'opted_out', optedOutAt: new Date(), optOutSource: 'inbound_sms', updatedAt: new Date() })
            .where(and(eq(contacts.id, contact.id), eq(contacts.workspaceId, device.workspaceId)))
        }

        // Insert inbound message
        const [insertedMsg] = await tx.insert(inboundMessages).values({
          id: message_id,
          deviceId: device.id,
          workspaceId: device.workspaceId,
          fromNumber: from,
          body,
          simSlot: sim_slot || null,
          receivedAt: received_at ? new Date(received_at) : new Date(),
          serverTime: new Date(),
          processed: false,
        }).returning()

        // Create or update conversation
        let conversation = await tx.query.conversations.findFirst({
          where: and(
            eq(conversations.workspaceId, device.workspaceId),
            eq(conversations.phoneNumber, from)
          ),
        })

        if (!conversation) {
          // Create new conversation
          const [newConv] = await tx.insert(conversations).values({
            workspaceId: device.workspaceId,
            contactId: contact.id,
            phoneNumber: from,
            lastMessageAt: new Date(),
            isRead: false,
          }).returning()
          conversation = newConv
        } else {
          // Update existing conversation
          await tx
            .update(conversations)
            .set({
              contactId: contact.id,
              lastMessageAt: new Date(),
              isRead: false,
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, conversation.id))
        }

        // Add message to conversation
        await tx.insert(conversationMessages).values({
          conversationId: conversation.id,
          message: body,
          direction: 'inbound',
          status: 'delivered',
        })

        // Link inbound message to conversation
        await tx
          .update(inboundMessages)
          .set({
            conversationId: conversation.id,
            processed: true,
          })
          .where(eq(inboundMessages.id, insertedMsg.id))
      })
    }

    res.status(200).json({ message: 'Inbound messages synced successfully' })
  } catch (error) {
    console.error('Inbound message synchronization failed')
    res.status(500).json({ error: 'Internal server error' })
  }
}

// ============================================================================
// HEARTBEAT ENDPOINT
// ============================================================================

/**
 * POST /api/v1/gateway/heartbeat
 * Device heartbeat with status and configuration sync
 */
export const heartbeat = async (req: Request, res: Response) => {
  try {
    const device = await getDeviceFromToken(req)

    if (!device) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const {
      app_version,
      os_version,
      device_time,
      battery,
      network,
      sims,
      permissions,
      queue,
    } = req.body

    const reportedInstallId = req.body.install_id
    // Only this authenticated device can attach its identity. Do not steal another row's identity.
    let verifiedInstallId: string | undefined
    if (typeof reportedInstallId === 'string' && /^[a-f0-9]{64}$/.test(reportedInstallId)) {
      const existing = await db.query.devices.findFirst({ where: and(
        eq(devices.workspaceId, device.workspaceId), eq(devices.installId, reportedInstallId), isNull(devices.removedAt)
      ) })
      if (!existing || existing.id === device.id) verifiedInstallId = reportedInstallId
    }

    // Update device status with all heartbeat data
    const updateData: any = {
      lastHeartbeatAt: new Date(),
      status: 'active',
      updatedAt: new Date(),
    }

    const reportedName = req.body.device_name
    if (reportedName != null) {
      if (typeof reportedName !== 'string' || !reportedName.trim() || reportedName.length > 64) {
        return res.status(400).json({ error: 'Device name must contain 1 to 64 characters' })
      }
      updateData.name = reportedName.trim()
    }
    if (verifiedInstallId) updateData.installId = verifiedInstallId
    if (app_version) updateData.appVersion = app_version
    if (os_version) updateData.osVersion = os_version
    
    if (battery) {
      if (battery.level !== undefined) updateData.batteryLevel = battery.level
      if (battery.charging !== undefined) updateData.batteryCharging = battery.charging
    }

    // Network can be a string: "wifi", "cellular", "other", "none"
    if (network) {
      if (typeof network === 'string') {
        updateData.networkType = network
      } else if (network.type) {
        updateData.networkType = network.type
      }
    }

    if (permissions) {
      updateData.permissions = permissions
    }

    if (queue) {
      updateData.queueStatus = queue
    }

    await db
      .update(devices)
      .set(updateData)
      .where(eq(devices.id, device.id))

    const currentLimits = await gatewayDb.transaction(async db => {
      await lockSendingWorkspace(db, device.workspaceId)
      await resetDeviceDay(db, device.id)
      // Update SIM limits if SIM data provided
      if (sims && Array.isArray(sims)) {
        const reportedSlots = sims.map((sim: any) => sim.slot).filter((slot: unknown) => slot === 1 || slot === 2)
        await db.update(simLimits).set({ present: false }).where(and(
          eq(simLimits.deviceId, device.id),
          reportedSlots.length ? sql`${simLimits.simSlot} NOT IN (${sql.join(reportedSlots.map((slot: number) => sql`${slot}`), sql`, `)})` : sql`TRUE`
        ))
        for (const simData of sims) {
          if (![1, 2].includes(simData.slot)) continue

          const existingLimit = await db.query.simLimits.findFirst({
            where: and(
              eq(simLimits.deviceId, device.id),
              eq(simLimits.simSlot, simData.slot)
            ),
          })

          if (existingLimit) {
            const updateSimData: any = {
              present: true,
              updatedAt: new Date(),
            }

            if (simData.carrier) updateSimData.carrier = simData.carrier
            if (simData.signal_level !== undefined) updateSimData.signalLevel = simData.signal_level

            // A stale heartbeat cannot clear a new server pause. The phone must
            // first report the paused state before its later resume is accepted.
            if (typeof simData.paused === 'boolean') {
              if (simData.paused) {
                updateSimData.paused = true
                updateSimData.pauseAcknowledged = true
              } else if (existingLimit.pauseAcknowledged || !existingLimit.paused) {
                updateSimData.paused = false
                updateSimData.pauseAcknowledged = false
                if (existingLimit.paused) updateSimData.consecutiveFailures = 0
              }
            }
            const gaps = normalizeSimGaps(existingLimit.minGapS, existingLimit.maxGapS, simData.min_gap_s, simData.max_gap_s)
            updateSimData.minGapS = gaps.minGapS
            updateSimData.maxGapS = gaps.maxGapS
            // Daily counters are derived from idempotent status transitions.
            // Device snapshots can be stale or belong to the previous day.

            await db
              .update(simLimits)
              .set(updateSimData)
              .where(eq(simLimits.id, existingLimit.id))
          } else {
            // Create SIM limit if it doesn't exist
            await db.insert(simLimits).values({
              deviceId: device.id,
              simSlot: simData.slot,
              present: true,
              carrier: simData.carrier || null,
              signalLevel: simData.signal_level || null,
              paused: simData.paused || false,
              sentToday: 0,
              ...normalizeSimGaps(45, 90, simData.min_gap_s, simData.max_gap_s),
            })
          }
        }
      }

      // Get current SIM limits to return
      return db.query.simLimits.findMany({
        where: eq(simLimits.deviceId, device.id),
      })

    })

    // Build SIM limits response with validation
    const simLimitsResponse = currentLimits.map(limit => {
      // Validate ranges (contract: min_gap_s 1-3600, max_gap_s min_gap_s-3600)
      let minGapS = limit.minGapS
      let maxGapS = limit.maxGapS

      // Clamp min_gap_s to 1-3600
      if (minGapS < 1) minGapS = 1
      if (minGapS > 3600) minGapS = 3600

      // Clamp max_gap_s to minGapS-3600
      if (maxGapS < minGapS) maxGapS = minGapS
      if (maxGapS > 3600) maxGapS = 3600

      return {
        slot: limit.simSlot,
        min_gap_s: minGapS,
        max_gap_s: maxGapS,
        daily_cap: 2147483647, // Legacy Android compatibility; backend daily SIM quotas are disabled.
        sent_today: limit.sentToday,
        paused: limit.paused,
      }
    })

    // Validate and set poll_interval_s (contract: 5-300 seconds)
    let pollInterval = device.pollIntervalS || 10
    if (req.body.requested_poll_interval_s) {
      const requested = req.body.requested_poll_interval_s
      if (requested >= 5 && requested <= 300) {
        pollInterval = requested
        // Update device with new poll interval
        await db
          .update(devices)
          .set({ pollIntervalS: pollInterval })
          .where(eq(devices.id, device.id))
      }
    }

    // Clamp to 5-300 range
    if (pollInterval < 5) pollInterval = 5
    if (pollInterval > 300) pollInterval = 300

    res.status(200).json({
      device_name: updateData.name ?? device.name,
      poll_interval_s: pollInterval,
      sim_limits: simLimitsResponse,
    })
  } catch (error) {
    console.error('Heartbeat error:', error)
    res.status(500).json({ error: 'Internal server error' })
  }
}

