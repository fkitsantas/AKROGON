# Implementation plan: #89 calendar of meetings, #90 Master Elect and the Installation

**Status: *Planned*. A work plan written on 8 December 2026 by reading the code of the redesign branch; nothing in it is built or tested. Check the line numbers again before coding. The [approved design](craft-and-royal-arch-design.md) decides where the two differ, unless the owner has agreed to the change.**

Written 8 December 2026 by reading only. Nothing built, run or posted. Code lines cited (file:line) are in the worktree `feature/redesign` (call it WT); paths below are relative to its `src/`.
Status words: everything here is *Planned*. **Gate (CLAUDE.md, roadmap): nobody codes any of this before a real handover has passed on a real host.** After the gate, order of work is: redesign and handover, then #93 (its PR 1 to 4), then #89, then #90.

## 0. Prerequisites and what the plan assumes from #93

From `docs/research/craft-and-royal-arch-design.md` (corrections at the top win):
- P1 `Body = 'lodge' | 'chapter'`, `offices.body`, `bodyOfOffice()`, typed guard `requirePermission(p, body)`, `requirePermissionIn`, `allowed`, `personMay` with a body argument, `transfer_groups.body`, `audit_entries.body`. Installation permissions vs body permissions (`INSTALLATION_PERMISSIONS`, `BODY_PERMISSIONS`).
- P4 `offices.role varchar(32) null` and the "match" button. Roles used here: `master`, `senior-warden`, `junior-warden`, `immediate-past-master`, `treasurer`, `tyler`, `secretary`, `director-of-ceremonies`; chapter `first-principal`, `second-principal`, `third-principal`, `treasurer`, `scribe-e`.
- Settings of the installation (zone, date format, language, currency) are shared; the zone is read through `lodgeZone()` (`modules/lodge/zone.ts`). If P1 stores it elsewhere, only that function changes.
- The Administrator's fixed set becomes a written list (correction). This plan adds two names to that list on purpose: `installation.elect` (section B3) and nothing for meetings.
If any of P1/P4 is not merged, #89 PR A2 and everything in #90 must wait; there is no stub.

Where this plan departs from the owner-decided issue text it says so under "Questions" (section 9).

---------------------------------------------------------------------------------------------------

# PART A: #89 Calendar of meetings with the work to be done

Small PRs, in this order. Each PR: entity + both migration sets + snapshots in one commit when it has tables; type check, lint, release, tests run locally one database at a time.

## A1. Dates and rules, no database (pure code)

Files to create:
- `platform/zone.ts` (modify, append): 
  - `zonedInstant(day: string, time: string, zone: string): { at: Date; kind: 'ok' | 'gap' | 'overlap' }` : the instant of local `YYYY-MM-DD` + `HH:MM` in the zone. Built on the existing `startOfDay` (zone.ts:25) and `offsetAt` (zone.ts:19). In a spring-forward gap (01:30 on the last Sunday of March in London) it returns `kind: 'gap'` and the caller REFUSES with "That time does not exist on that night: the clocks go forward." In an autumn overlap (01:30 on the last Sunday of October) it returns the FIRST (summer time) occurrence with `kind: 'overlap'`, and the screen shows the offset ("01:30 BST") beside the time so a person sees which one was taken.
  - `nthWeekdayOf(year, month, weekday, n | 'last'): string` : calendar arithmetic on `YYYY-MM-DD` strings in UTC, no zone (a local calendar day is not an instant).
  - `weekdayOf(day): 0..6`.
- `modules/meetings/dates.ts` (new, pure, no 'server-only'):
  - `easterSunday(year): string` (anonymous Gregorian algorithm); `goodFriday(year) = easter - 2 days`.
  - `expandPattern(p: { nth: 1|2|3|4|'last'; weekday: 0..6; months: number[]; fromYear: number; toYear: number (<= fromYear+1); start: 'HH:MM'; end: 'HH:MM'; zone: string }): { day: string; startsAt: Date; endsAt: Date; problems: string[] }[]`. A month where the nth weekday does not exist (5th Friday) is skipped, not moved. `end <= start` means it ends the next local day (an Installation can run past midnight) and is shown so.
  - `warningsFor(body, meeting, others): Warning[]` where `Warning = { code, rule, text }`. Lodge: `SUNDAY` (Rule 139), `CHRISTMAS_DAY` (Rule 139, 25 December local day), `GOOD_FRIDAY` (Rule 139), `SAME_DAY` (Rule 140, another non-cancelled meeting of the same body on the same LOCAL day), `EMERGENCY_NO_DISPENSATION` (Rule 140, kind emergency and empty `dispensationNote`). The local day is `dayKey(startsAt, meeting.zone)` (zone.ts:17), never the UTC date. Chapter: the list is EMPTY and the screen says "No warnings are written for the chapter yet" until someone with current knowledge supplies the Regulations (research doc section 9; question Q1). Warnings never block, they name the rule, and a person can note "seen" only by saving (no acknowledgement table).
  - `STANDARD_WORK: Record<Body, string[]>`: lodge = the 11 items in #89 in that order; chapter = `[]` plus "Other" until supplied (Q1).
- Tests (new): `tests/meetings-dates.test.mjs` (unit, no database; copy the worker pattern of `tests/zone.test.mjs` + `tests/support/zone-worker.mjs`):
  - `expandPattern third Friday of September, November, January, March for 2026-27 gives the right days` : proves the nth-weekday arithmetic, including a month starting on a Friday.
  - `no fifth Friday is invented` : proves a missing nth is skipped.
  - `a 19:00 meeting is 19:00 local on both sides of the clocks changing in London` : meetings on 2027-03-26 (GMT, 19:00Z) and 2027-04-23 (BST, 18:00Z): the UTC instants differ by one hour, the local clock reads 19:00 both times.
  - `the same in Athens (EET/EEST) and Sydney (the southern change in October and April)` : proves the helper uses the zone's own rules, not a fixed offset.
  - `a time in the spring gap is refused and one in the autumn overlap takes the first occurrence and says so` .
  - `a meeting that ends after midnight ends on the next local day`.
  - `Good Friday and Easter match a table of 2025 to 2035` (hand-typed from a published table, check by hand once).
  - `warnings use the local day, not the UTC day` : a Saturday 23:30 UTC meeting in Sydney is a Sunday there and warns; a Sunday 00:30 in London in summer is Sat 23:30Z and still warns.
  - `second meeting the same day warns; a cancelled one does not count`.
  - `emergency without dispensation warns, with a note it does not`.
- By hand: read the Easter/Good Friday table against a published calendar; read the rule numbers against the Book of Constitutions text (Rules 139, 140) [CHECK, someone with current knowledge].

## A2. Tables and permissions

Entities (new file `modules/meetings/entities.ts`; register in `platform/orm-options.ts` the way `modules/offices/entities` is; generate with `npm run migration:create -- meetings`, then add to `migrations/index.ts`; read the SQL of both families):

