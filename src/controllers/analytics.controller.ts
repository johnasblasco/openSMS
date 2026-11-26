import { Response } from 'express'
import { db } from '../db/index.js'
import { campaigns, messages, contacts, devices, conversations, creditsLog } from '../db/schema.js'
import { eq, and, gte, lte, sql, count, sum, desc } from 'drizzle-orm'
import { AuthRequest } from '../middleware/auth.middleware.js'
import { canAccessWorkspace } from '../utils/workspaceAccess.js'

/**
 * Get dashboard overview statistics
 * GET /api/analytics/dashboard/:workspaceId
 */
export const getDashboardStats = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { startDate, endDate } = req.query
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    // Build date filter
    const dateFilter = []
    if (startDate) {
      dateFilter.push(gte(campaigns.createdAt, new Date(startDate as string)))
    }
    if (endDate) {
      dateFilter.push(lte(campaigns.createdAt, new Date(endDate as string)))
    }

    // Total campaigns
    const totalCampaigns = await db
      .select({ count: count() })
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), ...dateFilter))

    const [messageCounts] = await db.select({
      total: count(),
      sent: sql<number>`count(*) filter (where ${messages.status} in ('sent', 'delivered'))`.mapWith(Number),
      delivered: sql<number>`count(*) filter (where ${messages.status} = 'delivered')`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${messages.status} = 'failed')`.mapWith(Number),
    }).from(messages).where(and(
      eq(messages.workspaceId, workspaceId),
      startDate ? gte(messages.createdAt, new Date(startDate as string)) : undefined,
      endDate ? lte(messages.createdAt, new Date(endDate as string)) : undefined,
    ))

    // Total contacts
    const totalContacts = await db
      .select({ count: count() })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.isActive, true)))

    // Active devices
    const activeDevices = await db
      .select({ count: count() })
      .from(devices)
      .where(and(eq(devices.workspaceId, workspaceId), eq(devices.status, 'active')))

    // Unread conversations
    const unreadConversations = await db
      .select({ count: count() })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.isRead, false)))

    const deliveryRate = messageCounts.sent > 0
      ? ((messageCounts.delivered / messageCounts.sent) * 100).toFixed(2)
      : '0.00'

    res.json({
      campaigns: totalCampaigns[0].count,
      messages: {
        ...messageCounts,
        deliveryRate: `${deliveryRate}%`,
      },
      contacts: totalContacts[0].count,
      devices: activeDevices[0].count,
      conversations: {
        unread: unreadConversations[0].count,
      },
    })
  } catch (error) {
    console.error('Get dashboard stats error:', error)
    res.status(500).json({ message: 'Failed to fetch dashboard statistics' })
  }
}

/**
 * Get campaign analytics
 * GET /api/analytics/campaigns/:workspaceId
 */
export const getCampaignAnalytics = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { limit = '10' } = req.query
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const campaignStats = await db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        status: campaigns.status,
        totalRecipients: campaigns.totalRecipients,
        sentCount: campaigns.sentCount,
        deliveredCount: campaigns.deliveredCount,
        failedCount: campaigns.failedCount,
        scheduledAt: campaigns.scheduledAt,
        createdAt: campaigns.createdAt,
      })
      .from(campaigns)
      .where(eq(campaigns.workspaceId, workspaceId))
      .orderBy(desc(campaigns.createdAt))
      .limit(parseInt(limit as string))

    // Calculate rates for each campaign
    const campaignsWithRates = campaignStats.map((campaign) => ({
      ...campaign,
      deliveryRate:
        (campaign.sentCount || 0) > 0
          ? (((campaign.deliveredCount || 0) / (campaign.sentCount || 0)) * 100).toFixed(2)
          : '0.00',
      failureRate:
        (campaign.sentCount || 0) > 0
          ? (((campaign.failedCount || 0) / (campaign.sentCount || 0)) * 100).toFixed(2)
          : '0.00',
    }))

    res.json(campaignsWithRates)
  } catch (error) {
    console.error('Get campaign analytics error:', error)
    res.status(500).json({ message: 'Failed to fetch campaign analytics' })
  }
}

/**
 * Get message delivery statistics by day
 * GET /api/analytics/messages/:workspaceId/daily
 */
export const getMessagesByDay = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { days = '30' } = req.query
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const startDate = new Date()
    startDate.setDate(startDate.getDate() - parseInt(days as string))

    const dailyStats = await db.execute(sql`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as total,
        COUNT(CASE WHEN status = 'delivered' THEN 1 END) as delivered,
        COUNT(CASE WHEN status = 'failed' THEN 1 END) as failed
      FROM ${messages}
      WHERE workspace_id = ${workspaceId}
        AND created_at >= ${startDate}
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `)

    res.json(dailyStats.rows)
  } catch (error) {
    console.error('Get messages by day error:', error)
    res.status(500).json({ message: 'Failed to fetch daily message statistics' })
  }
}

/**
 * Get device performance statistics
 * GET /api/analytics/devices/:workspaceId
 */
export const getDeviceStats = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const deviceStats = await db.execute(sql`
      SELECT 
        d.id,
        d.name,
        d.phone_number,
        d.status,
        d.last_sync_at,
        COUNT(m.id) as messages_sent,
        COUNT(CASE WHEN m.status = 'delivered' THEN 1 END) as delivered,
        COUNT(CASE WHEN m.status = 'failed' THEN 1 END) as failed
      FROM ${devices} d
      LEFT JOIN ${messages} m ON d.id = m.device_id
      WHERE d.workspace_id = ${workspaceId}
      GROUP BY d.id, d.name, d.phone_number, d.status, d.last_sync_at
      ORDER BY messages_sent DESC
    `)

    res.json(deviceStats.rows)
  } catch (error) {
    console.error('Get device stats error:', error)
    res.status(500).json({ message: 'Failed to fetch device statistics' })
  }
}

/**
 * Get contact engagement metrics
 * GET /api/analytics/contacts/:workspaceId/engagement
 */
export const getContactEngagement = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { limit = '50' } = req.query
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const engagementStats = await db.execute(sql`
      SELECT 
        c.id,
        c.name,
        c.phone_number,
        COUNT(DISTINCT m.id) as messages_received,
        COUNT(DISTINCT conv.id) as conversations,
        MAX(conv.last_message_at) as last_interaction
      FROM ${contacts} c
      LEFT JOIN ${messages} m ON c.id = m.contact_id
      LEFT JOIN ${conversations} conv ON c.id = conv.contact_id
      WHERE c.workspace_id = ${workspaceId}
        AND c.is_active = true
      GROUP BY c.id, c.name, c.phone_number
      ORDER BY messages_received DESC
      LIMIT ${parseInt(limit as string)}
    `)

    res.json(engagementStats.rows)
  } catch (error) {
    console.error('Get contact engagement error:', error)
    res.status(500).json({ message: 'Failed to fetch contact engagement metrics' })
  }
}

/**
 * Get SMS credits usage history
 * GET /api/analytics/credits/:workspaceId
 */
export const getCreditsHistory = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    const { limit = '100' } = req.query
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const history = await db
      .select()
      .from(creditsLog)
      .where(eq(creditsLog.workspaceId, workspaceId))
      .orderBy(desc(creditsLog.createdAt))
      .limit(parseInt(limit as string))

    res.json(history)
  } catch (error) {
    console.error('Get credits history error:', error)
    res.status(500).json({ message: 'Failed to fetch credits history' })
  }
}

/**
 * Get conversation response time metrics
 * GET /api/analytics/conversations/:workspaceId/response-time
 */
export const getResponseTimeMetrics = async (req: AuthRequest, res: Response) => {
  try {
    const { workspaceId } = req.params
    if (!await canAccessWorkspace(workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const metrics = await db.execute(sql`
      SELECT 
        AVG(
          EXTRACT(EPOCH FROM (
            SELECT MIN(cm2.created_at) 
            FROM ${conversations} conv2
            JOIN conversation_messages cm2 ON conv2.id = cm2.conversation_id
            WHERE cm2.direction = 'outbound' 
              AND cm2.created_at > cm1.created_at
              AND conv2.id = conv.id
          ) - cm1.created_at) / 60
        ) as avg_response_time_minutes,
        COUNT(DISTINCT conv.id) as total_conversations,
        COUNT(DISTINCT CASE WHEN conv.assigned_to IS NOT NULL THEN conv.id END) as assigned_conversations
      FROM ${conversations} conv
      JOIN conversation_messages cm1 ON conv.id = cm1.conversation_id
      WHERE conv.workspace_id = ${workspaceId}
        AND cm1.direction = 'inbound'
    `)

    res.json(metrics.rows[0] || {})
  } catch (error) {
    console.error('Get response time metrics error:', error)
    res.status(500).json({ message: 'Failed to fetch response time metrics' })
  }
}

/**
 * Export campaign report as CSV data
 * GET /api/analytics/campaigns/:campaignId/export
 */
export const exportCampaignReport = async (req: AuthRequest, res: Response) => {
  try {
    const { campaignId } = req.params

    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, campaignId),
    })

    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' })
    }
    if (!await canAccessWorkspace(campaign.workspaceId, req.userId!)) return res.status(403).json({ message: 'Access denied' })

    const messageDetails = await db
      .select({
        phoneNumber: messages.phoneNumber,
        status: messages.status,
        sentAt: messages.sentAt,
        deliveredAt: messages.deliveredAt,
        error: messages.error,
      })
      .from(messages)
      .where(eq(messages.campaignId, campaignId))

    // Convert to CSV format
    const csvHeader = 'Phone Number,Status,Sent At,Delivered At,Error\n'
    const csvRows = messageDetails
      .map(
        (msg) =>
          `${msg.phoneNumber},${msg.status},${msg.sentAt || ''},${msg.deliveredAt || ''},${msg.error || ''}`
      )
      .join('\n')

    const csvContent = csvHeader + csvRows

    res.header('Content-Type', 'text/csv')
    res.header('Content-Disposition', `attachment; filename="campaign-${campaignId}.csv"`)
    res.send(csvContent)
  } catch (error) {
    console.error('Export campaign report error:', error)
    res.status(500).json({ message: 'Failed to export campaign report' })
  }
}
