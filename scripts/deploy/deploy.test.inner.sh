#!/usr/bin/env bash
# Runs inside the test container. Builds fake artifacts per version and drives deploy.sh.
# Started only by deploy.test.sh, with the repository mounted at /repo; do not run it on your own computer. The FTP account is the test server's throwaway one, over plain FTP.
set -euo pipefail
export FTP_SERVER="$FTP_HOST" FTP_USERNAME=deploy FTP_PASSWORD=deploypass DEPLOY_FTP_INSECURE=1
export DEPLOY_STATE=/tmp/deploy-state
# Bounded timeouts with a few retries: a stalled or refused connection (the test FTP server has
# them on busy CI runners) is retried within seconds, and nothing waits for minutes (CI once
# hung for 28 minutes). One transient error used to fail the whole run (max-retries 1).
export DEPLOY_NET_TIMEOUT=10 DEPLOY_NET_RETRIES=4
D=/repo/scripts/deploy/deploy.sh
pass=0

remote() { lftp -c "set ftp:ssl-allow false; set cmd:fail-exit true; set net:timeout 10; set net:max-retries 1; open -u deploy,deploypass ftp://$FTP_HOST; $1" 2>/dev/null; }
# The server's name and login must work from this container before anything runs (a fresh Docker
# network can take a moment to resolve names: "Name does not resolve").
for _ in $(seq 1 30); do remote "ls" >/dev/null && break; sleep 1; done
expect() { # expect <description> <actual> <expected>
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); echo "  ok  $1"; else echo "  FAIL $1: expected '$3', got '$2'"; exit 1; fi
}
artifacts() { # artifacts <version>
  rm -rf /tmp/art && mkdir -p /tmp/art/web
  echo "web-$1" > /tmp/art/web/app.cjs
  # Most of a real build is the same from one release to the next; some files come and go.
  mkdir -p "/tmp/art/web/node_modules/lib dir" && echo "same in every release" > "/tmp/art/web/node_modules/lib dir/index.js"
  echo "only in $1" > "/tmp/art/web/chunk-$1.js"
}
deploy() { # deploy <version> [fault]
  artifacts "$1"
  AKROGON_DEPLOY_FAULT="${2:-}" bash $D web /tmp/art/web
}
show() { echo "    web/: $(remote 'cls -1 web/' | tr '\n' ' ')  ACTIVE=$(remote 'cat web/ACTIVE' 2>/dev/null)"; }

echo "1. first deploy into an empty account"
deploy v1
expect "web is v1" "$(remote 'cat web/current/app.cjs')" "web-v1"
expect "restart.txt touched for web" "$(remote 'cls -1 web/current/tmp/restart.txt' | tr -d '[:space:]')" "web/current/tmp/restart.txt"

echo "2. normal second deploy"
deploy v2
expect "web is v2" "$(remote 'cat web/current/app.cjs')" "web-v2"

echo "3b. web: connection drops after web/current was moved away (review finding)"
artifacts v3
# deploy.sh has no point between the moves any more; stage the interrupted state by hand.
live="$(remote 'cat web/ACTIVE' | tr -d '[:space:]')"
printf 'active=%s\ntarget=%s\n' "$live" "$([ "$live" = a ] && echo b || echo a)" > "$DEPLOY_STATE"
remote "mv web/current web/slot-$live" >/dev/null
expect "web/current is really missing before recover" "$(remote 'cls -d web/current' >/dev/null 2>&1 && echo present || echo missing)" "missing"
show
bash $D recover
show
expect "web restored to v2" "$(remote 'cat web/current/app.cjs')" "web-v2"

echo "4. deploy succeeds but the smoke test fails -> swap back"
show
deploy v4
show
expect "v4 is live before rollback" "$(remote 'cat web/current/app.cjs')" "web-v4"
SMOKE_FAILED=1 bash $D recover
expect "web rolled back to v2" "$(remote 'cat web/current/app.cjs')" "web-v2"

show
echo "5. the next deploy after a rollback works normally"
deploy v5
expect "web is v5" "$(remote 'cat web/current/app.cjs')" "web-v5"

