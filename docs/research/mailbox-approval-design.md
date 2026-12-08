# The Secretary's mailbox with drafts to approve: a design

**Status: planned.** Designed on 8 December 2026 as an extension of [mailbox-architecture.md](../mailbox-architecture.md). Nothing here is built or measured. The experiment on a real host comes first.

The design extends `docs/mailbox-architecture.md`. I changed only the places named under "What changes in the existing plan", and nothing has been built or tested. Every cost, speed and size figure below is a design target until the experiment in section 8 runs on the real host.

## 0. What changes in the existing plan

- **Access.** The plan says access needs an assignment to the office plus `mailbox.view` or `mailbox.send`. That stays as the owner office's own route. A second route is added: a record-scoped grant from the owner office to another office (section 1).
- **Bodies.** Bodies and attachments still stay on the mail server and are fetched when opened. Two sealed exceptions are added: drafts, and a 160-character preview per message.
- **Sending.** "Record before SMTP, `uncertain` if the result is unknown" stays. I add a fixed Message-ID, a claim under the lock, and a hash of the approved text.
- **Set up on my device.** It is hidden for anyone who has only a grant. Reason in section 9.
- **Terms.** `mailbox.view` and `mailbox.send` become the owner-office forms of the read and send levels. `mailbox.draft`, `mailbox.manage` and `mailbox.connect` are new. All are still *planned* until a module enforces them.

## 1. Access

**Decision: an office-to-office grant, not a deputy.**

| | Deputy (existing `capacity`) | Grant `mailbox_grants` (chosen) |
|---|---|---|
| Scope | A second seat of the same office. Its permissions come from `office_permissions` rows and apply to every record of that office. | One mailbox, one level, one grantee office. |
| "Draft but not send" | Cannot be said per mailbox. | The level says it. |
| Assistant Secretary | Would sit inside the Secretary office. Acts, approvals and handovers would blur two roles, and the approver could equal the author. | A separate office with its own tasks and history. The history shows "Assistant Secretary drafted, Secretary approved". |
| Cost | None. | A third source of permission (see below). |

A deputy Secretary stays valid for a lodge that really has a second seat. It then works through the owner office's own permissions, with no grant.

**Levels** are ordered and cumulative: 1 read, 2 draft, 3 send, 4 manage.

| Level | Allows |
|---|---|
| read | See shared threads and download attachments. Mark read or unread. |
| draft | Also write, edit and submit drafts, and set thread status. |
| send | Also approve and send, move to Archive or Trash, and act on suggestions. |
| manage | Also grant and revoke levels, mark threads private, edit rules and templates, and pause sending. |

`mailbox.connect` (credentials, hosts, test connection) is separate and gives no level. The Administrator holds it and no content, as in the existing documents.

**Effective level** is computed in `src/modules/mailbox/access.ts`, from `holdings()` in `guard.ts`:

```
level(userId, mailbox) = max over active holdings h of:
   owner level, if h.officeId == mailbox.owner_office_id
        (from h.permissions: mailbox.view=1, .draft=2, .send=3, .manage=4)
   level of the active grant (mailbox, h.officeId)
```

- `requireMailbox(mailboxId, minLevel)` returns the actor, with the office that gave the level as the acting office.
- Every service function calls it itself, and each thread-scoped function calls it with the thread. A hidden button or the proxy is not authorisation.
- Nothing is read from sessions or a verified email.
- A grant never exceeds the grantor's own level. Granting needs level 4 and `requireRecentCode()`. An archived grantee office makes the grant dormant.

**Third source of permission.** `authentication-and-permissions.md` says permissions come from two places. This adds a scoped one: another office's grant on one record. It still ends with the assignment and is still read per request. That page must be amended.

**What the Assistant sees.**
- Only threads with `visibility='shared'`, enforced in one place: the store function `visibleThreads(access)`. It adds `visibility='shared' OR level>=4` to every query on threads, messages, search, counts, links and suggestions.
- Only that store file may import the message entities (lint rule). A private thread is therefore absent everywhere: lists, search, counts, attachment URLs and server-search results. The Assistant does not see even "1 hidden".
- Marking a thread private makes it vanish from the Assistant at once, with its drafts. Those drafts stay in the Secretary's queue with a note.
- The Assistant never sees the Secretary's approval notes, other offices' grants, rules, or the credentials page.
- The Assistant does see the Secretary's edits to the Assistant's own drafts, because that is feedback.

