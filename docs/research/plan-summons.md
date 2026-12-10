# Plan: the summons, replies, dining numbers and attendance of a meeting (#146)

**Status: *Planned*, step one started 10 December 2026. Nothing here is *Tested* until the database tests have run.**

## Goal
Per body (lodge or chapter, never mixed): the Secretary (Scribe E.) prepares the summons of a meeting from the calendar (#89), sends it by branded email through the `jobs` table, members reply by a link in the email or in the members' area, the Secretary and the Director of Ceremonies see the replies and the dining numbers and, after the meeting, record who was present. No money is taken: the price is a number in minor units (finance is Phase 6).

## Tables (one migration, `summons`, both families)
- `meeting_summons`: one per meeting (unique `meeting_id`), `body`, `business` text, `dining_offered`, `dining_details`, `dining_price` bigint minor units null, `sent_at`, `sent_by`, `created_by`, times. No row is a draft that does not exist yet.
- `meeting_recipients`: one per meeting and person (unique), `token_hash` (SHA-256 of 32 random bytes made by the mail job), `expires_at` (the end of the meeting), `mailed_at`. Resolved address is read when the job runs, never copied.
- `meeting_replies`: one per meeting and person (unique), `attending` yes/no, `dining` null/bool, `guests` 0..10, `guest_note`, `via` link/app, times.
- `meeting_attendance`: rows of members present (`person_id`) or visitors (`visitor_name`, `visitor_lodge`); a check makes a row exactly one of the two. Recording replaces the whole list in one transaction.

## Permissions (body permissions, per body)
- `meetings.summon`: prepare and send the summons (Secretary, Scribe E.).
- `meetings.attend`: see the replies and numbers, record attendance (Secretary, Scribe E., Director of Ceremonies).
- Members reply by membership (`requireMemberOf(body)`: linked, active or honorary), never by an office. Members read only their own body's summoned meetings. Neither new permission is for the Administrator.

## Reply links
The email carries `/reply/<token>`. Only the SHA-256 is stored. Opening the page changes nothing (mail scanners open links); the form POSTs the token and the answer. The token only records a reply for that person and meeting, until the meeting ends; sending a second reply overwrites the first (so replaying a link cannot do more than the member could). It never signs in, is never logged or audited, and the job is not repeatable (an uncertain send waits for a person). Every unusable token has one answer, `REPLY_LINK`.

## Services (`src/modules/meetings/summons.ts`, thin actions later)
`saveSummons`, `sendSummons` (only people with no recipient row yet, so pressing it twice sends nothing twice; reports how many have no address), `replyByLink`, `replyInApp`, `myMeetings`, `repliesOf` (list and dining numbers), `recordAttendance`, `attendanceOf`. Each checks its own permission and, in a transaction, locks the meeting row first and writes its audit entry (field names only).

## Steps
1. Plan, tables, permissions, services, mail job, unit tests, database tests (this commit series).
2. Screens: summons page on the meeting, `/reply/<token>`, the member's list, replies and attendance pages; words; screen tests.
3. Browser pass and pictures; the roadmap and wiki.

## Owner decisions (10 December 2026, on #146)
- Dining counts members and guests together. Visitors' names stay as recorded.
- Editing a sent summons emails everyone it was sent to again ("The summons has changed"), with a NEW reply link (only a hash is stored, so the old token cannot be sent again; the old link stops) and their reply so far. One job per change, keyed by the summons' revision; an unchanged save sends nothing.
- Every summons has a mandatory "Reply by" day (set by the Secretary, entered in the lodge's zone, stored as the end of that day in UTC). Sending needs it, today or later and before the meeting starts (a meeting moved earlier needs a new date before any resend). After it, replies by link and in the members' area are refused (REPLIES_CLOSED); the Secretary and the Director of Ceremonies may still record a reply for a member, and the history says so.
- Pressing Send again retries every member whose email failed or is uncertain (new job number, new link), and includes a member who came back after resigning (ending a membership deletes their recipient row).

## Open questions for the owner (answered ones above)
1. Guests: does "dining" cover the member and the guests together (as built), or should guests dining be a separate number?
2. Visitors' names are personal data of non-members and are not reached by the member erasure. Keep for how long?
3. May a summons be edited after it is sent (as built: yes, until the meeting is held, with no second email)? Should a change email everyone?
4. Should the reply deadline be a field, or is "until the meeting ends" enough?
5. The reply link is a random token (only its SHA-256 stored, reusable until the meeting ends or the membership ends), not a signed one: it can be cut at once, which a signature cannot. Agreed?
6. Guest names a member types are personal data of non-members: removed when the member is erased (as built); visitors' names recorded by the Secretary stay (question 2).

## Known gaps (step 1)
- The permission cases for the new functions are in `tests/summons-database.test.mjs`; `tests/bodies-database.test.mjs` only has the new tables and permissions added, not yet one case for each function.
