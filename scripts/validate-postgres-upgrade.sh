#!/usr/bin/env bash
# Exercise the same offline upgrade command as an existing installation.
set -euo pipefail
cd "$(dirname "$0")/.."
unset COMPOSE_PROFILES COMPOSE_ENV_FILES
export COMPOSE_DISABLE_ENV_FILE=1 COMPOSE_FILE=docker-compose.yaml
export COMPOSE_PROJECT_NAME="oura-upgrade-test-$$-$RANDOM"
export POSTGRES_USER=ring_owner POSTGRES_DB=ring_history POSTGRES_PORT=0
export POSTGRES_PASSWORD=oura GRAFANA_DB_PASSWORD=oura_grafana

cleanup() {
    docker compose --profile upgrade down --volumes --rmi local
}
trap cleanup EXIT

start_previous() {
    COMPOSE_FILE="$COMPOSE_FILE:postgres/compose.pg18.yaml" docker compose up -d --wait --wait-timeout 120 postgres
}
sql() {
    docker compose exec -T postgres psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"
}
expect_refusal() {
    local log
    if log=$(make upgrade-postgres 2>&1) || ! grep -Fq "$1" <<<"$log"; then
        echo "$log" >&2
        echo "Expected upgrade to stop with '$1'" >&2
        exit 1
    fi
    echo "Confirmed refusal: $1"
}

start_previous
[[ $(sql -c 'SHOW server_version_num') == 18???? ]]
sql < postgres/ci-seed.sql
# Recreate the earlier view definition and a user object blocking its replacement.
sql <<'SQL'
DROP MATERIALIZED VIEW sleep_primary;
ALTER TABLE sleep DROP COLUMN sleep_phase_30_sec;
ALTER TABLE daily_cardiovascular_age DROP COLUMN pulse_wave_velocity;
ALTER TABLE daily_cardiovascular_age DROP COLUMN algorithm_version;
ALTER TABLE daily_activity DROP COLUMN class_5_min, DROP COLUMN activity_start;
CREATE MATERIALIZED VIEW sleep_primary AS
    SELECT DISTINCT ON (day) * FROM sleep WHERE type = 'long_sleep' ORDER BY day, total_sleep DESC;
GRANT SELECT ON sleep_primary TO oura_grafana;
CREATE VIEW personal_report AS SELECT day FROM sleep_primary;
INSERT INTO sync_history (endpoint, status, record_count) VALUES ('sleep', 'success', 90);
CREATE EXTENSION IF NOT EXISTS amcheck;
INSERT INTO oauth_token_state (provider, encrypted_payload)
VALUES ('fixture', pgp_sym_encrypt('synthetic rotated state', 'fixture', 'cipher-algo=aes256'));
SQL
totals="SELECT count(*), sum(total_sleep), (SELECT count(*) FROM sync_log),
               (SELECT count(*) FROM sync_history WHERE record_count = 90),
               (SELECT count(*) FROM oauth_token_state WHERE provider = 'fixture'
                AND pgp_sym_decrypt(encrypted_payload, 'fixture') = 'synthetic rotated state')
        FROM sleep_primary"
before=$(sql -c "$totals")
# Nights vary in length. Check the old view against the underlying sleep stages
# before using its exact totals to verify both the upgrade and the rollback.
stage_seconds=$(sql -c "SELECT sum(light_sleep + deep_sleep + rem_sleep) FROM sleep WHERE type = 'long_sleep'")
if [[ ! $stage_seconds =~ ^[1-9][0-9]*$ || $before != "90|$stage_seconds|19|1|1" ]]; then
    echo "Unexpected test data before upgrade. Expected 90|$stage_seconds|19|1|1, got $before" >&2
    exit 1
fi
expect_refusal 'Stop the stack first'
docker compose stop postgres
expect_refusal 'personal_report'
start_previous
[[ $(sql -c 'SELECT count(*) FROM personal_report') == 90 ]]
[[ $(sql -c "$totals") == "$before" ]]
sql -c 'DROP VIEW personal_report'
docker compose stop postgres

make upgrade-postgres
expect_refusal 'Refusing to overwrite'
docker compose up -d --wait --wait-timeout 120 postgres
make migrate
[[ $(sql -c 'SHOW server_version_num') == 19???? ]]
[[ $(sql -c "$totals") == "$before" ]]
docker compose exec -T postgres pg_amcheck --heapallindexed -U "$POSTGRES_USER" -d "$POSTGRES_DB"
[[ $(sql -c 'SELECT count(sleep_phase_30_sec) FROM sleep') == 0 ]]
[[ $(sql -c 'SELECT count(pulse_wave_velocity) FROM daily_cardiovascular_age') == 0 ]]
[[ $(sql -c 'SELECT count(algorithm_version) FROM daily_cardiovascular_age') == 0 ]]
[[ $(sql -c 'SELECT count(class_5_min), count(activity_start) FROM daily_activity') == "0|0" ]]
[[ $(sql -c "SELECT has_table_privilege('oura_grafana','sleep_primary','SELECT'),
                    has_table_privilege('oura_grafana','oauth_token_state','SELECT')") == 't|f' ]]
sql -c 'REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary'
# Exercise sequence ownership and prove new writes cannot alter the rollback copy.
[[ $(sql -c "INSERT INTO sync_history (endpoint, status, record_count) VALUES ('sleep', 'success', 90) RETURNING id") == 2 ]]
docker compose stop postgres
start_previous
[[ $(sql -c 'SHOW server_version_num') == 18???? ]]
[[ $(sql -c "$totals") == "$before" ]]
echo 'PostgreSQL 18 to 19 upgrade and rollback passed.'
