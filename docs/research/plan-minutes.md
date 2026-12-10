# Plan: minutes of meetings and a basic PDF (#145)

**Status: *Implemented* for steps 1 to 3 below; database tests written, not run; no screens yet.**

## Goal
The Secretary (Scribe E.) drafts the minutes of a held meeting, with every save kept as a version. Once a later meeting approves them they are marked confirmed (that meeting, and the Master or First Principal who signed, are named). Confirmed minutes cannot be edited: they are corrected by a new version that keeps the old. Members of the body read confirmed minutes at or above a degree the Secretary sets. A PDF of the confirmed minutes is stored as a file at that degree.

## Tables (both families, code-first)
- `minutes`: `id`, `body`, `meeting_id` (unique: one set of minutes per meeting), `min_rank` 1-4, `status` draft|confirmed, `confirmed_by_meeting_id`, `confirmed_at`, `chair_person_id` (who presided over the confirming meeting), `pdf_file_id`, `created_at`, `updated_at`.
- `minutes_versions`: `id`, `minutes_id`, `number` (unique with `minutes_id`), `text`, `reason` (a correction says why), `author_user_id`, `author_name`, `author_office`, `created_at`. Never updated or deleted.

## Permissions
- New body permission `minutes.manage` (draft, save, confirm, set the degree, make the PDF): Secretary and Scribe E. only; never the Administrator office.
- Reading has no permission: a linked active or honorary member of the body whose degree is at or above `min_rank` (`memberAccess`, as files). Drafts are read only by holders of `minutes.manage`; the version history of confirmed minutes likewise. Reading refuses with the answer for "not there".
- The degree set may not be above the officer's own degree (as files). Audit entries carry `visibleRank` = `min_rank` and no text.

## Services (`src/modules/minutes/service.ts`)
`draftMinutes(meetingId, text)` (meeting must be held; creates minutes + version 1), `saveMinutes(minutesId, text, reason?)` (draft: new version; confirmed: reason required, new version, status stays confirmed), `confirmMinutes(minutesId, confirmingMeetingId, chairPersonId)` (draft only; the confirming meeting is the very next held meeting of the same body after the minutes' meeting, else NOT_NEXT; the chair is an active or honorary member of the body), `setMinutesDegree(minutesId, rank)` (also moves the PDF file), `getMinutes(minutesId)`, `listMinutes(body)`, `issueMinutesPdf(minutesId)` (confirmed only; stores a PDF through the file store as a `files` row at the minutes' degree, replacing the earlier PDF). Lock order: meeting row, minutes row. Change and audit entry in one transaction; bytes are written before and removed if the transaction fails.

## PDF
`src/platform/pdf.ts`: pure JavaScript, no dependency, A4, Liberation Sans embedded (Latin with accents, Greek, Cyrillic; `third-party/fonts`), `makePdf({ title, blocks })` with headings, paragraphs and tables. The summons can use it as it is.

## Steps
1. This plan. 2. PDF writer and tests (built). 3. Tables, permission, services, database tests (built, not run). 4. Screens (built, not seen in a browser): the Minutes section of the meeting page (start, new version or correction, confirm, degree, make the PDF, versions with `?version=n`), the list `/minutes` with body tabs, the menu entry Minutes (shown, as Files, to every signed-in member of a body; the page shows only what the degree opens), words and actions in `src/app/minutes`.

## Questions for the owner
- Decided by the owner (on #145): every alphabet must print (done: Liberation Sans subsets, SIL OFL 1.1, embedded as TrueType with a ToUnicode map), and minutes are confirmed only at the very next held meeting of the body (done: NOT_NEXT).
- The PDF names the chair and the author. After an erasure of that person the stored PDF still has the name. Regenerate or remove PDFs on erasure?
- Should the Master and the Secretary both see drafts? Today only `minutes.manage` holders.