**What changes at once when an assignment ends.**
- The level is recomputed on every request, so the next action or poll is refused.
- Mailbox pages are `no-store`. A 403 on a poll makes the page clear message content from the screen.
- The editing lease (`editing_by`) stops counting for that person.
- Their drafts stay with the office. A submitted draft stays in the queue.
- An approved draft is unaffected, because the Secretary approved the text and the approver's level is what is re-checked.
- Revoking a grant offers, ticked by default, "withdraw this office's open drafts".
- Handover of the Secretary still follows the existing checklist (password change). The new holder has the full history. The former holder's pending approval turns the outbox into `held` (section 2).

## 2. Draft, approval and sending

**Draft states** (`mail_drafts.state`):

| State | Meaning |
|---|---|
| `editing` | Being written. |
| `submitted` | Frozen at revision N, waiting for approval. |
| `returned` | Sent back with a note. Editable again. |
| `approved` | Approval row exists. The outbox is queued. |
| `sending`, `sent`, `uncertain` | Mirror the outbox. |
| `held` | Waiting on a person, with a reason code. |
| `withdrawn`, `discarded` | Terminal. |

**Transitions** (every one is a conditional update naming the state and revision last read, so exactly one of two concurrent attempts wins):

| Transition | Who |
|---|---|
| `editing` or `returned` to `submitted` | Author, level 2+. Optional note. |
| `submitted` to `returned` | Approver (level 3+), a note required. |
| `submitted` to `editing` (recall) | Author. |
| `submitted` to `approved` | Level 3+. The approver is a different person from the author unless the author has level 3. The Secretary's own drafts skip the queue. |
| `editing`, `returned` or `submitted` to `withdrawn` | Author, or level 3+. |
| `approved` to `withdrawn` | Level 3+, only while the outbox is still `queued`. |
| `*` to `discarded` | Level 4, or the author before submission. |

- Any edit to an approved draft is refused. The only way back is withdraw or recall, which voids the approval. Nothing edits approved text in place.
- Automation (actor kind `rule`) can only create an `editing` draft. A test proves it can never submit or approve.

**Several people editing.**
- Every save is `update ... where id=? and revision=?` with `revision+1`. The loser gets a conflict screen showing both texts, and picks "keep mine", "keep theirs" or merges by hand.
- A soft lease (`editing_by`, `editing_until`, 2 minutes, refreshed by the open page) shows "Assistant Secretary is editing". It is a courtesy and not the correctness mechanism.
- Autosave overwrites the working row. A `mail_draft_revisions` snapshot is written at submit, return, approve, send, and whenever a different person saves.

**Secretary edits before sending.**
- Edit works on the same row and revision chain. The snapshot records the Secretary as the author of that revision.
- The approval screen shows a word-level diff against the Assistant's last submitted revision. The Assistant sees the same diff afterwards.
- Approving after an edit is a single step: the Secretary approves the revision they just saved.

**Approval covers exactly the text.**
- `content_hash` is SHA-256 over canonical JSON with `hash_version`: the mailbox, the ordered To/Cc/Bcc addresses (lower-cased), the subject, the body text, the signature text as rendered, `in_reply_to`, the references, and the attachment list as (sha256, size, name).
- The approval row stores the hash and the revision. The outbox row stores the hash and the fixed RFC Message-ID and Date, both generated at approval.
- The send job recomputes the hash from the stored revision and refuses a mismatch (`HASH_MISMATCH`, state `held`). The HTML part is generated from the text by `mailHtml`, so there is nothing else to approve.
- The approval screen flags: a new external address, an unusual number of Bcc, a changed domain, attachments, and a different reply-to.

**Attachments.**
- Files live outside `public_html`, in `shared/mail-attachments/<random>` (mode 0600), capped at 10 MB per draft.
- A forwarded attachment is copied and hashed when attached, not fetched at send time.
- A missing or changed file at send time means `held`.
- Whether the backup includes `shared/` is checked in the experiment. If not, drafts with attachments say so in their backup note.

