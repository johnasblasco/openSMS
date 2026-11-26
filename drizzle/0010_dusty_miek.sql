ALTER TABLE "campaigns" ALTER COLUMN "throttle_count" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "throttle_interval" SET DEFAULT 200;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "suggested_gap_seconds" integer DEFAULT 20 NOT NULL;