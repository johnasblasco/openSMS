import { Response } from 'express'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/index.js'
import { messageTemplates } from '../db/schema.js'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'

const workspaceSchema = z.string().uuid()
const templateSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(255),
  body: z.string().trim().min(1, 'Message content is required'),
})

export const listTemplates = async (req: AuthRequest, res: Response) => {
  const workspaceId = workspaceSchema.safeParse(req.query.workspaceId)
  if (!workspaceId.success) return res.status(400).json({ message: 'A valid workspace ID is required' })
  try {
    if (!await canAccessWorkspace(workspaceId.data, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const templates = await db.select().from(messageTemplates)
      .where(eq(messageTemplates.workspaceId, workspaceId.data)).orderBy(desc(messageTemplates.updatedAt))
    return res.json({ templates })
  } catch (error) {
    console.error('List templates error:', error)
    return res.status(500).json({ message: 'Failed to load templates' })
  }
}

export const saveTemplate = async (req: AuthRequest, res: Response) => {
  const workspaceId = workspaceSchema.safeParse(req.body.workspaceId)
  const data = templateSchema.safeParse(req.body)
  const id = req.params.id
  if (!workspaceId.success || (id && !workspaceSchema.safeParse(id).success)) {
    return res.status(400).json({ message: 'A valid workspace and template ID are required' })
  }
  if (!data.success) return res.status(400).json({ message: data.error.issues[0].message })
  try {
    if (!await canAccessWorkspace(workspaceId.data, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const [template] = id
      ? await db.update(messageTemplates).set({ ...data.data, updatedAt: new Date() })
        .where(and(eq(messageTemplates.id, id), eq(messageTemplates.workspaceId, workspaceId.data))).returning()
      : await db.insert(messageTemplates).values({ ...data.data, workspaceId: workspaceId.data, createdBy: req.userId! }).returning()
    if (!template) return res.status(404).json({ message: 'Template not found' })
    return res.status(id ? 200 : 201).json({ template })
  } catch (error) {
    console.error('Save template error:', error)
    return res.status(500).json({ message: 'Failed to save template' })
  }
}

export const deleteTemplate = async (req: AuthRequest, res: Response) => {
  const workspaceId = workspaceSchema.safeParse(req.query.workspaceId)
  if (!workspaceId.success || !workspaceSchema.safeParse(req.params.id).success) {
    return res.status(400).json({ message: 'A valid workspace and template ID are required' })
  }
  try {
    if (!await canAccessWorkspace(workspaceId.data, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    const [template] = await db.delete(messageTemplates)
      .where(and(eq(messageTemplates.id, req.params.id), eq(messageTemplates.workspaceId, workspaceId.data))).returning()
    if (!template) return res.status(404).json({ message: 'Template not found' })
    return res.json({ message: 'Template deleted' })
  } catch (error) {
    console.error('Delete template error:', error)
    return res.status(500).json({ message: 'Failed to delete template' })
  }
}
