import { pgTable, uuid, varchar, text, timestamp, integer, boolean, jsonb, pgEnum, index } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'

// Enums
export const userRoleEnum = pgEnum('user_role', ['super_admin', 'admin', 'user'])
export const subscriptionStatusEnum = pgEnum('subscription_status', ['active', 'cancelled', 'expired', 'trial'])
export const messageStatusEnum = pgEnum('message_status', ['pending', 'queued', 'sent', 'delivered', 'failed'])
export const deviceStatusEnum = pgEnum('device_status', ['active', 'inactive', 'offline'])

// Users Table
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  password: varchar('password', { length: 255 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  role: userRoleEnum('role').default('user').notNull(),
  emailVerified: boolean('email_verified').default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Workspaces Table
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  ownerId: uuid('owner_id').references(() => users.id).notNull(),
  settings: jsonb('settings').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Workspace Users (many-to-many)
export const workspaceUsers = pgTable('workspace_users', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  role: varchar('role', { length: 50 }).default('member').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Subscription Plans
export const plans = pgTable('plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  price: integer('price').notNull(), // in cents
  smsCredits: integer('sms_credits').notNull(),
  maxUsers: integer('max_users').default(1),
  maxDevices: integer('max_devices').default(1),
  features: jsonb('features').default([]),
  isActive: boolean('is_active').default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Subscriptions
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  planId: uuid('plan_id').references(() => plans.id).notNull(),
  status: subscriptionStatusEnum('status').default('trial').notNull(),
  smsCreditsRemaining: integer('sms_credits_remaining').default(0),
  startDate: timestamp('start_date').notNull(),
  endDate: timestamp('end_date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Contacts
export const contacts = pgTable('contacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  phoneNumber: varchar('phone_number', { length: 20 }).notNull(),
  name: varchar('name', { length: 255 }),
  firstName: varchar('first_name', { length: 255 }),
  middleName: varchar('middle_name', { length: 255 }),
  lastName: varchar('last_name', { length: 255 }),
  email: varchar('email', { length: 255 }),
  company: varchar('company', { length: 255 }),
  tags: jsonb('tags').default([]),
  customFields: jsonb('custom_fields').default({}),
  consentStatus: varchar('consent_status', { length: 20 }).default('unknown').notNull(),
  consentAt: timestamp('consent_at'),
  consentSource: varchar('consent_source', { length: 100 }),
  optedOutAt: timestamp('opted_out_at'),
  optOutSource: varchar('opt_out_source', { length: 100 }),
  isActive: boolean('is_active').default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Reusable SMS templates, shared within a workspace.
export const messageTemplates = pgTable('message_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  body: text('body').notNull(),
  createdBy: uuid('created_by').references(() => users.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Campaigns
export const campaigns = pgTable('campaigns', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  message: text('message').notNull(),
  messageVariationsEnabled: boolean('message_variations_enabled').default(false).notNull(),
  scheduledAt: timestamp('scheduled_at'),
  sendWindowEnabled: boolean('send_window_enabled').default(false).notNull(),
  sendWindowStart: varchar('send_window_start', { length: 5 }).default('07:00').notNull(),
  sendWindowEnd: varchar('send_window_end', { length: 5 }).default('21:00').notNull(),
  status: varchar('status', { length: 50 }).default('draft'),
  totalRecipients: integer('total_recipients').default(0),
  sentCount: integer('sent_count').default(0),
  deliveredCount: integer('delivered_count').default(0),
  failedCount: integer('failed_count').default(0),
  // Throttling settings
  throttleEnabled: boolean('throttle_enabled').default(true),
  throttleCount: integer('throttle_count').default(0), // contacts per interval; 0 means required setup
  throttleInterval: integer('throttle_interval').default(0), // batch interval in seconds; 0 means required setup
  suggestedGapSeconds: integer('suggested_gap_seconds').default(0).notNull(), // advisory only; 0 uses the safe default gap
  restAfterContacts: integer('rest_after_contacts').default(0), // 0 disables recurring rest
  restDuration: integer('rest_duration').default(0), // seconds; 0 disables recurring rest
  createdBy: uuid('created_by').references(() => users.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Messages
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  campaignId: uuid('campaign_id').references(() => campaigns.id),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  contactId: uuid('contact_id').references(() => contacts.id),
  phoneNumber: varchar('phone_number', { length: 20 }).notNull(),
  message: text('message').notNull(),
  status: messageStatusEnum('status').default('pending').notNull(),
  deviceId: uuid('device_id').references(() => devices.id),
  sentAt: timestamp('sent_at'),
  deliveredAt: timestamp('delivered_at'),
  error: text('error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Devices
export const devices = pgTable('devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  phoneNumber: varchar('phone_number', { length: 20 }),
  model: varchar('model', { length: 255 }),
  androidVersion: varchar('android_version', { length: 50 }),
  status: deviceStatusEnum('status').default('offline').notNull(),
  batteryLevel: integer('battery_level'),
  signalStrength: integer('signal_strength'),
  lastSyncAt: timestamp('last_sync_at'),
  removedAt: timestamp('removed_at'),
  enrollmentCode: varchar('enrollment_code', { length: 20 }).unique(),
  /** Stable ID the app generates once per install, so re-pairing reuses this row. */
  installId: varchar('install_id', { length: 64 }),
  
  // Gateway API fields
  pairingCode: varchar('pairing_code', { length: 20 }),
  apiBaseUrl: varchar('api_base_url', { length: 255 }),
  appVersion: varchar('app_version', { length: 50 }),
  osVersion: varchar('os_version', { length: 50 }),
  manufacturer: varchar('manufacturer', { length: 100 }),
  lastHeartbeatAt: timestamp('last_heartbeat_at'),
  pollIntervalS: integer('poll_interval_s').default(10),
  networkType: varchar('network_type', { length: 20 }), // 'wifi', 'cellular', 'other', 'none'
  batteryCharging: boolean('battery_charging'),
  permissions: jsonb('permissions').default({}),
  queueStatus: jsonb('queue_status').default({}), // {waiting, sending, unknown, outbox}
  deviceTimezone: varchar('device_timezone', { length: 50 }), // For daily resets
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Conversations
export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  contactId: uuid('contact_id').references(() => contacts.id),
  phoneNumber: varchar('phone_number', { length: 20 }).notNull(),
  lastMessageAt: timestamp('last_message_at'),
  isRead: boolean('is_read').default(false),
  assignedTo: uuid('assigned_to').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Conversation Messages
export const conversationMessages = pgTable('conversation_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').references(() => conversations.id).notNull(),
  message: text('message').notNull(),
  direction: varchar('direction', { length: 20 }).notNull(), // 'inbound' or 'outbound'
  status: messageStatusEnum('status').default('delivered'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Contact Groups
export const contactGroups = pgTable('contact_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Contact Group Members (many-to-many)
export const contactGroupMembers = pgTable('contact_group_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  groupId: uuid('group_id').references(() => contactGroups.id).notNull(),
  contactId: uuid('contact_id').references(() => contacts.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Leads (CRM)
export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  contactId: uuid('contact_id').references(() => contacts.id),
  name: varchar('name', { length: 255 }).notNull(),
  phoneNumber: varchar('phone_number', { length: 20 }).notNull(),
  email: varchar('email', { length: 255 }),
  status: varchar('status', { length: 50 }).default('new'), // new, contacted, qualified, converted, lost
  source: varchar('source', { length: 100 }), // inbound_sms, manual, import, etc.
  assignedTo: uuid('assigned_to').references(() => users.id),
  value: integer('value'), // estimated value in cents
  notes: text('notes'),
  customFields: jsonb('custom_fields').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Billing Transactions
export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
  amount: integer('amount').notNull(), // in cents
  currency: varchar('currency', { length: 3 }).default('PHP'),
  type: varchar('type', { length: 50 }).notNull(), // subscription, topup, refund
  status: varchar('status', { length: 50 }).default('pending'), // pending, completed, failed
  paymentMethod: varchar('payment_method', { length: 100 }),
  paymentReference: varchar('payment_reference', { length: 255 }),
  description: text('description'),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// SMS Credits Log
export const creditsLog = pgTable('credits_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  amount: integer('amount').notNull(), // positive for credit, negative for debit
  type: varchar('type', { length: 50 }).notNull(), // purchase, usage, refund, bonus
  description: text('description'),
  relatedId: uuid('related_id'), // campaign_id or message_id
  balanceBefore: integer('balance_before').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Workspace = typeof workspaces.$inferSelect
export type Contact = typeof contacts.$inferSelect
export type Campaign = typeof campaigns.$inferSelect
export type Message = typeof messages.$inferSelect
export type Device = typeof devices.$inferSelect
export type Conversation = typeof conversations.$inferSelect
export type Subscription = typeof subscriptions.$inferSelect
export type Plan = typeof plans.$inferSelect
export type Lead = typeof leads.$inferSelect
export type Transaction = typeof transactions.$inferSelect

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  ownedWorkspaces: many(workspaces),
  workspaceUsers: many(workspaceUsers),
  createdCampaigns: many(campaigns),
  assignedConversations: many(conversations),
  assignedLeads: many(leads),
}))

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, {
    fields: [workspaces.ownerId],
    references: [users.id],
  }),
  workspaceUsers: many(workspaceUsers),
  subscriptions: many(subscriptions),
  contacts: many(contacts),
  campaigns: many(campaigns),
  devices: many(devices),
  conversations: many(conversations),
  contactGroups: many(contactGroups),
  leads: many(leads),
  transactions: many(transactions),
  creditsLog: many(creditsLog),
}))

export const workspaceUsersRelations = relations(workspaceUsers, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [workspaceUsers.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [workspaceUsers.userId],
    references: [users.id],
  }),
}))

export const plansRelations = relations(plans, ({ many }) => ({
  subscriptions: many(subscriptions),
}))

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [subscriptions.workspaceId],
    references: [workspaces.id],
  }),
  plan: one(plans, {
    fields: [subscriptions.planId],
    references: [plans.id],
  }),
}))

export const contactsRelations = relations(contacts, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [contacts.workspaceId],
    references: [workspaces.id],
  }),
  messages: many(messages),
  conversations: many(conversations),
  groupMemberships: many(contactGroupMembers),
  leads: many(leads),
}))

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [campaigns.workspaceId],
    references: [workspaces.id],
  }),
  createdBy: one(users, {
    fields: [campaigns.createdBy],
    references: [users.id],
  }),
  messages: many(messages),
}))

