# Multi-device campaign sending

Apply `drizzle/0008_melodic_omega_red.sql` through the existing migration runner before starting the updated API. The generated migration also makes the previously schema-only contacts.company field available (IF NOT EXISTS supports environments already updated).

Deploy the API before the frontend. Old web clients must refresh: campaign sending now requires explicit deviceAllocation. The existing Android release already sends the SIM inventory needed by this API. Each phone must complete a heartbeat after migration before its SIMs appear as available.

A send request contains deviceAllocation: [{ deviceId, simSlot: 1 or 2, count }]. Counts must total the unique selected recipients. Devices and contacts must belong to the authenticated user's workspace. Missing and paused SIMs are rejected. Offline devices may be selected deliberately; their jobs wait.

The reservation in jobs.assigned_device_id survives stale-claim cleanup. device_id continues to identify the phone that claimed a lease. Claim updates compare pending status and return only rows actually won, preventing two claimants from receiving the same job. No automatic failover is performed. A removed device's pending assigned work must be cancelled/recreated for another phone; it must never be silently redistributed after possible sends.

Selected SIM lanes are interleaved when creating jobs. Existing batch size and interval settings determine scheduled_for across the entire recipient list, independently of device allocation. Paused or missing SIMs can delay sending further; the backend does not enforce a daily SIM quota.

Validation performed locally: API and web production builds; allocation validation and even-split tests; existing schedule tests. Browser preview was unreachable from the browser tool. No real SMS campaign was executed during validation.

Before release, test with two enrolled phones and consenting test recipients: verify disjoint assignments, two simultaneous claims, selected SIM usage, offline/resume, SIM removal, and stale claim recovery. A server sent state means carrier submission, while delivered requires the delivery receipt.

## Migration deployment record

On 2026-11-13, migration `0008_melodic_omega_red` was applied to the database configured for this backend in one transaction, including its Drizzle migration history entry. Verified `jobs.assigned_device_id`, `sim_limits.present` (NOT NULL, default false), the device foreign key, and the recorded migration checksum. `contacts.company` already existed and was preserved.

The API and frontend still need deployment. Phones must send a heartbeat to populate SIM presence after the updated API is running. Other database environments still require this migration.

The multi-device migration was originally applied as 0005 and renumbered to 0008 when merging the parallel template and pacing migrations. Its SQL contents, checksum, and journal timestamp are unchanged, so databases where it is already applied will not rerun it.

## Pacing merge deployment

The install-ID migration is now named `0012_device_install_id` with its original SQL and timestamp, preserving its applied checksum. `0013_reconcile_gateway_schema` is a forward repair after that timestamp so databases which already applied install-ID do not skip the incoming pacing columns and defaults. Run `npm run db:migrate` before starting the merged backend. This merge does not apply database changes automatically. SIM inventory and workspace access checks remain in the device-list API.
