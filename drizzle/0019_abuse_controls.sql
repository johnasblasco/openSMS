CREATE TABLE IF NOT EXISTS abuse_buckets (
 key text PRIMARY KEY, used numeric NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS abuse_buckets_expiry ON abuse_buckets(expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS abuse_leases (
 key text PRIMARY KEY, token text NOT NULL, expires_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ai_variation_cache (
 key text PRIMARY KEY, result jsonb NOT NULL, expires_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_variation_cache_expiry ON ai_variation_cache(expires_at);
