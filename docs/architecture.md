# Architecture

**Status: approved in outline on 7 December 2026.** What exists is the Phase 0 pilot and the Phase 1 foundation (setup, backup, restore, updates, maintenance mode and Administrator sign-in); see [development-roadmap.md](development-roadmap.md) for what is tested and on which host. Nothing else in this document is built.

## Summary

Akrogon is a modular monolith: one Next.js application, one database, one folder of files, installed separately by each lodge. There is no central service, worker process, Redis or required third party. The same release runs on cPanel and in the [Docker package](deployment-strategy.md#the-docker-package).

```
Browser ── HTTPS ── Host web server ── Next.js (standalone)
                                         ├─ Public website   reads published content only
                                         ├─ Members' area    session + permission checks
                                         ├─ Setup / update   setup code or update token
                                         └─ Internal tick  ◄─ cPanel cron
                                              │
                     modules (rules, permissions, audit)
                                              │
              ┌───────────────┬───────────────┼──────────────┐
          Database         File storage    Lodge SMTP     Role mailboxes
       MariaDB/MySQL/PG   local disk first                IMAP + SMTP
```

## Stack

Versions were current on 7 December 2026. Exact versions are pinned in Phase 1.

| Area | Choice | Why, and what was rejected |
|---|---|---|
| Framework | Next.js 16.5, React 19.3, TypeScript | Preferred in the brief. Standalone output suits a prebuilt zip |
| Runtime | Node 26, also 24 and 22 (minimum 22.17) | See [deployment-strategy.md](deployment-strategy.md) |
| Data | MikroORM 7 | Entity Framework style. See [database-strategy.md](database-strategy.md) |
| Sign-in | Small own implementation on `node:crypto` | Narrow scope and own schema. Better Auth is the alternative; see [authentication-and-permissions.md](authentication-and-permissions.md) |
| Mail | ImapFlow, Nodemailer, postal-mime, sanitize-html | Maintained, permissive licences, no native code |
| PDF | PDFKit with a bundled Unicode font | The only option found with documented tagged (accessible) PDF support. No Chromium |
| UI | One plain stylesheet (`src/app/_ui/ui.css`), native elements, shared server components (`src/app/_ui/parts.tsx`) | Every page works without JavaScript and without a build step for looks; the glass recreates Glisse's base layer (MIT, `third-party/`). Base UI primitives only for a widget that needs JavaScript (page builder, table planner), and Tailwind is decided then |
| Page builder | Puck behind Akrogon's own block schema, **provisional** | Its keyboard accessibility is unverified. Fallback: an ordered block list with ordinary forms |
| Public themes | LiquidJS templates | Editable without a build. PHP and React themes cannot run in a prebuilt Node release |
| Rich text | Tiptap, minimal extensions | Text inside blocks only |
| Validation | Zod | One schema per input and per content block |
| Files | Local disk; S3-compatible later | Cheapest to run. Images are resized in the browser because native `sharp` is excluded |
| Tests | Vitest, Testcontainers, Playwright with axe | Real databases, not mocks |

## Code structure

One package, not a monorepo.

```
src/
  app/
    (public)/     website
    (members)/    signed-in area and office workspaces
    setup/  update/
    api/          uploads, downloads, internal tick
  modules/        auth, users, offices, permissions, audit, lodge, cms, themes,
                  membership, meetings, mailboxes, documents, finance,
                  automation, notifications, integrations
    <module>/     entities.ts  service.ts  permissions.ts  schemas.ts  ui/
  platform/       db, config, crypto, jobs, storage, mail transport, http
  migrations/     mysql/  postgres/
themes/           the ten built-in themes
launcher/app.js
```

Module folders are created when their phase starts, not in advance.

### Boundary rules

1. Pages, actions and route handlers call **services**. They never touch the database.
2. Modules use each other only through services and published types. Import rules are enforced by lint.
3. Every service function takes an **actor** (user, active offices, request id) and checks permission itself, so cron, pages and automations share one rule.
4. A change and its audit entry commit in the same transaction.
5. Public website code may import only the CMS, theme and lodge-identity read services. It cannot import membership, finance, documents or mailboxes. Public blocks showing events read a separate published copy, not the meeting record.

## How Next.js is used

| Feature | Use |
|---|---|
| Server rendering | Everywhere; pages read the database when requested |
| Static generation and ISR | Not used for lodge content. Its cache is per process, and lodges edit content at runtime |
| Server Actions | Form changes. Each authorises itself, holds no secrets in closures and never calls `redirect()` |
| Route handlers | Uploads, downloads, tick, webhooks |
| Proxy (formerly middleware) | Security headers and host checks only. **Never** the place where access is decided |
| `instrumentation` | No schedulers or migrations; it runs on every wake |
| Image optimisation, Draft Mode | Off. Drafts use a signed-in preview page |

## Configuration and domains

- **File configuration** (`shared/config.json`, mode 0600): database connection, web addresses, storage path. The setup wizard writes it (a person fills it in only for a copy set up by hand, or the Docker package, which writes its own). `deploy.sh config` replaces the file wholesale, so nothing Akrogon makes itself is kept in it.
- **Keys** (`shared/keys.json`, mode 0600): made by Akrogon, never overwritten. See [security-model.md](security-model.md#keys).
- **Database settings:** everything else, editable in the interface.
- **`hosts`** in `config.json` is the list of the lodge's web addresses, lower case, without `https://`. The first is the canonical address. The list is never learned from a request. Production, staging and development addresses are listed explicitly.
- `src/proxy.ts` runs on Node for every request (pages, route handlers, Server Actions, `/_next/static`; it has no matcher). It refuses with `400` and a fixed text, with nothing of what was sent, when `Host`, or `X-Forwarded-Host` if present, is not on the list. A request whose address is not on the list is never used to build links.
- Matching: letter case is ignored and one trailing dot is dropped. The port is part of the address and a default port is not guessed (list `lodge.example` and `lodge.example:8080` separately). Several values (`a, b`) and a missing `Host` are refused. Node keeps only the first of two `Host` headers. Internationalised names are listed as punycode. Next redirects a trailing slash before the proxy runs, to a path only, so the address is not in it.
- **A missing or invalid list fails every request with a `500`, the health check included.** That is deliberate: a copy that updates itself into this version without the list goes back to the previous one by itself. An unknown address gets a `4xx` instead, because the launcher's own check of a new version is sent with `Host: localhost` and a `5xx` would undo a healthy update on a quiet site. Do not exempt `/api/health` for outside addresses.
- A host that sets `Host` to an internal name would need a code change. The first real host keeps the visitor's address ([pilot/host-1.md](pilot/host-1.md)); LiteSpeed is not recorded yet.
- Forwarded headers are otherwise trusted only as configured at setup.

## Background work

There is no worker. The `jobs` table is the queue.

**Status.** *Implemented*; its tests (two overlapping ticks, a killed runner, a late finisher, retries, enqueue with rollback) pass on MariaDB 10.11 and 11.4, MySQL 8.4 and PostgreSQL 17. MariaDB 11.8 runs in CI. Code: `src/platform/jobs.ts` (runner), `src/platform/db/job.ts` (table), `src/platform/db/jobs.ts` (enqueue).

- A job has a unique idempotency key, run time, attempts, and a **lease** that expires if a runner dies. States: `queued`, `running`, `done`, `failed`, `uncertain`. The payload is small and holds no secret. A failed job stores a short code, never a message.
- **Enqueue** takes the caller's transaction, so the job exists only if the change that needs it commits. The same key twice leaves one job. **Contract:** if enqueue throws, the caller's whole transaction fails and can be run again from the start; nothing is half done, and enqueue never retries by itself. The case is MariaDB with `innodb_snapshot_isolation=ON` (the default from 11.8): a transaction that has already read something, and then meets a row with the same key that another session committed, fails with error 1020, because its snapshot is stale. Only a new transaction has a fresh one, so the setting is not switched off. Elsewhere the existing job is returned.
- Each tick claims jobs one at a time by conditional update, within a time budget (20 seconds). Every change a runner makes names the state it last saw (for a claim, the status and attempts, or the lease token), so exactly one runner changes the row and owns the job. No row locks, so it is the same on all three servers.
- A runner finishes or fails a job only while its lease token is still on the row. A late runner whose job another runner took over is refused, and its result is dropped.
- A job whose lease ran out belonged to a runner that died. If its kind is marked repeatable it runs again, otherwise it becomes `uncertain`. A kind that is not repeatable and throws also becomes `uncertain`, with the error's code, because it may have had its effect before the error. Kinds are a fixed map the runner imports, never a registry filled at run time. A job whose kind this release does not know is left queued.
- A failing job is tried again after 1, 2, 4 and 8 minutes, five attempts in all, then `failed`. Other jobs carry on. A handler must finish well within the lease of two minutes: there is no heartbeat.
- The tick runs jobs first, then the update check. The update check does not read the jobs table, so a broken table cannot stop updates. (The pilot's tick event is still written to the database.)
- The one job today is `jobs.cleanup`, queued once a day by the tick: it deletes `done` jobs 30 days after they finished. `failed` and `uncertain` jobs stay until a person deals with them.
- **After a restore** (tested, see [deployment-strategy.md](deployment-strategy.md#backup-and-recovery)), every job that was `queued` or `running` in the backup must become `uncertain` with the code `RESTORED`, and nothing runs by itself. The backup is older than the world: a job in it may already have run (an email sent, a document issued) after the backup was made, and running it again would repeat the effect. A person then retries or drops each one. Finished jobs are restored as history.
- For bulk sending, the progress page also processes batches while it is open. Cron finishes the rest.
- **Email cannot be guaranteed exactly once.** A message is marked `sending` before SMTP. If the process dies there, it becomes `uncertain` and waits for a person, so a summons is never sent twice automatically.
- Automation runs have a unique key of rule, record and occurrence, so overlapping ticks cannot repeat one.

## Events and live notices

**Status.** *Written, not yet run* (#190). Code: `src/modules/notices/` (`service.ts`, `wake.ts`), `src/app/api/notices/` (the poll) and `api/notices/stream/` (the stream), `src/app/_ui/LiveNotices.tsx`.

A hybrid, event-driven design inside the hosting limits (no permanent worker, nothing important in memory):

- **An event is a row written in the change's own transaction** (`addNotice`, and the `jobs` table), so it exists if and only if the change does. Recipients are resolved inside that transaction from what people hold now (`noticeHolders`: the active holders of an office, or of the seats that grant a permission), never from an email address.
- **Work that follows an event** (emails, later automations) is a job, run by the tick and right after the request.
- **Live delivery is Server-Sent Events.** The truth is the `notices` table: an open stream asks for the person's notices newer than its cursor every second (one query on the `(user_id, read_at, created_at)` index). `addNotice` also gives an in-process hint (`wake.ts`) so a stream in the same process checks at once; the hint holds no data and nothing depends on it, because Next loads modules twice and there may be several processes. A stream lasts at most 45 s and ends with a `retry:` hint; the browser comes back with `Last-Event-ID` (the cursor), so nothing is missed and the connection stays inside Cloudflare's 100 s and a shared host's entry-process limits. At most 25 streams a process, then 503.
- **Fallback is polling** (`GET /api/notices?since=`, every 15 s while the tab is visible) where the host buffers responses (Apache with Passenger), where the stream is refused or full, or where `EventSource` is missing. Without JavaScript the Notices page is the way.
- Both routes: signed-in person only, same origin, never cached, **the session's idle time is not moved**, and only kind, words and a link are sent (the linked page checks permission itself). A late-committed notice is caught by a 10-second look-back (a transaction held open longer can still be missed; the Notices page shows it) and the client's list of ids it has shown.

## Documents and certificates

Templates are data with a fixed set of placeholders. An issued document is a stored snapshot: the PDF, its template version and the facts used. Editing a member later never changes it.

**Clearance rules are configurable.** The lodge starts from a jurisdiction preset, and each check is set to *block*, *state on the certificate* or *warn the Secretary*.

- **UGLE preset:** arrears never block; the amount owed is stated. For former members the certificate also records how and when they left and when any debt was cleared. Expelled members and those who resigned from the Craft are blocked. Someone who knows current UGLE practice must check it before release.
- **Generic preset:** the lodge decides. No other Grand Lodge presets are written without checking that body's rules.
- A person always reviews and approves. A signature block, a signature image and a legally valid electronic signature are labelled as different things; only the first two are in scope.

## Finance

- Money is integer minor units with a currency.
- Posted entries are never edited or deleted. Corrections are reversals linked to the original.
- Payments reach charges through allocations, which covers partial payments, overpayments, refunds and splits.
- Bank data arrives by statement import (CSV, OFX, QIF). The raw row and file hash are kept, and re-importing a file adds nothing.
- An optional bank link runs directly between the lodge's installation and a provider the lodge has signed up to, using the lodge's own credentials (encrypted like mailbox credentials) and its own domain for the consent return. Nothing passes through Akrogon.org. Linked transactions enter the same import and matching path.
- A suggested match shows its reasons. Nothing is allocated automatically unless the lodge turns that rule on, and never when uncertain.
- The exact ledger model is designed at the start of Phase 6 and reviewed with a real Treasurer.

## Content and themes

- Pages are versioned JSON made of typed blocks, validated on save and on read. Switching theme changes presentation only.
- **Themes are editable templates and CSS for the public website only**, with an importer planned for WordPress block themes. See [theme-strategy.md](theme-strategy.md).
- The public site and members' area share one address. Public pages are sandboxed by the browser, so theme scripts cannot act as a signed-in officer.

## Optional AI

None in the first versions. If added, it sits behind an integration that is off by default, shows what would be sent, and can only suggest.

## Languages

The first release is in British English. Interface text is kept in per-module message files, so a translation library can be added with the second language.

## Alternatives considered

| Alternative | Why not |
|---|---|
| PHP (Laravel or a WordPress plugin) | Runs on almost any cPanel host and would be the easiest to deploy. Set aside because the brief prefers React, Next.js and Node. **It is the realistic fallback if the cPanel pilot fails** |
| Vite frontend with a small Node server | Avoids Next-specific risks such as the redirect leak, but needs its own rendering and routing work. Second fallback |
| Microservices or a separate worker | Shared hosting cannot run them |
| Central hosted service | Contradicts the product |

## Decisions needing approval

Listed with options in [development-roadmap.md](development-roadmap.md#decisions-for-approval).
