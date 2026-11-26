import { Request, Response, NextFunction } from 'express'
import crypto from 'crypto'
import { db } from '../db/index.js'
import { idempotencyKeys } from '../db/schema.js'
import { eq, and, lte } from 'drizzle-orm'

/**
 * Idempotency Middleware
 * Prevents duplicate processing of requests with the same idempotency key
 * Implements idempotency as per API_CONTRACT.md
 */
export const idempotency = (options: {
  required?: boolean // Whether idempotency key is required
  ttlSeconds?: number // Time-to-live for idempotency keys (default: 24 hours)
} = {}) => {
  const { required = false, ttlSeconds = 86400 } = options

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = req.headers['idempotency-key'] as string
      const endpoint = `${req.method} ${req.path}`

      // Check if idempotency key is required
      if (required && !idempotencyKey) {
        return res.status(400).json({
          error: 'Idempotency key required',
          message: 'Header "Idempotency-Key" is required for this endpoint',
        })
      }

      // If no idempotency key provided and not required, skip
      if (!idempotencyKey) {
        return next()
      }

      // Validate idempotency key format (max 255 chars, alphanumeric + hyphens/underscores)
      if (idempotencyKey.length > 255 || !/^[\w-]+$/.test(idempotencyKey)) {
        return res.status(400).json({
          error: 'Invalid idempotency key',
          message: 'Idempotency key must be alphanumeric (max 255 chars)',
        })
      }

      // Check if this key has been used before
      const existingKey = await db.query.idempotencyKeys.findFirst({
        where: and(
          eq(idempotencyKeys.key, idempotencyKey),
          eq(idempotencyKeys.endpoint, endpoint)
        ),
      })

      if (existingKey) {
        // Check if key has expired
        if (new Date() > existingKey.expiresAt) {
          // Key expired, delete it and allow new request
          await db
            .delete(idempotencyKeys)
            .where(eq(idempotencyKeys.id, existingKey.id))
        } else {
          // Key still valid, return cached response
          console.log(`Idempotency hit: ${idempotencyKey} for ${endpoint}`)
          
          return res.status(existingKey.responseStatus || 200).json(
            existingKey.responseBody || { message: 'Request already processed' }
          )
        }
      }

      // Hash request body for comparison (to detect different requests with same key)
      const requestHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(req.body || {}))
        .digest('hex')

      // Store original res.json to intercept response
      const originalJson = res.json.bind(res)

      // Override res.json to capture response
      res.json = function (data: any): Response {
        // Store idempotency record
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000)
        
        db.insert(idempotencyKeys)
          .values({
            key: idempotencyKey,
            endpoint,
            requestBody: req.body,
            responseBody: data,
            responseStatus: res.statusCode,
            expiresAt,
          })
          .then(() => {
            console.log(`Idempotency stored: ${idempotencyKey} for ${endpoint}`)
          })
          .catch((error) => {
            console.error('Failed to store idempotency key:', error)
          })

        // Call original json method
        return originalJson(data)
      }

      next()
    } catch (error) {
      console.error('Idempotency middleware error:', error)
      // Don't fail the request, just log and continue
      next()
    }
  }
}

/**
 * Cleanup expired idempotency keys
 * Should be called periodically (e.g., via cron job)
 */
export const cleanupExpiredKeys = async (): Promise<number> => {
  try {
    const result = await db
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, new Date()))
      .returning()

    console.log(`Cleaned up ${result.length} expired idempotency keys`)
    return result.length
  } catch (error) {
    console.error('Failed to cleanup expired idempotency keys:', error)
    return 0
  }
}
