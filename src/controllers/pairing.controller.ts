import { canAccessWorkspace } from '../utils/workspaceAccess.js'
import { createRequire } from 'node:module'
import { Request, Response } from 'express'
import { db } from '../db/index.js'
import { pairingCodes, devices, deviceTokens, workspaces, simLimits } from '../db/schema.js'
import { eq, and, gt, isNull } from 'drizzle-orm'
import { generateDeviceTokens, generatePairingCode } from '../utils/deviceAuth.js'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { createWorkspaceDeviceUnderLimit, getWorkspaceDeviceCount, MAX_WORKSPACE_DEVICES, WorkspaceDeviceLimitError } from '../services/workspace-device-limit.service.js'

const qrEncoder = createRequire(import.meta.url)('qrcode') as {
  toDataURL(value: string): Promise<string>
}

/**
 * Generate QR code data for device pairing
 * POST /api/v1/devices/pairing/generate
 * Called by web dashboard
 */
export const generatePairingQR = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.body
    const userId = req.userId!

    // Verify workspace access
    if (!(await canAccessWorkspace(workspaceId, userId))) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    if (await getWorkspaceDeviceCount(workspaceId) >= MAX_WORKSPACE_DEVICES) {
      return res.status(409).json({
        code: 'DEVICE_LIMIT_REACHED',
        message: `This workspace already has ${MAX_WORKSPACE_DEVICES} phones. Remove a phone before connecting another.`,
      })
    }

    // Generate unique pairing code
    let code = generatePairingCode()
    let existing = await db.query.pairingCodes.findFirst({
      where: eq(pairingCodes.code, code),
    })

    while (existing) {
      code = generatePairingCode()
      existing = await db.query.pairingCodes.findFirst({
        where: eq(pairingCodes.code, code),
      })
    }

    // API base URL from environment or request
    // Force HTTPS in production (Coolify proxy uses HTTP internally but serves HTTPS externally)
    let apiBaseUrl = process.env.API_BASE_URL
    
    if (!apiBaseUrl) {
      const host = req.get('host') || 'textblast-api.c8nnect.com'
      
      // Always use HTTPS for production domain
      if (host.includes('textblast-api.c8nnect.com')) {
        apiBaseUrl = 'https://textblast-api.c8nnect.com'
      } else {
        // For local development, check headers
        const protocol = req.get('x-forwarded-proto') || req.protocol
        const useHttps = protocol === 'https'
        apiBaseUrl = `${useHttps ? 'https' : 'http'}://${host}`
      }
    }
    
    console.log('Generated API URL for QR code:', apiBaseUrl)

    // Code expires in 10 minutes
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000)

    // Store pairing code
    const [pairingCode] = await db
      .insert(pairingCodes)
      .values({
        workspaceId,
        code,
        apiBaseUrl,
        expiresAt,
      })
      .returning()

    // QR code data as per API contract
    const qrData = {
      v: 1, // Version
      code,
      api: apiBaseUrl,
    }

    res.status(201).json({
      message: 'Pairing code generated',
      qrData,
      qrString: JSON.stringify(qrData),
      qrImage: await qrEncoder.toDataURL(JSON.stringify(qrData)),
      code,
      expiresAt,
      expiresIn: 600, // seconds
    })
  } catch (error) {
    console.error('Generate pairing QR error:', error)
    res.status(500).json({ message: 'Failed to generate pairing code' })
  }
}

/**
 * Exchange pairing code for device tokens
 * POST /api/v1/devices/exchange
 * Called by mobile app (no auth required)
 */
