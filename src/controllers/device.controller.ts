import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { devices, workspaces, workspaceUsers, messages, campaigns, simLimits, jobs } from '../db/schema.js'
import { eq, and, or, isNull, inArray, sql } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { createWorkspaceDeviceUnderLimit, WorkspaceDeviceLimitError } from '../services/workspace-device-limit.service.js'

// Manually clear a server-side SIM safety pause after the operator checks the SIM.
export const resumeSim = async (req: AuthRequest, res: Response) => {
  try {
    const { id, slot: rawSlot } = req.params
    const slot = Number(rawSlot)
    const workspaceId = req.body.workspaceId as string | undefined
    const userId = req.userId!
    if (![1, 2].includes(slot)) return res.status(400).json({ message: 'Choose a valid SIM slot.' })

    const device = await db.query.devices.findFirst({ where: and(eq(devices.id, id), isNull(devices.removedAt)) })
    if (!device || (workspaceId && device.workspaceId !== workspaceId)) return res.status(404).json({ message: 'Device not found.' })
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, device.workspaceId) })
    const membership = workspace?.ownerId !== userId ? await db.query.workspaceUsers.findFirst({ where: and(
      eq(workspaceUsers.workspaceId, device.workspaceId), eq(workspaceUsers.userId, userId),
    ) }) : undefined
    if (!workspace || (workspace.ownerId !== userId && !membership)) return res.status(403).json({ message: 'Access denied.' })

    const sim = await db.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId, id), eq(simLimits.simSlot, slot)) })
    if (!sim?.present) return res.status(404).json({ message: 'That SIM is not currently detected by the device.' })
    const [updated] = await db.update(simLimits).set({ paused: false, pauseAcknowledged: true,
      consecutiveFailures: 0, updatedAt: new Date() })
      .where(and(eq(simLimits.deviceId, id), eq(simLimits.simSlot, slot), eq(simLimits.present, true))).returning()
    return res.json({ message: 'SIM sending resumed.', sim: { slot: updated.simSlot, paused: updated.paused } })
  } catch (error) {
    console.error('Resume SIM error:', error)
    return res.status(500).json({ message: 'Could not resume this SIM.' })
  }
}
// Generate random enrollment code
function generateEnrollmentCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return code
}

// Get all devices for a workspace
export const getDevices = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.query
    const userId = req.userId!

    if (!workspaceId) {
      return res.status(400).json({ message: 'Workspace ID is required' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId as string),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    const membership = await db.query.workspaceUsers.findFirst({ where: and(
      eq(workspaceUsers.workspaceId, workspace.id), eq(workspaceUsers.userId, userId)
    ) })
    if (workspace.ownerId !== userId && !membership) return res.status(403).json({ message: 'Access denied' })

    const allDevices = await db.query.devices.findMany({
      where: and(eq(devices.workspaceId, workspaceId as string), isNull(devices.removedAt)),
      orderBy: (devices, { desc }) => [desc(devices.createdAt)],
    })

    // Collapse rows that share an install_id: the same phone re-paired before the
    // backend reused its row. Rows without an install_id are left alone, because two
    // identical phone models are only distinguishable once the app reports one.
    const seenInstallIds = new Set<string>()
    const uniqueDevices = allDevices.filter((device) => {
      const installId = (device.installId || '').trim().toLowerCase()
      if (!installId) return true
      if (seenInstallIds.has(installId)) return false
      seenInstallIds.add(installId)
      return true
    })

    const sims = uniqueDevices.length ? await db.query.simLimits.findMany({
      where: inArray(simLimits.deviceId, uniqueDevices.map(device => device.id)),
    }) : []
    res.json({ devices: uniqueDevices.map(device => ({
      ...device,
      sims: sims.filter(sim => sim.deviceId === device.id).map(sim => ({
        slot: sim.simSlot, carrier: sim.carrier, present: sim.present,
        paused: sim.paused, sentToday: sim.sentToday, dailyCap: sim.dailyCap,
      })),
    })) })
  } catch (error) {
    console.error('Get devices error:', error)
    res.status(500).json({ message: 'Failed to fetch devices' })
  }
}

