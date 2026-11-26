-- Migration: Add Campaign Throttling Feature
-- Date: 2026-11-10
-- Description: Adds throttling/sending interval controls to campaigns

-- Add throttling fields to campaigns table
ALTER TABLE "campaigns" 
  ADD COLUMN IF NOT EXISTS "throttle_enabled" boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS "throttle_count" integer DEFAULT 10,
  ADD COLUMN IF NOT EXISTS "throttle_interval" integer DEFAULT 60;

-- Add scheduled_for field to jobs table for throttled sending
ALTER TABLE "jobs" 
  ADD COLUMN IF NOT EXISTS "scheduled_for" timestamp;

-- Add index for efficient job queries with scheduled_for
CREATE INDEX IF NOT EXISTS "idx_jobs_scheduled_for" ON "jobs" ("scheduled_for");
CREATE INDEX IF NOT EXISTS "idx_jobs_status_scheduled" ON "jobs" ("status", "scheduled_for");

-- Comments for documentation
COMMENT ON COLUMN "campaigns"."throttle_enabled" IS 'Enable throttling/rate limiting for campaign sends';
COMMENT ON COLUMN "campaigns"."throttle_count" IS 'Number of messages to send per interval';
COMMENT ON COLUMN "campaigns"."throttle_interval" IS 'Interval in seconds between batches';
COMMENT ON COLUMN "jobs"."scheduled_for" IS 'Scheduled time for throttled job execution';
