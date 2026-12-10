# Plan: import and export of members, and candidates (#144)

**Status: *Planned*.** Written on 10 December 2026. Step 1 is written (typecheck, lint and the pure tests pass; the database tests are written and not run, so it is not Tested). Step 2 is not built.

## Goal

1. Bring the members of a body in from a spreadsheet instead of typing them. 2. Take the list out again as a file. 3. Record candidates before they are members.

## Step 1: import and export (no new table, no migration)

- **Import**, `members.create` in the body. Three screens on one page, `/members/import`, which works without JavaScript: choose the file; say which column is which (guessed from the headings: first name, surname, known as, email, membership number, member since; the headings of Lodgeroom and Hermes-style exports are in the guess list, **not checked against a real export**: see the questions); preview with the errors row by row; import.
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

## Contacts (address, phone)

`docs/research/plan-members-and-files.md` section 10 already plans them: off by default, switched on by the lodge, in their own tier `members.contact.view`. Not built here, because switching on is the owner's decision (question 2).

## Questions for the owner

1. **Contacts.** May Phase 4 add address and phone behind a lodge setting and `members.contact.view`, and may import fill them? Until then import has no such columns and the export has none.
2. **Real exports.** Can the owner send one anonymised export from Lodgeroom and one from the Hermes-style list, to check the heading names? The guess list is from memory and is marked as such.
3. **Email on import.** Import stores the email of each person (it is how a person is invited to link their sign-in). Is that wanted, or should import leave it empty and let the Secretary type it when inviting?
