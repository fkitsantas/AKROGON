# Mailboxes with drafts to approve: a work plan

**Status: planned.** Written on 10 December 2026 for Phase 5 (issue #86). The design is [mailbox-approval-design.md](mailbox-approval-design.md) and [../mailbox-architecture.md](../mailbox-architecture.md); the office side is [office-sections-plan.md](office-sections-plan.md). This page only orders the work. Where it differs from the design it says so. Built so far: steps 1, 2 and 3 (the sending login only is tested; the IMAP test joins in step 4). Ports are fixed: IMAP 993; SMTP 465 or 587; port 25 and plain 143 are refused. A resolved address must be public (deny by default: net-check.ts). Test connection is allowed once in 30 seconds per mailbox. Grants: `mailbox_grants`, levels 1 to 3 to another office of the same body, given by `mailbox.manage` with a sign-in from the last 15 minutes; the four `mailbox.*` level permissions are now body permissions (the Administrator holds none of them); `mailbox.view`/`.draft`/`.send` are enforced when the screens that read and send arrive (steps 4 to 6), `mailbox.manage` is enforced now. The owner accepted the seven defaults below on 10 December 2026. status words are in [acceptance-criteria.md](../acceptance-criteria.md).

## Goal

The Secretary's office has a real mailbox (made in cPanel). Akrogon shows it to the people who may see it, lets the Assistant Secretary write drafts, and sends a draft only after the Secretary approves exactly that text. Nothing is sent twice by itself. Mail is fetched by short jobs, never by a permanent worker. A mailbox password never leaves the server.

## What is reused, and the one new library

- **Sending: nodemailer 10.6.4**, already a dependency, pure JavaScript. `src/platform/mail.ts` gets a sibling `sendMessage` (step 6) with the same TLS rules.
- **Receiving: ImapFlow** (step 4), the IMAP client by the author of nodemailer. Pure JavaScript, no native binary, promise based, handles UIDVALIDITY, MOVE and SEARCH. Writing an IMAP client ourselves is thousands of lines and a security risk; there is no IMAP in Node's standard library. Not added in step 1. Before step 4: check its licence and its own dependencies (it pulls in a mail parser and a logger; a logger must be switched off so that nothing is logged), and that the release check still finds no native file.
- **Sealing credentials.** `docs/security-model.md` (Keys) describes AES-256-GCM with a key id and additional data binding the ciphertext to table, row and column, and `keys.json` already holds the `credentials` keys. **No code used them yet**: the existing email settings are plain text in `config.json`. Step 1 therefore adds the one function pair `seal`/`unseal` in `src/platform/seal.ts` that the security model describes, and the mailbox is its first user. Nothing is copied from the settings.

## Tables

All new, plain uuid columns with indexes and no foreign keys (docs/database-strategy.md), both families, in the backup.

| Step | Table | Holds |
|---|---|---|
| 1 | `mailboxes` | office, address, IMAP and SMTP host, port, username, authentication type (`password`), sealed credential and its key id, status (`active`, `paused`), who and when |
| 3 | `mailbox_grants` | mailbox, grantee office, level 1 to 3 (4 stays with the owner office), who granted, ended at, `active_marker` |
| 4 | `mailbox_folders`, `mailbox_threads`, `mailbox_messages` | as the design: headers, sealed 160-character preview, `seq`, `message_id_hash`, thread, visibility `shared` or `private` |
| 5 | `mail_drafts`, `mail_draft_revisions`, `mail_draft_events` | state, revision, sealed text, notes |
| 6 | `mail_approvals`, `mail_outbox` | approved hash and revision, fixed Message-ID and Date, claim token, status, `active_marker` |
| 7 | `mail_links` | message to member, meeting or task |

## Services (each checks permission itself)

`src/modules/mailbox/`: `service.ts` (connect, replace password, pause, list: step 1), `access.ts` (effective level from office holdings and grants), `store.ts` (the only file that reads message entities; `visibleThreads`), `sync.ts` and `jobs.ts` (jobs `mailbox.sync`, `mailbox.send`, `mailbox.append`), `drafts.ts`, `approval.ts`. Actions and pages stay thin, so a mobile API (#132) calls the same functions.

Errors are `FORBIDDEN`, `NOT_FOUND` (also for a mailbox of another body), `BAD_INPUT`, `ARCHIVED`, `CHANGED`.

## Permissions

- Step 1 adds `mailbox.connect`, a body permission, held by the Administrator office and by nobody else by default. It lets a person connect, replace the password of, pause and remove a mailbox of an office of that body. It gives no right to read any message. The Administrator can still not read a mailbox. This follows the design (section 1).
- Steps 3 to 6 add the levels. The design names `mailbox.view`, `.draft`, `.send` and `.manage` as the owner office's own levels. They are added only with the module that enforces them; `mailbox.view` and `mailbox.send` leave `PLANNED_PERMISSIONS` then.
- The body of a mailbox is the body of its office. The lodge's mailbox and the chapter's are separate, and a grant never crosses bodies (refused at the grant).
- Permission comes only from active assignments and grants, read on every request. Never from a verified email.

## Screens

Step 2: Mailboxes (list, connect, replace password, test connection; the saved password is never shown). Step 4: Inbox (threads, a thread, attachments download). Step 5: Drafts and Approvals queue. Step 6: outbox state and Undo. Step 7: "Set up on my device" and the handover checklist line. All work without JavaScript, `no-store`, WCAG 2.2 AA, plain British English.

## Security rules for the whole work

- A password is accepted in a form, sealed in the service, and never returned: lists say only "a password is saved". It is not in a URL, a log, a job payload, an audit entry or an error text. Errors name a code (`TLS_FAILED`, `LOGIN_FAILED`), never the server's answer.
- The audit entry carries ids and the names of fields changed, never the address, the username or any message content.
- Hosts are validated (a hostname or public address, no URL, no credentials, no private ranges unless the installation configuration allows that one host, as the architecture says).
- TLS is always required and the certificate is always checked.
- Fetch runs only as jobs in the `jobs` table, with a 15-second deadline; no timers, no startup work.

## Steps, each a small pull request

1. **Foundation** (built with this plan): `seal`/`unseal`, `mailbox.connect`, the `mailboxes` table and migrations, the service `connectMailbox`, `replaceMailboxPassword`, `pauseMailbox`, `listMailboxes`, unit tests and database tests.
2. Screens for step 1, and Test connection (SMTP login through nodemailer `verify`; IMAP login after ImapFlow arrives, so step 2 may follow step 4's dependency decision).
3. Grants and `access.ts`: levels, `mailbox_grants`, the guard for "who may do what in a mailbox".
4. Receiving: ImapFlow, folders, `mailbox.sync` job, UIDVALIDITY, threads, Inbox and thread screens, sanitised HTML in a sandboxed frame.
5. Drafts: states, revisions, conflicts, lease, the Assistant's screens.
6. Approval and sending: content hash, the claim under lock, the outbox, `uncertain`, Undo.
7. Sent copy, resolving `uncertain`, handover checklist, "Set up on my device", backup of `shared/mail-attachments`, search, rules.

## Open questions for the owner (recommended default)

1. **Who may connect a mailbox?** Default: only the Administrator (`mailbox.connect`), as the design says; the lodge can give it to the Secretary. 
2. **ImapFlow as the one new dependency in step 4?** Default: yes, after the licence and dependency check above.
3. **Which hosts may a mailbox name?** Default: any public hostname, and the one host named in the installation configuration even if it is the server's own (the cPanel case).
4. **Is the Assistant Secretary an office in the starting set?** It already is. Default: no mailbox rights by default; the Secretary grants them.
5. **Retention.** Default: two years and 50,000 messages per mailbox, as the design.
6. **Is the Secretary's own draft sent without a queue?** Default: yes (design), still with the 15-second Undo.
7. **Loss of `keys.json`.** Saved mailbox passwords must then be entered again. Default: setup already asks the Administrator to keep a copy; the screen of step 2 repeats it.
