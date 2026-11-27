CREATE TABLE dental_branches (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  deployment text NOT NULL, branch text NOT NULL, UNIQUE(deployment,branch)
);
CREATE TABLE dental_pairings (
  id uuid PRIMARY KEY REFERENCES pairing_codes(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES dental_branches(workspace_id) ON DELETE CASCADE
);
CREATE TABLE dental_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pairing_id uuid NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES dental_branches(workspace_id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices(id), slot integer NOT NULL CHECK(slot IN (1,2)),
  key_id uuid REFERENCES sms_integration_keys(id) ON DELETE SET NULL,
  activated_at timestamptz NOT NULL DEFAULT clock_timestamp(), revoked_at timestamptz,
  position bigint NOT NULL DEFAULT 0, missing_slot boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX dental_active_branch ON dental_lines(workspace_id) WHERE revoked_at IS NULL;
CREATE TABLE dental_inbox (
  line_id uuid REFERENCES dental_lines(id) ON DELETE CASCADE,
  position bigint NOT NULL, message_id uuid NOT NULL UNIQUE REFERENCES inbound_messages(id) ON DELETE CASCADE,
  PRIMARY KEY(line_id,position)
);
CREATE FUNCTION publish_dental_sms() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active dental_lines%ROWTYPE;
BEGIN
  SELECT * INTO active FROM dental_lines WHERE workspace_id=NEW.workspace_id AND device_id=NEW.device_id
    AND revoked_at IS NULL AND activated_at <= NEW.received_at AT TIME ZONE 'UTC' FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.sim_slot IS NULL THEN
    UPDATE dental_lines SET missing_slot=true WHERE id=active.id;
  ELSIF NEW.sim_slot=active.slot THEN
    UPDATE dental_lines SET position=position+1 WHERE id=active.id RETURNING position INTO active.position;
    INSERT INTO dental_inbox VALUES(active.id,active.position,NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER publish_dental_inbound AFTER INSERT OR UPDATE OF sim_slot ON inbound_messages FOR EACH ROW EXECUTE FUNCTION publish_dental_sms();
