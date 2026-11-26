import type { Response } from 'express'
import bcrypt from 'bcryptjs'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/index.js'
import { users } from '../db/schema.js'
import type { AuthRequest } from '../middleware/auth.middleware.js'

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(1024),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.')
    .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'New password must be at most 72 bytes. Use a shorter password.'),
})

export const changePassword = async (req: AuthRequest, res: Response) => {
  if (!req.userId) return res.status(401).json({ message: 'Authentication required' })
  const input = passwordChangeSchema.safeParse(req.body)
  if (!input.success) return res.status(400).json({ message: input.error.issues[0].message })

  try {
    const user = await db.query.users.findFirst({ where: eq(users.id, req.userId) })
    if (!user) return res.status(401).json({ message: 'Please sign in again.' })
    if (!await bcrypt.compare(input.data.currentPassword, user.password)) {
      // A wrong current password is a form error, not an expired session.
      return res.status(400).json({ message: 'Current password is incorrect.' })
    }
    if (await bcrypt.compare(input.data.newPassword, user.password)) {
      return res.status(400).json({ message: 'Choose a new password different from your current password.' })
    }

    const password = await bcrypt.hash(input.data.newPassword, 10)
    const updated = await db.update(users).set({ password, updatedAt: new Date() })
      // Do not overwrite a password changed by another concurrent request.
      .where(and(eq(users.id, req.userId), eq(users.password, user.password)))
      .returning({ id: users.id })
    if (!updated.length) return res.status(409).json({ message: 'Your password changed during this request. Enter your current password and try again.' })
    return res.json({ message: 'Password changed successfully.' })
  } catch {
    return res.status(500).json({ message: 'Could not change your password. Please try again.' })
  }
}
