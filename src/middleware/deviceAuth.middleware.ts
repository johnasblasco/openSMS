import { deviceLimits } from './abuse.middleware.js'
import { Request, Response, NextFunction } from 'express'
import { verifyAccessToken } from '../utils/deviceAuth.js'

export interface DeviceAuthRequest extends Request {
  deviceId?: string
  workspaceId?: string
}

/**
 * Middleware to authenticate device requests using JWT
 * Used for gateway API endpoints
 */
export const authenticateDevice = async (
  req: DeviceAuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Missing or invalid authorization header' })
    }

    const token = authHeader.substring(7) // Remove 'Bearer ' prefix

    const decoded = await verifyAccessToken(token)

    if (!decoded) {
      return res.status(401).json({ message: 'Invalid or expired access token' })
    }

    // Attach device info to request
    req.deviceId = decoded.deviceId
    req.workspaceId = decoded.workspaceId

    return deviceLimits(req, res, next)
  } catch (error) {
    console.error('Device auth error:', error)
    return res.status(401).json({ message: 'Authentication failed' })
  }
}

/**
 * Optional device authentication - doesn't fail if no token
 * Useful for endpoints that can work with or without auth
 */
export const optionalDeviceAuth = async (
  req: DeviceAuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7)
      const decoded = await verifyAccessToken(token)

      if (decoded) {
        req.deviceId = decoded.deviceId
        req.workspaceId = decoded.workspaceId
      }
    }

    next()
  } catch (error) {
    // Silently fail for optional auth
    next()
  }
}
