SMS templates
=============

Apply database migrations with `node migrate.mjs` before starting the updated backend. Migration 0005 adds `message_templates` and ensures the existing contact company column is present. Your company name and phone use `workspaces.settings.companyName` and `workspaces.settings.companyPhone`; the phone setting uses the existing JSON column.

`npm run dev` applies pending migrations automatically before starting the development server. `npm run db:migrate` runs the same migration script manually. The migration script resolves its environment file and migration directory relative to itself and exits with an error if the database cannot be updated. Production deployments should run `npm run db:migrate` before starting the updated backend.

In the app:

1. Open Settings → Workspace, enter your company name and phone, and save. Only the workspace owner can change these details.
2. Open Message Templates → Create Message Template. Give it a campaign name and SMS content. Insert placeholders with the buttons below the content.
3. Open Campaigns → New Campaign and choose a template. Its name and content fill the campaign form. Edits affect that campaign, and saved campaigns keep their content when a template changes or is deleted.
4. Send to contacts. Each recipient's personalized body is saved in message history and queued for the gateway.

Supported placeholders:

| Placeholder | Value |
| --- | --- |
| `{{lead.first_name}}` | Contact's saved first name, including compound given names |
| `{{lead.middle_name}}` | Contact's saved middle name, or blank |
| `{{lead.last_name}}` | Contact's saved last name, including compound surnames |
| `{{lead.name}}` | First, middle, and last name combined in that order |
| `{{lead.phone}}` | Recipient phone number from Contacts |
| `{{lead.email}}` | Recipient email address from Contacts |
| `{{lead.company_name}}` | Contact company |
| `{{user.company_name}}` | Current workspace's company name from Settings |
| `{{user.company_phone}}` | Current workspace's company phone from Settings |

The editor separates recipient details from your company details and shows each token. Set your company name and phone in Settings > Workspace. Only the workspace owner can edit them. The settings link in the editor opens this tab directly.

Contact names use separate `firstName`, `middleName`, and `lastName` fields. Apply migration `0007_slim_sister_grimm.sql` with `node migrate.mjs` before starting the updated backend. The existing `name` column remains the combined display name. The migration leaves old full names untouched; the contact editor lets you enter their correct name parts. Unrelated edits preserve old names. Full names are never split automatically. A full-name-only contact can use `{{lead.name}}`, `{{full_name}}`, or `[Name]`; sending with individual name placeholders requires reviewing and saving the separate fields first. The `middle_name` alias is also supported.

Both CSV import dialogs support `First Name,Middle Name,Last Name,Phone Number,Email,Company,Tags`. Middle name can be blank, and tags use semicolons. Structured imports require column headers, and the preview shows first, middle, last, and full name separately. Duplicate headers, mixed full-name/part columns, extra columns, missing phone values, and malformed quoted values are rejected before importing. Older single-Name CSV files and full-name API payloads remain supported and are marked for name review. When updating an old full name to separate fields through the API, send all three fields together (unused parts may be empty strings). Structured name updates rebuild the combined display name. Name parts can contain multiple words.

Lead create/update endpoints use the linked contact as the source of name parts. Contact name edits update linked lead display names, and lead responses read the current contact name. An older API payload echoing the same combined name preserves the saved parts. Contact search checks all three name fields and the combined display name, using the same filter for result counts. Campaign and reply APIs use the same personalization validation and renderer.

`first_name`, `last_name`, `full_name`, `lead.full_name`, `lead.phone_number`, `lead.business_name` / `lead.company`, and `user.business_name` / `user.company` remain supported aliases. Missing optional details, including middle name, become empty strings. Missing first, last, or full names referenced by a message are reported before sending. A message using your company name requires a saved company name; a message using your company phone requires a saved company phone. Each field is checked independently. Placeholder values are substituted once. Unknown or incomplete double-brace tokens and unsupported name tags are rejected before any campaign jobs are created. Message length can change after personalization, and longer messages may use multiple SMS parts.

The placeholders from `main` (`[Name]`, `[Phone]`, `[Email]`, and `[Company]`) also work, case-insensitively, and can be mixed with the double-brace placeholders. Missing optional values are blank, so an unresolved legacy token is never substituted for missing data. Sending pace and rest controls appear in the Send Campaign dialog.

Checks
------

- `npm test`: rendering, template API validation/access, and outgoing SMS queue regression tests. Database methods are mocked; no SMS is sent.
- `npm run build`: backend TypeScript build. Run `npm run build` in the frontend as well.
- `node scripts/check-template-schema.mjs`: read-only check against the configured database, showing only template table presence and the latest migration timestamp.
- `node scripts/check-runtime-schema.mjs`: after building, validates campaign and contact ORM queries with `LIMIT 0`, returning no records. This catches missing runtime schema columns.
- For an isolated browser preview, build the frontend with `VITE_API_URL=/api`, then run `node scripts/preview-templates.mjs` from this backend directory. Open `http://127.0.0.1:4178/templates`. The preview uses an in-memory API and a synthetic account; no real database or gateway is connected. Rebuild the frontend without the override after previewing.