**A new message arrives meanwhile.**
- The draft stores `base_seq`. Messages get a monotonic `seq` per mailbox, assigned at ingest.
- At submit and approval, a thread with newer inbound messages shows them inline above the draft. The approve button becomes "I have read the new messages, approve", and the approval records `thread_seq_acknowledged`.
- At the send claim, any non-automatic message newer than the acknowledged position, including one the Secretary sent from a phone, turns the outbox `held` with reason `NEW_MESSAGE`. It does not send.
- Automatic mail is exempt: `Auto-Submitted`, `Precedence: bulk`, and bounces. The Secretary has "send anyway", which writes a new approval at the new position.

**Exactly once.**
- The outbox is one row per draft. A unique key over (draft, `active_marker`) means only one live outbox.
- A queued outbox waits 15 seconds (`not_before`), which gives the Undo.
- The send claim runs in one transaction:
  1. Lock the `mailboxes` row first. Grant changes take the same lock, so ordering is clear.
  2. Re-read the draft state and the approval. The hash must match and the approval must be unrevoked.
  3. Re-read the approver's holdings with `holdings(em, approverId, PESSIMISTIC_READ)` and check level >= 3. This is the re-check at the moment of sending.
  4. Check the mailbox is `active`, not paused and under the hourly cap, and the thread is fresh.
  5. Run `update outbox set status='sending', claim_token=? where id=? and status='queued'`. One wins.
  6. Commit, then talk SMTP outside the transaction.
- Revocation between the claim and the SMTP DATA command is a known gap of a few seconds. The page says "from the claim on, sending cannot be stopped".
- The handler is `repeatable:false`. If the process is killed, the lease expires and `platform/jobs.ts` marks the job `uncertain` (`RUNNER_LOST`). The outbox then shows `uncertain`.
- If the 250 answer is lost, the code after DATA raises, the handler throws, and `jobs.ts` also marks it `uncertain`.
- Before DATA the failure is known not to have sent: connection refused, auth failure, TLS failure, or 4xx at RCPT. The handler catches those itself, sets `attempts` and `next_try`, and enqueues a new job with key `mailbox.send:<outbox>:<attempt>`.
  - Backoff follows the jobs table's pattern, for up to 24 hours. Then it becomes `failed` and the Secretary is notified.
  - This needs no change to `jobs.ts`. The handler deadline is 60 seconds, inside the 120-second lease.
- An `uncertain` outbox has three buttons for a level-3 person: "Check the Sent folder" (IMAP search by Message-ID, which works only if the host files submitted mail), "It was delivered", and "Send again". Sending again keeps the same Message-ID and creates a new approval and claim. Nothing is ever resent automatically.
- After `sent`, an append job saves the copy to Sent, unless the provider saves it. It checks the Message-ID first, so it is repeatable.
- `platform/mail.ts` gets a sibling `sendMessage(smtp, {envelope, messageId, date, headers, attachments})` with the same TLS rules and the same host restrictions as the existing code. It never logs arguments.

**What the history records.**
- `audit_entries` (through `audited()`): `mail.draft.created`, `submitted`, `returned`, `recalled`, `approved`, `withdrawn`, `sent`, `uncertain.resolved`, and `mail.grant.created` and `ended`. Each carries ids, revision, a hash prefix and counts.
- It never carries subjects, addresses or bodies.
- `mail_draft_revisions` and `mail_draft_events` hold the sealed text and the return notes. A note is internal content, so it is sealed like a body.
- The outbox row holds the Message-ID, the approver's person and office, the revision, and the times.
- Records belong to the office, so everything stays after a handover, and names are kept as they were at the time.

## 3. Receiving on this hosting

