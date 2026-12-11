# Akrogon

Project: Akrogoniaios Lithos (its site is akrogon.org). Software: Akrogon, installed by each lodge. Tagline: "The Digital Cornerstone of the Lodge". Use these exactly. The project's only email address is support@akrogon.org.

Free, open-source, self-hosted system for running a Masonic lodge. One installation per lodge, on cPanel hosting the lodge pays for, or on a supported free route (Docker Compose on its own computer). Not a SaaS. Akrogon.org is only the website of the Akrogoniaios Lithos project: it sells nothing and never connects to a lodge's installation, data or bank account. Installed copies may in future send encrypted push notices to a relay on akrogon.org ([security-model](docs/security-model.md#push-relay), Planned, [#193](https://github.com/fkitsantas/AKROGON/issues/193)); the relay never connects to an installation and holds no lodge data. Its code, setup in cPanel and deployment are in the separate repository fkitsantas/akrogon.org, not here. It also serves the public files an installed copy downloads to update itself, kept in `<FTP root>/releases`, outside the site's slots (the signing key is never there). Each lodge links its own services with its own credentials.

**Current phase: 1, foundation**, started by the owner's decision after one real cPanel host passed the automatic checks. The remaining pilot checks (`docs/pilot/README.md`) continue alongside. The order of steps is in `docs/development-roadmap.md`. Pilot code in `src/` stays until the step that replaces it.

## Read first

| Topic | File |
|---|---|
| What and for whom | `docs/product-requirements.md` |
| Design and module rules | `docs/architecture.md` |
| Order of work, open decisions | `docs/development-roadmap.md` |
| Definition of done | `docs/acceptance-criteria.md` |
| Models and migrations | `docs/database-strategy.md` |
| Hosting, releases, upgrades | `docs/deployment-strategy.md` |
| Releases and self-updates | `docs/releases/README.md` |
| Deploying to our own cPanel sites | `docs/deploy-over-ftps.md` |
| Public website themes | `docs/theme-strategy.md` |
| Threats, keys, privacy | `docs/security-model.md` |
| Sign-in and permissions | `docs/authentication-and-permissions.md` |
| Offices and transfers | `docs/office-and-handover-model.md` |
| Mailboxes | `docs/mailbox-architecture.md` |
| Risks | `docs/technical-risks.md` |
| The Working Tools research | `docs/feature-comparison.md` |

Each fact has one home. Update it there and link to it; do not copy it.

## Stack

Next.js 16 standalone, React 19, TypeScript, MikroORM 7, MariaDB 10.11+ / MySQL 8.4 first, PostgreSQL alternative. Develop on Node 26; releases must also run on 24 and 22 (minimum 22.17). The type check uses Node 26 types, so it accepts APIs that 22 lacks: run the tests on 22 before a release.

## Commands

```
npm ci --ignore-scripts
npm run typecheck
npm run lint                        # oxlint: redirect ban and module boundaries
npm run release                     # builds dist/akrogon-<version>.zip and checks it
npm test                            # needs a release; database tests also need TEST_DATABASES (see tests/database.test.mjs)
npm run migration:create -- name    # both database families, then add to src/migrations/index.ts
PILOT_SECRET=... npm run pilot:check -- https://host
npm run publish:release -- preview      # signed release uploaded to akrogon.org, which installed copies download
npm run deploy -- <name> https://site    # FTPS, two slots, automatic rollback
```

## Rules

**Hosting**
- Design for cPanel, the strictest target: no root, Docker, Redis, permanent worker or build step on the host. The release is a prebuilt zip.
- No native binaries in the release.
- Nothing important in memory; no schedulers or migrations at startup. Work goes in the `jobs` table.

**Database**
- Code-first: change the entity, generate both migration sets, read the SQL, commit entity, migrations and snapshots together.
- Migrations are applied by the app's setup and update screens, under Akrogon's lock, after a backup. Every table must be in the backup: a test compares them.
- MariaDB and MySQL do not undo a failed migration. Never assume one can be re-run.
- UUIDs from the app, UTC times, money as `bigint` minor units. Raw SQL only in `src/platform/db`.

**Security**
- Every service function checks permission itself. Hiding a button or checking in the proxy is not authorisation.
- Permissions come only from active office assignments and membership, never from a verified email.
- Change and audit entry in one transaction.
- Never call `redirect()` in a Server Action (it can leak the session cookie on shared hosts). Never close over secrets in one.
- Never log or return codes, tokens, credentials or message content.
- Public website code must not import private modules. The public site and members' area share one address (owner's decision): themed pages are always sent sandboxed without `allow-same-origin`, and theme code never loads in the members' area.
- Next loads modules twice per process (pages and actions, then route handlers). Do not rely on module-level singletons, and never share the ORM through `globalThis`.
- Records belong to offices; actions keep the person who did them.

**Working**
- Work in small increments with tests alongside. Run type check, lint, tests and build, and report real results.
- No mock standing in for a required feature.
- No backwards compatibility during development (owner's decision, 9 December 2026): the only installation is the owner's test site, and it may be rebuilt. Remove old paths, and keep no button, fallback or upgrade step for copies or backups of earlier development versions. This ends when the first real lodge installs Akrogon. Updates, migrations, backup and restore are still required features.
- Use the status words in `docs/acceptance-criteria.md`. Planned is not implemented.
- Work on `Development` and target it with every change. `main` holds only production-ready work, plus the README, licence and community files that GitHub reads from there. When one of those files changes, update both branches. `main` is protected and changes only through a pull request.
- Every fix and known gap has a GitHub issue. Open it before fixing, name it in the commit (`Refs #12`), and close it only once the fix is checked, with a comment giving the commit and how it was checked. Commits on `Development` do not close issues by themselves. An unfixed vulnerability goes in a private security advisory instead.
- Tests run locally, one database server at a time. GitHub's pipelines run only for a pull request into `main` (owner's decision): do not add other triggers or start them by hand.
- Commit only when asked. Record roadmap changes in `docs/development-roadmap.md`.
- When a phase ends, a feature ships or a host is tested, update the wiki as its maintenance page describes. `docs/` stays the source of truth.

## Known limitations

- One real cPanel host passed the automatic checks (`docs/pilot/host-1.md`). Email, a day of cron, waking when idle and a second host are untested. Passenger and OpenLiteSpeed passed in local containers.
- Apache with Passenger buffers responses, so do not depend on streaming.
- The database evidence is a local spike, kept in `docs/research/database-spike`.
- No bank-feed provider that accepts small UK lodges directly was confirmed.
- The UGLE clearance preset needs checking by someone with current knowledge.
