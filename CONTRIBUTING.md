# Contributing to Oura Dashboard

[Home](README.md) · [Setup](docs/setup.md) · [Operations](docs/operations.md)

## Reproduce an issue without sharing personal data

If this could expose data or compromise a dashboard, [report it privately](SECURITY.md).
For a regular bug, your issue will be public.

Start `make demo` and try the same page, time range and time zone. Include the steps, expected result,
actual result and the version or commit in your [issue](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose).
Use synthetic examples for missing days, naps or a time change. Keep your real measurements, exports,
logs containing identifiers, OAuth callback URLs and `.env` out of issues and pull requests.

Keep exports outside the checkout. Git ignores new CSV, XML and ZIP files, including
renamed downloads. It still tracks files added earlier. Use invented data in tests.

When you add a runtime file, check the service's `.dockerignore`. Run
`python3 scripts/validate-build-inputs.py` to check Git and Docker Buildx with
synthetic files in a temporary directory.

## Make a change

* For a new daily metric, check the [API mapping](docs/operations.md#api-endpoints) and the three
  [Streamlit providers](streamlit/data). Keep missing values distinct from zeros and cover both in a test.
* For a Grafana panel, edit its [provisioned JSON](grafana/provisioning/dashboards-json) and add an
  SQL regression to [the dashboard tests](tests/test_dashboards.py). Check the panel on desktop and mobile.
* For a new download, list the exported fields explicitly. Avoid free text and identifiers.

Create a project virtual environment with Python 3.15 and install the dependencies.

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install -r ingestion/requirements.txt -r streamlit/requirements.txt pytest pytest-cov icalendar==7.3.3 ruff==0.17.8
make ci
```

## Trace one reading from the API to both dashboards

The [activity fixture](tests/test_transforms.py) sends `contributors.move_every_hour = 85`.
The [activity transform](ingestion/oura_ingest/endpoints/activity.py) stores the score in
`daily_activity.contributors_move_every_hour`. The [PostgreSQL provider](streamlit/data/postgres_provider.py)
calls it **Move Hourly** on [Activity](streamlit/pages/4_Activity.py).
The [Grafana Activity query](grafana/provisioning/dashboards-json/04-activity.json) calls it **Move Every Hour**.
Try changing the fixture and its expected value to 72 locally. This test requires neither a database nor a ring.

```bash
python -m pytest tests/test_transforms.py::TestActivityTransform::test_full_record
```

To trace the same reading through both dashboards, set up the disposable database below and run
`python -m pytest tests/test_activity_insights.py tests/test_dashboards.py -k "factors_keep or move_every_hour"`.
The tests check 85, 72 and zero, then add a later day without contributors. Each dashboard must
keep the last group of factors together, without filling its gaps with values from other days.

## Local tests

The Streamlit image builds Pillow from the [upstream fix for CVE-2026-137940](https://github.com/python-pillow/Pillow/commit/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08).
The source archive is pinned by commit and SHA-256 until the fixed Pillow 13.1.0 wheels are available.
For a local installation outside Docker, install a C compiler and the JPEG and zlib development headers.
`make audit` checks the reported package versions against OSV. The Pillow development version alone
cannot identify the fix. The commit and archive checksum in `streamlit/requirements.txt` pin its source.
Renovate proposes a return to a stable wheel for review once a compatible release is available.

Run `make test` with the project dependencies installed. For the full suite, set `TEST_DATABASE_URL`
to a **disposable** PostgreSQL database initialized with `postgres/init.sql` and
`postgres/configure-grafana-role.sql`. Use the same `GRAFANA_DB_PASSWORD` when initializing the role and
running the tests. The tests write and delete rows. Without `TEST_DATABASE_URL`, database tests are skipped.

The integration suite runs with both drivers used by the project. The PostgreSQL 19 job uses
`postgresql+psycopg://` (importer) and `PGTZ=America/Toronto` to exercise clock changes.
The PostgreSQL 18 job uses `postgresql+psycopg2://` (dashboard) and `PGTZ=UTC`.
Set `PGTZ` on the test process to reproduce the database session time zone locally.

## Offline sleep viewer

The [browser viewer](docs/sleep-year.md) has no runtime dependency or server. Edit [the source](web/year)
and rebuild the empty `streamlit/year/index.html` before committing. Streamlit, the terminal and the
public site use this same file. Keep its single data marker intact. Use Node.js 22.15 or newer
and Python 3 for the test archives.

The builder keeps names and line breaks so you can trace an offline error to its source.
It removes indentation, standalone comments and some spaces around JavaScript punctuation.
Quoted text, template literals, continued strings and regular expressions keep their spacing.
It also removes spaces around CSS punctuation and indentation between HTML tags
outside whitespace-sensitive elements.
Read the modules in `web/year` for the full explanations.
Keep the empty HTML file below 1,000,000 bytes for
[link previews in Messages](https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages).
The size check runs on the empty file. Saved reports can be larger.

```bash
node scripts/build-year.mjs
node scripts/build-year.mjs --check
npm ci --prefix scripts
./scripts/node_modules/.bin/playwright install chromium
node --test scripts/year-*.test.mjs
```

If a public destination in `web/year/public-targets.mjs` changes, use
`node scripts/build-year-codes.mjs` with `qrencode` 4.1.1 before rebuilding the viewer.
Run it with `--check` to compare the committed codes. Scan the changed codes and verify
the public addresses. The normal build and viewer use the committed codes offline.

CI tests the viewer and archive reader in all three Playwright engines. To run the same checks,
make sure `zip`, `7z` and `bsdtar` are on your path. Tests for missing archive tools are skipped locally.

```bash
./scripts/node_modules/.bin/playwright install chromium firefox webkit
YEAR_VIEWER_BROWSERS=chromium,firefox,webkit \
  YEAR_ARCHIVE_BROWSERS=chromium,firefox,webkit node --test scripts/year-*.test.mjs
```

The end-to-end tests open a local file with networking disabled and check downloads, language switching,
gaps and data removal.
The Apple Health tests generate sleep intervals and unrelated records in memory. Keep real exports
out of the checkout, including extracted XML and CSV files.

To check the file limits with full-size inputs, run `node scripts/validate-year-limits.mjs`.
It uses the same `YEAR_VIEWER_BROWSERS` setting. Allow at least 5 GiB of free space in the
temporary directory. This optional check generates synthetic exports including a 3 GiB XML file
and verifies the values after import, cancellation and retry.

Regenerate the link preview and README screenshots only from the synthetic fixture with
`node scripts/capture-year.mjs`. It stops at today's date in Toronto. To reproduce these
screenshots, use `node scripts/capture-year.mjs 2026-12-26`. Check both the desktop and mobile
README images. Check the displayed years and
the printed night and pair counts against the README and both language guides. Compress the files losslessly with
`oxipng -o 3 --strip safe streamlit/year/preview.png docs/images/sleep-year*.png docs/images/sleep-correlations.png docs/images/sleep-trends*.png docs/images/sleep-log*.png docs/images/compare-deep*.png docs/images/compare-periods*.png docs/images/marked-nights*.png docs/images/sleep-calendar*.png docs/images/score-calendar*.png docs/images/sleep-clock*.png docs/images/card-*.png docs/images/step-*.png docs/images/sleep-totals*.png docs/images/overnight*.png`.
Do not put a report with personal readings into `streamlit/year/`.

Maintainers can run the existing CI and security checks on a release candidate by pushing
it to `verify-main`. Check that both workflows pass on the exact commit before advancing
`main`. A push to `verify-main` does not publish container images or update the site.

For a site update, wait for CI on `main`. GitHub Pages serves the root of `gh-pages`, a subtree
of `streamlit/year`. Inspect the candidate before publishing it. The subtree contains `.nojekyll`, `sitemap.xml`, the static
IndexNow ownership file and a pair of files (`index.html` and `preview.png`) in each of the 29 directories below.
The public ownership file belongs under `/oura-dashboard/`. Keep it out of the sitemap and the Docker image.
Building the site and opening a guide never send a notification to IndexNow.
The guides share `web/year/guide-shell.mjs`, `public-links.js`, `guide-share.js` and `export-guide.css`. The spreadsheet guide uses `export-guide.mjs`
and `seconds.js`. The Apple Watch guide uses `watch-guide.mjs`, `watch.css` and `watch.js`.
The Garmin guide uses `garmin-guide.mjs`, `garmin-week.css` and `garmin-week.js`.
The Apple Health spreadsheet guide uses `health-guide.mjs`, `health-stages.css` and `health-stages.js`.
The sleep goal calculator uses `goal-guide.mjs`, `goal.css` and `goal.js`.
These four guides use `watch-duration.js` to read durations. The Garmin calculator and the viewer share the
median calculation in `source-differences.mjs`.
The heart rate guide uses `pulse-guide.mjs`, `convert-time.css` and `convert-time.js`.
It shares the timestamp and time zone calculations in `pulse-time.mjs` with the viewer.
The computer and hosting guides share `desktop.css` and `desktop.js`. The former uses `desktop-guide.mjs`
and the latter uses `hosting-guide.mjs` and `hosting.css`.
The sleep stage guide uses `stage-guide.mjs`, `stage-code.css` and `stage-code.js`.
The steps guide uses `step-guide.mjs`, `week-steps.css` and `week-steps.js`.
The file and column reference uses `file-guide.mjs`, `file-guide.css` and `file-search.js`.
The membership, yearly report and tag guides in `membership-guide.mjs`, `annual-guide.mjs`
and `tag-guide.mjs` work without JavaScript except for copying or sharing the public link.
They run on GitHub Pages and stay out of the Streamlit image. The sitemap lists only
the 29 public addresses. To refresh the 28 guide previews, run `node scripts/capture-guides.mjs`
and inspect the images. No personal files are needed.

```bash
node scripts/build-year.mjs --check
site=$(git subtree split --prefix=streamlit/year HEAD)
git ls-tree -r --name-only "$site"
set -- .nojekyll sitemap.xml af4db4552a1645a692cbd7e9d28617b6.txt
for dir in '' oura-export/ fr/export-oura/ oura-vs-apple-watch/ fr/oura-et-apple-watch/ \
  oura-on-the-web/ fr/oura-sur-ordinateur/ oura-without-subscription/ fr/oura-sans-abonnement/ \
  oura-year-in-review/ fr/bilan-annuel-oura/ oura-sleep-stages/ fr/phases-sommeil-oura/ \
  oura-steps/ fr/pas-oura/ oura-vs-garmin/ fr/oura-et-garmin/ \
  apple-health-sleep-csv/ fr/sommeil-apple-sante-csv/ \
  oura-sleep-goal/ fr/objectif-sommeil-oura/ \
  oura-heart-rate-csv/ fr/frequence-cardiaque-oura-csv/ \
  oura-tags/ fr/tags-oura/ oura-export-files/ fr/fichiers-export-oura/ \
  self-host-oura-dashboard/ fr/heberger-oura-dashboard/
do
  set -- "$@" "${dir}index.html" "${dir}preview.png"
done
test "$(git ls-tree -r --name-only "$site" | wc -l)" -eq "$#" || exit 1
for page in "$@"
do
  git show "$site:$page" | cmp - "streamlit/year/$page" || exit 1
done
```

Maintainers can then fast-forward `gh-pages` to that commit. Check the
[published viewer](https://maximemichaud.github.io/oura-dashboard/) against the local file
and confirm it opens on the file picker.

## UI validation

Keep test data separate from your own history. `make demo` starts a disposable PostgreSQL database,
Streamlit on [port 18502](http://127.0.0.1:18502) and Grafana on [port 13002](http://127.0.0.1:13002).
It uses 90 days of synthetic readings, ignores your personal `.env` and has no importer.
If Docker has exhausted its network address pools, set `DEMO_SUBNET` to an unused local subnet.
Remove only this test environment with `make demo-down`.

The Playwright validators run headlessly on desktop and phone layouts. They write screenshots
under the system temporary directory (`TMPDIR` when set). Inspect changed panels at both sizes.
Use `--seeded` with the demo database, as CI does. This checks two dashboards at a time.
Without this flag, the validator opens one dashboard at a time. Every seeded panel should receive a reading,
including VO₂ max, sessions and tags. A personal history can lack those measurements.
The navigation test uses Python 3 to generate a sparse two-year comparison. With
`pdftotext` (Poppler) on your path, it checks that the numbers are copyable and stay
inside the margins on one A4 or US Letter page, with and without background colors.
CI requires Poppler. Install DejaVu Sans to exercise the wide fallback font locally.
Set `STREAMLIT_SEEDED_URL` only to the synthetic PostgreSQL app. The SpO₂ travel test
downloads a preview in two time zones and checks each wake time on a narrow screen.

```bash
make demo
npm ci --prefix scripts
./scripts/node_modules/.bin/playwright install chromium
node --test scripts/grafana-validator.test.mjs
GRAFANA_URL=http://127.0.0.1:13002 node scripts/validate-dashboards.mjs --seeded
STREAMLIT_URL=http://127.0.0.1:18502 node scripts/validate-streamlit.mjs
STREAMLIT_SEEDED_URL=http://127.0.0.1:18502 \
  STREAMLIT_URL=http://127.0.0.1:18502 node --test scripts/streamlit-navigation.test.mjs
make demo-down
```

The default standalone image offers Oura authorization and the CSV reader. To exercise both entry
points and the dashboards, run isolated containers from the repo root.

```bash
docker build -t oura-test ./streamlit
docker run --rm -d --name oura-first-launch -p 127.0.0.1:8503:8501 oura-test
docker run --rm -d --name oura-test-samples -e OURA_SAMPLE_DATA=true -p 127.0.0.1:8502:8501 oura-test
for port in 8503 8502; do
  curl --retry 30 --retry-delay 2 --retry-all-errors --max-time 5 -fsS "http://127.0.0.1:$port/_stcore/health"
done
STREAMLIT_URL=http://127.0.0.1:8503 node --test scripts/streamlit-first-launch.test.mjs
STREAMLIT_URL=http://127.0.0.1:8502 node --test scripts/streamlit-navigation.test.mjs
docker stop oura-first-launch oura-test-samples
```

`OURA_SAMPLE_DATA=true` selects the standalone test generator. `OURA_DEMO_ONLY=true` is reserved
for the isolated Compose database. Neither test mode connects to an Oura account.

## Operational checks

The following checks create and remove their own Docker stacks. The backup tests exercise
PostgreSQL 18 and 19, including a damaged archive and a concurrent import. To run just
one version as in CI, set `TEST_BACKUP_POSTGRES=18` or `TEST_BACKUP_POSTGRES=19`
alongside `TEST_BACKUP_DOCKER=1`. Each CI job reuses its PostgreSQL image for a separate
test database with no network access. The alert test
uses a receiver on an isolated network to check delivery, recovery, restart and removal.
The optional Home Assistant test starts a real instance with synthetic data and checks
permissions, freshness, a database outage and removal. It requires Linux and Docker Compose.

```bash
TEST_BACKUP_DOCKER=1 python -m pytest -q tests/test_backup.py
python3 scripts/validate-alerts.py
python3 scripts/validate-home-assistant.py
```

## Dependency updates

Renovate checks for updates throughout the week. The [repository rules](renovate.json5) give routine
updates a three-day waiting period and allow new branches on Mondays from 00:00 to 06:00 UTC.
Renovate groups Docker images, Python packages, Playwright, GitHub Actions and pre-commit hooks separately.

The [default limit of two new pull requests per hour](https://docs.renovatebot.com/configuration-options/#prhourlylimit)
can delay a third group until the next run. If that run falls outside the Monday window, the group can wait
another week. The [Dependency Dashboard](https://github.com/MaximeMichaud/oura-dashboard/issues/66)
shows which updates are rate-limited or waiting for the next window.

Eligible minor and patch updates merge automatically once the required checks pass, even outside that window.
Major versions, other breaking updates and the [return to a Pillow wheel](#local-tests) wait for review.

A new PostgreSQL major version first needs approval in the Dependency Dashboard because existing volumes
need an [offline upgrade](docs/operations.md#upgrade-an-existing-installation). Renovate keeps the PostgreSQL 18 and 19 images
for that upgrade and its rollback on their respective major versions.

Merged updates go to `main` and reach a tagged version with the next release.
