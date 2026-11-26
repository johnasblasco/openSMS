ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS consent_status varchar(20) NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_source varchar(100),
  ADD COLUMN IF NOT EXISTS opted_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS opt_out_source varchar(100);
--> statement-breakpoint
-- Existing CRM contacts were collected for customer updates before this field existed.
UPDATE contacts SET consent_status = 'consented', consent_at = created_at,
  consent_source = 'existing_customer_contact'
WHERE consent_status = 'unknown' AND opted_out_at IS NULL;
--> statement-breakpoint
ALTER TABLE contacts ADD CONSTRAINT contacts_consent_status_check
  CHECK (consent_status IN ('unknown', 'consented', 'opted_out'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contacts_workspace_consent_idx
  ON contacts(workspace_id, consent_status, is_active);
