#!/usr/bin/env bash
# Save the dashboard database, then restore the archive into a disposable
# PostgreSQL and compare every row. See docs/backup.md.
set -euo pipefail
umask 077
export LC_ALL=C
cd "$(dirname "$0")/.."

fail() {
    echo "Backup stopped. $*" >&2
    exit 1
}

root=${BACKUP_DIR:-$HOME/oura-backups}
[[ $root == /* ]] || fail "BACKUP_DIR must be an absolute path."
# Health records must never end up in a commit.
parent=$root
while [[ ! -d $parent ]]; do parent=$(dirname "$parent"); done
parent=$(cd "$parent" && pwd -P)
while [[ -n $parent ]]; do
    [[ ! -e $parent/.git ]] || fail "$root is inside the Git repository $parent. Set BACKUP_DIR to a directory outside it."
    parent=${parent%/*}
done

# Compose loads the project settings itself. Its errors can quote .env, so they stay hidden.
database=$(docker compose ps -q postgres 2>/dev/null) \
    || fail "Docker Compose cannot read this project. Run docker compose ps to see why."
[[ -n $database ]] || fail "PostgreSQL is not running in this Compose project. Run docker compose up -d --wait postgres."
project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$database")
# The trial uses the exact image of the running database.
image=$(docker inspect -f '{{.Image}}' "$database")

created=$(date -u '+%Y-%m-%d %H:%M:%S UTC')
stamp=$(date -u +%Y%m%dT%H%M%SZ)
final=$root/oura-$stamp
work=
trial=
cleanup() {
    if [[ -n $trial ]] && ! docker rm -fv "$trial" >/dev/null 2>&1; then
        echo "The disposable copy may still exist. Remove it with docker rm -fv $trial" >&2
    fi
    [[ -z $work ]] || rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$root"
[[ ! -e $final ]] || fail "$final already exists."
mkdir -m 700 "$final.partial" || fail "Cannot create a new directory in $root."
work=$final.partial
[[ $(ls -ld "$work") == drwx------* ]] || fail "$root cannot keep files private. Choose another BACKUP_DIR."
log=$work/errors.log

# PostgreSQL errors can quote stored readings, so only a private log receives them.
fail_with_log() {
    [[ -s $log ]] || fail "$1"
    rm -f -- "$work"/{oura.dump,source,restored}
    mv "$work" "$final.failed"
    work=
    fail "$1 See $final.failed/errors.log. Keep it private, it can contain your readings."
}

# One line per table: name, rows, days, first day, last day, digest of all rows.
# The settings make both servers print the same text. Extension tables are not
# dumped. OAuth tokens are left out on purpose.
audit() {
    cat <<'SQL'
SET search_path = '';
SET TimeZone = 'UTC';
SET DateStyle = 'ISO, YMD';
SET bytea_output = 'hex';
SELECT format('SELECT %1$L, count(*), count(DISTINCT %2$s), min(%2$s), max(%2$s),
                      sum(hashtextextended(saved_row::text, 0)) FROM %1$s AS saved_row',
              c.oid::regclass, coalesce(history.day, 'NULL::date'))
FROM pg_class AS c
LEFT JOIN LATERAL (
    SELECT quote_ident(attname) || '::date' AS day FROM pg_attribute
    WHERE attrelid = c.oid AND attname IN ('day', 'start_day', 'timestamp')
      AND atttypid IN ('date'::regtype, 'timestamptz'::regtype)
    ORDER BY attname LIMIT 1
) AS history ON true
WHERE c.relkind = 'r' AND c.relnamespace::regnamespace::text !~ '^(pg_|information_schema$)'
  AND c.oid IS DISTINCT FROM to_regclass('public.oauth_token_state')
  AND NOT EXISTS (SELECT FROM pg_depend WHERE classid = 'pg_class'::regclass AND objid = c.oid AND deptype = 'e')
ORDER BY c.oid::regclass::text COLLATE "C"
\gexec
SQL
}

echo "Saving the database of the Compose project $project."
# The audit and pg_dump share one snapshot, so an import can keep running. An
# empty line separates the audit from the archive. The lock timeout avoids a
# deadlock with a schema migration waiting between the two sessions.
{
    cat <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '30s';
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
SQL
    audit
    cat <<'SQL'
\echo
\! pg_dump -Fc --snapshot="$SNAPSHOT" --lock-wait-timeout=30s --exclude-table-data=public.oauth_token_state -U "$POSTGRES_USER" -d "$POSTGRES_DB"
\if :SHELL_ERROR
DO $$ BEGIN RAISE EXCEPTION 'pg_dump failed'; END $$;
\endif
COMMIT;
SQL
} | docker exec -i "$database" sh -c 'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' 2>>"$log" | {
    while IFS= read -r line && [[ -n $line ]]; do printf '%s\n' "$line"; done > "$work/source"
    cat > "$work/oura.dump"
} || fail_with_log "The database could not be saved."
grep -Eq '^[^|]+\|[0-9]+\|[1-9]' "$work/source" \
    || fail "This database has no dated readings. Check that $project is the right Compose project."

echo "Restoring the archive into a disposable PostgreSQL without network access."
# Use the returned container ID for all operations, including cleanup. A name
# collision must leave the existing container alone.
trial=$(docker run -d --name "oura-restore-check-$stamp-$$" --network none --pull never \
    -e POSTGRES_HOST_AUTH_METHOD=trust "$image" -c fsync=off 2>>"$log") \
    || fail_with_log "The disposable PostgreSQL could not start."
[[ -n $trial ]] || fail "Docker did not return an ID for the disposable PostgreSQL."
# The image first starts a temporary server without TCP. Wait for the final one.
tries=0
until docker exec "$trial" pg_isready -q -h 127.0.0.1 2>/dev/null; do
    if (( ++tries > 120 )); then
        docker logs "$trial" >>"$log" 2>&1 || true
        fail_with_log "The disposable PostgreSQL did not become ready."
    fi
    sleep 1
done
{
    docker exec "$trial" createdb -U postgres -T template0 restore_check \
        && docker exec -i "$trial" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d restore_check < "$work/oura.dump" \
        && audit | docker exec -i "$trial" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d restore_check > "$work/restored"
} 2>>"$log" || fail_with_log "The archive could not be restored."
different=$(sort "$work/source" "$work/restored" | uniq -u | cut -d '|' -f 1 | uniq | tr '\n' ' ')
[[ -z $different ]] || fail "The restored copy differs from the database in these tables: $different"

version=$(docker exec "$trial" psql -XAt -U postgres -c 'SHOW server_version')
checksum=$(docker exec -i "$trial" sha256sum < "$work/oura.dump" | cut -d ' ' -f 1)
tables=$(( $(wc -l < "$work/source") ))
row() { printf '%-28s %9s %6s  %-10s  %-10s\n' "$@"; }
{
    echo "Oura Dashboard database backup"
    echo
    echo "Result      Verified. A trial restore returned the same rows in all $tables tables."
    echo "Created     $created"
    echo "Project     $project"
    echo "PostgreSQL  $version"
    echo "Archive     oura.dump, $(( $(wc -c < "$work/oura.dump") )) bytes"
    echo "SHA-256     $checksum"
    echo
    row Table Rows Days First Last
    while IFS='|' read -r table rows days first last _; do
        row "${table#public.}" "$rows" "${first:+$days}" "$first" "$last"
    done < "$work/source"
    echo
    echo "Check that the sleep dates match your history. Timestamps are counted as UTC days."
    echo "Not included: .env, Oura OAuth tokens, database roles and passwords, Grafana's own settings."
    echo "This directory describes your health. Keep it private. To restore, follow docs/backup.md."
} > "$work/report.txt"
rm -f -- "$work"/{source,restored,errors.log}
# Inherited access rules can widen the umask and would follow a copied file.
chmod 600 "$work"/{oura.dump,report.txt}
[[ ! -e $final ]] || fail "$final already exists."
mv "$work" "$final"
work=

echo "Backup verified. A trial restore returned the same rows in all $tables tables."
echo "Archive  $final/oura.dump"
echo "Report   $final/report.txt"
echo "Keep both private. They hold your health history. Save .env separately, it is not included."