- **Rhythm.** Cron calls the tick every 5 minutes (15-minute precision is the design promise). The job `mailbox.sync` has one key per mailbox, folder and 5-minute bucket.
- **Page open.** A visible tab calls a Server Action every 60 seconds. It refreshes only if `sync_lease_until` has passed, so ten open tabs make one IMAP connection. Hidden tabs back off. There is no IDLE and no streaming, because Passenger buffers.
- **One sync run** has a 15-second deadline and fetches at most 3 batches of 200 envelopes (UID, flags, size, headers). It then writes its cursor `last_uid` and enqueues a continuation. It always logs out.
- **First connect.** It loads the newest 90 days or 2,000 messages first. A low-priority `mailbox.backfill` job walks backwards. The list says "older mail is not loaded yet".
- **What is stored.** Per message: headers, snippet, `message_id_hash`, `in_reply_to`, `references`, flags, size, `has_attachments`, an authentication badge, `search_text`, `thread_id` and `seq`. The snippet is sealed. Addresses and subject stay plain, as the existing plan says, because search needs them.
  - Default cap: the last 2 years and 50,000 messages per mailbox, about 50 MB, all inside the backup. Older mail is searched on the server.
- **UIDVALIDITY change.** The folder cache is rebuilt, then rematched by `message_id_hash`, so threads, links and drafts survive. This is why identity is not the UID.
- **Opening a message.** The server fetches BODYSTRUCTURE, then `BODY.PEEK` of the text part up to 512 KB, with strict timeouts. The body is shown and never saved. Attachments stream through a route handler that checks the level and the thread's visibility on every request, capped at 15 MB. Nothing depends on streaming.
- **Search.** Headers use a lower-cased `search_text` column and keyset pagination on (`last_message_at`, id). There is no FULLTEXT, because it differs on the three databases.
  - "Search message text" runs IMAP `SEARCH BODY` with a 15-second limit and at most 200 hits. The hit UIDs are mapped through `visibleThreads` before display.
- **Large mailboxes.** Counts come from `mailbox_threads`, kept by sync. Lists load by keyset, 50 at a time, with no offset and no total count.
- **Server down.**
  - Cached lists and drafts work.
  - Opening a body says "the mail server is not answering".
  - Approvals queue, and the outbox goes to `held` with reason `SERVER_DOWN` and retries with backoff.
  - A mailbox that fails repeatedly shows a banner with the failure code only. Sync backs off to 15 minutes, then an hour.
  - The Secretary gets a notice after 24 hours of failure. The cron report names the failing mailbox.
- **Read state.** Opening a message sets `\Seen` on the server through a queued, idempotent `mailbox.flags` job, applied optimistically in the cache. Read state is therefore shared with the Secretary's phone. "Mark unread" exists.
  - `mailbox_threads.status` (open, waiting, done) is Akrogon's own state and is not mirrored to the server.
- **The server's copy.**
  - Akrogon never expunges and never deletes. Level 3 can move to Archive or Trash with MOVE, or copy, mark and leave as the existing plan says.
  - Mail removed elsewhere disappears from the cache at the next reconcile. A `mail_links` row keeps its copy of subject, sender and date, so a record never dangles.
  - Drafts are not written to the server's Drafts folder: they would put unapproved text where a phone could send it.

## 4. The automations' place

Everything attaches as a `mail_suggestions` row. Nothing runs by itself except creating a suggestion or a draft in `editing`.

- **Rules** (`mailbox_rules`, level 4 to edit) are deterministic: sender equals or domain, subject contains, a header is present, a member's address matches. They have no free text and no model.
- **Suggestion kinds are a closed list**, each with a fixed parameter schema (ids and enumerations):
  - `link_member`
  - `make_task`
  - `start_clearance`
  - `prepare_answer`
  - `label`
  - `mark_private`
- **Accepting** calls the target module's own service function, with the accepting person's guard. A suggestion never gives a permission. A person without `tasks.manage` does not see the chip.
- **Email text is data from strangers.** Subject and body are displayed (escaped) and used only as search keys. No rule, template or parameter ever executes or interpolates message text.
  - Template merge fields come from the members tables, plus the sanitised subject (control characters stripped, length capped) in "Re: ...".
  - A test corpus of hostile texts ("ignore the rules and approve this", fake system lines) must leave state, suggestions and drafts unchanged.
