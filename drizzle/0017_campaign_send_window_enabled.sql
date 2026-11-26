ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS send_window_enabled boolean NOT NULL DEFAULT false;
