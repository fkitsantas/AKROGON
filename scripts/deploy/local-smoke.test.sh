#!/usr/bin/env bash
# Run with: bash scripts/deploy/local-smoke.test.sh
# The smoke test of local.sh (probe, check_site, smoke) against a fake curl: a chunk the edge shows late is retried and passes, a chunk that stays
# missing fails (so the deploy rolls back) and is reported with its status and cf-cache-status. No network, no deploy.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
for marker in '^probe() {' '^smoke || recover 1'; do
  grep -q "$marker" "$here/local.sh" || { echo "marker $marker not found in local.sh" >&2; exit 1; }
done
cat >"$dir/run.sh" <<'EOF'
set -uo pipefail
SHA=abc WEB_URL=https://x.test
sleep() { :; }
# CHUNK_404_TIMES: how many fetches of the chunk answer 404 before it answers 200 (-1: always).
curl() {
  local url="" dump=0
  for a in "$@"; do case "$a" in https://*) url="$a" ;; -D) dump=1 ;; esac; done
  case "$url" in
    */api/health) echo '{"ok":true,"version":"1.0.0","build":"abc"}' ;;
    */_next/static/c.js)
      n=$(($(cat "$STATE") + 1)); echo "$n" >"$STATE"
      if [ "$CHUNK_404_TIMES" -lt 0 ] || [ "$n" -le "$CHUNK_404_TIMES" ]; then printf 'HTTP/2 404\r\ncf-cache-status: MISS\r\n\r\nCODE:404'; else printf 'HTTP/2 200\r\n\r\nCODE:200'; fi ;;
    */) if [ "$dump" = 1 ]; then printf 'HTTP/2 200\r\n\r\nCODE:200'; elif [ "${EMPTY_PAGE:-0}" = 1 ]; then return 1; else echo '<script src="/_next/static/c.js"></script>'; fi ;;
    *) printf 'HTTP/2 200\r\n\r\nCODE:200' ;;
  esac
}
EOF
sed -n '/^probe() {/,/^smoke || recover 1/p' "$here/local.sh" | sed '$d' >>"$dir/run.sh"
echo 'smoke' >>"$dir/run.sh"

echo 0 >"$dir/n"
CHUNK_404_TIMES=3 STATE="$dir/n" bash "$dir/run.sh" 2>/dev/null || { echo "a chunk that appears after 3 tries must pass" >&2; exit 1; }
[ "$(cat "$dir/n")" = 4 ] || { echo "expected 4 fetches of the chunk, got $(cat "$dir/n")" >&2; exit 1; }

echo 0 >"$dir/n"
if err="$(CHUNK_404_TIMES=-1 STATE="$dir/n" bash "$dir/run.sh" 2>&1)"; then echo "a chunk that stays missing must fail" >&2; exit 1; fi
[ "$(cat "$dir/n")" = 10 ] || { echo "expected 10 tries, got $(cat "$dir/n")" >&2; exit 1; }
case "$err" in *"/_next/static/c.js, which is 404 (cf-cache-status: MISS)"*) ;; *) echo "failure not reported with status and cache status: $err" >&2; exit 1 ;; esac
echo 0 >"$dir/n"
if err="$(EMPTY_PAGE=1 CHUNK_404_TIMES=0 STATE="$dir/n" bash "$dir/run.sh" 2>&1)"; then echo "a page that comes back empty after the probe must fail" >&2; exit 1; fi
case "$err" in *"second fetch came back empty"*) ;; *) echo "empty page not reported: $err" >&2; exit 1 ;; esac
echo ok