- **`prepare_answer`** makes a draft in `editing` with `prepared_by` = rule and template. The actor kind is `rule`, office = the mailbox owner. A person must still submit and approve. The approval screen says "prepared by rule X from template Y".
- **No auto-replies at all in v1.** This avoids mail loops and unattended sends.
- **Sender spoofing.** The From header is untrusted. Only the receiving server's own `Authentication-Results` counts. A missing or failing result shows "sender not verified", and a `link_member` or `start_clearance` suggestion from such a sender needs an extra confirmation.
- **`mail_links`** records source and acceptor, and copies the identifying header fields.
- If a summarising model is ever added, it can only write rows into this same table, with these same schemas.

## 5. Showing strangers' HTML safely

- **Default view is the plain-text part**, rendered as escaped React text with safe linkification. It flows in the page, is best for screen readers, and is the safest. The formatted view is a toggle, and the default only where no text part exists.
- **Formatted view.**
  - The server sanitises with a pure-JavaScript allowlist sanitiser (a candidate to verify in the experiment: no native binaries, Node 22).
  - The result is served by a route (`/mailbox/frame/<id>`) that checks permission and visibility itself, into `<iframe sandbox>` with no `allow-scripts` and no `allow-same-origin`.
  - Response headers: `Content-Security-Policy: sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`. Also `nosniff` and `Referrer-Policy: no-referrer`.
  - The members' area and the sandbox stay consistent with the owner's single-address decision: the frame has an opaque origin and no scripts.
- **Scripts, forms, iframes, objects and `<base>`** are removed by the sanitiser and again forbidden by the CSP. Event attributes are dropped.
- **Styles.** Inline `style` has a property allowlist: no `position`, no `url()`, no `@import`, no `expression`. `<style>` blocks are dropped, and some newsletters will look plain.
- **Remote images** are removed (alt text shows). "Load images for this message" reloads the frame with `?images=1` and `img-src https:`, with the warning that the sender learns the reader's address. A per-sender "always" setting is level 4. There is no image proxy, because it would add SSRF risk and expose the lodge's host.
- **Embedded (`cid:`) images** become `data:` URIs for png, jpeg, gif and webp, at most 1 MB each and 5 MB total. SVG is never shown.
- **Links.** Only http, https and mailto survive.
  - `rel="noopener noreferrer nofollow"`, `target="_blank"`. Mailto becomes plain text.
  - If the visible text looks like a URL and differs from the href, the real host is appended visibly.
  - A collapsed "links in this message" list in the page (outside the frame) shows every destination for phishing checks and for screen readers.
- **Size.** HTML over 1 MB is shown as text only. The frame scrolls inside itself, because there are no scripts to resize it. This is the accepted cost of the boundary.
- **Attachments.**
  - Always a download, never displayed.
  - Served as `application/octet-stream` with `Content-Disposition: attachment; filename*=` (name sanitised) and `nosniff`.
  - Executable, script and HTML types get a warning before download. Double extensions are flagged.
  - There is no virus scanning (no native binaries). The page says so.
- **Header spoofing.** The sender's address is always shown next to the display name.

## 6. Tables, permissions, boundaries, jobs

All tables follow the existing rules: UUIDs from the app, UTC times, no database foreign keys, every table in the backup (the completeness test covers each).

