# Plan: members, degrees and files by degree (#94), with the members of Phase 4

**Status: *Planned*. A work plan written on 8 December 2026 by reading the code of the redesign branch; nothing in it is built or tested. Check the line numbers again before coding. The [approved design](craft-and-royal-arch-design.md) decides where the two differ, unless the owner has agreed to the change.**

Status of this document: a plan. Nothing is built. Read-only study of `docs/`, of the design `docs/research/craft-and-royal-arch-design.md` (corrections at its top outrank the text), of the Phase 4 plan in this folder (`phase4-plan.md`) and of the newer code in `feature/redesign`. No build, test, container or browser was run. Nobody codes any of this before a real handover has passed on a real host.

Built after #93 (body, typed guard), #89 (calendar) and #90 (elect of a chair). This plan assumes from #93: `Body = 'lodge' | 'chapter'`, `requirePermission(p, body)`, `bodyOfOffice()`, `bodiesOf()`, `audit_entries.body`, `INSTALLATION_PERMISSIONS` / `BODY_PERMISSIONS`.

## 0. Rules this plan applies to the Phase 4 plan (changes to it)

1. `memberships` is unique(`person_id`, `body`), not unique(`person_id`). `membership_statuses` hangs from the membership, so statuses are per body. (Design section 3.)
2. `career_dates` loses the kinds `initiated`, `passed`, `raised`. Degrees live only in `person_levels`. `career_dates` stays for `joined`, `installed`, `other` and is display only: **no access decision ever reads it.** A test greps for it in `files/`.
3. Phase 4 PR numbers 4.1 and 4.4 are replaced by P1 to P3 below. 4.3 (import) must not set levels: an imported row has no level column (a level is set by a person, never by a file). 4.10 (retention) is split: the part for these tables is P8.
4. "Suspended gets only the own record" (decision D6) stays. It also means: no files.

## 1. Decisions taken in this plan (the owner may overrule; section 12 lists the ones only he can answer)