export const messagesRelations = relations(messages, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [messages.campaignId],
    references: [campaigns.id],
  }),
  workspace: one(workspaces, {
    fields: [messages.workspaceId],
    references: [workspaces.id],
  }),
  contact: one(contacts, {
    fields: [messages.contactId],
    references: [contacts.id],
  }),
  device: one(devices, {
    fields: [messages.deviceId],
    references: [devices.id],
  }),
}))

export const devicesRelations = relations(devices, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [devices.workspaceId],
    references: [workspaces.id],
  }),
  messages: many(messages),
}))

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [conversations.workspaceId],
    references: [workspaces.id],
  }),
  contact: one(contacts, {
    fields: [conversations.contactId],
    references: [contacts.id],
  }),
  assignedTo: one(users, {
    fields: [conversations.assignedTo],
    references: [users.id],
  }),
  messages: many(conversationMessages),
}))

export const conversationMessagesRelations = relations(conversationMessages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [conversationMessages.conversationId],
    references: [conversations.id],
  }),
}))

export const contactGroupsRelations = relations(contactGroups, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [contactGroups.workspaceId],
    references: [workspaces.id],
  }),
  members: many(contactGroupMembers),
}))

export const contactGroupMembersRelations = relations(contactGroupMembers, ({ one }) => ({
  group: one(contactGroups, {
    fields: [contactGroupMembers.groupId],
    references: [contactGroups.id],
  }),
  contact: one(contacts, {
    fields: [contactGroupMembers.contactId],
    references: [contacts.id],
  }),
}))

