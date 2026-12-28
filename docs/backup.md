# Back up your history

[Home](../README.md) · [Connect a ring](setup.md) · [Operations](operations.md) · [Restore](#restore-into-a-new-database)

`make backup` saves the PostgreSQL database of a running Compose installation and proves that the
archive restores. Run it by hand before a backfill, a reset or a change you may want to undo.
Nothing is scheduled and older backups are never deleted.

```bash
make backup
```

```text
Saving the database of the Compose project oura-dashboard.
Restoring the archive into a disposable PostgreSQL without network access.
Backup verified. A trial restore returned the same rows in all 21 tables.
Archive  /home/you/oura-backups/oura-20260102T030405Z/oura.dump
Report   /home/you/oura-backups/oura-20260102T030405Z/report.txt
```

Open `report.txt` and check that the dates of the `sleep` table match your history. It lists the rows,
days, first day and last day of each table, with the size and SHA-256 of the archive.

Each run creates a new directory in `~/oura-backups`. To use another location, give an absolute path
outside any Git repository. If several stacks run on the same machine, set `COMPOSE_PROJECT_NAME` as you
do for your other Compose commands and check the project name in the report.

```bash
make backup BACKUP_DIR=/mnt/private/oura-backups
```

## What the check covers

The dashboards and the importer can keep running. The command only reads your database. It counts the rows
and creates the archive from the same snapshot, then restores the archive into a temporary PostgreSQL
container with the same image, no network and no published port. The content of every row must match
before the backup gets its final name. The container and its data are removed at the end.

Allow free space in Docker for a second copy of the database while the check runs.

If a check fails or you press Ctrl-C, no archive is kept and your database is unchanged.
PostgreSQL errors can quote a reading, so they go to `errors.log` in a private `.failed` directory
instead of the terminal. Do not post that file in an issue.

A power cut can leave a `.partial` directory and a test container behind. Never use a `.partial` archive.
Find the container with `docker ps -a --filter name=oura-restore-check` and remove it with `docker rm -fv NAME`.

## What to keep separately

| Item | In the archive |
|---|---|
| Sleep, activity, tags, profile and every other table, including your own | Yes |
| Import history and the date reached by each collection | Yes |
| `.env` with the Oura client secret, passwords and settings | No |
| Rotated Oura tokens, even encrypted | No |
| Database roles and passwords | No, `make migrate` recreates the dashboards' read-only role |
| Dashboards or users you created in Grafana | No |

Keep a private copy of `.env` in a password manager or another protected place, away from the archive.
The command never copies it. Docker Compose reads it to find your project, as it does for every other command.

The archive is **not encrypted**. File permissions limit it to your user account, so encrypt it before you copy it
to a shared disk or a cloud service. After a copy, compare the result of `sha256sum oura.dump`
(`shasum -a 256 oura.dump` on macOS) with the report.

## Restore into a new database

These steps create a second database next to the current one, so nothing is overwritten. They also work on a new
machine once the repository and `.env` are in place and `docker compose up -d --wait postgres` has finished.
Use the same PostgreSQL major version as the report, or a newer one. Replace the path with your archive.

```bash
docker compose --profile ingestion stop --timeout 90 ingestion
docker compose exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" oura_restored'
docker compose exec -T postgres sh -c 'pg_restore --exit-on-error --no-owner --no-acl -U "$POSTGRES_USER" -d oura_restored' \
  < "$HOME/oura-backups/oura-20260102T030405Z/oura.dump"
```

If `createdb` says that the database exists, choose another name in both commands. Set `POSTGRES_DB=oura_restored`
in `.env`, then recreate the services. The migration updates the schema and restores read-only access for both dashboards.
If you enabled [Home Assistant](home-assistant.md#update-change-the-password-or-restore), the archive
contains its view but excludes the login. Reapply the optional installation in the restored database.

```bash
docker compose up -d --build --wait grafana streamlit
make status
```

Check your nights in both dashboards. To return to the previous database, put the old `POSTGRES_DB` value back and
run the same command. If you created your own database roles, restore their grants separately.

* With a **routine backup** from `make backup`, [authorize Oura](setup.md#authorize-oura) again with
  `make oauth-setup`. The refresh token in an older `.env` has usually been used already.
* With an **[upgrade dump](operations.md#back-up-and-test-the-restore)**, the saved authorization can
  still work if you kept the same client secret and no importer has used the refresh token since the dump.
  If the token has rotated, authorize again.

Run `make up-full` only on the installation you intend to keep. The importer continues from the
date saved in the backup.

## Moving or upgrading is different

A backup taken while the importer runs is complete up to its start. Readings and tokens saved later are missing.
That is fine for a safety copy because the next import fetches recent days again.

For a move to another machine, stop the importer **before** the final backup and leave it stopped on the old one.
A refresh token works once, so two importers cannot share an authorization.

```bash
docker compose --profile ingestion stop --timeout 90 ingestion
make backup
```

For PostgreSQL 18 to 19, follow the [upgrade procedure](operations.md#upgrade-an-existing-installation).
It stops the importer, saves `.env` and keeps the previous cluster for a rollback.
