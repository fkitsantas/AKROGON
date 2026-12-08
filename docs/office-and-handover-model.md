# Offices and handover

**Status: Phase 2 is under way: the offices part is *Implemented* (below), transfers, invitations and tasks are planned. The smallest part that Phase 1 needed is *Implemented* ([#56](https://github.com/fkitsantas/AKROGON/issues/56)).** This is the core of Akrogon: an office outlives the person holding it.

**Built in Phase 1:** the tables `offices` (id, name, created_at) and `office_assignments` (office, user, started_at, ended_at, active_marker), the one-active-holder unique key on (office, active_marker) and the check constraint below, and one office, the Administrator, whose id is fixed in code and is created by the first Administrator's action (never by a migration, because a restore rebuilds the tables with the migrations and then loads the rows). Its permissions were in code, with no seats, capacity, deputies, archiving or transfers (Phase 2 adds them, below). The columns are plain uuids with indexes and no database foreign keys. Everything else on this page is Phase 2.

**Built in Phase 2, part 1 ([#63](https://github.com/fkitsantas/AKROGON/issues/63)): *Implemented*, not *Tested* (the tests are written and have not been run on any server yet).**

- **Tables.** One migration (`_offices`) adds the columns of `offices` (description, responsibilities, seats, sort order, `archived_at`) and `office_assignments` (capacity `holder` or `deputy`, seat, `transfer_id`), and the tables `office_permissions`, `office_transfers`, `transfer_groups`, `transfer_approvals`, `handover_items`, `office_tasks`, `notices` and `invitations`, and `subject_office_id` on `audit_entries` (the office an entry is about). Transfers, groups, approvals, handover items, tasks, notices and invitations have **tables only, no services yet**. The unique key is now per seat (office, capacity, seat, `active_marker`) and the check says `is not null` out loud (the Phase 1 check let an active row with no marker through). `office_transfers` has an `open_marker` with its own key and check, so one seat has at most one open handover. The migration inserts and rewrites no rows: new columns have database defaults, so the Administrator's rows are a holder in seat 1. The old key and check are dropped last, so a failure part-way leaves old and new both in place.
- **Services** (`src/modules/offices/service.ts`): create, edit, reorder and archive an office; set the permissions of the holder and of deputies; the number of seats; assign a person by email to a seat as holder or deputy; end an assignment (the row stays, as history). Each checks its permission (`offices.manage`, or `offices.view` to read) itself, refuses the pilot secret, and writes its audit entry in the same transaction. Permissions come only from active assignments (`holdings()` in `guard.ts`), read for every request.
- **Rules.** The Administrator office has its fixed id, cannot be renamed or archived, always has every permission for its holder (a floor in code, so an empty permission table locks nobody out), and its last holder cannot be ended. A person can assign someone to a seat, end an assignment, or add or take away a permission only if they hold every permission concerned themselves. Seats cannot be reduced below the highest active seat. An office with an active holder is not archived. Every change locks the office row first and decides after it; of two people doing the same thing at once, one wins and the other is told that someone else changed it. Deputies have the same number of seats as holders (provisional).
- **Offered permissions.** Only those that a module enforces today: the seven of Phase 1, and `offices.view` and `offices.manage`. The permissions of the table in [authentication-and-permissions.md](authentication-and-permissions.md) that no module enforces yet are *planned* and are not shown in the interface (`PLANNED_PERMISSIONS` in `permissions.ts`).
- **The starting set** ([#85](https://github.com/fkitsantas/AKROGON/issues/85), *Tested* on MariaDB, MySQL and PostgreSQL by GitHub's run, not yet on a real host) is the officers of a Craft lodge under the United Grand Lodge of England, in the order of Rule 104(d) and (g): Worshipful Master, Senior Warden, Junior Warden, Immediate Past Master, Chaplain, Treasurer, Secretary, Director of Ceremonies, Almoner, Charity Steward, Membership Officer, Mentor, Senior Deacon, Junior Deacon, Assistant Director of Ceremonies, Organist, Assistant Secretary, Inner Guard, Steward (4 seats; the others have 1) and Tyler, then Royal Arch Representative and Lodge Preceptor, which the rule does not name. It is `DEFAULT_OFFICES` in `permissions.ts`: a description in our own words, a stable `key` in code (not stored: no column), and the least permissions that are useful. Every holder has `tasks.manage`; the Master also has `offices.view`, `settings.view` and `transfers.manage`, the Secretary `settings.view`; nobody else has more.
  - **When.** The first Administrator's action adds it straight after the person is made Administrator, by the same service as the button (`addDefaultOffices()`), in a transaction of its own with a history entry. If that fails, the person is still the Administrator and the button does the rest. It is never a migration.
  - **The button on `/offices`** adds only what is missing, by name ignoring case, and says how many it added. Two at once, or pressing again, add each office once (the Administrator office's row is the lock). An office that exists, even archived, is not made again, and neither is one that the history shows was renamed away from a name of the set.
  - **Order.** While no office has ever been moved by hand (no `office.moved` entry), the offices of the set are put in the order above, the Administrator first and offices the lodge made itself after them; this renumbers the old five. Once somebody has moved one, nothing is renumbered and the new ones go to the end.
  - **What cannot be known.** An office the lodge made under another name for the same job ("Stewards", "DC") is not recognised, so the set adds its own. A rename or a move missing from the history (an older backup restored, rows changed in the database by hand) is not seen. An old office is not told apart from a new one by who made it.
- **Screens:** `/offices` and `/offices/[id]`. Plain forms that work without JavaScript.
- **Restore and invitations.** A restore makes every unused invitation expire in the same transaction as the data (the rows stay), so a link used or cancelled after the backup was made cannot work again.

## Principles

1. Records belong to an **office** or to the lodge, never to a person.
2. Every action records the **person** who did it and the **office** they acted in. Neither changes later.
3. Access follows from an active assignment and ends with it.

## Data model

| Table | Purpose | Key fields |
|---|---|---|
| `offices` | The persistent entity | name, description, responsibilities, seats, sort order, settings, archived_at |
| `office_permissions` | What it grants | office, permission, applies to holder / deputy |
| `office_assignments` | Who held it and when | office, user, capacity, seat, started_at, ended_at, active_marker, transfer |
| `office_transfers` | One handover | office, outgoing assignment, incoming email, incoming user, status, policy snapshot, effective_at |
| `transfer_approvals` | Decisions | transfer, required office, decided by, decision, at |
| `handover_items` | Checklist | transfer, title, required, completed by, at, note |
| `office_tasks` | Work owned by the office | office, title, notes, due, status, created by |
| `audit_entries` | History | actor, name at the time, acting office, action, record, details, at |

Offices are archived, not deleted, once they have history. Jurisdiction presets only supply starting names.

### One active holder per seat

Some offices have several holders, such as Stewards, so each has a number of seats.

- `active_marker` is `1` while active and `NULL` once ended.
- A unique key covers office, capacity (holder or deputy), seat and `active_marker`. Every supported database allows repeated `NULL`s, so history is unlimited but only one row per seat can be active.
- A check constraint requires either (`ended_at` is null, and `active_marker` is not null and equals 1) or (`ended_at` is not null and `active_marker` is null).

The spike tested the simpler one-seat version with a nullable unique key. This composite form, with its check constraint, must pass on every supported server in Phase 2.

## Transfer workflow

```
draft ─► awaiting approval ─► invited ─► accepted ─► completed
              │                  │           │
           rejected        declined/expired  │
              └──────── cancelled ◄──────────┘
```

Approvals can come before the invitation or after acceptance; lodge policy decides.

**Planned for an Installation** (owner's decisions of 8 December 2026, [#90](https://github.com/fkitsantas/AKROGON/issues/90)): the Master Elect arranges the officers after asking them in person. They are told by email and do not accept in Akrogon, and everything takes effect on the date of the Installation meeting. The steps below are what the engine does today, and stay for handovers during the year.

1. An authorised user starts the transfer and enters the new holder's email.
2. The policy is copied onto the transfer, so later setting changes do not affect one in progress.
3. Required approvals are collected from the current holder, the Master, the Administrator or another named office.
4. The new holder is invited, signs in with that address and accepts.
5. The transfer completes immediately, or on its **effective date**. Installation night moves many offices at once, so several transfers can be grouped.

**Until completion the current holder keeps access and the new holder has none.**

### Completion is one transaction

1. Lock the office row.
2. Check that the transfer is still ready and the outgoing assignment is still the active one. If not, stop: someone else got there first.
3. End the outgoing assignment and flush.
4. Create the new assignment.
5. End the outgoing holder's sessions and rotate the new holder's.
6. Mark the transfer completed and write the audit entries.
7. Queue notifications.

If any step fails, none happens. A grouped Installation is one transaction over all its offices, locked in id order to avoid deadlocks.

### Special cases

| Case | Behaviour |
|---|---|
| Vacant office | Same flow without an outgoing holder |
| Holder has died or cannot act | Their approval can be replaced by the Master's or Administrator's, with a recorded reason |
| Urgent removal | An authorised user ends the assignment at once; the office becomes vacant |
| Person holds several offices | Only the transferred office's access ends |
| Last Administrator | Cannot be ended without a successor in the same transaction |
| Same person re-appointed | A new assignment for the new year, with no loss of access |
| Scheduled transfer and late cron | May complete up to one cron interval late; "Complete now" is always available |

## After the transfer

The former holder remains a registered user and keeps access from any other office or membership. The office keeps its tasks, documents, templates, correspondence and settings. Old entries still show who did them.

## Handover checklist

Generated from a template per office, for example for the Secretary: open tasks reviewed, pending certificates noted, **mailbox password changed and tested**, devices removed, paper records passed on. Required items are tracked and do not delay the transfer of access, because leaving access with the wrong person is worse than an unfinished list.

## Workspace

Each office has a page showing its tasks, records, mailbox and handover history, built from its enabled modules. Phase 2 ships tasks and history, which is enough to prove that records survive a transfer.

## Known limits of the engine

- The Worshipful Master is found by the name of the office. A lodge that renames it gets the Administrator's approval instead (tested), which is safe but not what the lodge asked for. A marker on the office would be better; it is an open decision.
- Replacing the holder's approval is only for an active holder of the Administrator office. One person never gives a replacement and another approval of the same handover; if that is all that is left, the handover is cancelled and an Administrator changes the seat directly in the offices screen (the history records that).
- Completion has no check of the maintenance state of its own: maintenance closes the site and stops the tick, and an open completion either commits whole before a restore drops the tables or fails whole.
- Ticking an item of the checklist needs a session but not a sign-in from the last 15 minutes, because it moves no access.
- A person with `transfers.manage` sees the present holders of every office on the form that starts a handover, because choosing one needs it.
- A draft handover exists only for people who manage handovers: the holder, the approvers and the office's other people see it once it is sent. A planned day that has passed in the lodge's time zone is refused by the engine.
- The number of sends and the state of the mail of an invitation are shown to people who manage handovers; the others are told only that and when the new holder was invited.
