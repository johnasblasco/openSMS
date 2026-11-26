import { db, gatewayDb } from '../db/index.js'
import { lockSendingWorkspace, resetDeviceDay } from './gateway-pacing.service.js'
import { jobs, campaigns, messages, simLimits } from '../db/schema.js'
import { eq, and, or, inArray, sql } from 'drizzle-orm'

/**
 * Job Queue Service
 * Manages SMS job creation, assignment, and lifecycle
 */

export interface CreateJobOptions {
  workspaceId: string
  to: string
  body: string
  kind?: 'campaign' | 'reply'
  simSlot?: number | null
  campaignId?: string | null
  conversationId?: string | null
}

/**
 * Create a new SMS job
 */
export const createJob = async (options: CreateJobOptions) => {
  const {
    workspaceId,
    to,
    body,
    kind = 'campaign',
    simSlot = null,
    campaignId = null,
    conversationId = null,
  } = options

  try {
    const [job] = await db
      .insert(jobs)
      .values({
        workspaceId,
        to,
        body,
        kind,
        simSlot,
        campaignId,
        conversationId,
        status: 'pending',
      })
      .returning()

    return job
  } catch (error) {
    console.error('Failed to create job:', error)
    throw error
  }
}

/**
 * Create multiple jobs in batch (for campaigns)
 */
export const createBatchJobs = async (
  workspaceId: string,
  campaignId: string,
  recipients: Array<{ to: string; body: string; simSlot?: number; assignedDeviceId?: string; scheduledFor?: Date }>
) => {
  try {
    const jobsToInsert = recipients.map((recipient) => ({
      workspaceId,
      campaignId,
      to: recipient.to,
      body: recipient.body,
      simSlot: recipient.simSlot || null,
      assignedDeviceId: recipient.assignedDeviceId || null,
      scheduledFor: recipient.scheduledFor || null,
      kind: 'campaign' as const,
      status: 'pending' as const,
    }))

    const createdJobs = await db.insert(jobs).values(jobsToInsert).returning()

    console.log(`Created ${createdJobs.length} jobs for campaign ${campaignId}`)
    return createdJobs
  } catch (error) {
    console.error('Failed to create batch jobs:', error)
    throw error
  }
}

/**
 * Create a reply job (for two-way conversations)
 */
export const createReplyJob = async (
  workspaceId: string,
  conversationId: string,
  to: string,
  body: string,
  simSlot?: number
) => {
  return createJob({
    workspaceId,
    conversationId,
    to,
    body,
    kind: 'reply',
    simSlot: simSlot || null,
  })
}

/**
 * Get pending jobs count for a workspace
 */
export const getPendingJobsCount = async (workspaceId: string): Promise<number> => {
  try {
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.status, 'pending')
        )
      )

    return Number(result[0]?.count || 0)
  } catch (error) {
    console.error('Failed to get pending jobs count:', error)
    return 0
  }
}

/**
 * Get jobs by status
 */
export const getJobsByStatus = async (
  workspaceId: string,
  status: 'pending' | 'claimed' | 'acked' | 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown' | 'retracted',
  limit: number = 100
) => {
  try {
    return await db.query.jobs.findMany({
      where: and(
        eq(jobs.workspaceId, workspaceId),
        eq(jobs.status, status)
      ),
      limit,
      orderBy: (jobs, { asc }) => [asc(jobs.createdAt)],
    })
  } catch (error) {
    console.error('Failed to get jobs by status:', error)
    return []
  }
}

/**
 * Update job status
 */
export const updateJobStatus = async (
  jobId: string,
  status: string,
  errorCode?: string | null,
  errorMessage?: string | null
) => {
  try {
    const updateData: any = {
      status,
      updatedAt: new Date(),
    }

    if (status === 'sent' || status === 'delivered') {
      updateData.sentAt = new Date()
    }

    if (status === 'delivered') {
      updateData.deliveredAt = new Date()
    }

    if (errorCode) {
      updateData.errorCode = errorCode
    }

    if (errorMessage) {
      updateData.errorMessage = errorMessage
    }

    const [updatedJob] = await db
      .update(jobs)
      .set(updateData)
      .where(eq(jobs.id, jobId))
      .returning()

    return updatedJob
  } catch (error) {
    console.error('Failed to update job status:', error)
    throw error
  }
}

/**
 * Retract jobs that were claimed but not acknowledged within timeout
 * (5 minutes as per API contract)
 */
