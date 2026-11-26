ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "rest_after_contacts" integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "rest_duration" integer DEFAULT 0;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_campaign_schedule_idx" ON "jobs" ("campaign_id","scheduled_for");