// Get single device
export const getDeviceById = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, id), isNull(devices.removedAt)),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, device.workspaceId),
    })

    if (!workspace) {
      return res.status(403).json({ message: 'Access denied' })
    }

    res.json({ device })
  } catch (error) {
    console.error('Get device error:', error)
    res.status(500).json({ message: 'Failed to fetch device' })
  }
}

// Generate enrollment code for new device
export const generateEnrollment = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId, name } = req.body
    const userId = req.userId!

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Generate unique enrollment code
    let enrollmentCode = generateEnrollmentCode()
    let existing = await db.query.devices.findFirst({
      where: eq(devices.enrollmentCode, enrollmentCode),
    })

    while (existing) {
      enrollmentCode = generateEnrollmentCode()
      existing = await db.query.devices.findFirst({
        where: eq(devices.enrollmentCode, enrollmentCode),
      })
    }

    // Create device entry with pending status
    const newDevice = await createWorkspaceDeviceUnderLimit({
      workspaceId,
      name: name || 'New Device',
      status: 'offline',
      enrollmentCode,
    })

    res.status(201).json({
      message: 'Enrollment code generated',
      device: newDevice,
      enrollmentCode,
    })
  } catch (error) {
    if (error instanceof WorkspaceDeviceLimitError) return res.status(409).json({ code: 'DEVICE_LIMIT_REACHED', message: error.message })
    console.error('Generate enrollment error:', error)
    res.status(500).json({ message: 'Failed to generate enrollment code' })
  }
}

// Enroll device (called by mobile app)
export const enrollDevice = async (req: Request, res: Response) => {
  try {
    const { enrollmentCode, deviceInfo } = req.body

    if (!enrollmentCode) {
      return res.status(400).json({ message: 'Enrollment code is required' })
    }

    // Find device by enrollment code
    const device = await db.query.devices.findFirst({
      where: eq(devices.enrollmentCode, enrollmentCode),
    })

    if (!device) {
      return res.status(404).json({ message: 'Invalid enrollment code' })
    }

    if (device.status === 'active') {
      return res.status(400).json({ message: 'Device already enrolled' })
    }

    // Update device with info from mobile app
    const [enrolled] = await db
      .update(devices)
      .set({
        phoneNumber: deviceInfo?.phoneNumber || null,
        model: deviceInfo?.model || null,
        androidVersion: deviceInfo?.androidVersion || null,
        status: 'active',
        lastSyncAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(devices.id, device.id))
      .returning()

    res.json({
      message: 'Device enrolled successfully',
      device: enrolled,
      workspaceId: device.workspaceId,
    })
  } catch (error) {
    console.error('Enroll device error:', error)
    res.status(500).json({ message: 'Failed to enroll device' })
  }
}

// Update device status (called by mobile app)
export const updateDeviceStatus = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { status, batteryLevel, signalStrength } = req.body

    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, id), isNull(devices.removedAt)),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    const [updated] = await db
      .update(devices)
      .set({
        status: status || device.status,
        batteryLevel: batteryLevel !== undefined ? batteryLevel : device.batteryLevel,
        signalStrength: signalStrength !== undefined ? signalStrength : device.signalStrength,
        lastSyncAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(devices.id, id), isNull(devices.removedAt)))
      .returning()

    res.json({
      message: 'Device status updated',
      device: updated,
    })
  } catch (error) {
    console.error('Update device status error:', error)
    res.status(500).json({ message: 'Failed to update device status' })
  }
}

// Update device info
export const updateDevice = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const { name } = req.body
    const userId = req.userId!

    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, id), isNull(devices.removedAt)),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, device.workspaceId),
    })

    if (!workspace) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const [updated] = await db
      .update(devices)
      .set({
        name: name || device.name,
        updatedAt: new Date(),
      })
      .where(and(eq(devices.id, id), isNull(devices.removedAt)))
      .returning()

    res.json({
      message: 'Device updated successfully',
      device: updated,
    })
  } catch (error) {
    console.error('Update device error:', error)
    res.status(500).json({ message: 'Failed to update device' })
  }
}

