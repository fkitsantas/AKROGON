#!/usr/bin/env bash
# Regression tests for deploy.sh against a real FTP server in Docker (no cPanel needed).
# Covers the review finding: a connection drop between "move old away" and "move new in" must
# never leave production without an app after `recover` runs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
net="akrogon-deploytest-$$"
ftp="akrogon-ftp-$$"
runner="akrogon-deploytest-runner-$$"

cleanup() {
  status=$?
  # On failure, show what the FTP server saw (the CI-only failures need this to be diagnosed).
  if [ "$status" -ne 0 ]; then echo "--- FTP server log (last 60 lines) ---" >&2; docker logs --tail 60 "$ftp" >&2 2>&1 || true; fi
  docker rm -f "$runner" "$ftp" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create "$net" >/dev/null
# A wide passive-port range: the image's default is 11 ports, and the test's rapid (and 8-way
# parallel) transfers could run out of them on a busy CI runner, stalling a data connection.
docker run -d --name "$ftp" --network "$net" -e USERS="deploy|deploypass" -e ADDRESS="$ftp" \
  -e MIN_PORT=21000 -e MAX_PORT=21999 delfer/alpine-ftp-server >/dev/null
# Wait until the FTP server really accepts connections (a fixed sleep raced slow CI runners).
for _ in $(seq 1 30); do docker exec "$ftp" sh -c "nc -z 127.0.0.1 21" 2>/dev/null && break; sleep 1; done

# Each attempt is time-boxed (a normal run takes ~10 s; 10 s timeouts x 4 retries on a bad
# connection): a stall must fail fast, not eat CI minutes.
# SIGKILL, because the container's PID 1 ignores SIGTERM; cleanup removes the named container.
# `timeout` is GNU coreutils (CI runners); locally without it the run is simply unbounded.
bound() { if command -v timeout >/dev/null; then timeout -s KILL "$@"; else shift; "$@"; fi; }
# By IP: Docker's embedded DNS sometimes fails a lookup mid-run ("Name does not resolve").
ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$ftp")"
bound 150 docker run --rm --name "$runner" --network "$net" -v "$repo:/repo:ro" -e FTP_HOST="$ip" alpine:3 sh -c \
  "apk add -q --no-cache lftp bash >/dev/null && bash /repo/scripts/deploy/deploy.test.inner.sh"