echo "6. later deploys upload only what differs from the idle slot, and remove what's gone"
# The idle slot updated itself from inside the app while it was live.
active="$(remote 'cat web/ACTIVE' | tr -d '[:space:]')"; idle=$([ "$active" = a ] && echo b || echo a)
echo 9.9.9 > /tmp/current.txt
remote "put /tmp/current.txt -o web/slot-$idle/current.txt; put /tmp/current.txt -o web/slot-$idle/update.json; mkdir -p web/slot-$idle/releases/9.9.9"
artifacts v6
bash $D web /tmp/art/web 2> /tmp/web.log
cat /tmp/web.log
expect "only the two changed files uploaded, one removed" "$(grep -o 'web: [0-9]* changed, [0-9]* removed' /tmp/web.log)" "web: 2 changed, 1 removed"
expect "a version the app installed itself is no longer used" "$(remote 'cls -1 web/current/' | grep -cE 'current.txt|update.json' | tr -d ' ')" "0"
expect "web is v6" "$(remote 'cat web/current/app.cjs')" "web-v6"
expect "the new chunk is there" "$(remote 'cat web/current/chunk-v6.js')" "only in v6"
expect "unchanged files are still there" "$(remote 'cat "web/current/node_modules/lib dir/index.js"')" "same in every release"
expect "chunks of other releases are gone" "$(remote 'cls -1 web/current/' | grep -c 'chunk-' | tr -d ' ')" "1"

echo "7. an upload interrupted before the manifest is written: nothing goes live, the next run uploads everything"
artifacts v7
if AKROGON_DEPLOY_FAULT=web_before_manifest bash $D web /tmp/art/web; then echo "  FAIL deploy should have failed"; exit 1; fi
bash $D recover
expect "v6 is still live" "$(remote 'cat web/current/app.cjs')" "web-v6"
artifacts v8
bash $D web /tmp/art/web 2> /tmp/web.log
expect "full upload after the interruption" "$(grep -c 'web: full upload' /tmp/web.log | tr -d ' ')" "1"
expect "web is v8" "$(remote 'cat web/current/app.cjs')" "web-v8"
expect "no chunk of the interrupted release" "$(remote 'cls -1 web/current/' | grep -c 'chunk-v7' | tr -d ' ')" "0"

echo "7b. a manifest that doesn't match its completion marker isn't trusted"
active="$(remote 'cat web/ACTIVE' | tr -d '[:space:]')"; idle=$([ "$active" = a ] && echo b || echo a)
echo "0000000000000000000000000000000000000000000000000000000000000000  ./app.cjs" > /tmp/bad.manifest
remote "put /tmp/bad.manifest -o web/slot-$idle/deploy-manifest.txt"
artifacts v8b
bash $D web /tmp/art/web 2> /tmp/web.log
expect "full upload when the manifest was tampered with" "$(grep -c 'web: full upload' /tmp/web.log | tr -d ' ')" "1"
expect "web is v8b" "$(remote 'cat web/current/app.cjs')" "web-v8b"

echo "8. DEPLOY_FULL=1 uploads everything"
artifacts v9
DEPLOY_FULL=1 bash $D web /tmp/art/web 2> /tmp/web.log
expect "full upload on request" "$(grep -c 'web: full upload' /tmp/web.log | tr -d ' ')" "1"
expect "web is v9" "$(remote 'cat web/current/app.cjs')" "web-v9"

echo "9. Next's runtime page and fetch caches never survive into a release"
# Next writes the pages it serves (and fetch results) inside the slot at run time; they're in no
# manifest, so a slot used again would serve an old build's HTML pointing at chunks that are gone.
active="$(remote 'cat web/ACTIVE' | tr -d '[:space:]')"; idle=$([ "$active" = a ] && echo b || echo a)
echo "old page" > /tmp/stale.html
remote "mkdir -p web/slot-$idle/.next/server/route-cache; put /tmp/stale.html -o web/slot-$idle/.next/server/route-cache/index.html; mkdir -p web/slot-$idle/.next/cache/fetch-cache; put /tmp/stale.html -o web/slot-$idle/.next/cache/fetch-cache/abc"
artifacts v10
bash $D web /tmp/art/web
expect "web is v10" "$(remote 'cat web/current/app.cjs')" "web-v10"
expect "no route cache from an earlier build" "$(remote 'cls -1 web/current/.next/server/' 2>/dev/null | grep -c route-cache | tr -d ' ')" "0"
expect "no fetch cache from an earlier build" "$(remote 'cls -1 web/current/.next/' 2>/dev/null | grep -c '/cache' | tr -d ' ')" "0"

echo "10. a tampered ACTIVE file is refused, and the live site is untouched"
echo 'a; rm -rf web/current' > /tmp/bad.active
remote "put /tmp/bad.active -o web/ACTIVE"
artifacts v11
if bash $D web /tmp/art/web; then echo "  FAIL deploy should have refused"; exit 1; fi
expect "web is still v10" "$(remote 'cat web/current/app.cjs')" "web-v10"

