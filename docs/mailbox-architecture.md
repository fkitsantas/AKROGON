# Mailbox architecture

**Status: planned for Phase 5.** Not prototyped. Speed on a real host is unverified.

## Model

A mailbox belongs to an office. The lodge creates the real mailbox in cPanel or at its provider, and an Administrator connects it. Access needs an active assignment to that office and `mailbox.view` or `mailbox.send`. The person who configures a mailbox does not thereby gain the right to read it.

| Table | Holds |
|---|---|
| `mailboxes` | office, address, hosts, ports, encryption, username, authentication type, encrypted credential, folder mapping, status |
| `mailbox_folders` | path, role, `UIDVALIDITY`, sync position |
| `mailbox_messages` | cached headers only: folder, UID, from, to, subject, date, flags, size |
| `mail_drafts`, `mail_outbox` | drafts and sending state |
| `mail_links` | links between a message and a member, meeting or certificate |

Message bodies and attachments stay on the mail server and are fetched when opened. Correspondence saved to a record is copied deliberately.

## Connections

There is no permanent process, so no live IDLE connection.

1. A page shows cached headers at once.
2. A short IMAP connection refreshes the folder, with strict timeouts, and always logs out.
3. Cron refreshes unread counts and reports failing mailboxes.

New mail therefore appears when someone looks or at the next cron run, not instantly. The interface shows when it last checked. If `UIDVALIDITY` changes, that folder's cache is rebuilt.

## Provider differences

| Feature | If the server lacks it |
|---|---|
| MOVE | Copy, mark deleted, expunge. Without UIDPLUS, expunge can remove other messages marked deleted, so Akrogon marks and explains instead |
| SPECIAL-USE folders | Guess by name; the Administrator can correct the mapping |
| CONDSTORE | Re-read flags for the visible range |
| Search | Sender, subject and date by default; body search is marked as slow |

## Providers

| Provider | First version |
|---|---|
| cPanel mail | Yes: IMAP 993, SMTP 465 or 587 |
| Other IMAP/SMTP with a password | Yes |
| Google | With an app password. Account passwords stopped working in March 2025 |
| Microsoft 365 | **No.** IMAP needs OAuth, and password SMTP is switched off by default for existing tenants at the end of December 2026 ([Microsoft](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)). Later, with the lodge's own app registration |

`authentication type` is stored from the start so OAuth can be added without a redesign.

## Credentials

Encrypted as described in [security-model.md](security-model.md#keys). The form accepts a new password and never shows the saved one, with one exception (next section). **Test connection** checks DNS, TLS, IMAP login, folders and SMTP login separately and gives a plain reason for each failure, without server banners or secrets.

Hosts and ports are restricted to prevent network probing. Many cPanel servers deliver mail on the same machine, so the server configuration can explicitly allow that one host.

### The one exception: a person's own mail client

The standard way to use an office's mailbox is inside the members' area (notices in the browser, phones later). As an exception the Administrator may let **one person who holds the office that owns the mailbox** set it up in their own mail client ([#192](https://github.com/fkitsantas/AKROGON/issues/192)). This is the only place a mailbox password is sent to a browser, and only with all of these:

- **Permitted:** a live row in `mailbox_client_grants` for this mailbox and this person, given by a holder of the Administrator office (not by anyone who merely holds the assignable `mailbox.connect`, which a Secretary may have), signed in within the last 15 minutes. It is for one mailbox and one person, never an office. Every reveal checks again that the person still holds the office, that it is not archived, and that they signed in within the last 15 minutes.
- **Confirmed:** the page `/mail/<id>/client` only asks. The settings come from a POST to `/mail/<id>/client/reveal` from this site; a link cannot show them.
- **Shown once:** the answer is a page with server, port, security, user name and password, sent `no-store`, with no script. The first reveal sets `revealed_at` in the same transaction; a second one (a reload, a resubmitted form) is refused (`ALREADY_SHOWN`) until the Administrator chooses "Allow one more view" (audited as `mailbox.client.reallowed`). The grant stays live after a reveal. The password is never in an address, a log, an error, an email, a notice, a history entry or a task, and nothing is kept of it.
- **Audited:** each reveal writes `mailbox.client.revealed` (who, which mailbox, when; no value) and a notice to every Administrator, in one transaction with the reveal: if either fails, nothing is shown.
- **Ended:** the grant ends when the Administrator withdraws it, or when the person stops holding the office (a handover, ending the seat, closing the body; `endAssignmentRow`, which every path that ends a seat uses), and the reveal refuses without it even if a hook were missed. Both are audited (`mailbox.client.ended`).
- **Membership is not the seat:** a membership ending (resigned, excluded, erased) does not end a grant while the person still holds the office, because no member path ends seats; the Administrator withdraws the grant. Every path that does end a seat (a handover, an Installation, ending a seat) goes through `endAssignmentRow`, and closing a body calls the same helper.
- **Task:** whenever a grant ends, the Administrator office gets one open task, "Change the mailbox password at the host and enter the new one in Akrogon", because the old holder's mail client keeps working until the password is changed.

## Reading and sending

- HTML is sanitised on the server, then shown in a sandboxed frame with no scripts and no same-origin access. Remote images are blocked; loading them warns that the sender may learn the reader's address.
- Attachments are streamed, size-capped and always downloaded, never displayed as pages.
- Sending uses the office's address and signature. The sender's name is recorded even though the recipient sees the office.
- A send is recorded before SMTP starts. If the result is unknown, the message is marked `uncertain` and the officer decides, so nothing is sent twice automatically.
- After sending, a copy is saved to Sent unless the provider already does so (a per-mailbox setting, detected by the connection test).

## Handover

At completion of the office transfer:

1. The former holder loses access in Akrogon immediately.
2. The new holder gains it, with the full history.
3. The checklist requires changing the mailbox password in cPanel, updating it in Akrogon and testing it.
4. A leave to use the mailbox in their own mail client ends with the seat, and the Administrator gets a task to change the password (see the exception above).

**Akrogon cannot remove mail already on someone's phone.** A holder who set up a device knows the password, and changing it may not end an open IMAP session at once on every server. The interface says both.

## Set up on my device

Shows the real server names, ports, encryption and username with steps for iPhone, Android, Apple Mail, Outlook for Windows and Mac, and other clients. The password is not displayed here: a person the Administrator has allowed (see the exception above) is shown it once on a page of its own; otherwise the Administrator passes it on separately. The page warns that messages will be stored on the device and that the lodge should agree a policy first. Lodges can turn this page off.

## Guided workflows

From a message, an officer can link a member, create a task or start a clearance request. Suggestions come from simple rules, such as sender address and subject words. Nothing is sent without approval.
