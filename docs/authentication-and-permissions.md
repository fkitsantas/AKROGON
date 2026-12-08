# Authentication and permissions

**Status: the Administrator's part is *Tested* in Phase 1, step 7 ([#56](https://github.com/fkitsantas/AKROGON/issues/56)); invitations, members, passkeys and the rest are planned for Phase 2.** It has automated tests on MariaDB 10.11 and 11.4, MySQL 8.4 and PostgreSQL 17 (MariaDB 11.8 only in CI), and has not been tried on a real host, nor with real email. Numbers marked *provisional* wait for the owner's decision 7 in the [roadmap](development-roadmap.md).

## What is built now (Phase 1)

- **Where:** `src/modules/auth` (codes, sessions, the recovery file), `src/modules/offices` (the guard, permissions in code, the first Administrator), the page `/sign-in`. Tables: `users`, `sign_in_challenges`, `sessions`, `sign_in_gate`, `offices`, `office_assignments`, with no database foreign keys ([database-strategy.md](database-strategy.md)).
- **One guard.** `requirePermission(permission)` returns the actor (the person and the office they act in) or refuses. Every service function behind backups, updates, settings, the history and applying database changes calls it itself, and the audit entry gets that actor. Pages ask the same function what to show. A test (`tests/guards.test.mjs`) fails when a Server Action or route handler reaches no guard and is not on its short list of exceptions (health, the tick, the sign-in actions, the maintenance page with its own code).
- **Permissions come only from an active office assignment**, read from the database on every request, so an ended assignment is refused at once. A verified email, or a session alone, gives nothing. The Administrator office has a fixed id in code, and its permissions are in code (`src/modules/offices/permissions.ts`), not yet editable.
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
| Replacement | a new request in the same browser cancels that browser's earlier code. A request from another browser cancels nothing. A code lives 10 minutes and 5 an hour are allowed, which already bounds how many are waiting |
| Sent | only by email (during the request) or through the recovery file. No flag, log line, header, response or file in the release reveals a code |
| Limits (*provisional*) | 60 seconds between sends and 5 an hour for an address; 30 an hour for the installation. An address that holds an office does not use the installation limit and is not blocked by it, so a stranger cannot lock the Administrator out that way. Counts cover a full hour: rows are deleted after 24 hours. They are exact under parallel requests, because each request first takes a turn on one row (`sign_in_gate`) |
| Address | one plain ASCII address, at most 120 characters (the history keeps it in a 120-character name), no spaces, quotes or line breaks. The part before the @ may hold only letters, digits and `. _ + - ' & =`: some mail servers treat `% ! | /` specially |
| Same answer | known and unknown addresses, and a code that was sent or held back, get the same page. See *Timing* in [security-model.md](security-model.md) for the one difference that remains |

A stranger who knows the Administrator's address can still use up that address's 5 codes an hour. The Administrator then signs in with the recovery file.

## Session lengths as built (*provisional*, decision 7)

12 hours in total and 1 hour idle, for everybody, decided by the server from its own clock and the database. A new token at every sign-in. `last_seen_at` moves at most once a minute. Expired rows are deleted while a sign-in request is handled; there is no job. The sign-out button deletes the row. A restore removes every session and code, in the same transaction as the data.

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

If approved, the implementation stays small, gets race tests on every database, and has an external review before release. Passkeys would use SimpleWebAuthn, not home-made cryptography.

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
| Secretary | Members, meetings, documents, clearance, own mailbox |
| Treasurer | Finance, financial status of members, own mailbox |
| Almoner | Welfare, own mailbox |
| Membership Officer | Candidates, enquiries |
| Others | View meetings; office tasks |

## Invitations

An invitation is a single-use, expiring, hashed token tied to one email and one purpose. Opening the link does nothing by itself, because mail scanners follow links; the person must sign in with that same address and accept.