- **Rank, not a code, is what the database compares.** `person_levels.rank` and `files.min_rank` are `smallint` 1 to 4. The code and the name (`ea`..`im`, `companion`..`p1`) come from one table in code, `src/modules/levels/ladder.ts`, per body. Reason: a filter `min_rank <= ?` is one comparison, nothing to mistype, and a check constraint `rank between 1 and 4 and rank is not null` is trivial. The design's `level` column is dropped. Levels: lodge 1 Entered Apprentice, 2 Fellow Craft, 3 Master Mason, 4 Installed Master. Chapter 1 Companion, 2 Third Principal's chair (`p3`), 3 Second (`p2`), 4 First (`p1`).
- **Bytes in the database**, in a table of their own (`file_data`), never on disk. Section 8.
- **Files are only listed, searched and downloaded by people**: no notice, no email, no push says that a file exists (section 9). This removes two leak paths for the price of a feature nobody asked for.
- **No de-duplication, no unique index on `sha256` or name.** "This file already exists" would tell an officer that a hidden file exists.
- **Quota: 40 MB for the installation** (both bodies), counted over live bytes. Not per level (the design's 12 MB is dropped: the owner decided only 3 MB and 40 MB, and a per-level figure is a second number that reveals the shape of the hidden files).
- **The quota is shown only as an error** ("No room is left in the lodge's files") to everybody except a person whose level is the top of the body, who also sees "space left". Reason: free space = 40 MB minus the sum of every file, hidden ones included.
- **Audit entries about files and levels carry no title, no level, no file name.** `audit_entries.visible_rank smallint null` is added (section 9): an entry about a file at rank r is shown in the history only to a person who may open rank r in that body. The Administrator office never does.

## 2. Permissions

Added to `BODY_PERMISSIONS` (typed with the body, #93). Each has a `LABELS` entry and goes in `PERMISSIONS` only in the PR whose service enforces it (the file says: no switch that does nothing).

| Permission | PR | Meaning | Starting holders (lodge / chapter) |
|---|---|---|---|
| `members.view` | P1 | the list and page of members of the body: name, number, status, level, title | Secretary, Worshipful Master, Membership Officer / Scribe E., First Principal |
| `members.create` | P1 | add a person as a member of the body | Secretary, Membership Officer / Scribe E. |
| `members.status` | P2 | resign, suspend, exclude, mark deceased, restore | Secretary / Scribe E. (Membership Officer: no) |
| `members.delete` | P8 | anonymise | Secretary / Scribe E. |
| `members.invite` | P3 | invite a person to link to their record, and unlink | Secretary, Membership Officer / Scribe E. |
| `members.contact.view` | P1 | email, phone, address of members | Secretary, Treasurer / Scribe E., Treasurer |
| `levels.set` | P4 | record or void a level of another person, set a title override | Secretary, Membership Officer, Worshipful Master / Scribe E., First Principal |
| `files.manage` | P7 | add, move, remove files **up to the actor's own level** | Secretary, Mentor / Scribe E., Mentor |

Plain members need no permission to open files: they come from membership (`memberAccess`, section 3).

**The Administrator.** `fixedPermissions` becomes a written list, `ADMIN_FIXED`, not `PERMISSIONS`: the offices, settings, history, backups, updates and database permissions only. The #93 test "the Administrator's fixed set contains no member, level, file or meeting permission" is extended with the five new names, so a new permission is out of the list unless somebody writes it in. A holder of the Administrator office who is also a member gets what the membership and the level give and nothing else.

**Nobody sets their own level.** Two checks, because records are made and given levels before anyone is linked (P3 comes later): (a) `levels.set` and `voidLevel` refuse when the target person's `people.user_id` equals the actor's user id (from the database, never from input); (b) **at read time**, `levelOf` ignores any row whose `set_by_user_id` equals the person's *current* `people.user_id`, whatever the order of setting and linking. So a Secretary who sets a level on their own unlinked record and then accepts the invitation gets nothing from it, and unlinking and relinking cannot revive it. Test: `a level set on an unlinked record by the user who later links to it counts for nothing`.

## 3. The single door: `src/modules/members/access.ts` (P3) and `src/modules/files/access.ts` (P6)

```ts
// members/access.ts: the only module that decides "is this signed-in person a member of that body, and at what level".
export type MemberAccess = { personId: string; membershipId: string; body: Body; status: 'active' | 'honorary'; rank: 0 | 1 | 2 | 3 | 4 }
export async function memberAccess(em: EntityManager, userId: string, body: Body): Promise<MemberAccess | null>
// null unless: people.user_id = userId, people.anonymised_at is null, membership of that body exists, its current status is active or honorary.
// rank = highest person_levels.rank of that person and body with voided_at null, 0 if none (0 opens nothing).
// Read from the database on every call. Never cached in a variable, never in the session, never in a cookie, never in module scope (Next loads modules twice).

// files/access.ts: the ONLY module that imports the entities File and FileData.
export async function openableRank(em, userId, body): Promise<number>      // 0 = nothing
export async function listFiles(body, { query, cursor }): Promise<{ items: FileItem[]; next: string | null; count: number }>
export async function openFile(body, id): Promise<{ name: string; size: number; data: Buffer } | null>
```

`requireMemberOf(body)` (in `members/access.ts`, next to the guard family, added to `GUARDS` in `tests/guards.test.mjs` so a route or action that reaches it counts as guarded) returns `{ actor, access }` or throws FORBIDDEN. Offices, titles and the Administrator office add **nothing** to `rank`. A lint rule (`.oxlintrc.json`, a `patterns` group in the `src/**` override) forbids importing `**/files/entities` and `**/files/data` outside `src/modules/files/` and the platform; another forbids `modules/files` and `modules/members` from `src/app/public/**` (or wherever the public site lands; today none, add the pattern anyway).

## 4. P1 - Members core (per body)

Files created
- `src/modules/members/entities.ts`: `Person`, `Membership`, `MembershipStatus` (columns as in Phase 4 plan section 1, with the changes of section 0). Minimal fields for this step: `people`: `first_name`, `last_name` varchar(100), `known_as` varchar(100) null, `email` varchar(254) null, `user_id` uuid null (unique, repeated null allowed), `deleted_at`, `anonymised_at`. **Not collected in P1** (off until a lodge turns them on, later PR): phone, address, birth date, dietary. Needed for the work here: name, and an email only to invite (P3). `memberships`: `person_id`, `body varchar(8)`, `membership_number varchar(32) null`, `joined_type`, `current_status` (copy, same transaction). unique(`person_id`,`body`); check `body in ('lodge','chapter') and body is not null`. `membership_statuses` as in the Phase 4 plan (active marker pattern of `office_assignments`, check with explicit `is not null`). Dates `varchar(10)`.
- `src/modules/members/permissions.ts`, `schemas.ts`, `service.ts`: `listMembers(body, filter)`, `memberPage(body, personId)`, `addMember(body, input)`, `bodyOfMembership()` (like `bodyOfOffice`: the only read of `memberships.body`).
- Pages: `src/app/members/page.tsx` (list, search by name, filter by status), `src/app/members/[id]/page.tsx`, `src/app/members/new/page.tsx`, `src/app/members/actions.ts` (`addMemberAction`; no `redirect()`; returns the id, the form navigates).
- `src/modules/offices/menu.ts`: item `Members` (need `members.view`), section `Lodge`.
Files modified: `permissions.ts` (the three names), `starting-set.ts` / `DEFAULT_OFFICES` and the chapter set (#93 PR 4) with the holders of section 2, `tests/guards.test.mjs` (new actions scanned, no exceptions), `src/migrations/index.ts`.
Migrations: `src/migrations/index.ts` registers the two families as parallel lists with the same migration names (each entry imported twice), so the two sets must stay one-to-one. Generate one migration per table (`members_people`, `members_memberships`, `members_statuses`) for BOTH families, with the same names, and add each pair to both lists in order; the maintenance page then names the table that failed on MariaDB and nothing is hand-split in one family only. Create-table only, no existing rows touched, so a half-applied state is cleaned by "removes Akrogon's own tables". Read the SQL; commit entities, both sets, both snapshots together.
Service rules
- `addMember` calls `requirePermission('members.create', body)`; the body is the route's, checked by the guard; the target body is never read from a hidden field the guard did not see (the body is the argument of both).
- One transaction (`audited`): person (or reuse of an existing `people` row chosen by id, never matched by name or email), membership, first status `active` with `starts_on`, audit entry `member.added` (record id = membership id; `changes` lists field **names** only, no values).
- Adding a person already a member of that body: refused by the unique key, same answer as success of "already there" is NOT given: the error says "This person is already a member" (the officer may see members of the body anyway).
- Search: name only, `like` with escaped `%` `_` (as `contains()` in the audit service), inside the body, max 200 rows by page. Never email or number unless `members.view` (they are core). No file or level text is searched here.
Tests (`tests/members-database.test.mjs`, TEST_DATABASES; units in `tests/members.test.mjs`)
- `members tables created from empty and from the previous release, backup holds all three`: proves migrations on every server and the "every table is in the backup" test.
- `a person is one row with one membership per body, a second per body refused by the key`.
- `addMember is refused without members.create in that body; the lodge's Secretary cannot add to the chapter`: proves the typed guard use.
- `Administrator office alone cannot list or add members`: proves section 2.
- `member names with percent and underscore search literally`.
- `audit entry of an add holds field names, no values`.
Hand check: add a member on the real host, find them by search, see the history entry.

## 5. P2 - The end of a membership: resignation, suspension, exclusion, death

Files: `src/modules/members/status.ts` (`changeStatus(body, membershipId, to, { on, reasonCode })`), page buttons on `members/[id]`, `actions.ts` (`changeStatusAction`).
Codes (fixed, labels editable): `active`, `suspended`, `resigned`, `ceased`, `excluded`, `deceased`, `transferred_out`, `honorary`. **Reasons are codes, never free text.** [CHECK] against UGLE terms.
Permission: `members.status` in that body, and `requireRecentCode()` for `excluded` and `suspended` (sensitive).
One transaction, in this order: lock the membership row (`PESSIMISTIC_WRITE`, parent first); end the active status row; flush; insert the new row; update `memberships.current_status`; for `resigned`, `ceased`, `excluded`, `deceased`, `transferred_out` also **delete the sessions of the linked user only if the user holds no other seat or membership** (otherwise leave: sessions are re-read on every request anyway; ending them is only tidiness); audit entry. The effect on files is not an action of this function: `memberAccess` reads `current_status` on every request, so there is nothing to forget.
Chapter rule (design, Reg. 72): recording a Craft suspension or expulsion offers the chapter suspension in the same transaction (default both, the officer may leave the chapter out by noting the authority's declaration as a code). A suspension in the chapter never touches the lodge. Two audit entries, one transaction. Needs `members.status` in both bodies, else only the body the person has it in is changed and the page says the other must be done by its officer.
Rejoining: a new status row on the same membership. Levels stay (they are history).
Death: `deceased` ends access. It does not erase. Erasure is P8 and is a separate act.
Tests
- `a resigned member opens no file on the very next request, with the session still valid` (needs P6; the test is written here as a pending named test and enabled in P6; the P6 PR may not merge with it skipped).
- `two status changes at once: one wins, the other is refused, one active row remains`.
- `exclusion and suspension need a code entered in the last 15 minutes`.
- `status change and audit entry are one transaction (injected failure leaves neither)`.
- `a chapter suspension does not change the lodge membership`.
- `reason text is a code: free text is refused`.
Hand check: suspend a test member who has a session, reload.

## 6. P3 - Link a signed-in user to a person; `memberAccess`

Follows Phase 4 plan section 2 (invitation, same-address sign-in, press Accept, one transaction sets `people.user_id`). Files and functions:
- `src/modules/members/link.ts`: `inviteToLink(body, personId)` (`members.invite` in that body, `requireRecentCode()`, needs `people.email` and an active membership; makes a single-use invitation, 7 days, hashed token, purpose `link_membership`, through the Phase 2 invitation service, sent by a job like the existing `notice.email`; the mail says only that the lodge invites them to sign in, never a record's content); `acceptLink(token)` (`requirePerson()` from `auth/session.ts`; shows the name on the record first, then in one `audited` transaction: set `people.user_id` only if still null, spend the invitation, delete the user's other sessions, audit `member.linked`); `unlink(body, personId)` (`members.invite`, `requireRecentCode()`, `people.user_id = null`, audit `member.unlinked`; effect on the next request).
- `src/app/members/[id]/link-actions.ts` (`inviteAction`, `unlinkAction`; no `redirect()`), `src/app/link/[token]/page.tsx` and `actions.ts` (`acceptAction`; opening the page changes nothing; `src/proxy.ts` gives `/link/` the same no-store, no-referrer, noindex treatment as `/invite/`), a button and the line "linked on <date> as <address>" on the person page.
- `src/modules/members/access.ts`: `memberAccess()` (active or honorary only) and, separately, `ownRecord(userId)`, the only function that returns anything for a suspended member (their own record, nothing else); `files/` never imports it. `src/app/me/page.tsx` uses `ownRecord`.
Added here:
- `src/modules/members/access.ts` as in section 3, `requireMemberOf`.
- `bodiesOf(userId)` (from #93) gains the membership source, **through `memberAccess` only** (union of seat bodies and membership bodies; `active` and `honorary`; `suspended` gives the own record only).
- Member set (basic, own record, own invitations later): `src/app/me/page.tsx` shows own record, own status, **own level and title in words** (a person may see their own).
- Unlink (officer, `members.invite`): `people.user_id = null`, audit, effect next request.
Tests
- `a verified email that equals a person's email gets no membership` (nothing by address match).
- `unlinked, suspended, resigned and anonymised people have rank null`: `memberAccess` returns null for each.
- `memberAccess is the only reader of people.user_id for access`: a source test lists importers.
- `link needs invitation, same-address sign-in and Accept; two users accepting one invitation: one wins`.
Hand check: the full invite on the real host with real mail (the mail path is untested on a host; say so).

## 7. P4 - Degrees (levels) and titles

Entities `src/modules/levels/entities.ts`
- `person_levels`: `id`, `person_id` uuid (idx), `body` varchar(8), `rank smallint`, `on_date varchar(10) null`, `source varchar(10)` (`here`, `elsewhere`), `set_by_user_id uuid`, `set_by_name varchar(120)`, `set_by_office varchar(120) null`, `created_at`, `voided_at datetime(3) null`, `voided_by_user_id uuid null`, `void_reason varchar(16) null` (codes `mistake`, `not_confirmed`, `other`). Index (`person_id`,`body`,`voided_at`). Checks (explicit `is not null`): `rank between 1 and 4`, `source in ('here','elsewhere')`, `(voided_at is null and voided_by_user_id is null and void_reason is null) or (voided_at is not null and voided_by_user_id is not null and void_reason is not null)`. Rows are never updated except to void, never deleted (not even by anonymise: they hold no personal data but the actor's name copy, see P8).
- `person_titles`: unique(`person_id`,`body`), `override varchar(24) null`, `set_by_user_id`, `set_at`. Titles are for display: `titleFor(person, body)` in `levels/titles.ts`; **no file of `files/` or `members/access.ts` may import `titles.ts`** (a source test, as the design says).
Service `src/modules/levels/service.ts`
- `setLevel(body, personId, rank, { onDate, source })`: `requirePermission('levels.set', body)`; refuse target = own person (section 2); `requireRecentCode()`; one transaction: insert row, audit `level.set` with **no level value** in `changes`, `visible_rank` null (see section 9 for why: the level itself is in `person_levels`, readable only through `members.view`). Raising to rank 4 (`im` / `p1`) shows a confirmation page that says in words what it opens ("Installed Masters' files").
- `voidLevel(body, rowId, reasonCode)`: conditional update `where id = ? and voided_at is null` (count must be 1), then a new row for the next-lower rank is **not** inserted: the level is simply the highest row that is not voided. Same refusal for self; same transaction rules.
- `levelOf(em, personId, body)`: highest non-voided rank; used by `memberAccess` and nowhere else for access.
- Installation task: when a handover of the Master's or a Principal's office completes (`transfers/complete.ts`), a task (existing `tasks` module) for the holder of `records` role: "N was installed. Record the level?" with the one-press action calling `setLevel`. The service refuses for self, so a Secretary installed as Master cannot confirm their own. No automatic level from a seat.
- `members.view` gets the level column; the page of a member shows the level history list (never voided ones hidden: shown struck through to `levels.set` holders only).
Migration: `levels` (both tables), create-table only.
Tests
- `a level cannot be set or voided for oneself, through any office, even by a holder of all permissions`.
- `the Administrator office alone cannot set a level; an Administrator who is also the Secretary can, but not their own`.
- `the highest non-voided row is the level; voiding it lowers to the next row; voiding an already voided row changes nothing`.
- `two officers set a level at once: both rows exist, the highest counts, no error`.
- `void and audit entry are one transaction`.
- `audit entry of a level holds no level value` (grep on `changes` of every `level.*` entry created in the test).
- `titles: Craft suggestion W.Bro. for rank 4 and a past Master seat, Bro. otherwise; Royal Arch E.Comp. for ranks 2 to 4, Comp. otherwise` and `no module of the access path imports titles`.
- `a person with no level row has rank 0 and opens nothing`.
- `the first-level bootstrap: with no levels in a new body the Worshipful Master sets the Secretary's and the Secretary sets the Master's` (documents how a new lodge starts; see question 3).
Hand check: set, raise, void a level on the real host and watch the next request of a second browser.

## 8. P5 - The tables for bytes, backup and restore (no feature code)

This step exists alone because it is the riskiest and must be measured on the real host first.

Entities `src/modules/files/entities.ts` (importable only inside `files/`, section 3)
- `files`: `id` uuid, `body varchar(8)`, `min_rank smallint`, `title varchar(150)`, `description varchar(500) null`, `file_name varchar(100)` (already cleaned), `size int`, `sha256 char(64)`, `added_by_user_id`, `added_by_name varchar(120)`, `added_by_office varchar(120)`, `created_at`, `removed_at datetime(3) null`, `removed_by_user_id null`. Indexes (`body`,`min_rank`,`removed_at`), (`created_at`). Checks: `min_rank between 1 and 4`, `size between 1 and 3145728` (3 MiB), `body in (...)`.
- `file_data`: `file_id` uuid primary key, `data`. **Column type (checked in `node_modules`)**: `Platform.getBlobDeclarationSQL()` in `@mikro-orm/core` returns plain `'blob'` for MySQL and MariaDB (65 535 bytes: a 3 MiB file would be refused or cut), and `bytea` for PostgreSQL. So `p.blob()` is not enough, and `columnType('mediumblob')` would break PostgreSQL. Write one small type class, `src/modules/files/blob-type.ts`, extending MikroORM's `BlobType` and overriding `getColumnType(prop, platform)`: `const sql = platform.getBlobDeclarationSQL(); return sql === 'blob' ? 'mediumblob' : sql` (no driver import), used as `p.type(MediumBlobType)`. First task of the PR: generate both sets and read the SQL (`mediumblob` / `bytea`); the PR stops if not. `BINARY` in `src/platform/db/dump.ts` already matches both.
- Removing a file: **in one transaction** set `files.removed_at` and `delete from file_data` (bytes gone from the live database at once; the title row stays for the history). Old backups still hold the bytes (stated in the guide and on the page).

Platform changes (`src/platform/db/dump.ts`, `src/platform/backup.ts`, `src/platform/db/restore.ts`, `src/platform/verify-backup.ts`)
- `dump.ts` pages 500 rows (`PAGE`). 500 rows of 3 MiB as hex would be 3 GB. Add `PAGE_BY_TABLE = { file_data: 2 }`, so a page is at most 2 rows (about 12.6 MB of hex, below `MAX_LINE` 16 MiB for one line, and one `write()` of two lines). Test it: a table with binary columns must be listed in a map or the dump refuses (`UNSUPPORTED_KEY`-like error `BINARY_NEEDS_SMALL_PAGE`), so a future table with bytes cannot silently page 500.
- `verify-backup.ts` `MAX_LINE = 16 * 2**20` characters: one row is `["<36>","<6 291 456 hex>"]` about 6.3 M characters. Fine. Test with the 3 MiB maximum.
- `restore.ts` already sizes statements by `maxPacket()`. Add: a row larger than `maxPacket()` fails with a named code and nothing is restored (restore is one transaction). Test with `set global max_allowed_packet` lowered on the test server (the test container, not the host).
- **The dump reads bytes with `lower(hex(col))`.** MySQL and MariaDB return NULL from a string function whose result is longer than `max_allowed_packet`, and the dump lets an SQL null through. A 3 MiB file is 6 MiB as hex, so on a host with a 4 MB packet it would upload fine and then back up as null inside a "verified" backup. Two changes: (1) `dump.ts` refuses (code `NULL_BYTES`) a null in any column the model says is not nullable, for every table; (2) the **upload limit is `floor((packet - 1 MiB) / 2)`**, at most 3 MiB, so the hex form fits (`maxPacket()` from `restore.ts`; PostgreSQL has no such limit). On a 16 MiB packet the limit is 3 MiB; on 4 MB it is 1.5 MiB; on 1 MB nothing is accepted and the page says why. The number is shown on the readiness screen and in `pilot:check`.
- Backup time. `LIMIT_MS = 25_000` covers dump, gzip(level 1, hex of a PDF compresses about 2:1), sha256, and the verify. 40 MB of PDF is 80 MB of hex and a gzip of about 40 MB, written and read twice. **Measure on the real host with 40 MB of test PDFs** before P7 merges. Updates need a verified backup (`src/platform/migration.ts`), so a backup that cannot finish in 25 s would block every update. If it exceeds about 15 s the limit in the code (`FILES_TOTAL`, one constant, 40 MB today) is lowered to the measured safe size and the owner is told (question 5). Do not raise `LIMIT_MS`.
Tests (`tests/files-backup-database.test.mjs`)
- `a backup holds every file's bytes exactly, restore gives the same sha256 on all servers` (3 MiB and 1 byte files, a file of all byte values).
- `file_data pages by bytes: no page above 13 MB` (instrumented).
- `a restore into a lower max_allowed_packet fails with the named code and leaves the database as it was`.
- `a dump with max_allowed_packet lowered below twice a file's size refuses with NULL_BYTES and writes no backup` (the dump side, not only restore), and `the upload limit follows the packet`.
- `an old backup (before the files migration) restores to an empty files table` (design section 7).
- `every table is in the backup` (existing) passes with `files` and `file_data`.
- `a table with a binary column that is not in PAGE_BY_TABLE makes the dump refuse`.
Hand check (the gate): on the real host, create and download a backup with 40 MB of PDFs, note seconds, size and memory; restore it into a copy; compare hashes. Record the numbers in `docs/pilot/`.

## 9. P6 and P7 - Files: the read path first, then adding

### Storage and a place the bytes must never be
Bytes only in `file_data`. Never in `shared/`, never in `public_html`, never in `/tmp`, never a temp file. A source test fails on `writeFile`, `createWriteStream` and `fs.` under `src/modules/files`. The upload is read from `FormData` into a `Buffer` in memory (Next buffers a Server Action body; at most 4 MB because of the limit below).

### P6 - read path (list, count, search, download)
Files: `src/modules/files/access.ts` (section 3), `src/modules/files/schemas.ts`, `src/app/files/page.tsx` (`dynamic = 'force-dynamic'`), `src/app/files/[id]/download/route.ts`, menu item `Files` (need `signed-in`; the page shows nothing but "No files for you" when `rank` is 0 or there is no membership, which is the same page a member with an empty list gets, so rank 0 vs none is not told apart).
`listFiles(body, { query, cursor })`: one query `where body = ? and removed_at is null and min_rank <= :rank` (rank from `memberAccess` in the same call); title/description search `like` added to the same `and`; order `created_at desc, id desc`, cursor on (time, id) as the history page does; `count` is `count(*)` of the same `where`. **No other query on `files` exists**: totals, groupings, "n files hidden", per-level counts, sizes, newest-file dates and the menu badge all come from this one function. Group headings are drawn from the rows returned; an empty group is not drawn.
`openFile(body, id)`: `requireMemberOf(body)`; inside one `READ COMMITTED` transaction (1) metadata `where id = ? and body = ? and removed_at is null and min_rank <= :rank`; (2) the bytes `where file_id = ?` only if (1) returned a row. A file moved above the person between (1) and (2) is served: the rule is "at the next request" and a request already past its check is not recalled. Stated in the guide.
Route handler `GET /files/[id]/download` (the id is checked as uuid before any query; the body comes from the **record**, not the URL: a member of both bodies is checked in the file's own body, so the route needs no body in the address. Implementation: read `files.body` first in `files/access.ts` and then call the check for that body: the function returns null for any failure, one code path):
- Not signed in, not a member, rank too low, other body, removed, unknown id, bad id: the same `404` with the same body (`Not found.\n`), the same headers and no extra work that shows in timing (all failures go through the same two queries; a bad id short-circuits before the database, which only tells a stranger the id is not a uuid).
- Success headers: `content-type: application/pdf`; `content-disposition: attachment; filename="<cleaned>.pdf"` (ASCII only, built from `[A-Za-z0-9 ._()-]`, no `filename*`, never `inline`); `x-content-type-options: nosniff`; `cache-control: private, no-store, max-age=0`; `vary: cookie`; `content-security-policy: sandbox; default-src 'none'` (a PDF that a browser or a proxy did render would have no script and no same-origin); `x-frame-options: DENY`; `cross-origin-resource-policy: same-origin`; `referrer-policy: no-referrer`; `x-robots-tag: noindex`; `content-length`. A body of `Buffer`, one piece (Passenger buffers anyway).
- `src/proxy.ts`: for `/files` and `/files/*` set `cache-control: no-store, private`, `referrer-policy: no-referrer`, `x-robots-tag: noindex` on every response, the way `/invite/` is, so the **list page** (titles) is never cached by a browser, a shared cache or a CDN, even if a route forgets.
- GET changes nothing; downloads are not logged (no read log is built; question 6).
Guard test: add `requireMemberOf` to `GUARDS` in `tests/guards.test.mjs` with `src/modules/members/access`; the page and route reach it through `files/access.ts`.
Tests (`tests/files-access-database.test.mjs`; the HTTP ones in `tests/files-http.test.mjs` against the release, as the existing UI tests run)
- `a member at rank 2 lists only files of rank 1 and 2, with count, search and cursor paging identical to a hand-filtered list` (seed rank 1 to 4 in both bodies; the total, the number of pages and the last page).
- `a search for a word that is only in the title of a rank 4 file returns nothing for rank 2 and the same page as for a word that exists nowhere`.
- `no function of files/access.ts returns a number, a date, a size or a name computed over a file above the person's rank` (a test that, for rank 0 to 4, compares every exported function's JSON with the result for a database from which the hidden rows were deleted; they must be equal).
- `a direct download of a file above the rank, of a file of the other body, of a removed file, of a unknown id and with no session: five identical responses` (status, body and header names and values equal).
- `membership suspended, resigned, excluded, deceased or anonymised: the very next request is 404 with the session still valid`.
- `a lowered level (void) closes the file at the next request; a raised level opens it at the next request`.
- `a member of both bodies opens a chapter file by its own address with chapter rank, not lodge rank`.
- `a Worshipful Master / Administrator office without a membership and level opens nothing, lists nothing, counts nothing`.
- `the download response has exactly the headers above, and the list page and 404 have no-store`.
- `no module outside files/ imports the File entities` (source test, as the boundary lint).
- `files/ never imports titles or career dates`.
- `the same file and the next request after the person's rank is lowered inside a transaction of the test: no byte is served` (races: sequential requests with the update committed between).
Hand check: with two browsers (rank 1 and rank 4) on the real host: list, search, a pasted address of a hidden file, back button after sign-out (no cached list), the address copied into a private window (no session).

### P7 - adding, moving, removing
Files: `src/modules/files/service.ts` (`addFile(body, form)`, `moveFile(body, id, newRank)`, `removeFile(body, id)`, `renameFile`), `src/modules/files/pdf.ts` (`checkPdf(buffer)`, `cleanName(name)`), `src/app/files/actions.ts`, `src/app/files/new/page.tsx` and the form, `next.config.ts` (`experimental.serverActions.bodySizeLimit: '4mb'`, key and type confirmed in `node_modules/next/dist/server/config-shared.d.ts`; it is the limit of every action, all behind a guard; the test `an action beyond 4 MB is refused` stays), `src/modules/files/quota.ts`.
Rules
- Permission: `files.manage` in that body **and** the actor's own `rank` (through `memberAccess`, so an officer who is not a member, or has no level, manages **nothing** and sees no list) with `min_rank <= actor rank` for add; for move and remove, `old min_rank <= rank` **and** `new min_rank <= rank` (design section 7). A refused request says the same thing for "above your degree" as for "does not exist". No override exists.
- Quota: inside the transaction, lock the `lodge_settings` slot row `PESSIMISTIC_WRITE` (parent first, database-strategy rule 8), then `sum(size)` of live files + new size `<= 40 MB`; 3 MiB per file; `maxPacket` minus 1 MiB. Two uploads at once cannot both pass. Only the top-rank holder sees "space left".
- `checkPdf` (pure, `tests/files-pdf.test.mjs`): size 1 to 3 145 728; begins with `%PDF-1.` or `%PDF-2.` at **byte 0** (not within the first 1024 bytes, which PDF readers tolerate and polyglots use); `%%EOF` in the last 1024 bytes; the name is not used for the decision; refuses `/Encrypt` (cannot be checked); refuses the names `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/RichMedia` after turning `#xx` escapes in names into letters. **This is a speed bump, not a scanner**: compressed object streams are not looked into, and Akrogon does not parse, render or repair a PDF. The real defences are the download route (attachment, `nosniff`, sandbox) and the fact that the bytes are never served inline on the members' address. Say so in the guide. PDF metadata (author, software, XMP) is kept and can hold names: the form warns, nothing is stripped.
- `cleanName`: take the last path part, remove everything outside `[A-Za-z0-9 ._()-]`, collapse spaces, cut to 96, force `.pdf`; empty gives `file.pdf`. Never used to build a path (there are no paths).
- Title and description: text, trimmed, no control characters, line breaks refused in the title; escaped by React where shown; **never** put in a notice, an email, a log line, an error message or an audit `changes`.
- Every change and its audit entry are one transaction (`audited`). Entries: `file.added`, `file.moved`, `file.removed`, record type `file`, record id = file id, **`changes` null**, `body` = the file's body, `visible_rank` = the file's `min_rank` (for a move, the higher of old and new).
- **Audit filtering (in this PR, because P7 is the first thing to write such entries).** Migration `audit_visible_rank` adds `audit_entries.visible_rank smallint null` (null = everybody with `audit.view` in that body). `recentEntries` and `historyPage` in `src/modules/audit/service.ts` add `and (visible_rank is null or visible_rank <= :rank)` where `rank` = the viewer's `memberAccess` rank **in the entry's body** (so one clause per body: `(body is null or visible_rank is null or (body = 'lodge' and visible_rank <= :lodgeRank) or (body = 'chapter' and visible_rank <= :chapterRank))`). The filter is in the query, so cursors, page sizes and "next" are as if the entry never existed. Audit imports `memberAccess` only (members module), never files. **Readers checked in the code**: `recentEntries` and `historyPage` in `src/modules/audit/service.ts`, and the office history in `src/modules/workspace/service.ts` (`em.find(AuditEntry, where, ...)`, shown to office holders and `audit.view`). The others read by `action` (`transfer.submitted` in workspace and transfers, `office.edited` and `office.moved` in offices) or count rows (`src/platform/db/history.ts`, `dump.ts`) and see no file entries. One function, `visibleToViewer(em, userId)`, in `src/modules/audit/service.ts` returns the `where` fragment and all three readers use it; a source test fails on any other `em.find(AuditEntry` outside that list. **Fallback**: while the `visible_rank` column is missing (migration pending, or an older backup restored) no file or level entry can exist either, so `visibleToViewer` returns an empty fragment after checking the column once per request (as `tableExists` is used in the same file), and the history page keeps working. A test lists every `AuditEntry` creation in `files/` and `levels/` and checks `visible_rank` is set for the files and that none of them has `changes` with title, name or rank.
- Notices and emails: **none for files** (decision, section 1). `NOTICE_KINDS` gets no `file.*`. A test fails if one is added without an audience check (below).
- Upload is a Server Action: Next's Origin check applies; no `redirect()`; no closure over a secret; the action returns `{ ok, id }` or a coded error.
Tests (`tests/files-write-database.test.mjs`, `tests/files-pdf.test.mjs`)
- PDF unit tests: `accepts a minimal valid PDF`, `refuses by content a file named .pdf that is HTML, SVG, ZIP, an image, a PHP file or empty`, `refuses a polyglot with %PDF- after byte 0`, `refuses a PDF with an escaped /JavaScript name (#4A#61vaScript)`, `refuses 3 MiB + 1 and accepts 3 MiB`, `a name with line breaks, quotes, slashes, dots, unicode and RTL marks is cleaned`.
- `a Secretary at rank 3 cannot add, move up to, or remove a rank 4 file, and the answer equals "no such file"`.
- `an officer holding files.manage with no membership or no level adds nothing and lists nothing`.
- `the Mentor and the Secretary may add; the Membership Officer may not; the Administrator may not`.
- `moving a file up or down is checked against the higher rank of the two; the effect is on the next request`.
- `two uploads at once at 38 MB used: one passes, one is refused; the total never exceeds 40 MB`.
- `removing a file deletes its bytes and keeps its row; a removed file is 404`.
- `no duplicate refusal: the same bytes added twice are two files`.
- `file audit entries have visible_rank and no title; history of a rank 2 member, of the Administrator office and of the Secretary at rank 4: the first two never see them and their cursor paging has no gap`.
- `no source under files/ writes to disk`.
- `no notice kind or email mentions a file`.
Hand check: on the real host upload a 3 MB PDF through the real proxy (Apache/Passenger request limits and ModSecurity can refuse before Next sees it), a 4 MB one (refused cleanly), and check the "space left" line; download in Chrome, Safari and Firefox and confirm they save instead of showing; open on a phone.

### Where a person could see a file above their degree: all the places, and what stops each
| Place | What stops it | Test |
|---|---|---|
| list, count, "n files", groups, menu badge, sizes, newest date | one function, one `where min_rank <= rank`; nothing else queries `files` (lint boundary + source test) | equality of every output with a database without the hidden rows |
| search | same `where`, over title and description only, never content | search test above |
| direct address, guessed or leaked id | check by rank and body on the record, same 404 for every failure | five identical responses |
| history (audit) | `visible_rank` filter in the query; entries carry no title or level | history test |
| notices, email, push | none are made for files | source test |
| backups and restores | bytes are in the backup by design; the Administrator can download one (owner's decision, #94); the guide says so; a restore of an older backup can bring a removed file or an ended membership back (P8 handles the second) | restore tests |
| cached responses | `no-store, private`, `vary: cookie`, proxy header for `/files*`, force-dynamic pages, no `Range` | header test |
| the moment a degree changes | rank is read from `person_levels` and `memberships.current_status` on every request; no session, cookie or in-memory copy; lowered = next request; a response already begun is not recalled | lowered-level and suspended tests |
| a file's own removal | bytes deleted in the same transaction | removal test |
| quota and "already exists" messages | no duplicate message; space left only for the top rank. **Residual, not stopped**: a refusal "no room is left" tells an officer below the top rank that hidden bytes exist, or that the total is near its limit. Accepted, named in the guide | quota and duplicate tests |
| error messages and logs | no title, name or rank in an error, a log line or a thrown message (`console.error` carries a code only, like `attempt()` in the guard) | a test that makes every refusal and scans the captured log |
| search engines, referrers | `noindex`, `no-referrer`, route is never linked from public pages | header test |
| the public website | boundary lint: public code cannot import `modules/files` or `modules/members` | lint test |

## 10. P8 - Personal data, resignation, death, exclusion, erasure, restore

Fields (what is really needed)
- Needed: first and last name (to find a person), an email only for the invitation and mail that Akrogon sends (P3 and later), the membership number if the lodge has one, status and its dates, level and its date.
- Off by default, switched on by the lodge: phone, address, birth date, dietary. Never offered: religion beyond membership itself, health, vetting, reasons in free text, ballot results, identity numbers (Phase 4 plan section 3).
- Tiers as in the Phase 4 plan: core (`members.view`: name, number, status, level, title), contact (`members.contact.view`), private. The Treasurer sees core and contact; the Worshipful Master core. The Administrator none. A member sees only their own record. There is **no member directory** (no member sees another member) unless a later decision adds one.
- `person_levels` shows a person's degree to `members.view` holders only. A degree is part of "membership itself", the third most protected item in `docs/security-model.md`.
Who sees what about files: nobody sees who opened or downloaded a file (nothing is recorded); who added a file is shown to `files.manage` holders at that rank or above and to the audit viewers allowed by `visible_rank`.
Anonymise (`members.delete`, `requireRecentCode()`): one transaction; replace names with "Former member" plus the row number; null email, phone, address, birth date, dietary; delete field values; set `user_id` null and delete that user's sessions and invitations; set `anonymised_at`; also set to "Former member" `added_by_name`, `set_by_name`, `voided_by` names copied in `files`, `person_levels`; audit entry with the person id only. Memberships, statuses and levels stay (they hold no personal data once names are gone; attendance and clearance need them). `memberAccess` returns null for an anonymised person, so no file can be opened by an anonymised account.
Resignation, `ceased`, exclusion, death: access to files ends at once through `current_status`; personal data is kept for the period the lodge sets (proposal in Phase 4 plan section 7; [CHECK] by a person with legal knowledge and UGLE practice). A deceased member's contact tier is cleared after the lodge's period. Files the person *added* stay (they belong to the body, not the person); the name copy goes at anonymisation.
Data export of one member's own data ("member rights"): includes own record, own status, own levels. Not files (no personal data of theirs).
**What a restore of an older backup does** to access: the restore brings back a member who resigned, a level that was voided, a removed file with its bytes. The existing restore already deletes all sessions. Plan: `shared/revocations.jsonl` outside the database, one line `{kind, id, at}` with **ids and dates only** for `member-ended`, `level-voided`, `file-removed`, `anonymised` (appended after the transaction commits); a required step after a restore lists the lines newer than the backup and re-applies them (end the status, void the level, delete the bytes, anonymise) with its own audit entries. Without that step, a restore silently re-opens files for people who lost the right. This is a platform change in `src/platform/restore.ts` with its own tests: `after restoring an older backup, a person whose membership ended after it is ended again before the site opens`, and `the file contains no names`. Anonymise also writes it (Phase 4 plan's `erasures.jsonl` is the same file).
Retention map: `tests/retention.test.mjs` fails on a table with a person id or an email that has no entry (`people`, `memberships`, `person_levels`, `person_titles`, `files` added_by columns, `membership_statuses`).
Hand check: anonymise a test person on the real host, restore the pre-anonymise backup into a copy, run the step, check.

## 11. Build order, dependencies and merge rule

| PR | Content | Needs | Merge rule |
|---|---|---|---|
| P1 | members core | #93, #89 not needed | tests above |
| P2 | status changes | P1 | the pending test named for P6 is in the file, marked, not skipped silently |
| P3 | link, `memberAccess`, `bodiesOf` | P1, P2, Phase 2 invitations | |
| P4 | levels, titles, installation task | P3, #90 (the chair handover) | |
| P5 | file tables, binary backup, packet check, **measure on the host** | P1 (nothing else) | the host numbers are recorded in `docs/pilot/`; if over the limit, the total is lowered first |
| P6 | files read path, proxy headers, lint boundary | P3, P4, P5 | the P2 pending test is enabled and green |
| P7 | add, move, remove, quota, PDF check, audit `visible_rank` | P6 | no merge while P6's or P7's source tests are missing |
| P8 | personal data, anonymise, revocations file and restore step, retention test | P2 to P7 | **before any real data**; the guide text (below) ships with it |
| P9 | documents, status words, wiki | all | `docs/` stays the source of truth; Planned is not Implemented |

P6 and P7 must be deployed together in a release (P6 alone shows an empty page, harmless). Each PR: entity, both migrations and snapshots read, service, tests, `npm run typecheck`, `lint`, `test`, `release`, targeting `Development`, with an issue and `Refs #94` in the commit. One heavy build at a time (local rule).

Guide text (shipped with P8, `docs/guides/`): the Administrator can still reach every file through a backup or the hosting account; a copy already downloaded cannot be recalled; an older backup restored brings removed files back until the revocations step runs; PDF metadata can hold names; the PDF check is not a virus scan; setting a level is the officer's responsibility and the history shows who did it.

## 12. Questions only the owner can answer

Settled already (decided in #94 or taken in section 1; the owner may overrule): 40 MB is for the installation; no notice or email for files; no duplicate detection; no read log of downloads; the keyword check on PDFs; the restore revocations step before real data; file entries hidden from the history of people who may not open them.

1. **Backup time and size.** If the backup with 40 MB of PDFs does not finish well inside 25 s on the real host, may the total be lowered (for example to 15 MB) rather than changing how backups run? Recommendation: yes.
2. **May a person set a level higher than their own?** A new lodge has no levels, so the first come from someone who has none (Master sets the Secretary, Secretary sets the Master). A cap would make that impossible. Recommendation: no cap; a confirmation screen for the top rank, and the audit entry.
3. [CHECK] by a person with current UGLE and legal knowledge: status codes and reasons, retention periods, whether a degree is special category data (the security model already treats membership so), and Regulation 72.

## 13. Not checked

No build, tests, containers, browser or host were used. Not confirmed from the code: whether Passenger or ModSecurity on cPanel refuses a 4 MB POST before Next sees it (P7 hand check); whether the shared host's `max_allowed_packet` is 16 MiB (the check at upload and in `pilot:check` tells). Regulation texts were not re-read here; the design's own readings are used as written.
