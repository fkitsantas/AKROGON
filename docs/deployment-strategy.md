# Deployment strategy

**Status: planned.** One real cPanel host has been partly tested. The release does run under real Apache with Passenger and under OpenLiteSpeed in local containers; see [pilot/README.md](pilot/README.md). The cPanel pilot below is a gate, not a formality.

Evidence labels: **Docs** (official documentation or upstream source), **Host KB** (a hosting company's own pages), **Local** (run on macOS, Node 26), **Unverified**.

## How a lodge can run Akrogon

The software is free. Each lodge chooses where to run it, on its own domain and under its own accounts. Akrogon.org provides the download and the guides, and nothing else.

| | 1. cPanel hosting | 2. Free: the lodge's own computer | 3. Free: cloud server | 4. Paid server |
|---|---|---|---|---|
| What | CloudLinux "Setup Node.js App" with MariaDB or MySQL | Docker Compose on a spare PC or mini computer, reached through Cloudflare Tunnel | The same Docker Compose package on an Oracle Always Free server | The same package on any VPS |
| Hosting cost | The lodge's hosting plan | None, apart from electricity and the computer | None while the offer lasts | Monthly |
| Suits | Most lodges | A lodge with a technical volunteer | The same, without hardware | A lodge wanting fewer limits |
| Main catch | Hosts vary | The lodge looks after the computer, updates and backups | Oracle may reclaim idle servers | Server administration |
| Intended support | **Supported, first** | **Supported, second** | Guide, after a trial | Same as 2 |

Options 2 to 4 share one package, so there are only two things to build and test. **All are planned; none has been tested.**

**Costs that remain even on a free route:** the domain name, and an email service able to send login codes and summonses. A Google account with an app password can be used within Google's sending limits.

### Findings on free services (7 December 2026)

Free offers change. The guides will say so, carry a "last checked" date, and always include moving to another option by backup and restore.

| Service | Finding | Use |
|---|---|---|
| [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/) | Available on all plans; outbound connections only, so no router changes. The domain must be on Cloudflare. Traffic passes through Cloudflare, so the lodge should treat it as a processor of its data | Option 2 |
| [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Arm servers up to 2 cores and 12 GB in total, 200 GB disk. **Idle servers may be reclaimed** (under 20% CPU, network and, on Arm, memory over 7 days), which a quiet lodge could trigger. Servers may be unavailable in a region | Option 3, with off-site backups essential |
| [Supabase Free](https://supabase.com/docs/guides/platform/free-project-pausing) | Database only; the app still needs a home. 500 MB, **no automatic backups**. Pauses after 7 days of low activity, but a few requests a day normally prevent it, and Akrogon's scheduled tick makes many more | Optional PostgreSQL database for options 1 to 4 |
| [Google Cloud free server](https://docs.cloud.google.com/free/docs/free-cloud-features) | US regions only, 1 GB outbound a month | Not recommended for UK lodge data |
| [Render Free](https://render.com/docs/free) | No permanent disk, email ports blocked, free database deleted after it expires at 30 days | Unsuitable |
| [Cloudflare Workers Free](https://developers.cloudflare.com/workers/platform/limits/) | 10 ms CPU per request | Unsuitable |
| Vercel Hobby | Not settled: the pages read did not cover club use, email or scheduling. Akrogon also needs a permanent disk | Not planned |

With Supabase, use the direct connection or the session pooler (port 5432). Avoid transaction mode (6543), because Akrogon's migration lock needs a session ([docs](https://supabase.com/docs/guides/database/connecting-to-postgres)).

### The Docker package

**Status: Partially implemented**: built and run with the automatic checks on an Arm Mac. The guide for lodges, what was run and what was not are in [docker.md](docker.md); the files are in `docker/`.

Two containers, the app and MariaDB, plus a small scheduler that calls the tick and, for option 2, the tunnel. It runs the same release zip as cPanel, on x86-64 and Arm; having no native binaries makes that simple. The database is never published, and the app only on `127.0.0.1` unless the lodge changes it.

The launcher is used unchanged, so the container has to do what the cPanel loaders do:

- **Listening.** `docker/listen.cjs` is preloaded in place of the loader. When Next asks for port 1 it listens on 3000 and makes `address()` answer as a socket path, so Next keeps `http://127.0.0.1:1` and the redirect protection above holds. The pilot check proves it.
- **Restarting.** `docker/main.cjs` watches `tmp/restart.txt` and starts the launcher again whenever it ends, because the launcher kills itself when it puts a bad update back. Nothing else watches the file.
- **Stopping.** Next finishes running requests, which is where jobs and backups run, before it exits; `main.cjs` forwards the stop and Docker waits two minutes.
- **What survives a new container:** the whole `/akrogon` folder is a volume (`app.js`, `releases/`, `current.txt`, `update.json`, `shared/`). The image only holds the first copy and the operating system. An update from inside the app replaces the program; a new image does not.

## cPanel hosting requirements (proposed)

| Requirement | Value | Why |
|---|---|---|
| Node.js | The newest the host offers of 26, 24 and 22, **22.17 minimum** | MikroORM needs >= 22.17.0. One release, built on 26.14, passed all tests on 26.14, 24.23, 22.23.5 and 22.17.0 (macOS, 7 December 2026). Node 22 reaches end of life on 30 April 2027 |
| Control panel | cPanel with "Setup Node.js App" on CloudLinux 9 or 10, x86-64 | The per-account Node feature. CloudLinux 8 only if it offers a new enough Node; its ceiling needs rechecking |
| Database | MariaDB 10.11+ or MySQL 8.4 | Older versions offered by cPanel are past end of life |
| Memory | 1 GB minimum, 2 GB recommended | CloudLinux's default account limit is 1 GB |
| Processes / entry processes | 100 / 20 minimum | CloudLinux defaults; threads count too |
| Disk | 2 GB free, 20,000 inodes | Two releases, uploads and backups |
| Cron | Every 15 minutes or better | Some hosts enforce 15 |
| Network | HTTPS out; 993 and 465/587 for external mail | Hosts may block these; the installer tests them |
| Domain | Own domain or subdomain with HTTPS | Secure cookies |

**Best effort:** cPanel's own Application Manager. Its documented Node versions stop at 22, chosen server-wide. **Unsupported:** PHP-only plans, CloudLinux 7, and OpenLiteSpeed with the CloudLinux selector, which CloudLinux calls incompatible.

Sources: [CloudLinux components](https://docs.cloudlinux.com/cloudlinuxos/cloudlinux_os_components/), [limits](https://docs.cloudlinux.com/cloudlinuxos/limits/), [Application Manager](https://docs.cpanel.net/cpanel/software/application-manager/), [cPanel database versions](https://docs.cpanel.net/knowledge-base/general-systems-administration/supported-mysql-mariadb-versions/), [Node releases](https://github.com/nodejs/Release), [15-minute cron](https://kb.hosting.com/docs/cron-jobs-reset-to-15-minute-intervals).

## Release artefact

Akrogon is built in CI and shipped as a zip. A lodge never runs `npm install` or `next build`: locally the build's largest process used 533 MB, against about 120–150 MB for a minimal running app. [A host documents the same prebuilt flow](https://kb.hosting.com/docs/how-to-deploy-a-pre-built-next-js-app-in-c-panel).

- Next.js `output: 'standalone'`, with `public` and `.next/static` copied in.
- **No native binaries.** Next pulls in `sharp` even with image optimisation off. `outputFileTracingExcludes` removed it in the spike (37 MB down to 18 MB, no native files). That build still served pages and ran its migrations on MariaDB 11.4, MySQL 8.4 and PostgreSQL 17. The release script fails if any native file or symbolic link is in the zip.
- **No secrets at build time.** A build-time `.env` is copied into standalone output, and `NEXT_PUBLIC_*` values are fixed at build, so neither can hold lodge settings.
- **The build is public, so its keys are public.** Next embeds its Server Action encryption key in the build. Never close over a secret in an action, and do not use Draft Mode.
- A unique `deploymentId`, a SHA-256 checksum and a signature per release.

## Layout on the host

```
~/akrogon/                 outside public_html
  app.js                   stable launcher
  current.txt              active version, e.g. 1.4.0
  releases/1.4.0/          server.js, node_modules, .next, public
  shared/                  config, keys, uploads, backups (survives upgrades)
  tmp/restart.txt          touched to restart
  log/                     required by LiteSpeed, which writes stderr.log here
```

The pointer file worked under LiteSpeed's real loader locally. Keeping `node_modules` inside the release should avoid the selector's own `node_modules` handling (unverified).

### The launcher is a security control

Both hosting loaders replace `listen()` with a private socket, while Next still believes it owns `HOSTNAME:PORT`. Locally, under LiteSpeed's loader, `redirect()` in a Server Action made Next fetch that address **with the user's session cookie**, and a dummy server on the port received it. On a shared machine another customer could hold that port.

1. On cPanel, `app.js` sets `PORT=1` and `HOSTNAME=127.0.0.1` before loading `server.js`. The fetch is then refused and Next falls back to a normal redirect. This mitigation was tested for that path only.
2. `redirect()` inside Server Actions is banned by lint. Actions return a result and the client navigates.
3. A regression test covers it, and the pilot repeats it on a real host.

### Other effects of the loaders

- The app is stopped when idle and may run as more than one process. Nothing important lives in memory, and schedulers and migrations never run at startup.
- The client address always appears as 127.0.0.1. Rate limits must work without a trusted IP; a forwarded header is trusted only after setup confirms which one the host sets.
- `after()` work is not guaranteed to finish, although it survived restarts in the local containers. Work that must happen goes in the `jobs` table.
- Passenger loads CommonJS only; `app.js` and the generated `server.js` are CommonJS.

## Scheduled work

cPanel cron calls `POST /api/internal/tick` with a secret header read from a `0600` file. This needs no Node path and wakes a sleeping app. Each tick has a budget of about 20 seconds and takes jobs under a lease, so overlaps are harmless. Design for 15-minute precision; login codes are sent immediately. See [architecture.md](architecture.md#background-work).

## Installation

1. Create the domain, HTTPS certificate, empty database and database user in cPanel. **This is the one database step done outside Akrogon.**
2. Upload and extract the zip with File Manager.
3. Create the Node.js app with `app.js` as its startup file.
4. Open the site. It starts in setup mode and asks for a **setup code** that Akrogon wrote to `shared/`, readable in File Manager. Without it, a stranger could claim a fresh installation.
5. The wizard checks the Node version, writable folders, disk, database version and permissions, outbound mail ports and HTTPS. Each failure says what to change.
6. It saves the configuration, creates the tables, tests email by sending the Administrator's first code, then collects lodge details.
7. It shows the exact cron line and confirms when the first tick arrives.

Database credentials are entered once over HTTPS, written to `shared/` with mode `0600`, and never sent back to a browser.

**Locked out because email is broken?** Creating `shared/recover` in File Manager makes Akrogon write a short-lived sign-in code for an Administrator to that folder. Control of the hosting account is already full control, so this adds no new power. It is audited.

## Upgrades

**The pilot already updates itself**, at the owner's request: check, download, signature, switch and return to the previous version are described in [releases/README.md](releases/README.md). The full Phase 1 sequence below adds maintenance mode, the backup and the migrations.

1. The Administrator opens **Updates** and presses **Update now**. Akrogon downloads the release itself. Uploading the zip by hand stays possible for hosts that block outgoing connections.
2. The running version verifies the signature, checks disk space, enters maintenance mode and takes a backup.
3. It writes a one-time update token to `shared/`, changes `current.txt` and touches `restart.txt`.
4. The new version sees pending migrations and shows only the update screen. The token, not a database login, authorises it, because the old schema may not suit the new code.
5. It takes the migration lock, applies migrations, checks health and leaves maintenance mode.

Rollback to the previous release is a pointer change, and is safe only while migrations are additive. A failed migration on MariaDB or MySQL is recovered by restoring the backup; see [database-strategy.md](database-strategy.md#failed-migrations). Two releases are kept.

## Backup and recovery

cPanel users can create a full backup but [cannot restore one themselves](https://docs.cpanel.net/cpanel/files/backup-wizard/), so Akrogon has its own.

**Status.** Making and downloading a database backup (the `/backups` page, [#36](https://github.com/fkitsantas/AKROGON/issues/36)) is *Tested* on every supported database version. The restore engine (`src/platform/restore.ts`, [#47](https://github.com/fkitsantas/AKROGON/issues/47)) is *Implemented* and passes its tests on MariaDB 10.11 and 11.4, MySQL 8.4 and PostgreSQL 17 (CI also runs MariaDB 11.8); no page, maintenance mode or button uses it yet, so **no person can restore yet**. *Planned*: restore pages and the guided restore after a failed migration, uploaded files, scheduled backups.

- **Contents:** every table as newline-delimited JSON, uploaded files, and a manifest with version and checksums. It needs no `mysqldump`.
- **File:** `shared/backups/akrogon-<UTC time>-<version>.ndjson.gz`, folder 0700, file 0600. Gzip of: a header line (`format` 1, version, database family `mysql` or `postgres`, applied migrations, time); for each table a line with its name and columns (name and database type), then one line per row; a trailer with row counts and the sha256 of every line before it. A file without a valid trailer is not a backup. The checksum finds damage, not deliberate changes: whoever can change the file can change the checksum. The checker (`src/platform/verify-backup.ts`) refuses lines over 16 MB (the most a restore sends to the server in one piece), so a damaged or uploaded file cannot exhaust memory.
- **Values:** each is read as text by the database, so nothing becomes a rounded number or a local time. Binary is lower-case hex, SQL null is JSON null, times are UTC, MySQL and MariaDB `float` is read as a double (its own text keeps about 6 digits), and PostgreSQL's date, interval and float text is pinned for the snapshot. A restore converts the text back using the column types of the schema it has rebuilt, not the ones in the file. The tables are the ORM's, once each, with many-to-many pivot tables; the columns and types are read from the database. A test compares them with the migration snapshots, so a new table cannot be forgotten.
- **Consistency:** the lock is taken first, on its own connection, then a repeatable-read, read-only transaction opens on a second one, so the snapshot cannot predate a migration that has just finished. If the lock's connection is lost, the backup fails. Rows are read in primary-key pages of 500, so a table with very large values needs another look. Tables need a primary key that is not binary and has no backslash in its string values.
- **Safety:** written under a temporary name, synced, read back and checked, then renamed. Nothing but earlier backups is left after a failure. The newest three are kept; older ones go only after the new one is checked. The whole backup, checking included, stops after 25 seconds, and is refused when free space is short. It is checked once, when made; the list shows only date, version and size. A download opens the file without following links.
- **Keys are exported separately.** A backup without its key restores everything except saved mailbox passwords, which are re-entered.
- **Off-site:** download first; S3-compatible storage later.
- **Restore (the engine):** `restoreBackup(file)` puts a checked file into the database and replaces what Akrogon has there; its caller provides maintenance mode and pins the file.
  - *Before anything is deleted* (errors have `changed: false`; from the first drop on, `changed: true`) it reads the whole file, outside the lock, and refuses it unless the hash, structure and counts hold, the database family is this server's (`mysql` covers MariaDB and MySQL, so a backup moves between them; `mysql` and `postgres` are never mixed, `CROSS_FAMILY`), the migrations are this release's first ones in order (a newer backup is `NEWER_BACKUP`), and every table and column is one this release knows (`UNKNOWN_SCHEMA`). No name from the file reaches SQL unless this release's models know it; values go in as parameters. The file is read line by line, in batches of at most 500 rows or 4 MB, so a huge or hostile file cannot use much memory.
  - *Then, under the migration lock:* it drops only the tables named by the models (never another program's table in the same database), builds the schema of the backup's migrations with this release's own migrations (so a backup of an older release restores that release's schema, and the caller runs the remaining migrations afterwards), checks the result against the file (`SCHEMA_MISMATCH`), and loads all rows in ONE transaction, so after a failure the tables are empty and never half full. Whatever a failed migration left (extra columns, a missing index, a dropped table) is gone, because the schema is rebuilt, not repaired.
  - *Interrupted* at any point (SIGKILL after the drop, during the load, after the load: all tested), running it again with the same file gives the same result. Until it has finished the site must stay in maintenance.
  - *Condition:* run it from the newest release that has touched the database (after a failed update, the NEW release, before the pointer goes back). It drops only the tables its own models name, so an older release would leave a newer release's tables behind and the next update would fail with "table exists". A database whose migrations table names a migration this release lacks is refused (`NEWER_DATABASE`, nothing changed); a failed migration that never wrote its record cannot be seen.
  - *Server limits:* `max_allowed_packet` is read before the first drop. Batches stay below it, counting UTF-8 bytes and escaped characters, and a row that could not be sent at all is `ROW_TOO_LARGE` (nothing changed), already in the first reading, which never holds the file in memory. A backup does not yet warn, when it is made, that this server could not restore it; that would need the dump to measure each row the same way and a way to return a warning from `createBackup`. If another connection holds a table, the drop gives up after `lockWaitSeconds` (default 30) with `LOCKED`, and nothing was dropped (`changed: false`). The lock is proved held after the drop, the rebuild, every batch and before the commit.
  - *The same file twice:* the check and the load each read the file, and their sha256 must be equal. Column order in the file is free (an upgraded database has new columns last); only the set of names must match.
  - *Jobs* that were `queued` or `running` in the file come back `uncertain` with error `RESTORED`, in the same transaction as the data.
  - It reports progress through `onProgress` (`checked`, `dropping`, `dropped`, `rebuilt`, `loading`, `loaded`). `loaded` is sent just after the commit; the returned promise settles after the lock is released.
  - Limits: no foreign key exists yet; the first one needs the load order (parents first, with a test that fails until then). **Open:** the first migration that drops or renames a table or column makes a restore of an older backup refuse it (`UNKNOWN_SCHEMA`, before anything is deleted), because the names are checked against this release's models. That migration must also teach the check the retired names, and add a dropped table to `RETIRED_TABLES` in `src/platform/db/restore.ts`, or a restore leaves that table behind. `deadline` bounds the check only: after the drop a time limit would only leave the database empty. A migration that is still running on the server when a restore starts makes the drop wait for it.

## Email limits

Hosts cap sending; one publishes 50 an hour on its smaller plans. The default is 40 an hour, configurable, with some held back for login codes. Some hosts block external SMTP entirely, so the installer tests it.

## cPanel pilot (gate before Phase 1)

Run a skeleton app on **one LiteSpeed host and one Apache/Passenger host** and record: start and `restart.txt`; wake after idle; memory and process count; streaming; forwarded headers; the Server Action redirect leak; loss of `after()` work; behaviour of `node_modules`; cron; IMAP and SMTP ports; migrations; upgrade and rollback.

If Passenger fails, support only LiteSpeed hosts. If both fail, stop and revisit the framework before building features.
