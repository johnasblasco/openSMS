-- New drafts start with zeroed pacing inputs. The required group and interval
-- values must be filled in before sending; zero disables recurring rests.
ALTER TABLE campaigns ALTER COLUMN throttle_count SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE campaigns ALTER COLUMN throttle_interval SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE campaigns ALTER COLUMN suggested_gap_seconds SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE campaigns ALTER COLUMN rest_after_contacts SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE campaigns ALTER COLUMN rest_duration SET DEFAULT 0;--> statement-breakpoint

-- Earlier versions wrote their form defaults into every new draft. Reset only
-- drafts that still have that exact untouched default set.
UPDATE campaigns
SET throttle_count = 0,
    throttle_interval = 0,
    suggested_gap_seconds = 0,
    rest_after_contacts = 0,
    rest_duration = 0
WHERE status = 'draft'
  AND throttle_count = 10
  AND throttle_interval = 200
  AND suggested_gap_seconds = 20
  AND rest_after_contacts = 100
  AND rest_duration = 1200;