`meetings` (table `meetings`)
- `id uuid pk onCreate(randomUUID)`; `body varchar(8) not null` (check `body in ('lodge','chapter')`); `kind varchar(16)` (check in `regular, installation, emergency, rehearsal, other`); `status varchar(12) default 'planned'` (check in `planned, held, cancelled`); `title varchar(150) null`; `starts_at datetime(3)` UTC; `ends_at datetime(3)` UTC (required: the Installation takes effect at it; a form default is start + 3 h); `zone varchar(64)` (a copy of the installation's zone when the meeting was made or its time last edited, so warnings and display stay stable if the zone setting is later changed; the instants never move); `place varchar(200) null`; `notes text null` (service limit 2000); `dispensation_note varchar(300) null`; `created_by uuid`, `created_by_office uuid null`, `created_at`, `updated_at` (the version: `onUpdate` that always grows, as `OfficeTask.updatedAt` at WT offices/entities.ts:186).
- Indexes: (`body`,`starts_at`), (`status`). Unique `meetings_slot` (`body`,`starts_at`,`kind`) so an accidental double submit of the pattern cannot make twins.
- No foreign keys (project rule). Check `ends_at > starts_at`.

`meeting_items` ("work to be done")
- `id`, `meeting_id uuid` (index (`meeting_id`,`position`), NOT unique: a reorder rewrites positions in one transaction and a unique key collides midway on MySQL), `position int`, `type_id uuid null`, `title varchar(150)` (copied from the type or typed freely, so renaming a type never rewrites history), `detail text null` (<= 2000), `office_id uuid null` (the office responsible; must be an office of the same body: service check), `created_at`, `updated_at`.

`meeting_work_types` (what the lodge adds to the list)
- `id`, `body varchar(8)`, `name varchar(150)`, `sort_order int`, `archived_at null`; unique (`body`,`name`). The standard list is NOT stored (no migration inserts rows; `STANDARD_WORK` in code is shown first, the lodge's own after it).

Migration order (nothing rewrites rows; no step can fail half way in a way that matters, but write it as small files anyway, as the research doc does): 1) `meeting_work_types`, 2) `meetings`, 3) `meeting_items`. Each `create table` includes its own checks. Postgres family generated and read the same way.

Permissions (`modules/offices/permissions.ts`):
- Move `meetings.view` and `meetings.edit` from `PLANNED_PERMISSIONS` (permissions.ts:24) into `PERMISSIONS` (permissions.ts:7), add labels in `LABELS` (permissions.ts:28). They are BODY permissions in the P1 typing.
- `DEFAULT_OFFICES` (permissions.ts:57): every office gets `meetings.view` for its holder (owner: "every officer sees them"); `meetings.edit` for Secretary, Worshipful Master, Director of Ceremonies. Keep the typed arrays as they are.
- Do NOT add either to the Administrator's fixed list (correction: the Administrator gets no meetings).
- Existing lodges (the real host has the starting set already) get nothing by themselves, because defaults are never applied to existing offices (offices service adds only missing offices). New function (A3) `grantCalendarDefaults(body)` in `modules/offices/service.ts` (written in A3, with the button) (permission `offices.manage`, checks `mustHoldAll` like `setPermissions`, offices.service.ts:192 pattern): for each non-archived office of that body add `meetings.view` for holder, and `meetings.edit` for the offices whose names match (case-insensitive, `sameName` from starting-set.ts:11) the three above; adds only what is missing; one audit entry `office.permissions.defaulted` listing counts. Button on `/offices`.
- Tests: `tests/offices-defaults.test.mjs` (unit; extend) `the starting set gives every office meetings.view and three offices meetings.edit and the Administrator neither`; the research doc's Administrator-fixed-list test must pass (fixed list excludes both).
- Backup test: `tests/database.test.mjs:185` ("a backup holds every table the models create") must pass with the three new tables (no code, it compares).

## A3. Services

New files (each service function checks its own permission first, writes the change and its audit entry in one transaction via `audited()` / the `change()` pattern of `modules/transfers/service.ts:49`; pilot secret never passes):

`modules/meetings/service.ts`
- `listMeetings(body, { from, to })`, `getMeeting(id)`: need `meetings.view` in the body of the meeting (typed guard). Read-only: no audit. A person who holds an office of both bodies calls it per body.
- `createMeeting(body, input)`: `meetings.edit`. Validates kind/times with `zonedInstant` (refuses a gap time, A1), `ends > starts`, text limits (`text()` from `modules/transfers/policy.ts:60`). Entry `meeting.created`.
- `previewPattern(body, pattern)`: `meetings.edit`; pure expand + marks days that already exist (same `body, starts_at, kind`). Writes nothing.
- `createFromPattern(body, pattern, skipDays[])`: `meetings.edit`; the SERVER recomputes the list from the pattern (never trusts a list of instants from the browser), removes `skipDays`, skips existing (unique key backs it: a `changedByOther` on the key is reported as "already there", not a failure), up to 24 meetings per call, one transaction, one audit entry per meeting. Returns `{ created, skipped }`.
- `editMeeting(id, expectedUpdatedAt, input)`: `meetings.edit`; lock the meeting row first (locking read), compare `updated_at` (CHANGED if different, as `editDraft` does, transfers/service.ts:182), conditional `nativeUpdate`. Changing `starts/ends/kind/status` runs the Installation hooks of #90 (B5): in A3 call a no-op function `onMeetingChanged(em, before, after)` in `modules/meetings/hooks.ts` that #90 replaces. (This is the only seam; it is a function, not a registry.)
- `setMeetingStatus(id, status, expected)`: `planned -> held | cancelled`, `held -> planned` only by someone with `meetings.edit` and a note; a cancelled meeting can be reinstated to planned. Entry `meeting.status`.
- Items: `addItem(meetingId, input)`, `editItem`, `removeItem`, `moveItem(meetingId, itemId, 'up'|'down')`, all `meetings.edit`, all lock the MEETING row first, rewrite positions 1..n in the same transaction, item `office_id` must belong to the meeting's body. `addItem` from the list: `{ typeId }` or `{ title }`.
- Work types: `addWorkType(body, name)`, `archiveWorkType(id)` : `meetings.edit` (owner: "The lodge can add to the list").
- `warnings` are computed on read from A1 (not stored).
- Audit: `recordType: 'meeting'`, `recordId`, `officeId` = the office the actor acted in, `body` filled (P1). Field values for text: names of fields touched only, never the notes.

Tests (new) `tests/meetings-database.test.mjs` (runs on a throwaway database as `tests/transfers-database.test.mjs` does, `TEST_DATABASES`; one server at a time):
- `a holder without meetings.view reads nothing and an Administrator who holds no seat reads nothing` (floor excludes meetings).
- `a Secretary of the lodge cannot read or change a chapter meeting` (the cross-body table test of the research doc, extended with every new service function).
- `create, edit, cancel and reinstate write one audit entry each in the same transaction` (kill after flush: no entry without change).
- `two edits at once: one wins, the other is told CHANGED` (compare `updated_at`).
- `the pattern creates the year, existing meetings are skipped, a double submit makes no twins` .
- `the server ignores a pattern edited into 80 meetings` (limit).
- `times are stored as UTC and read back in the lodge's zone across both changes of the clocks` (database round trip on all three servers: the datetime(3) UTC driver setting).
- `items keep their order after add, move and remove; two moves at once end with positions 1..n and no gaps`.
- `an item cannot name an office of the other body`.
- `emergency meeting warns until a dispensation note is saved`.
- `the Master Elect right and the calendar are independent` is NOT here (that is B5).
- `meetings tables are in the backup and a restored backup keeps the items in order` (extends the existing table comparison).
- Guard scan: add the new actions file to `tests/guards.test.mjs` scan (it scans every `actions.ts` automatically: `tests/guards.test.mjs:73`); no exception is added.

## A4. Screens (members' area, plain forms, no JavaScript needed)

