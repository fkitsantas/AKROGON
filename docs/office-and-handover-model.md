# Offices and handover

**Status: planned for Phase 2, apart from the smallest part that Phase 1 needs, which is *Implemented* ([#56](https://github.com/fkitsantas/AKROGON/issues/56)).** This is the core of Akrogon: an office outlives the person holding it.

**Built in Phase 1:** the tables `offices` (id, name, created_at) and `office_assignments` (office, user, started_at, ended_at, active_marker), the one-active-holder unique key on (office, active_marker) and the check constraint below, and one office, the Administrator, whose id is fixed in code and is created by the first Administrator's action (never by a migration, because a restore rebuilds the tables with the migrations and then loads the rows). Its permissions are in code, so there is no `office_permissions` table yet, and no seats, capacity, deputies, archiving or transfers. The columns are plain uuids with indexes and no database foreign keys. Everything else on this page is Phase 2.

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