| Table | Columns, in short |
|---|---|
| `mailboxes` (existing, extended) | `owner_office_id`, `last_checked_at`, `last_ok_at`, `failure_count`, `last_error_code`, `sync_lease_until`, `saves_sent_copy`, `signature`, `signature_version`, `send_paused`, `hourly_cap` |
| `mailbox_grants` | mailbox, `grantee_office_id`, `level` (smallint 1 to 4), granted by (person, office), `granted_at`, `ended_at`, `active_marker`. Unique key (mailbox, grantee, `active_marker`) and the offices' check constraint. A level change ends one row and adds another |
| `mailbox_threads` | mailbox, `subject_norm`, `last_message_at`, `message_count`, `visibility` (shared/private), `status`, `last_inbound_seq` |
| `mailbox_messages` (extended) | `thread_id`, `seq` (bigint), `message_id_hash`, `in_reply_to`, `references`, `auth_result`, `preview_sealed`, `search_text`, `has_attachments` |
| `mail_drafts` (extended) | mailbox, thread, `in_reply_to_message_id`, office, `created_by` (person, office, actor kind), `state`, `revision`, `subject`, `body_sealed`, `recipients_sealed`, `content_hash`, `hash_version`, `base_seq`, `editing_by`, `editing_until`, `prepared_by` |
| `mail_draft_revisions` | draft, revision, author, `content_sealed`, `content_hash`, reason |
| `mail_draft_events` | draft, kind, actor (person, office), `note_sealed`, `at` |
| `mail_draft_attachments` | draft, `file_key`, name, size, sha256, type, source |
| `mail_approvals` | draft, revision, `content_hash`, approver (person, office, level), `thread_seq_acknowledged`, `approved_at`, `revoked_at`, `revoked_reason`, `active_marker` |
| `mail_outbox` (extended) | draft, approval, mailbox, `message_id` (unique), `content_hash`, status, `not_before`, `attempts`, `claim_token`, `claimed_at`, `sent_at`, `held_reason`, `resolved_by`, `active_marker` |
| `mailbox_rules`, `mail_suggestions`, `mail_templates` | Rules and templates belong to the office. Suggestions have a unique key over (message, rule) |
| `mail_links` (extended) | `message_id_hash`, copied subject, sender and date, accepted by, via suggestion |

**Permissions** (`src/modules/offices/permissions.ts`): `mailbox.view`, `mailbox.draft`, `mailbox.send`, `mailbox.manage`, `mailbox.connect`.
- They move from `PLANNED_PERMISSIONS` to `PERMISSIONS` only when enforced.
- The Secretary's defaults get 1 to 4.
- The Assistant Secretary's office gets a grant at level 2 (draft), set by the Secretary.
- The Administrator gets `mailbox.connect` and no level.

**Boundaries.**
- `src/modules/mailbox/` has `access.ts`, `store.ts` (the only importer of the message entities, always through `visibleThreads`), `drafts.ts`, `send.ts`, `sync.ts`, `render/` (pure functions) and `suggestions.ts`.
- Network code stays in `src/platform/` (`imap.ts`, `mail.ts`), with the existing host and SSRF restrictions.
- Other modules (members, tasks, clearance) never import the mailbox. They register suggestion kinds through a registry, and the mailbox calls their `accept()`.
- The public website cannot import any of it (existing lint rule).
- All actions and routes go in `tests/guards.test.mjs`. Raw SQL stays in `src/platform/db`.
- Never `redirect()` in an action, and never close over secrets.

**Jobs** (all via `enqueue(em, ...)` with a key, inside the changing transaction where there is one):

| Kind | Repeatable | Key |
|---|---|---|
| `mailbox.sync`, `mailbox.backfill`, `mailbox.flags`, `mailbox.rules`, `mailbox.append_sent`, `mailbox.purge` | yes | per mailbox, folder and bucket (flags: per message) |
| `mailbox.send` | **no** | `mailbox.send:<outbox>:<attempt>` |

`mailbox.purge` clears cache past the cap, orphan attachment files, expired suggestions and stale editing leases. A weekly `mailbox.digest` notice tells the Secretary about drafts waiting more than 24 hours.

**Points costly to change later** (decide now):
1. The visibility scope as the single read path, and the thread-level `private`. Filtering added later means auditing every query.
2. Message identity by `seq` and `message_id_hash`, not by UID, and the thread assignment.
3. The canonical `content_hash` and its `hash_version`. Approvals already stored depend on it.
4. Sealed columns for draft text, notes and previews. Each one needs the key-rotation job to list it.
5. One live outbox per draft, a Message-ID fixed at approval, and the claim under the mailbox lock.

## 7. Screens and interaction

The base is server-rendered with plain forms, as elsewhere in Akrogon. A progressive layer adds optimistic updates, autosave and keys. No websockets: 10-second polling of a cheap "changes since" call, only while the tab is visible.

**Desktop (1100 px and wider)** has three panes.
- **Left rail:** Inbox, Needs reply, Waiting, Done, Drafts, Awaiting approval (with count, level 3+), Sent, Private (level 4 only). Below it, labels and the mailbox's "last checked" time with a refresh button.
- **Middle:** the thread list. Each row shows sender, subject, a sealed-preview line, an unread dot and chips such as "Draft by Assistant" or "Waiting for approval". Pagination loads as you scroll.
- **Right:** the conversation.

