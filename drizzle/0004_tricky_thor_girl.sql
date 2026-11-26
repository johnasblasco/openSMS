ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "throttle_enabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "throttle_count" integer DEFAULT 10;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "throttle_interval" integer DEFAULT 60;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "scheduled_for" timestamp;