# Security model

**Status: planned, with the sign-in and guard parts *Implemented* in Phase 1 ([#56](https://github.com/fkitsantas/AKROGON/issues/56)).** A full threat-model review happens again before any production release.

## What is protected

In order of harm if exposed: mailbox contents and credentials; welfare and candidate information; membership itself; financial records; documents; the ability to act as an officer.

**Treat Masonic membership as if it were special category data.** Whether it legally is remains unsettled. In *UGLE v Commissioner of Police of the Metropolis* [[2026] EWHC 330 (Admin)](https://caselaw.nationalarchives.gov.uk/ewhc/admin/2026/330) the judge was prepared to assume so without deciding it. Akrogon makes no legal claim; it applies the stricter design.

## Threats and controls

| Threat | Control |
|---|---|
| Stranger uses, or ends, maintenance mode | Visitors get a fixed page with no details. Every maintenance function needs the maintenance code, 128 random bits in `shared/maintenance-code.txt` (0600, never shown or logged, removed when maintenance ends), so there is nothing to count or lock. The session cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/maintenance`, signed with the code itself (a new code ends old sessions). The backup is downloaded from under `/maintenance`, so the cookie's path covers it. Whoever can read `shared/` already controls the account |
| Stranger or a second press restores, or a restore is started by something automatic | Restoring needs the maintenance code, and the service function checks it itself (the page hiding a button is not authorisation). The marker is claimed under the database lock, so two presses cannot both start. Nothing but a person pressing a button starts or repeats a restore: not a visitor, a tick, a restart, the launcher or `settle()`. A restore deletes data, so the page says what is lost first, and the marker records `changed` before the first drop. Logs and pages carry the engine's code only, never database text or rows |
| Stranger claims a new installation | A copy with no settings, and a `shared/` folder that holds only what a fresh release ships (nothing from an older installation: no backups, update or maintenance files, keys or unknown files), answers only `/setup`, the health check and static files. Once the first Administrator is committed, `shared/setup-done` closes setup for good without asking the database (deleting it by hand is the deliberate way to start again). Setup needs the setup code, 128 random bits in `shared/setup-code.txt` (`0600`, made like `keys.json`, never shown or logged, so there is no counter or lockout to abuse). Its cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/setup`, signed with the code, and gives only the setup screens' own actions and becoming the first Administrator: it never passes `requirePermission()`. Every setup action checks the code and the stage itself. The web address saved is only this request's own `Host`. The first `config.json` is linked into place, never over an existing file. Setup closes for good when the Administrator office has ever had an assignment; any error, or tables and migrations that disagree, also closes it (404), and the code file is deleted |
| Guessing or racing a login code | Keyed hash (the login key, never the pilot or tick secret), 5 attempts, 10 minutes, each attempt taken and the code consumed by one conditional update, so parallel requests cannot get more. The code is found by the browser cookie's hash, so nobody else can spend its attempts. Limits (*provisional*): 60 seconds between sends and 5 an hour per address, 30 an hour for the installation, kept in the database and taken in turns on one row, so they hold under parallel requests on every database |
| A stranger locks the Administrator out by asking for codes | The installation limit does not apply to an address that holds an office. A stranger can still use up that address's own 5 codes an hour: the Administrator then uses the recovery file |
| A stranger uses up the installation's 30 codes an hour while nobody holds an office | Until the first Administrator exists the installation limit applies to everybody, so a stranger can keep the email route closed. The recovery file does not depend on it and is the way in |
| Email is down, or the Administrator is locked out | The recovery file (`shared/recover`, then `shared/recover-code`): a code made by Akrogon into the shared folder, 120 random bits, `0600`, exclusive create, no link followed, 15 minutes, once, audited, not bound to a browser. Its secrecy is access to the shared folder, which already means full control. It gives nobody an office (*provisional*, roadmap decision a) |
| The pilot secret is used instead of signing in | It opens the host checks always, and the rest (backups, updates, settings, history, database changes) only while no Administrator exists, with the sign-in migration pending or a successful query finding none. If the database cannot answer, or the query fails (a renamed table, say), it opens nothing: an error is never read as "nobody holds the office". **A restore of a backup made before the first Administrator makes it open again. That is intended**: otherwise a restore could lock everybody out for good. The pilot jobs route takes only the pilot's own job kinds |
| A session survives a restore | A restore deletes every session and sign-in code in the same transaction as the data, after the row counts are checked. A session revoked after the backup was made does not come back. The person who restored is signed out too, and the page says so |
| A stranger makes someone else the first Administrator | The button names the address it promotes, needs a session from a code entered in the last 15 minutes and pilot access in the same browser, is a Server Action (Next's Origin check applies), and the office and assignment are one transaction that only one of two simultaneous presses can win |
| A stranger uses up an address's 5 codes an hour so its owner gets none | *Implemented* ([#57](https://github.com/fkitsantas/AKROGON/issues/57)). A browser that has signed in to the address before holds a cookie with `expiry.HMAC` over the address and the expiry (first login key only, so a key change ends it; nothing stored, the address not in it) and may take 3 more codes an hour (8 in all, 60 seconds apart), counted in the same turn on `sign_in_gate` as the others. It sends a code and never skips one, is set only when a code is entered, and every asker gets the same answer. A stolen cookie gives 3 extra codes an hour to one mailbox, its own address's. It does not lift the installation limit ([authentication-and-permissions.md](authentication-and-permissions.md#known-browser-implemented-57)) |
| A person cannot see or end a session they do not know, or another person ends theirs | *Implemented* ([#64](https://github.com/fkitsantas/AKROGON/issues/64)). `/account/sessions` lists a person's own live sessions (started, last used, which is this browser) with each row's id and never a token or hash. Ending one or all the others deletes only rows of the signed-in person, in one transaction with a history entry that holds no token, and gives the same answer for an id that is not theirs. No browser detail is stored. Two presses at once may leave no session, never more than one |
| A stolen session is used for a sensitive action | One rule, `requireRecentCode()`: a code entered in the last 15 minutes, checked by the service itself, answered with `SIGN_IN_AGAIN`. *Implemented*; the list of actions that must call it is in [authentication-and-permissions.md](authentication-and-permissions.md#your-sessions-and-sensitive-actions-implemented-phase-2-64) |
| Former officer keeps access | Permissions read from active assignments on every request; sessions revoked on transfer |
| Former officer still knows the mailbox password | Handover cannot be marked complete until it is changed or the risk is accepted by name. If the officer had been allowed to use the mailbox in their own mail client, that leave ends with the seat and the Administrator gets a task to change the password ([#192](https://github.com/fkitsantas/AKROGON/issues/192)) |
| Mailbox password shown in a browser | The one exception to "never expose mailbox passwords to the browser": only the Administrator office (never a holder of `mailbox.connect` alone) allows one person for one mailbox; the person confirms, signs in within 15 minutes, and is shown it once (a second view needs the Administrator to allow one more) by a POST answered `no-store`; every reveal is audited and told to the Administrators; never in an address, log, error, email or notice ([mailbox-architecture.md](mailbox-architecture.md#the-one-exception-a-persons-own-mail-client)) |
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
| Tampered release | Signed releases, checked before an upgrade with a key that is never kept on akrogon.org, which serves the files, or anywhere but the maintainer's computer ([releases/README.md](releases/README.md)). A person who controls akrogon.org can hide a version or offer an older signed one that is still newer than the installed copy (the signed list has no end date, [releases/README.md](releases/README.md#limits)), not install anything unsigned |
| Vulnerable dependency | Few dependencies, lockfile, automated alerts, published advisories |

## Keys

- Separate random keys (32 bytes each) for login codes and for stored credentials, in `shared/keys.json` (mode 0600 from the moment it exists), not in `config.json`, which a deploy replaces. Each purpose is a list of `{ id, key }`; the first is used to encrypt or sign. Made by the first request that reaches the app, once. Written to a private temporary file and linked into place, so no process sees half a file and all processes end with the same keys. A damaged or unreadable file is an error, never a reason to make new keys. The release build refuses a `keys.json` in the zip.
- Credentials use AES-256-GCM with a fresh 12-byte nonce, a 16-byte tag, a key id, and additional data binding the ciphertext to its table, row and column, so it cannot be moved to another record.
- **Rotation:** add a new key, re-encrypt in resumable batches, then retire the old one.
- **Loss:** saved mailbox passwords are re-entered; nothing else is lost. Setup asks the Administrator to store a copy of the key away from the server.
- A full cPanel backup contains both database and key, so it must be protected like the live site.

## Timing

Known and unknown addresses get the same page and the same sending, so nothing in the answer tells them apart. What remains: a code that is sent waits for the mail server (a second or so), and one that is held back by a limit does not, so a request answered at once tells the asker that no code was sent for it. That says nothing about whether the address is known, since a stranger's address is limited in the same way. A look-up of the address is always done, whether it is known or not.

## Audit history

Append-only through the application: who, acting in which office, what, which record, when, and the result. It records names as they were at the time. It never contains codes, passwords, message bodies or welfare detail. Someone with direct database access could alter it, and the documentation says so.

How it works (`src/modules/audit`):

- A module changes data only through `audited(actor, work)`. The work returns what it did and a description of it, and the entry is written in the same transaction, so a failed entry undoes the change. Lint stops any other module importing the transaction helper. It cannot stop a module that writes through the plain entity manager, so reviewers must look for that.
- Only successes are recorded. A refused or failed change rolls back, so it leaves no entry. Recording refusals needs a second, separate write and is not built yet.
- The actor comes only from the guard (`src/modules/offices/guard.ts`): the person and the office they act in at that moment, or, while pilot access passes because no Administrator exists, the pilot administrator with the person and office columns empty. Old rows stay as they are. Making a backup, downloading one, restoring one, installing an update and applying database changes are recorded ([#59](https://github.com/fkitsantas/AKROGON/issues/59), see [deployment-strategy.md](deployment-strategy.md#backup-and-recovery), "History"), with the actor the guard returned, or the maintenance code on the maintenance page where nobody is signed in. They change files and the schema, not records, so the entry is written after the thing succeeded, in a transaction of its own (`record()` in `src/modules/audit`), and nothing secret is in it.
- **Values are opt-in.** A module records old and new values only by passing the list of fields that are safe to keep to `changed()`. Lodge settings are on the list. Anything not named is never read, so a new sensitive field is left out until someone decides otherwise. Codes, passwords, message bodies and welfare detail never go on a list.

## Logging

Structured logs with a request id. Codes, tokens, credentials, message content and form bodies are never logged. Errors shown to users carry a reference, not internals.

## Privacy

- **Minimise:** optional fields are off until a lodge turns them on. Welfare, candidate and emergency-contact data have their own permissions and are excluded from general search, exports and reports.
- **Member rights:** export of a member's own data; deletion or anonymisation that keeps financial and minute records lawful and consistent. The member downloads their own data from Your record; an officer with the permission to erase anonymises a former member (see the [guide](guides/personal-data-and-erasure.md)). An erasure does not reach the backup the server keeps or any copy downloaded, and a restore of an older backup brings the person back.
- **Retention:** configurable by record type, with a review list before anything is removed.
- **Public site:** no member lists by default; publishing a person's name is deliberate.
- **Email:** recipients never see each other's addresses. Lodge business is kept separate from appeals, newsletters and social mail, which need recorded consent and an unsubscribe link.
- **Documentation:** a privacy notice template and a risk-assessment template, both marked as starting points and not legal advice. Each lodge should check its own ICO registration.
- **No telemetry.** The update check can be switched off and sends no lodge data: a copy only downloads public files from akrogon.org. The website's own program keeps no log and sets no cookie, but its host and Cloudflare see the address of each request, as with any download, and akrogon.org keeps no list of lodges. It never connects to a lodge's installation.

## Push relay

**Status: planned** ([#193](https://github.com/fkitsantas/AKROGON/issues/193)). Phone apps ([roadmap](development-roadmap.md#later--phone-apps)) will get push notices through a relay on akrogon.org. Installed copies send to it; it never connects to an installation. Four layers, each enough alone:

1. **The lodge chooses recipients** at the moment it sends, from current office holders, permissions and memberships, inside its own installation (`noticeHolders`, [#190](https://github.com/fkitsantas/AKROGON/issues/190)). The relay never chooses. Someone who has left an office, lost a right or signed the device out gets nothing.
2. **A handle belongs to one person, one device, one lodge.** A device is registered to the signed-in person's own session and appears under Your sessions. Signing out, ending that session, removing the device or leaving the lodge deletes the registration at once. A lodge holds only handles its own members' devices gave it.
3. **A handle is bound to one lodge.** The relay seals into each handle a fingerprint of the registering installation's signing key, and every send must be signed with that key. Another lodge, or anyone holding a leaked handle, is refused.
4. **End-to-end encryption, then a check on the device.** The notice is encrypted for that device's key for that lodge, so other devices cannot read it. Inside the encryption are the lodge's id and the person's id. The app shows the notice only if both match an account signed in on that device; anything else is dropped unseen.

**The relay sees** the handles, the encrypted bodies, the signed sends, and the network address of the sender, as any web server does. **It cannot see** content, names or recipients. The sender's network address can point to the lodge's host, so the relay keeps no log of it.

**Tests must prove each layer on its own:** a stale office holder, a signed-out device, a handle used by another installation, a ciphertext for another device, and a lodge or person mismatch on the device.

## Open legal questions

Special category status; which UK GDPR conditions suit a lodge; whether an email counts as direct marketing. These need qualified advice and are tracked in [technical-risks.md](technical-risks.md).