// Delete device
export const deleteDevice = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    const userId = req.userId!

    const device = await db.query.devices.findFirst({
      where: eq(devices.id, id),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    // Verify workspace access
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, device.workspaceId),
    })

    const admin = workspace && workspace.ownerId !== userId
      ? await db.query.workspaceUsers.findFirst({
          where: and(
            eq(workspaceUsers.workspaceId, workspace.id),
            eq(workspaceUsers.userId, userId),
            eq(workspaceUsers.role, 'admin')
          ),
        })
      : null

    if (!workspace || (workspace.ownerId !== userId && !admin)) {
      return res.status(403).json({ message: 'Access denied' })
    }

    const now = new Date()
    await db.update(devices).set({
      removedAt: now,
      updatedAt: now,
      status: 'inactive',
      enrollmentCode: null,
    }).where(and(eq(devices.id, id), isNull(devices.removedAt)))

    res.json({ message: 'Device deleted successfully' })
  } catch (error) {
    console.error('Delete device error:', error)
    res.status(500).json({ message: 'Failed to delete device' })
  }
}

// Device sync (called by mobile app periodically)
export const syncDevice = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { batchSize = 50 } = req.query

    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, id), isNull(devices.removedAt)),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    // Update last sync time
    await db
      .update(devices)
      .set({
        lastSyncAt: new Date(),
        status: 'active',
      })
      .where(and(eq(devices.id, id), isNull(devices.removedAt)))

    // Get pending messages for this workspace
    // Priority: unassigned messages first, then messages already assigned to this device
    const pendingMessages = await db.query.messages.findMany({
      where: and(
        eq(messages.workspaceId, device.workspaceId),
        // Gateway campaigns must never also be dispatched through the legacy sync route.
        sql`NOT EXISTS (SELECT 1 FROM ${jobs} WHERE ${jobs.campaignId} = ${messages.campaignId})`,
        or(
          eq(messages.status, 'pending'),
          eq(messages.status, 'queued')
        )
      ),
      limit: Number(batchSize),
      orderBy: (messages, { asc }) => [asc(messages.createdAt)],
    })

    // Assign unassigned messages to this device
    const messagesToAssign = pendingMessages.filter(m => !m.deviceId)
    if (messagesToAssign.length > 0) {
      await db
        .update(messages)
        .set({
          deviceId: id,
          status: 'queued',
        })
        .where(
          and(
            eq(messages.workspaceId, device.workspaceId),
            or(
              ...messagesToAssign.map(m => eq(messages.id, m.id))
            )
          )
        )
    }

    // Return messages with device assignment
    const messagesWithAssignment = pendingMessages.map(m => ({
      ...m,
      deviceId: m.deviceId || id,
      status: m.deviceId ? m.status : 'queued',
    }))

    res.json({
      message: 'Sync successful',
      pendingMessages: messagesWithAssignment,
      assigned: messagesToAssign.length,
    })
  } catch (error) {
    console.error('Sync device error:', error)
    res.status(500).json({ message: 'Failed to sync device' })
  }
}


