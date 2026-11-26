import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { db } from '../db/index.js'
import { devices, deviceTokens } from '../db/schema.js'
import { eq, isNull, and } from 'drizzle-orm'

const JWT_SECRET = process.env.JWT_SECRET!
const ACCESS_TOKEN_EXPIRY = '15m' // 15 minutes
const REFRESH_TOKEN_EXPIRY = '30d' // 30 days

interface DeviceTokenPayload {
  deviceId: string
  workspaceId: string
  type: 'access' | 'refresh'
}

/**
 * Generate access and refresh tokens for a device
 */
export async function generateDeviceTokens(deviceId: string, workspaceId: string) {
  // Generate access token (short-lived)
  const accessToken = jwt.sign(
    {
      deviceId,
      workspaceId,
      type: 'access',
    } as DeviceTokenPayload,
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRY }
  )

  // Generate refresh token (long-lived)
  const refreshToken = jwt.sign(
    {
      deviceId,
      workspaceId,
      type: 'refresh',
    } as DeviceTokenPayload,
    JWT_SECRET,
    { expiresIn: REFRESH_TOKEN_EXPIRY }
  )

  // Calculate expiry dates
  const accessTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000) // 15 minutes
  const refreshTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days

  // Store tokens in database
  await db.insert(deviceTokens).values({
    deviceId,
    accessToken,
    refreshToken,
    accessTokenExpiresAt,
    refreshTokenExpiresAt,
    lastUsedAt: new Date(),
  })

  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt,
    refreshTokenExpiresAt,
  }
}

/**
 * Verify access token
 */
export async function verifyAccessToken(token: string): Promise<DeviceTokenPayload | null> {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as DeviceTokenPayload

    if (decoded.type !== 'access') {
      return null
    }

    // Check if token exists in database and is still valid
    const tokenRecord = await db.query.deviceTokens.findFirst({
      where: eq(deviceTokens.accessToken, token),
    })

    if (!tokenRecord || new Date() > tokenRecord.accessTokenExpiresAt) {
      return null
    }

    // Update last used timestamp
    await db
      .update(deviceTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(deviceTokens.accessToken, token))

    return decoded
  } catch (error) {
    return null
  }
}

/**
 * Verify refresh token
 */
export async function verifyRefreshToken(token: string): Promise<DeviceTokenPayload | null> {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as DeviceTokenPayload

    if (decoded.type !== 'refresh') {
      return null
    }

    // Check if token exists in database and is still valid
    const tokenRecord = await db.query.deviceTokens.findFirst({
      where: eq(deviceTokens.refreshToken, token),
    })

    if (!tokenRecord || new Date() > tokenRecord.refreshTokenExpiresAt) {
      return null
    }

    return decoded
  } catch (error) {
    return null
  }
}

/**
 * Refresh access token using refresh token
 */
export async function refreshAccessToken(refreshToken: string) {
  const decoded = await verifyRefreshToken(refreshToken)
  
  if (!decoded) {
    throw new Error('Invalid refresh token')
  }

  // Check if device still exists and is not removed
  const device = await db.query.devices.findFirst({
    where: and(eq(devices.id, decoded.deviceId), isNull(devices.removedAt)),
  })

  if (!device) {
    throw new Error('Device not found or removed')
  }

  // Generate new access token (keep same refresh token)
  const accessToken = jwt.sign(
    {
      deviceId: decoded.deviceId,
      workspaceId: decoded.workspaceId,
      type: 'access',
    } as DeviceTokenPayload,
    JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRY }
  )

  const accessTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000)

  // Update the token record with new access token
  await db
    .update(deviceTokens)
    .set({
      accessToken,
      accessTokenExpiresAt,
      lastUsedAt: new Date(),
    })
    .where(eq(deviceTokens.refreshToken, refreshToken))

  return {
    accessToken,
    refreshToken, // Return same refresh token
    accessTokenExpiresAt,
  }
}

/**
 * Revoke all tokens for a device (used when device is removed)
 */
export async function revokeDeviceTokens(deviceId: string) {
  await db.delete(deviceTokens).where(eq(deviceTokens.deviceId, deviceId))
}

/**
 * Generate a random pairing code
 */
export function generatePairingCode(): string {
  // 8-character alphanumeric code (excluding confusing characters)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return code
}

/**
 * Generate secure random token
 */
export function generateSecureToken(length: number = 32): string {
  return crypto.randomBytes(length).toString('hex')
}