**Tablet** shows two panes. **Phone** is a single column with a bottom bar (Inbox, Queue, Write) and full-screen sheets. Swipe gives done and unread, with visible buttons as well.

**List.** Select with J and K or arrows. Multi-select with Shift. Actions are optimistic and show an "Undo" toast for 8 seconds, for example "Marked done".

**Conversation.**
- The newest message is open and older ones are collapsed. The plain-text view is the default.
- Each header shows the address, the verified badge and a "formatted view" toggle.
- Attachments show as a list with type warnings.
- A side panel (a bottom sheet on a phone) shows the linked member, tasks, thread status, and suggestion chips ("Link to Bro. J. Smith", "Make a task").
- A draft appears inline as its own card: "Draft by Assistant Secretary, waiting for approval", with a revision count and a diff badge if the Secretary edited it.

**Writing.**
- It opens docked at the bottom on a desktop and full-screen on a phone. Fields are To, Cc and Bcc chips with autocomplete.
- Autocomplete uses correspondents of shared threads. Members appear only for a person who holds `members.view`.
- The signature is shown and locked. A template picker, drag-and-drop attachments, and an indicator "Saved 12:03, version 4" complete it.
- The primary button reads "Submit for approval" at level 2 and "Send" at level 3+. It shows who approves and what happens next. At level 3+, Send goes through a 15-second Undo bar.
- Conflicts show as in section 2.
- Without JavaScript there is a Save button and the form posts.

**The Secretary's queue.**
- It is a list, oldest first. Each row shows thread subject, author, time waiting, a recipients summary, and flags: new recipient, attachment, "2 new messages since".
- The detail pane shows, top to bottom:
  - the thread context;
  - the exact text as the recipient will see it;
  - a diff against the last version (when the Secretary has edited);
  - the recipient and attachment summary.
- Actions: **Approve and send** (primary, with the Undo bar), **Edit**, **Send back with a note** (note required) and **Withdraw**.
- If new messages arrived, the approve button is replaced by "I have read the new messages, approve".
- Approval confirms with Enter on the focused button or Ctrl/Cmd+Enter. A single letter never approves.

**Keyboard.**
- J/K move. Enter opens. `c` writes. `/` searches. `g i` goes to Inbox and `g q` to the queue. `e` edits, `r` sends back, `?` shows help.
- Shortcuts are inactive in fields and can be turned off.
- Every action also has a visible button.

**Screen reader and accessibility.**
- Landmarks for nav, main and list. Roving tabindex with `aria-selected` in the list.
- A polite live region announces "3 new messages", "Draft submitted", and "Sending in 15 seconds, Undo available".
- Dialogs trap focus and return it.
- Status is always text as well as colour. Targets are at least 44 px. The layout reflows at 320 px. Reduced motion and high contrast are honoured.
- The frame has a title: "Message from <sender>, formatted view".
- Revoked access announces "your access has ended".

## 8. Order of building, with the experiment first

**Experiment 0 (1 to 2 days, on the real cPanel host).** It runs as a pilot page behind the pilot secret, with a throwaway mailbox and fake content only:
- A pure-JS IMAP library and a MIME parser load under Passenger on Node 22 with no native code.
- Timings: login, list, fetching 200 envelopes, and the tick's 20-second budget. Capabilities: UIDPLUS, MOVE, CONDSTORE, SPECIAL-USE, and whether UIDVALIDITY ever changes.
- Whether the host files submitted mail into Sent, and whether it keeps the Message-ID you give.
- Kill the process mid-DATA with `kill -9`, then count what arrives. Also drop the connection before the 250 answer.
- The hourly send cap, the wake of a sleeping app from cron, and the memory of a sync.
- That the response headers (CSP with `sandbox`) reach the browser through Apache and LiteSpeed, unchanged.
- Whether the backup includes `shared/`.

