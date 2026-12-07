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

Encrypted as described in [security-model.md](security-model.md#keys). The form accepts a new password and never shows the saved one. **Test connection** checks DNS, TLS, IMAP login, folders and SMTP login separately and gives a plain reason for each failure, without server banners or secrets.

Hosts and ports are restricted to prevent network probing. Many cPanel servers deliver mail on the same machine, so the server configuration can explicitly allow that one host.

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

**Akrogon cannot remove mail already on someone's phone.** A holder who set up a device knows the password, and changing it may not end an open IMAP session at once on every server. The interface says both.

## Set up on my device

Shows the real server names, ports, encryption and username with steps for iPhone, Android, Apple Mail, Outlook for Windows and Mac, and other clients. The password is not displayed; the Administrator passes it on separately. The page warns that messages will be stored on the device and that the lodge should agree a policy first. Lodges can turn this page off.

## Guided workflows

From a message, an officer can link a member, create a task or start a clearance request. Suggestions come from simple rules, such as sender address and subject words. Nothing is sent without approval.
