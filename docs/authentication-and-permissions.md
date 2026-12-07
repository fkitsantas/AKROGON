# Authentication and permissions

**Status: planned for Phase 2.**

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
