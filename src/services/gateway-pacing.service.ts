import { and, eq, sql } from 'drizzle-orm'
import { gatewayDb } from '../db/index.js'
import { jobs, simLimits, workspaces } from '../db/schema.js'

export type GatewayTransaction = Parameters<Parameters<typeof gatewayDb.transaction>[0]>[0]

// Serialize claims/status updates for a workspace, including different devices.
// READ COMMITTED statements after this lock see the preceding transaction's work.
export async function lockSendingWorkspace(tx: GatewayTransaction, workspaceId: string) {
  await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for('update')
}

export async function resetDeviceDay(tx: GatewayTransaction, deviceId: string) {
  // Keep the per-day attempt count for display only; it no longer limits sending.
  const reset = await tx.update(simLimits).set({ sentToday: 0, resetAt: sql`timezone('UTC', now())`, updatedAt: sql`timezone('UTC', now())` })
    .where(and(eq(simLimits.deviceId, deviceId), sql`COALESCE(${simLimits.resetAt}, ${simLimits.createdAt}) <
      timezone('UTC', date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila')`)).returning({ id: simLimits.id })
  return reset.length
}

export function normalizeSimGaps(currentMin: number, currentMax: number, reportedMin?: unknown, reportedMax?: unknown) {
  const valid = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 3600
  const minGapS = Math.max(1, currentMin, valid(reportedMin) ? reportedMin as number : 0)
  return { minGapS, maxGapS: Math.max(minGapS, currentMax, valid(reportedMax) ? reportedMax as number : 0) }
}

export function configuredReplyGapSeconds(): number | null {
  const seconds = Number(process.env.OPENSMS_REPLY_GAP_SECONDS);
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 3600 ? seconds : null;
}

