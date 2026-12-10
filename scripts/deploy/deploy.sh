#!/usr/bin/env bash
# Deploys to the cPanel account over FTPS with lftp (no shell on the host).
# Called by local.sh (a deployment) and by scripts/akrogon-org.mjs (publishing to akrogon.org); not meant to be run by hand.
# Needs lftp. It gives lftp FTP_PASSWORD through the environment, never on the command line, and uploads only the folder it is given (and, for `config`, the one file named).
# The FTP account is locked to the site's folder, so paths here are relative to it. See docs/deploy-over-ftps.md.
#   deploy.sh web <dir>   bring the idle A/B slot up to the new build, swap, restart: only files
#                         that differ from what the slot holds are uploaded (see deploy_web)
#   deploy.sh fetch-static <dir>
#                         download the live release's _next/static (seeds the kept-static cache once)
#   deploy.sh check-private <url>
#                         refuse if the site folder can be downloaded from the website
#   deploy.sh config <file>
#                         upload the app's configuration to shared/config.json, outside the slots, and restart
#   deploy.sh release-list
#                         akrogon.org: print the versions published under releases/download (a failed listing fails)
#   deploy.sh release-version <version> <file>...
#                         akrogon.org: upload the version's files into a folder the website does not serve, then rename it to v<version>
#   deploy.sh release-feed <file> <latest/download/latest.json|download/preview/latest.json>
#                         akrogon.org: upload a signed latest.json under a name the website does not serve, then rename it into place
#   deploy.sh recover    after any failure: repair a half-finished swap, or (SMOKE_FAILED=1)
#                         swap the previous version back in
#
# Env: FTP_SERVER FTP_USERNAME FTP_PASSWORD, DEPLOY_STATE (file shared between steps),
#      DEPLOY_FULL=1 to upload everything, DEPLOY_FTP_INSECURE=1 only for the local Docker test,
#      AKROGON_DEPLOY_FAULT for fault injection (web_before_manifest).
set -euo pipefail

: "${FTP_SERVER:?}" "${FTP_USERNAME:?}" "${FTP_PASSWORD:?}"
# recover reads what an earlier run wrote: without the same DEPLOY_STATE it would find nothing and skip the rollback, so it refuses.
if [ -z "${DEPLOY_STATE:-}" ] && [ "${1:-}" = recover ]; then echo "deploy: recover needs DEPLOY_STATE (the file the failed run wrote)" >&2; exit 2; fi
STATE="${DEPLOY_STATE:-$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/akrogon-deploy-state.XXXXXX")}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# The host sends its certificate without the Let's Encrypt intermediate. Browsers fetch it
# themselves (AIA); lftp/GnuTLS don't. So fetch the intermediate named in the certificate's
# "CA Issuers" field and add it to the system roots. Verification stays on: the chain must still
# end at a trusted root, so a bogus intermediate is rejected.
# trusted_issuers <roots.pem> <chain.pem> <issuer.pem>...: prints the CA certificates that themselves chain to a root.
# Issuers arrive over plain HTTP, so someone on the network can slip in their own among genuine ones.
trusted_issuers() {
  local roots="$1" chain="$2" issuer
  shift 2
  for issuer in "$@"; do
    if [ -f "$issuer" ] && openssl x509 -in "$issuer" -noout -text 2>/dev/null | grep -q 'CA:TRUE' &&
      openssl verify -CAfile "$roots" -untrusted "$chain" "$issuer" >/dev/null 2>&1; then cat "$issuer"; fi
  done
}
ca_bundle() {
  local system cert aia n
  for system in /etc/ssl/certs/ca-certificates.crt /etc/ssl/cert.pem; do [ -f "$system" ] && break; done
  # Fetched intermediates stay untrusted (chain.pem). Only those that are each proven to chain to a
  # system root are handed to lftp.
  cp "$system" "$WORK/roots.pem"
  : > "$WORK/chain.pem"
  cert="$(echo | openssl s_client -connect "$FTP_SERVER:21" -starttls ftp 2>/dev/null | openssl x509 2>/dev/null || true)"
  # Follow "CA Issuers" links up the chain (intermediate, then any cross-signed root) until a
  # certificate the system already trusts is reached.
  printf '%s\n' "$cert" > "$WORK/leaf.pem"
  for n in 1 2 3 4; do
    printf '%s\n' "$cert" > "$WORK/current.pem"
    if openssl verify -CAfile "$WORK/roots.pem" -untrusted "$WORK/chain.pem" "$WORK/current.pem" >/dev/null 2>&1; then break; fi
    aia="$(openssl x509 -in "$WORK/current.pem" -noout -ext authorityInfoAccess 2>/dev/null | sed -n 's/.*CA Issuers - URI:\(.*\)/\1/p' | head -1)"
    if [ -z "$aia" ] || ! curl -fsS --proto '=http,https' --max-filesize 100000 --max-time 20 "$aia" -o "$WORK/issuer.cer"; then break; fi
    cert="$(openssl x509 -inform DER -in "$WORK/issuer.cer" 2>/dev/null || openssl x509 -in "$WORK/issuer.cer")"
    printf '%s\n' "$cert" > "$WORK/issuer-$n.pem"
    cat "$WORK/issuer-$n.pem" >> "$WORK/chain.pem"
  done
  { cat "$WORK/roots.pem"; trusted_issuers "$WORK/roots.pem" "$WORK/chain.pem" "$WORK"/issuer-[1-4].pem; } > "$WORK/ca.pem"
  echo "$WORK/ca.pem"
}

