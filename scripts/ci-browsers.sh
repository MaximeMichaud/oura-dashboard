#!/usr/bin/env bash
# GitHub's ephemeral runners only. Use the browser builds that match package-lock.json.
set -euo pipefail

image=oura-browser-tests
case "$1" in
  prepare)
    npm ci --prefix scripts
    version=$(node -p 'require("./scripts/node_modules/playwright/package.json").version')
    docker build -t "$image" --build-arg "BASE_IMAGE=mcr.microsoft.com/playwright:v${version}-noble" - <<'DOCKERFILE'
ARG BASE_IMAGE=scratch
FROM ${BASE_IMAGE}
# The Azure mirror can stall for most of the job. Only this test image changes.
RUN sed -i 's|://azure.archive.ubuntu.com/|://archive.ubuntu.com/|g' /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3 zip 7zip libarchive-tools poppler-utils \
    && rm -rf /var/lib/apt/lists/* \
    && for tool in python3 zip 7z bsdtar pdftotext; do command -v "$tool" || exit 1; done
WORKDIR /repo
ENTRYPOINT ["node"]
DOCKERFILE
    exit 0
    ;;
  offline) network=none ;;
  stack) network=host ;;
  *) exit 2 ;;
esac
shift

# Only stack tests need the services bound to the runner's loopback. Exclude
# .git, .env and the rest of the runner's temporary directory from both jobs.
output="$RUNNER_TEMP/oura-browser"
mkdir -p "$output"
docker run --rm --init --network "$network" --shm-size 1g --user "$(id -u):$(id -g)" \
  -e CI=true -e HOME=/tmp -e "TMPDIR=${BROWSER_TMPDIR:-/output}" \
  -e YEAR_VIEWER_BROWSERS -e YEAR_ARCHIVE_BROWSERS -e STREAMLIT_URL -e STREAMLIT_SEEDED_URL \
  -v "$output:/output" -v "$PWD/oura:/repo/oura:ro" -v "$PWD/scripts:/repo/scripts:ro" -v "$PWD/LICENSE:/repo/LICENSE:ro" \
  -v "$PWD/CONTRIBUTING.md:/repo/CONTRIBUTING.md:ro" -v "$PWD/README.md:/repo/README.md:ro" \
  -v "$PWD/streamlit:/repo/streamlit:ro" -v "$PWD/web:/repo/web:ro" -v "$PWD/docs:/repo/docs:ro" \
  "$image" "$@"
