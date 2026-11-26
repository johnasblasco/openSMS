import { Request, Response, NextFunction } from 'express'
export function bindLegacyDevice(req: Request, res: Response, next: NextFunction) {
  const target = req.params.deviceId || req.params.id || req.body?.deviceId
  if ((target && target !== req.deviceId) || (req.body?.workspaceId && req.body.workspaceId !== req.device?.workspaceId))
    return res.status(403).json({ message: 'Access denied' })
  if (req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '') === '/api/conversations/receive') {
    req.body.deviceId = req.deviceId
    req.body.workspaceId = req.device.workspaceId
  }
  next()
}