// Update message status (called by mobile app after sending)
export const updateMessageStatus = async (req: Request, res: Response) => {
  try {
    const { deviceId, messageId } = req.params
    const { status, sentAt, deliveredAt, error } = req.body

    // Validate device exists
    const device = await db.query.devices.findFirst({
      where: eq(devices.id, deviceId),
    })

    if (!device) {
      return res.status(404).json({ message: 'Device not found' })
    }

    // Validate message exists and belongs to this device
    const message = await db.query.messages.findFirst({
      where: and(
        eq(messages.id, messageId),
        eq(messages.deviceId, deviceId)
      ),
    })

    if (!message) {
      return res.status(404).json({ message: 'Message not found or not assigned to this device' })
    }

    // Update message status
    const updateData: any = {
      status: status || message.status,
    }

    if (sentAt) updateData.sentAt = new Date(sentAt)
    if (deliveredAt) updateData.deliveredAt = new Date(deliveredAt)
    if (error) updateData.error = error

    const [updated] = await db
      .update(messages)
      .set(updateData)
      .where(eq(messages.id, messageId))
      .returning()

    // Update campaign counters if this message belongs to a campaign
    if (message.campaignId) {
      const campaign = await db.query.campaigns.findFirst({
        where: eq(campaigns.id, message.campaignId),
      })

      if (campaign) {
        // Count messages by status for this campaign
        const campaignMessages = await db.query.messages.findMany({
          where: eq(messages.campaignId, message.campaignId),
        })

        const sentCount = campaignMessages.filter(m => 
          m.status === 'sent' || m.status === 'delivered'
        ).length
        const deliveredCount = campaignMessages.filter(m => 
          m.status === 'delivered'
        ).length
        const failedCount = campaignMessages.filter(m => 
          m.status === 'failed'
        ).length

        // Update campaign counters
        await db
          .update(campaigns)
          .set({
            sentCount,
            deliveredCount,
            failedCount,
            status: sentCount === campaign.totalRecipients ? 'sent' : 'sending',
          })
          .where(eq(campaigns.id, message.campaignId))
      }
    }

    res.json({
      message: 'Message status updated successfully',
      messageUpdate: updated,
    })
  } catch (error) {
    console.error('Update message status error:', error)
    res.status(500).json({ message: 'Failed to update message status' })
  }
}

export async function queueSimTest(req: AuthRequest, res: Response) {
  try {
    const { to, simSlot, count } = req.body
    const intervalMinutes = req.body.intervalMinutes === undefined ? 1 : req.body.intervalMinutes
    if (![1, 5, 10].includes(intervalMinutes)) return res.status(400).json({ message: "Choose a 1, 5 or 10 minute scheduling interval." })
    const numbers: unknown = req.body.recipients ?? [to]
    const message = req.body.message
    if (!Array.isArray(numbers) || numbers.length < 1 || numbers.length > 5 ||
        numbers.some(n => typeof n !== 'string' || !/^\+?[0-9]{8,15}$/.test(n)) ||
        (message !== undefined && (typeof message !== 'string' || !message.trim() || message.length > 160)) || !Number.isInteger(count) || count < 1 || count > 3 || !Number.isInteger(simSlot))
      return res.status(400).json({ message: 'Use 1–5 valid test numbers, a message up to 160 characters and 1–3 sends per number.' })
    const phone = await db.query.devices.findFirst({ where: and(eq(devices.id, req.params.id), isNull(devices.removedAt)) })
    if (!phone) return res.sendStatus(404)
    const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, phone.workspaceId) })
    if (workspace?.ownerId !== req.userId && !await db.query.workspaceUsers.findFirst({ where: and(eq(workspaceUsers.workspaceId, phone.workspaceId), eq(workspaceUsers.userId, req.userId!)) }))
      return res.sendStatus(403)
    const slot = await db.query.simLimits.findFirst({ where: and(eq(simLimits.deviceId,phone.id), eq(simLimits.simSlot,simSlot)) })
    if (phone.status !== 'active' || !slot?.present || slot.paused) return res.status(409).json({ message: 'The selected phone or SIM is unavailable.' })
    const start = Date.now()
    const batch = [...new Set(numbers)].flatMap((to, recipientIndex) => Array.from({ length: count }, (_, i) => ({
      kind: 'reply' as const, workspaceId: phone.workspaceId, assignedDeviceId: phone.id, simSlot, to,
      scheduledFor: new Date(start + (recipientIndex * count + i) * intervalMinutes * 60_000),
      body: message?.trim() ?? `T8XTBLAST SIM test ${i+1} of ${count}.`,
    })))
    await db.insert(jobs).values(batch)
    return res.status(202).json({ queued: batch.length })
  } catch {
    return res.status(500).json({ message: 'Could not queue the SIM test.' })
  }
}
