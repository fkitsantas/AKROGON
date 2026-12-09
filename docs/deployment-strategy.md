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

1. Create the domain, HTTPS certificate, empty database and database user in cPanel. **This is the one database step done outside Akrogon.** Give Akrogon a database of its own: it refuses to set itself up where another program already has a table with a name it needs.
2. Upload and extract the zip with File Manager.
3. Create the Node.js app with `app.js` as its startup file.
4. Open the site. Its first page leads to `/setup`. A copy with no `shared/config.json` and no `shared/keys.json`, and a `shared/` folder that holds only what a fresh release ships (`config.example.json`), the setup code and its temporary copies, and dot files left by a hosting panel or macOS, is in **setup mode**. A `shared/` that is missing or empty (the launcher makes one), or holds backups, update or maintenance files, recover files or anything else, is not a new installation: that stays a 500, so the launcher still goes back from an update that lost its folder: it answers only `/setup`, `/api/health` and static files, and everything else is a 404 (`/` too, so say `/setup` in any instruction). The first request makes a **setup code** in `shared/setup-code.txt` (128 random bits, `0600`, never shown or logged), which a person reads in File Manager and pastes in. Without it a stranger could claim a fresh installation. The code gives a cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/setup`, two hours) that opens only the setup screens' own actions and becoming the first Administrator. It never passes the permission guard, so it opens no backup, setting, update or history. A copy whose `config.json` is damaged, or that has keys but no `config.json`, is not setup mode: it fails as before, and nothing is set up over it.
5. **Step 1, system checks:** Node version (22.17 or newer), that the shared folder and the program's folder can be written, HTTPS as the visitor sees it (`x-forwarded-proto`, or localhost), and free disk space. Each failure says what to do in cPanel. Nothing here contacts another server. The database version is checked in step 3.
6. **Step 2, the web address:** the person confirms the address in the browser's address bar. It must equal this request's own `Host`, and must not be `localhost`, a number or have a port when a proxy stands in front (the host then does not pass on the website's address), pass the same pattern as `config.json`, and `x-forwarded-host` must be absent or the same. It is only saved, never used to build a link.
7. **Step 3, the database:** kind (MariaDB or MySQL, which cPanel calls both "MySQL", or PostgreSQL), server, port, database, user and password as separate fields. The URL is built with encoding. The database is tried with a time limit before anything is written: wrong password, unknown database, unreachable, too slow, too old (MariaDB 10.11, MySQL 8.4, PostgreSQL 17 are the minimums) and tables Akrogon would clash with each have a plain message, never the driver's words and never the password. The real kind of server is read from `select version()` and saved, because cPanel labels MariaDB as MySQL. Then `shared/config.json` is written once, `0600`, with the address, the database and two generated secrets, by linking a private temporary file into place: it never replaces a file that is there, so of two people at once one wins and the other is told. Passwords are never sent back to a browser. Any other `config()` reader notices the file changed (size, time, inode), so a later change needs no restart.
8. **Step 4, the tables:** refused unless the database has none of Akrogon's tables and no migration applied. A failure leaves the usual maintenance state, and the "Remove the Akrogon tables and start again" button on `/maintenance` opens the wizard again at this step, with the same code.
9. **Step 5, email:** the settings (server, port, user, password, from, a test recipient) are tried with a real message, over TLS with the certificate checked, and only then saved into `config.json`, keeping every other key. It can be skipped; the skipped state is derived from `smtp` being absent, and `/settings` warns for as long as it is. A person who skipped it sets it later by editing `shared/config.json` (an `smtp` block, as in `launcher/config.example.json`); a screen for that is not built.
10. **Step 6, the Administrator:** the person signs in on `/setup` by emailed code or the recovery file (the same forms as `/sign-in`), then presses the button that makes their address the Administrator. The setup code is deleted at once, and setup is closed.
11. The signed-in Administrator is then led to `/settings`, which lists the remaining steps: the lodge's details, email if it was skipped, and the cron line. The settings page shows the exact cron line for this installation and when the last call arrived.

**Closed for good.** Setup is closed once the Administrator office has *ever* had an assignment, active or ended. Any error, or a database whose tables and migrations table disagree (some migrations applied, a newer database, tables with no record of them), also answers 404 for setup: an error is never read as "open". When the first Administrator's transaction has committed, Akrogon writes `shared/setup-done` (mode `0600`, only the time, no secret) and then deletes the code file, whichever way the first Administrator was made. While `setup-done` exists setup is closed without asking the database and no code is made, so an emptied database or an older backup does not reopen it. If the file is missing and the database says closed, Akrogon writes it. A request for a setup that is closed for good deletes a leftover code file. **Starting again on purpose** is done by hand in the hosting account, by whoever controls it: remove the Akrogon tables in phpMyAdmin or the database tool (or use "Remove the Akrogon tables and start again" on `/maintenance` after a failed first installation), delete `shared/config.json`, `shared/keys.json` and `shared/setup-done` (**deleting `setup-done` by hand is the deliberate way to start again**), and open `/setup`. **Not in the wizard: restoring a backup into an empty installation.** Do it by hand: finish setup, then restore from `/backups`.

Database credentials are entered once over HTTPS, written to `shared/` with mode `0600`, and never sent back to a browser. The email password is kept in `config.json` in the same way (`0600`), like the database password.

**Status: *Tested* ([#60](https://github.com/fkitsantas/AKROGON/issues/60)), but not on a real host.** It has run only in automated tests on a built release on all five database versions, never on a real cPanel or LiteSpeed host, and never in a browser with a screen reader. A real LiteSpeed host is required before it counts as tested.

**Locked out because email is broken?** *Implemented* (provisional): make `shared/recover` in File Manager with an email address on its first line, press **I made the file** on the sign-in page, and Akrogon writes a short-lived code (15 minutes, once) to `shared/recover-code`, for that address. It gives nobody an office, needs no mail server, and is audited. Control of the hosting account is already full control, so this adds no new power. Details in [authentication-and-permissions.md](authentication-and-permissions.md#the-recovery-file-provisional).

**The pilot rule stays as it was** for a copy that has settings: the pilot secret opens the pages only while nobody holds the Administrator office, so a copy set up by hand can still make its first Administrator at `/sign-in`. After that the pilot secret opens only the host checks. A copy set up by the wizard is closed by its Administrator.

## Upgrades

**Status.** The sequence below is *Implemented* and tested on every supported database version, with real processes (`tests/maintenance-database.test.mjs`, `tests/launcher-maintenance.test.mjs`). It is not yet tried on a real host. Check, download, signature, switch and return to the previous version are in [releases/README.md](releases/README.md).

An update that changes the database (the signed manifest lists a migration the running release does not have):

1. The Administrator opens **Updates** and presses **Update now**. Akrogon downloads and checks the release. There is no tick box: the backup is made for them.
2. The **running (old) release** enters maintenance mode (`shared/maintenance.json`, state `preparing`), waits two seconds for requests already under way, and makes a checked backup. Its tables match the database, which a new release's would not. An empty database (no migration applied) has nothing to back up. Only then does it write `prepared`, the update record and `current.txt`, and ask the host to restart.
3. The new release starts. Visitors get a plain **503** page with `Retry-After`; `/api/health` still answers, so the launcher accepts the new release (it never reads a 503 for a visitor as a failed start). The new release applies **no** migration by itself.
4. The Administrator opens `/maintenance`, enters the code from `shared/maintenance-code.txt`, and presses **Apply the database changes**. Akrogon refuses unless: the launcher has accepted this version, the backup is the one from this attempt and still checks out, and no migration was applied and no table gained or lost a row since the backup (otherwise: make a new backup first). It takes the migration lock, writes `migrating`, and applies the migrations **one at a time**, naming each in the file. On success the file and the code are removed and the site opens.
5. **A migration that was started and not finished is never run again** by the button, the pilot button, a tick, a restart or a second update. A failed migration, a process stopped in the middle (its heartbeat goes stale after 90 seconds), or a process killed between two migrations all end in `failed`. The only way out is a restore ([database-strategy.md](database-strategy.md#failed-migrations)): the `failed` page has a **Restore the backup** button that puts back the pinned backup and the release in `from` (see "Restoring from the page" below). Nothing else on the page changes the database, and `shared/maintenance.json` must stay until the restore removes it.

**What the states mean.** `preparing`: the backup is being made; nothing is changed, so a stale one (no heartbeat for 90 seconds) is removed by the next request. `prepared`: waiting for a person; the person may apply, make a new backup, or go back to the previous release (nothing was migrated). If the new release never answers, the launcher goes back, and the old release removes the stale `prepared`. `migrating`, `failed`, `restoring`: the launcher never goes back (below). `restoring` is written before the restore engine deletes anything; it is stale after 90 seconds without a heartbeat, and then only a person can run it again.

**Restoring from the page** (`src/platform/recovery.ts`, [#46](https://github.com/fkitsantas/AKROGON/issues/46), [#47](https://github.com/fkitsantas/AKROGON/issues/47)). The same maintenance code is needed, and the service function checks it itself. The page says plainly that everything recorded after the backup's time is lost.
- *`failed`, with a backup:* **Restore the backup**. The marker becomes `restoring` (under the database lock, so two presses cannot both start: the second gets `BUSY`) before anything is deleted, with `restore.changed` set before the first drop. The engine runs **from the release that touched the database** (the new one), so before the pointer moves; `WRONG_VERSION` otherwise. After it reports `loaded` the marker says so. The finish then does, in this order and each repeatable: the pointer back to `from` (removed when `from` is null and the pointer exists, as "go back" does), `update.json` to `failed` with the reason `restored` (so the scheduled task never installs that version again by itself), `tmp/restart.txt`, and only then the marker and the code are removed. A run with no update (`from` equal to `to`, or no pointer at all) leaves the release as it is and only the marker goes. Whether the run undoes an update is decided once, at the first claim, and kept in the marker (`restore.update`): removing the pointer changes what it was decided from. The process that ran the failed release keeps serving until the host restarts it, so the pilot's Apply button refuses it (`RESTART_NEEDED`).
- *`restoring` that nobody runs:* a stale one (no heartbeat for 90 seconds, or `restore.active` false after an error) offers **Run it again**. No visitor, tick, restart, launcher or `settle()` ever runs it. If `loaded` was recorded, only the finish is repeated; the finish may be run by the old release after a kill past the pointer write.
- *`restore.changed` is kept for ever once true.* The engine's `changed: false` describes one call. A later `LOCKED` or `BUSY` after an earlier attempt dropped the tables leaves the state `restoring`, the site closed, and the page says the database may be empty. Only an attempt that never changed anything goes back to `failed`.
- *A failed first installation* has no backup: no migration had been applied before the run and nothing was pinned. **Remove the Akrogon tables and start again** drops Akrogon's own tables (never another program's) and empties the migrations table. It is offered, and accepted, only when the marker shows an empty `applied` list and no backup (`canStartOver`); a marker that cannot be read is never eligible.
- *Launchers:* `launcher/app.js` and `settle()` never move the pointer in `restoring` (the launcher test runs the launcher with that state). The pinned backup stays until the marker is gone.

**A shared database.** Tables are not prefixed, so another program in the same database may hold a table with the name of one a migration creates (`jobs`, for example). Before anything changes, under the lock, Akrogon lists the tables that its PENDING migrations create (read from the migrations themselves, `src/platform/db/created.ts`, which also feeds the backup's list of tables that may be missing) and that already exist, and refuses with `TABLE_EXISTS`: when applying migrations (the site opens, or stays `prepared`), and in the first attempt of a restore of a chosen backup. The message tells the officer to use an empty database of its own for Akrogon. Because of this check, every table the models name in a `failed` run is Akrogon's own, and "Remove the Akrogon tables" and the engine's drop can never take a foreign one. It is not applied to "Run it again" after a partial attempt. A database whose migrations table was lost but whose tables hold records is refused the same way, and the records stay.

**An update and a restore exclude each other.** `installUpdate()` takes `releases/.incoming` first and only then looks at the maintenance marker; a restore of a chosen backup takes the same folder and holds it until its marker exists. It also refuses while `update.json` is `pending` for this version, and when the pointer names another release (`current.txt`), because then "Run it again" could never run the engine (`WRONG_VERSION`).

**The drop needs the lock itself.** On MySQL and MariaDB the drop and the truncate run on the connection that holds the lock, so a process that was frozen after the `dropping` note and wakes when another run has finished, or when its lock connection is gone, cannot drop. On PostgreSQL the lock is proved immediately before the drop (the drop runs on another connection, so a small window remains there). A heartbeat (`beat()`) writes only for the states and the run it was started for, and stops the first time the file says otherwise.

**Restoring a chosen backup on a healthy site** (the `/backups` page, [#47](https://github.com/fkitsantas/AKROGON/issues/47)). Each listed backup has a **Restore** form with a second step: the person types the word `RESTORE`. It uses the same access check as the rest of that page (pilot access, checked again inside the service function). Then: the site enters maintenance (`preparing`), the chosen file is pinned in the marker **before** anything else is written (so the fresh backup's pruning cannot take it), a fresh checked backup of the present state is made and pinned too (the page says where it is), and only then the marker becomes `restoring` and the engine runs. If the fresh backup fails, or the engine reports that it changed nothing, the marker is removed and the site opens again with nothing changed. A failure after the first drop leaves the site closed: `/maintenance` offers **Run it again** and **Restore the backup made just before instead**. The closed site cannot show `/backups`, so the same action gives the person the maintenance session (they proved themselves with pilot access), and the answer says to open `/maintenance`; no redirect is used. A backup of an older release restores that release's schema; the changes it lacks are *not* applied: they wait in the pilot page's Apply button, which makes its own backup and enters maintenance. The fresh backup is pinned only while the marker exists: later backups replace it, so the page tells the person to download it if they may need it. After a success the marker is gone, so `shared/last-restore.json` (file names and the count of waiting changes only) lets `/backups` say what happened. The restore's history entry is written by the finish, see "History" below.

**Two people at once, and a frozen process.** Applying and going back exclude each other: both take the database lock and read the state again inside it, so a click on "go back" while the changes are being applied is refused (`MIGRATION_IN_PROGRESS`) and nothing is half done. If the database cannot be reached, going back is allowed only when nobody has written the heartbeat for 90 seconds (otherwise it is refused as `DATABASE_UNREACHABLE`, so a live attempt is not cut short, and a dead one does not keep the site closed forever). Every write of the state names the states it expects (`change(id, changes, expect)`, `leave(id, expect)`); a process that finds the file in another state (it was frozen and has been marked `failed`, or was cancelled) is refused with `LOST`, starts no further migration and does not reopen the site. If the launcher has not accepted the new release after the `migrating` write, the state goes back to `prepared`.

**What a backup may skip.** A table the models name is skipped only if a pending migration creates it (found by running each migration's `up()` against a capture of its SQL, and reading `create table`). A table that an applied migration created, that exists in the database, and that the models and `RETIRED_TABLES` no longer name stops the backup with `UNKNOWN_TABLE`. Tables of other software in the same database are never looked at. A migration whose tables cannot be read this way is neither skipped nor checked.

**Launchers.** The launcher that supervises the first start of a release is the one the *running* release copied (`installUpdate` puts the running release's `launcher.js` in place). So a change to the launcher protects the update after next, and the release itself protects the first one: it refuses to migrate while `update.json` says `pending`, and the launcher asks again, just before it moves the pointer, whether a migration may have begun. A launcher paused between reading and writing for longer than the time between the first answer and a person's click could still undo this; that is not closed.

**A copy deployed over FTPS.** No old release ran the new code, so no backup was made and there is no marker: the new release starts as it is, open, with the old tables (it does not close the site on its own, because only a file may). The pilot page's **Apply migrations** button then does what step 2 and 4 do in one request: enter maintenance, wait, make a checked backup of the tables that exist (a table a pending migration creates is simply not in it), then migrate under the same marker and failure rules. A database with no migration applied needs no backup and gets the marker only.

**Requests and jobs already running** when maintenance begins are not stopped. From `preparing` on, new requests and ticks are refused and no new job starts, and the two-second pause lets ordinary requests finish. A longer request, or a job already running (up to a tick's 20 seconds), can still write after the backup's snapshot. Before migrating, the row counts of every table in the backup are compared with the live ones: a difference refuses the migration and asks for a new backup. The history entries that the update itself adds (`backup.created`, `backup.downloaded`, `update.started`: the closed site records the download of the backup it waits on) are left out of the count on both sides; every other entry counts like every other record. A change that only edits existing rows is not seen by that check.

**Time limits.** The interactive backup keeps its 25 seconds. During an update it may take 10 minutes, but the host may cut the request off before that. If the process goes on, nothing is lost; if it is stopped, the heartbeat goes stale and `preparing` is removed, `migrating` becomes `failed`, and `prepared` stays for a person. A leftover download lock can make the next try wait up to 15 minutes.

Automatic updates never install a release that changes the database.

Going back to the previous release by a pointer change is safe only while no migration has begun. After one has, only a restore returns the database ([database-strategy.md](database-strategy.md#failed-migrations)). Two releases are kept.

## Backup and recovery

cPanel users can create a full backup but [cannot restore one themselves](https://docs.cpanel.net/cpanel/files/backup-wizard/), so Akrogon has its own.

**Status.** Making and downloading a database backup (the `/backups` page, [#36](https://github.com/fkitsantas/AKROGON/issues/36)) is *Tested* on every supported database version. So is the backup before an update, with the longer limit and the pin below (see Upgrades). The restore engine (`src/platform/restore.ts`, [#47](https://github.com/fkitsantas/AKROGON/issues/47)) is *Tested* on the same versions, and so are its three uses: the guided restore of a failed update and the way out of a failed first installation, both from `/maintenance`, and the restore of a chosen backup from the Backups page. No real host has tried a restore. One of about 100 MB has been timed on a Mac (see **A backup of about 100 MB**). *Planned*: uploaded files, scheduled backups.

- **Contents:** every table as newline-delimited JSON, uploaded files, and a manifest with version and checksums. It needs no `mysqldump`.
- **File:** `shared/backups/akrogon-<UTC time>-<version>.ndjson.gz`, folder 0700, file 0600. Gzip of: a header line (`format` 1, version, database family `mysql` or `postgres`, applied migrations, time); for each table a line with its name and columns (name and database type), then one line per row; a trailer with row counts and the sha256 of every line before it. A file without a valid trailer is not a backup. The checksum finds damage, not deliberate changes: whoever can change the file can change the checksum. The checker (`src/platform/verify-backup.ts`) refuses lines over 16 MB (the most a restore sends to the server in one piece), so a damaged or uploaded file cannot exhaust memory.
- **Values:** each is read as text by the database, so nothing becomes a rounded number or a local time. Binary is lower-case hex, SQL null is JSON null, times are UTC, MySQL and MariaDB `float` is read as a double (its own text keeps about 6 digits), and PostgreSQL's date, interval and float text is pinned for the snapshot. A restore converts the text back using the column types of the schema it has rebuilt, not the ones in the file. The tables are the ORM's, once each, with many-to-many pivot tables; the columns and types are read from the database. A test compares them with the migration snapshots, so a new table cannot be forgotten.
- **Consistency:** the lock is taken first, on its own connection, then a repeatable-read, read-only transaction opens on a second one, so the snapshot cannot predate a migration that has just finished. If the lock's connection is lost, the backup fails. Rows are read in primary-key pages of 500, so a table with very large values needs another look. Tables need a primary key that is not binary and has no backslash in its string values.
- **History** ([#59](https://github.com/fkitsantas/AKROGON/issues/59)). Each of these writes one entry in the audit history, with the actor that the guard returned (`requirePermission()`), copied by name; on `/maintenance`, where nobody is signed in, the actor is the maintenance code (`maintenance-code`). No new table, and nothing secret is in an entry (a file name, a version, a list of migration names).

  | Action | Entry | When it is written |
  |---|---|---|
  | Making a backup | `backup.created`, the file | After the backup is made and checked (also the new backup of the maintenance page's *Make a new backup first*). If it fails, nothing is written |
  | Downloading one | `backup.downloaded`, the file | After the file is opened and **before the first byte**. If the entry cannot be written the download is refused and the file closed. A name that is not there writes nothing. On `/maintenance` a failure to write, or no answer within 3 seconds, is only logged and the download goes on (that page is where a backup is got out when the database may be broken), and nothing is written while a restore is running |
  | Restoring one | `backup.restored`, the file, and the backup made just before | By the finish of the restore, **after the data is back and before the site opens** (the marker and the maintenance code are removed after it) |
  | Installing an update | `update.started`, the version, with the result `started` (not `success`) | After the new release is in place and the host is asked to start it. It says *started*: the launcher may still take the release back, and nothing here says it worked. The scheduled task's own installs are not recorded (nobody pressed a button) |
  | Applying database changes | `database.applied`, the names, from `/updates`, the pilot page or `/maintenance` | After they were applied. A failed change writes nothing: the maintenance page is where it shows |

  A restore replaces the history with the backup's own, so the entry is the first thing in it that the backup did not hold. It names the person who started the restore (a person who may not exist in the restored data: names are copied, nothing is looked up), the file and, as the time of the entry, when the data came back. The attempt's id is the entry's id, so a finish that is run again after a kill (`Run it again`) finds the entry and writes no second one, and a kill before the entry leaves none until the finish is repeated: exactly one. Run again from `/maintenance`, the entry still names the person who started it; the backup made just before, restored instead from `/maintenance`, names the maintenance code. A backup from before the history table existed has no table to add to: it restores, no entry is written, and `shared/last-restore.json` still says what was restored; the entries after the waiting changes are applied start the new history. In the same way nothing is written, and nothing fails, while the history table does not exist yet. Those three kinds of entry are left out of the row counts that are checked before a migration (see Upgrades), because the closed site writes them after the backup was made.
- **Safety:** written under a temporary name, synced, read back and checked, then renamed. Nothing but earlier backups is left after a failure. The newest three are kept; older ones go only after the new one is checked. The whole backup, checking included, stops after 25 seconds (10 minutes during an update), and is refused when free space is short. The backup that an update or a failed migration waits on is pinned in `shared/maintenance.json`: pruning never takes it. It is checked once, when made; the list shows only date, version and size. A download opens the file without following links.
- **A backup of about 100 MB** ([#54](https://github.com/fkitsantas/AKROGON/issues/54), measured on 8 December 2026 on one Mac, Node 26, the database in a container on the same computer, built release 0.0.6, the app run directly; the numbers show the shape, not what a host will do). Two tables of 25,000 rows each, with random text, gave a backup of 98.9 to 99.2 MB uncompressed and 54 to 55 MB gzipped (text that repeats compresses far better, so the size on disk depends on the records). The app started at 138 to 144 MB of memory. Two runs on MariaDB 11.4 and three on PostgreSQL 17; the figures are the range over the runs, and each peak is the highest resident memory of the app process, sampled every 50 ms:

  | | MariaDB 11.4 | PostgreSQL 17 |
  |---|---|---|
  | Backup from the page (25 s limit) | 1.9 s, peak 223 to 233 MB | 4.6 to 4.7 s, peak 241 to 262 MB |
  | Fresh backup before a restore | about 2 s of waiting, then 1.9 s | about 2 s of waiting, then 4.7 s |
  | The restore itself (check, drop, rebuild, load) | 3.2 to 3.3 s, peak 254 to 257 MB | 2.7 to 2.9 s, peak 322 to 356 MB |
  | Whole restore from the page | 7.2 to 7.3 s | 9.4 to 9.6 s |

  The same tables at about 10 MB took 0.3 to 0.4 s and peaked at 205 to 224 MB, so memory grows slowly with size (the file is read in pages and batches) and the restore on PostgreSQL adds about 100 MB while it loads. Limits on shared hosting that this would meet: the 25-second interactive limit has a margin of 5 to 13 times here, but a slower disk, a shared CPU or a database on another machine uses it up, and a backup that runs past it fails with `TOO_SLOW` and changes nothing; the host's own request time limit is not known and was not tested, and nothing below it is guaranteed (the restore has no time limit of its own, by design); the default account memory of 1 GB is not reached (356 MB at most), though the database server's memory is not counted here; disk: each backup is about 54 MB, and a restore of a chosen file pins that file and the fresh backup besides the newest three, so up to about 300 MB for this size. **A request cut off by the proxy does not stop the work:** the client's connection was closed during the fresh backup, and again during the load. Both times the restore went on to its end, the marker and the maintenance code were removed, and the data was back (a table emptied before the test was full again). That was a closed connection to a local app; a host that also kills the process is the case in "Time limits" above, and was not tested.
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
