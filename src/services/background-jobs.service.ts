import { cleanupAbuseRecords } from './abuse-store.js'
import { db } from '../db/index.js'
import { idempotencyKeys, deviceTokens, pairingCodes, devices } from '../db/schema.js'
import { lte, eq, and, sql } from 'drizzle-orm'
import {
  retractStaleClaims,
  retractStaleAcks,
  resetDailySimCounters,
} from './job-queue.service.js'

/**
 * Background Jobs Service
 * Handles periodic cleanup and maintenance tasks
 */

/**
 * Cleanup expired idempotency keys (older than 24 hours)
 */
export const cleanupExpiredIdempotencyKeys = async (): Promise<number> => {
  try {
    await cleanupAbuseRecords()
    const result = await db
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, new Date()))
      .returning()

    if (result.length > 0) {
      console.log(`[Cleanup] Deleted ${result.length} expired idempotency keys`)
    }

    return result.length
  } catch (error) {
    console.error('[Cleanup] Failed to delete expired idempotency keys:', error)
    return 0
  }
}

/**
 * Cleanup expired device tokens (refresh tokens older than expiry)
 */
export const cleanupExpiredTokens = async (): Promise<number> => {
  try {
    const result = await db
      .delete(deviceTokens)
      .where(lte(deviceTokens.refreshTokenExpiresAt, new Date()))
      .returning()

    if (result.length > 0) {
      console.log(`[Cleanup] Deleted ${result.length} expired device tokens`)
    }

    return result.length
  } catch (error) {
    console.error('[Cleanup] Failed to delete expired tokens:', error)
    return 0
  }
}

/**
 * Cleanup expired pairing codes (older than expiry)
 */
export const cleanupExpiredPairingCodes = async (): Promise<number> => {
  try {
    const result = await db
      .delete(pairingCodes)
      .where(and(lte(pairingCodes.expiresAt, new Date()), sql`NOT EXISTS (SELECT 1 FROM dental_pairings dp WHERE dp.id = ${pairingCodes.id})`))
      .returning()

    if (result.length > 0) {
      console.log(`[Cleanup] Deleted ${result.length} expired pairing codes`)
    }

    return result.length
  } catch (error) {
    console.error('[Cleanup] Failed to delete expired pairing codes:', error)
    return 0
  }
}

/**
 * Mark devices as offline if no heartbeat in last 5 minutes
 */
export const markOfflineDevices = async (): Promise<number> => {
  try {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000)

    const result = await db
      .update(devices)
      .set({
        status: 'offline',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devices.status, 'active'),
          lte(devices.lastHeartbeatAt, fiveMinutesAgo)
        )
      )
      .returning()

    if (result.length > 0) {
      console.log(`[Cleanup] Marked ${result.length} devices as offline`)
    }

    return result.length
  } catch (error) {
    console.error('[Cleanup] Failed to mark offline devices:', error)
    return 0
  }
}

/**
 * Run all cleanup tasks
 */
export const runCleanupTasks = async (): Promise<{
  idempotencyKeys: number
  deviceTokens: number
  pairingCodes: number
  staleClaims: number
  staleAcks: number
  offlineDevices: number
}> => {
  console.log('[Cleanup] Starting cleanup tasks...')

  const results = {
    idempotencyKeys: await cleanupExpiredIdempotencyKeys(),
    deviceTokens: await cleanupExpiredTokens(),
    pairingCodes: await cleanupExpiredPairingCodes(),
    staleClaims: await retractStaleClaims(),
    staleAcks: await retractStaleAcks(),
    offlineDevices: await markOfflineDevices(),
  }

  console.log('[Cleanup] Cleanup tasks completed:', results)
  return results
}

/**
 * Run daily maintenance tasks (at midnight)
 */
export const runDailyMaintenanceTasks = async (): Promise<{
  simCountersReset: number
}> => {
  console.log('[Maintenance] Starting daily maintenance tasks...')

  const results = {
    simCountersReset: await resetDailySimCounters(),
  }

  console.log('[Maintenance] Daily maintenance completed:', results)
  return results
}

/**
 * Start background job scheduler
 * Runs cleanup every 5 minutes
 * Runs daily maintenance at midnight
 */
export const startBackgroundJobs = () => {
  console.log('[Background Jobs] Starting scheduler...')

  // Run cleanup tasks every 5 minutes
  setInterval(async () => {
    try {
      await runCleanupTasks()
    } catch (error) {
      console.error('[Background Jobs] Cleanup task error:', error)
    }
  }, 5 * 60 * 1000) // 5 minutes

  // Run daily maintenance at midnight
  const now = new Date()
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0, 0, 0, 0
  )
  const msUntilMidnight = midnight.getTime() - now.getTime()

  // Schedule first run at midnight
  setTimeout(() => {
    runDailyMaintenanceTasks()

    // Then run every 24 hours
    setInterval(async () => {
      try {
        await runDailyMaintenanceTasks()
      } catch (error) {
        console.error('[Background Jobs] Daily maintenance error:', error)
      }
    }, 24 * 60 * 60 * 1000) // 24 hours
  }, msUntilMidnight)

  console.log('[Background Jobs] Scheduler started')
  console.log(`[Background Jobs] Next cleanup in 5 minutes`)
  console.log(`[Background Jobs] Next daily maintenance at ${midnight.toISOString()}`)

  // Run initial cleanup immediately
  runCleanupTasks().catch((error) => {
    console.error('[Background Jobs] Initial cleanup error:', error)
  })
}

/**
 * Manual trigger for cleanup (useful for testing)
 */
export const triggerManualCleanup = async () => {
  console.log('[Manual Cleanup] Triggered by admin')
  return await runCleanupTasks()
}

/**
 * Manual trigger for daily maintenance (useful for testing)
 */
export const triggerManualMaintenance = async () => {
  console.log('[Manual Maintenance] Triggered by admin')
  return await runDailyMaintenanceTasks()
}
