import { and, count, eq, isNull, sql } from 'drizzle-orm'
import { db, gatewayDb } from '../db/index.js'
import { devices } from '../db/schema.js'

export const MAX_WORKSPACE_DEVICES = 30

export class WorkspaceDeviceLimitError extends Error {
  constructor() {
    super(`A workspace can have at most ${MAX_WORKSPACE_DEVICES} phones. Remove a phone before connecting another.`)
    this.name = 'WorkspaceDeviceLimitError'
  }
}

export async function getWorkspaceDeviceCount(workspaceId: string) {
  const [result] = await db.select({ total: count() }).from(devices).where(and(
    eq(devices.workspaceId, workspaceId), isNull(devices.removedAt),
  ))
  return result?.total ?? 0
}

/** Serialize new device rows by workspace so concurrent pairing cannot exceed the hard cap. */
export async function createWorkspaceDeviceUnderLimit(values: typeof devices.$inferInsert) {
  return gatewayDb.transaction(async tx => {
    const workspaceId = values.workspaceId
    if (!workspaceId) throw new Error('Workspace is required to connect a phone.')
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'workspace-device-limit:' + workspaceId}))`)
    const [result] = await tx.select({ total: count() }).from(devices).where(and(
      eq(devices.workspaceId, workspaceId), isNull(devices.removedAt),
    ))
    if ((result?.total ?? 0) >= MAX_WORKSPACE_DEVICES) throw new WorkspaceDeviceLimitError()
    const [created] = await tx.insert(devices).values(values).returning()
    return created
  })
}
