# Reporting a security issue

If someone can see another person's readings, access a token or run code by opening
a file in Oura Dashboard, [report it privately on GitHub](https://github.com/MaximeMichaud/oura-dashboard/security/advisories/new).
Use the same form for other suspected vulnerabilities, even if you are unsure of the impact.

## What to include

* Which part is affected, such as the offline viewer, Streamlit, Grafana, the importer or the CLI.
* The [release](https://github.com/MaximeMichaud/oura-dashboard/releases/latest), commit or image tag.
  For a saved viewer, say where and when you downloaded it. A saved HTML file still runs
  its original code when opened directly.
* The smallest steps you can reproduce using **invented data**, what you expected and what happened.
  Include the browser or deployment mode if it matters.

Leave out real exports, reports, health data, names, screenshots of your history, logs with
identifiers, OAuth callback URLs, tokens, client secrets and configuration files, including
`.env`. This applies even in a private report. Describe the effect if reproducing it would
require someone else's data. [How GitHub handles private reports](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately).

## Know which copy holds your data

* **Browser viewer.** Files open on the device. **Save offline HTML** gives you the empty
  tool. **Save** in a report includes your imported nights. Clearing the page leaves saved
  files on disk. [Learn what each download contains](docs/sleep-year.md#work-offline).
* **Self-hosted dashboard.** The supplied Compose setup binds ports to the local machine
  by default. Streamlit has no sign-in screen. Grafana allows anonymous viewers to query
  the dashboard data source. Keep both services private, including when setting up a
  reverse proxy. [Review the installation settings](docs/setup.md#prepare-the-local-stack).

For a normal bug or feature request, [open a public issue](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose)
using only [synthetic examples](CONTRIBUTING.md#reproduce-an-issue-without-sharing-personal-data).
