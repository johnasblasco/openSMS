# Message spacing

The form uses Contacts, Interval, Contacts before rest, and Rest duration.
Both spacing and recurring rests are required. Defaults: 10 contacts over 200
seconds, resting for 20 minutes after every 100 completed attempts. The editable
gap defaults to 20 seconds per contact. Changing the count or gap does not
change the interval automatically. The interval must be at least contacts times
gap; the form offers a button to apply that minimum.
These are product suggestions, not a guarantee against SIM blocking.

Contacts are sent sequentially. The suggested gap controls spacing within each
contact group. The configured interval is the minimum time between group starts.
For example, 10 contacts with a 10-second suggested gap and a 10-minute interval
use about 10 seconds between contacts, then wait out the remaining time before
the next group starts. A group that takes longer than its interval continues at
the suggested gap; the next group starts after the prior group is complete.
Recurring rests apply at their configured completed-attempt threshold and extend
the wait when longer than the remaining group interval. There is no final group
wait or rest.

API: `throttleEnabled: true`; `throttleCount`: integer 1?1,000,000;
`throttleInterval`: integer 1?604,800 seconds; `suggestedGapSeconds`: integer
1?3,600 (advisory only); `restAfterContacts`: integer 1?1,000,000;
`restDuration`: integer 60?604,800 seconds. Zero/disabled rests are rejected.
Existing drafts retain their batch settings; disabled spacing/rests require
review. Queued jobs retain scheduled times and pass through the sequential
claim gate. Legacy disabled spacing uses 20 seconds, and missing/disabled rests
use 100 contacts and 20 minutes at runtime.

## Deployment

1. Drain/pause existing phone queues before rolling out. Jobs already downloaded
   by an older backend cannot be recalled by the new claim gate.
2. Run the normal `npm run db:migrate` workflow before starting the new backend.
   Migration `0008_mandatory_message_spacing` adds immutable attempt-completion
   times, per-SIM cooldowns, pause acknowledgement, defaults and queue indexes.
   Migration `0009_repair_message_spacing` safely repairs databases whose ledger
   timestamp skipped `0008`. Migration `0010_dusty_miek` saves the editable
   suggestion and changes defaults for new campaigns. Startup checks that the
   required columns exist.
3. Deploy backend and frontend together. Queue transactions use the installed
   Neon WebSocket driver; the environment must permit outbound WebSocket
   connections to the same Neon database used by the existing HTTP driver.
4. Validate a small consented test campaign on the Android gateway before wider
   use. Confirm actual gaps, rest boundaries, reconnects, and manual resume.

The current APK's job response remains `job_id`, `to`, `body`, `sim_slot`, `kind`.
The obsolete `/devices/:id/sync` bulk-history dispatch endpoint returns HTTP 410
with an upgrade instruction: it cannot bypass mandatory queue spacing.

## Queue behavior

- Workspace row locks serialize claim and status transactions across devices.
  There is at most one unresolved attempt per SIM and one per campaign.
- Replies have priority when eligible and retain their SIM cooldown policy.
  Campaign jobs use their own configured gap after the last SIM send, including
  when the previous message belonged to a reply or another campaign.
- First terminal status records the wait anchor. Duplicate reports, later
  delivery receipts and device clock changes cannot restart waits or counters.
- Failed attempts count toward rests. Three distinct consecutive failures pause
  the SIM. A stale heartbeat cannot clear that pause. The phone must first
  report `paused: true`, then its later `paused: false` resumes sending and
  clears the failure streak. This preserves the existing heartbeat wire format.
- Unacknowledged claims older than five minutes and acknowledged/sending jobs
  silent for ten minutes become `unknown` and pause their SIM. They are never
  automatically requeued. Check the phone's send history before retrying.
- Daily counters are maintained from accepted status transitions and reset at
  Philippine midnight. Heartbeat snapshots cannot erase them. They count
  successful recipient jobs, as before, rather than exact SMS segments.
- Campaign gap, group interval, and recurring rests govern campaign dispatch
  and its countdown. Saved SIM minimums and legacy `next_send_at` cooldowns do
  not override campaign settings. No SIM-data migration is needed.
  Additional device waits may make actual sends slower than the displayed
  minimum duration.

## Verification

Run `npm test` and `npm run build` in both projects. The backend also has a real
PostgreSQL integration suite. Supply `TEST_GATEWAY_DATABASE_URL` pointing to a
disposable **localhost** database whose name ends in `_test`, then run:

```text
node --import tsx --test tests/gateway-pacing.integration.test.ts
```

The suite migrates that database and creates simulated recipients; it never
sends SMS. It exercises the production Neon transaction driver through a local
WebSocket bridge. Without that environment variable the integration suite is
explicitly skipped. Fixtures are kept in the disposable test database.

Frontend estimates use the per-contact gap and group interval. For 10 contacts, a
10-second gap, and a 10-minute group interval, the next group starts at 10 minutes;
20 contacts therefore take at least 11 minutes 30 seconds from first to last
scheduled start.
Device delays and existing queues can extend estimates.
The existing Android gateway must still be tested on a controlled recipient
list; no live SMS was sent during automated tests. Message-length warnings are
advisory, including personalization; they do not calculate exact segments or
truncate content.