# Once per run: rc() runs in a subshell for every command, so caching it there never stuck and
# every command repeated the TLS handshake and the certificate download.
if [ "${DEPLOY_FTP_INSECURE:-}" != "1" ]; then CA_FILE="${CA_FILE:-$(ca_bundle)}"; fi

rc() {
  if [ "${DEPLOY_FTP_INSECURE:-}" = "1" ]; then
    echo "set ftp:ssl-allow false"
  else
    echo "set ftp:ssl-force true; set ftp:ssl-protect-data true; set ssl:verify-certificate true; set ssl:ca-file $CA_FILE"
  fi
  echo "set net:max-retries ${DEPLOY_NET_RETRIES:-3}; set net:timeout ${DEPLOY_NET_TIMEOUT:-30}; set net:reconnect-interval-base 2; set cmd:fail-exit true"
}
# The password travels in the environment, never on a command line or in a script file.
# lftp 4.9.3 mishandles TLS 1.3 on download and listing connections (SSL_read: length mismatch, or a hang);
# uploads are unaffected. The host negotiates TLS 1.3, so lftp's OpenSSL is capped at TLS 1.2: still fully
# encrypted and verified. lftp's own ssl:priority can't disable TLS 1.3 on OpenSSL builds. The Docker
# fallback's lftp uses GnuTLS and ignores this file.
printf 'openssl_conf = c\n[c]\nssl_conf = s\n[s]\nsystem_default = d\n[d]\nMaxProtocol = TLSv1.2\n' > "$WORK/openssl.cnf"
lftp_open() { OPENSSL_CONF="$WORK/openssl.cnf" LFTP_PASSWORD="$FTP_PASSWORD" lftp --norc --user "$FTP_USERNAME" --env-password "ftp://$FTP_SERVER" "$@"; }
ftp() { lftp_open -e "$(rc); $1; bye"; }
ftp_script() { { rc; cat "$1"; echo bye; } > "$WORK/script.lftp" && lftp_open -e "source $WORK/script.lftp"; } # many commands, one session
exists() { ftp "cls -d $1" >/dev/null 2>&1; }
fault() { if [ "${AKROGON_DEPLOY_FAULT:-}" = "$1" ]; then echo "fault injected: $1" >&2; exit 42; fi; }
restart_file() { date > "$WORK/restart.txt" && echo "$WORK/restart.txt"; }

# Every file in a build with its SHA-256 ("<hash>  ./path"), sorted. tmp/restart.txt differs on
# every run and is written separately after the swap.
# Not a dotfile: some FTP servers hide those from listings. The slot root isn't served.
manifest() { (cd "$1" && find . -type f ! -path './tmp/*' ! -path './deploy-manifest.txt' ! -path './deploy-complete.txt' | LC_ALL=C sort | while IFS= read -r f; do sha256sum "$f"; done); }

