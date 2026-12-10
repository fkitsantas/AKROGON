# Mailboxes with drafts to approve: a work plan

**Status: planned.** Written on 10 December 2026 for Phase 5 (issue #86). The design is [mailbox-approval-design.md](mailbox-approval-design.md) and [../mailbox-architecture.md](../mailbox-architecture.md); the office side is [office-sections-plan.md](office-sections-plan.md). This page only orders the work. Where it differs from the design it says so. Built so far: steps 1, 2 and 3, and the services of step 4 (below; the Inbox screens are not built). Test connection now tries both the sending and the receiving login. Ports are fixed: IMAP 993; SMTP 465 or 587; port 25 and plain 143 are refused. A resolved address must be public (deny by default: net-check.ts). Test connection is allowed once in 30 seconds per mailbox. Grants: `mailbox_grants`, levels 1 to 3 to another office of the same body, given by `mailbox.manage` with a sign-in from the last 15 minutes; the four `mailbox.*` level permissions are now body permissions (the Administrator holds none of them); `mailbox.view` is enforced now by every read service (`store.ts`), `mailbox.manage` by the grants; `.draft`/`.send` arrive with steps 5 and 6. The owner accepted the seven defaults below on 10 December 2026. status words are in [acceptance-criteria.md](../acceptance-criteria.md).

## Goal

The Secretary's office has a real mailbox (made in cPanel). Akrogon shows it to the people who may see it, lets the Assistant Secretary write drafts, and sends a draft only after the Secretary approves exactly that text. Nothing is sent twice by itself. Mail is fetched by short jobs, never by a permanent worker. A mailbox password never leaves the server.

## What is reused, and the one new library

- **Sending: nodemailer 10.6.4**, already a dependency, pure JavaScript. `src/platform/mail.ts` gets a sibling `sendMessage` (step 6) with the same TLS rules.
- **Receiving: ImapFlow** (step 4), the IMAP client by the author of nodemailer. Pure JavaScript, no native binary, promise based, handles UIDVALIDITY, MOVE and SEARCH. Writing an IMAP client ourselves is thousands of lines and a security risk; there is no IMAP in Node's standard library. Added in step 4, after the check recorded under "Step 4: what was checked and built".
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

## Step 4: what was checked and built (10 December 2026)

**ImapFlow 2.12.2, pinned exactly, checked after `npm install imapflow --ignore-scripts`.**
- Licence: MIT. Its 23 other packages are MIT, one ISC (split2), and `@zone-eu/mailsplit` is "MIT OR EUPL-1.1+", used under MIT. All are compatible with AGPL-3.0-or-later.
- Dependencies, all pure JavaScript: mailsplit, libmime, libbase64, libqp, encoding-japanese, iconv-lite, safer-buffer, pino (with its helpers atomic-sleep, on-exit-leak-free, pino-abstract-transport, pino-std-serializers, process-warning, quick-format-unescaped, real-require, safe-stable-stringify, sonic-boom, thread-stream, @pinojs/redact, split2), socks, ip-address, smart-buffer. No package has an `optionalDependencies`, an install script or a `gypfile`, and none of the 24 folders holds a `.node`, `.wasm`, `.so`, `.dylib`, `.dll` or `binding.gyp` file. `npm audit --omit=dev`: 0 vulnerabilities. The release build's own check (`scripts/build-release.mjs`, native files) still has to be run on a release: NOT run here.
- Logger: ImapFlow is made with `logger: false`, which does not create its default pino logger, so nothing it would say is written anywhere. (pino is still loaded by ImapFlow at start; it writes nothing.)
- It has no mail parser: it decodes the transfer encoding and character set of a part it downloads. Only that part (the first text/plain, at most 4 KB) is read, for the 160-character preview.

**Built.** `src/platform/imap.ts` (`withImap`: port 993 only, TLS, certificate checked, connection to the resolved public address with the name kept for the certificate, as `verifySmtp`; errors leave as a fixed code), `resolvePublic` in `net-check.ts` (shared with `verifySmtp`), tables `mailbox_folders`, `mailbox_threads`, `mailbox_messages` (migration `mailbox_mail`, both families, in the backup), `parse.ts` (pure), `sync.ts` (job `mailbox.sync`, scheduled by the tick: one job a mailbox every 5 minutes, 15 after three failures in a row, an hour after six; a run has a 15-second deadline and at most 3 batches of 100; UIDVALIDITY change keeps the rows and matches them again by Message-ID hash; retention of 2 years and 50,000 messages, at most 500 removed a run), `store.ts` (`listThreads` by keyset, `readThread`, `syncState`, `requestSync`; all need `mailbox.view`; a private thread shows only at level 4), `scripts/imap-speed.mjs` (the IMAP speed prototype; `npm run imap:speed`). Removing a mailbox also removes the headers and previews fetched from it.

**Screens (built after the owner accepted the defaults).** `/mail` (the mailboxes the person may read, per body), `/mail/<mailbox>` (conversations, newest first, 50 at a time with an "Older conversations" link, Check now, last-checked time and a banner when the server is not answering) and `/mail/<mailbox>/<thread>` (the messages with a plain-text preview). Read only, `no-store`, no JavaScript needed (Check now is a plain form), shared `_ui` parts, no new CSS. **No message is drawn as a web page**: bodies are not fetched or kept, so there is nothing to put in the sandboxed frame yet; the frame (without `allow-same-origin`) belongs to the step that fetches a body. The menu shows Mail to an office holding `mailbox.view`; a person who only has a grant opens `/mail` directly (the menu reads no grants yet). An archived office's mailbox is not synced, asked, stored into or listed, and resumes when the office is restored.

**Not built, and the limits.** Attachments, opening a whole message, the sandboxed HTML frame, search, marking a thread private and the folders list (INBOX only). A message deleted on the server stays until retention removes it. The first sync reads from the oldest message forward (not the newest first). Only a real mail server can prove the IMAP conversation: run the prototype against the owner's host before relying on it. Only parts of this ran: see the work's report.

## Steps 5 and 6, first slice: drafts, approval and sending (10 December 2026)

Built: tables `mail_drafts` and `mail_outbox` (migration `mail_drafts`, which also keeps the sender's Message-ID of each fetched message, so a reply can name it); `draft-content.ts` (pure: checks, hash, cautions), `drafts.ts` (create, save, submit, recall, return, approve, withdraw, release, resolve uncertain, list, read), `send.ts` (the job `mailbox.send`), `sendMessage` in `platform/mail.ts`, screens under `/mail/<mailbox>/drafts`. Mail goes only through the job, run by the tick, never from a request.
- Levels: 2 writes and submits drafts of its own office; 3 approves, returns, withdraws, may edit a submitted draft, and sees every draft; 4 sees drafts of private threads. A draft belongs to the office. The Secretary's own draft needs no approval and is queued at once (owner, #86), with the same 15 seconds.
- Approval is of one revision and its hash (mailbox, To, Cc, subject, text, the message answered). The outbox row gets the Message-ID and Date at approval. Undo = withdraw while the outbox is `queued` or `held`; from the claim on it cannot be stopped. The job runs at the first tick after 15 seconds, so with cron every 5 minutes sending takes up to about 5 minutes (the screen says so).
- The claim (one transaction, mailbox row locked first) re-reads the hash, the approver's right to send (under lock), the mailbox status and the office: if any fails the mail is `held` with a code and a sender releases or withdraws it. A failure known to be before the text was handed over (connection, TLS, login, an address refused) is tried again with a longer wait, six tries, then `failed`. Anything else is `uncertain`: the job is made to throw (so the platform marks it uncertain), nothing resends by itself, and a sender says "delivered" or "send again" (same Message-ID). A `sending` row older than 3 minutes counts as uncertain.
- The history holds ids, states and counts, never an address, subject or text. Drafts, notes and content are sealed to their row and column.
- **Safeguards (second slice, migration `mail_safeguards`):** a draft remembers the newest message of its conversation (`base_seq`); approving or sending the Secretary's own draft needs the approver to have read anything newer (the screen shows it and the button says "I have read the new messages"), and the claim holds the mail (`NEW_MESSAGE`) if one came in after the approval; a sender releases it, having read it. A mailbox that has sent 30 in the last hour puts the next one off by 10 minutes (the cap is a constant, not yet a setting: the owner is asking the host). The job `mailbox.append` saves a copy in the Sent folder (the folder the server calls Sent, else a common name; it first looks for the Message-ID so a host that files sent mail itself is not copied twice) and is asked for again for 3 days after a failure. Whoever may send, the approver and the author get a notice in Akrogon when a mail is held, given up or of unknown outcome (office name only, no text); the last two are also emailed, through the existing `notice.email` job. Automatic mail (Auto-Submitted other than `no`, Precedence bulk/junk/auto_reply, mailer-daemon and postmaster senders) is marked at sync (`automatic`) and does not count as a newer message, for approval or for the hold. **Revisions (migration `mail_revisions`):** `mail_draft_revisions` keeps a sealed copy of the draft when it is submitted, edited by someone other than its author, returned and approved; the draft page shows the approver, and afterwards the author, a word-level difference between what was submitted and what is to be sent (`draft-diff.ts`), and a record of the copies.
- **Not built (shortcuts):** attachments; the editing lease; notes on submit; a linear-space diff (texts over 4 million word-pairs are shown as replaced); the screen's countdown (it is a plain page: "withdraw until it starts"); the HTML part of the mail (plain text only). The delivery and the Sent copy are untested against a real server: they need a mail server on a public address.

## Deleting mail (owner's rule on #86, 10 December 2026)

Akrogon downloads mail and never deletes it on the server by itself. **Sync is read-only**, and **retention removes only Akrogon's own copies** (two years, 50,000 a mailbox). The server changes only when a person in Akrogon asks to delete a message or a conversation.

- Who: level 3 (`mailbox.send`, the Secretary's level), because it changes the mail server and cannot be undone from Akrogon. A private conversation, as to read it, needs level 4. The screen uses the shared Confirm.
- At once, in one transaction with its history entry (ids and a count only; no subject or text), after the mailbox row is locked: the messages get `deleted_at` and `delete_state` = pending and are hidden (lists, threads, previews, the newer-message hold). A conversation with none left is not listed. The row stays: its Message-ID hash is what stops a later read from bringing the message back, even after the folder's UIDVALIDITY changes.
- The job `mailbox.delete` (`delete.ts`; a run takes up to 25 messages at one connection, 15 seconds) finds the one UID by the folder's UIDVALIDITY and compares its Message-ID hash (`delete-plan.ts`: same, later, other, gone) before acting. Then: move to the Trash folder (special-use `\Trash`, else a common name), or with no Trash flag `\Deleted` and `UID EXPUNGE` that UID only. A server with neither MOVE nor UIDPLUS is refused (`NO_SAFE_DELETE`): ImapFlow's move without MOVE falls back to a plain EXPUNGE, which would remove other messages someone flagged in another mail program.
- A failure that may pass is tried again by the tick every 10 minutes, 6 times. Then the message is `failed` with a fixed code, stays hidden, the screen says how many are still on the server, the owner office's holders and the person who deleted it get an in-app notice (`mail.deletefailed`, not emailed, no text of the mail), and a sender can try again.
- shortcut: INBOX only, like reading; a copy already in another folder or in Trash is not touched by Akrogon.

## Attachments on drafts (10 December 2026)

- Added to a draft by someone who may edit it (the author's office at level 2, a sender on a submitted draft). Up to 10 files and 10 MB in all for one draft. Only document and picture kinds (PDF, Word, Excel, PowerPoint, OpenDocument, text, PNG, JPEG, GIF), told from the extension and the first bytes (`attachment-rules.ts`), never from what the browser said; no program, script, archive or web page. The name is cleaned (no folder, letters, digits and ` ._()-`).
- The bytes are in the file store under `<shared>/files/store/` (`platform/filestore.ts`; outside the web root, mode 0600), never in the database; the table `mail_attachments` has the id, mailbox, draft, size and SHA-256 only. The name and type are in the sealed draft content. So the files are in every backup and restore with the files of the files module (`platform/backup-files.ts` reads both tables), and the daily sweep keeps them (`platform/db/files.ts attachedIds`).
- Part of the approval: the list of files (id, name, type, size, SHA-256) is in the content and so in the approval hash (version 2). Adding or removing a file is an edit: a new revision, and a submitted draft must be approved again. The approver's screen names the files and says to open each; the word diff shows added and removed file names.
- At sending, the claim reads each file and checks its size and SHA-256; a missing or different file holds the mail (`ATTACHMENT_MISSING`). The Sent copy is built from the same checked bytes.
- Served only through `/mail/<mailbox>/drafts/<draft>/attachments/<file>`, which asks `attachmentOf` on every request (the draft level, which includes mailbox.view, the author's office or a sender, and level 4 for a private conversation). Always `Content-Disposition: attachment`, `application/octet-stream`, `nosniff`, a sandbox CSP, never cached; never drawn in a page.
- shortcut: the bytes are not sealed (as for the files module); seal them if a sealing file store is built. Attachments of received mail are not stored or forwarded.

## Clean-up, note, editing lease and handover (10 December 2026)

- Removing a mailbox also removes its drafts, outbox, revisions and attachment rows in the same transaction as its history entry; the bytes of attached files go with the next daily sweep.
- A draft may carry an optional note for the approver on submit (sealed in the draft's note, shown while it waits, never in the history). The approver's "send back" note replaces it, and a new submission clears it.
- Editing lease: one editor at a time. Starting to edit, or any save or change of attachments, takes a lease of 5 minutes on the draft (`editor_user_id`, `editor_office_id`, `lease_until`); every save renews it; others see the office that is editing and the time, and can edit once it has run out. Submitting waits for it and ends it. shortcut: no release button; add one if five minutes of waiting is too long in practice.
- Handover: starting a handover of an office adds a required checklist line for each mailbox the office owns ("Mailbox <address>: login handed over and still working"); it tracks, and never delays the transfer of access.

## Open questions for the owner (recommended default)

1. **Who may connect a mailbox?** Default: only the Administrator (`mailbox.connect`), as the design says; the lodge can give it to the Secretary. 
2. **ImapFlow as the one new dependency in step 4?** Default: yes, after the licence and dependency check above.
3. **Which hosts may a mailbox name?** Default: any public hostname, and the one host named in the installation configuration even if it is the server's own (the cPanel case).
4. **Is the Assistant Secretary an office in the starting set?** It already is. Default: no mailbox rights by default; the Secretary grants them.
5. **Retention.** Default: two years and 50,000 messages per mailbox, as the design.
6. **Is the Secretary's own draft sent without a queue?** Default: yes (design), still with the 15-second Undo.
7. **Loss of `keys.json`.** Saved mailbox passwords must then be entered again. Default: setup already asks the Administrator to keep a copy; the screen of step 2 repeats it.
