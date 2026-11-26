ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "queue_status" jsonb DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "device_timezone" varchar(50);--> statement-breakpoint
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "consecutive_failures" integer DEFAULT 0;