export const leadsRelations = relations(leads, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [leads.workspaceId],
    references: [workspaces.id],
  }),
  contact: one(contacts, {
    fields: [leads.contactId],
    references: [contacts.id],
  }),
  assignedTo: one(users, {
    fields: [leads.assignedTo],
    references: [users.id],
  }),
}))

export const transactionsRelations = relations(transactions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [transactions.workspaceId],
    references: [workspaces.id],
  }),
  subscription: one(subscriptions, {
    fields: [transactions.subscriptionId],
    references: [subscriptions.id],
  }),
}))

export const creditsLogRelations = relations(creditsLog, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [creditsLog.workspaceId],
    references: [workspaces.id],
  }),
}))

// ============================================================================
// GATEWAY API TABLES (for API_CONTRACT.md compliance)
// ============================================================================

// Job Status Enum
export const jobStatusEnum = pgEnum('job_status', [
  'pending',    // Not yet claimed
  'claimed',    // Claimed by device, waiting for ack
  'acked',      // Acknowledged by device
  'sending',    // Device is sending
  'sent',       // Carrier accepted
  'delivered',  // Delivered to recipient
  'failed',     // Failed to send
  'unknown',    // Unknown state (device killed while sending)
  'retracted'   // Server took it back (not acked in time)
])

// Job Kind Enum
export const jobKindEnum = pgEnum('job_kind', ['campaign', 'reply'])

