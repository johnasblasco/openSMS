import { verifyAccessToken } from '../utils/deviceAuth.js'
import { deviceLimits } from './abuse.middleware.js'
import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { db } from '../db/index.js'
import { devices, deviceTokens } from '../db/schema.js'
import { eq, isNull, and } from 'drizzle-orm'

const JWT_SECRET = process.env.JWT_SECRET!

// Extend Express Request to include device
declare global {
  namespace Express {
    interface Request {
      device?: any
      deviceId?: string
    }
  }
}

/**
 * JWT Authentication Middleware for Gateway API
 * Verifies device access token and attaches device to request
 */
export const authenticateDevice = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Missing or invalid Authorization header',
      })
    }

    const token = authHeader.substring(7) // Remove 'Bearer ' prefix

    // Verify JWT token
    let decoded: any
    try {
      decoded = jwt.verify(token, JWT_SECRET)
    } catch (error: any) {
      if (error.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: 'Token expired',
          message: 'Access token has expired. Please refresh.',
        })
      }
      return res.status(401).json({
        error: 'Invalid token',
        message: 'Token verification failed',
      })
    }

    // Validate token type
    if (decoded.type !== 'device_access' && !(decoded.type === 'access' && await verifyAccessToken(token))) {
      return res.status(401).json({
        error: 'Invalid token type',
        message: 'Expected device access token',
      })
    }

    // Validate device ID
    if (!decoded.deviceId) {
      return res.status(401).json({
        error: 'Invalid token',
        message: 'Token missing device ID',
      })
    }

    // Fetch device from database
    const device = await db.query.devices.findFirst({
      where: and(eq(devices.id, decoded.deviceId), isNull(devices.removedAt)),
      with: {
        workspace: true,
      },
    })

    if (!device) {
      return res.status(403).json({
        error: 'Device not found',
        message: 'Device has been removed or does not exist',
      })
    }

    // Offline is a recoverable connection state: valid device tokens must be allowed to
    // reach heartbeat so it can mark the device active again. Inactive devices are unpaired
    // or explicitly disabled and must remain blocked.
    if (device.status === 'inactive') {
      return res.status(403).json({
        error: 'Device inactive',
        message: 'Device is inactive. Please re-pair or enable it.',
      })
    }

    // Attach device to request for use in controllers
    req.device = device
    req.deviceId = device.id

    return deviceLimits(req, res, next)
  } catch (error) {
    console.error('Device authentication error:', error)
    return res.status(500).json({
      error: 'Internal server error',
      message: 'Authentication failed',
    })
  }
}

/**
 * Optional device authentication
 * Does not fail if no token provided, but validates if present
 */
export const optionalDeviceAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // No token provided, continue without authentication
    return next()
  }

  // Token provided, validate it
  return authenticateDevice(req, res, next)
}