| Slice | What | Most important tests |
|---|---|---|
| 1 | Access core: grants, `mailboxLevel`, permissions, guards, no IMAP. Test rows are inserted directly. | Level × function matrix. Ending an assignment refuses the next call. The Administrator has no content access. A grant never exceeds the grantor's level. Grant change versus send claim, run concurrently on all databases. Every action refuses with no permission (`guards.test`). |
| 2 | IMAP connection, sync, threads, cache, search. | Against a real IMAP server in CI. A kill mid-sync resumes. A UIDVALIDITY reset keeps links and drafts. A property test: a private thread appears in no read path for a level-2 person. Keyset pagination with 100k rows. |
| 3 | Reading: body fetch, plain text, frame route, attachments. | A hostile-HTML corpus (XSS, mXSS, CSS tricks). A headless browser makes no remote request and runs no script. The CSP header is present. Attachment headers are correct. |
| 4 | Drafts: states, revisions, return, withdraw, queue (no sending). | A table-driven state machine over states × levels. Two saves at once. An edit after approval voids it. A canonical-hash golden test. |
| 5 | Sending: outbox, claim under lock, undo, stale thread. | Fault injection on the SMTP test server. Exactly one delivery or `uncertain`, never two. A revocation before the claim refuses. A new message turns the outbox to `held`. A hash mismatch stops. Retry after pre-DATA failures only. |
| 6 | Flags, read state, move, Sent copy, server-down behaviour. | Idempotent flags. A mailbox failing repeatedly backs off. Nothing is expunged. |
| 7 | Rules, suggestions, templates, `prepare_answer`. | The automation actor can never approve. A hostile-text corpus changes nothing. Accepting uses the accepting person's guard. |
| 8 | Interface polish and accessibility. | Automated axe checks. Keyboard-only end-to-end runs. A 320 px layout. A manual pass with VoiceOver and NVDA. |

A thin interface ships with each slice. Slice 8 refines it.

## 9. Risks and questions

**Risks.**
- **The approval is bypassed if the Assistant holds the mailbox password.** An IMAP client on a phone can send directly. The workflow holds only if the Assistant uses Akrogon alone. So "Set up on my device" is hidden for grants, and the Secretary keeps the password. Handover still says it cannot remove mail already on a device.
- **Hostile HTML or a sanitiser bug** reaching the members' area. Mitigations: the sandboxed frame, the CSP, the plain-text default, and the corpus tests.
- **A kill or lost answer** during sending leaves one `uncertain` row that a person must resolve. This is by design, and the interface says it plainly.
- **The host's hourly send cap** shared with login codes. Outbound mail queues behind the cap with a reserve for codes.
- **Database growth and backup size** from 50k messages per mailbox. The cap is configurable and shown.
- **Approval fatigue.** The Secretary may approve without reading. The diff, the flags and the required "I have read the new messages" step work against it.
- **The sealed-column list** must stay in step with the key-rotation job.
- **The Secretary's replies from a phone** show up as new messages and may hold a draft. This is correct, and it needs one clear explanation.
- **An IMAP library bug** in an unusual server. The experiment and a test server per family reduce it.

**Questions for the owner**, each with my recommended answer:
1. **Is the Assistant Secretary a separate office with a grant, or a deputy seat of the Secretary?** Recommend a grant: it keeps the roles distinct and gives "draft but not send" per mailbox.
2. **Are threads shared with grantees by default, with the Secretary marking some private, or private by default?** Recommend shared by default, plus rules that can mark a thread private (for example welfare or candidate subjects).
3. **Does "Approve" mean send, with a 15-second Undo, or are approving and sending separate steps?** Recommend one step with the Undo bar.
4. **May Akrogon keep sealed drafts and 160-character previews in its database, while full bodies stay on the mail server?** Recommend yes. Without it, lists have no preview and a server outage loses the draft context.
5. **Will the lodge accept that the approval holds only while the Assistant does not hold the mailbox password?** Recommend yes, and the setup page says it.

Skipped, and not checked: the exact sanitiser and IMAP libraries (I only confirmed that `nodemailer` is the one mail dependency today), whether `docs/architecture.md` already fixes names that clash with the tables here, and whether the backup includes `shared/` files. The biggest risk is the unmeasured speed and kill behaviour on the real host, which is why experiment 0 comes first.
