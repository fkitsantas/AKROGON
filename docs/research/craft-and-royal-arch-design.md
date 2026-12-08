# Design: lodge, chapter and degrees (#93, #94)

**Status: *Planned*. Approved by the owner on 8 December 2026 ([#93](https://github.com/fkitsantas/AKROGON/issues/93), [#94](https://github.com/fkitsantas/AKROGON/issues/94)).** No code before the Phase 2 milestone passes on a real host.

**Corrections after the check. Where the text below differs, these apply:**
- **Suspension (section 3, question 5).** Regulation 72: a suspension from Craft privileges passed by the Grand Lodge or another competent Craft authority also suspends the equivalent privilege in the Royal Arch, unless that authority declares otherwise. Expulsion by the Grand Lodge also expels from the Royal Arch. So recording such a suspension of a person in both bodies suspends both by default, in one transaction. The officer can leave the chapter out only by noting the authority's declaration. A suspension in the chapter does not touch the lodge.
- **Settings of the whole installation (sections 1 and 4).** Time zone, date format, language and currency are one choice for both bodies, so that a shared page never shows two. They must not be stored twice. Name, number, jurisdiction and financial year are per body. Where the shared ones are stored is decided in the first pull request.
- **Who adds members and sets degrees (owner's decision, 8 December 2026).** In the lodge the Secretary and the Membership Officer, in the chapter Scribe E. They get `levels.set` and the right to add a member, each only in their own body. Adding files stays with the Secretary or Scribe E. and the Mentor.
- **Only offices that exist in the Royal Arch (owner's decision, 8 December 2026).** The chapter's starting set is the 17 offices of Regulation 48 and nothing else. It has no Membership Officer: what that office does in the lodge, Scribe E. does in the chapter.
- **The Administrator (owner's decision, 8 December 2026).** The office is for looking after the website: settings, offices and who holds them, history, backups, updates. It gives no members, degrees, files, meetings, mailboxes or money, now or later. An Administrator who is also a member sees what that membership and degree give, like everybody else. So the fixed set of the Administrator is a written list, and a new permission is not in it unless somebody adds it: today it is every permission. A test checks this.
- **Who sets the Secretary's own degree (question 3).** The Worshipful Master, and in the chapter the First Principal. Nobody sets their own. This gives both `levels.set`.
- **The chapter's officers at an Installation (question 2, owner's decision).** The three incoming Principals arrange the other officers together, and each of them can change the list. The Principals and the Treasurer are elected (Regulation 48), so for them the screen records the result. The others are arranged this way only if the chapter has resolved that the Principals appoint them; otherwise their election is recorded too.
- **Files (question 4, owner's decision).** PDF only at first, 3 MB for a file and 40 MB in total. Measured on the real host before the limits are raised.
- **The look (owner's decisions, 8 December 2026).** As in the [mockup](craft-and-royal-arch-mockup/index.html). The colours are from the UGLE Brand Book 2025, pages 38 and 41; no logo, emblem or font of UGLE is used.
  - **Two looks, chosen by the Administrator for the whole installation ([#97](https://github.com/fkitsantas/AKROGON/issues/97)).** *Full colour* is the default and is described below. *Original* is the first design of 8 December: a pale page, light glass, and tiles in white and the colour of the body, blue for the lodge and red for the chapter. Layout, movement and accessibility are the same in both. The values are in the mockup.
  - Light: the page is UGLE Primary Blue `#13325E` for the lodge and Royal Arch Red `#AF2D24` for the chapter, at full strength, never a pale tint. Cards are off-white. Dark: deep shades of the same two.
  - The Brand Book permits the red for the Royal Arch only. A lodge-only installation never shows it, and where the chapter can be on screen, errors and "Overdue" are amber with an icon and a word.
  - Menus are liquid glass in light and dark, made with CSS only. They are solid when the person asks for less transparency or more contrast.
  - The glass moves like Glisse 1.0 (MIT, credited): the chosen item of a menu is a drop that lifts, bends what is under it, can be dragged and settles with a spring, and a pressed button swells and springs back. No WebGL. With reduced motion, or without script, the same menus and buttons stand still.
  - In *Full colour* the floor has black and white tiles on every page.
  - For a member of both, blue and red stay pure up to the centre. How they meet is a choice of the installation: a **soft edge** (default) or a **thin line** of UGLE Gold `#A89968`. A wide blend was tried through purple, white, black and grey-brown, and rejected each time.
- **Names and order of the offices (owner's decision).** As in the Royal Arch Regulations published by UGLE, 2026 edition.
- **Whole-installation permissions (question 1).** They stay grantable, and the screen says that they cover the lodge and the chapter.

Nothing here is built. "Assumption:" marks my own assumptions. "Rule" is the Book of Constitutions, "Reg." the Royal Arch Regulations 2026. I read both from the text files.

## 1. The word, the table, and the live site

The code word is **body**, with the values `lodge` and `chapter`. The screens say "the lodge" and "the chapter". The settings screen already uses "lodge", so I add no new table. Offices, tasks, transfers, notices and audit entries get their body from an office. Only the records that have no office carry the column.

| Way | Verdict |
|---|---|
| A. `body` on `offices`, plus a column only on records with no mandatory office | **Recommended.** The body of a task, transfer, approval, handover item or invitation is the body of its office, so it cannot disagree with it. |
| B. `body` on every record | Rejected. It needs about ten alterations, and a task can end up in a different body from its office. |
| C. One database or installation per body | Rejected. The owner decided on one installation. |

Changes under A:

| Table | Change |
|---|---|
| `offices` | `body varchar(8) not null default 'lodge'`. The unique index on `name` is replaced by unique(`body`,`name`). Also `role varchar(32) null` (see item 5). |
| `transfer_groups` | `body` with the same default. It has no office, and every transfer in a group must have the group's body (service check and test). |
| `audit_entries` | `body varchar(8) null`. Null means the whole installation, or an entry from before this change. `subject_office_id` stays. |
| `notices` | No column. A notice has no free text, and `office_id` gives its body. A null office means it is addressed to a person. |
| `lodge_settings` | `slot` 1 is the lodge and slot 2 is the chapter, fixed in code. The check `slot = 1` becomes `slot in (1,2)`. Add `shared_name varchar(120) null` and `closed_at datetime null`. |

The existing column names `lodge_name` and `lodge_number` keep holding a body's name and number. I would not rename them: a rename is drop-and-add. The Administrator office has the fixed id and receives the default `lodge`. Code must read the body through one function, `bodyOfOffice()`. For `ADMIN_OFFICE_ID` it returns "installation". A test fails on any other read of `offices.body`.

### Migration, MariaDB and MySQL

The order is chosen so that every half-finished state still works for a lodge-only site. A failed migration is never re-run: the update screen keeps the site in maintenance and offers the backup. No statement rewrites rows, and there are no foreign keys.

1. `offices` add `body` with the default. This only changes the table definition, and the live rows read as `lodge`.
2. `offices` add `role` (nullable) and unique `offices_body_name_unique`(`body`,`name`). This cannot fail, because the names are already unique and the body is constant.
3. `offices` drop index `offices_name_unique`. It comes after step 2. If it fails here, both indexes remain and only a duplicate name across bodies is refused.
4. `transfer_groups` add `body`. `audit_entries` add `body`, nullable.
5. `lodge_settings` add `shared_name` and `closed_at`. Drop the constraint `lodge_settings_one_row`, then add the check `slot in (1,2)`. The offices migration already uses `drop constraint` and `drop index` on both families, so I copy its form.
6. `offices` add the check `body in ('lodge','chapter')`, last.

Each step is its own small migration file, so the maintenance page can name the one that failed (assumption). I generate both sets, read the SQL, and commit entities, migrations and snapshots together.

### Migration, PostgreSQL

It is one transaction, so a failure undoes all of it. A column with a constant default is a catalogue change only. The unique index is swapped inside the transaction.

### Restoring an older backup

`load()` inserts only the columns named in the file, and every name must exist in the live schema. The missing columns therefore take their defaults:

- Every office comes back as `lodge`, with `role` null.
- Audit entries get a null body.
- `lodge_settings` has slot 1 only.
- There is no chapter.

That is correct, because every older backup is a lodge. Newer chapter data cannot be restored into an older release. The existing rule already refuses a backup newer than the release. Tests: a populated lodge-only database upgraded on all three servers, then an old backup restored.

## 2. Permissions per body

| Kind | Permissions | Rule |
|---|---|---|
| Installation | `backups.manage`, `backups.restore`, `updates.manage`, `database.apply` | A backup holds both bodies. They remain grantable to any office, as today. Assumption: the offices screen labels them "whole installation, both bodies". See question 1. |
| Body | `settings.*`, `audit.view`, `offices.*`, `tasks.manage`, `transfers.manage`, and every later one (members, meetings, files, levels) | Counts only through an active seat in an office of that body. |

**Typing.** `PERMISSIONS` is split into `INSTALLATION_PERMISSIONS` and `BODY_PERMISSIONS`. These are the signatures:

- `requirePermission<P extends Permission>(p: P, ...scope: P extends InstallationPermission ? [] : [Body])`
- `allowed`, `personMay` and `requirePermissionIn` take the same form.

Leaving out the body is a compile error, and giving a body to `backups.manage` is one too. `Holding` gains `body`. `holdings()` reads it with the offices it already loads. If the column is missing (migration pending), `holdings()` treats every seat as `lodge` and only the Administrator floor counts. So `database.apply` stays reachable and per-body permissions fail closed.

**The body comes from the record, never from the request.** The service looks up `bodyOfOffice(input.officeId)` or the body of the record's office, and then checks. The callers to change:

| Caller | Body used |
|---|---|
| `lodge/service`, `lodge/mail-test`, `app/design` | the page's body (route or parameter, checked by the guard) |
| `audit/service` | filter by body; the lists check `audit.view` per body |
| `offices/service` | `permission`, with the office's body |
| `transfers/service`, `choices`, `groups` | the office's or the group's body |
| `tasks/service` | already per office |
| `requireHolder` | already per office; a required approval office must have the same body, except the Administrator office |
| `pilot/tick` | `settings.view`, with the body, or an installation permission |
| backups, updates | installation, with no change |

**Tests.** One table-driven test makes two bodies, one holder each, and calls every exported service function with the other body's office and record. It must be refused. A second test fails if a service module imports a permission function without using the typed signatures. A third makes sure `Office.body` is read only through `bodyOfOffice`.

**Administrator.** Its holder keeps every installation permission and every body permission for every open body. It is not walled off, and it is not given more:

- `fixedPermissions` never contains the file or level permissions. In both bodies the Administrator may only manage offices, settings and the history.
- A task still needs a seat in that office.
- The Administrator gets no seat automatically in either body.

## 3. Who belongs to what, before and after members

One function, `bodiesOf(userId)`. It is the only source for the shell and the colours.

| When | Rule |
|---|---|
| Day one | The bodies of the offices the person actively holds, as holder or deputy. The Administrator office counts for no body. An Administrator with no other seat sees the open bodies in the Administrator pages only, in the blended colours. |
| Phase 4 | Add the bodies where the linked person has an active membership (statuses `active` and `honorary`; `suspended` only gives the own-record view, decision D6, per body). Blue, red or both is the union of the two sources. |
| Tyler, Janitor, other non-members | Rule 104(b) lets a non-member hold only the Tyler's office, and Reg. 48 lets a non-member hold only the Janitor's. The office alone gives the body's menu and tasks, and "My meeting duties". No membership means no files. A level can still be set for such a person (item 6), and without one they open nothing. Assumption: a Tyler may be a Master Mason who is not a member, so the Secretary may record that. |

**Change to the Phase 4 plan.** `memberships` becomes unique(`person_id`,`body`), and its `body` column is added in the same PR. A person is recorded once in `people`, with one membership per body. Statuses and career dates hang from the membership, so they are per body already. A chapter's Reg. 71 and Reg. 70 rules apply to the chapter's membership only.

## 4. Setup and settings

**The question.** After the tables are made: "What does this installation run? A lodge, a chapter, or a lodge and its chapter." Then comes the name and number of each body, for example "Lodge of Fidelity", 3 and "Chapter of Fidelity", 3. An optional shared name, for example "Fidelity No. 3", is for pages and emails that speak for both. If it is empty, the lodge's name and number are used. When the answer is a lodge and its chapter, setup also asks how the blue and the red meet, with a small picture of each: soft edge (chosen at first) or gold line. With one body there is nothing to meet, so it is not asked. It can be changed later in the settings, and adding a chapter later asks it then. It is one setting of the whole installation. The answer writes the settings rows and nothing else. The existing first-Administrator action adds the starting set of each open body. Reg. 45 (per issue #93) says a lodge has at most one chapter, so there are never more than two bodies.

**Adding a chapter later.** It needs a code entered in the last 15 minutes. One transaction creates slot 2, adds the chapter starting set, and writes one audit entry with a null body. Nobody gains access. The chapter offices are empty, and the Administrator fills them through the handover engine. Lodge members see red only when they hold a chapter seat, or, later, a chapter membership.

**Taking one away.** This archives and never deletes:

- It is refused while the body has an open handover.
- It ends the body's active seats, archives its offices, and sets `closed_at`. Tasks, history, files and members stay in the database and in backups.
- The last open body cannot be closed.
- "Bring back" clears `closed_at`. It does not restore seats.

## 5. The chapter's starting offices (Reg. 48 order)

The set is `STARTING_SETS[body]`. A stored `role` makes a "by role" lookup possible. The old `key` is not stored, and no migration rewrites rows. So the starting set writes `role` on new offices. A button on the offices page, "Match the roles of offices made earlier", proposes each match by name (`sameName`) and applies it after confirmation. Assumption: the lodge's own renamed offices are left unset until someone sets them.

Every holder has `tasks.manage`. Reg. 48 does not name the Principals "Z, H, J", so I do not use those letters.

| Key (role) | Name | Seats | Starting permissions | Craft equivalent |
|---|---|---|---|---|
| first-principal | First Principal | 1 | tasks, `offices.view`, `settings.view`, `transfers.manage` | Worshipful Master |
| second-principal | Second Principal | 1 | tasks | Senior Warden |
| third-principal | Third Principal | 1 | tasks | Junior Warden |
| scribe-e | Scribe E. | 1 | tasks, `settings.view` | Secretary |
| scribe-n | Scribe N. | 1 | tasks | none |
| treasurer | Treasurer | 1 | tasks | Treasurer |
| director-of-ceremonies | Director of Ceremonies | 1 | tasks | same |
| almoner | Almoner | 1 | tasks | same |
| charity-steward | Charity Steward | 1 | tasks | same |
| mentor | Mentor | 1 | tasks | same |
| principal-sojourner | Principal Sojourner | 1 | tasks | none |
| assistant-sojourner | Assistant Sojourner | 2 | tasks | none |
| assistant-director-of-ceremonies | Assistant Director of Ceremonies | 1 | tasks | same |
| organist | Organist | 1 | tasks | same |
| assistant-scribe-e | Assistant Scribe E. | 1 | tasks | Assistant Secretary |
| steward | Steward | 2 | tasks | same; the number of seats is my assumption |
| janitor | Janitor | 1 | tasks | Tyler |

There is no past-principals office, because Reg. 48 names none. Descriptions are in our own words.

Features find offices by concept. Code has one table with keys such as `records`, `money`, `head`, `door`, `welfare`, `mentor` and `assistant-records`, each with a role per body: Secretary or Scribe E., Treasurer or Treasurer, Master or First Principal, Tyler or Janitor, and so on. Clearance (Rule 175 and Reg. 70), the office mailbox and dues use these. The Craft names stay in the sections plan, but a lookup never uses a name.

## 6. Degrees, levels, titles

**Data.** `person_levels`: `person_id`, `body`, `level`, `on_date` (varchar 10, null if unknown), `source` (`here` or `elsewhere`), `set_by_user_id`, `set_by_name`, `set_by_office`, `created_at`, and `voided_at`, `voided_by`, `void_reason` (a code). Rows are never changed or deleted.

- The level is the highest row that is not voided.
- A correction voids the row and adds a new one. Both are in one transaction with an audit entry.
- The history of a person is the list of rows.
- A member who took degrees elsewhere gets rows with `source = elsewhere`. The Secretary adds them, dates optional. Joining members need no special case.
- Craft codes, in order: `ea`, `fc`, `mm`, `im`. Chapter codes: `companion`, `p3`, `p2`, `p1`, for the Third, Second and First Principal's chair.

**Installed Master and the chairs are set, never derived.** If a seat gave a level, anyone able to get a seat could raise their own level. When a handover to a Master or Principal's office completes, the Secretary or Scribe E. gets a task: "N was installed as Master. Record the level?". One press records it, and a person never records their own level.

**Who may set a level.** A `levels.set` permission, per body. The service refuses when the target is the person acting, whatever their offices. Assumption: `levels.set` is held by the Secretary or Scribe E., and also by the Worshipful Master or First Principal, who sets the Secretary's own level. See question 3. The Administrator office never holds it.

**Titles.** `person_titles` with unique(`person_id`,`body`), an optional override, who set it and when. The suggested title is shown unless an override exists:

- Craft: Rule 6 gives "W." to Masters of lodges, present and past, and "Brother" to all others. So the suggestion is `W.Bro.` when the person has level `im` or a past Master's seat in this installation, and `Bro.` otherwise.
- Royal Arch: Reg. 4 gives "Excellent (E.)" to Principals of chapters, present and past, and "Companion" to all others. So the suggestion is `E.Comp.` for `p3`, `p2` or `p1`, and `Comp.` otherwise.
- Grand ranks and "Most Excellent" cannot be derived and need an override.

No access function imports titles. A test checks this.

## 7. Files

**Data.** `files` holds `id`, `body`, `min_level`, `title`, `description`, `file_name`, `size`, `sha256`, `added_by*`, `created_at`, `removed_at`. `file_data` holds `file_id` and the bytes. Bytes go in the database, as the Phase 3 plan recommends, so backup, restore and the test "every table is in the backup" cover them.

**Limits.** Assumption: PDF only, 3 MB per file, 40 MB in total, and 12 MB for one level of one body. A row of 3 MB is 6 MB as hex, below the 16 MB line limit, and below MariaDB's default `max_allowed_packet`. The dump must page by bytes. The 25-second backup limit must be measured on the real host before the total is raised. See question 4.

**Upload checks.**

- The server checks the size and the magic bytes `%PDF-`, and rejects anything else by content, not by name.
- The stored name is cleaned, and no path is ever built from it.
- No PDF is parsed or rendered, and nothing is stored on disk.

**Download route.** A route handler, `/files/[id]/download`, returns an attachment with `nosniff`, `Cache-Control: private, no-store` and a sandbox CSP. It never displays inline, because the public site and the members' area share one address. A refused file and a missing file give the same 404.

**Search.** Over title and description only, inside the allowed set. Never over file content.

**The one rule.** `files/access.ts` is the only module that reads the file tables. Its function `openable(person, body)` returns the set of levels the person may open there, or nothing:

- The person needs an active membership in that body, read from the database on every request.
- The level must be at least the file's level.
- Nothing else counts. Titles, offices and the Administrator office add nothing.

List, search, count, download, notices, emails and audit entries all go through it. A lint boundary forbids other imports of the file entities. The audit entry for a file stores the id and the levels, never the title.

| Case | Answer |
|---|---|
| An officer who must manage a file above their level | Refused, as an add, a move or a removal, and the title is not shown. Someone at that level does it. There is no override. |
| A file moved to another level | Needs the actor's level at least the higher of old and new. The effect is at the next request. |
| Membership ended or suspended | Refused at the next request. Open sessions stay, and the file functions refuse them. A copy already downloaded cannot be recalled. |
| The Administrator raising their own degree | The service refuses a level for oneself. The Administrator holds no `levels.set` and no files permission. A seat in the Secretary's office is an audited offices change that the holders of that office see. Setting another account's level is an audit entry with who and for whom, and a notice goes to the Master or First Principal. This reveals it. It does not make it impossible, and the guide must say so. |
| Backups | They hold every file and level. The owner accepted this (#94). The backup needs a recent code, as today. Nothing more is done. |

**Threats and tests.** Each is a test:

- A file id from another body is a 404.
- Search, counts, paging and totals reveal nothing above the level.
- A lowered level or a suspension takes effect at once.
- A level cannot be set for oneself.
- A level-moving race gives no leak.
- A polyglot, HTML or SVG file is refused.
- A file name with line breaks is cleaned.
- A shared cache never holds a file.
- An audit entry holds no title.
- A restored old backup has an empty files table.

## 8. Red and blended

**The tokens.** The mockup keeps three sets of tokens, `--c-*` (blue), `--r-*` (red) and `--m-*` (blended). The root layout, on the server, reads `shellView().bodies` and writes `data-who` (`lodge`, `chapter` or `both`) and the mode into the HTML, with no script and no flash. The narrow-screen switch (Lodge, Both, Chapter) keeps its choice in a plain cookie that holds no secret. Assumption: a small route handler sets it and redirects back, since a Server Action must not call `redirect()`. The server writes `data-scope` from the cookie, and CSS decides on wide screens. The server also writes the choice of soft edge or gold line.

**A record of the other body.** A record is shown in the colour of its own body (`data-body` on the content). A person who belongs to neither body gets the same not-found page as a missing record, with no title and no colour hint. A member of both who is on the narrow "Lodge" view and opens a chapter record sees it in red, with the body tag.

**Emails.** The body of the record decides the name and the accent. The colours are written inline, since an email cannot use variables. Mail with no body, such as a sign-in code, uses the shared name and the blended accent.

**The sign-in page.** Its colours depend on what the installation serves, never on the typed address or a cookie. Otherwise the page would tell a stranger which bodies an address belongs to.

## 9. The calendar and the Master Elect

**Calendar (#89).** A meeting has a required `body`, with the same typed guard (`meetings.edit` per body). A person who belongs to both sees both calendars, tagged. Warnings differ per body. Rules 139 and 140 are Craft. I have not read the Regulations for chapter equivalents, so the chapter list of warnings, and the chapter's starting list of work, must be written from them before the calendar is built.

**Master Elect (#90).** A chapter elects three Principals, and they progress.

- Reg. 48: the Principals and the Treasurer must be elected, and every other officer is elected unless the chapter resolves that the Principals appoint.
- Reg. 49: for the Third Principal, a full year as Scribe, Principal Sojourner or Assistant Sojourner.
- Reg. 50: a Second Principal must have been installed in the Third's chair, and a year must have passed since election as Third. Likewise a First Principal must have been installed Second.
- Reg. 51: no more than two years in succession in the same chair.

The model is "the elect of a chair": one record per chair, with the person and the meeting, instead of one Master Elect. A lodge has one chair. A chapter has three. The suggestions are the current Second for First, the current Third for Second, and nobody for Third. Warnings, not blocks, use the level history and the seat history, because Akrogon may not hold the earlier years. The handovers of a chapter's Installation form one group of its body, and each handover completes with the others or not at all. The outgoing First Principal leaves with a level suggestion, not an office. Who arranges the other officers is question 2.

## 10. Order of work

Each is one small pull request, with its tests.

| PR | Content | Tests |
|---|---|---|
| 1 | Types, migration, typed guard, all callers, `bodyOfOffice`. Everything behaves as today, with one body. This is what the calendar needs: `Body`, the guard and a body on a record. | Both migrations on three servers from a populated lodge-only database; restore of an old backup; the cross-body test |
| 2 | `bodiesOf`, a menu per body, settings per body | A seat in one body shows only that menu |
| 3 | Setup question, add and remove a chapter | The sequence above; a refusal with an open handover |
| 4 | Chapter starting set, `role`, the match button | Order of Reg. 48; placement per body |
| 5 | Red and blended tokens, the switch, the sign-in page, emails | Server-rendered attributes; contrast |
| Phase 4 | Members with `body`; then levels and titles; then files; calendar per body; then the Master Elect | The tests of items 6 to 9 |

The calendar can follow after PR 1 and PR 4. The roadmap is updated by the owner's order: redesign and handover, then #93, then #89, then #90.

**Risks.**
- A new permission is added without thinking about its body. The types and the cross-body test cover it.
- A half-applied migration on MariaDB. The order above keeps the lodge working.
- An office with no role, so a role lookup finds nothing. The feature must say so and not guess a name.
- Backup size once files exist.
- UGLE and Grand Chapter details need a person with current knowledge ([CHECK]).

## 11. Questions only the owner can answer

1. May a body's office hold `backups.manage` or `database.apply`, since a backup holds both bodies? Recommendation: yes, as today, labelled "whole installation".
2. In a chapter, who arranges the officers at the Installation? Reg. 48 lets the Principals appoint. Recommendation: the three Principals Elect together, each able to edit.
3. Who sets the Secretary's or Scribe E.'s own level? Recommendation: the Master or First Principal, never for themselves.
4. File limits: PDF only, 3 MB each, 40 MB in all. Recommendation: yes, and measure on the real host first.
5. A Craft suspension and the chapter (Reg. 72 deals with it, and I read only its first line). Recommendation: record it by hand per body and warn on the person's page, with no automatic change.

Not checked: Regulation 72 in full, the chapter's meeting rules, and the public website's treatment of two names. I ran no build, test or container.
