#!/usr/bin/env bash
# Run with: bash scripts/deploy/local-env.test.sh
# The env block of local.sh must leave the FTP account unexported: a password a parent
# shell exported, and one read from the env file, are both invisible to a child process (npm ci, the tests, the build).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
printf 'FTP_SERVER=s\nFTP_USERNAME=u\nFTP_PASSWORD=from-file\n' >"$dir/env"
chmod 600 "$dir/env"
# Without the end marker sed would run to the end of local.sh: npm ci, the build and the upload, with the fake account.
for marker in '^ENV_FILE=' '^# Not exported'; do
  grep -q "$marker" "$here/local.sh" || { echo "marker $marker not found in local.sh" >&2; exit 1; }
done
{
  echo 'fail() { echo "$*" >&2; exit 1; }'
  sed -n '/^ENV_FILE=/,/^# Not exported/p' "$here/local.sh"
  echo 'sh -c '"'"'echo "[${FTP_PASSWORD-}${FTP_SERVER-}${FTP_USERNAME-}]"'"'"
  echo '[ "$FTP_PASSWORD" = from-file ]'
} >"$dir/block.sh"
grep -q 'FTP_PASSWORD="$value"' "$dir/block.sh" || { echo "env block not found in local.sh" >&2; exit 1; }
seen="$(FTP_PASSWORD=from-parent FTP_SERVER=parent NAME=test AKROGON_DEPLOY_ENV="$dir/env" bash "$dir/block.sh")"
[ "$seen" = "[]" ] || { echo "a child saw the FTP account: $seen" >&2; exit 1; }
echo ok
