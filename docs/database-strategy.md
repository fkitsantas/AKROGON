# Database strategy

**Status: partially implemented.** Entities, generated migrations and the migration lock exist and are used by the pilot and the Phase 1 foundation. The wider evidence is from a throwaway spike.

## Requirement

The project owner wants an Entity Framework style workflow: models in code, migrations generated from them, everything applied by the app. MariaDB/MySQL comes first and PostgreSQL is the alternative. One prebuilt release must serve both, chosen at install time.

## Decision: MikroORM 7

| Option | Models generate migrations | One model set for both databases | Native binary | Verdict |
|---|---|---|---|---|
| **MikroORM 7.2.13** (MIT) | Yes | Yes, tested | No | **Chosen** |
| Kysely 0.29.9 (MIT) | No, hand-written | Yes, tested | No | First pick until the Entity Framework requirement. MikroORM uses it internally |
| Prisma 7.10 (Apache-2.0) | Yes | No, one provider per schema | 24 MB migration engine | Rejected |
| Drizzle 0.45 (Apache-2.0) | Yes | No, separate tables per database | No | Rejected |
| TypeORM 1.1 (MIT) | Yes | Not researched | No | Not pursued once MikroORM passed |

Sources: [Prisma data sources](https://docs.prisma.io/docs/orm/prisma-schema/overview/data-sources), [Drizzle schemas](https://orm.drizzle.team/docs/sql-schema-declaration), [MikroORM migrations](https://mikro-orm.io/docs/migrations), [defineEntity](https://mikro-orm.io/docs/define-entity).

### How it maps to Entity Framework

| Entity Framework | Akrogon |
|---|---|
| Entity classes and Fluent API | `defineEntity` with a class; no decorators or reflection |
| `DbContext`, change tracking, `SaveChanges` | `EntityManager`, unit of work, `flush()`; one fork per request |
| `Add-Migration Name` | `migrator.create()`, wrapped in a project command |
| Model snapshot | Snapshot JSON committed with the migrations |
| `Update-Database` | Setup wizard and update screen, using `migrator.up()` |
| One migration set per provider | The same: one for MySQL/MariaDB, one for PostgreSQL |

## Compatibility matrix (spike evidence)

7 December 2026, Node 26, Docker on Apple silicon, MikroORM 7.2.13. Each server ran 14 checks on five fresh databases: 350 passes, no failures. Scripts and output are in [research/database-spike](research/database-spike/).

| Check | MariaDB 10.11.20 | MariaDB 11.4.13 | MariaDB 11.8.10 | MySQL 8.4.11 | PostgreSQL 17.11 |
|---|---|---|---|---|---|
| Generated first migration applies | Pass | Pass | Pass | Pass | Pass |
| Generated change applies, data kept | Pass | Pass | Pass | Pass | Pass |
| Models match the database afterwards | Pass | Pass | Pass | Pass | Pass |
| Two transfers at once, one succeeds | Pass | Pass | Pass | Pass | Pass |
| Second active holder rejected | Pass | Pass | Pass | Pass | Pass |
| Two runners, 50 jobs, none claimed twice | Pass | Pass | Pass | Pass | Pass |
| Dates, bigint, boolean, JSON, email uniqueness | Pass | Pass | Pass | Pass | Pass |
| Failed migration leaves nothing behind | **No** | **No** | **No** | **No** | Yes |

One Next.js standalone build, with native files excluded, also ran its bundled migrations on MariaDB 11.4, MySQL 8.4 and PostgreSQL 17. A strict type check of an equivalent model (`typecheck.ts` in the spike folder) accepted the entities and rejected a wrong property type and an unknown filter field.

**Not tested:** Supabase or any pooler, a shared host, Node 22 and 24, column renames, deadlock retry and large tables. Recovery of crashed jobs is tested with the real `jobs` table (see [architecture.md](architecture.md#background-work)). PostgreSQL is not called supported until the real migrations and critical workflows pass in CI.

## Migration workflow

**Developer**

1. Change the entity.
2. Generate. Both sets are produced from the same models, the MySQL/MariaDB set always with the `mysql` driver. After the first migration this compares against the snapshot and needs no database.
3. **Read the generated SQL.** A rename may come out as drop and add, which destroys data. This is a review rule, as it is in Entity Framework.
4. Commit the entity, both migrations and both snapshots together.

**CI** applies every migration to every supported server, upgrades a populated database from the previous release, fails if models and database differ, and fails if models changed without a migration.

**Lodge:** migrations are statically imported into the release (`migrationsList`) and run by the wizard or the update screen. They never run at startup, and nobody uses phpMyAdmin.

### Migration lock

MikroORM's migrator takes no lock. Akrogon takes its own on a separate connection: `GET_LOCK` on MySQL/MariaDB and a transaction-scoped advisory lock on PostgreSQL, so a failed transaction cannot leave it held (`exclusive()` in `src/platform/db.ts`, used by `migrate()`). A backup takes the same lock, so the two never overlap. The lock name includes the database, because other lodges may share a MySQL server. `tests/database.test.mjs` holds the lock from outside and runs two updates at once; it passed on MariaDB 11.4, MySQL 8.4 and PostgreSQL 17.

### Failed migrations

MariaDB and MySQL commit each schema statement as it runs, so a failed migration can be left half-applied, and generated migrations usually contain several statements. They are **not** assumed safe to re-run.

1. Every upgrade takes a verified backup first, in the same attempt (`src/platform/migration.ts` refuses otherwise). *Implemented*.
2. Migrations are kept small, and data changes are separate from schema changes.
3. A failure in the run that applied it rolls back by itself (owner's decision, [#171](https://github.com/fkitsantas/AKROGON/issues/171)): the pinned backup is restored by the restore engine, the previous release returns and the site opens (`rollBack`, *Implemented*, tested on MariaDB 10.11 and PostgreSQL 17). On PostgreSQL each migration is also its own transaction, so a failing one leaves nothing half done; the backup still restores those before it. A failure that cannot be rolled back (a first installation, a stopped process, a rollback that fails) keeps the site in maintenance mode, names the failed migration and offers the backup. The migrations run one at a time and the maintenance file names the current one. A migration that was started and not finished is never run again, by anything, even if the process was killed (*Implemented*, tested on every supported version). The page restores the pinned backup and returns to the previous release, or, for a first installation, removes Akrogon's own tables (*Tested*, not yet on a real host; see [deployment-strategy.md](deployment-strategy.md#upgrades)).
4. Destructive changes wait one release: add, move the data, remove later.

### Tables of the sign-in step, and no foreign keys

`users`, `sign_in_challenges`, `sessions`, `sign_in_gate`, `offices` and `office_assignments` ([#56](https://github.com/fkitsantas/AKROGON/issues/56)). Their columns that name another table are plain uuid columns with an index, and there are **no database foreign keys**: a restore (`src/platform/db/restore.ts`) loads the tables in one transaction with no load order, and a foreign key would need one (parents first, or `foreign_key_checks = 0`). The application keeps the links right. When foreign keys are added, change the loader and its test first. A restore also deletes every row of `sessions` and `sign_in_challenges`, after the row counts of the backup are checked. `sign_in_gate` holds one row, made when first needed, that every request for a code updates first, so that the hourly limits are counted one request at a time. `offices` holds its one row (the Administrator, a fixed id) from the first Administrator's action, never from a migration.

### Tables of the bodies step

A lodge and a chapter are two bodies in one installation ([#93](https://github.com/fkitsantas/AKROGON/issues/93); rules in [research/craft-and-royal-arch-design.md](research/craft-and-royal-arch-design.md)). One migration adds, and drops the old key and check last:

- `offices.body` (`lodge` or `chapter`, default `lodge`) and `offices.role`; the name is unique within a body (`offices_body_name_unique` replaces `offices_name_unique`). The Administrator office is the installation's and belongs to neither body: it is known by its fixed id.
- `transfer_groups.body`: an Installation is of one body.
- `audit_entries.body`, empty for what concerns the whole installation (backups, updates, the Administrator). Empty entries are shown to the lodge, never to the chapter.
- `lodge_settings` holds one row per body (`slot` 1 the lodge, 2 the chapter); `closed_at` marks a closed body, which gives no right of any kind. Currency, date format, language and time zone are not there: a later migration (`_shared_settings`) dropped them, because they are the installation's and must not be stored twice.
- `installation_settings` gains `version`, `shared_name`, `join_style` and the four shared values (`timezone`, `currency`, `date_format`, `language`), saved once for both bodies, by their own form with their own `version` (0: not saved by that form yet). A field that is empty there is read from the defaults.

New columns are last in each entity, in the order the migration adds them, because a test compares the live column order with the model's. Until the migration is applied the permission checks and the history work without the new columns, so that the update screens can be reached.

### Tables of the Master Elect step

One migration per database family, `elect_tables` ([#90](https://github.com/fkitsantas/AKROGON/issues/90), *Implemented*, not *Tested*):

- `installation_plans` (one per Installation; `open_marker` is 1 while the plan is open, so a body has one open plan and any number of old ones), `installation_chairs` (the elected chairs), `installation_items` (one row per office seat) and `installation_mails` (one row per email to an address: its kind, address, revision and send number). Plain uuid columns, no foreign keys, as above. All four are in the backup, and the restore test lists them.
- `offices.head_marker`, with a unique key over `body`, `role` and the marker: a body has one head office (`master` or `first-principal`).
- `office_transfers.route` (`invitation` or `installation`) and the new status `arranged`. The check on the open marker is replaced, and the old check is dropped last: MariaDB and MySQL do not undo a failed migration, so a stop leaves the old rule in force, and no row has the new status yet.
- The lock order is written in `src/modules/transfers/service.ts` and summarised in [office-and-handover-model.md](office-and-handover-model.md#the-master-elect-and-the-installation).

## Portability rules

1. Ids are UUIDs generated in the app.
2. Money is an integer in minor units, stored as `bigint` and handled as `BigInt`.
3. Times are stored in UTC with milliseconds. The lodge timezone applies only to display and scheduling.
4. Emails are trimmed, normalised and lower-cased before storage. MySQL/MariaDB tables use `utf8mb4` with `utf8mb4_bin`, not the host's default collation.
5. "Only one active" rules use a unique key over a nullable marker, because MySQL and MariaDB lack partial indexes.
6. Check constraints state `is not null` explicitly, because an unknown result passes.
7. Jobs are claimed with a conditional update that names the state last read, and the runner that changes one row owns the job. Finishing is conditional on the lease token. Enqueueing is "insert, or do nothing if the key exists" (`on conflict do nothing`, or `on duplicate key update id = id`), then a locking read, so it works from an older snapshot.
8. Transactions use `READ COMMITTED` and lock the parent row first. The installer checks the binary log format on MySQL-family servers, since this level needs row or mixed logging.
9. Where order matters, flush between steps. Do not rely on the unit of work to order an update before an insert.
10. Raw SQL lives only in `src/platform/db` and has a test on every supported server.
11. Each process uses at most 6 connections, because shared hosts cap them. Next loads the data layer twice (pages and actions, then route handlers), and each copy has its own ORM and a pool of 3. Never share an ORM or entity instances between them.
