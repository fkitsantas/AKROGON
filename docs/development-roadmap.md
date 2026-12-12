# Development roadmap

**Current phase: 1, foundation.** The owner started it on 7 December 2026, after one real cPanel host passed the automatic checks. The remaining pilot checks continue alongside, and a real LiteSpeed host must be tested before the setup wizard. No phase has an estimate; the scope of one is confirmed when the previous one ends.

**Faster work (8 December 2026).** The owner asked for faster work, so coding of Phase 2 has started while the Phase 1 checks on a real host go on. The rule stays: **no code of a later phase starts before the first working milestone (end of Phase 2) passes on a real host.** On 9 December the owner asked for a team to work on the rest, so code for lodge and chapter ([#93](https://github.com/fkitsantas/AKROGON/issues/93)), the calendar ([#89](https://github.com/fkitsantas/AKROGON/issues/89)) and files ([#94](https://github.com/fkitsantas/AKROGON/issues/94)) is written on branches before that. None of it is merged before the milestone passes. The owner approved two exceptions on 8 December: the throwaway experiments with the theme sandbox ([#69](https://github.com/fkitsantas/AKROGON/issues/69)) and with WordPress block themes ([#70](https://github.com/fkitsantas/AKROGON/issues/70)).

**Order after Phase 2 (owner's decision, 8 December 2026).** The Secretary's work comes before the public website. The phases keep their numbers, because other documents use them:

1. Phase 4, in this order:
   - Craft, Royal Arch or both in one installation: the lodge and the chapter as separate bodies, with their own offices and permissions, and the blue, red and blended members' area ([#93](https://github.com/fkitsantas/AKROGON/issues/93)). First, because everything after it belongs to one of the two. Approved design: [craft-and-royal-arch-design.md](research/craft-and-royal-arch-design.md). Step 3 ([#123](https://github.com/fkitsantas/AKROGON/issues/123), *Implemented*, not *Tested*: type check, lint and the tests that need no database pass, the database tests are written and have not run): setup asks Craft, Royal Arch or both; only the Administrator, with a code from the last 15 minutes, adds, closes or brings back a chapter (no new permission); closing ends the seats and archives the offices at one moment, bringing it back restores the offices and no seats. Step 4 ([#127](https://github.com/fkitsantas/AKROGON/issues/127), *Implemented*, not *Tested*: the database tests are written and have not run): the chapter's 17 starting offices of the Royal Arch are written, with the lodge's, each with a role; the order and names are for the owner to check. The match button is left out. Step 5 ([#137](https://github.com/fkitsantas/AKROGON/issues/137), *Implemented*, not *Tested*: type check, lint and the tests that need no database, build or browser pass; the database tests are written and have not run, and nobody has looked at the pages yet): the red of the chapter, the blend of both with a soft edge or a gold line, amber for errors wherever the red can be on screen, the Lodge, Both, Chapter switch (shown at every width for now), the colour and tag of a record by its body, and emails branded per body. The next step is the sections of the members' area.
   - The calendar of the lodge's meetings, with the work to be done at each ([#89](https://github.com/fkitsantas/AKROGON/issues/89)). It needs only offices. **Implemented**, not **Tested**: the tables, services and screens are on the branch (steps A2 to A4); the database tests have not been run and the browser pass is not done.
   - The Master Elect, who arranges next year's officers for the day of the Installation ([#90](https://github.com/fkitsantas/AKROGON/issues/90)). **Implemented**, not **Tested**: steps B0 to B7 are on the branch, and the rules are in [office-and-handover-model.md](office-and-handover-model.md#the-master-elect-and-the-installation). Step B8: the rehearsal test (`tests/rehearsal-database.test.mjs`, "Installation rehearsal") is written and has not been run yet. Its documents are on this branch. The open questions are in the known limits of that document.
   - Members, with each person's degree and title and the files by degree ([#94](https://github.com/fkitsantas/AKROGON/issues/94)), then the summons and the rest of meetings.
   - The summons of a meeting, the replies, the dinner numbers and attendance ([#146](https://github.com/fkitsantas/AKROGON/issues/146); plan: [plan-summons.md](research/plan-summons.md)). **Implemented**, not **Tested**, tables, permissions (`meetings.summon`, `meetings.attend`), services, the mail job, the screens (summons, reply link, my meetings, replies and dinner numbers, attendance) and a notice to the holders of `meetings.attend` when a member changes an answer; the database tests are written and not run.
   - The door sheet for the Tyler and Inner Guard ([#159](https://github.com/fkitsantas/AKROGON/issues/159); plan: [plan-door-sheet.md](research/plan-door-sheet.md)). **Implemented**, not **Tested**: permission `meetings.door`, a read service, a page and a PDF made on request, never stored; the unit tests pass, the database test is written and not run.
   - Minutes of held meetings with versions and confirmation, and a basic PDF ([#145](https://github.com/fkitsantas/AKROGON/issues/145), [plan](research/plan-minutes.md)). **Implemented** (tables, services, the PDF writer), not **Tested**: the database tests have not been run; screens built (meeting page section, `/minutes`) but not seen in a browser.
2. Phase 5: mailboxes, with the Assistant Secretary's drafts that the Secretary approves.
3. Clearance certificates and the basic templates they need, brought forward from Phase 6. Until the Treasurer's records exist, the Treasurer states on screen whether the Brother is indebted. Plan: `docs/research/plan-clearance.md` (issue 155). Steps 1 to 3 (requests, two permissions, the Treasurer's statement, the screens and the draft-wording certificate PDF, made on demand and never kept) are built; their database tests are written, not yet run. Delivery record and the envelope sheet are next.
4. Phase 3: the public website, its CMS and themes.
5. The rest of Phase 6, then Phases 7 to 9.

Work plans for the four steps of Phase 4 above, in small pull requests: [lodge and chapter](research/plan-lodge-and-chapter.md), [calendar and Master Elect](research/plan-calendar-and-master-elect.md), [members, degrees and files](research/plan-members-and-files.md).

What each office gets is planned in [office-sections-plan.md](research/office-sections-plan.md), and the shared mailbox in [mailbox-approval-design.md](research/mailbox-approval-design.md) ([#86](https://github.com/fkitsantas/AKROGON/issues/86)).

**Guides for lodges:** [install on cPanel](guides/install-cpanel.md), [update and backup](guides/update-and-backup.md), [sign-in help](guides/sign-in-help.md) ([#65](https://github.com/fkitsantas/AKROGON/issues/65)); the Docker route has [its own guide](docker.md).

Each phase ends with tests run, documentation updated and a report covering: completed, verification, architecture changes, outstanding work, risks and next phase. A phase is not complete while any of its [acceptance criteria](acceptance-criteria.md) fails.

## Decisions for approval

**Approved on 7 December 2026:** 1, 2, 4 and 5. **Changed by the owner:** 3, with the design below proposed. **Open:** 6 and 7.

| # | Decision | Options | Recommendation and consequence |
|---|---|---|---|
| 1 | Data layer | MikroORM; Kysely with hand-written migrations | **MikroORM.** It is what makes the requested Entity Framework workflow possible. Cost: two generated migration sets and a smaller community than Prisma |
| 2 | What "supported cPanel" means | CloudLinux Node.js selector with Node 22.17+; any cPanel | **The selector only.** Some cheap hosts will not qualify. Needs two pilot accounts |
| 3 | Themes | Data only; editable template code; WordPress | **Owner's direction:** WordPress-like, with editable code and CSS for the public site. **Proposed design:** Liquid templates, import of WordPress block themes, and one address for the whole site, with public pages sandboxed in the browser. See [theme-strategy.md](theme-strategy.md) |
| 4 | Sign-in | Own small implementation; Better Auth | **Own**, with race tests and an external review |
| 5 | Licence | AGPL-3.0-or-later; AGPL-3.0-only; GPL; MIT or Apache | **AGPL-3.0-or-later with a DCO sign-off.** A lodge or host that modifies Akrogon and runs it for others must offer its source; unmodified use asks little. How the licence applies to themes must be stated before outside contributions. Hard to change after outside contributions. Not legal advice |
| 6 | Banking order | Statement import first; bank link first | **Import first.** Each lodge will link its own account through a provider it signs up to itself, with no Akrogon.org involvement. Import works for every bank now; the link waits until a provider that accepts small lodges is confirmed |
| 7 | Officer session length | 12 hours in total and 1 hour idle; longer | **12 hours and 1 hour, adjustable only to be stricter.** Safer for mailboxes and finance, but a Secretary will enter a code most times they sit down. Passkeys would make this painless |

Decisions 1 to 4 shape Phases 0 to 3 and should be settled before coding. Decision 7 is needed in Phase 1, step 7.

## Phase 0 — Pilot

Guide and results: [pilot/README.md](pilot/README.md). A skeleton app and launcher only: one page, one database write, one migration, one Server Action, one cron tick, one email. Run it on a LiteSpeed host and an Apache/Passenger host and complete the [pilot list](deployment-strategy.md#cpanel-pilot-gate-before-phase-1).

**Exit:** a written result per host and a go, limit or stop decision.

## Phase 1 — Foundation

### Order of steps

Each step can reach a test site through the updater.

1. Make and download a database backup. **Tested** ([#36](https://github.com/fkitsantas/AKROGON/issues/36))
2. Keys made by Akrogon; the list of web addresses (written by the setup wizard, or filled in by a person) and unknown web addresses refused. **Tested** on the built release. On [host 1](pilot/host-1.md) both listed addresses work; a refused address was not tried there ([#40](https://github.com/fkitsantas/AKROGON/issues/40))
3. Jobs and the scheduled tick. **Tested** on all five database versions. The tick and one job ran on host 1 ([#41](https://github.com/fkitsantas/AKROGON/issues/41))
4. Lodge settings and audit history. **Tested** on all five database versions and in a browser, not yet on a real host ([#42](https://github.com/fkitsantas/AKROGON/issues/42))
5. Maintenance mode, with a backup and migrations during an update. After a migration the launcher must not go back to the old release: the site stays in maintenance and offers the backup. **Tested** on all five database versions. On host 1 it applied three migrations in 4 seconds; a failure was not tried there ([#46](https://github.com/fkitsantas/AKROGON/issues/46))
6. Restore, also after a failed migration. **Tested** on all five database versions, with processes killed on the way. A very small backup was restored on host 1; a large one and a failed update were not tried there ([#47](https://github.com/fkitsantas/AKROGON/issues/47))
7. Administrator sign-in, with the smallest part of offices it needs, one guard for every service, the recovery file, and the first Administrator, made by the setup wizard's last step together with the usual offices (#85). **Tested** on all five database versions, and on host 1 with real email, except the recovery file. Built with the recommended answer to decision 7 and with provisional limits, which the owner has not confirmed yet ([#56](https://github.com/fkitsantas/AKROGON/issues/56)). To confirm: session lengths, the recovery file (in the sign-in documents as decision a), and the limits of 60 seconds, 5 an hour and 30 an hour. Left for Phase 2: editable permissions, deputies, seats, transfers, invitations, passkeys, session lengths a lodge can shorten (needs a column). Done in Phase 2: ending outgoing seats before incoming ones in an Installation ([#95](https://github.com/fkitsantas/AKROGON/issues/95), *Tested*); and, *Implemented*: a screen of sessions, the 15-minute rule for sensitive actions (`requireRecentCode()`) and the known browser (#64, #57)
8. Setup code and wizard. **Tested** on all five database versions, not yet from the beginning on a real cPanel or LiteSpeed host, and not with a screen reader ([#60](https://github.com/fkitsantas/AKROGON/issues/60)). Also the Administrator applies waiting database changes from `/updates` with a session alone. Open for the owner: whether setup is closed by the Administrator office having ever had an assignment (as built) or by a permanent marker; PostgreSQL 17 as the minimum version; and the minimum versions generally.

9. The approved look on every existing page, and the members' shell with its menu and `/home` ([#75](https://github.com/fkitsantas/AKROGON/issues/75), [#67](https://github.com/fkitsantas/AKROGON/issues/67)). **Tested** on all five database versions before the last changes of markup and style, and on MariaDB 11.4 after them. On host 1 since 9 December 2026, where only the sign-in page was seen. Not tried in Safari, Firefox, with a screen reader or on a real phone. The offices, handover and notices pages add one line each to `src/modules/offices/menu.ts` and use the parts in `src/app/_ui/parts.tsx`.

10. Automatic updates, also for a release that changes the database ([#169](https://github.com/fkitsantas/AKROGON/issues/169), owner's decision 10 December 2026): the switch on Updates, the tick installs and then applies through the same path as the Apply button, a failure leaves the site on `/maintenance` and emails the Administrators. **Implemented**, unit-tested; database tests written, not yet run.
11. A failed database change rolls back by itself ([#171](https://github.com/fkitsantas/AKROGON/issues/171), owner's decision 10 December 2026, like a code-first Entity Framework app), for the schedule and the Apply button: the checked backup is put back through the restore engine, the previous release returns, the site opens, the Administrators are emailed (schedule). On PostgreSQL each migration is its own transaction. **Implemented**, unit-tested; database tests written, not yet run.
12. Live notices: the people concerned see a notice as it is written, over Server-Sent Events with a polling fallback; recipients by office or permission ([#190](https://github.com/fkitsantas/AKROGON/issues/190), owner's decision 11 December 2026). **Written, not yet run.** A payment notice to the Treasurer is wired when the ledger is built ([#162](https://github.com/fkitsantas/AKROGON/issues/162)).

The Administrator also chooses one of two looks, *Lodge room* or *Daylight* ([#97](https://github.com/fkitsantas/AKROGON/issues/97)); the Royal Arch red comes with #93. *Tested* on all five database versions and in 64 browser pictures, not on a real host. Code that only served copies of 0.0.6 and older was removed ([#100](https://github.com/fkitsantas/AKROGON/issues/100)).

Steps 5 and 6 are in no published version yet. Until a copy runs a version that has them, a database change on it needs a backup made in the hosting control panel.

### Scope

Repository, lint and boundary rules, CI on all five database versions; configuration and keys; MikroORM with both migration sets and the migration lock; release build with the native-file check; Docker Compose package for the free route; setup wizard; lodge settings and domain handling; jobs and tick; backup, restore and the update screen; first Administrator, using the minimum of sign-in.

Repository files: the README, licence, contribution guide with DCO, security policy, code of conduct, issue forms, wiki, linter and automated checks (CI) were brought forward to Phase 0. The installation, backup and sign-in guides are written, in [guides/](guides/install-cpanel.md); they need a real-host run before they count as tested. Architecture decision records start once the decisions above are approved.

### Wizard steps by phase

The wizard grows with the product, and every step can be revisited in Settings.

| Phase | Steps |
|---|---|
| 1 | System checks, database, Administrator (the usual 22 offices of a Craft lodge are added with it, [#85](https://github.com/fkitsantas/AKROGON/issues/85)), lodge name and number, jurisdiction, domain, currency, financial year, timezone, date format, language, system email, file storage, cron |
| 2 | Offices and first assignments (the offices already exist; a person is assigned to each) |
| 3 | Branding and theme |
| 4 | Data import |
| 5 | Role mailboxes |
| 7 | Automation settings |

## Phase 2 — Authentication and offices

Codes, sessions, limits, invitations; offices, permissions, assignments, deputies, seats; transfers with policies, approvals and grouped Installation; office tasks and workspace; audit history; in-app notices. **Recommended straight after: passkeys.**

### First working milestone (end of Phase 2)

On a real cPanel host, a lodge can install Akrogon, complete setup, create its Administrator, set its identity and domain, create an office, assign and invite an officer, have them verify and sign in without a password, reach the right workspace, transfer the office, and confirm that the former holder has lost access while the records remain. **No later phase starts before this passes on the host.**

## Phase 3 — Website and themes

Page-builder accessibility test first. Then pages, blocks, menus, media, news, events, forms, drafts and versions; and themes in the order given in [theme-strategy.md](theme-strategy.md#order-of-work-in-phase-3).

## Phase 4 — Membership and meetings

Members, contacts, candidates, imports and exports; self-service; meeting plan, summons, replies, dining, attendance, minutes, table plan; group email and sent log; basic PDF.

## Phase 5 — Mailboxes

IMAP speed prototype on a real host first. Then configuration, connection test, reading, sending, templates, handover and device instructions.

**Planned** ([#192](https://github.com/fkitsantas/AKROGON/issues/192)): the Administrator may let one person use their own mail client for one mailbox. The grant is a permission for that person, shown once on a confirmed, audited page, and it ends when they leave the office or it is withdrawn. The rules change for this exception is recorded in the mailbox and security documents when they are written (#192).

## Phase 6 — Documents and finance

Ledger design reviewed with a Treasurer first. Then documents, dues, cash book, allocation, expenses, bills, reports, year end; clearance certificates with the UGLE preset reviewed.

**Officer modules** (Almoner, Charity, Ceremonies, ballots, assets) follow, each with its own specification and an on/off switch.

## Phase 7 — Automation

Builder, triggers, conditions, actions, approvals, preview, run history, reminders and scheduled forms. Earlier phases publish the events it listens to, in the same transaction as the change.

## Phase 8 — Banking and integrations

Statement import and matching; provider enquiries; the optional bank link, set up by each lodge with its own provider account; Microsoft 365 mailboxes; S3-compatible storage. Statement import does not depend on Phase 7 and can move earlier if Treasurers need it.

## Phase 9 — Production readiness

Threat-model review, external security review, performance on a 1 GB account, restore drill, upgrade drill with non-technical volunteers, accessibility audit, documentation, release process.

**Before a real lodge uses any phase with real data**, the security, backup and restore checks for that phase must pass. Phase 9 is not permission to skip them earlier.

## Later — phone apps

**Planned** (owner's decision, 11 December 2026), after the web app ([#193](https://github.com/fkitsantas/AKROGON/issues/193)). The phone apps are native, with no web view. Push notices reach them through the encrypted relay designed in [security-model.md](security-model.md#push-relay). The owner pays the store fees when the apps are built: Apple Developer Program 99 USD a year, Google Play 25 USD once.

## Changes from the original brief

| Change | Reason |
|---|---|
| A free route on the lodge's own computer is supported from Phase 1 | Lodges without a hosting budget must be able to use Akrogon |
| Phase 0 added | cPanel behaviour is the largest unknown |
| Updating from inside Akrogon was brought forward from Phase 1 to the pilot | The owner asked for it now. Backup, maintenance mode and automatic migrations stay in Phase 1 |
| Backup, restore and upgrade start in Phase 1 | Migrations on MariaDB and MySQL depend on them |
| Minimum sign-in moves to Phase 1 | The wizard creates the Administrator |
| Statement import comes before the bank link | No provider confirmed yet that accepts small lodges directly |
| The Secretary's work (Phases 4 and 5, and clearance) comes before the website (Phase 3) | The owner wants a useful Secretary first. The public website arrives later |
| Akrogon also serves a Royal Arch chapter, alone or together with its lodge | The owner asked for it on 8 December 2026: some lodges and their chapters share one website |
| Clearance test reworded | UGLE Rule 175 does not allow arrears to block a certificate |
| Themes use editable templates instead of React, and WordPress support is an importer | Prebuilt releases cannot compile components, and Node cannot run PHP |
| Public pages are sandboxed in the browser | The owner chose one address for everything, so theme scripts must be kept away from signed-in sessions another way |
| Meeting plan, dining, contacts, Past Masters board, supplier bills and scheduled forms added | Found in [The Working Tools](feature-comparison.md) |
