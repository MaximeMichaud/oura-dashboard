# Find events that Oura no longer returns

[Back to the dashboard](../README.md) · [Operate the dashboard](operations.md)

Imports add and update events, but never remove one. A workout deleted in the Oura app can therefore
stay in your charts. This optional check compares the stored events with a fresh Oura response and
prints counts per date. It does not import, delete, hide or mark anything.

## Run a check

Choose one collection and a start date. The check reads through today in `USER_TIMEZONE`, then exits.

```bash
docker compose --profile ingestion run --rm ingestion \
  python -m oura_ingest.cli --check-missing-from 2026-12-01 --endpoint workout
```

It supports `sleep`, `workout`, `session`, `tag` and `enhanced_tag`, whose events each have their own identifier.
`tag` holds the older tag format. An `enhanced_tag` belongs to its start date, even if it lasts several days.

The scheduled service never runs this check. It cannot be combined with `--once` or `--backfill-from`.

## Read the result

```text
workout, 2026-12-01 to 2026-12-26: 14 stored, 2 missing, 1 moved
date        stored  returned  missing  moved
2026-12-03       2         1        1      0
2026-12-09       1         1        1      0
2026-12-15       1         0        0      1
Missing means absent from this response, not deleted. Stored records were not changed.
```

Only dates with a difference are listed. The output has no identifiers, comments or readings.

| Column | Meaning |
|---|---|
| `stored` | Events in your database for this date |
| `returned` | Events in the Oura response for this date, including any you have not imported yet |
| `missing` | Stored events whose identifier is absent from the whole response |
| `moved` | Stored events that Oura now returns under another date |

**A missing event is not proof of a deletion.** Oura may have issued it again under a new identifier,
as on December 9 above, where one event is missing and another is returned. It may also have moved
far outside the period, or Oura may no longer give access to it. Look at that date in the Oura app
before drawing a conclusion. If Oura returns nothing at all, check that your authorization still covers
the collection.

The table shows the **old** date of a moved event. The new one may be much earlier.
To cover the whole response, start a [historical backfill](operations.md#historical-backfills)
two days before the **start of the check**. For a check starting on December 1, use November 29.
Back up your database first. This next command writes data.

```bash
docker compose --profile ingestion run --rm ingestion \
  python -m oura_ingest.cli --once --endpoint workout --backfill-from 2026-11-29
```

Run the check again. The backfill updates events Oura returns under the same identifier
through today. If the new date is in the future, wait until that date before retrying.
A backfill does not remove missing events.

## Check a night that looks too long

If Oura replaces a seven-hour night with a six-hour one under a new identifier, both can
remain in the database. The dashboard will still show the longer main sleep. Compare the
stored sessions with the current response before deciding what changed.

```bash
docker compose --profile ingestion run --rm ingestion \
  python -m oura_ingest.cli --check-missing-from 2026-12-01 --endpoint sleep
```

The check includes naps and split nights. Two sessions on one date can be legitimate.
With both versions of the night above stored and only the replacement returned, the row
shows `2 stored`, `1 returned`, `1 missing` and `0 moved`. The check leaves both versions intact.

This compares identifiers and dates only. Changes in duration or type under the same
identifier need a regular sync or backfill. A `deleted` session returned by Oura still
counts as returned. After it is imported, the dashboard excludes it from main sleep
and the check skips it on the stored side.

## When a check cannot finish

The comparison needs every page of the response. After a network error, a rate limit that persists,
a refused request or an unexpected record, the check stops without printing any count. Run it again later.

| Exit status | Meaning |
|---|---|
| `0` | The comparison finished, with or without differences |
| `1` | The check failed, or was skipped because an import was running |
| `2` | Invalid arguments |

The check requests two extra days on each side of the period, so that an event close to midnight does
not look absent. It never reports on stored events dated outside the period.

A check and an import cannot run at the same time. A scheduled import that starts during a check is
skipped until its next interval.

The check leaves import progress and history unchanged. With OAuth, it can renew an expired Oura token
and saves the replacement in the database, as an import does. The scheduled service needs that
replacement to stay connected.
