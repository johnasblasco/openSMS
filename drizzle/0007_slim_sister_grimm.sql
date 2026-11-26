ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "first_name" varchar(255);--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "middle_name" varchar(255);--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "last_name" varchar(255);
