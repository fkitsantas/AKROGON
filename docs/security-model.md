# Security model

**Status: planned.** A full threat-model review happens again before any production release.

## What is protected

In order of harm if exposed: mailbox contents and credentials; welfare and candidate information; membership itself; financial records; documents; the ability to act as an officer.

**Treat Masonic membership as if it were special category data.** Whether it legally is remains unsettled. In *UGLE v Commissioner of Police of the Metropolis* [[2026] EWHC 330 (Admin)](https://caselaw.nationalarchives.gov.uk/ewhc/admin/2026/330) the judge was prepared to assume so without deciding it. Akrogon makes no legal claim; it applies the stricter design.

## Threats and controls

| Threat | Control |
|---|---|
| Stranger uses, or ends, maintenance mode | Visitors get a fixed page with no details. Every maintenance function needs the maintenance code, 128 random bits in `shared/maintenance-code.txt` (0600, never shown or logged, removed when maintenance ends), so there is nothing to count or lock. The session cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/maintenance`, signed with the code itself (a new code ends old sessions). The backup is downloaded from under `/maintenance`, so the cookie's path covers it. Whoever can read `shared/` already controls the account |
| Stranger or a second press restores, or a restore is started by something automatic | Restoring needs the maintenance code, and the service function checks it itself (the page hiding a button is not authorisation). The marker is claimed under the database lock, so two presses cannot both start. Nothing but a person pressing a button starts or repeats a restore: not a visitor, a tick, a restart, the launcher or `settle()`. A restore deletes data, so the page says what is lost first, and the marker records `changed` before the first drop. Logs and pages carry the engine's code only, never database text or rows |
| Stranger claims a new installation | Setup code readable only in the hosting account; setup routes close permanently afterwards |
| Guessing or racing a login code | Keyed hash, 5 attempts, 10 minutes, consumed by one conditional update, limits in the database |
| Former officer keeps access | Permissions read from active assignments on every request; sessions revoked on transfer |
| Former officer still knows the mailbox password | Handover cannot be marked complete until it is changed or the risk is accepted by name |
| Missing check on one endpoint | Checks live in services; a test calls every service and route without permission and expects refusal |
| Private data reaches the public site | Import boundary, separate published copies, end-to-end test |
| Another customer on the shared server | Files outside `public_html`, modes 0600/0700, and the launcher control for the [redirect leak](deployment-strategy.md#the-launcher-is-a-security-control) |
| Stolen database dump | Mailbox credentials encrypted with a key held elsewhere; codes and session tokens stored only as hashes |
| Compromised hosting account | **Not defended.** The attacker has the app, database and keys. Documented plainly |
| Malicious email content | Sanitised, shown in a sandboxed frame without scripts, remote images blocked |
| Malicious upload | Type allowlist, content check, size limits, random names, served as downloads with `nosniff`; SVG and HTML refused |
| Mail settings used to probe the network (SSRF) | Port allowlist, TLS required, private addresses refused unless the server configuration allows the host, connection made to the checked address |
| Forged host header | Hostname allowlist; links built from the configured URL |
| Theme script acting as a signed-in officer | Public pages run in a browser sandbox without same-origin access; theme code never loads in the members' area; changes from a `null` origin are refused ([theme-strategy.md](theme-strategy.md#security)) |
| CSRF | SameSite cookies, Origin checks, no changes on GET |
| XSS | React escaping, sanitised rich text, a strict content security policy |
| SQL injection | Parameterised ORM queries; raw SQL confined and reviewed |
| Spreadsheet formula injection | Formula characters escaped in exports |
| Tampered release | Signed releases, checked before an upgrade with a key that is never kept on GitHub ([releases/README.md](releases/README.md)) |
| Vulnerable dependency | Few dependencies, lockfile, automated alerts, published advisories |

## Keys

- Separate random keys (32 bytes each) for login codes and for stored credentials, in `shared/keys.json` (mode 0600 from the moment it exists), not in `config.json`, which a deploy replaces. Each purpose is a list of `{ id, key }`; the first is used to encrypt or sign. Made by the first request that reaches the app, once. Written to a private temporary file and linked into place, so no process sees half a file and all processes end with the same keys. A damaged or unreadable file is an error, never a reason to make new keys. The release build refuses a `keys.json` in the zip.
- Credentials use AES-256-GCM with a fresh 12-byte nonce, a 16-byte tag, a key id, and additional data binding the ciphertext to its table, row and column, so it cannot be moved to another record.
- **Rotation:** add a new key, re-encrypt in resumable batches, then retire the old one.
- **Loss:** saved mailbox passwords are re-entered; nothing else is lost. Setup asks the Administrator to store a copy of the key away from the server.
- A full cPanel backup contains both database and key, so it must be protected like the live site.

## Audit history

Append-only through the application: who, acting in which office, what, which record, when, and the result. It records names as they were at the time. It never contains codes, passwords, message bodies or welfare detail. Someone with direct database access could alter it, and the documentation says so.

How it works (`src/modules/audit`):

- A module changes data only through `audited(actor, work)`. The work returns what it did and a description of it, and the entry is written in the same transaction, so a failed entry undoes the change. Lint stops any other module importing the transaction helper. It cannot stop a module that writes through the plain entity manager, so reviewers must look for that.
- Only successes are recorded. A refused or failed change rolls back, so it leaves no entry. Recording refusals needs a second, separate write and is not built yet.
- Until offices exist the actor is the pilot administrator, with the person and office columns empty. Sign-in fills them for new rows and old rows stay as they are.
- **Values are opt-in.** A module records old and new values only by passing the list of fields that are safe to keep to `changed()`. Lodge settings are on the list. Anything not named is never read, so a new sensitive field is left out until someone decides otherwise. Codes, passwords, message bodies and welfare detail never go on a list.

## Logging

Structured logs with a request id. Codes, tokens, credentials, message content and form bodies are never logged. Errors shown to users carry a reference, not internals.

## Privacy

- **Minimise:** optional fields are off until a lodge turns them on. Welfare, candidate and emergency-contact data have their own permissions and are excluded from general search, exports and reports.
- **Member rights:** export of a member's own data; deletion or anonymisation that keeps financial and minute records lawful and consistent.
- **Retention:** configurable by record type, with a review list before anything is removed.
- **Public site:** no member lists by default; publishing a person's name is deliberate.
- **Email:** recipients never see each other's addresses. Lodge business is kept separate from appeals, newsletters and social mail, which need recorded consent and an unsubscribe link.
- **Documentation:** a privacy notice template and a risk-assessment template, both marked as starting points and not legal advice. Each lodge should check its own ICO registration.
- **No telemetry.** The update check can be switched off and sends no lodge data. GitHub sees the server's address, as with any download.

## Open legal questions

Special category status; which UK GDPR conditions suit a lodge; whether an email counts as direct marketing. These need qualified advice and are tracked in [technical-risks.md](technical-risks.md).
