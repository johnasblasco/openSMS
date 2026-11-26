import { Response } from 'express'
import { z } from 'zod'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'
import { getUnsupportedMessagePlaceholders } from '../utils/messagePlaceholders.js'
import { variationMessageSchema } from '../utils/messageVariations.js'
import { generateMessageVariations } from '../services/message-variations.service.js'

const requestSchema = z.object({ workspaceId: z.string().uuid(), message: variationMessageSchema, regenerate: z.boolean().optional() })

export const generateCampaignVariations = async (req: AuthRequest, res: Response) => {
  try {
    const input = requestSchema.parse(req.body)
    if (!await canAccessWorkspace(input.workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })
    if (getUnsupportedMessagePlaceholders(input.message).length) return res.status(400).json({ message: 'Use supported message placeholders before generating variations.' })
    const result = await generateMessageVariations(req.userId!,  input.message, input.regenerate)
    return res.json({ originalMessage: input.message, ...result })
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: 'Provide a workspace and a message of 1–2,000 characters.' })
    return res.status(500).json({ message: 'Could not prepare variations. Try again or turn off variations to use the original.' })
  }
}
