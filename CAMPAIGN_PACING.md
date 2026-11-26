Campaign sending pace and recurring rest
========================================

Apply the checked-in Drizzle migrations before starting the updated backend:

```sh
node migrate.mjs
```

Migration `0006_fair_hairball.sql` adds `rest_after_contacts` and
`rest_duration` to campaigns, plus an index used by gateway pacing checks.
Existing campaigns default to no recurring rest.

Campaign create/update requests accept:

```json
{
  "throttleEnabled": true,
  "throttleCount": 5,
  "throttleInterval": 30,
  "restAfterContacts": 100,
  "restDuration": 1200
}
```

`throttleCount` is contacts per interval. Both duration fields are seconds in
the API. The UI accepts typed numeric values and converts the interval
number/unit and rest duration (minutes or hours) to seconds.
Set both rest fields to `0` to disable recurring rest.

The example sends up to 5 contacts per group, waits 30 seconds after that group
finishes, and takes a 20-minute rest after every 100 contacts. Rest replaces the
normal interval at that boundary. A group stops at the rest threshold even if
the threshold is not a multiple of the group size. After resting, the counters
reset and normal intervals resume. Nothing waits after the final contact.

The gateway releases the next group only after earlier jobs have reached sent,
delivered, failed, unknown, or retracted status and the configured wait has elapsed.
This prevents overdue jobs from bypassing the rest when a device falls behind.
Failed/unknown/retracted attempts count toward the contact threshold; replies remain
independent of campaign pacing. The wait starts from server-reported send or
failure time, so devices must sync their outbound status before the next group
is released.

Run `npm test` for scheduling, campaign API, and gateway claim regressions.
