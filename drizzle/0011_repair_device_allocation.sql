-- Repair allocation columns when migration histories from parallel branches overlap.
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "company" varchar(255);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "assigned_device_id" uuid;
--> statement-breakpoint
ALTER TABLE "sim_limits" ADD COLUMN IF NOT EXISTS "present" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "jobs" ADD CONSTRAINT "jobs_assigned_device_id_devices_id_fk" FOREIGN KEY ("assigned_device_id") REFERENCES "devices"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