// Error Code Enum (from API contract)
export const errorCodeEnum = pgEnum('error_code', [
  'SIM_DAILY_CAP',
  'SIM_PAUSED_NO_LOAD',
  'SIM_MISSING',
  'PERMISSION_DENIED',
  'INVALID_JOB',
  'GENERIC',
  'NO_SERVICE',
  'RADIO_OFF',
  'NULL_PDU',
  'LIMIT_EXCEEDED',
  'UNKNOWN_TIMEOUT',
  'OTHER'
])

// Jobs Table - SMS jobs to be sent
export const jobs = pgTable('jobs', {
  id: uuid('id').primaryKey().defaultRandom(), // This is job_id in API
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  campaignId: uuid('campaign_id').references(() => campaigns.id),
  conversationId: uuid('conversation_id').references(() => conversations.id), // For reply jobs
  deviceId: uuid('device_id').references(() => devices.id), // Assigned device
  
  // Campaign reservation survives lease expiry and is never reassigned automatically.
  assignedDeviceId: uuid('assigned_device_id').references(() => devices.id),

  // Job details
  to: varchar('to', { length: 20 }).notNull(),
  body: text('body').notNull(),
  simSlot: integer('sim_slot'), // 1 or 2
  kind: jobKindEnum('kind').default('campaign').notNull(),
  scheduledFor: timestamp('scheduled_for'), // For throttled/scheduled sending
  
  // Job lifecycle
  status: jobStatusEnum('status').default('pending').notNull(),
  claimedAt: timestamp('claimed_at'),
  ackedAt: timestamp('acked_at'),
  
  // Send results
  partsTotal: integer('parts_total'), // For multipart SMS
  partsOk: integer('parts_ok'),
  errorCode: errorCodeEnum('error_code'),
  attemptFinishedAt: timestamp('attempt_finished_at'), // Immutable first terminal status; delivery never restarts a wait
  
  // Timestamps
  deviceTime: timestamp('device_time'), // From device clock
  sentAt: timestamp('sent_at'),
  deliveredAt: timestamp('delivered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, table => ({
  campaignScheduleIdx: index('jobs_campaign_schedule_idx').on(table.campaignId, table.scheduledFor),
  simActiveIdx: index('jobs_sim_active_idx').on(table.deviceId, table.simSlot, table.status),
  campaignOrderIdx: index('jobs_campaign_order_idx').on(table.campaignId, table.scheduledFor, table.createdAt, table.id),
  campaignFinishedIdx: index('jobs_campaign_finished_idx').on(table.campaignId, table.attemptFinishedAt),
}))

