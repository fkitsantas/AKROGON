# Plan: import and export of members, and candidates (#144)

**Status: *Planned*.** Written on 10 December 2026. Steps 1 and 2 and the contacts are written (typecheck, lint and the pure tests pass; the database tests are written and not run, so none of it is Tested).

## Goal

1. Bring the members of a body in from a spreadsheet instead of typing them. 2. Take the list out again as a file. 3. Record candidates before they are members.

## Step 1: import and export (no new table, no migration)

- **Import**, `members.create` in the body. Three screens on one page, `/members/import`, which works without JavaScript: choose the file; say which column is which (guessed from the headings: first name, surname, known as, email, membership number, member since; common spellings of the headings are guessed; there is no preset for any other system, because Akrogon is the lodge's first system, and a person can always choose the column); preview with the errors row by row; import.
- The file is read in memory (at most 256 KB and 2 000 rows, CSV or tab-separated, `,` `;` or tab found from the first line, a byte-order mark and quotes handled). It is never stored. Between the screens the text travels in the page itself (a hidden field), so nothing is kept on the server; the page is `no-store`.
- Preview and import use the **same function**: the import checks every row again inside the transaction, so a preview that was true a minute ago decides nothing. One bad row means nothing is imported (all or nothing; the person fixes the file and sends it again).
- Row errors, in words: a name missing or too long; a date that is not a day that has passed; a number longer than 32; an email that is not an address; **an email already on file** (a person of this body, a person of the other body, or an earlier row of the same file; compared without capitals). A person who is a member of the other body is not made one by import: the page says to use "Add a member", which offers them.
- One transaction: every person, membership and first status, then **one** audit entry (`member.imported`, count only; no name, no address). Lock first, then read: the actor's permission and the open body are read again after the lock, and the emails are read again after it.
- Not in the file, ever: a degree (a level is set by a person, never by a file; plan section 0, rule 3), a status other than active, any file of the lodge's own.
- **Export**, `members.view` in the body. `exportMembers(body)` returns the CSV text of the body's members: name, known as, number, status, member since. Erased members (this body's `erased_at`) and anonymised people are left out. Email is **not** exported: contact data is its own tier (`members.contact.view`, planned, not built). Every cell that starts with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with an apostrophe (spreadsheet formula injection), and quotes are doubled. One audit entry `member.exported` (count only), because a list of members leaving the system is worth a line in the history. The route handler `GET /members/export?body=` sends it as an attachment, `nosniff`, no-store, UTF-8 with a byte-order mark so that Excel reads names correctly.
- Permissions: nothing new. Services: `previewImport`, `importMembers`, `exportMembers`, in `src/modules/members/import.ts` and `export.ts`; the CSV reader and writer are pure code in `csv.ts` (no dependency). Actions only pass the form on.

## Step 2: candidates (built, database tests not run)

The owner decided on 10 December 2026 (#144): the body decides inside the lodge, so Akrogon has no ballot, no vote, no count and no ballot screen. It records the **outcome** the body reached.

- Table `candidates` (migration `candidates`, both families): body, name, email (optional), proposer and seconder (members of the body, two different people, active or honorary), the meeting of the calendar at which the body decided (optional), outcome (`pending`, `elected`, `not_elected`, `withdrawn`), the day, and the person made of an elected candidate.
- Permission `candidates.manage`, per body, by default the Secretary and Scribe E. only; never the Administrator office. Every service checks it itself, and again after the lock on the row.
- `addCandidate`, `recordOutcome` (once), `initiate` ("initiate" in the lodge, "exalt" in the chapter: person, membership, active status and the first degree, rank 1, in one transaction with the entry), `removeCandidate` (a pending or an elected candidate who will not join), `listCandidates`.
- Not elected or withdrawn: the name, address, proposer, seconder and meeting are deleted when the outcome is recorded; only the body, the outcome and the day stay. The history entry names nobody. After initiation the candidate row loses its name and address too (the person's record holds them). A proposer or seconder erased by the body shows as "Former member".
- Screen: `/members/candidates`. Left out: any record of how anybody voted (never), a link from the candidate to a mailbox or notice.

## Contacts (address, phone): built, database tests not run

Owner's decision, 10 December 2026 (#144): optional, off by default, switched on by a setting of the body, seen only with `members.contact.view`.
- Columns `people.phone` and `people.address`; switches `installation_settings.contacts_lodge` and `contacts_chapter` (migration `contacts`). The switch is changed with `settings.edit` in the body (`setContactSetting`); with it off nothing is shown or written, and what is stored stays until the person is erased.
- Permission `members.contact.view`, by default the Secretary and Scribe E.; never the Administrator office. `getContacts` and `setContacts` check it themselves. The history says "phone, address" and never the values.
- Erasure (`anonymisePerson`, and `cutAccess` after a restore) clears both; the person's own data export holds them. Shared with the other body, as the email already is: a member of both bodies has one phone and one address, seen by either body's contact officers while its setting is on.
- Import and export carry them only when the body's setting is on; the export only for an officer who also holds `members.contact.view`.

## Questions for the owner

1. **Shared contact details.** A person who is a member of both bodies has one phone and one address, kept on the shared person record like the email. Should each body keep its own instead? Recommendation: keep it shared (one person, one phone), unless a body must not see what the other typed.
2. **Retention.** How long a former member's phone and address are kept before the Secretary erases them (erasure clears them now); [CHECK] by someone with legal knowledge.
