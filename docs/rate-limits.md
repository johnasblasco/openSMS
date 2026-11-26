# Abuse controls

Migration `0019_abuse_controls.sql` must run before deploying this backend (`npm run db:migrate`). No production database was changed during implementation. Counters, short leases, and cached AI alternatives live in PostgreSQL; all API instances share them. If quota storage is unavailable, protected requests fail closed (503); AI uses basic variations. Expired rows are removed by the existing maintenance job.

## Policies

- Login: 5 failed attempts per normalized email/IP in 15 minutes, 30 attempts/IP and 30 failures/email in 15 minutes. Successful logins refund the email counters; IP attempt counts remain. Temporary windows avoid permanent account lockout.
- Registration: 5/IP/hour. Pairing/enrollment exchanges: shared 10/IP/10 minutes. Refresh: 120/IP/minute and 10/token/minute.
- Password changes (both URLs): 5/account/15 minutes.
- Pairing/enrollment generation and SIM tests: shared 5/account/10 minutes.
- Campaign queue/reassignment: 5/account/minute. Replies: 30/account/minute.
- Bulk/import: shared 5/account/10 minutes, one operation running per account (10-minute recovery lease).
- Reports/invoices: 5/account/10 minutes. Billing/subscription writes: 5/account/10 minutes. Invitations: 5/account/hour.
- Normal reads: 300/account/minute; other writes: 60/account/minute.
- Public plans: 60/IP/minute. Coarse API ceiling: 3,000/IP/minute.
- Gateway limits per authenticated device and endpoint: claims 120/minute, heartbeat 12/minute, acknowledgements/status/inbound sync 300/minute. Gateway traffic does not use dashboard allowances.

All request windows start on first use; they are fixed windows, not rolling windows. AI daily/monthly quotas use UTC calendar boundaries. HTTP 429 includes Retry-After seconds and a readable message. Browser and Android clients suppress matching requests during cooldown and never automatically replay writes. The Android source change requires a new APK release; the existing downloadable APK was not replaced.

## AI financial protection

Each authenticated account gets 3 new AI requests/minute, 50/day, 1,000/month and one running request. Cached output is account-scoped and reusable for 24 hours without consuming AI allowances; explicit regeneration consumes allowance. Two variants come from one request regardless of recipient count.

The default application budget is USD 1/day and USD 10/month across every user. Each provider attempt reserves USD 0.01 *before* contacting Gemini, including failed/ambiguous attempts; reservations are never refunded. Thus defaults allow at most 100 uncached requests/day and 1,000/month globally. This is conservative reserved usage, not measured provider billing. An 80% reservation warning goes to server logs. Quota exhaustion leaves basic variations/manual editing available.

The default ceiling assumes `gemini-3.5-flash-lite`, at most 2,000 input characters plus fixed instructions, 2,048 output tokens, no paid tools, and current standard pricing. Review the ceiling when changing prompts, token limits, model or pricing. Other models fail closed unless AI_REQUEST_BUDGET_USD is explicitly configured. Rates checked: https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite . Configure provider-side project caps separately as backup; this app cannot control calls using the same provider key elsewhere, taxes or provider price changes.

## Access and resource protection

Legacy sync/status/inbound endpoints now require a valid device bearer token and bind device/account identifiers to that identity. Both supported device token formats are recognized. Old clients without tokens must move to authenticated v1 routes. Billing records require account ownership or a current database admin role. Creating arbitrary transactions and completing payments require a current admin role. Payment status transitions and credit additions run under row locks in one transaction; repeating completion cannot add credits again. Existing campaign compare-and-set and reply request-ID protections remain.

Page sizes and legacy sync batches are capped at 200, pages at 100,000; top-level arrays at 1,000 items (campaign recipient IDs: 10,000). Existing JSON body-size limits still apply. Split larger imports.

## Deployment

Set TRUSTED_PROXIES to the actual trusted proxy addresses/CIDRs for your hosting topology; leave unset for direct access. Never blindly trust client X-Forwarded-For. Verify two distinct clients have distinct req.ip values behind the production proxy. Apply migration, deploy backend/frontend, and build/release the Android client. No live hosting or provider billing settings were changed here.

## Tests

Run `node --import tsx --test --test-concurrency=1 tests/abuse-controls.test.ts tests/billing-security.test.ts tests/message-variations.test.ts tests/migration-checks.test.ts`.
For PostgreSQL concurrency tests, set TEST_ABUSE_DATABASE_URL to an explicitly disposable local database ending in `_test`, using a password field even with trust auth, then run tests/abuse-store.integration.test.ts. The test truncates only the three new abuse-control tables in that test database.