// SIM Limits Table - Per-SIM sending limits
export const simLimits = pgTable('sim_limits', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: uuid('device_id').references(() => devices.id).notNull(),
  simSlot: integer('sim_slot').notNull(), // 1 or 2
  
  // Sending limits
  minGapS: integer('min_gap_s').default(45).notNull(),
  maxGapS: integer('max_gap_s').default(90).notNull(),
  // Legacy gateway field; set to the maximum integer so older gateways do not enforce a backend SIM quota.
  dailyCap: integer('daily_cap').default(2147483647).notNull(),
  
  // Current state
  sentToday: integer('sent_today').default(0).notNull(),
  lastSentAt: timestamp('last_sent_at'),
  nextSendAt: timestamp('next_send_at'), // Shared cooldown across campaigns and replies
  resetAt: timestamp('reset_at'), // When sentToday was last reset to 0
  
  // Set only from the phone's most recent SIM inventory.
  present: boolean('present').default(false).notNull(),

  // SIM state
  carrier: varchar('carrier', { length: 100 }),
  signalLevel: integer('signal_level'), // 0-4
  paused: boolean('paused').default(false),
  consecutiveFailures: integer('consecutive_failures').default(0), // Auto-pause after 3
  pauseAcknowledged: boolean('pause_acknowledged').default(false).notNull(),
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Status Events Table - Timeline of job status changes
export const statusEvents = pgTable('status_events', {
  id: uuid('id').primaryKey().defaultRandom(), // This is event_id in API
  jobId: uuid('job_id').references(() => jobs.id).notNull(),
  deviceId: uuid('device_id').references(() => devices.id).notNull(),
  
  status: jobStatusEnum('status').notNull(),
  errorCode: errorCodeEnum('error_code'),
  partsTotal: integer('parts_total'),
  partsOk: integer('parts_ok'),
  
  deviceTime: timestamp('device_time'), // From device clock
  serverTime: timestamp('server_time').defaultNow().notNull(), // Our timestamp
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Inbound Messages Table - SMS received by devices
export const inboundMessages = pgTable('inbound_messages', {
  id: uuid('id').primaryKey().defaultRandom(), // This is message_id in API
  deviceId: uuid('device_id').references(() => devices.id).notNull(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  
  fromNumber: varchar('from_number', { length: 20 }).notNull(),
  body: text('body').notNull(),
  simSlot: integer('sim_slot'), // Can be null if Android doesn't report it
  
  receivedAt: timestamp('received_at').notNull(), // From device
  serverTime: timestamp('server_time').defaultNow().notNull(), // When we received it
  
  // Processing
  processed: boolean('processed').default(false),
  conversationId: uuid('conversation_id').references(() => conversations.id), // Linked conversation
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Device Tokens Table - JWT access and refresh tokens
export const deviceTokens = pgTable('device_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: uuid('device_id').references(() => devices.id).notNull(),
  
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull().unique(),
  
  accessTokenExpiresAt: timestamp('access_token_expires_at').notNull(),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at').notNull(),
  
  lastUsedAt: timestamp('last_used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Pairing Codes Table - One-time codes for device enrollment
export const pairingCodes = pgTable('pairing_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id).notNull(),
  
  code: varchar('code', { length: 20 }).notNull().unique(),
  apiBaseUrl: varchar('api_base_url', { length: 255 }).notNull(),
  
  deviceId: uuid('device_id').references(() => devices.id), // Set when used
  usedAt: timestamp('used_at'),
  expiresAt: timestamp('expires_at').notNull(),
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Idempotency Keys Table - Prevent duplicate processing
export const idempotencyKeys = pgTable('idempotency_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: varchar('key', { length: 255 }).notNull().unique(),
  endpoint: varchar('endpoint', { length: 255 }).notNull(),
  
  requestBody: jsonb('request_body'),
  responseStatus: integer('response_status'),
  responseBody: jsonb('response_body'),
  
  expiresAt: timestamp('expires_at').notNull(), // Clean up after 24h
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const smsIntegrationKeys = pgTable('sms_integration_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  digest: varchar('digest', { length: 64 }).notNull().unique(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  simSlot: integer('sim_slot').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
})
