ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS send_window_start varchar(5) NOT NULL DEFAULT '07:00',
  ADD COLUMN IF NOT EXISTS send_window_end varchar(5) NOT NULL DEFAULT '21:00';