async function quarantineExpiredJobs(kind: 'claimed' | 'acked'): Promise<number> {
  // Never requeue a job that may already be on a disconnected phone.
  const expiredCondition = kind === 'claimed'
    ? and(eq(jobs.status, 'claimed'), sql`${jobs.claimedAt} < timezone('UTC', now()) - interval '5 minutes'`)
    : sql`(${jobs.status} = 'acked' AND ${jobs.ackedAt} < timezone('UTC', now()) - interval '10 minutes')
        OR (${jobs.status} = 'sending' AND ${jobs.updatedAt} < timezone('UTC', now()) - interval '10 minutes')`
  const candidates = await db.query.jobs.findMany({ where: expiredCondition })
  let count = 0
  for (const workspaceId of [...new Set(candidates.map(job => job.workspaceId))].sort()) {
    count += await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, workspaceId)
      const expired = await tx.update(jobs).set({ status: 'unknown', errorCode: 'UNKNOWN_TIMEOUT',
        attemptFinishedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(jobs.workspaceId, workspaceId), expiredCondition)).returning()
      for (const job of expired) {
        if (!job.deviceId) continue
        await tx.update(simLimits).set({ paused: true, consecutiveFailures: 3, pauseAcknowledged: false,
          lastSentAt: new Date(), updatedAt: new Date() })
          .where(and(eq(simLimits.deviceId, job.deviceId), eq(simLimits.simSlot, job.simSlot || 1)))
      }
      return expired.length
    })
  }
  return count
}

export const retractStaleClaims = () => quarantineExpiredJobs('claimed')
export const retractStaleAcks = () => quarantineExpiredJobs('acked')

/**
 * Cancel all pending jobs for a campaign
 */
export const cancelCampaignJobs = async (campaignId: string): Promise<number> => {
  try {
    const result = await db
      .update(jobs)
      .set({
        status: 'failed',
        errorCode: 'GENERIC',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(jobs.campaignId, campaignId),
          or(
            eq(jobs.status, 'pending'),
            eq(jobs.status, 'claimed'),
            eq(jobs.status, 'acked')
          )
        )
      )
      .returning()

    console.log(`Cancelled ${result.length} jobs for campaign ${campaignId}`)
    return result.length
  } catch (error) {
    console.error('Failed to cancel campaign jobs:', error)
    return 0
  }
}

/**
 * Get job statistics for a campaign
 */
export const getCampaignJobStats = async (campaignId: string) => {
  try {
    const campaignJobs = await db.query.jobs.findMany({
      where: eq(jobs.campaignId, campaignId),
    })

    return {
      total: campaignJobs.length,
      pending: campaignJobs.filter((j) => j.status === 'pending').length,
      claimed: campaignJobs.filter((j) => j.status === 'claimed').length,
      acked: campaignJobs.filter((j) => j.status === 'acked').length,
      sending: campaignJobs.filter((j) => j.status === 'sending').length,
      sent: campaignJobs.filter((j) => j.status === 'sent').length,
      delivered: campaignJobs.filter((j) => j.status === 'delivered').length,
      failed: campaignJobs.filter((j) => j.status === 'failed').length,
      unknown: campaignJobs.filter((j) => j.status === 'unknown').length,
      retracted: campaignJobs.filter((j) => j.status === 'retracted').length,
    }
  } catch (error) {
    console.error('Failed to get campaign job stats:', error)
    return null
  }
}

/**
 * Increment SIM sent count (for rate limiting)
 */
export const incrementSimSentCount = async (
  deviceId: string,
  simSlot: number
): Promise<void> => {
  try {
    await db
      .update(simLimits)
      .set({
        sentToday: sql`${simLimits.sentToday} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(simLimits.deviceId, deviceId),
          eq(simLimits.simSlot, simSlot)
        )
      )
  } catch (error) {
    console.error('Failed to increment SIM sent count:', error)
  }
}

/**
 * Reset daily SIM counters (should be called at midnight)
 */
export const resetDailySimCounters = async (): Promise<number> => {
  const limits = await db.query.simLimits.findMany()
  const { devices } = await import('../db/schema.js')
  let count = 0
  for (const deviceId of [...new Set(limits.map(limit => limit.deviceId))]) {
    const device = await db.query.devices.findFirst({ where: eq(devices.id, deviceId) })
    if (!device) continue
    count += await gatewayDb.transaction(async tx => {
      await lockSendingWorkspace(tx, device.workspaceId)
      return resetDeviceDay(tx, deviceId)
    })
  }
  return count
}
