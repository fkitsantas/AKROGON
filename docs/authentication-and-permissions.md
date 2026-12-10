# Authentication and permissions

**Status: the Administrator's part is *Tested* in Phase 1, step 7 ([#56](https://github.com/fkitsantas/AKROGON/issues/56)). Phase 2 so far: your sessions, the recent-code rule and the known browser are *Implemented* (its tests are written for all five databases and are run by GitHub; see below), session lengths a lodge can shorten are *Planned*, passkeys are *Implemented* ([#147](https://github.com/fkitsantas/AKROGON/issues/147), database tests written, not run), and invitations and members are *Planned*.** It has automated tests on MariaDB 10.11 and 11.4, MySQL 8.4 and PostgreSQL 17 (MariaDB 11.8 only in CI), and has not been tried on a real host, nor with real email. Numbers marked *provisional* wait for the owner's decision 7 in the [roadmap](development-roadmap.md).

## What is built now (Phase 1)

- **Where:** `src/modules/auth` (codes, sessions, the recovery file), `src/modules/offices` (the guard, permissions in code, the first Administrator), the page `/sign-in`. Tables: `users`, `sign_in_challenges`, `sessions`, `sign_in_gate`, `offices`, `office_assignments`, with no database foreign keys ([database-strategy.md](database-strategy.md)).
- **One guard.** `requirePermission(permission)` returns the actor (the person and the office they act in) or refuses. Every service function behind backups, updates, settings, the history and applying database changes calls it itself, and the audit entry gets that actor. Pages ask the same function what to show. A test (`tests/guards.test.mjs`) fails when a Server Action or route handler reaches no guard and is not on its short list of exceptions (health, the tick, the sign-in actions, the maintenance page with its own code).
- **Permissions come only from an active office assignment**, read from the database on every request, so an ended assignment is refused at once. A verified email, or a session alone, gives nothing. The Administrator office has a fixed id in code, and its holder's permissions are in code (`src/modules/offices/permissions.ts`) and cannot be changed. Other offices' permissions are rows of `office_permissions`, edited on `/offices` ([office-and-handover-model.md](office-and-handover-model.md), *Implemented*, not *Tested*). Only permissions that a module enforces today are offered: `backups.manage`, `backups.restore`, `updates.manage`, `database.apply`, `settings.view`, `settings.edit`, `audit.view`, `offices.view`, `offices.manage`. The others named below (members, meetings, documents, clearance, finance, welfare, candidates, mailbox, transfer approval, tasks) are *planned*: they are listed in `PLANNED_PERMISSIONS` and not shown in the interface until a module enforces them.
- **The pilot secret** opens the host checks (`/pilot`, `/api/pilot/*`) always. It opens anything else only while nobody holds the Administrator office: that is, while the sign-in migration is still pending (so that this update can be installed), or while it is applied, a query succeeds and finds no active Administrator. If the database cannot answer, or the query fails for any reason, it opens nothing. A restore of a backup made before the first Administrator therefore opens it again; this is intended, because otherwise nobody could ever get in.
- **The first Administrator, by the setup wizard** ([deployment-strategy.md](deployment-strategy.md#installation)): the last step, on `/setup`, with the setup code's cookie in the place of the pilot secret, the same recent sign-in, and the same one transaction. It works only while nobody has *ever* held the office (an ended assignment counts), and the code file is deleted afterwards. The cookie is limited to `/setup` and passes no other guard. **By the pilot pages**, for a copy set up by hand: a person signs in (which proves the address and gives no access). While pilot access is valid in the same browser, they are signed in with a code entered in the last 15 minutes, and nobody holds the office, a button naming their address makes them the Administrator: user, office, assignment and audit entry in one transaction. Of two at the same moment, exactly one wins.
- **Sign-in and the button are Server Actions**, so Next's Origin check applies to them. None calls `redirect()`: the page navigates by itself when an action says it is done.

## The recovery file (*provisional*)

If email does not work, the person who controls the hosting account can still get a code, because the code then reaches them through the shared folder instead of email. It gives nobody an office.

1. The person makes `shared/recover` in the File Manager. Its first line is the address that may sign in. An empty file means nothing.
2. On the sign-in page they press **I made the file**. Akrogon claims the file with an atomic rename (of several presses, one wins), removes it, and writes `shared/recover-code`: 24 letters and digits (120 random bits), mode `0600`, made with an exclusive create that follows no link. It holds the code and the address, is valid for 15 minutes, works once, and is not bound to a browser. There is no attempt counter, because there is nothing to guess.
3. A press while an unexpired code exists changes nothing, so a stranger's press does no harm. With no file, the answer is the same.
4. Using the code signs that address in, removes the file, and writes an audit entry (`auth.recovery.used`, actor kind `recovery-file`). It needs no mail server.
5. The sign-in page explains this to everybody in plain words. Whoever can read the shared folder already controls the installation.

## Sign-in codes as built

Differences from the plan below are in this section. Numbers marked *provisional* are the proposals in the roadmap.

| Rule | Value |
|---|---|
| Key | the first entry of `keys().loginCodes` signs; every listed key is tried when checking |
| Found by | the hash of a browser cookie (`__Host-akrogon_challenge`), never by the address. No cookie, or none that matches, touches no row and costs no attempt |
| Message | every email Akrogon sends has the plain text and an HTML part made from the same words (`src/platform/mail-html.ts`): the lodge name in the heading, the code large, no picture, remote file or tracking. *Tested* ([#76](https://github.com/fkitsantas/AKROGON/issues/76)) against the test mail server, in no real mail program yet |
| Replacement | a new request in the same browser cancels that browser's earlier code. A request from another browser cancels nothing. A code lives 10 minutes and 5 an hour are allowed, which already bounds how many are waiting |
| Sent | only by email (during the request) or through the recovery file. No flag, log line, header, response or file in the release reveals a code |
| Limits (*provisional*) | 60 seconds between sends and 5 an hour for an address; 30 an hour for the installation. An address that holds an office does not use the installation limit and is not blocked by it, so a stranger cannot lock the Administrator out that way. Counts cover a full hour: rows are deleted after 24 hours. They are exact under parallel requests, because each request first takes a turn on one row (`sign_in_gate`) |
| Address | one plain ASCII address, at most 120 characters (the history keeps it in a 120-character name), no spaces, quotes or line breaks. The part before the @ may hold only letters, digits and `. _ + - ' & =`: some mail servers treat `% ! | /` specially |
| Same answer | known and unknown addresses, and a code that was sent or held back, get the same page. See *Timing* in [security-model.md](security-model.md) for the one difference that remains |

A stranger who knows the Administrator's address can still use up that address's 5 codes an hour. The Administrator then signs in with the recovery file.

## Session lengths as built (*provisional*, decision 7)

12 hours in total and 1 hour idle, for everybody (a lodge will be able to make it stricter: see *Session lengths a lodge can only make stricter*), decided by the server from its own clock and the database. A new token at every sign-in. `last_seen_at` moves at most once a minute. Expired rows are deleted while a sign-in request is handled; there is no job. The sign-out button deletes the row. A restore removes every session and code, in the same transaction as the data.

## Your sessions and sensitive actions (*Implemented*, Phase 2, [#64](https://github.com/fkitsantas/AKROGON/issues/64))

**The page `/account/sessions`** lists the signed-in person's own sessions that are still valid: when each started, when it was last used, and which one is this browser. It works without JavaScript and is a list, not a table, so it fits at 320 px. Akrogon stores no browser, device or address detail with a session, so none is shown; adding any would need a new column and a privacy decision first. The page carries each row's own id (a random UUID) in the button's form, never the token or its hash.

- **End one, or all the others.** Each is a Server Action (no `redirect()`), and its service function takes the person from the session cookie itself and deletes only rows with that person's `user_id`. Another person's id, an unknown id and text that is no id all change nothing, record nothing and give the same answer. Ending this browser's own session also clears its cookie. Each real change and its history entry (`auth.session.ended`, `auth.sessions.others.ended`, no token in either) are one transaction.
- **Two sessions of one person pressing "end all the other sessions" at once may end each other and leave none.** That fails safe: the person signs in again. It never leaves more than one.
- **Guard.** `requirePerson()` in `src/modules/auth/session.ts` means "a valid session, and nothing more". It gives no access to the lodge's records, only to the person's own sessions. `tests/guards.test.mjs` counts it as a guard only from that module, and fails if an action in `src/app/account` stops calling it.
- An Administrator ending *another person's* sessions is not built: it needs `requirePermission()` and the recent-code rule below, and arrives with the users screen.
- **Who is online** ([#115](https://github.com/fkitsantas/AKROGON/issues/115), *Tested locally, not on a host*; database tests pass on all five servers). A pill at the bottom right of the members' area lists the other signed-in people who share at least one open body with the viewer. A person's bodies are the bodies of the offices they hold now (the Administrator office alone belongs to no body) and the bodies where they are an active or honorary member (`memberBodies` in `src/modules/members/access.ts`); a person in no body sees nothing and is not listed. Each person is listed once, by style and name when linked to a member record (`styledName`: "Bro." for a viewer in the lodge, "Comp." for a chapter-only viewer, until #94 P4 gives the real style), else by the offices they hold; never an address or an id. Only each person's last contact is stored (the `presence` table: `seen_at`, written at most once in 15 seconds, cleared by a beacon when a page is left, online for 60 seconds) and there is no history. A poll never extends a session's idle time. Each person may turn on "Appear offline" on Your sessions (`presence.appear_offline`, off by default, audited as `auth.presence.hidden` and `auth.presence.shown`). The code is in `src/modules/presence`. The endpoint `/api/presence` answers only a signed-in session, from the same site, and are never cached; a person in no body gets 403.

**The recent-code rule.** `requireRecentCode()` in `src/modules/auth/session.ts` is the one place that says "the person entered a code in the last 15 minutes" (`FRESH_MS`). A session starts only when a code (emailed, or from the recovery file) is entered, so the session's start is the time of the code. It refuses with the error code `SIGN_IN_AGAIN` (a page tells that apart with `needsSignInAgain()` and says "sign in again"), or with `FORBIDDEN` when there is no person. A service function calls it itself, after its permission check; a button that is hidden is not the rule. Actions that must use it, as they are built:

| Action | Phase |
|---|---|
| Making the first Administrator (today's button and the wizard's last step) | 1: `src/modules/offices/bootstrap.ts` still holds its own copy of the check, to be replaced by one call |
| Transfers and handovers of offices, ending an office assignment | 2 |
| Changing who holds a permission, editing an office's permissions | 2 |
| Ending another person's sessions (Administrator) | 2 |
| Changing the session lengths below | 2 |
| Adding or removing a passkey or any other sign-in method | 2 (built for passkeys) |
| Saving, changing or showing mailbox credentials | 5 |
| Exports of member or finance data, and downloads of a backup | 2 to 5 |

## Passkeys (*Implemented*, [#147](https://github.com/fkitsantas/AKROGON/issues/147); the database tests are written and not yet run; not tried in a real browser or on a host)

A passkey signs a person in instead of the emailed code. It identifies a user and **gives no access**: permissions still come only from office assignments and membership. The emailed code and the recovery file stay as the fallback, so losing every passkey locks nobody out.

- **Where:** `src/modules/auth/passkeys.ts` (services), `src/modules/auth/webauthn.ts` (the checks, pure), `src/app/_ui/passkey-browser.ts` (the browser's half), the "Passkeys" section of `/account/sessions`, and "Or use a passkey" on `/sign-in`. Tables `passkeys` and `passkey_challenges`. Both need JavaScript and a browser with passkeys; without them the page is the code form alone. Renaming and removing are plain forms.
- **No library:** the checks use `node:crypto` (ES256 and RS256; a small CBOR reader; attestation "none", so the make of the authenticator is neither checked nor required). `@simplewebauthn/server` is pure JavaScript, but its tree (X.509 and ASN.1 packages, CBOR, fetch) serves attestation statements we do not use. The earlier plan named it; this replaces it, and `webauthn.ts` should be reviewed by someone who knows WebAuthn before the first release that carries it.
- **Relying party:** the host name of the request, which must be one of the lodge's web addresses (`hosts` in `config.json`); the origin is `https://` plus that host, and anything else is refused. A passkey made at one address does not work at another.
- **What is checked:** the type, the challenge this server issued (found by its hash, 5 minutes, taken once by a conditional update before anything else, so a wrong answer burns it), the origin, not embedded in another site, the relying party hash, the person present and verified (user verification is required), the signature over the authenticator data and the hash of the client data, and that the user handle, when sent, is the credential's user. Passkeys are discoverable, so sign-in asks for no address and says nothing about whether one is known.
- **Counter:** raised by a conditional update from the value read, so of two sign-ins with one count one wins. A counter that does not go up while either value is not zero refuses the sign-in and writes `auth.passkey.refused`; authenticators that always send 0 are accepted. The passkey stays until its owner removes it. **Lockout:** a passkey whose counter went back keeps being refused, including when it is the genuine one (a device restored from a backup, say). The person signs in with an emailed code, removes that passkey and adds it again; both need the recent code. There is no other reset.
- **Flags and encoding:** user presence and verification are required; reserved flag bits, and BS without BE, are refused; BE is stored at registration and a sign-in that says otherwise is refused; an extensions map (ED) must be exactly one map ending at the end; the attestation object must end at its end and name a format (ignored); RS256 keys are measured after import (2048 to 4096 bits, e 65537); a sign-in must send the user handle; base64url must be in its one canonical spelling. The same credential id registered by two people at once gives "already saved" to the second.
- **Recent-code rule:** adding and removing need `requireRecentCode()`; naming needs a session only. **A passkey sign-in is not a recent code** (the stricter default, until the owner says otherwise): `sessions.method` records how a session started (`code`, for the emailed code and the recovery file, or `passkey`), and a passkey session has no `codeAt` (the time a code was entered; `signedInAt` stays the real start), so every freshness rule refuses it until a code is entered. Session length, the list of sessions, the known browser and the data export read the session row, not `codeAt`. Someone who holds a signed-in device with a passkey cannot add or remove passkeys, or do anything else that needs a recent code, without the mailbox.
- **Limits (*provisional*):** 10 passkeys a person; 10 registrations started an hour by one person; 20 sign-ins started an hour by one browser (its own cookie `__Host-akrogon_passkey`, which opens nothing), and 120 an hour for the installation. A stranger who drops the cookie each time can still use up the 120 and close only the passkey route (the page says "Passkeys are busy just now. Use the emailed code."); the code remains. Each takes its turn on `sign_in_gate`, as the codes do.
- **History:** `auth.passkey.added`, `.renamed`, `.removed`, `.refused`, with the name and the id of the row only: never the key or the credential id. Change and entry are one transaction.
- **Erasure (#134):** `anonymisePerson` and `cutAccess` delete the person's passkeys and challenges with their sessions. A restore deletes challenges (not passkeys, which are data), and the person's own data export lists passkeys by name and times.
- **Phone apps ([#132](https://github.com/fkitsantas/AKROGON/issues/132)):** the services take the host and the browser's JSON, never a cookie or header, so a mobile API calls the same functions. A native app has its own origin (Android: `android:apk-key-hash:...`), so `relying()` is where it will be added, and the site must then serve `/.well-known/assetlinks.json` and `apple-app-site-association`. Not built.

## Known browser (*Implemented*, [#57](https://github.com/fkitsantas/AKROGON/issues/57))

Without this, anybody who knows an address can use up its 5 codes an hour, and its owner cannot get a code by email for up to an hour. A browser that has signed in to the address before may now ask for 3 more codes an hour (*provisional*), up to 8, and the 60 seconds between sends still apply.

- **The proof is a cookie** `__Host-akrogon_known` (`Secure`, `HttpOnly`, `SameSite=Lax`, host-only, 30 days, *provisional*), set only when a code is entered, never when one is asked for. Its value is `expiry.HMAC`, where the HMAC (SHA-256, key: the **first** login key only, domain-separated from the code hashes) covers the address and the expiry. So the address is not in the cookie, the cookie works for that address only, an expiry cannot be extended, and **a new first key ends every cookie** (the older keys stay listed for codes already sent, but not for this cookie). Nothing is stored in the database, so there is no new table.
- **It never reveals whether an address is known**: every asker gets the same page and the same cookies. The check is made for every address, with the same work whatever the cookie holds, and only raises that address's hourly ceiling inside the same turn on `sign_in_gate` that counts the codes, so the limits stay exact under parallel requests (ten at once give the 6th, 7th and 8th codes one by one and no 9th).
- **It never skips the code.** It decides only whether a code may be *sent*. Signing in still needs the code that was mailed to that address, in the browser that asked for it. The cookie is not a session and opens no page.
- **A stolen cookie** can get 3 extra codes an hour for its one address, 60 seconds apart, to the mailbox of that address. It cannot be used for any other address. Its holder can also tell by the response time whether a code was sent (the timing difference in *Timing* in the security model), and so whether the address's 5 are used up; the page itself says the same to everybody.
- **Limits of this design:** it holds one address per browser (a newer sign-in replaces it, so a person who uses two addresses in one browser is covered for the last only). It does not lift the installation limit of 30 codes an hour: while nobody holds an office, a stranger who uses that up still closes the email route for everybody, and the recovery file is then the way in. Nothing can end one cookie early except a key change; there is no list of cookies to cross out.

## Bodies: a lodge, a chapter, or both (*Implemented* in the code, no chapter screen yet, [#93](https://github.com/fkitsantas/AKROGON/issues/93))

Every office belongs to one body (`lodge` or `chapter`); the Administrator office belongs to the whole installation. Four permissions are about the host and are held through any seat: `backups.manage`, `backups.restore`, `updates.manage`, `database.apply`. The others are held in one body, and the guard will not compile without it (`requirePermission('offices.manage', body)`). What a person holds in a scope is worked out in one place, `heldIn()` (`src/modules/offices/permissions.ts`):

- in a body: the seats of that body and the Administrator's, and only while the body is open (a closed body counts for nothing);
- in `installation`, the scope of the Administrator office and of what belongs to both bodies: everything from a seat of the Administrator office, the host's permissions from any seat, and a permission of a body only when it is held in every open body. With only a lodge that is the lodge's, as before; with both, an officer of one body alone cannot change the Administrator office, its deputies' permissions, its seats or its handovers;
- in `any`, for an id that does not exist: what is held in at least one open body.

A record named by its id is looked up first for its body, and a person who holds the permission in another body is told it is not found, as for an id that does not exist. The Administrator's own set is a written list (`ADMINISTRATOR_PERMISSIONS`); a new permission is not in it unless somebody adds it. Tests: `tests/bodies-units.test.mjs` (the rule, as a table) and `tests/bodies-database.test.mjs` (every exported service function, on a real database).

## The Master Elect's rights (*Implemented*, not *Tested*, [#90](https://github.com/fkitsantas/AKROGON/issues/90))

How the Installation works is in [office-and-handover-model.md](office-and-handover-model.md#the-master-elect-and-the-installation). Here are only the rights.

- **`installation.elect`** is an ordinary permission, held in one body. By default the Master and the Secretary hold it (the First Principal and Scribe E. in a chapter). The Administrator office holds it too, but may use it only while both those seats are empty, and must give a reason. It sets or changes the Master Elect, cancels the plan, and reads the plan page with its addresses.
- **The right to arrange** is not a permission and is stored nowhere. It is worked out from the open plan: the person recorded as Elect of the body's head chair (the Master; the First Principal in a chapter) may arrange the officers, confirm the list, correct an address, send a welcome again, link another meeting, and complete the Installation once its date has come. It gives nothing else, and it ends when the plan is done or cancelled. The Elect may not cancel the plan and sees no member's record. The other Principals Elect have no right to arrange.
- **While an Elect is recorded**, nobody else arranges, not even the Master. With none recorded, the Master or the Secretary may, giving a reason; the Administrator only while both seats are empty, with a reason.
- **Every function checks for itself**, after the locks, and a change needs a sign-in from the last 15 minutes. The menu entry and the Home card come from the person's own chairs and offices and only show or hide.
- **Welcome emails give no access.** The person signs in with their own address as anyone does; permissions come only from the office assignment that starts at the Installation.

## Session lengths a lodge can only make stricter (*Planned*: needs a column)

Today everybody has 12 hours in total and 1 hour idle (above). A lodge must be able to choose less, never more. This cannot be built without a column, and the task forbade one, so it is designed here and left out:

- `lodge_settings.session_hours smallint null` and `lodge_settings.session_idle_minutes smallint null` (null means the default). Bounds when saved: 1 to 12 hours and 5 to 60 minutes. Saved only through the settings service, which needs the permission and `requireRecentCode()`, and records the change in the history.
- **The code takes `min(default, value)`**, so a damaged, zero, negative or too large value can only make a session as long as today's or shorter than the lowest bound. It is read when a session starts (for `expires_at`) *and* when it is used (idle limit and the absolute limit from `created_at`), so tightening takes effect on sessions already open.
- A change to a longer value than 12 hours or 1 hour is impossible by construction; the doc and the form say "at most".
- Migration: a code-first change to `LodgeSettings`, both migration sets, snapshots, and a backup-completeness check (columns of an existing table are covered by it).

## The plan for Phase 2 (as first written)

## Sign-in

One form, no passwords.

1. The person enters an email address.
2. Akrogon sends a code and shows the same message whether or not the address is known. Because registration and login are one flow, a code is sent in both cases, so nothing reveals who is a member.
3. The person enters the code in the same browser.
4. If the address is new, a user is created **with no access**. They see a page saying the lodge must grant it.

### Code rules

| Rule | Value |
|---|---|
| Format | 8 digits from `crypto.randomInt` |
| Storage | HMAC-SHA-256 with a server key over challenge, email, purpose and code |
| Lifetime | 10 minutes, single use |
| Attempts | 5, counted and consumed by a single conditional update so parallel guesses cannot exceed it |
| Binding | A cookie ties the challenge to the browser that asked |
| Replacement | A new code cancels the previous one |
| Limits | Per email, per installation, and per address where the host gives a trustworthy one; held in the database |
| Delivery | Sent during the request, never queued for cron |

The installation-wide limit also stops the form being used to flood strangers or exhaust the host's hourly email quota.

### Honest limits

Email codes are one factor: **whoever controls the mailbox controls the account.** NIST SP 800-63B-4 says email "SHALL NOT be used for out-of-band authentication" ([source](https://pages.nist.gov/800-63-4/sp800-63b.html)), so Akrogon claims no NIST assurance level. Passkeys are recommended for officers soon after Phase 2, and before mailboxes and finance are used for real. The schema allows several sign-in methods per user from the start.

**A loop to avoid:** if an officer signs in with the role mailbox address, losing the mailbox locks them out, and handing it over hands over their account. Sign-in must use a personal address, and Akrogon refuses addresses registered as role mailboxes.

### Build or use Better Auth

| | Own implementation (recommended) | Better Auth 1.7 |
|---|---|---|
| For | Small, fits the office model, works with MikroORM | Active, MIT, has passkeys and codes |
| Against | We carry the security burden | No MikroORM adapter among those checked, so a second data layer. Codes stored in plain text by default. [Twelve advisories in November 2026](https://vercel.com/kb/bulletin/better-auth-november-2026-security-release), including a race on the code attempt limit |

If approved, the implementation stays small, gets race tests on every database, and has an external review before release. Passkeys use `node:crypto` for the signatures and no library (see *Passkeys* above).

## Sessions

- A 32-byte random token; only its SHA-256 hash is stored.
- Cookie: `Secure`, `HttpOnly`, `SameSite=Lax`, host-only.
- Checked against the database on every request. A new token is issued at sign-in and when permissions change.
- Proposed limits, configurable downwards: members 30 days in total and 14 idle; anyone holding an office 12 hours in total and 1 hour idle.
- Sensitive actions (transfers, mailbox credentials, exports, permission changes) need a code entered in the last 15 minutes.
- Users can see and end their sessions. An Administrator can end anyone's.

## Permission model

A permission is `resource.action`, such as `members.view`, `finance.approve` or `mailbox.send`. The list is defined in code beside the module that enforces it. Lodges choose who holds each; they cannot invent new ones.

A user's permissions come from exactly two places:

1. **Active office assignments.** Each office grants a set. Deputies receive the subset the lodge configures.
2. **An active membership record** linked to the user, which grants the basic member set (from Phase 4).

There are no grants to individuals. "Administrator", and any custom role, is an office with its own history and handover. One mechanism means one thing to revoke and one to audit.

### Rules

- Deny by default. Verifying an email grants nothing.
- Computed from the database for each request, so revocation is immediate.
- **Record scope matters.** `mailbox.view` applies to the mailboxes of the offices you hold, not to all. Members can see their own record without `members.view`.
- **Administrator does not mean "sees everything".** Welfare, mailbox contents and finance are not in the Administrator's default set. An Administrator can grant them, which is audited and notified to the Master.
- You cannot grant a permission you may not administer, approve your own request where approval is required, or remove the last Administrator.

### Default offices

Sets are starting points that a lodge can edit.

| Office | Main permissions |
|---|---|
| Administrator | Settings, users, offices, permissions, modules, backups, mailbox configuration (not contents) |
| Worshipful Master | View members and meetings; approve transfers |
| Secretary | Members, meetings, minutes (`minutes.manage`: write, confirm and correct them, set the degree that may read them; reading follows the degree rule of files, for everyone), documents, clearance (`clearance.manage`: record and withdraw requests; plan: `docs/research/plan-clearance.md`), own mailbox |
| Treasurer | Finance, financial status of members (`clearance.state`: says on a clearance request whether the member is indebted; the Treasurer never states it for himself), own mailbox |
| Almoner | Welfare, own mailbox |
| Membership Officer | Candidates, enquiries |
| Others | View meetings; office tasks |

## Invitations

An invitation is a single-use, expiring, hashed token tied to one email and one purpose. Opening the link does nothing by itself, because mail scanners follow links; the person must sign in with that same address and accept.

## Seating by the Administrator (#143)

Seating is not giving permissions (owner's decision, 10 December 2026). Whoever holds the Administrator office may seat OTHER people in any office of a body, even one that carries permissions the Administrator office lacks (the list `NOT_FOR_ADMINISTRATOR`). They may never seat themself in such an office, and nobody may seat anyone into the Administrator office beyond what they hold. Every other officer keeps the full ceiling when seating, and ending a seat and changing what an office carries keep it for everyone. The history entry names the Administrator who seated, and the Master and the Secretary of the body get a notice. Residual risk: an Administrator who controls a second address can seat that address in such an office; the entry and the notice make it visible, they do not prevent it.
