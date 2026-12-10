# Plan: import and export of members, and candidates (#144)

**Status: *Planned*.** Written on 10 December 2026, on top of the members work of #107, #111, #113, #120 and #134 (`docs/research/plan-members-and-files.md`). Step 1 is built and tested without a database; the database tests are written and not run. Step 2 is not built.

## Goal

1. Bring the members of a body in from a spreadsheet instead of typing them. 2. Take the list out again as a file. 3. Record candidates before they are members.

## Step 1: import and export (no new table, no migration)

- **Import**, `members.create` in the body. Three screens on one page, `/members/import`, which works without JavaScript: choose the file; say which column is which (guessed from the headings: first name, surname, known as, email, membership number, member since; the headings of Lodgeroom and Hermes-style exports are in the guess list, **not checked against a real export**: see the questions); preview with the errors row by row; import.
- The file is read in memory (at most 256 KB and 2 000 rows, CSV or tab-separated, `,` `;` or tab found from the first line, a byte-order mark and quotes handled). It is never stored. Between the screens the text travels in the page itself (a hidden field), so nothing is kept on the server; the page is `no-store`.
- Preview and import use the **same function**: the import checks every row again inside the transaction, so a preview that was true a minute ago decides nothing. One bad row means nothing is imported (all or nothing; the person fixes the file and sends it again).
- Row errors, in words: a name missing or too long; a date that is not a day that has passed; a number longer than 32; an email that is not an address; **an email already on file** (a person of this body, a person of the other body, or an earlier row of the same file; compared without capitals). A person who is a member of the other body is not made one by import: the page says to use "Add a member", which offers them.
- One transaction: every person, membership and first status, then **one** audit entry (`members.imported`, count only; no name, no address). Lock first, then read: the actor's permission and the open body are read again after the lock, and the emails are read again after it.
- Not in the file, ever: a degree (a level is set by a person, never by a file; plan section 0, rule 3), a status other than active, any file of the lodge's own.
- **Export**, `members.view` in the body. `exportMembers(body)` returns the CSV text of the body's members: name, known as, number, status, member since. Erased members (this body's `erased_at`) and anonymised people are left out. Email is **not** exported: contact data is its own tier (`members.contact.view`, planned, not built). Every cell that starts with `=`, `+`, `-`, `@`, tab or carriage return is prefixed with an apostrophe (spreadsheet formula injection), and quotes are doubled. One audit entry `members.exported` (count only), because a list of members leaving the system is worth a line in the history. The route handler `GET /members/export?body=` sends it as an attachment, `nosniff`, no-store, UTF-8 with a byte-order mark so that Excel reads names correctly.
- Permissions: nothing new. Services: `previewImport`, `importMembers`, `exportMembers`, in `src/modules/members/import.ts` and `export.ts`; the CSV reader and writer are pure code in `csv.ts` (no dependency). Actions only pass the form on.

## Step 2: candidates (not built)

- Table `candidates` (per body): person's first and last name, email optional, proposer and seconder (person ids of members of the body, different people, both active), `ballot_meeting_id` (a meeting of the body from the calendar), `outcome` (`pending`, `elected`, `not_elected`, `withdrawn`), `person_id` once initiated. Services: `listCandidates`, `addCandidate`, `recordOutcome`, `initiate` (outcome must be elected; one transaction: person, membership, first status, first degree row through the `levels` code with source `here`, candidate marked; the degree rank 1 is "initiated" in the lodge and "exalted" in the chapter). New permission `candidates.manage` (Secretary; Membership Officer), checked in the body.
- **Blocked by the owner** (question 1 below).

## Contacts (address, phone)

`docs/research/plan-members-and-files.md` section 10 already plans them: off by default, switched on by the lodge, in their own tier `members.contact.view`. Not built here, because switching on is the owner's decision (question 2).

## Questions for the owner

1. **Ballot results.** `plan-members-and-files.md` section 10 says ballot results are *never offered*. The task for candidates asks for "elected / not elected / withdrawn". A candidate who was not elected is a named person who was turned down, and a lodge keeping that list is keeping sensitive personal data about someone who is not a member and never agreed. Options: (a) keep the outcome but delete a not-elected or withdrawn candidate's name when the outcome is recorded (recommended); (b) keep only candidates who were elected (no refusal ever recorded); (c) keep everything as asked. The ballot is secret in the lodge: the system records only the result the Secretary announces, never who voted how.
2. **Contacts.** May Phase 4 add address and phone behind a lodge setting and `members.contact.view`, and may import fill them? Until then import has no such columns and the export has none.
3. **Real exports.** Can the owner send one anonymised export from Lodgeroom and one from the Hermes-style list, to check the heading names? The guess list is from memory and is marked as such.
4. **Email on import.** Import stores the email of each person (it is how a person is invited to link their sign-in). Is that wanted, or should import leave it empty and let the Secretary type it when inviting?