# The idle slot's manifest is trusted only when its completion marker (written last, holding the
# manifest's hash) matches, proving the upload finished and the manifest arrived whole, and when
# every line is "<hash>  ./<path>" with no way out of the slot.
trusted_manifest() {
  local slot="$1"
  exists "$slot/deploy-complete.txt" || return 1
  ftp "get $slot/deploy-manifest.txt -o $WORK/remote.manifest; get $slot/deploy-complete.txt -o $WORK/remote.complete" >/dev/null 2>&1 || return 1
  [ "$(tr -d '[:space:]' < "$WORK/remote.complete")" = "$(sha256sum "$WORK/remote.manifest" | cut -d' ' -f1)" ] || return 1
  ! grep -qvE '^[0-9a-f]{64}  \./[^"\\]+$' "$WORK/remote.manifest" && ! grep -qE '(^|/)\.\.(/|$)' "$WORK/remote.manifest"
}

deploy_web() {
  local dir="$1" active target r slot
  active=""
  # lftp retries a failed download, so never `cat` a file that may not exist.
  if exists web/ACTIVE; then active="$(ftp "cat web/ACTIVE" | tr -d '[:space:]')"; fi
  # It is spliced into lftp commands: anything but "a" or "b" (corrupted or tampered) stops the deploy.
  case "$active" in "" | a | b) ;; *) echo "deploy: ACTIVE on the server is not 'a' or 'b'; refusing to continue" >&2; exit 1 ;; esac
  if [ "$active" = "a" ]; then target=b; else target=a; active=b; fi
  slot="web/slot-$target"
  printf 'active=%s\ntarget=%s\n' "$active" "$target" > "$STATE"
  echo "$target" > "$WORK/ACTIVE"
  manifest "$dir" > "$WORK/manifest"

  # The idle slot holds the release before the live one, with the manifest of exactly what was
  # uploaded to it. Upload only what differs and delete what's gone: a release changes a few
  # dozen of the ~1,800 files, and each FTPS file costs about a second. Hashes, not FTP
  # timestamps (minute precision: a same-size file changed within a minute would be skipped).
  # The completion marker is removed before anything changes and written back last, so an
  # interrupted upload leaves the slot untrusted and the next run uploads everything.
  # The launcher always goes up: an update from inside the app replaces it without touching the manifest.
  : > "$WORK/upload"
  : > "$WORK/delete"
  if [ "${DEPLOY_FULL:-0}" != "1" ] && trusted_manifest "$slot"; then
    ftp "rm -f $slot/deploy-complete.txt"
    awk -v up="$WORK/upload" -v del="$WORK/delete" '
      NR == FNR { old[substr($0, 67)] = substr($0, 1, 64); next }
      { p = substr($0, 67); seen[p] = 1; if (!(p in old) || old[p] != substr($0, 1, 64) || p ~ /^(\.\/)?app\.c?js$/) print p > up }
      END { for (p in old) if (!(p in seen)) print p > del }' "$WORK/remote.manifest" "$WORK/manifest"
    echo "web: $(wc -l < "$WORK/upload" | tr -d ' ') changed, $(wc -l < "$WORK/delete" | tr -d ' ') removed (against slot-$target)" >&2
    if [ -s "$WORK/delete" ]; then
      while IFS= read -r p; do printf 'rm -f "%s/%s"\n' "$slot" "${p#./}"; done < "$WORK/delete" > "$WORK/delete.lftp"
      ftp_script "$WORK/delete.lftp"
    fi
  else
    # No usable manifest (first run, interrupted upload, DEPLOY_FULL=1): empty the slot, upload all.
    sed 's/^.\{66\}//' "$WORK/manifest" > "$WORK/upload"
    echo "web: full upload, $(wc -l < "$WORK/upload" | tr -d ' ') files" >&2
    if exists "$slot"; then ftp "rm -rf $slot"; fi
  fi
  if [ -s "$WORK/upload" ]; then
    mkdir -p "$WORK/stage"
    tar -C "$dir" -cf - -T "$WORK/upload" | tar -C "$WORK/stage" -xf -
    # --transfer-all: everything staged differs, whatever the sizes and times on the server say.
    ftp "mkdir -pf $slot; mirror --reverse --no-perms --transfer-all --overwrite --parallel=8 $WORK/stage/ $slot/"
  fi
  # Next writes the pages it serves and its fetch results inside the slot at run time
  # (.next/server/route-cache, .next/cache). They're in no manifest, so they would survive into
  # this release and keep serving an earlier build's HTML, pointing at chunks this build doesn't
  # have (the site unstyled while every page still answers 200). Every release starts without them.
  # The same goes for the pointer to a version the app installed itself (src/platform/updates.ts). Its files stay in
  # releases/: unused without the pointer, slow to delete over FTP, and removed by the app's next update.
  local cache
  for cache in "$slot/.next/server/route-cache" "$slot/.next/cache" "$slot/current.txt" "$slot/update.json"; do
    if exists "$cache"; then ftp "rm -rf $cache"; fi
  done
  fault web_before_manifest
  sha256sum "$WORK/manifest" | cut -d' ' -f1 > "$WORK/complete"
  ftp "mkdir -pf $slot/tmp; put $WORK/manifest -o $slot/deploy-manifest.txt; put $WORK/complete -o $slot/deploy-complete.txt"

  # A leftover folder with the old slot's name (e.g. from an interrupted run) would block the rename.
  # Both moves and ACTIVE go in one session, so a dropped connection cannot sit between them (as recover does).
  if exists web/current; then
    if exists "web/slot-$active"; then ftp "rm -rf web/slot-$active"; fi
    ftp "mv web/current web/slot-$active; mv $slot web/current; put $WORK/ACTIVE -o web/ACTIVE"
  else
    ftp "mv $slot web/current; put $WORK/ACTIVE -o web/ACTIVE"
  fi
  r="$(restart_file)"
  ftp "put $r -o web/current/tmp/restart.txt"
}

