#!/usr/bin/env bash
# Offline, one-time upgrade for the official Alpine images and their standard layout.
set -euo pipefail
umask 077

fail() {
    echo "PostgreSQL upgrade stopped. $*" >&2
    exit 1
}

[[ ${1:-} == upgrade ]] || fail "Use make upgrade-postgres after stopping the stack."
root=/var/lib/postgresql
old=$root/18/docker
target=$root/19/docker
[[ $PG_MAJOR == 19 && $PGDATA == "$target" ]] || fail "Expected the PostgreSQL 19 image and its default PGDATA."
[[ -f "$old/PG_VERSION" && $(< "$old/PG_VERSION") == 18 ]] || fail "No PostgreSQL 18 cluster at $old. Check the project and volume."
[[ ! -e "$old/postmaster.pid" ]] || fail "PostgreSQL 18 may be running. Stop it cleanly first."
[[ ! -L "$root/19" && ! -L "$target" ]] || fail "The destination cannot be a symbolic link."
if [[ -e "$target" ]]; then
    [[ -d "$target" && -z $(ls -A "$target") ]] || fail "Refusing to overwrite $target. An existing 19 cluster uses make migrate."
fi

# Bind mounts and a previous failed start of the official image can leave a root-owned parent.
if (( EUID == 0 )); then
    mkdir -p "$root/19"
    chown postgres:postgres "$root/19"
    exec gosu postgres bash "$0" upgrade
fi

exec 9<"$old"
flock -n 9 || fail "Another upgrade is in progress."
[[ -z $(ls -A "$old/pg_tblspc") && ! -L "$old/pg_wal" ]] || fail "External tablespaces or WAL require a manual upgrade."
control=$(LC_ALL=C /opt/pg18/bin/pg_controldata "$old")
grep -Eq '^Database cluster state: +shut down$' <<<"$control" || fail "Start PostgreSQL 18 and shut it down cleanly before retrying."
checksums=()
if grep -Eq '^Data page checksum version: +0$' <<<"$control"; then
    checksums=(--no-data-checksums)
fi

# Only publish a complete cluster. Interrupted copies never become PGDATA.
work=$(mktemp -d "$root/19/.upgrade.XXXXXXXX")
new=$work/data
cleanup() {
    if [[ -f "$new/postmaster.pid" ]]; then
        pg_ctl -D "$new" -m fast -w stop || return 1
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cd "$work"
initdb -D "$new" -U "$POSTGRES_USER" --auth-local=trust --auth-host=scram-sha-256 "${checksums[@]}"

pg_upgrade --copy -U "$POSTGRES_USER" -b /opt/pg18/bin -B /usr/local/bin \
    -d "$old" -D "$new" --socketdir="$work"

# Preserve the cluster's access rules and settings. Validate them on the copy.
cp "$old"/{pg_hba.conf,pg_ident.conf,postgresql.conf,postgresql.auto.conf} "$new/"
[[ $(postgres -D "$new" -C data_directory) == "$new" ]] || fail "The configuration redirects the data directory."
pg_ctl -D "$new" -o "-c listen_addresses='' -k $work" -w start
export PGHOST="$work" PGUSER="$POSTGRES_USER" PGDATABASE="$POSTGRES_DB"

# pg_upgrade can emit SQL for extension updates and required index rebuilds.
for script in "$work"/*.sql; do
    [[ -f "$script" ]] || continue
    psql -X -v ON_ERROR_STOP=1 -d postgres -f "$script"
done
psql -Xq -v ON_ERROR_STOP=1 -c 'SELECT 1 FROM public.sync_log LIMIT 0' -f /upgrade/init.sql
vacuumdb --quiet --all --analyze-in-stages --missing-stats-only
vacuumdb --quiet --all --analyze-only
pg_ctl -D "$new" -m fast -w stop

# A refused first start of the 19 image can leave an empty directory.
if [[ -d "$target" ]]; then
    rmdir "$target" || fail "The destination is no longer empty."
fi
mv -T "$new" "$target"
echo "PostgreSQL 19 is ready. PostgreSQL 18 remains at $old. Start the dashboards and verify the data before enabling ingestion."
