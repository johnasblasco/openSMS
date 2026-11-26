-- Forward repair for databases whose migration ledger advanced past 0008.
-- Safe when 0008 was already applied; preserve recorded completion times.
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "attempt_finished_at" timestamp;
--> statement-breakpoint
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "next_send_at" timestamp;
--> statement-breakpoint
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "pause_acknowledged" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "jobs" SET "attempt_finished_at" = COALESCE("sent_at", "updated_at", "created_at")
WHERE "attempt_finished_at" IS NULL AND "status" IN ('sent', 'delivered', 'failed', 'unknown', 'retracted');
--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "throttle_enabled" SET DEFAULT true;
--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "throttle_count" SET DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "rest_after_contacts" SET DEFAULT 100;
--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "rest_duration" SET DEFAULT 1200;
--> statement-breakpoint
UPDATE "sim_limits" SET "min_gap_s" = GREATEST(45, "min_gap_s"),
  "max_gap_s" = GREATEST(45, "min_gap_s", "max_gap_s");
--> statement-breakpoint
UPDATE "sim_limits" s SET "last_sent_at" = GREATEST(s."last_sent_at", progress.finished)
FROM (SELECT device_id, COALESCE(sim_slot, 1) AS slot, MAX(attempt_finished_at) AS finished
  FROM jobs WHERE device_id IS NOT NULL AND attempt_finished_at IS NOT NULL
  GROUP BY device_id, COALESCE(sim_slot, 1)) progress
WHERE s.device_id = progress.device_id AND s.sim_slot = progress.slot;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_sim_active_idx" ON "jobs" ("device_id", "sim_slot", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_campaign_order_idx" ON "jobs" ("campaign_id", "scheduled_for", "created_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_campaign_finished_idx" ON "jobs" ("campaign_id", "attempt_finished_at");
