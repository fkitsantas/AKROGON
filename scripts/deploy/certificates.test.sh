#!/usr/bin/env bash
# Run with: bash scripts/deploy/certificates.test.sh
# trusted_issuers (deploy.sh) keeps a genuine intermediate and drops a planted one, even when both are in the chain.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
d="$(mktemp -d)"
trap 'rm -rf "$d"' EXIT
sed -n '/^trusted_issuers() {/,/^}/p' "$here/deploy.sh" > "$d/function.sh"
grep -q 'openssl verify' "$d/function.sh" || { echo "trusted_issuers not found in deploy.sh" >&2; exit 1; }
source "$d/function.sh"
printf '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\n[leaf]\nbasicConstraints=CA:FALSE\n' > "$d/c.cnf"
new() { openssl req -newkey rsa:2048 -nodes -keyout "$d/$1.key" -out "$d/$1.csr" -subj "/CN=$1" -config "$d/c.cnf" 2>/dev/null; }
sign() { openssl x509 -req -in "$d/$1.csr" -CA "$d/$2.pem" -CAkey "$d/$2.key" -set_serial "$4" -days 2 -extfile "$d/c.cnf" -extensions "$3" -out "$d/$1.pem" 2>/dev/null; }
for name in root planted; do openssl req -x509 -newkey rsa:2048 -nodes -keyout "$d/$name.key" -out "$d/$name.pem" -subj "/CN=$name" -days 2 -config "$d/c.cnf" -extensions ca 2>/dev/null; done
new intermediate; sign intermediate root ca 2
new site; sign site intermediate leaf 3
cat "$d/planted.pem" "$d/intermediate.pem" "$d/site.pem" > "$d/chain.pem"
kept="$(trusted_issuers "$d/root.pem" "$d/chain.pem" "$d/planted.pem" "$d/intermediate.pem" "$d/site.pem" "$d/missing.pem")"
[ "$kept" = "$(cat "$d/intermediate.pem")" ] || { echo "expected only the genuine intermediate to be trusted" >&2; exit 1; }
echo ok
