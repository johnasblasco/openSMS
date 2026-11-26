-- Keep the legacy gateway field for older Android clients, but make the app's
-- daily SIM quota effectively unlimited. The backend no longer enforces it.
ALTER TABLE "sim_limits" ALTER COLUMN "daily_cap" SET DEFAULT 2147483647;
--> statement-breakpoint
UPDATE "sim_limits" SET "daily_cap" = 2147483647 WHERE "daily_cap" <> 2147483647;