# The live release's _next/static, once, to seed the local cache of kept releases (keep-static.mjs)
# when it is empty. Nothing is live yet on the very first deploy: then there is nothing to keep.
fetch_static() {
  local dir="$1" live="web/current/.next/static"
  mkdir -p "$dir"
  if exists "$live"; then ftp "mirror --parallel=8 --no-perms $live $dir"; else echo "fetch-static: nothing live yet" >&2; fi
}

# Were the site folder inside the web root, anyone could download shared/config.json. A harmless file with a random
# name shows whether it is. No definite answer from the site counts as a failure.
check_private() {
  local url="$1" name value body code
  name="check-$(openssl rand -hex 12).txt" value="$(openssl rand -hex 24)"
  echo "$value" > "$WORK/$name"
  ftp "put $WORK/$name -o $name"
  code="$(curl -sSL --max-time 30 -o "$WORK/answer" -w '%{http_code}' "$url/$name")" || code="failed"
  body="$(cat "$WORK/answer" 2>/dev/null || true)"
  ftp "rm -f $name"
  case "$body" in *"$value"*) echo "deploy: $url serves the site folder itself; move it out of the web root" >&2; return 1 ;; esac
  # 200 is an app that answers every address. A 403 or a redirect could hide the file only from this computer.
  case "$code" in 200 | 404) ;; *) echo "deploy: no definite answer from $url (status $code), so nothing was uploaded" >&2; return 1 ;; esac
}

# The folder is made private before the file arrives, so its secrets are never readable by other accounts.
# The rename comes last, so a dropped connection cannot leave half a file in use.
deploy_config() {
  local r
  cp "$1" "$WORK/config.json"
  r="$(restart_file)"
  if ! exists shared; then ftp "mkdir shared"; fi
  ftp "chmod 700 shared; put $WORK/config.json -o shared/config.new; chmod 600 shared/config.new; mv shared/config.new shared/config.json"
  if exists web/current; then ftp "mkdir -pf web/current/tmp; put $r -o web/current/tmp/restart.txt"; fi
}