export const exchangePairingCode = async (req: Request, res: Response) => {
  try {
    const { pairing_code, device: deviceInfo } = req.body

    if (!pairing_code) {
      return res.status(400).json({ message: 'Pairing code is required' })
    }

    if (!deviceInfo) {
      return res.status(400).json({ message: 'Device information is required' })
    }

    // Check for idempotency key
    const idempotencyKey = req.headers['idempotency-key'] as string

    // Find pairing code
    const pairing = await db.query.pairingCodes.findFirst({
      where: and(
        eq(pairingCodes.code, pairing_code),
        gt(pairingCodes.expiresAt, new Date()) // Not expired
      ),
    })

    if (!pairing) {
      return res.status(404).json({ 
        message: 'Code is wrong, already used, or expired',
        code: 'INVALID_PAIRING_CODE'
      })
    }

    // Check if already used
    if (pairing.usedAt) {
      // If idempotency key matches, return same device
      if (pairing.deviceId) {
        const existingDevice = await db.query.devices.findFirst({
          where: and(eq(devices.id, pairing.deviceId), isNull(devices.removedAt)),
        })

        if (existingDevice) {
          // Get existing tokens
          const tokens = await db.query.deviceTokens.findFirst({
            where: eq(deviceTokens.deviceId, existingDevice.id),
            orderBy: (deviceTokens, { desc }) => [desc(deviceTokens.createdAt)],
          })

          const workspace = await db.query.workspaces.findFirst({
            where: eq(workspaces.id, existingDevice.workspaceId),
          })

          return res.status(200).json({
            device_id: existingDevice.id,
            workspace: {
              id: workspace!.id,
              name: workspace!.name,
            },
            access_token: tokens?.accessToken,
            refresh_token: tokens?.refreshToken,
          })
        }
      }

      return res.status(410).json({ 
        message: 'Code already used',
        code: 'CODE_ALREADY_USED'
      })
    }

    // Get workspace
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, pairing.workspaceId),
    })

    if (!workspace) {
      return res.status(404).json({ message: 'Workspace not found' })
    }

    // Check device limit (optional - could check subscription)
    // For now, allow unlimited devices

    // Reuse the existing row for this phone instead of creating a duplicate.
    // The app sends a stable install_id (generated once per install), so the same
    // phone maps to one device even after unpairing and pairing again.
    const installId = typeof deviceInfo.install_id === 'string'
      ? deviceInfo.install_id.trim().toLowerCase().slice(0, 64)
      : ''

    const existingDevice = installId
      ? await db.query.devices.findFirst({
          where: and(
            eq(devices.workspaceId, pairing.workspaceId),
            eq(devices.installId, installId),
            isNull(devices.removedAt),
          ),
          orderBy: (devices, { desc }) => [desc(devices.createdAt)],
        })
      : undefined

    let deviceToUse

    if (existingDevice) {
      // Re-pairing the same phone: refresh its details, keep its history.
      const [updated] = await db
        .update(devices)
        .set({
          name: deviceInfo.model || existingDevice.name || 'Unknown Device',
          manufacturer: deviceInfo.manufacturer,
          model: deviceInfo.model,
          osVersion: deviceInfo.os_version,
          appVersion: deviceInfo.app_version,
          androidVersion: deviceInfo.os_version,
          installId,
          status: 'active',
          pairingCode: pairing_code,
          apiBaseUrl: pairing.apiBaseUrl,
          lastHeartbeatAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(devices.id, existingDevice.id))
        .returning()
      deviceToUse = updated
    } else {
      deviceToUse = await createWorkspaceDeviceUnderLimit({
          workspaceId: pairing.workspaceId,
          name: deviceInfo.model || 'Unknown Device',
          manufacturer: deviceInfo.manufacturer,
          model: deviceInfo.model,
          osVersion: deviceInfo.os_version,
          appVersion: deviceInfo.app_version,
          androidVersion: deviceInfo.os_version,
          installId: installId || null,
          status: 'active',
          pairingCode: pairing_code,
          apiBaseUrl: pairing.apiBaseUrl,
          lastHeartbeatAt: new Date(),
        })
    }

    const newDevice = deviceToUse!

    // Mark pairing code as used
    await db
      .update(pairingCodes)
      .set({
        deviceId: newDevice.id,
        usedAt: new Date(),
      })
      .where(eq(pairingCodes.id, pairing.id))

    // Generate JWT tokens
    const tokens = await generateDeviceTokens(newDevice.id, workspace.id)

    // Initialize default SIM limits for both SIM slots (only if missing)
    const existingSims = await db.query.simLimits.findMany({
      where: eq(simLimits.deviceId, newDevice.id),
    })
    if (existingSims.length === 0) {
      await db.insert(simLimits).values([
        {
          deviceId: newDevice.id,
          simSlot: 1,
          minGapS: 45,
          maxGapS: 90,
          dailyCap: 2147483647,
          sentToday: 0,
          paused: false,
        },
        {
          deviceId: newDevice.id,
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
      device_id: newDevice.id,
      workspace: {
        id: workspace.id,
        name: workspace.name,
      },
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
    })
  } catch (error) {
    if (error instanceof WorkspaceDeviceLimitError) {
      return res.status(409).json({ code: 'DEVICE_LIMIT_REACHED', message: error.message })
    }
    console.error('Exchange pairing code error:', error)
    res.status(500).json({ message: 'Server error, try again' })
  }
}

/**
 * Refresh access token
 * POST /api/v1/devices/token/refresh
 * No auth required (uses refresh token)
 */
export const refreshDeviceToken = async (req: Request, res: Response) => {
  try {
    const { refresh_token } = req.body

    if (!refresh_token) {
      return res.status(400).json({ message: 'Refresh token is required' })
    }

    // Import refresh function
    const { refreshAccessToken } = await import('../utils/deviceAuth.js')
    
    const tokens = await refreshAccessToken(refresh_token)

    res.status(200).json({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
    })
  } catch (error: any) {
    console.error('Refresh token error:', error)
    
    // 401 or 403 means device was removed
    if (error.message === 'Device not found or removed' || error.message === 'Invalid refresh token') {
      return res.status(401).json({ 
        message: 'Device was removed or token is invalid',
        code: 'DEVICE_REMOVED'
      })
    }

    res.status(500).json({ message: 'Failed to refresh token' })
  }
}

/**
 * Unpair device (disconnect)
 * POST /api/v1/devices/me/unpair
 * Requires device auth
 */
export const unpairDevice = async (req: Request, res: Response) => {
  try {
    const deviceId = (req as any).deviceId

    if (!deviceId) {
      return res.status(401).json({ message: 'Device not authenticated' })
    }

    // Revoke all tokens
    const { revokeDeviceTokens } = await import('../utils/deviceAuth.js')
    await revokeDeviceTokens(deviceId)

    // Mark device as offline
    await db
      .update(devices)
      .set({
        status: 'offline',
        lastHeartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(devices.id, deviceId))

    res.status(200).json({ message: 'Device unpaired successfully' })
  } catch (error) {
    console.error('Unpair device error:', error)
    res.status(500).json({ message: 'Failed to unpair device' })
  }
}

/**
 * Get pairing status (for web dashboard to check if code was used)
 * GET /api/v1/devices/pairing/:code/status
 */
export const getPairingStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { code } = req.params

    const pairing = await db.query.pairingCodes.findFirst({
      where: eq(pairingCodes.code, code),
    })

    if (!pairing) {
      return res.status(404).json({ message: 'Pairing code not found' })
    }

    const isExpired = new Date() > pairing.expiresAt
    const isUsed = !!pairing.usedAt

    let device = null
    if (pairing.deviceId) {
      device = await db.query.devices.findFirst({
        where: and(eq(devices.id, pairing.deviceId), isNull(devices.removedAt)),
      })
    }

    res.json({
      code: pairing.code,
      isUsed,
      isExpired,
      usedAt: pairing.usedAt,
      expiresAt: pairing.expiresAt,
      device: device ? {
        id: device.id,
        name: device.name,
        model: device.model,
        status: device.status,
      } : null,
    })
  } catch (error) {
    console.error('Get pairing status error:', error)
    res.status(500).json({ message: 'Failed to get pairing status' })
  }
}
