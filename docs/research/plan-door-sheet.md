# Plan: the door sheet (issue 159)

Goal: for one meeting, a sheet the Tyler and the Inner Guard use at the door: who is expected, who has sent apologies, the guests and visitors announced, and the dining numbers. Made on demand, never stored: a PDF (src/platform/pdf.ts) and a plain HTML print view that works without JavaScript. From S8 of office-sections-plan.md.

Tables: none. Reads Meeting, MeetingSummons, MeetingRecipient, MeetingReply, MeetingAttendance and the members. No migration.

Service: `src/modules/meetings/door.ts`, one read function `doorSheetOf(id)` (the summons modules are not changed). The meeting is found first, then the right is asked in that meeting's body. The sheet holds names only: no email, phone, address, reply link, price or free text of the Secretary.

What the sheet holds:
- Expected: members who replied yes (with guests and their names as the member wrote them) in a table, A to Z, with an empty box to tick on paper.
- Apologies: members who replied no. Not yet replied: listed apart, so the door officer sees who may still come.
- Visitors announced: the visitors already recorded for the meeting (name and lodge). Guests brought by members are in the expected table.
- Dining: the number for the dinner (members and guests), only when the summons offers one.
- Header: body, meeting title or kind, date and time in the installation's zone, place. A line says "Printed from Akrogon on <date>; the replies may have changed since".

Permission: a new body permission `meetings.door` ("See the door sheet of a meeting"): read only, held by the Inner Guard and the Tyler in the starting sets (and the chapter's Inner Sentinel and Janitor if the chapter set names them: only offices that exist today). The sheet also opens to a holder of `meetings.attend` or `meetings.summon` in the same body. Reason: `meetings.attend` also lets a person record who was present and record replies for members and read the Secretary's reply page; the door officers need only the sheet. Recording arrival at the door (office-sections-plan 108) stays for a later step. A person who holds none of the three in that body, or only in the other body, gets NOT_FOUND (an unknown id) or FORBIDDEN, as the other meeting services do. A Tyler who is not a member needs the office only: nothing here asks for a membership. The Administrator office does not hold it (NOT_FOR_ADMINISTRATOR).

Screens: `/meetings/[id]/door` (print view, link on the meeting page for those who may see it) and `/meetings/[id]/door/pdf` (route handler, GET, same origin, no-store, attachment). The sheet is not offered for a cancelled meeting. A print stylesheet is not needed beyond the existing ui.css.

Steps: 1 issue and plan (this commit). 2 permission, words, starting sets, tests. 3 service, rules unit tests, database tests (written, not run). 4 page, PDF route, link.

Open questions for the owner:
1. A new permission `meetings.door` for the Inner Guard and Tyler, rather than giving them `meetings.attend`? Recommended: yes, read only.
2. Show guests' names (as the member typed them) on the door sheet? Recommended: yes, the door officer needs them.
3. Show members who have not replied? Recommended: yes, apart from the expected list.
