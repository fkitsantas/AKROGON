# Plan for #93: lodge, chapter, or both in one installation

> **Changed on 9 December 2026, read before using the lines below.** (1) `installation_settings` now exists, made by [#97](https://github.com/fkitsantas/AKROGON/issues/97) with the columns `slot`, `look` and `updated_at` (`modules/lodge/installation.ts`); #93 adds its other columns by a migration instead of creating the table. (2) There is no button "Add the usual offices", no `addDefaultOffices()` and no `placeStartingSet()` any more ([#85](https://github.com/fkitsantas/AKROGON/issues/85)): `becomeAdministrator()` makes the first Administrator and the starting set in one transaction. Where the plan says to give them a body or a set per body, do it there, and the lodge's set and the chapter's are made together by it.

**Status: *Planned*. A work plan written on 8 December 2026 by reading the code of the redesign branch; nothing in it is built or tested. Check the line numbers again before coding. The [approved design](craft-and-royal-arch-design.md) decides where the two differ, unless the owner has agreed to the change.**

Read only. Nothing was built, run or sent. Code read: the worktree `feature/redesign` (called W below; paths are under `W/src` unless they start with `tests/`). Design: `docs/research/craft-and-royal-arch-design.md` (called D, section numbers as in it). The corrections at the top of D outrank its text.

**Gate.** Nobody codes any of this before a real handover has passed on a real host (owner's rule, D line 3). Before the first line: open one GitHub issue per pull request (CLAUDE.md "Every fix and known gap has a GitHub issue"), name it in each commit (`Refs #n`), work on `Development`.

## 0. Findings that change the design (read first)

Each is a place where the code contradicts D, or D leaves a hole. "Fix" is the smallest correction, and it is already built into the steps below.

| # | Where | What is wrong | Fix |
|---|---|---|---|
| C1 | D section 2, "`holdings()` reads it with the offices it already loads". Code: `modules/offices/guard.ts:50-51` | `holdings()` loads only `OfficeAssignment` (fields `officeId`, `capacity`) and `OfficePermission`. It loads no office. | Add one query, `em.find(Office, {id: {$in}}, {fields: ['id','body']})`, inside the same `try`. The `catch` at `guard.ts:52-55` rethrows whenever `office_permissions` exists, so with the new release on the old schema (an update not yet applied, or an older backup just restored) a missing `offices.body` would refuse everybody, `/updates` included. Fix: the catch asks `bodiesReady()` (section 2) first; when it is false the fallback treats every seat as `lodge` with floor permissions only. |
| C2 | Every place that adds seats' permissions together: `offices/service.ts:58` (`heldNow`), `:327` (`mayGrant`), `transfers/service.ts:45` (`mayNow`), `:272`, `transfers/cover.ts:20`, `transfers/choices.ts:25`, `transfers/complete.ts:96`, `transfers/jobs.ts:22`, `transfers/approvals.ts:107`, `tasks/service.ts:32`, `handover/service.ts:33`, `workspace/service.ts:58-71`, `offices/shell.ts:30,35` | They take `holdings(...).flatMap(h => h.permissions)`: a union over all seats, with no body. With two bodies a lodge Secretary holding `settings.edit` could pass `mustHoldAll` and grant `settings.edit` on a chapter office (`offices/service.ts:228,284,207`), and a lodge holder of `offices.view` or `audit.view` opens a chapter office's workspace (`workspace/service.ts:59`). D's "typed guard" does not reach these, because they do not call the guard. | One helper in `guard.ts`: `heldIn(holds: Holding[], body: Body): Set<Permission>`. It takes the seats whose body is `body`, plus seats of the Administrator office (body `installation`), and nothing else. Replace every union above with it. The cross-body test (step 1.8) must call each of these functions, not only the exported guard users. |
| C3 | D section 1: "slot 1 is the lodge, slot 2 is the chapter" and `lodge_settings` holds the shared choices. Code: `lodge/zone.ts:10`, `lodge/identity.ts:8`, `lodge/service.ts:20,25,31,40,45,48`, `transfers/invite.ts:88,128` all read `slot: 1` | A chapter-only installation (D section 4 allows it) has no slot 1. Time zone, name for emails, the heading in the menu would all come back empty. Also D puts `shared_name` on a lodge row. | Shared settings get their own one-row table (section 2 below). Per-body reads go through `bodyName(body)` and `slotOf(body)`. No `slot: 1` literal stays outside `modules/lodge/`. |
| C4 | D section 1 "unique(`body`,`name`)". Code: `offices/service.ts:107` (`createOffice`), `:123` (`editOffice`), `starting-set.ts:13,20` (`placeStartingSet`), `offices/service.ts:277-279` (`renamedFrom`, `tidy` read every `office.edited` and `office.moved` entry of the whole installation) | All of them compare names across the whole installation (`sameName`). A chapter "Treasurer", "Almoner", "Steward" or "Mentor" is refused with NAME_TAKEN and the chapter starting set would never be written. Also, the lodge's rename history would change what the chapter set decides. | Scope name checks to the office's body, except `Administrator`, which stays globally reserved (the Administrator row has body `lodge` by default, and `unique(body,name)` alone would let a chapter office be called "Administrator"). `nextSort`, `moveOffice`, `addDefaultOffices` lock and list `officesOfBody(body)`. `renamedFrom` and `tidy` read only audit entries whose `subjectOfficeId` is one of that body's offices (NOT the new `audit_entries.body`: every existing lodge entry has a null body, so a body filter would empty both lists, recreate renamed offices and renumber a hand-made order). The entries `office.edited` and `office.moved` already carry `officeId` (`service.ts:129,170`). |
| C5 | D section 1: "A test fails on any other read of `offices.body`" | `listOffices`, `startChoices`, `addDefaultOffices`, `moveOffice` legitimately filter by body. A test that bans every other read cannot pass. | Allow the read in one file only: `modules/offices/bodies.ts` (`bodyOfOffice`, `officesOfBody`, `bodiesOfHoldings`). The test scans the other files for `body` used on `Office` (a text scan, like `tests/guards.test.mjs`). |
| C6 | D section 2 table: "`pilot/tick`: `settings.view`, with the body, or an installation permission" | `modules/pilot/tick.ts:8` already uses `updates.manage`, an installation permission. | No change except the new signature. |
| C7 | D section 2: guard "typed" with `P extends InstallationPermission ? [] : [Body]` | Pages that ask a question about "any body" cannot supply a body: `app/sign-in/page.tsx:19` (`personMay('settings.view')`), `app/setup/page.tsx:165`, `app/home/page.tsx:37`, `app/home/checks.ts:15`, `app/design/page.tsx:23`. | Add `allowedAnywhere(permission)` and `personMayAnywhere(permission)` for `BODY_PERMISSIONS`: true when a seat in any body, or the Administrator seat, grants it. Display only; never used in a service. |
| C8 | D section 4 "Taking one away": "Bring back clears `closed_at`. It does not restore seats." | The offices were archived by the close, and `offices/service.ts` has no unarchive function, so a brought-back chapter would have only archived offices. | Close sets `archived_at` and `closed_at` to the same `Date` value in one transaction. Bring back unarchives exactly the offices of the body whose `archived_at` equals `closed_at`. Offices archived earlier by hand stay archived. |
| C9 | D section 4: setup "writes the settings rows and nothing else", and today the wizard goes `config`, `tables`, `administrator` (`modules/setup/stage.ts:16`) | The question must come after the tables and before the Administrator, so there is a new stage. Writing needs an actor and an audit entry, and nobody has signed in. Also `app/settings/remaining.tsx` and `app/setup/page.tsx:147` decide "details saved" from `updatedAt !== null`, which a setup-written row would satisfy at once. | New stage `bodies` (open, between `tables` and `administrator`) and a `setupActor` next to `maintenanceActor` (`guard.ts:25`). "Details saved" becomes "the body row exists and its jurisdiction is not empty" in `todoFrom`. |
| C10 | `transfers/policy.ts:16`, `choices.ts:39`, `transfers/service.ts:133`, `transfers/complete.ts:105` find the Master by the name 'Worshipful Master' across all offices | In a both-bodies installation a chapter handover would be sent to the lodge's Master for approval. D only says "a required approval office must have the same body, except the Administrator office". | Step 1.5: the Master lookup takes the office's body (`officeByHead(em, body)`, name lookup for the lodge until roles exist). Step 4.5: lookup by `role`. A chapter with no First Principal seated falls back to the Administrator office, exactly as `policyFor` already does for the lodge. |
| C11 | D section 2: "audit lists check `audit.view` per body" | D does not say who sees entries whose body is null (everything before this change, and installation actions such as backups and adding a chapter). | Decision taken (reversible, see Owner questions): null-body entries are shown to `audit.view` holders in the lodge and to the Administrator, never to a chapter holder. A lodge-only installation sees exactly what it sees today. |
| C12 | D section 8 / PR 5: the root layout writes `data-who` from `shellView()` | `app/layout.tsx` is shared by `/setup`, `/maintenance`, `/sign-in`, where the database may be missing or down. | The layout reads through a function that never throws (like `lodgeName()`), and falls back to blue. The sign-in page reads `openBodies()` only. |
| C13 | `modules/handover/template.ts` is keyed by office name | A chapter "Treasurer" gets the lodge Treasurer's checklist, a chapter "Scribe E." gets the generic one. | Accepted for now (generic is safe). Listed as a known gap, not part of #93. |

| C14 | D section 1 "Restoring an older backup": "`load()` inserts only the columns named in the file ... the missing columns take their defaults" | `platform/restore.ts:23-31,155,193` rebuilds the schema of the BACKUP's migrations, loads the rows into it, and returns the release's remaining migrations as `pending`. So an older backup arrives with no `body` column at all, and the five new migrations then run over the loaded rows (defaults apply there). Restoring is therefore "restore, then pending, then apply", never straight into the new schema. | The old-backup test must run restore, assert the site is in the "changes waiting" state (the guard fallback of C1 is then live), apply, then assert. D's sentence is corrected in `docs/database-strategy.md`. |
| C15 | `audit/service.ts:29` spreads `subjectOfficeId` only when set | That is what lets `backup.created` and `update.started` entries be written while migrations are pending (`audit/service.ts:35-41`, `record()`), on a schema without the column. A `body` property that is always set would make the insert fail on the old schema, and the update could not be applied. `audit/service.ts:61` also says only columns an older copy has may be filtered on. | `body` is spread the same way (only when known), derived only when `bodiesReady()`; the history filter by body is applied only when `bodiesReady()`; while changes are pending the history shows every entry as it does today. |
| C16 | D section 1 and the guard: `bodyOfOffice` returns `installation` for the Administrator office, but `officer`, `manager`, `mayNow`, `heldIn`, `BODY_MISMATCH` take a `Body` | No rule says which body's `offices.manage` or `transfers.manage` may act on the Administrator office as a record, or whether its handover may join an Installation (a lodge can do both today). | Section 2, "The Administrator office as a record". |

Not contradictions, checked: the offices migration's `drop constraint` precedent exists on MySQL (`migrations/mysql/Migration20261208131531_offices.ts` line 47 area), and on PostgreSQL the unique key is a constraint (`migrations/postgres/Migration20261208081507_sign_in.ts:9`), so the PostgreSQL migration uses `drop constraint "offices_name_unique"`, not `drop index` (D says "drop index" for both).

## 1. Where the shared settings live (the decision D leaves to PR 1)

**Decision: a new table `installation_settings`, one row (`slot = 1` check), created and read through one function.** Not a column set on `lodge_settings`, and not config.json.

Why:
1. A chapter-only installation has no lodge row (C3). The shared values need a home that exists whatever is open.
2. "Must not be stored twice" (D correction): on `lodge_settings` the shared columns would exist in both slot rows. With a table of its own they exist once.
3. No data motion. A migration may not insert or rewrite rows (`offices/entities.ts` header comment). Existing sites keep their values in `lodge_settings.timezone` and the other three columns; the reader falls back to them field by field when the new row, or the field, is null. The first save of the shared fields writes the row.
4. config.json is rejected: it is per host file, not in the backup, and the memory note says it must never be overwritten from the local copy.
5. Backups are covered with no extra work: `dump.ts` walks the models, and `tests/` compares tables with the backup.

Columns of `installation_settings`: `slot smallint pk` (check `slot = 1`), `version int`, `shared_name varchar(120) null`, `join_style varchar(8) not null default 'soft'` (check `join_style is not null and join_style in ('soft','line')`), `timezone varchar(64) null`, `currency varchar(3) null`, `date_format varchar(16) null`, `language varchar(8) null`, `updated_at datetime(3) not null`.

Companion changes: in `lodge_settings` the four legacy columns `timezone`, `currency`, `date_format`, `language` become nullable (so a chapter row, and a lodge row made by setup, do not store them). The columns stay for old sites; their removal is a later release (database-strategy.md rule 4: "add, move the data, remove later"), and gets its own issue.

Reader: `modules/lodge/shared.ts`, `sharedSettings(): {timezone, currency, dateFormat, language, sharedName, joinStyle}`. Each field is `installationRow?.x ?? lodgeSlot1?.x ?? defaults.x`. `lodgeZone()` (`lodge/zone.ts:10`) calls it. It never throws (same rule as today).

D deviation to record: `shared_name` is on `installation_settings`, not `lodge_settings` (D section 1 table, last row). `closed_at` stays on `lodge_settings` (it is per body).

## 2. Common conventions for all steps

- New file `modules/offices/bodies.ts` (server-only). Exports: `BODIES = ['lodge','chapter'] as const`, `type Body`, `isBody`, `slotOf(body)` (lodge 1, chapter 2), `bodyOfOffice(em, officeId): Promise<Body | 'installation'>` (Administrator id gives `installation`), `officesOfBody(em, body)` (rows with that body, plus the Administrator row), `openBodies(em?): Promise<Body[]>` (below), `bodiesHeld(holds)`.
- `openBodies()`: rows of `lodge_settings` with `closed_at is null`. If there are no rows at all, it is `['lodge']`. Reason: an existing lodge may never have saved its settings (the row is made at the first save, `lodge/service.ts:47-49`). A chapter-only installation always has its slot 2 row, because setup writes it, so the fallback never applies to it.
- `bodiesReady()` (in `bodies.ts`): true when every migration of #93 (names ending `_offices_body`, `_offices_name_key`, `_bodies_columns`, `_bodies_settings`, `_offices_body_check`) is in `applied()`. It reads migration names from the migrations table with `applied()` and `releaseMigrations()` from `platform/db/restore.ts`, the same way `pilotMayAdminister` does (`guard.ts:29-37`: "never guessed from an error"), so there is no new raw SQL. Used by: the `holdings()` catch, `audited()`, `bodyOfOffice`, `openBodies`, the history filter. When false: every office is `lodge`, `openBodies()` is `['lodge']`, audit entries get no body, the history is unfiltered.
- **The Administrator office as a record** (C16). `bodyOfOffice` gives `'installation'`. For a record-based check the scope is `Body | 'installation'`; `heldIn(holds, 'installation')` is the union of all seats, which is today's behaviour and is safe because `mustHoldAll` against the Administrator seat's set (every permission) already limits who can assign or end it. `officer`, `manager`, `mayNow` take that scope. A handover of the Administrator office may join an Installation of either body (`transfer.office body in (group.body, 'installation')`). Ordering: `officesOfBody(body)` returns the body's rows plus the Administrator row, for display. The ordering list used by `moveOffice` and `placeStartingSet` contains the Administrator row only for the lodge (as today, so a lodge-only site is unchanged); for the chapter it is left out, its `sortOrder` stays 0, and chapter offices start at 1. This replaces the contradictory lines in 4.3.
- `permissions.ts` stays free of server code: it gets `INSTALLATION_PERMISSIONS`, `BODY_PERMISSIONS`, `PERMISSIONS = [...INSTALLATION_PERMISSIONS, ...BODY_PERMISSIONS]`, `Body`-free types `InstallationPermission`, `BodyPermission`. `LABELS` for the four installation ones gets the suffix "(whole installation, both bodies)".
- `fixedPermissions` (`permissions.ts:48`) becomes a written list, `ADMINISTRATOR_PERMISSIONS`, not `PERMISSIONS`. Today it equals all of them; a test fails if `PERMISSIONS` has an entry that the list lacks and is not in a second written list `NOT_FOR_ADMINISTRATOR` (empty today). That is D's "a new permission is not in it unless somebody adds it".
- Body pages choose the body by `?body=chapter` (absent: the lodge, or the person's first body in a chapter-only installation). Parsed by `app/_ui/body.ts: bodyFromParams(searchParams, bodiesOfPerson)`. It only chooses what to show and what to pass to the guard; the guard decides. Server Actions carry a hidden `body` input and pass it to the service. Mutations on a record (office, transfer, task, group) ignore any posted body and use `bodyOfOffice` of the record (D: "the body comes from the record, never the request").
- Lodge links keep today's addresses (no `?body=`), so a lodge-only site is unchanged.
- Every PR: type check, lint, tests on Node 22 before release, both database families where there is a migration, one database server at a time (memory: one heavy agent). No new GitHub trigger.
- Docs touched by the PRs (each states which): `docs/authentication-and-permissions.md` (typed guard, per-body sets), `docs/database-strategy.md` (new columns, new table, no-foreign-key note), `docs/office-and-handover-model.md`, `docs/development-roadmap.md`, `docs/acceptance-criteria.md` (status words stay *Implemented* until tested on all five), the wiki maintenance page when the phase item ships.

## 3. PR 1: types, schema, typed guard, every caller (one body behaves as today)

Split into eight steps that can be separate commits. After each step a lodge-only site works. Steps 1.1 to 1.2 are the only schema change of the whole of #93; PR 2 to 5 have no migration. That keeps the one real-host upgrade rehearsal in one place.

### 1.1 Entities and migrations (both families)

Entity changes:
- `modules/offices/entities.ts:15` (`Office`): add `body: p.string().length(8).default('lodge')`, `role: p.string().length(32).nullable()`. Replace `.unique()` on `name` by schema-level `uniques: [{ name: 'offices_body_name_unique', properties: ['body','name'] }]`. Add check `{ name: 'offices_body', expression: "body is not null and body in ('lodge', 'chapter')" }`.
- `TransferGroupSchema` (`entities.ts:84`): `body` with the same default.
- `modules/audit/entities.ts:26`: `body: p.string().length(8).nullable()`. Add `.index()` only if the history query needs it (it filters with `created_at` first; leave unindexed, note in the PR).
- `modules/lodge/entities.ts`: check `slot in (1, 2)` (`'slot is not null and slot in (1, 2)'`), add `closedAt: p.datetime().length(3).nullable()`, make `currency`, `timezone`, `dateFormat`, `language` nullable.
- New `modules/lodge/installation.ts`: `InstallationSettings` entity (columns in section 1). Add to `platform/orm-options.ts:16` entities list (the backup walks the models, so it is then in the backup and in the completeness test).

Generate with `npm run migration:create -- bodies` for both families, read the SQL, then hand-split into five files in this order (names: `offices_body`, `offices_name_key`, `bodies_columns`, `bodies_settings`, `offices_body_check`). All five go into `migrations/index.ts` lists mysql and postgres, with the comment style used at line 10-11 of that file. Commit entities, migrations and both snapshots together.

| File | MariaDB and MySQL | PostgreSQL |
|---|---|---|
| `offices_body` | `alter table offices add body varchar(8) not null default 'lodge', add role varchar(32) null;` then `add unique offices_body_name_unique (body, name);` | same, with `add constraint ... unique` |
| `offices_name_key` | `alter table offices drop index offices_name_unique;` | `drop constraint "offices_name_unique"` |
| `bodies_columns` | `transfer_groups` add `body`; `audit_entries` add `body varchar(8) null` | same |
| `bodies_settings` | `lodge_settings` add `closed_at`; `drop constraint lodge_settings_one_row`; `add constraint ... check (slot is not null and slot in (1, 2))`; `modify` the four columns to null; create `installation_settings` with its two checks | same, with `alter column ... drop not null` |
| `offices_body_check` | add check `offices_body` | same |

Order reason (D section 1): a failed MariaDB migration is not undone and not re-run, so each file is one small step; after any of them a lodge-only site still works, because every new column has a default and the old key is dropped only after the new one exists. If `offices_name_key` fails, both keys remain and only a duplicate name across bodies is refused. Do not insert or update any row in any file. Down methods mirror the existing style.

Tests (new `tests/bodies-migration-database.test.mjs`, runs on each server in `TEST_DATABASES`, one at a time):
- `a populated lodge-only database upgrades through the five bodies migrations, keeps every row, and reads as one lodge` : builds the database with the migrations up to `offices`, inserts offices, assignments, audit entries and one `lodge_settings` row, applies the five, asserts all offices have `body = 'lodge'`, `role` null, audit `body` null, slot 1 intact, settings still read.
- `a migration stopped after any one of the five leaves the lodge working` : kill after each file (the existing launcher/maintenance tests show how to stop between migrations), start the app, sign in as the Administrator, open `/settings` and `/offices`.
- `the name key allows the same name in two bodies and refuses it twice in one` : inserts through the ORM.
- `the Administrator cannot be copied: an office called Administrator in the chapter is refused by the service` (also in 1.4).
- `models and database match after the five` : the existing "models changed without a migration" check (database.test.mjs); no new code, only confirms.
- `an older backup restores, waits for the five changes, and after applying them reads as one lodge` (extend `tests/restore.test.mjs`; C14): restore a fixture from the release before; assert the site is in the "changes waiting" state with `/updates` reachable by the Administrator and every per-body permission refused; apply; then every office is `lodge`, `role` null, audit `body` null, `lodge_settings` slot 1 only, `installation_settings` empty. Update `NEWEST_TABLES` there (add `installation_settings`) and the "older releases had fewer columns" list (`offices.body`, `offices.role`, `transfer_groups.body`, `audit_entries.body`, `lodge_settings.closed_at`).
- A restored backup made after the change restores byte for byte (existing `comparable()`).

By hand: on the Mac with the dev container of one server, upgrade a copy of a real dev lodge (not the owner's live site, memory note), open settings, offices, history. On the real host: the update screen shows five more pending changes, a backup is taken first, they apply, and the site is the same. This is the rehearsal that gates PR 2.

### 1.2 Types and the one body reader

- `permissions.ts`: split the list (section 2). Move `'tasks.manage'`, `'transfers.manage'` and the rest to body permissions. Compile fails anywhere a plain `Permission` is used without a body. This is wanted: it is the list of callers.
- New `modules/offices/bodies.ts` (section 2).
- Tests (`tests/bodies-units.test.mjs`, no database): `the permission lists have no entry in both and no gap` ; `the Administrator's written list holds every permission today, and a new permission fails until it is added or declared not for the Administrator` ; `Office.body is read only in modules/offices/bodies.ts` (text scan of `src`, C5).

### 1.3 `holdings()` and the typed guard (`modules/offices/guard.ts`)

- `type Holding = { officeId; capacity; body: Body | 'installation'; permissions }`. In `holdings()` (lines 46-60) add the office-body query (C1); in the `catch` (line 52-55): rethrow only if `tableExists('office_permissions')` and `bodiesReady()`; otherwise treat every seat as `lodge` and keep only floor permissions (C1). Per-body permissions must fail closed in that state, and `database.apply` stays reachable (D section 2). Test: `with the five migrations pending, nobody holds a body permission through a row, the Administrator keeps the floor, and /updates opens`.
- `heldIn(holds, body)` (C2).
- Signatures (lines 76, 91, 94, 108):
  `requirePermission<P extends Permission>(p: P, ...scope: P extends InstallationPermission ? [] : [Body]): Promise<Actor>`; the same shape for `personMay`, `allowed`; `requirePermissionIn(p, officeId)` does not take a body (it reads `bodyOfOffice`, and passes only if the seat is in that office, as today). Add `allowedAnywhere`, `personMayAnywhere` (C7).
- Inside `viaSession` (line 62-70): find a holding that grants the permission and whose body is the asked body, or whose body is `installation`; for an installation holding and a body permission, the body must be in `openBodies()` (a closed body gives the Administrator nothing). Installation permissions: any holding.
- `requireHolder` (line 136): unchanged except a returned actor gains nothing; the cross-body rule for required approvals is in 1.5.
- `Actor` (`audit/service.ts:13`) gains no field. The body goes on the audit `Entry` (1.6).
- `tests/guards.test.mjs`: add to GUARDS no new names (the names are unchanged), and add a text test `a service module that imports a permission function without the typed signature fails` (D section 2, second test): scan that every call of `requirePermission`, `allowed`, `personMay` passes a literal body argument unless the first argument is one of the four installation names.

### 1.4 Callers, one by one (body used; all pass `'lodge'` or the page's body)

| File:line | Today | After |
|---|---|---|
| `modules/lodge/service.ts:19` `getSettings` | `requirePermission('settings.view')` | takes `body`, `requirePermission('settings.view', body)`; reads `lodge_settings` where `slot = slotOf(body)`; result also holds `shared` from `sharedSettings()` |
| `:30` `saveSettings` | `settings.edit`, `slot: 1` at 31, 40, 45, 48 and `recordId: '1'` at 42 | takes `body`; all `slot: 1` become `slotOf(body)`, `recordId` is `String(slotOf(body))`, entry has `body`; the shared fields are not saved here (PR 2) |
| `:25` `lodgeNameForMail` | slot 1 | becomes `nameForMail(body?: Body)` in `lodge/identity.ts` (PR 5 uses the body; PR 1 keeps it returning the lodge name, or the shared name when there is no body) |
| `lodge/mail-test.ts:18` | `settings.edit` | `settings.edit` with the page's body |
| `app/design/actions.ts:6` and `app/design/page.tsx:23` | `settings.edit` | body of the page / `personMayAnywhere` |
| `audit/service.ts:52` `recentEntries`, `:73` `historyPage` | `audit.view` | take `body`; when `bodiesReady()` filter `body = :body`, and for the lodge and the Administrator also `body is null` (C11); when not ready, no filter, as today (C15) |
| `offices/service.ts:34-39` `officer(permission)` | one generic helper | `officer(permission, body)`; each exported function derives the body first: create takes `body` from input (validated against `openBodies()`), the others from `bodyOfOffice(officeId)` after the lock (look up before the transaction with a manager of its own, check again after the lock, as `endAssignment` does at line 246) |
| `:57-61` `heldNow` | union of all seats | `heldIn(holds, office body)` |
| `:228,:284,:207` `mustHoldAll(held, ...)` | `held` from the union | `held` from `heldNow` for the office's body (C2) |
| `:101-112` `createOffice` | name check over all offices | check over `officesOfBody(body)` plus the reserved name `Administrator`; `em.create(Office, {..., body})`; `nextSort` over the body |
| `:114-132` `editOffice` | same name check | same scoping |
| `:154-172` `moveOffice` | locks all non-archived offices | locks `officesOfBody(body)`, still after the gate row |
| `:271-293` `addDefaultOffices(body)` | `DEFAULT_OFFICES`, all offices | `STARTING_SETS[body]` (PR 4; in PR 1 only `lodge`), offices of that body, `renamedFrom` and `tidy` filtered by the subject office being in that body (C4) |
| `:297-308` `listOffices(body)`, `:310-329` `getOffice` | `offices.view` | `listOffices(body)` uses `officesOfBody`; `getOffice` takes the office body from the record; `mayGrant` uses `heldIn` |
| `transfers/service.ts:34-39` `manager()` | `transfers.manage` | `manager(body)`; callers that have a record use the body of the record's office: `startTransfer` (`:151`, `officeId` input), `editDraft` (`:163`), `submitTransfer` (`:216`), `cancelTransfer` (`:239`), `continueHeld` (`:251`), `resendInvitation` (`invite.ts:26`), `completeNow` (`complete.ts:164`) (the body is looked up before the transaction like `officeOfTransfer`, `service.ts:73`, and checked again after the lock) |
| `transfers/service.ts:271-275` `looking()`, `:277` `transferView`, `:321` `listTransfers` | `manage` is a union over all seats | `manage` = `heldIn(held, body of the transfer's office)`; `listTransfers(body)` lists only transfers whose office is in that body (or the Administrator office), and `holder` seats are filtered the same way |
| Office reads that stay as they are (names only, ids already checked): `transfers/complete.ts:53`, `groups.ts:94`, `choices.ts:21`, `service.ts:58,81,287,293,328`, `guard.ts:68,114,140`, `tasks/service.ts:30`, `bootstrap.ts:30` (creates the Administrator row with the default body) | | no change; `shell.ts:29` adds `body` |
| `workspace/service.ts:60` | `findOne(Office)` | also reads the body for the union fix above |
| `transfers/service.ts:45` `mayNow(em, userId, permission)` | any seat | `mayNow(em, userId, permission, body)` using `heldIn` |
| `transfers/service.ts:133-135` | Master by name, any body | Master of the same body (C10) |
| `transfers/groups.ts:17-84` | `manager()` | group body: `createInstallation({ body })` stores `TransferGroup.body`; `addToInstallation`, `submit`, `cancel`, `complete` check `transfer office body in (group.body, 'installation')` or refuse (`BODY_MISMATCH`); `installationView` (line 87) `requirePermission('transfers.manage', group.body)` after reading the group |
| `transfers/choices.ts:32,:56` | `transfers.manage` | `startChoices(body)`; `draftPlan` takes the draft's office body; line 25 `holds` uses `heldIn`; line 35 lists `officesOfBody(body)`; line 39 Master of the body |
| `transfers/complete.ts:96,:105` | union, Master by name | `heldIn(.., group or transfer body)`, Master of the body |
| `transfers/approvals.ts:66,:103-107` | `requireHolder(requiredOfficeId)`; `replaceHolderApproval` holdings | add: `requiredOfficeId` must be an office of the transfer's body or the Administrator office (else `NOT_FOUND`); line 107 unchanged because it is the Administrator-holder check |
| `transfers/jobs.ts:22`, `transfers/cover.ts:20` | permission union | `heldIn` with the transfer's office body |
| `tasks/service.ts:22,32` | `requirePermissionIn`, holdings | `requirePermissionIn` is per office already; line 32 `heldIn` with the office body (the check is by office, so equal; change only for consistency) |
| `handover/service.ts:27,32-33` | union | `heldIn` with the transfer's office body |
| `workspace/service.ts:56-71` | union `everything` | compute `everything` from `heldIn(held, bodyOfOffice(officeId))` after the office row is read; keep the early refusal before lookups by using the person's whole union only to decide "may a request of this id be looked up at all", then answer `NOT_FOUND`-identical `FORBIDDEN` as today |
| `pilot/backups.ts:10,16,21,32,43`, `updates/service.ts:10,14,18,24,31`, `pilot/tick.ts:8` | installation permissions | no change |
| `app/settings/page.tsx:22`, `cron.tsx:43`, `app/updates/page.tsx:18,22`, `app/backups/page.tsx:15` | `allowed/personMay` | installation ones unchanged; `settings.edit` gets the page's body |
| `app/home/page.tsx:37-39`, `app/home/checks.ts:15` | `allowed('audit.view')` etc. | `allowedAnywhere` for body permissions |
| `app/offices/page.tsx:28,30,37` | `personMay('offices.view'/'manage')`, `DEFAULT_OFFICES` | page body; missing-starting-set check uses `STARTING_SETS[body]` |
| `app/sign-in/page.tsx:19`, `app/setup/page.tsx:165` | `personMay('settings.view')` | `personMayAnywhere` |
| `modules/offices/bootstrap.ts:43` `addDefaultOffices()` | one set | loops `openBodies()` (PR 3 makes it two sets); each call separately try/catch as today |

Menu and shell are PR 2; in PR 1 `shell.ts:45` and `menu.ts` keep working because their inputs (`Held.permissions`) are unchanged: `officesHeld` also returns `body`, and `menuFor` ignores it.

Keep `app/*/actions.ts` signatures: add hidden `body` where a page is per body. `tests/guards.test.mjs` keeps passing because the guard names are unchanged.

### 1.5 Cross-body rule in handovers (C10)

`transfers/policy.ts:16` `MASTER_OFFICE_NAME` is used only through `officeByHead(em, body)` (new, in `offices/bodies.ts`; PR 4 swaps its inside to roles). `policyFor` is unchanged.

### 1.6 Audit gets the body, in the one place

`audit/service.ts:24-33` `audited()`: `Entry` gets optional `body?: Body`. Only when `bodiesReady()` (C15), for each entry: `body = e.body ?? (e.officeId ? bodyOfOffice(em, e.officeId) : null)` (an Administrator-office subject gives null), and `body` is spread into `em.create(AuditEntry, ...)` only when it is not null, exactly like `subjectOfficeId` at line 29. Entries with no `officeId` that act on a body must pass `body` explicitly. From the grep of every `entry:` without `officeId`: `lodge/service.ts:42` (settings, body), `transfers/groups.ts:24,57,71` (group created, submitted, cancelled: the group's body), `offices/service.ts:290` (`office.defaults.added`: the body). These stay null on purpose: `offices/bootstrap.ts:35`, `auth/recovery.ts:76`, `auth/sessions.ts:41`, `platform/db/history.ts:20` (restore entry, raw SQL, installation). Words for new actions go in `app/audit/words.ts` (PR 3). `UPDATE_HISTORY` in `platform/db/dump.ts:105` needs no change.

### 1.7 Fixtures and the existing tests to update (not new)

`tests/offices.test.mjs` (calls with a body; the "starting set ... all 22 in order" test at line 80 stays true for the lodge), `tests/offices-defaults.test.mjs`, `tests/offices-defaults-database.test.mjs`, `tests/transfers-*.test.mjs`, `tests/tasks-database.test.mjs`, `tests/handovers-screens.test.mjs`, `tests/setup-database.test.mjs` (the `addDefaultOffices` call), `tests/support/*` helpers that call `requirePermission`. All keep their assertions: that is the proof that one body behaves as today.

### 1.8 The cross-body tests (new `tests/bodies-database.test.mjs`)

Set-up helper builds two bodies (rows written directly, as the setup will), one holder each with a full set, plus the Administrator.
- `every exported service function refuses the other body's office and record` : table-driven over the exported functions of `offices/service`, `transfers/service`, `groups`, `choices`, `approvals`, `tasks/service`, `workspace/service`, `handover/service`, `lodge/service`, `audit/service`. A lodge holder calls each with the chapter's office id, group id, transfer id, task id, and with `body: 'chapter'`; every one is `FORBIDDEN` or `NOT_FOUND`, and nothing is written (row counts equal before and after).
- `a lodge holder cannot grant a permission on a chapter office, even one the lodge holder holds in the lodge` (C2).
- `the same name in the two bodies is accepted, the same name twice in one body is refused, Administrator is refused in both` (C4).
- `a chapter handover never asks the lodge's Master` (C10).
- `an installation permission still works from any body, and a body permission does not cross` (e.g. `backups.manage` on a chapter office works; `settings.edit` held in the lodge does not open the chapter's settings).
- `with the offices migration pending nothing per body passes, and the Administrator can still apply database changes` (extends `offices.test.mjs:370`).
- `the history of a body shows its own entries; entries with no body are shown to the lodge and the Administrator only` (C11).
- `a closed body gives the Administrator nothing there` (needs PR 3's close; add the case in PR 3).

### 1.9 Shared settings reader (section 1)

`modules/lodge/shared.ts` and the one change in `lodge/zone.ts:10`. Test: `the shared settings come from the installation row, field by field, then from the old lodge row, then from the defaults` and `a chapter-only database (no slot 1) still has a time zone`.

By hand for PR 1: the lodge-only site on the real host after the update: sign-in, settings, offices (the 22), a handover from start to completion with a second address, history, backup, restore of the backup from before the update (shows "database changes waiting"), apply them.

## 4. PR 2: who belongs to what, the menu per body, settings per body

No migration.

2.1 `modules/offices/bodies.ts`: `bodiesOf(userId): { bodies: Body[]; administrator: boolean }`. Day-one rule (D section 3): bodies of active seats, holder or deputy; the Administrator office counts for none; `administrator` is true when the person holds that office. The Administrator with no other seat sees `openBodies()` in the Administrator pages. Phase 4 adds memberships to the union (not here). A comment in the function names this as the only source for the shell and the colours.

2.2 `offices/shell.ts`: `Held` gains `body`; `ShellView` gains `bodies`, `names: Record<Body, string>` (from `bodyName`, below), `who: 'lodge' | 'chapter' | 'both'` (derived; used by PR 5). `lodge: string | null` stays for the single-body heading. `bodyName(body)` in `lodge/identity.ts`: that body's saved name; if none, "the lodge" or "the chapter" in the words of the screen; the heading for both uses `sharedName`, else the lodge's name.

2.3 `offices/menu.ts`: `Need` unchanged. `Item` gets `scope: 'body' | 'installation' | 'person'`. `SECTIONS` for body items becomes one section per body the person belongs to ("Lodge", "Chapter"); `menuFor(held: HeldOffice[], signedIn, items, ...)` builds, per body, the links whose permission is in `heldIn(held, body)`; installation items (Backups, Updates) once; "Your offices" is unchanged (links by office id). The chapter links use `?body=chapter`. A person in one body, lodge only, gets exactly today's groups and hrefs.

2.4 Settings per body, shared page: `/settings?body=` shows the body's fields (name, number, jurisdiction, financial year) and a block "Both the lodge and the chapter" with time zone, date format, language, currency (hidden when only one body is open, but still saved there). `lodge/service.ts`: `saveSettings(body, input, version)` saves the body row; new `saveShared(body, input, version)`: guard `settings.edit` with the page's body, optimistic version on `installation_settings` (version 0 means no row yet: insert), writes the four shared fields, `shared_name` and `join_style` (the select "How the blue and the red meet: soft edge or gold line" is shown only when both bodies are open, with the small pictures of setup), audit entry with `body: null`. The legacy `lodge_settings` columns are never written again once the row exists and are never read then; **they were dropped in PR 2** (migration `_shared_settings`, owner's decision of 9 December 2026: no backwards compatibility in development), and the reader no longer falls back to them. **Between PR 1 and PR 2** the shared fields are still saved by `saveSettings` into `lodge_settings` slot 1 exactly as today (no installation row exists yet, the reader falls back to it); PR 2 changes both in one step, so a value is never saved where the reader does not look. `lodge/schemas.ts`: `fields` split into `bodyFields` and `sharedFields`; `validate` takes the group. `app/settings/settings-form.tsx` and `app/audit/words.ts:80` labels follow (the label "Name of the lodge" becomes "Name of the chapter" for the chapter; use the body in the label function). The screen says the shared block covers the lodge and the chapter (D question 1 decision).

2.5 Whole-installation permissions on the offices screens (`app/offices/[id]/permissions.tsx`): show a note "whole installation, both bodies" next to the four, via `LABELS`.

Tests (new `tests/bodies-menu.test.mjs` unit, `tests/bodies-database.test.mjs` additions):
- `a lodge-only person's menu is the same list of links as before this change` (snapshot of today's output).
- `a seat in one body shows only that body's menu, and a person in both sees both sections` (D PR 2).
- `the Administrator with no other seat sees the open bodies in the Administrator pages and no body menu`.
- `bodiesOf counts a deputy seat and ignores an ended one, and the Administrator office counts for no body`.
- `saving the body settings does not change the shared ones, and saving the shared ones writes one row that both bodies read; after that a change of time zone changes only installation_settings and never the legacy column` (proves "not stored twice" from now on).
- `the join style can be changed in the settings when both bodies are open, and the page does not offer it with one`.
- `two people saving the shared settings at once: one wins, the other is told` (version).
- `a chapter name saved in slot 2 never changes the lodge name in slot 1`.

By hand: on a dev copy with both bodies made by hand in the database, sign in as a lodge officer, a chapter officer, one of both and the Administrator, check menu, settings, history.

## 5. PR 3: the setup question, add a chapter, close it

No migration (C9 and the schema are done in PR 1).

**The open bodies (written in PR 1, `openFrom()` in `permissions.ts`).** The lodge is open unless slot 1 of `lodge_settings` exists and is closed; the chapter is open only if slot 2 exists and is not closed. So an installation that has only a chapter must write a CLOSED slot 1 for the lodge when the setup question makes it (a missing slot 1 means an open lodge, because a lodge that never saved its settings has no row). When PR 3 adds a chapter to a lodge that has no slot 1, it writes slot 1 as well, open.


3.1 Stage: `modules/setup/stage.ts`: `Stage` gains `'bodies'`; `isOpen` includes it. Keep the existing order of checks. After the migrations check (lines 26-27): if the Administrator count is not 0, the result is `closed` as today (lines 28-30), so a lodge with an Administrator, no saved settings and a missing marker never sees the question. Only when nobody has ever held the office: `bodies` if `lodge_settings` has no rows, otherwise `administrator`. A copy set up by hand that has settings rows skips the step; a fresh installation, or one that stopped at `administrator` before this release, is asked once.

3.2 Setup action `saveBodiesStep` in `app/setup/actions.ts` (no `redirect()`; result says done and the page navigates) calling `saveBodies(form)` in `modules/setup/service.ts`: `requireSetup(['bodies'])` first (its own check, not the page's). Input: `run` = `lodge` | `chapter` | `both`; name and number of each open body (same limits as `lodge/schemas.ts`: name up to 120, number up to 16, plain text); optional `sharedName`; `joinStyle` (`soft` default, `line`) read only when `both`. One transaction through `audited(setupActor, ...)`: writes `lodge_settings` rows for the chosen slots (`version` 1, jurisdiction `''`, legacy shared columns null), the `installation_settings` row (defaults from `schemas.defaults`: Europe/London, GBP, d MMMM yyyy, en-GB, `join_style`), and one entry `setup.bodies.saved` with `body: null`. The existing first-Administrator action (`offices/bootstrap.ts`) is unchanged but for the loop over `openBodies()` (1.4), so each open body gets its starting set. Two people at once: the primary-key insert fails for one; the loser is told, like `MOVED` in `setup/service.ts:24`.

3.3 UI: `app/setup/page.tsx` new step between "Prepare the database" (`Frame at={4}`) and the Administrator; renumber the `Frame`/`Heading` numbers and the step bar `app/setup/frame.tsx`. Words, as D section 4: "What does this installation run? A lodge, a chapter, or a lodge and its chapter." then names and numbers, optional shared name, and, only for "both", the picture choice soft edge (chosen) or gold line (small CSS pictures, no images, with text alternatives). "Details saved" in `todoFrom` (`settings/remaining.tsx`) is now `jurisdiction !== ''`.

3.4 Add a chapter later, `modules/lodge/bodies-admin.ts` (new): `addBody(body, input)` (input: name, number, and the join style, asked now because the installation becomes "both", D section 4). Guard: `requireHolder(ADMIN_OFFICE_ID)` plus `requireSession(true)` (the code of the last 15 minutes, same pattern as `replaceHolderApproval`, `transfers/approvals.ts:103-108`) plus `offices.manage` inside the transaction. Chosen so that no new permission is invented (decision, see questions). One `audited` transaction, the gate (Administrator office row) first, then: insert slot 2 row, `addDefaultOffices`-equivalent for the new body in the same transaction (factor the body of `addDefaultOffices` into `writeStartingSet(em, body)`), one entry `body.added` with `body: null`. Nobody gains access; the offices are empty. The screen: a section "Add the chapter" on `/settings` shown only when `openBodies()` is `['lodge']` (and "Add the lodge" for chapter-only).

3.5 Close and bring back: `closeBody(body)` and `reopenBody(body)`, same guard.
- Close, under the gate lock, then the body's offices in id order: refuse `LAST_BODY` if it is the only open body; refuse `OPEN_HANDOVER` if any `OfficeTransfer` with `openMarker = 1` or open `TransferGroup` belongs to the body; end every active assignment of its offices (`endedAt`, `activeMarker = null`, conditional update with the row count checked, as `complete.ts` does); set `archivedAt = now` on its non-archived offices and `closed_at = now` (the same `Date`, C8); one entry `body.closed` with `body: null`, and one entry per ended seat with the office (same shape as `office.assignment.ended`). Also give each removed holder the existing `transfer.completed.former`-style notice? No: do not invent; one new notice kind `body.closed` is optional and left out (listed as a gap).
- Reopen: clears `closed_at`; unarchives offices with `archived_at = closed_at`; no seat restored; entry `body.reopened`.

3.6 Closed bodies elsewhere: `viaSession` already ignores closed bodies for the Administrator (1.3). Menu and `bodiesOf` ignore closed bodies. `officesOfBody` still returns archived offices (history).

3.7 Audit words: `app/audit/words.ts` entries for `setup.bodies.saved`, `body.added`, `body.closed`, `body.reopened`; `audit/kinds.ts` prefix for the new kind.

Tests (new `tests/bodies-setup-database.test.mjs`, plus edits to `tests/setup-database.test.mjs`):
- `the new stage is shown once tables exist and no settings, and the question is refused without the setup code and in every other stage` (extend the table test at `setup-database.test.mjs:444`).
- `each answer writes the right rows: lodge slot 1, chapter slot 2, both with join style, and the shared row once` (three runs).
- `the join style is stored once and only read when both bodies are open; a lodge-only answer ignores a posted join style`.
- `two people answering at once: one wins, the other is told, the rows are whole`.
- `an installation that answered chapter has no slot 1, its time zone and name still read` (C3).
- `the Administrator made after the answer gets the starting set of each open body, and a chapter-only installation has no lodge offices` .
- `an existing lodge that never saw this step is closed to the question and unchanged` (update from a populated lodge; stage is `closed`).
- `adding a chapter needs a code from the last 15 minutes, makes slot 2 and its starting set and one entry with no body, gives nobody access`.
- `closing refuses with an open handover, and with the last open body; closing ends seats, archives offices, sets closed_at; reopening brings the offices back and no seats` (C8).
- `a closed chapter: its holders are refused at once in an open tab, the Administrator has nothing there, and its history and tasks stay in the database and in a backup`.
- `a backup made with a chapter restores into the same release with chapter, and is refused by an older release` (existing rule; test uses a version number).

By hand: run the wizard on a fresh dev install for each of the three answers; on a copy of a lodge add a chapter, hand over one of its offices, close it, reopen it. Check the wizard words with someone who is not a developer (memory note: UX review before the owner sees it).

## 6. PR 4: the chapter's starting offices, `role`, the match button

No migration.

**Handover of the Administrator office (left out of PR 1 on purpose).** A completed handover of that office tells only the lodge's Master (`officeByHead(em, 'lodge')`). With a chapter open it must also tell the chapter's head, once `officeByRole(em, 'chapter', 'head')` can find that office. Today it cannot, so PR 4 adds it, with a test.


4.1 `permissions.ts`: `DEFAULT_OFFICES` becomes `STARTING_SETS: Record<Body, readonly DefaultOffice[]>`; `DefaultOffice` gains `role`. `lodge` keeps the 22 in order, each with `role = key` (the stored `key` becomes the stored role). `chapter` is the 17 of D section 5, in Regulation 48 order, with the seats and starting permissions of that table (First Principal: tasks, `offices.view`, `settings.view`, `transfers.manage`; Scribe E.: tasks, `settings.view`; every other: tasks). Descriptions in our own words, one plain sentence each; do not copy the Regulations. No Membership Officer, no past-principals office, no letters Z, H, J. A test checks the list against D's table by role and seats.

4.2 `offices/roles.ts` (new): the concept table of D section 5, last paragraph (`records`, `money`, `head`, `door`, `welfare`, `mentor`, `assistant-records`, each with a role per body). `officeByRole(em, body, concept)` reads `offices.role`, then for the lodge only, while `role` is null, falls back to the old name (`sameName` against the lodge starting set). The chapter has no name fallback, as D says ("a lookup never uses a name"); the feature says so when it finds nothing. `officeByHead` (1.5) is `officeByRole(em, body, 'head')`. This is the only use of `role` in PR 4; later features (clearance, mailbox, dues) use it.

4.3 `starting-set.ts`: `placeStartingSet(set, offices, renamedFrom, tidy)` takes the body's set and only that body's offices (the ordering list of section 2: the Administrator row only for the lodge, with `start = admin.sortOrder + 1`; for the chapter `start = 1`). `offices/service.ts:271-293` `addDefaultOffices(body)` passes `STARTING_SETS[body]`, writes `role` on each new office (`em.create(Office, {..., body, role: preset.role})`), and its audit entry names the body.

4.4 The match button, `matchOfficeRoles(body, confirm?: string[])` in `offices/service.ts`: `offices.manage` for the body. Without `confirm` it returns a proposal: offices of the body with `role` null whose name matches (`sameName`) one of `STARTING_SETS[body]`, as pairs. With `confirm` (the ids the person saw) it locks the gate and those offices, recomputes, writes only the ones that still match, one entry `office.roles.matched` with the pairs. Offices that match nothing stay unset and are listed as "not matched". UI on `/offices?body=`: a button "Match the roles of offices made earlier" shown only when some office has `role` null and a name match; then a confirm list. The lodge's own renamed offices stay unset (D assumption).

4.5 Handovers use roles (C10): `transfers/service.ts:133`, `choices.ts:39`, `complete.ts:105` call `officeByHead`.

4.6 Handover template: unchanged (C13).

Tests (`tests/offices-defaults.test.mjs` unit, `tests/offices-defaults-database.test.mjs`, new `tests/offices-roles-database.test.mjs`):
- `the chapter set is the 17 offices of Regulation 48 in order, with the seats of the design, and has no Membership Officer`.
- `the lodge set is unchanged: 22 offices, same order, same permissions, now with a role each` (existing test at `offices.test.mjs:80`, extended).
- `adding the chapter's set to an installation that already has a lodge adds 17 offices in the chapter and none in the lodge, and a lodge office with the same name is untouched`.
- `pressing the button twice, or two people at once, adds each office once` (existing pattern at `offices-defaults-database.test.mjs:82`).
- `the chapter's order is not moved by the lodge's moves, and the lodge's is not moved by the chapter's` (tidy per body, C4).
- `the match proposal pairs only same-named offices with no role, applies only what was proposed, and leaves renamed offices unset`.
- `a lookup by role finds nothing for a chapter office with no role and never guesses a name`.
- `a chapter handover asks the First Principal, or the Administrator when nobody holds that office` (C10 follow-up).

By hand: on a dev copy of the lodge, add the chapter, press the match button on an old office that was renamed, add the chapter's set, start and complete a handover of the First Principal's office.

## 7. PR 5: the red, the blended look, the switch, the sign-in page, emails

No migration. Design source: the mockup `docs/research/craft-and-royal-arch-mockup/index.html`; colours from D's "The look".

**The lodge's name in emails to chapter officers (left out of PR 1 on purpose).** `lodgeNameForMail()` still gives the lodge's name (or the shared one). PR 5 gives mail to a chapter's officers the chapter's name through `bodyName(body)`.


5.1 Tokens in `app/_ui/ui.css`: three sets, `--c-*` (blue `#13325E`), `--r-*` (red `#AF2D24`), `--m-*` (blended), selected by `html[data-who="lodge"|"chapter"|"both"]`; light and dark already come from `@media (prefers-color-scheme: dark)` at `ui.css:12`, so no `data-mode` attribute is added, and the reduced-transparency and contrast rules at `ui.css:162` keep applying. A lodge-only installation never defines or serves the red: the CSS selector for `chapter` and `both` is present, but nothing sets the attribute unless the chapter is open. Errors and "Overdue" become amber with an icon and a word when `who` is not `lodge` (D: "where the chapter can be on screen"). Gold line `#A89968` for `data-join="line"`, a soft edge gradient for `soft`. Check the existing glass and floor rules still apply.

5.2 Root layout `app/layout.tsx`: reads `shellView()` through a safe wrapper `htmlAttributes()` that never throws (C12). It writes `data-who`, `data-join`, and `data-scope` from the cookie. No script, no flash. Warning: this makes the layout dynamic for every page including `/maintenance`; keep the wrapper free of database access when the page is `/maintenance` or `/setup` (it falls back to blue). The `/sign-in` page uses `openBodies()` only, never the typed address or a cookie (D section 8).

5.3 Narrow-screen switch (Lodge, Both, Chapter), shown only to a person who belongs to both: a small form in `app/_ui/Shell.tsx` posting to a route handler `app/api/scope/route.ts` that sets a plain cookie `akrogon_scope` (no secret, `Path=/`, `SameSite=Lax`, validated against the three words) and answers `303` back to a relative path (must start with one `/`, not `//`, and be on the site). A route handler may redirect (the ban is for Server Actions, `.oxlintrc.json`). Add it to the EXCEPTIONS of `tests/guards.test.mjs` with the reason "sets a display preference, reads and changes no record" (the same style as `health`).

5.4 Colour of a record: pages that show a body's record write `data-body` on the content (office, handover, task pages: `app/offices/[id]/page.tsx`, `app/handovers/[id]/page.tsx`, `app/home/page.tsx` rows by office body). The record's body comes from `bodyOfOffice`. A person who belongs to neither body gets the existing not-found page (`app/not-found.tsx`), with no title and no colour hint; this already holds because the service refuses first (PR 1). A person of both on the narrow lodge view who opens a chapter record sees it red, with a body tag.

5.5 Emails: `platform/mail.ts:9` `sendMail(to, subject, text, lodgeName?)` becomes `sendMail(to, subject, text, brand?: { name: string; accent?: string })`; `platform/mail-html.ts:18` writes the accent inline (an email cannot use variables). `platform` must not import `modules` (`.oxlintrc.json`), so callers pass the brand in. Callers: `auth/service.ts:85` (sign-in code: shared name, blended accent), `lodge/mail-test.ts:22` (same), `transfers/invite.ts:132` (the office's body; also lines 88 and 128 `'your lodge'` fallback becomes `'your chapter'` for the chapter and the name comes from `bodyName`), `notices/jobs.ts:23` (the notice's office body, none for a notice with no office), `setup/service.ts:97` (setup test message: unchanged). `lodgeNameForMail` becomes `brandForMail(body?)` in `lodge/identity.ts`.

5.6 Title and heading: `Shell.tsx` uses `view.names`; `<title>` uses the body name of the page, or the shared name (D: pages and emails that speak for both).

Tests:
- `ui-contrast.test.mjs`: `white text on the blue, on the red and on the blend passes 4.5 to 1, amber on each page colour passes, and the gold line on the blue passes 3 to 1` (computed; white on `#AF2D24` is about 6.5, gold on `#13325E` about 4.5, so both pass; amber must be chosen by the same test).
- `tests/ui.test.mjs` (server render; the mockup `docs/research/craft-and-royal-arch-mockup/index.html` is the visual reference and the coder must open it, I did not): `the root layout writes data-who lodge, chapter or both from the person's bodies, and data-join from the installation, with no script` ; `a lodge-only installation's page never contains the red value or data-who chapter` ; `a person of neither body gets the not-found page with no title, no colour and no body name for a record of the other body` ; `the layout does not throw with no database, and falls back to blue`.
- `tests/bodies-sign-in.test.mjs`: `the sign-in page colours depend only on the open bodies, the same for a known and an unknown address and with any cookie`.
- `tests/mail-html.test.mjs`: `a chapter email carries the chapter name and the red inline, a lodge email the lodge name, a sign-in code the shared name and the blended accent; no variable names appear`.
- `tests/guards.test.mjs`: the new route is on the exceptions list and nothing else is added.
- `scope cookie`: `the switch sets a plain cookie only for the three words, redirects only to a path on this site, and changes no record`.

By hand: the mockup beside the real pages in light, dark, reduced transparency, reduced motion and no script, at 320 px and wide; both join styles; a lodge-only site shows no red anywhere (view source). Show the setup question picture to the owner.

## 8. Riskiest step

PR 1, steps 1.1 and 1.3 to 1.4 together. The migration changes a live `offices` key and `lodge_settings` check on a database that MariaDB will not roll back, and the typed guard changes the authorisation path of about 40 call sites and the unions in C2. A mistake is either a locked-out Administrator or a cross-body leak that no one sees while only the lodge exists. Mitigations: five small migrations in the order above; `holdings()` fails closed while the column is missing; the cross-body test runs every exported service; the real-host rehearsal (section 3 by hand) is the gate for PR 2. The second riskiest is 3.5 (close ends seats): it is the only step that ends assignments in bulk, so it follows the locking order of `offices/service.ts:21-27` (gate, offices ascending, then actor rows).

## 9. Order and dependencies

1.1 entities and migrations, 1.2 types and `bodies.ts`, 1.3 guard, 1.4 and 1.5 callers, 1.6 audit, 1.7 fixtures, 1.8 tests, 1.9 shared reader (can be 1.2). Then PR 2, PR 3, PR 4, PR 5. PR 3 needs PR 2's `bodyName` and `saveShared`; PR 4 needs PR 3's `writeStartingSet`; PR 5 needs PR 2's `ShellView.who` and PR 3's `join_style`. The calendar (#89) can start after PR 1 and PR 4 (D section 10); it needs `Body`, the typed guard and `officeByRole`.

## 10. Questions only the owner can answer

1. Who may add or close a chapter? Plan: the Administrator only, with a code from the last 15 minutes, and no new grantable permission. If a lodge's Secretary should be able to, a new installation permission `bodies.manage` is needed (one more entry in `INSTALLATION_PERMISSIONS`).
2. Entries with no body (everything before this change, backups, adding or closing a body): the plan shows them to the lodge's `audit.view` holders and the Administrator, never to a chapter holder. Is that right, or should a chapter's history show installation entries too?
3. On "bring back": offices come back with no seats (as D says). Is it acceptable that the Administrator must seat everyone again by handovers?

Not read: `platform/restore.ts` beyond its header and the call at line 155, `app/_ui/ui.css` beyond the media queries, `modules/transfers/invite.ts` beyond its exported names and lines 88-132, `modules/notices/*`, `app/handovers/*`, `tests/support/*`, `docs/research/craft-and-royal-arch-mockup/index.html`. The coder reads them when the step touches them.

Not checked: no code was run, no database was started, no migration SQL was generated (the SQL in section 3.1 is the intended shape, to be read after generation as the workflow requires), `docs/research/craft-and-royal-arch-mockup/index.html` was not opened, and `app/_ui/ui.css` selectors for light and dark were not read.
