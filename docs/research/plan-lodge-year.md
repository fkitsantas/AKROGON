# Plan: the lodge-year calendar (#160)

**Status: steps 1 and 2 *Implemented* (services, job, tables, the Lodge year page); database tests written, not run; screens not seen in a browser.** Written on 10 December 2026. It is the shared block "Lodge-year calendar" of [office-sections-plan.md](office-sections-plan.md) (section 2 table, section 4 "Yearly moments shared by offices"). What is marked [CHECK] needs somebody with current UGLE knowledge.

## Goal
Each body (lodge, chapter) records the yearly dates its by-laws fix, and the right offices are reminded in time, with no one remembering them. The dates are not meetings: where one is held at a meeting (election, installation) the page links to the meeting in the calendar of meetings (`src/modules/meetings`, read only) and never copies it.

## The dates (per body, as a day and month each year)
| Kind | Meaning | Rule | Reminded offices (lodge / chapter) | Default lead |
|---|---|---|---|---|
| `election` | election meeting: Master (Principals), Treasurer, audit committee | 105, 112, 153(c) | secretary, master / scribe-e, first-principal | 42 days |
| `installation` | installation (within 5 weeks of the election, 105(b)) | 105(b), 116 | secretary, master, director-of-ceremonies / same in the chapter | 42 days |
| `year_end` | subscription year end | 145, 146 | treasurer, secretary | 30 days |
| `accounts` | accounts date (audit certificate before the third meeting after it, 153(d)) | 153 | treasurer, secretary | 30 days |
| `return_due` | annual return, one month after the year end; derived, never typed | 146, 147 | secretary, treasurer, master | 14 days |
Each row has its own lead time (days) the Secretary may change. `return_due` is `year_end` plus a number of months (default 1; 3 "elsewhere", an owner question). [CHECK] every rule number and the month counts.
Not in step 1, see "Steps": audit-committee and the third-meeting check, dues year-start charges (145), Provincial return (149), reminder when no date is set.

## Tables (both families, code-first, no foreign keys)
- `lodge_year_dates`: `id`, `body`, `kind`, `month` (1-12), `day` (1-31), `lead_days` (0-120), `return_months` (1-6, used by the year end only), `set_by`, `set_by_office`, `created_at`, `updated_at`. Unique `(body, kind)`; checks on body, kind, month, day, lead. A 29 February date falls on 28 February in a common year.
- `lodge_year_reminders`: `id`, `date_id`, `body`, `kind`, `occurs_on` (day), `created_at`. Unique `(body, kind, occurs_on)`: the proof that this occurrence was reminded. Both tables are in the backup (a test compares them).

## Services (`src/modules/lodgeyear`)
- `dates.ts`, pure: kinds, default roles and leads, `occurrenceOn(date, year)`, `nextOccurrence(date, today)`, `returnDue`, `dueNow(rows, today)`.
- `service.ts`: `listLodgeYear(body)` (needs `meetings.view`): each date with its next occurrence, the derived return, and the nearest planned meeting of kind `installation` or `regular` on or after it (an id to link to). `setLodgeYearDate(body, kind, input)` and `clearLodgeYearDate(body, kind)` (need `meetings.edit`: the Master, Secretary and Director of Ceremonies; the Administrator office never). Each checks the right itself, again after the lock, and writes change and audit entry (kind and field names only, no free text) in one transaction.
- `jobs.ts`: job kind `lodgeyear.due` (repeatable). The tick enqueues it at most once a day (key `lodgeyear.due:YYYY-MM-DD`). For each date whose lead has begun and whose occurrence has not passed, in one transaction: lock the date's row, insert the `lodge_year_reminders` row (the unique key makes a second run do nothing), add one open office task per reminded office that exists and is not archived (title from code, due on the date), and one notice (`lodgeyear.reminder`, no email) to each current holder. Nothing is kept in memory; a run that dies is run again safely.

## Permissions
Per body, from active office assignments only. No new permission in step 1: `meetings.view` reads, `meetings.edit` changes. A holder in the lodge sees and changes nothing of the chapter's. The notice and the tasks go to offices of the same body. [Owner question 1.]

## Screens (step 2)
A "Lodge year" page in the Lodge section after Meetings: a table of the dates with the next one highlighted, links to the meeting, a form per date (month, day, lead), and the list of reminders sent. No JavaScript needed, one backend design, WCAG 2.2 AA.

## Steps
1. Built: dates (pure, 8 unit tests passing), tables, migrations (both families), services, the daily job, a notice kind, the tick line, database tests (written, NOT run). Step 1 reuses meetings.view and meetings.edit; the return is one month after the year end (a constant).
2. Built: the Lodge year page (/lodge-year, menu entry under Lodge and Chapter, needs meetings.view; changing needs meetings.edit), a form for each date, Remove behind a Confirm; the months for the return are now a setting on the year end (1 to 6, default 1, marked as needing checking); once a year, when a date is not set, one task and a notice for the Secretary (the Scribe E. in a chapter). Not built: a Home "needs doing" row.
3. Audit committee and third-meeting check (153(c), (d)), dues year start (145), Provincial return (149); a reminder when a date is missing; one email digest if the owner wants it.
4. Feed the returns pack (S7) from `year_end`.

## Questions for the owner (recommended defaults)
1. Which permission changes the dates? Decided: `meetings.edit` for now (Master, Secretary, Director of Ceremonies); a separate `lodgeyear.manage` held by the Master and Secretary only if the lodge wants it narrower.
2. Reminders are in-app notices plus office tasks, no email. Recommended: yes; an email digest later.
3. Do by-laws ever fix a rule such as "the third Friday of March" rather than a day? Recommended: day and month now; link to the actual meeting for the real night.
4. Return due: one month after the year end (London and Province) or three elsewhere? Decided: a setting per body, default 1 [CHECK].
5. Should the lodge be reminded when a date is not set at all? Decided: yes, one task a year for the Secretary.
