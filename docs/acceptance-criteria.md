# Acceptance criteria

**No phase has been completed yet.** Phase 1 is the current phase and the Phase 0 host checks continue alongside it (see [pilot/README.md](pilot/README.md)); coding of Phase 2 has also begun (see [development-roadmap.md](development-roadmap.md)). A feature is complete only when its behaviour, security, persistence, tests and documentation are done.

**Status words:** *Planned*, *Partially implemented*, *Implemented* (code exists), *Tested* (automated tests pass on the supported databases), *Blocked*, *Unsupported*.

**DB** means it runs on every supported database. **Host** means it is checked on a real cPanel account.

## Critical scenarios

| # | Scenario | Phase | How |
|---|---|---|---|
| C1 | A signed-out or unauthorised user cannot reach any members' page, action or file | 2 | Every route and service called without permission |
| C2 | Verifying an email gives no lodge access | 2 | End to end |
| C3 | A former officer loses access on their next request after a transfer, including in open tabs | 2 | End to end, DB |
| C4 | Office records are unchanged after a transfer | 2 | DB |
| C5 | Past actions still show the original person and office | 2 | DB |
| C6 | Nobody can open a mailbox of an office they do not hold, including the Administrator who configured it | 5 | Service and end to end |
| C7 | Mailbox credentials never appear in any response, page, log or error | 5 | A marker password searched for in all output |
| C8 | An uncertain payment match is never allocated without a person | 8 | Service |
| C9 | A certificate cannot be issued while a condition set to *block* is unmet. Under the UGLE preset, arrears are stated and do not prevent issue | 6 | Service and PDF text |
| C10 | Private documents cannot be fetched without permission, even with the exact address | 6 | End to end |
| C11 | Every transfer step is in the audit history | 2 | DB |
| C12 | Migrations work from empty and from the previous release with data | 1 | DB, in CI |
| C13 | The wizard completes on a supported cPanel host | 1 | Host. *Implemented*, not *Tested*: it has not run on a real cPanel or LiteSpeed host |
| C14 | A backup restores into an empty installation with matching records and files | 1 | DB and Host |
| C15 | Overlapping ticks run a scheduled action once | 1 and 7 | DB, two runners |
| C16 | No public page, block, feed or form can return a private record | 3 | Import rule and end to end with marked private data |

## Phase 0

- Each item in the pilot list has a recorded result on both hosts.
- A Server Action redirect does not send a cookie to a local port on either host.

## Phase 1

