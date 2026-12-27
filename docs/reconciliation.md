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

It supports `workout`, `session`, `tag` and `enhanced_tag`, whose events each have their own identifier.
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

For a moved event, run a [historical backfill](operations.md#historical-backfills) that starts a few days
before the listed date. It updates the stored date. A backfill does not remove missing events.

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
