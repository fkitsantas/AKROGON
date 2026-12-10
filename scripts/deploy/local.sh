#!/usr/bin/env bash
# Deploy the lodge software to a cPanel site from a maintainer's computer. Guide: docs/deploy-over-ftps.md
#
#   1. checks: on Development, nothing uncommitted, pushed to origin
#   2. type check, release build and tests
#   3. upload (deploy.sh: A/B slot swap), restart and smoke test;
#      on any failure the previous version goes back live
#
# Usage: scripts/deploy/local.sh <name> <https://site> [--full-upload | --config <file>]
#   --config uploads only the configuration file and restarts the app.
#
# The FTP account is never in the repository. It comes from ~/.config/<name>/deploy.env (mode 600) with lines
# FTP_SERVER=, FTP_USERNAME= and FTP_PASSWORD=, read as plain text and never run as a script.
# Needs lftp (brew install lftp).
# Run it from the maintainer's computer to deploy to the owner's own cPanel sites. The release it uploads holds no config.json (the build refuses one); only --config sends a configuration file, and only that file. The FTP password is not printed.
# -E: the ERR traps below also catch a failure inside a function (run_deploy), not only at top level.
set -Eeuo pipefail

cd "$(git rev-parse --show-toplevel)"
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
NAME="${1:-}" WEB_URL="${2:-}" FULL=0 CONFIG=""
[[ "$NAME" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ && "$WEB_URL" =~ ^https://[a-z0-9.-]+$ ]] || fail "Usage: scripts/deploy/local.sh <name> <https://site> [--full-upload | --config <file>]"
[ "$NAME" != akrogon ] && [[ ! "$WEB_URL" =~ ^https://(www\.)?akrogon\.org$ ]] || fail "akrogon.org is for the project's own website, not the lodge software: it is deployed from its own repository (fkitsantas/akrogon.org)."
shift 2
while [ $# -gt 0 ]; do
  case "$1" in
    --full-upload) FULL=1 ;;
    --config) CONFIG="${2:?file}"; [ -f "$CONFIG" ] || fail "$CONFIG does not exist."; shift ;;
    *) fail "unknown option: $1" ;;
  esac
  shift
done


ENV_FILE="${AKROGON_DEPLOY_ENV:-$HOME/.config/$NAME/deploy.env}"
unset FTP_SERVER FTP_USERNAME FTP_PASSWORD # a parent shell may have exported them; plain assignments would keep that export flag
FTP_SERVER="" FTP_USERNAME="" FTP_PASSWORD=""
if [ -f "$ENV_FILE" ]; then
  # Only its owner may read it: a password others can read is refused, not used.
  case "$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE")" in *[1-7][0-7] | *[0-7][1-7]) fail "$ENV_FILE is readable by others: chmod 600 it." ;; esac
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in '#'* | '') continue ;; esac
    key="${line%%=*}" value="${line#*=}"
    # Surrounding quotes, if any, aren't part of the value.
    case "$value" in \"*\") value="${value:1:${#value}-2}" ;; \'*\') value="${value:1:${#value}-2}" ;; esac
    case "$key" in FTP_SERVER) FTP_SERVER="$value" ;; FTP_USERNAME) FTP_USERNAME="$value" ;; FTP_PASSWORD) FTP_PASSWORD="$value" ;; esac
  done <"$ENV_FILE"
fi
[ -n "$FTP_SERVER" ] && [ -n "$FTP_USERNAME" ] && [ -n "$FTP_PASSWORD" ] || fail "FTP_SERVER, FTP_USERNAME and FTP_PASSWORD must be in $ENV_FILE."
# Not exported: npm ci, the tests and the build (and their install scripts) must not inherit them; only the upload step gets them.
export DEPLOY_STATE="$(mktemp "${TMPDIR:-/tmp}/akrogon-deploy-state.XXXXXX")" DEPLOY_FULL="$FULL"
command -v lftp >/dev/null 2>&1 || fail "Needs lftp (brew install lftp)."
run_deploy() { FTP_SERVER="$FTP_SERVER" FTP_USERNAME="$FTP_USERNAME" FTP_PASSWORD="$FTP_PASSWORD" bash scripts/deploy/deploy.sh "$@"; }

if [ -n "$CONFIG" ]; then
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$CONFIG" 2>/dev/null || fail "$CONFIG is not valid JSON."
  run_deploy check-private "$WEB_URL"
  run_deploy config "$CONFIG"
  echo "Configuration uploaded to $WEB_URL and the app restarted."
  exit 0
fi

step "1/3 Checks"
[ "$(git branch --show-current)" = "Development" ] || fail "Deploy from Development."
[ -z "$(git status --porcelain)" ] || fail "Commit everything first: only committed code is deployed."
git fetch -q origin
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/Development)" ] || fail "Push Development first, so what's live is what's on GitHub."
SHA="$(git rev-parse HEAD)"
echo "Deploying $SHA"