- The release zip has no native files and no secrets, and runs from a moved folder.
- Setup cannot start without the setup code, or run twice. *Tested* ([#60](https://github.com/fkitsantas/AKROGON/issues/60)): automated tests on all five database versions, with processes killed between writes; not run on a real host.
- Each failed system check names the problem and the fix.
- Two simultaneous migration runs: one works, the other waits or stops cleanly.
- A migration made to fail on MariaDB leaves the site in maintenance mode, and the guided restore recovers it. *Maintenance mode*: tested on MariaDB, MySQL and PostgreSQL, with a failed migration and with killed processes. *Guided restore*: *Tested* from the `/maintenance` page on all five database versions, with processes killed at several points of the restore and a failed first installation. Not yet on a real host.
- A change to models without a migration fails CI.
- A request with an unknown host is refused and never appears in a link. *Implemented*: refused on a page, a route handler, a Server Action and a static file; nothing links to the host yet.
- The Docker package installs on a clean computer from the guide alone, on x86-64 and Arm, and is reachable on the lodge's domain through the tunnel with no open router ports. *Partially implemented*: `npm run test:docker` builds and runs it on Arm, runs the pilot checks, an update and going back; GitHub runs it on x86-64. No person has followed the guide on a clean computer, and the tunnel has never been run.
- A backup from cPanel restores into the Docker package, and the reverse.
- A job whose runner died is picked up after its lease ends. *Tested*
- The Administrator signs in with an emailed code, or through the recovery file, and every service behind backups, updates, settings, the history and database changes refuses a person without an active office assignment, at once when it ends. *Tested* ([#56](https://github.com/fkitsantas/AKROGON/issues/56)): automated tests on MariaDB 10.11 and 11.4 (snapshot isolation on), MySQL 8.4 and PostgreSQL 17, not on a real host and not with real email. Session lengths, the recovery file and the limits are provisional until the owner confirms them.
- 20 parallel wrong guesses use at most 5 attempts, two correct codes in parallel give one session, and the limits hold under parallel requests. *Tested* (same tests).
- The Administrator chooses one of two looks (*Full colour*, the default, or *Original*) for the whole installation on the settings page ([#97](https://github.com/fkitsantas/AKROGON/issues/97), the lodge's part). *Tested*: the contrast of both looks, light and dark, and the rules (`tests/ui-contrast.test.mjs`, `tests/look.test.mjs`); the pages, the saving, the history entry and the backup (`tests/look-database.test.mjs`, `tests/restore.test.mjs`) on all five database versions; 64 browser pictures. Not tried on a real cPanel host, with a screen reader or in Safari or Firefox. The red of the Royal Arch comes with [#93](https://github.com/fkitsantas/AKROGON/issues/93).
- Setup creates the usual offices of a Craft lodge in the same transaction as the first Administrator ([#85](https://github.com/fkitsantas/AKROGON/issues/85)). *Tested* on all five database versions; not from the beginning on a real host.
- Pages are sent with `Cache-Control: no-transform`, so that Cloudflare leaves email addresses alone ([#101](https://github.com/fkitsantas/AKROGON/issues/101)). *Tested*, and checked live on the owner's test site.
- The pilot secret opens backups, updates, settings and database changes only while nobody holds the Administrator office, and never when the database cannot answer. *Tested* (same tests).
- Restoring a backup removes every session. *Tested* (same tests).
- Every page of the members' area, setup, sign-in, maintenance and the host checks has the approved look ([#75](https://github.com/fkitsantas/AKROGON/issues/75)): one stylesheet, no inline style, solid surfaces for reduced transparency, more contrast and browsers without blur. *Implemented*; the contrast of every pair is calculated by a test (*Tested*, no browser). Seen in a browser on a local copy only, not with a screen reader, not on a real host.
- The members' menu is the sum of the permissions of all the person's offices, each link once, in a fixed order; a stranger sees no menu and no name. *Tested* in the menu function; the pages are *Implemented* and their tests are written for the database job and not yet run ([#75](https://github.com/fkitsantas/AKROGON/issues/75)). Deputies and several seats come with the offices branch and must be tested again after it.

## Phase 2 and the first milestone

Performed by a person on a real cPanel host, and also automated:

1. Install Akrogon.
2. Complete the wizard.
3. Create the Administrator.
4. Set lodge identity and domain.
5. Create an office.
6. Assign an officer.
7. Invite them.
8. They verify their email.
9. They sign in without a password.
10. They see the right workspace and nothing else.
11. Transfer the office to another user.
12. The former holder is refused.
13. The office's tasks and history are intact.

Also:

- Codes: expired, reused, replaced, wrong browser and sixth attempt all fail; 20 parallel guesses never exceed five attempts (DB).
- Known and unknown addresses get the same response.
- Two transfers of one office at once: exactly one completes (DB).
- A failure injected at each step of completion leaves the original holder in place (DB).
- The last Administrator cannot be removed.
- A grouped Installation completes fully or not at all, and ends every outgoing seat before it starts the incoming ones ([#95](https://github.com/fkitsantas/AKROGON/issues/95)). *Tested* on all five database versions; not on a real host.

## Phase 4: calendar and Master Elect (status)

Written ahead of the phase, on branches, and not merged before the first milestone passes (see [development-roadmap.md](development-roadmap.md)). Database tests for both are written and have not been run. No browser pass, no screen reader, no phone and nothing on a real host has been done.

| Item | Status |
|---|---|
| Calendar: meetings by month and as a list, the season pattern shown before it is saved, the work to be done at each meeting, warnings that name their rule ([#89](https://github.com/fkitsantas/AKROGON/issues/89)) | *Implemented*, not *Tested* |
| Master Elect: set by the Worshipful Master or the Secretary (the First Principal or the Scribe E. in a chapter); arranged by the Master Elect; takes effect at the Installation meeting's planned end, or at once when it is marked held; moving the meeting moves it ([#90](https://github.com/fkitsantas/AKROGON/issues/90)) | *Implemented*, not *Tested* |
| Master Elect: the Administrator sets or arranges only while the seats it needs are empty, with a reason; the Secretary may cancel the plan | *Implemented*, not *Tested* |
| Master Elect: nobody is asked to accept an office; each person gets a welcome email that gives no access; a replaced person is told | *Implemented*, not *Tested* |
| A full Installation rehearsal, through the mail and the date, with the clocks changing ([#90](https://github.com/fkitsantas/AKROGON/issues/90), step B8) | *Implemented*: the test is written (`tests/rehearsal-database.test.mjs`) and has not been run; it is *Tested* only when it passes on both database families |
| A real Installation with real mail, a real cron and a real clock change | *Planned*: needs a real host |

## Phases 3 to 8

Detailed when each phase starts. Already fixed:

- **3:** every page type renders in all ten themes; switching themes changes no content; a page can be built using only a keyboard; a hostile theme script, with an officer signed in on the same address, cannot read or change anything in the members' area in Chrome, Safari or Firefox; a broken template falls back to a working page and can be restored in one click; a template cannot reach unpublished data; automated accessibility checks pass.
- **4:** a published summons does not change when its meeting does; importing the same file twice creates no duplicates; members see only what their permissions allow.
- **5:** a hostile test email runs no script and loads nothing remote; a killed send is marked uncertain and not repeated; after handover the new holder sees earlier correspondence.
- **6:** posted entries cannot be changed through any service; allocations never exceed a payment; balances equal the sum of entries.
- **7:** a preview sends nothing; an automation cannot do what its owning office could not; disabling one stops queued runs.
- **8:** importing a statement twice adds nothing; every suggested match shows its reasons.

## Phase 9

- Threat-model and external reviews done, with no open high-severity findings.
- A non-technical volunteer installs, upgrades and restores using only the documentation.
- Works within a 1 GB cPanel account with realistic data.
