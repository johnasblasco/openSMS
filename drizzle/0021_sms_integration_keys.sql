CREATE TABLE sms_integration_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digest varchar(64) NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  sim_slot integer NOT NULL CHECK (sim_slot IN (1, 2)),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
