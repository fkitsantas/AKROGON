# Contributing to Akrogon

Thank you for helping. Akrogon is in early development: only the Phase 0 hosting pilot exists, and every product feature is planned. Read the [roadmap](https://github.com/fkitsantas/AKROGON/blob/Development/docs/development-roadmap.md) first, so you know what is being built now.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Report or propose

- **Bugs and ideas:** [open an issue](https://github.com/fkitsantas/AKROGON/issues/new/choose). Say what you expected, what happened and how to repeat it.
- **Larger changes:** open an issue before writing code, so the design can be agreed.
- **Vulnerabilities:** do not use a public issue. Use a [private security advisory](https://github.com/fkitsantas/AKROGON/security/advisories/new) and see [SECURITY.md](SECURITY.md).
- **Never** put real member data, passwords, tokens or other secrets in an issue, test or pull request. Use invented names and data.

## Set up

Use Node.js 26 for development. Releases must also run on Node.js 24 and 22 (22.17 or later), so do not use features that only newer versions have. The type check will not catch those; running the tests on Node.js 22 will.

```bash
git clone -b Development https://github.com/fkitsantas/AKROGON.git
cd AKROGON
npm ci --ignore-scripts
```

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Next.js development server |
| `npm run typecheck` | Check types |
| `npm run lint` | Lint (oxlint, warnings fail) |
| `npm run build` | Next.js build |
| `npm run release` | Build `dist/akrogon-<version>.zip` and check it |
| `npm test` | Run the tests. It needs a release built first |
| `npm run migration:create -- name` | Generate a migration for both database families |
| `PILOT_SECRET=... npm run pilot:check -- https://host` | Check a hosting pilot deployment |

`npm run lint` runs oxlint with warnings as errors. It enforces the redirect ban and the module boundaries in `docs/architecture.md`; the rules are in `.oxlintrc.json`.

### Database tests

Database tests run only when `TEST_DATABASES` is set. They need **empty, throwaway databases** because the tests create tables and run migrations. Never point them at a database that holds anything you want to keep.

```bash
TEST_DATABASES='[{"server":"mariadb","url":"mysql://user:pass@localhost:3306/akrogon_test"}]' npm test
```

`server` is `mariadb`, `mysql` or `postgres`. See `tests/database.test.mjs`.

## Changing the database

Models are code-first.

1. Change the entity.
2. Run `npm run migration:create -- name`. It generates migrations for both database families.
3. Read the generated SQL.
4. Add the migration to `src/migrations/index.ts`.
5. Commit the entity, both migration sets and the snapshots together.

MariaDB and MySQL do not undo a failed migration, so never assume one can be run again. Migrations are applied by the app's setup and update screens, not at startup.

## Rules reviewers check

The full list is in [CLAUDE.md](https://github.com/fkitsantas/AKROGON/blob/Development/CLAUDE.md). The main points:

- **Hosting:** design for cPanel. No root, Docker, Redis, permanent worker or build step on the host. No native binaries in the release. Nothing important kept only in memory; queued work goes in the `jobs` table.
- **Database:** UUIDs from the app, UTC times, money as `bigint` minor units. Raw SQL only in `src/platform/db`.
- **Permissions:** every service function checks permission itself. Hiding a button is not authorisation. Permissions come from active office assignments and membership, never from a verified email.
- **Audit:** a change and its audit entry go in one transaction. Records belong to offices; actions keep the person who did them.
- **Secrets:** never log or return codes, tokens, credentials or message content. Never call `redirect()` in a Server Action.
- **Public site:** public website code must not import private modules.
- **Honesty:** no mock standing in for a required feature. Planned is not implemented; use the status words in the [acceptance criteria](https://github.com/fkitsantas/AKROGON/blob/Development/docs/acceptance-criteria.md).
- **Tests:** small increments with tests alongside. Report real results of type check, tests and build.
- **Documents:** each fact has one home. Update it there and link to it. Record roadmap changes in `docs/development-roadmap.md`.

## Branches and pull requests

1. Make sure there is an issue for the fix or feature, and open one if not. This keeps a history and stops problems being forgotten. Vulnerabilities are the exception: report them privately.
2. Fork the repository and branch from `Development`.
3. Keep each pull request small and focused, and name the issue in it.
4. Open the pull request against `Development`. The `main` branch holds production-ready work only, and nothing is merged to it directly.
5. Fill in the pull request template and say what you ran and what the result was.

A maintainer closes the issue once the fix is on `Development` and checked, with a note of the commit and how it was checked.

## Sign-off (DCO)

Akrogon uses the [Developer Certificate of Origin](https://developercertificate.org/), not a CLA. Sign off every commit:

```bash
git commit -s -m "Short description of the change"
```

This adds a `Signed-off-by:` line with your name and email, and states that you have the right to submit the work under the project licence, AGPL-3.0-or-later (see [LICENSE](LICENSE)).

## Using Claude Code

[CLAUDE.md](https://github.com/fkitsantas/AKROGON/blob/Development/CLAUDE.md) gives Claude Code the project context and rules. You are responsible for any change you submit, whoever or whatever wrote it, and it must meet the rules above.