# Decide from what is actually on the server, not from which CI step failed.
recover() {
  local r active="" target=""
  r="$(restart_file)"
  if [ -f "$STATE" ]; then
    active="$(sed -n 's/^active=\([ab]\)$/\1/p' "$STATE")"
    target="$(sed -n 's/^target=\([ab]\)$/\1/p' "$STATE")"
  fi

  # Web: the A/B slots recorded by deploy_web. ACTIVE is only rewritten when
  # the previous slot is actually put back; otherwise it still describes what is live.
  if [ -n "$active" ]; then
    local restored=0
    if ! exists web/current; then
      if exists "web/slot-$active"; then ftp "mv web/slot-$active web/current"; restored=1; fi
    elif [ "${SMOKE_FAILED:-0}" = "1" ] && exists "web/slot-$active"; then
      ftp "mv web/current web/slot-$target; mv web/slot-$active web/current"
      restored=1
    fi
    if [ "$restored" = "1" ]; then
      echo "$active" > "$WORK/ACTIVE"
      ftp "put $WORK/ACTIVE -o web/ACTIVE; put $r -o web/current/tmp/restart.txt"
    fi
  fi
  echo "recover: done" >&2
}

# akrogon.org keeps its downloads in releases/, outside the website's own folder and slots (<FTP root>/releases), so a deployment of the site cannot delete it.
release_list() { ftp "mkdir -pf releases/download; cls -1 releases/download"; }
release_version() {
  local v="$1" f name
  shift
  [[ "$v" =~ ^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$ ]] || { echo "release-version: not a version: $v" >&2; return 2; }
  [ $# -gt 0 ] || { echo "release-version: no files" >&2; return 2; }
  : > "$WORK/put"
  # A folder left by an interrupted run is removed first (exists() is only asked about what we then remove).
  if exists "releases/download/incoming-$v"; then ftp "rm -rf releases/download/incoming-$v"; fi
  echo "mkdir -pf releases/download/incoming-$v" >> "$WORK/put"
  for f in "$@"; do
    name="$(basename "$f")"
    [[ "$name" =~ ^akrogon-$v(\.zip|\.zip\.sha256|-source\.zip)$ && -f "$f" ]] || { echo "release-version: not a file of version $v: $f" >&2; return 2; }
    echo "put \"$f\" -o releases/download/incoming-$v/$name" >> "$WORK/put"
  done
  # A published version is never replaced. The files go up in one session and the rename is a session of its own: a dropped connection
  # before it leaves only the folder the website does not serve.
  if exists "releases/download/v$v"; then echo "release-version: v$v is already published" >&2; return 1; fi
  ftp_script "$WORK/put"
  fault release_before_rename
  ftp "mv releases/download/incoming-$v releases/download/v$v"
}
release_feed() {
  local file="$1" remote="$2"
  case "$remote" in latest/download/latest.json | download/preview/latest.json) ;; *) echo "release-feed: not a feed: $remote" >&2; return 2 ;; esac
  [ -f "$file" ] || { echo "release-feed: no file $file" >&2; return 2; }
  # Under a name the website does not serve, then renamed: a reader sees the old file or the whole new one.
  printf 'mkdir -pf releases/%s\nput "%s" -o releases/%s.new\n' "$(dirname "$remote")" "$file" "$remote" > "$WORK/feed"
  ftp_script "$WORK/feed"
  fault release_feed_before_rename
  ftp "mv releases/$remote.new releases/$remote"
}

case "${1:-}" in
  release-list) release_list ;;
  release-version) shift; release_version "$@" ;;
  release-feed) release_feed "${2:?file}" "${3:?path}" ;;
  web) deploy_web "${2:?dir}" ;;
  fetch-static) fetch_static "${2:?dir}" ;;
  check-private) check_private "${2:?url}" ;;
  config) deploy_config "${2:?file}" ;;
  recover) recover ;;
  *) echo "usage: deploy.sh release-list | release-version <version> <file>... | release-feed <file> <path> | web <dir> | fetch-static <dir> | check-private <url> | config <file> | recover" >&2; exit 2 ;;
esac