Routes (new, under `app/meetings/`), all Server Components + `actions.ts` that only pass the form on (as `app/handovers/actions.ts:20-32`: no `redirect()`, no closed-over secrets, `refresh()`, the answer says what happened):
- `/meetings` : two views of the same data. Default is the LIST (phone first): upcoming meetings grouped by month, each a link, with state words (Planned, Held, Cancelled) and warnings as text with an icon (never colour alone; amber, not red, where the chapter can be on screen: research doc "The look"). `?view=month&m=2027-03` shows a month grid: a `<table>` with `<th scope="col">` weekdays, each day a cell with links to its meetings (not a `<div>` soup), arrow keys not required, tab order = reading order, "Previous month" and "Next month" are links. Both views have a body switch only for people who belong to both (`bodiesOf()` from #93 PR 2).
- `/meetings/new` : one meeting; `/meetings/pattern` : the pattern form (nth, weekday, months, years, start, end), a "Show the meetings" button (GET) that lists them with checkboxes and warnings, then "Save these" (POST, carries the pattern and the unticked days, not instants).
- `/meetings/[id]` : details, warnings, state buttons, the work list with Up / Down / Remove buttons (not drag), "Add from the list" select + "Add your own". "Edit" is the same page for `meetings.edit` holders, read-only for others (the service decides; the page only chooses what to show).
- Menu entry "Meetings" in `modules/offices/menu.ts` for anyone with `meetings.view` (`menu.ts` is the single menu source; P2 of #93 made it per body).
- Words in `app/meetings/words.ts`, British English, no emoji. Times are always shown with the zone's short name (`clockIn`, zone.ts:41), and the form says "Times are in <zone>".
Tests: `tests/meetings-screens.test.mjs` (server-rendered, as `tests/handovers-screens.test.mjs`): `the list has no script and every meeting is a link`; `the month grid is a table with column headers and a caption naming the month`; `warnings are text with the rule number`; `a person with only meetings.view sees no edit button and a forced POST is refused`; `the chapter calendar shows no lodge meeting`. Colour/contrast: `tests/ui-contrast.test.mjs` already runs on tokens; add the amber warning pair.
By hand (checklist for the owner, on a phone and on a desktop, light and dark): create the 2026-27 year by pattern in a London lodge; open March 2027 (clocks go forward on the 28th); keyboard only: tab through a month, open a meeting, add and reorder three items; view with 200% text zoom; screen reader reads the month table by column header.

---------------------------------------------------------------------------------------------------

# PART B: #90 The Master Elect and the Installation

Reuse, do not duplicate, the handover engine: an Installation of the elect route is an ordinary `transfer_groups` row whose members are ordinary `office_transfers` rows, completed by the SAME `completeTransfers()` (WT transfers/complete.ts:58) in ONE transaction, found due by the SAME tick (`findDue`, jobs.ts:32). What is new is only: who may create the members, how they get to a ready state without an invitation, and a plan record above the group.

## 1. Conflicts found with the existing engine (each is fixed in a named PR)

| # | Where | What conflicts | Fix |
|---|---|---|---|
| C1 | `transfers/service.ts:125` | A group member may be added only by `group.createdBy`; chapter has three arrangers. | New creation function for the elect route (B2); the old check stays for the old route. |
| C2 | `transfers/service.ts:127` and `:36-42` (`manager()`) | Every create/cancel/complete needs `transfers.manage` from an office. The Master Elect holds only Senior Warden's rights. | A narrower right, checked after the locks, per plan (B3/B4). `transfers.manage` stays for the old route. |
| C3 | `transfers/policy.ts:41-47` `notReady`, `complete.ts:128` (`status: 'accepted'`), `jobs.ts:25,41` | Ready means status `accepted` with an incoming user and approvals. An arranged person never accepts. | New status `arranged` (B2). `OPEN` list in `policy.ts:5` and the check `office_transfers_open_marker` (offices/entities.ts:98-101) gain it. |
| C4 | `complete.ts:123-125` | Completion needs `incomingUserId`; a person unknown to Akrogon has none. | Resolve or create the user inside the completion transaction (B2), as `assignPerson` does (offices/service.ts:218-232). |
| C5 | `complete.ts:96-97`, `cover.ts:26-31`, `jobs.ts:22,43,52` | `starterGone` and `standsBehind(createdBy, approvals)` ask that somebody who holds EVERY permission of the seat stands behind it. For an elect Installation that is impossible by design: the Master Elect holds only Senior Warden rights, and when the Master has died the setter is an Administrator whose fixed list (research doc correction) excludes meetings. Any permission later given to a seat that the setter lacks would also freeze the Installation silently. | For `route = 'installation'` the seat rule is NOT applied. The authority is the recorded act: the plan was set by a holder of `installation.elect` (checked at that moment, entry kept), the election is recorded with its meeting, and an arranger confirmed it; completion checks only that the plan is still `confirmed`. The seat rule stays for the invitation route. The one thing it protected (a person raised to a seat with rights nobody vouched for) is accepted for this route and is owner question Q7. The starter check (`jobs.ts:22,43,52`) is skipped for this route. |
| C5b | `complete.ts:82` (NOT_READY when a group has no members) and `jobs.ts:50` (`members.length &&`) | If the Master continues and every office is kept or left empty, no transfer exists, so no group completes, the `after` hook never runs, no renewal is written, the plan never reaches `done`, and the Master Elect's right never ends. | A plan with no transfers has no group. `installation_plans.effective_at` (a copy of the meeting end, kept by the meeting hook) lets `findDue` find a `confirmed` plan with `group_id` null and `effective_at <= now`, and a new function `finishPlan(planId)` (same `change()` door, schedule actor, locks as C11) runs the same `after` code. Test in B2/B4. |
| C6 | `complete.ts:111-123` | Per transfer: end the outgoing, then ALREADY_HOLDS if the incoming already holds that office. Two Stewards swapping seats (seat 1 and 2 of Steward, 4 seats) fails the whole Installation. | Two passes in `run()`: end every outgoing assignment and flush, then start every incoming (B0). A test shows the swap. This is a general bug of the Installation engine, so it is fixed before anything else. |
| C7 | `complete.ts:113` (HOLDER_CHANGED) and `jobs.ts:27-29` | If the Master dies and the Administrator ends the assignment AFTER the handover was prepared, the group never completes and nobody is told (`ready()` is false, no `stalled`). | For the elect route an ended outgoing assignment with an empty seat counts as a vacant seat; a different holder in the seat is HOLDER_CHANGED; and a group that is due and not ready gets a one-time `installation.late` notice (B2/B5). |
| C8 | `policy.ts:16`, `service.ts:133`, `complete.ts:105` | The Master is found by NAME (`MASTER_OFFICE_NAME`). | Find it by `offices.role = 'master'` (from #93 PR 4); with no role, the feature says so and does nothing (research doc: "must say so and not guess a name") (B0). |
| C9 | `groups.ts:19-24` `createInstallation` | Date is set at creation only; no function changes it (`editDraft` refuses a date in a group: service.ts:176). | `setGroupDate(em, groupId, at | null)` with an entry; called only from the meeting hook (B5). |
| C10 | `groups.ts:63-76` `cancelInstallation`, `groups.ts:29-45` `addToInstallation` | Both start with `manager()`. | Extract their transaction bodies into exported `cancelGroupLocked(em, groupId)` and `createTransfer(em, v, by, route)` (B0), so there is one implementation. |
| C11 | `service.ts:24-27` lock order comment | Order is offices, group, transfers. The plan and the meeting are new rows. | New order everywhere: meeting, then the Administrator office, other offices ascending, group, plan, transfers ascending, the actor's own assignment rows. Completion for the elect route locks the plan right after the group (B2). The meeting row is always taken FIRST by whoever takes it (meeting edit, confirm, linkMeeting); completion and the tick never take it (they read `group.effective_at` and `plan.effective_at`, which the meeting hook keeps in step), so there is no cycle. Update the comment in `service.ts` and the test that reads it (if any). |
| C12 | `platform/db/restore.ts:175` | A restore holds every open transfer (`held_at`). `continueHeld` (service.ts:251) needs `transfers.manage`. | Plan page tells the chairs it is paused and who can continue (Master or Administrator). `confirm` is idempotent and repairs a plan whose transfers are not open (B4). No new restore code. |
| C13 | `notices/words.ts:3-20` | A notice is a kind plus an office name; no date, no free text. The welcome email must say the date and how to sign in, and must go to an address with no account. | A separate mail job `installation.mail` with its own table (B6), modelled on `transfer.invite` (invite.ts:104-135). In-app notices (new kinds) are used only for people who have an account. |
| C14 | `complete.ts:128` `status: 'accepted'` in `nativeUpdate` | Same status string at the end. | `status: { $in: ['accepted','arranged'] }` with the count check kept (B2). |

## 2. Data model

New tables (entities in `modules/installation/entities.ts`; migration name `installation`; both families; no foreign keys, plain uuid + index):

`installation_plans`
- `id`, `body varchar(8)`, `state varchar(12)` (`elect` = chosen, not yet confirmed; `confirmed` = group and transfers exist; `done`; `cancelled`), `open_marker smallint null` (1 while `elect` or `confirmed`, null once `done`/`cancelled`) with unique (`body`,`open_marker`) so a body has at most one open plan, and a check tying marker to state in the same form as `office_transfers_open_marker` (offices/entities.ts:98-101, with `is not null` said out loud).
- `meeting_id uuid null` (the Installation meeting; required to confirm), `effective_at datetime(3) null` (copy of the meeting's end, kept by the meeting hook; the plan's own date for a plan with no transfers), `group_id uuid null` (the transfer group, made at confirm, and only when at least one transfer exists), `principals_appoint boolean default false` (chapter only: the chapter has resolved that the Principals appoint the other officers; Reg. 48), `set_by uuid`, `set_by_office uuid null`, `reason varchar(200) null` (Administrator case), `confirmed_by uuid null`, `confirmed_at null`, `done_at null`, `created_at`, `updated_at`.

`installation_chairs` (one per chair to be filled by election; lodge: Master; chapter: First, Second and Third Principal)
- `id`, `plan_id` (index), `office_id` (the chair's office), `choice varchar(16)` (`suggested` = the Senior Warden / Second / Third, `other`, `continues`), `elect_user_id uuid`, `elect_email varchar(120)`, `elected_meeting_id uuid null`, `elected_how varchar(12) null` (`ballot`, `sole_nominee`), `dispensation_note varchar(300) null`, `previous_user_id null`, `updated_at`. Unique (`plan_id`,`office_id`). `elected_*` required unless `choice = 'continues'`.
- The elect needs an account to sign in: an account row made in the transaction with `em.create(User, { email })` exactly as `assignPerson` does (offices/service.ts:229); NOT `ensureUser` (auth/service.ts:39), which uses its own entity manager and would commit outside the transaction. No access follows from it.

`installation_items` (one per office seat, the officers for next year)
- `id`, `plan_id` (index), `office_id`, `seat smallint default 1`, `capacity` fixed `holder` (deputies are NOT arranged here: stated limit), `outcome varchar(8) null` (`person`, `kept`, `vacant`; null = undecided), `email varchar(120) null`, `revision smallint default 0` (up by one whenever `email` changes), `transfer_id uuid null`, `record_only boolean` (the person was elected: Treasurer, Tyler "in most cases", and in the chapter the three Principals, the Treasurer and, unless `principals_appoint`, every other officer; computed when the plan is made from roles, editable by the arranger), `applied_assignment_id uuid null` (set at completion for `kept`, to count years), `updated_by uuid`, `updated_at`. Unique (`plan_id`,`office_id`,`seat`).

`installation_mails` (what was or is to be emailed to an address; also the memory of the address)
- `id`, `plan_id`, `item_id`, `kind varchar(12)` (`welcome`, `withdrawn`, `moved`, `cancelled`), `email`, `revision smallint`, `seq smallint default 1`, `created_at`. Unique (`item_id`,`kind`,`revision`,`seq`). The job key is `installation.mail:<id>`; state read with `jobStateByKey` (platform/db/jobs.ts:29), shown beside the name.

Changes to existing tables:
- `office_transfers`: add `route varchar(16) not null default 'invitation'` (values `invitation`, `installation`); extend the check `office_transfers_open_marker` and the `status` set with `arranged` (an open state). Migration files: ONE file `…_installation` for B1 with the new tables first and the `office_transfers` column and check swap LAST, in this order, because MariaDB/MySQL do not undo: 1) add column with default (definition only), 2) ADD the new check under a NEW name accepting `arranged`, 3) drop the old check LAST (the same order the offices migration used, "old key and check dropped last", docs/office-and-handover-model.md). Postgres family same steps. Entity `OfficeTransferSchema.checks` updated to the new name.
- `transfer_groups`: `body` comes from #93 PR 1. No other column: the plan points at the group.
- `installation_plans.group_id` and `office_transfers.group_id` are the only link between the two layers.

Backup: every table is an entity, so the existing "backup holds every table" test covers it. Personal data: addresses in `installation_items`/`installation_mails` are kept as long as `office_transfers.incoming_email` is today (no retention rule exists yet; do not invent one).

## 3. The build, in order (each one small PR)

### B0. Engine preparation, no behaviour change except C6 and C8
Modify:
- `modules/transfers/complete.ts`: `run()` two passes (C6): pass 1 loops members, locks and checks outgoing, `nativeUpdate` end, `leaving.set`, then ONE `flush`; pass 2 loops members, `ALREADY_HOLDS` check (:123), creates the assignment (:125), flush, completes the transfer. `completeTransfers(target, by, opts)` gains `opts.after?: (em, ctx: { members, group, now }) => Promise<Entry[]>` called inside the same `change()` before notices; no caller passes it yet.
- `modules/transfers/service.ts`: extract lines 128-148 of `insertTransfer` into `export async function createTransfer(em, v: Validated & { route }, by: { userId: string; officeId: string | null }, opts: { status: 'draft' | 'arranged'; policy: Policy })`; `insertTransfer` becomes lock + checks + call. Replace `MASTER_OFFICE_NAME` lookups (service.ts:133, complete.ts:105) by `masterOffice(em)`: the non-archived office with `role = 'master'` (new helper in `transfers/policy.ts` or `offices/`); no role found: return null (the existing code already treats null as "the Administrator approves").
- `modules/transfers/groups.ts`: extract `cancelGroupLocked(em, groupId)` from `cancelInstallation` (groups.ts:63-76); `cancelInstallation` calls it.
Tests (extend `tests/transfers-database.test.mjs`, `tests/transfers-units.test.mjs`):
- `an Installation of Steward seat 1 and 2 swapping people completes` (C6; fails today).
- `Master to Immediate Past Master and the new Master complete together or not at all, with the old Master holding Immediate Past Master and keeping the session` (the group test the issue asks for; kill one member's check: nothing changes).
- `the Master is found by role, and with no role the Administrator's approval is used` (replaces the by-name test).
- All existing transfer tests stay green.
Done when: nothing else changes for lodges using the old route.

### B1. Tables and migrations
Create `modules/installation/entities.ts` (4 entities of section 2), modify `offices/entities.ts` (`route`, the check, `arranged`), `platform/orm-options.ts`, `migrations/{mysql,postgres}/Migration…_installation.ts`, `migrations/index.ts`. Read the generated SQL; reorder by hand as in section 2.
Tests: `tests/installation-database.test.mjs`
- `the migration applies from a populated database on MariaDB 10.11, 11.x, MySQL 8.4 and PostgreSQL 17 and old transfers keep status and route 'invitation'`.
- `a second open plan for the same body is refused by the key; a closed one is not`.
- `an arranged transfer with no open marker is refused by the check, and a completed one with a marker is too`.
- `restore of a backup made before the migration still works` (extend `tests/restore.test.mjs` pattern).
By hand: apply on a copy of the real host's backup, then restore it.

### B2. Engine: the `arranged` status and the elect route
Modify:
- `transfers/policy.ts`: `OPEN` gains `'arranged'` (:5), `Status`; `notReady` (:41-47): a status `arranged` needs only `heldAt` null and the date (no `incomingUserId`, approvals empty). New words for the "waiting" text: "Waiting for the Installation."
- `transfers/complete.ts`:
  - `plan()` for a group: also returns `planId` when any member has `route = 'installation'` (a group is all one route: enforced in `createTransfer`) and, for that route, ADDS to `officeIds` the offices of the plan's `kept`/`vacant` items that have an active holder, so the `after` hook only touches offices that were locked in step 1 (locks, ascending, Administrator first).
  - `run()` step 2: after `lockGroup`, if `known.planId` lock the plan row (`lockWrite`) and require `state = 'confirmed'`, else `CHANGED`.
  - step 3 (readiness): for `route installation`: skip `starterGone` and the seat rule (C5); only the plan state `confirmed` and the date count. The entry records `plan` and `confirmedBy`. No `standsBehindInstallation` is written.
  - pass 1 (outgoing): if `t.outgoingAssignmentId` is set but that assignment is already ended, and nobody holds the seat, proceed as vacant and write `outgoingEnded: true` in the entry (C7). If another person holds the seat: `HOLDER_CHANGED`.
  - pass 2: if `incomingUserId` is null (route installation) resolve `User` by `incomingEmail`, creating it (`em.create(User, { email })`, flush) and `nativeUpdate` the transfer with `incomingUserId`, then proceed. The final update (`:128`) is `status: { $in: ['accepted', 'arranged'] }`.
  - after pass 2: `opts.after` hook (B4 uses it to apply `kept`/`vacant` items, mark the plan `done`, close the chairs' right, write the renewal entries).
  - Notices of :146-153: unchanged, so the former holder and the new holder are told by the engine. 
- `transfers/jobs.ts`: `ready()` (:24-30) accepts `arranged` without `incomingUserId` and, for the vacant-seat rule of C7, treats "outgoing ended and seat empty" as ready; `findDue` group loop (:47-56): skip `starterManages` when the members are `route installation` (C5), and add `due.stalled` for a due elect group that is not ready for more than 60 minutes once (`alreadyTold` on the group id, kind `installation.late`; B5 adds the notice).
- `transfers/jobs.ts` also: `Due` gains `plans: string[]` (confirmed plans with no group whose `effective_at <= now`), run by `finishPlan` (C5b); `transfersDue()` (jobs.ts:59-62) counts it so the tick enqueues.
- `transfers/cover.ts`: no change; add a comment saying the elect route is outside the seat rule and why (C5).
Tests (extend `tests/transfers-database.test.mjs`, `tests/transfers-units.test.mjs`, `tests/support/transfers.mjs`):
- `an arranged group completes by the date with no invitation, no approval and nobody who manages handovers signed in` (the tick, schedule actor).
- `a person unknown before gets an account at completion and holds the office; a person known keeps their user`.
- `completing twice (two ticks at once) completes once` (conditional update count).
- `before the date nothing moves; at the date everything moves in one transaction; one failing member changes none`.
- `the Master's assignment ended by an Administrator before the date: the new Master still takes the vacant seat` (C7).
- `somebody else was put in the seat meanwhile: the group refuses with HOLDER_CHANGED and nothing moves`.
- `the seat rule is not applied to the elect route: a seat that carries a permission nobody in the plan holds still completes, and the entry names the plan and who confirmed`.
- `a plan whose every office is kept: no group, the tick finishes the plan at its date, renewal entries are written, the plan is done and the Elect's right is gone` (C5b).
- `the old invitation route is unchanged` (an accepted single handover still needs approvals and acceptance).
- `a late tick (three hours, then two days after the date) completes with the same result` and `a restore between confirm and date holds the group; continueHeld, then the tick, completes it`.
By hand: none (covered on three servers); look at the audit text of a completed group.

### B3. Setting the Master Elect (lodge) and the Principals Elect (chapter)
New files: `modules/installation/permissions.ts`, `service.ts` (plan and chairs), `warnings.ts` (pure), `words.ts`.
Permission: add `installation.elect` to `PERMISSIONS` (offices/permissions.ts:7), `LABELS`, as a BODY permission; put it in `DEFAULT_OFFICES` for the Worshipful Master (and, from #93 PR 4, the First Principal) and into the Administrator's written fixed list (it is about "offices and who holds them"). Existing lodges get it through the offices screen or the same button, renamed `grantDefaults` in B3, which adds the missing rights of both features. The Worshipful Master KEEPS `transfers.manage` in this PR (issue's last bullet; question Q4).
Functions (every one checks permission itself, then again after the locks; actor kind person only; sign-in within 15 minutes through `requireSession(true)`, guard.ts:129):
- `suggestionsFor(body)`: the holder of the Senior Warden office (role) as lodge Master suggestion; null when vacant. Chapter: Second Principal for First, Third for Second, none for Third. Reads offices through the plan's own read function, not `offices.view`.
- `setElect(body, chairOfficeId, { choice, email | null, electedMeetingId, how, dispensationNote })`: needs `installation.elect` in the body. Inside the transaction, in the C11 order: lock the chair's office and the Immediate Past Master office, then the group if the plan has one, then the plan row (create it if none: `state = 'elect'`), then `mayNow` for the permission. For the plan route `cover_user_id` is not needed: drop that column (C5); `set_by` and `reason` are the record. The Administrator case: if the actor holds `installation.elect` only through the Administrator office, require that the chair's office (the present Master) has NO active holder and a `reason` (<= 200, `text()`), recorded in `installation_plans.reason` and the audit entry. `choice = 'continues'`: `elect = the present holder` (no email typed). `choice = 'suggested'`: the SW holder's email is taken on the server, not from the form. `elected_meeting_id` must be a meeting of that body and kind regular or installation (election happens at a meeting), status held or planned; `how` required unless continues.
  - If a plan is already `confirmed` and the chair's person changes: cancel the group and all its transfers through `cancelGroupLocked` (C10), plan back to `elect`, every item keeps its person and `transfer_id` null (kept as a draft, as the issue says), notify the old Master Elect (`installation.elect.removed`) and the new one (`installation.elect.set`). Arrangers of other chairs are told too. Entry `installation.elect.changed`.
  - Master Elect item: ensure the item for the Master office is `person`/`kept`, and the item for the Immediate Past Master office is `person` with the present Master's email (the outgoing Master becomes Immediate Past Master; LODGE ONLY: in a chapter the outgoing First Principal gets no office, only a level suggestion later, so no item is made for them); if the Master continues, neither (the IPM does not change by itself).
- `clearElect(...)` is not offered: only `setElect` again, or `cancelPlan` (B4).
- Warnings (pure, `warnings.ts`, never block, shown by the page): `A_YEAR_AS_MASTER_OR_WARDEN` (the person has no completed or ended assignment of at least 365 days in the offices with roles master, senior-warden, junior-warden in Akrogon's history, and no dispensation note: "Akrogon holds no record of a year as Master or Warden; the rule needs a year or a dispensation" Rules 105 and 109 [CHECK]); `THIRD_YEAR_AS_MASTER` (choice continues and the number of earlier kept years for this person in this office from `installation_items.applied_assignment_id` plus assignment length is two already: Rule 115, note the dispensation); chapter table `CHAIR_RULES` by role (Reg. 49 to 51) as data, [CHECK] [Q1].
Tests `tests/installation-database.test.mjs`:
- `only a holder of installation.elect in that body can set; the Senior Warden's holder or the Elect cannot set themselves` (the Master Elect without the permission is refused).
- `the Senior Warden is a suggestion: another person, and the present Master, can be chosen; a vacant Senior Warden suggests nobody and an email can still be typed`.
- `the suggested email is taken from the office, a different email in the form is ignored`.
- `the Administrator can set only when the Master's seat is empty, only with a reason, and both are in the history`; `the Administrator cannot set while the Master holds the office`.
- `a Master who continues: no handover for the Master office, no change of Immediate Past Master`.
- `changing the Master Elect after confirm cancels the group, keeps the items as a draft and tells both Elects`.
- `cross-body: a lodge Master cannot set a chapter plan`.
- `warnings: no year as Master or Warden; third year`.
- `every function refuses the pilot secret`.
By hand: set a Master Elect as the Master, then as an Administrator with the Master's seat ended; read the history page.

### B4. Arranging the officers, confirming, correcting, cancelling
`modules/installation/arrange.ts` (service). The narrow right `mayArrange(em, plan, userId)` is: the person is `elect_user_id` of a chair of this OPEN plan (all three Principals in a chapter) and the chair's choice is recorded. It is read inside the transaction after the plan lock (never the session). It gives NOTHING else: `transfers.manage` is not implied, no other office permission, and it ends when the plan leaves `elect`/`confirmed` (the plan row's `open_marker` becomes null: `done` or `cancelled`) or when the chair's person is changed. A test per function proves each of those.
Functions (lock order of C11; plain read first only to learn which offices to lock, re-checked under the locks, as complete.ts:41-56 does):
- `planView(body)`: arrangers and holders of `installation.elect` read it. Lists every office of the body in sort order (archived excluded, Administrator excluded), for each seat: present holder (email), the outcome, the person, `record_only` note ("records the election"), warnings (more offices than allowed for one person [CHECK, Q5]; offices left empty), per item the email state (`jobStateByKey`), and "Held by a restore". Reads addresses; no other screen shows them to these people.
- `setItem(planId, itemId, expectedUpdatedAt, { outcome, email? })`: `mayArrange`. `kept` = the present holder stays; `person` with an email equal to the present holder is stored as `kept`; `vacant`. Email via `emailOf` (service.ts:108). Conditional update naming `updated_at` (two Principals editing the same row: one wins, CHANGED). Bumps `revision` when the email changes. If the plan is `confirmed`: syncs this one item in the same transaction (cancel its old transfer with `cancelLocked` (service.ts:231, which notifies only users), create the new with `createTransfer(..., route 'installation', status 'arranged')`, queue the mails). After the Installation date has passed and before completion, "an address can be corrected until the date and afterwards": a correction after completion is NOT a handover: it is `correctAddress` below.
- `keepAllUndecided(planId)`: sets every undecided item to `kept` in one press.
- `confirm(planId)`: `mayArrange` (any one of the Principals in a chapter). Refused unless the plan has a linked meeting of kind installation, status planned, in the future; all items decided; the chair choices recorded. In one transaction: lock offices of items that need a transfer, create the group (name "Installation <date in lodge zone>", `effectiveAt = meeting.ends_at`, `createdBy = actor`) using the same insert as `createInstallation` factored out (groups.ts:17-26), create one `arranged` transfer per `person` item whose email differs from the present holder (vacant seats: outgoing none), the Master and IPM transfers included; items `vacant`/`kept` are applied by the completion hook; plan `confirmed`; one `installation_mails` row `welcome` per person item (job `installation.mail`, B6) EXCEPT where the same `(item, welcome, revision)` already exists (a re-confirm after a changed Master Elect sends no second welcome); notices to the present holders who leave ("The officers for next year have been arranged..." kind `installation.confirmed`) and to the chairs. Idempotent: pressing it again, or after a restore, creates only what is missing.
- `correctAddress(planId, itemId, email)`: `mayArrange` before completion (it is `setItem`); after completion (plan `done`), only `offices.manage` holders, through the existing offices screen: the doc and the page say so; no new function. (The right ends at completion, as the issue requires.)
- `cancelPlan(planId, reason)`: callable by a holder of `installation.elect` (the Master, or the Administrator under the same rule as `setElect`); `cancelGroupLocked`; plan `cancelled`; the present Master stays; the Elects and the arranged people are told (`installation.cancelled` for users; `installation_mails` `cancelled` for addresses already told). Covers "The Master Elect withdraws or cannot be installed".
- `completeNowByElect(planId)`: `mayArrange`, and only when the meeting is `held` or `ends_at` has passed; else the Master or an Administrator uses the existing "Complete all now" (groups.ts:79) which still needs `transfers.manage`. Calls `completeTransfers({ groupId }, by, { ignoreDate: true, after })` with `by.userId` set; `mayNow(...'transfers.manage')` at complete.ts:84 is replaced by `mayCompleteNow(em, by, planId)` for this route.
- `after` hook, applied by completion (B2) inside its transaction: for each `kept` item, entry `office.assignment.renewed` (`recordType office_assignment`, `recordId` the active assignment, `changes: { year: n }`) and `applied_assignment_id` set; for each `vacant` item with a holder: end that assignment exactly as complete.ts:118 does, entry `office.assignment.ended`, reason `installation`; plan `done`, `open_marker null`, `done_at`; entry `installation.done`; notices `installation.done` to the chairs.
- No other path creates `arranged` transfers; `startTransfer` and the old Installation screens do not accept `route installation`.
Tests (`tests/installation-database.test.mjs`):
- `the Master Elect who is not the Master can arrange every office and can start no handover, change an office, or complete another group` (the narrowness, per function).
- `a chapter: each of the three Principals Elect can change the list; a fourth person and the outgoing First Principal cannot`.
- `two Principals changing the same row at once: one wins, the other is told CHANGED`.
- `confirm creates one group and one transfer per changed seat, and none for kept or vacant`; `confirming twice, or after a restore, creates nothing twice`.
- `an address typed for an existing user links to that user; an unknown address creates no account until completion`.
- `a person replaced before the date: the old transfer is cancelled, the old person told, the new person welcomed, all in the history`.
- `after completion the right is gone`: the same person calls every function and is refused.
- `the continuing Master gets a renewal entry on the day, the Immediate Past Master is unchanged, and a third year warns`.
- `an elected office (Treasurer) shows "records the election"; a Principal in a chapter without a resolution that the Principals appoint shows every other office as recorded`.
- `an office with seats 4 (Stewards): each seat is its own item`.
- `no engine duplicated`: a test reads `modules/installation/*.ts` and fails if it contains `activeMarker: null` assignments or `em.create(OfficeAssignment` (only the completion code in `transfers/complete.ts` may start or end seats for a handover, plus the vacant item in the hook which uses the shared helper `endAssignmentRow`). Extract that helper from complete.ts:118 in B0 so the hook and the engine share it.
- Guard scan (`tests/guards.test.mjs`) covers the new actions file; add the narrow-right guards to the "no exception" assertions as the offices ones do (guards.test.mjs:126-150).
By hand: a full rehearsal with two real mailboxes (one known user, one new address), through to the date, in the local release; see B8.

### B5. Coupling to the meeting (move, cancel, held, kind change, late tick)
Modify (also the handover words so `arranged` has a label: `app/handovers/words.ts:17,20,26`, `app/handovers/messages.ts`, `app/handovers/[id]/page.tsx:131`, and the menu `Need` type in `modules/offices/menu.ts:10` gets `'elect'` so the Master Elect, who holds no office right, sees the Installation entry; `platform/orm-options.ts:11,16` lists the new entities) `modules/meetings/hooks.ts` (the seam of A3) and `modules/installation/meeting.ts`:
- `confirm` and `linkMeeting` take the MEETING row lock first (C11: meeting, offices, group, plan) and read `ends_at` under it, so a concurrent move cannot leave a stale group date; `onMeetingChanged` also writes `plan.effective_at`.
- `onMeetingChanged(em, before, after)` runs inside the meeting's transaction, AFTER the meeting row lock and BEFORE anything else (lock order C11: meeting first). It finds the open plan with `meeting_id = after.id`; if none, nothing.
  - `starts/ends` moved, status planned: lock group (conditional), `setGroupDate(em, group.id, after.endsAt)` (C9), entry `transfer.group.rescheduled` with from and to, notices `installation.meeting.moved` to the chairs, the present holders who leave, the Master. For people with no account the mail `moved` (their address from the item).
  - moved into the PAST while the plan is `confirmed` and the old end already passed: refused (`INSTALLATION_PASSED`: "The officers have already changed; the Installation cannot be moved back"). If the group is already completed, any move is refused for the same reason.
  - status `cancelled`: `setGroupDate(null)` (so `findDue` skips it: groups.ts / jobs.ts:47 filters `effectiveAt != null`), the transfers stay (waiting), notice `installation.meeting.cancelled` to the Master and the chairs ("The officers do not change until the Installation is on the calendar again"). The plan page offers "Link another meeting". Reinstating the meeting to planned restores the date.
  - status `held`: group date = `min(ends_at, now)` so the tick completes it at once (the owner's "earlier with a button once the Installation is done"); the plan page also shows the button of `completeNowByElect`.
  - kind changed away from `installation` while a plan is linked: refused (`HAS_PLAN`).
  - `linkMeeting(planId, meetingId)`: `mayArrange` or `installation.elect`; a meeting of the same body, kind installation, planned, in the future; sets `plan.meeting_id`; if `confirmed`, sets the group date.
- The late tick: `findDue` already stalls an unready due group (B2); add notice kind `installation.late` (to the Master, the chairs and `managersOf(em)`, service.ts:84), text "The Installation has not taken effect. Open the Installation page to see why." Once only per group.
- The tick cadence (cron on the lodge's host, "within 15 minutes", notices/words.ts:8): copy on the plan page says "the officers change when the Installation meeting is due to end, or at the next scheduled run after it; the outgoing officers keep their access until then".
Tests (`tests/installation-database.test.mjs`, `tests/meetings-database.test.mjs`):
- `moving the meeting moves the group's date, writes a history entry and tells the right people; nothing is told twice on a second identical save`.
- `moving it three hours later, while the tick runs at the old time: the tick does not complete early` (the date is read under the group lock).
- `cancelling the meeting: nothing changes at the old time, the Master is told, reinstating restores the date`.
- `marking it held completes at the next tick`.
- `a move after completion is refused`.
- `edit of the meeting and an Installation completion at once do not deadlock and give one winner` (two connections, lock order C11).
- `an Installation meeting ending 01:30 local on the night the clocks go forward is refused at entry (A1), and one ending 23:00 on the Saturday before takes effect at 23:00 local = 23:00Z in winter and 22:00Z in summer`; `the October night: an end at 01:30 takes the first (summer) occurrence and the instant is stored`. These are database round trips plus the pure helper. Note: nothing in the engine injects a clock (`jobs.ts:33` and `complete.ts:85` call `new Date()`, and `tests/support/transfers-hooks.mjs` only stands in for `next/headers`), so tests that need the date to have come set `transfer_groups.effective_at`/`installation_plans.effective_at` in the past by SQL, as the existing group tests do; do not add a clock hook.
- `a lodge that changes its zone setting after confirming: the instants do not move, the page shows the new local time` (documents the choice of storing UTC).
By hand: move and cancel an Installation meeting on the local release and read the emails; check the page text about the tick.

### B6. The email job, and the new notices
- `modules/installation/mail.ts`: `installationHandlers['installation.mail']` (`repeatable: false`, modelled on `inviteHandlers`, invite.ts:104-135): payload `{ mailId }` only; reads the row; skips if the item's current revision is not the row's revision or the plan is closed (a stale welcome is never sent); `sendMail(to, subject, body, lodgeNameForMail())` (platform/mail). Welcome text: office name, lodge name, the day from which the office is held (in the lodge zone, with the clock if the meeting has one: `dateTimeIn`, zone.ts:43), "You were asked in person and no reply is needed", "Nothing is granted before that day", "Sign in with this email address and a code at https://<host>/". No token, no link that changes anything, no names of other people. `withdrawn`, `moved`, `cancelled` have their own short texts. Register in `app/api/internal/tick/route.ts:13` through `transferHandlers` composition (`transfers/jobs.ts:102` pattern) and in `sendNow()` (`complete.ts:160`).
- `modules/notices/words.ts` (NOTICE_KINDS :3-20 and SUBJECTS :23-40, both typed per kind): add `installation.elect.set`, `installation.elect.removed`, `installation.confirmed`, `installation.meeting.moved`, `installation.meeting.cancelled`, `installation.late`, `installation.cancelled`, `installation.done`. Fixed sentences with the office name only, as today.
- Resend: `resendMail(itemId)` (`mayArrange`, max 3 `seq`, 60 s apart like `RESEND_GAP_MS`, policy.ts:12) for a mail whose job is `failed` or `uncertain`; never automatic (a job that died stays `uncertain`).
Tests: `tests/installation-mail.test.mjs` with the SMTP stub (`tests/support/smtp.mjs`): `the welcome says office, lodge, date in the lodge's zone and no secret`; `a mail for a replaced address is never sent as a welcome`; `a failed mail shows beside the name and does not stop the Installation`; `a runner killed mid-send leaves it uncertain and it is not sent again by itself`; `a person with no account gets the mail; a person with an account also gets the in-app notice`; `tests/audit-words.test.mjs` (existing) must pass with the new notice kinds.

### B7. Screens
Routes under `app/installation/` (members' area, plain forms, no JavaScript needed, same pattern as `app/handovers/`):
- `/installation` : for a holder of `installation.elect` or an arranger. Top: "Master Elect" (lodge) or "The three Principals Elect" (chapter): the present suggestion, the three choices (the Senior Warden's holder is pre-selected as a suggestion and says "Suggested"; Another person; The present Master continues), the meeting at which the election happened (select from held/planned meetings of kind regular/installation), "By ballot / sole nominee declared", the reminder about a year as Master or Warden and dispensation (a warning, not a block), and a free field for the dispensation note. The page says plainly: "This records the election; it does not replace it."
- `/installation/arrange` : one table, every office in order with seats, present holder, a choice per row (Keep / Another person / Leave empty) and an email box, "elected: records the result" labels, warnings as text, per-name email state ("Welcome sent", "Not sent: send again", "Waiting"), a visible list of every address before "Confirm", new addresses marked "Not known yet". Buttons: "Keep everyone not yet decided", "Confirm the list", "Send again" and for the Master/Administrator "Cancel the Installation". Server-side only: no client script is required; the state of the page comes from `planView`.
- Home (`app/home/page.tsx`): a card for a person who is a chair's elect: "You are Master Elect: arrange the officers", disappears when the plan is done.
- Menu: "Installation" entry for those who may see the page (`modules/offices/menu.ts`), not through a permission string alone: the menu function also lists chairs' elects (read from `installation_chairs`), so the Master Elect, who holds no office permission, sees it.
- Pages never offer a button that the service would refuse for that person (cosmetic only: the service decides).
Tests `tests/installation-screens.test.mjs`: `a Master Elect sees the arrange page and none of the Master's other pages`; `every address is on the confirm list and new ones are marked`; `without script the whole flow works`; `a chapter shows three arrangers and the right words (First Principal Elect)`; `the page of a stranger is a 403 and tells nothing`; guards scan.
By hand: owner reads every sentence; Master Elect on a phone.

### B8. Rehearsal, documents, wiki
- `tests/rehearsal-database.test.mjs` exists (WT): add `Installation rehearsal` : a populated lodge, a Master Elect from the Senior Warden, 9 officers with two Stewards swapping, one new address, one corrected address, the meeting moved once, the date reached by a late tick, with the clock set at a change of summer time, then every table compared (before/after backup restore).
- Docs: update `docs/office-and-handover-model.md` (the "Planned for an Installation" paragraph, the lock order, the new status), `docs/authentication-and-permissions.md` (new permissions), `docs/acceptance-criteria.md` (status words: *Implemented* then *Tested*), `docs/database-strategy.md` migration note, `docs/development-roadmap.md`, wiki maintenance page. Statuses stay *Planned* until the tests have passed.
- By hand on a REAL host (the owner's second gate): one real Installation with real mail, the real cron, a real clock change if one falls within the test window (the 2027 dates: 28 March, 31 October for the UK and Athens).

## 4. Permissions summary

| Right | Held by | Gives | Checked in |
|---|---|---|---|
| `meetings.view` | every officer by default | read the calendar of that body | every read function of `meetings/service.ts` |
| `meetings.edit` | Secretary, Master, Director of Ceremonies by default | create, change, cancel meetings and items | every write function |
| `installation.elect` | Master (First Principal in the chapter), Administrator in the fixed list | set, change, cancel the plan; Administrator only when the seat is vacant | `setElect`, `cancelPlan`, `linkMeeting` |
| narrow arrange right | the Elect(s) of the open plan, derived from `installation_chairs`, not stored as a permission | set items, confirm, correct addresses, complete when held, resend mail; nothing else; ends at plan close | `mayArrange` in every function of `arrange.ts` |
| `transfers.manage` | unchanged | the old route, "Complete all now" | unchanged |

## 5. Time zones and summer time (all in one place)

- Meetings are entered as local day + local time in the installation's zone and stored as UTC instants plus a copy of the zone name. Everything that decides something uses instants: the group date is `meeting.ends_at`; the tick compares instants (`jobs.ts:48`). Nothing compares local times.
- A local time that does not exist (spring forward) is refused; an ambiguous one (autumn) takes the first occurrence and the screen prints the offset. A pattern is computed on local calendar days, then each local time is converted, so "19:00" stays 19:00 local on both sides of a change.
- Warnings (Sunday, Christmas, Good Friday, same day) use the LOCAL day in the stored zone.
- If the lodge later changes its zone, existing instants do not move and the local reading changes; the page shows the zone it is using. (Owner question Q6 if this is not wanted.)
- Meeting moved: the group date follows in the same transaction. Tick late: completion is the same function with the same result; the outgoing keep access until then, and the plan page says so. Tick on a day with 23 or 25 hours: irrelevant (instants).

## 6. Moved or cancelled meeting, late task (summary table)

| Event | Result |
|---|---|
| Meeting moved later or earlier (still future) | group date follows; history entry; chairs, leavers and Master told; address-only people get a short mail |
| Moved into the past after completion | refused |
| Meeting cancelled | group date cleared, nothing moves, Master and chairs told, plan waits; "Link another meeting" or "Cancel the Installation" |
| Meeting reinstated | date restored |
| Meeting marked held | takes effect at the next tick; the Master Elect's button does it at once |
| Tick runs late (minutes, hours, days) | same completion when it runs; outgoing officers keep access meanwhile; one `installation.late` notice if a due group is not ready for an hour |
| Tick never runs | "Complete all now" by the Master or Administrator, or the Master Elect's button once held |
| Restore between confirm and date | transfers held; page says paused; Master/Administrator `continueHeld`; confirm repairs missing transfers |

## 7. Risks, ranked

1. B2 + B4 `after` hook inside `complete.ts`: the one place where a mistake moves real offices wrongly. Mitigated by the two-pass change being tested in B0 on its own first, and by the "no second engine" test.
2. The migration of B1 on the live host (check constraint swap on MariaDB; no rollback). Keep the check swap as the last statements of the one file, in the stated order, and rehearse on a copy of the real backup.
3. Address typed wrongly gives an office to a stranger on the day: only mitigated by the address list at confirm, marking new ones, and correction until the day (owner decided).
4. Lock order change (C11): a deadlock between the meeting edit and completion; test with two connections.
5. Unwritten chapter rules (warnings, starting list of work, Reg. 49 to 51 chair rules): the chapter must not ship with invented rules.

6. Mail volume on the day: confirm sends about 25 to 50 welcomes at once and the host allows about 40 an hour (`auth/service.ts:18`: `PER_INSTALLATION = 30`); the same evening new officers each need a sign-in code from the same budget. The job queue sends at the tick's pace; the page shows "Not sent yet" per name. Test with the SMTP stub at 50 names; real-host check by hand.
7. Zone copy on the meeting (`meetings.zone`): after a zone change, stored warnings do not exist (they are computed) but display uses the copy while other pages use `lodgeZone()`. Acceptable in A, or drop the column and use `lodgeZone()` everywhere (simpler; decide in A2; Q6).

## 8. Not done / limits (state them in the docs)

Deputies are not arranged at the Installation. Linking candidates to meeting items comes with members. No summons, running order or minutes (later phases use the same items). The Master Elect's right does not cover other handovers during the year.

## 9. Questions only the owner can answer

Q1. The chapter's warnings (Reg. 139/140 equivalents), the chapter's starting list of work and kind names ("convocation"), and the Reg. 49 to 51 chair rules: who with current knowledge supplies them? Until then the chapter calendar has no warnings and an empty starting list.
Q2. Should the Installation take effect automatically at the PLANNED END of the meeting (the issue's proposal) even when the Secretary has not marked it held? Risk: a postponed meeting not yet edited changes the officers on the old night. Alternative: only when marked held or at planned end plus a limit (for example 12 hours) with a warning to the Master. I have built the issue's rule; the choice is one line in `findDue`.
Q3. In the chapter, who sets the three Principals Elect (the issue speaks of the Master)? Proposal: the First Principal, and the Administrator when the First Principal's seat is empty.
Q4. Does the Worshipful Master still get `transfers.manage` by default (issue's last bullet)? Kept in B3; removing it later is a defaults change plus a button, because existing lodges keep what they have.
Q5. What does Rule 104(a) allow for how many offices one person holds? I wrote the warning as "holds more than one office, except Steward and Tyler [CHECK]"; someone with current knowledge must confirm.
Q7. May an elect Installation skip the seat rule (a seat is normally filled only with somebody whom a person holding every permission of the seat stands behind)? Built: yes, because the election recorded at a meeting is the authority; the alternative (an Administrator approves each seat) takes back the point of the owner's decision that nobody must act on the night.
Q6. If the lodge changes its zone later, should meetings stay at the same instant (built) or the same local clock time?
