-- Migration: Add company field to contacts table
-- Date: 2026-10-22
-- Description: Adds company name field to contacts for business contact management

-- Add company column to contacts table
ALTER TABLE "contacts" 
  ADD COLUMN IF NOT EXISTS "company" VARCHAR(255);

-- Add index for company searches (optional, improves performance for company-based queries)
CREATE INDEX IF NOT EXISTS "idx_contacts_company" ON "contacts" ("company");

-- Update existing contacts with null company (already default, but explicit for clarity)
-- No UPDATE needed as new column will be NULL by default