step "2/3 Type check, release build and tests"
# The commit is baked in: the smoke test checks that it is what's live.
export BUILD_SHA="$SHA"
npm ci --ignore-scripts
npm run typecheck
npm run release
npm test
[ -n "${TEST_DATABASES:-}" ] || echo "Note: the database tests were skipped (TEST_DATABASES is not set)."

step "3/3 Upload, restart, smoke test"
recover() {
  # Once only: a failure inside the recovery itself must not start another one.
  trap - ERR INT TERM
  echo "Deploy failed: recovering (the previous version goes back live)." >&2
  SMOKE_FAILED="${1:-0}" run_deploy recover || true
  exit 1
}
trap 'recover 0' ERR INT TERM
run_deploy check-private "$WEB_URL"
# Browser tabs opened before this deploy still ask for the previous builds' chunks, stylesheets and
# fonts, which the slot swap would remove. Their files ride along in the upload (keep-static.mjs).
# A fresh cache is seeded once from what is live now.
STATIC_CACHE=".deploy-cache/$NAME/static"
if [ "$(node scripts/deploy/keep-static.mjs count "$STATIC_CACHE")" = "0" ]; then
  echo "Seeding the kept-static cache from the live site (once)."
  rm -rf "$STATIC_CACHE/seed.tmp"
  run_deploy fetch-static "$STATIC_CACHE/seed.tmp"
  if [ -n "$(ls -A "$STATIC_CACHE/seed.tmp" 2>/dev/null)" ]; then
    node scripts/deploy/keep-static.mjs import "$STATIC_CACHE" "$STATIC_CACHE/seed.tmp" "live-before-${SHA:0:12}"
  fi
  rm -rf "$STATIC_CACHE/seed.tmp"
fi
# Edits made during npm ci, the build or the tests would ship under the old $SHA: the tree must still be what was checked.
[ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$SHA" ] || fail "The tree changed since the checks (uncommitted edits or a new commit): nothing was uploaded. Commit and push, then deploy again."
node scripts/deploy/keep-static.mjs merge dist/slot "$STATIC_CACHE" "$SHA"
run_deploy web dist/slot
trap - ERR
trap 'recover 1' INT TERM # the new release is live but unproven

# Sets `code` and `cf` (the CDN's cache status, empty when absent) for one URL, so a failure says what the edge answered.
probe() {
  local h
  h="$(curl -s -o /dev/null -D - -w 'CODE:%{http_code}' --max-time "$2" "$1" || true)"
  code="${h##*CODE:}"
  code="${code:-000}"
  cf="$(printf '%s' "$h" | tr -d '\r' | sed -n 's/^[Cc][Ff]-[Cc]ache-[Ss]tatus: *//p' | head -1)"
}
# One pass over the pages and what they name; prints every failing URL with its status and cf-cache-status, returns 1 if any failed.
check_site() {
  local path page asset bad=0
  for path in /; do
    probe "$WEB_URL$path" 10
    [ "$code" = "200" ] || { echo "$WEB_URL$path is $code (cf-cache-status: ${cf:-none})" >&2; bad=1; }
  done
  # A page can answer 200 while pointing at another build's chunks (a stale copy inside Next), so
  # the site shows unstyled: every stylesheet and script each page names must load too.
  page="$(curl -sS --max-time 10 "$WEB_URL/" || true)"
  # An empty page names no assets, so without this the pass below would find nothing wrong.
  [ -n "$page" ] || { echo "$WEB_URL/ answered 200 but its second fetch came back empty" >&2; return 1; }
  for asset in $(printf '%s' "$page" | grep -oE '/_next/static/[^"'"'"' )\\]+\.(css|js)' | sort -u); do
    probe "$WEB_URL$asset" 10
    [ "$code" = "200" ] || { echo "$WEB_URL/ names $asset, which is $code (cf-cache-status: ${cf:-none})" >&2; bad=1; }
  done
  return "$bad"
}
smoke() {
  local url body v try
  for url in "$WEB_URL/api/health"; do
    for _ in $(seq 1 30); do
      body="$(curl -sS --max-time 10 "$url" || true)"
      v="$(printf '%s' "$body" | sed -n 's/.*"build":"\([^"]*\)".*/\1/p')"
      if [ "$v" = "$SHA" ] && printf '%s' "$body" | grep -q '"ok":true'; then echo "$url is live on $SHA"; continue 2; fi
      sleep 3
    done
    echo "$url is not healthy on $SHA. Last response: $body" >&2
    return 1
  done
  # The edge may still hold the old page or a 404 for a moment after the swap, so the page is fetched afresh each round; a chunk that stays missing fails the deploy.
  for try in $(seq 1 10); do
    check_site && return 0
    [ "$try" = 10 ] || sleep 3
  done
  return 1
}
smoke || recover 1
trap - INT TERM
# Only a release that went live is cached (and the ones beyond the grace set are dropped).
node scripts/deploy/keep-static.mjs commit "$STATIC_CACHE" "$SHA"

echo "Done: $SHA is live at $WEB_URL."
