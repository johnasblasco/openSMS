import dentalRoutes from './routes/dental.routes.js'
import { resolve } from 'node:path'
import smsIntegrationRoutes from './routes/sms-integration.routes.js'
import { configureProxy, corsPolicy } from './utils/httpPolicy.js'
import { publicLimits, requestBounds } from './middleware/abuse.middleware.js'
import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import authRoutes from './routes/auth.routes.js'
import userRoutes from './routes/user.routes.js'
import workspaceRoutes from './routes/workspace.routes.js'
import subscriptionRoutes from './routes/subscription.routes.js'
import contactRoutes from './routes/contact.routes.js'
import groupRoutes from './routes/group.routes.js'
import campaignRoutes from './routes/campaign.routes.js'
import templateRoutes from './routes/template.routes.js'
import deviceRoutes from './routes/device.routes.js'
import conversationRoutes from './routes/conversation.routes.js'
import analyticsRoutes from './routes/analytics.routes.js'
import billingRoutes from './routes/billing.routes.js'
import leadRoutes from './routes/lead.routes.js'
import gatewayRoutes from './routes/gateway.routes.js'
import deviceAuthRoutes from './routes/device-auth.routes.js'
import pairingRoutes from './routes/pairing.routes.js'
import { startBackgroundJobs } from './services/background-jobs.service.js'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 5000

await configureProxy(app)

// Middleware
app.use(cors(corsPolicy()))
app.use(express.json())
app.use(express.urlencoded({ extended: true }))

app.use('/api', requestBounds, publicLimits)

// Routes
app.use('/api/v1/integrations/dental', dentalRoutes)
app.use('/api/v1/sms', smsIntegrationRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/workspaces', workspaceRoutes)
app.use('/api/subscriptions', subscriptionRoutes)
app.use('/api/contacts', contactRoutes)
app.use('/api/groups', groupRoutes)
app.use('/api/campaigns', campaignRoutes)
app.use('/api/templates', templateRoutes)
app.use('/api/devices/pairing', pairingRoutes) // Device pairing endpoints - MUST be before /api/devices
app.use('/api/devices', deviceRoutes)
app.use('/api/conversations', conversationRoutes)
app.use('/api/analytics', analyticsRoutes)
app.use('/api/billing', billingRoutes)
app.use('/api/leads', leadRoutes)

// Gateway API v1 routes (as per API_CONTRACT.md)
app.use('/api/v1/devices', deviceAuthRoutes) // Device auth: /exchange, /token/refresh, /me/unpair
app.use('/api/v1/gateway', gatewayRoutes) // Gateway: /jobs/claim, /jobs/ack, /sync-*, /heartbeat

app.get('/connect', (_req, res) => res.sendFile(resolve('docs/connect.html')))
app.get('/connect/clinic', (_req, res) => res.sendFile(resolve('docs/connect-clinic.html')))
app.get('/connect/reference', (_req, res) => res.sendFile(resolve('docs/connect-reference.html')))

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ message: 'Route not found' })
})

// Error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error(err.stack)
  res.status(err.status || 500).json({
    message: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  })
})

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`)
  console.log(`📝 Environment: ${process.env.NODE_ENV}`)
  
  // Start background jobs for cleanup and maintenance
  startBackgroundJobs()
})