export async function claimPacedJobs(device: { id: string; workspaceId: string }, campaignLimit: number, replyLimit: number) {
  const replyGap = configuredReplyGapSeconds();
  return gatewayDb.transaction(async tx => {
    await lockSendingWorkspace(tx, device.workspaceId)
    await resetDeviceDay(tx, device.id)
    const limits = await tx.query.simLimits.findMany({ where: eq(simLimits.deviceId, device.id) })
    const claimed: Array<typeof jobs.$inferSelect> = []
    // Examine all eligible candidates in priority order, claiming at most one
    // job at a time. A second pass sees the first claim inside this transaction.
    for (let pass = 0; pass < 2; pass++) {
      const remainingCampaign = campaignLimit - claimed.filter(job => job.kind === 'campaign').length
      const remainingReply = replyLimit - claimed.filter(job => job.kind === 'reply').length
      const readySlots: number[] = []
      for (const limit of limits) {
        if (!limit.present || limit.paused || claimed.some(job => job.simSlot === limit.simSlot)) continue
        const active = await tx.query.jobs.findFirst({ where: and(eq(jobs.deviceId, device.id),
          sql`COALESCE(${jobs.simSlot}, 1) = ${limit.simSlot}`,
          sql`${jobs.status} IN ('claimed', 'acked', 'sending')`) })
        if (active) continue
        readySlots.push(limit.simSlot)
      }
      if (!readySlots.length) break
      const slotSql = sql.join(readySlots.map(slot => sql`${slot}`), sql`, `)
      const job = await tx.query.jobs.findFirst({
        where: and(eq(jobs.workspaceId, device.workspaceId), eq(jobs.status, 'pending'),
          sql`COALESCE(${jobs.simSlot}, 1) IN (${slotSql})`,
          sql`(${jobs.kind} = 'reply' AND ${remainingReply} > 0 OR ${jobs.kind} = 'campaign' AND ${remainingCampaign} > 0)`,
          sql`(${jobs.scheduledFor} IS NULL OR ${jobs.scheduledFor} <= timezone('UTC', clock_timestamp()))`,
          sql`(${jobs.assignedDeviceId} IS NULL OR ${jobs.assignedDeviceId} = ${device.id})`,
          // Campaign quiet hours are enforced in the product timezone.
          // Replies are unaffected by campaign windows.
          sql`(${jobs.kind} <> 'campaign' OR EXISTS (
            SELECT 1 FROM campaigns window_campaign WHERE window_campaign.id = ${jobs.campaignId}
            AND (NOT window_campaign.send_window_enabled OR CASE WHEN window_campaign.send_window_start < window_campaign.send_window_end THEN
              to_char(timezone('Asia/Manila', clock_timestamp()), 'HH24:MI') >= window_campaign.send_window_start
              AND to_char(timezone('Asia/Manila', clock_timestamp()), 'HH24:MI') < window_campaign.send_window_end
            ELSE
              to_char(timezone('Asia/Manila', clock_timestamp()), 'HH24:MI') >= window_campaign.send_window_start
              OR to_char(timezone('Asia/Manila', clock_timestamp()), 'HH24:MI') < window_campaign.send_window_end
            END)))`,
          // Evaluate spacing for the candidate job, not for the SIM as a whole.
          // Campaign settings override saved SIM gaps and legacy next_send_at
          // cooldowns. Replies retain their independent SIM cooldown policy.
          sql`EXISTS (SELECT 1 FROM sim_limits limits
            LEFT JOIN campaigns pacing ON pacing.id = ${jobs.campaignId}
            WHERE limits.device_id = ${device.id} AND limits.sim_slot = COALESCE(${jobs.simSlot}, 1)
            AND CASE WHEN ${jobs.kind} = 'campaign' THEN
              pacing.id IS NOT NULL AND (limits.last_sent_at IS NULL OR
                limits.last_sent_at + COALESCE(pacing.suggested_gap_seconds, 20) * interval '1 second'
                  <= timezone('UTC', clock_timestamp()))
            ELSE
              (limits.last_sent_at IS NULL OR
                limits.last_sent_at + COALESCE(${replyGap}::integer, GREATEST(1, limits.min_gap_s)) * interval '1 second' <= timezone('UTC', clock_timestamp()))
              AND (limits.next_send_at IS NULL OR limits.next_send_at <= timezone('UTC', clock_timestamp()))
            END)`,
          // Only the first unfinished recipient of a campaign can advance,
          // including legacy groups with equal scheduled times.
          sql`NOT EXISTS (SELECT 1 FROM jobs preceding WHERE preceding.campaign_id = ${jobs.campaignId}
            AND preceding.id <> ${jobs.id}
            AND (preceding.status IN ('claimed', 'acked', 'sending') OR
              (preceding.status = 'pending' AND
                (COALESCE(preceding.scheduled_for, preceding.created_at), preceding.created_at, preceding.id)
                < (COALESCE(${jobs.scheduledFor}, ${jobs.createdAt}), ${jobs.createdAt}, ${jobs.id}))))`,
          // Use actual completion, never device timestamps or later delivery
          // updates. Rest replaces (rather than adds to) the normal gap.
          sql`NOT EXISTS (
            SELECT 1 FROM campaigns c CROSS JOIN LATERAL (
              SELECT MAX(j.attempt_finished_at) AS finished, COUNT(*) AS completed
              FROM jobs j WHERE j.campaign_id = c.id AND j.attempt_finished_at IS NOT NULL
            ) progress
            WHERE c.id = ${jobs.campaignId} AND progress.finished IS NOT NULL
            AND progress.finished + GREATEST(
              COALESCE(c.suggested_gap_seconds, 20),
              CASE WHEN progress.completed % GREATEST(COALESCE(c.throttle_count, 10), 1) = 0
                THEN GREATEST(COALESCE(c.suggested_gap_seconds, 20),
                  COALESCE(c.throttle_interval, 200) - (GREATEST(COALESCE(c.throttle_count, 10), 1) - 1) * COALESCE(c.suggested_gap_seconds, 20))
                ELSE 0 END,
              CASE WHEN COALESCE(c.rest_after_contacts, 100) > 0 AND COALESCE(c.rest_duration, 1200) >= 60
                AND progress.completed % COALESCE(c.rest_after_contacts, 100) = 0
                THEN COALESCE(c.rest_duration, 1200) ELSE 0 END
            ) * interval '1 second' > timezone('UTC', clock_timestamp())
          )`),
        orderBy: sql`CASE WHEN ${jobs.kind} = 'reply' THEN 0 ELSE 1 END, ${jobs.createdAt}, ${jobs.id}`,
      })
      if (!job) break
      const [updated] = await tx.update(jobs).set({ status: 'claimed', deviceId: device.id,
        simSlot: job.simSlot || 1, claimedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(jobs.id, job.id), eq(jobs.status, 'pending'))).returning()
      if (updated) claimed.push(updated)
    }
    return claimed
  })
}