echo "11. the configuration is uploaded privately and survives a deploy"
echo a > /tmp/active && remote "put /tmp/active -o web/ACTIVE"
echo '{"secret":"x"}' > /tmp/config.json
bash $D config /tmp/config.json
bash $D config /tmp/config.json # again, over the existing file
expect "config is there" "$(remote 'cat shared/config.json')" '{"secret":"x"}'
expect "the folder is private" "$(remote 'cls -l' | grep 'shared' | cut -c1-10)" "drwx------"
expect "the file is private" "$(remote 'cls -l shared/config.json' | cut -c1-10)" "-rw-------"
deploy v12
expect "web is v12" "$(remote 'cat web/current/app.cjs')" "web-v12"
expect "config survives the swap" "$(remote 'cat shared/config.json')" '{"secret":"x"}'

echo "12. akrogon.org: a version appears whole and is never replaced, a feed is renamed into place"
mkdir -p /tmp/rel && echo zip > /tmp/rel/akrogon-1.0.0.zip && echo hash > /tmp/rel/akrogon-1.0.0.zip.sha256 && echo src > /tmp/rel/akrogon-1.0.0-source.zip
expect "nothing is published" "$(bash $D release-list)" ""
bash $D release-version 1.0.0 /tmp/rel/akrogon-1.0.0.zip /tmp/rel/akrogon-1.0.0.zip.sha256 /tmp/rel/akrogon-1.0.0-source.zip
expect "the zip is there" "$(remote 'cat releases/download/v1.0.0/akrogon-1.0.0.zip')" "zip"
expect "no unfinished folder is left" "$(remote 'cls -1 releases/download' | tr -d '[:space:]')" "releases/download/v1.0.0/"
expect "the listing names it" "$(bash $D release-list | tr -d '[:space:]')" "releases/download/v1.0.0/"
echo changed > /tmp/rel/akrogon-1.0.0.zip
if bash $D release-version 1.0.0 /tmp/rel/akrogon-1.0.0.zip /tmp/rel/akrogon-1.0.0.zip.sha256 /tmp/rel/akrogon-1.0.0-source.zip 2>/dev/null; then echo "  FAIL: a published version was replaced"; exit 1; fi
expect "the published zip is unchanged" "$(remote 'cat releases/download/v1.0.0/akrogon-1.0.0.zip')" "zip"
echo "12b. an upload interrupted before the rename publishes nothing, and the repeat replaces the leftover folder"
for e in zip zip.sha256 -source.zip; do case $e in -*) n=akrogon-2.0.0$e ;; *) n=akrogon-2.0.0.$e ;; esac; echo "two $e" > /tmp/rel/$n; done
set +e; AKROGON_DEPLOY_FAULT=release_before_rename bash $D release-version 2.0.0 /tmp/rel/akrogon-2.0.0.zip /tmp/rel/akrogon-2.0.0.zip.sha256 /tmp/rel/akrogon-2.0.0-source.zip 2>/dev/null; code=$?; set -e
expect "the interrupted run stopped" "$code" "42"
expect "nothing is published as v2.0.0" "$(bash $D release-list | tr -d '[:space:]')" "releases/download/incoming-2.0.0/releases/download/v1.0.0/"
echo stale > /tmp/stale.txt && remote "put /tmp/stale.txt -o releases/download/incoming-2.0.0/leftover.txt"
bash $D release-version 2.0.0 /tmp/rel/akrogon-2.0.0.zip /tmp/rel/akrogon-2.0.0.zip.sha256 /tmp/rel/akrogon-2.0.0-source.zip
expect "the repeat published v2.0.0 with only its files" "$(remote 'cls -1 releases/download/v2.0.0' | sed 's#.*/##' | sort | tr '\n' ' ')" "akrogon-2.0.0-source.zip akrogon-2.0.0.zip akrogon-2.0.0.zip.sha256 "
expect "the listing names both versions" "$(bash $D release-list | sed 's#/$##; s#.*/##' | sort | tr '\n' ' ')" "v1.0.0 v2.0.0 "
echo '{"signed":"1"}' > /tmp/feed1.json && echo '{"signed":"2"}' > /tmp/feed2.json
bash $D release-feed /tmp/feed1.json latest/download/latest.json
set +e; AKROGON_DEPLOY_FAULT=release_feed_before_rename bash $D release-feed /tmp/feed2.json latest/download/latest.json 2>/dev/null; code=$?; set -e
expect "the interrupted feed run stopped" "$code" "42"
expect "the old feed is still the live one" "$(remote 'cat releases/latest/download/latest.json')" '{"signed":"1"}'
bash $D release-feed /tmp/feed2.json latest/download/latest.json
expect "the feed is the newer one" "$(remote 'cat releases/latest/download/latest.json')" '{"signed":"2"}'
expect "no temporary feed is left" "$(remote 'cls -1 releases/latest/download' | tr -d '[:space:]')" "releases/latest/download/latest.json"
if bash $D release-feed /tmp/feed1.json ../shared/config.json 2>/dev/null; then echo "  FAIL: a path outside the feeds was accepted"; exit 1; fi

echo "deploy.sh: $pass checks passed"
