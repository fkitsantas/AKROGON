# Product requirements

| Name | Use |
|---|---|
| **Akrogoniaios Lithos** (Ακρογωνιαίος Λίθος) | The project, whose home is <https://akrogon.org> |
| **Akrogon** | The software the project makes, which each lodge installs for itself |
| **The Digital Cornerstone of the Lodge** | The tagline |

Akrogon is a free, open-source, self-hosted system for running a Masonic lodge. Each lodge installs its own copy and owns its data, domain and backups. <https://akrogon.org> is the website of the Akrogoniaios Lithos project only: information, documentation and downloads. It hosts no lodges, sells no services and has no connection to any lodge's installation, data or bank account.

**This document says what and for whom.** How is in [architecture.md](architecture.md), when in [development-roadmap.md](development-roadmap.md), and how we know it works in [acceptance-criteria.md](acceptance-criteria.md).

## People

| Who | Needs |
|---|---|
| Administrator | Install, configure, upgrade and back up without programming |
| Secretary | Members, meetings, summonses, minutes, correspondence, certificates |
| Treasurer | Who has paid, who owes, what needs review |
| Master and other officers | Their tasks and a clean handover |
| Almoner | Private welfare records |
| Member | Meetings, replies, own details, own balance |
| Website visitor | Who the lodge is and how to enquire |
| Contributor | A clear codebase and theme format |

Many users are not confident with computers. Plain words, large targets and forgiving forms matter more than density.

## Principles

1. Runs on ordinary cPanel hosting: no root, Docker, Redis or permanent worker.
2. Free and open source, with no paid tiers, per-member fees or central account. A lodge either pays a host of its choice or uses a supported free route.
3. Private by default. No lodge data goes to the project.
4. Configured in the interface. The unavoidable hosting steps are documented one by one.
5. Useful without optional services: banking, AI and cloud storage are extras.

## Requirements

"Phase" is where it is planned. Built so far: the Phase 0 pilot and most of Phase 1 (setup, backup, restore, updates, maintenance mode, Administrator sign-in). See [development-roadmap.md](development-roadmap.md) for the state of each step.

| ID | Requirement | Phase |
|---|---|---|
| **Platform** | | |
| P1 | Installation wizard with system checks and actionable errors | 1 |
| P2 | MariaDB/MySQL first; PostgreSQL as an alternative | 1 |
| P3 | Code-first models with generated migrations, applied by the app | 1 |
| P4 | Lodge identity, jurisdiction, domain, currency, financial year, timezone, date format, language; all editable later | 1 |
| P5 | Backup, restore and upgrade by an Administrator | 1, hardened in 9 |
| P5a | Akrogon updates itself from signed releases with one button, or automatically if the lodge chooses, with no file handling | Pilot now; backup and migrations in 1 |
| P6 | Scheduled work through cron | 1 |
| P7 | At least one supported route with no hosting fee, on the lodge's own domain, with a step-by-step guide | 1 |
| P8 | Move an installation between supported routes by backup and restore | 1 |
| **Access** | | |
| A1 | Passwordless sign-in by email code; one form for login and registration | 2 |
| A2 | A verified email grants no access by itself | 2 |
| A3 | Configurable offices with permissions, holders, deputies, tasks and history | 2 |
| A4 | Transfer of an office with approvals, acceptance, audit and immediate loss of access | 2 |
| A5 | Audit history | 2 |
| A6 | Passkeys for officers | Recommended after 2 |
| **Website** | | |
| W1 | Pages, menus, media, news, public events, forms, SEO, drafts, versions, preview | 3 |
| W2 | Visual page builder needing no code | 3 |
| W3 | Starter pages: Home, About, History, What We Do, News, Events, Contact, Enquire, Members Login | 3 |
| W4 | Ten complete, distinct, accessible themes | 3 |
| W5 | WordPress-like themes for the public site: editable code and CSS, starter kit, validation, preview, installation and versioning | 3 |
| W7 | Import WordPress block themes as far as they can be converted | 3, prototype first |
| W6 | Private records can never appear on the public site | 3 |
| **Membership and meetings** | | |
| M1 | Member records with configurable fields, statuses, history, search, import, export, reports | 4 |
| M2 | Candidates, joining members, resignations, suspensions, transfers | 4 |
| M3 | Member self-service with officer approval | 4 |
| M4 | One meeting plan producing running order, summons and minutes | 4 |
| M5 | Invitations, replies, attendance, dining, table plans | 4 |
| **Mailboxes** | | |
| B1 | Office mailboxes over IMAP and SMTP with connection test and encrypted credentials | 5 |
| B2 | Read, reply, forward, folders, search, attachments, templates, signatures | 5 |
| B3 | Mailbox handover and device setup instructions | 5 |
| **Documents and finance** | | |
| D1 | Private documents with permissions, search, categories, versions, retention | 6 |
| D2 | PDF generation from templates | Basic in 4; full in 6 |
| D3 | Clearance certificates with configurable rules and a UGLE preset | 6 |
| F1 | Dues, charges, invoices, receipts, cash book, allocation, credits | 6 |
| F2 | Expenses, reimbursements, supplier bills, budgets | 6 |
| F3 | Arrears, reports, year end, corrections by reversal | 6 |
| F4 | Statement import and suggested matches | 8 |
| F5 | Optional bank link: a lodge connects its own bank account from its own installation, through a provider it signs up to itself | 8, provider to be confirmed |
| **Automation and communication** | | |
| U1 | Trigger, condition, action builder with approval, preview, logs, retries and duplicate prevention | 7 |
| U2 | Email and in-app notifications, announcements, preferences, delivery log | Basic in 2 and 4; full in 7 |
| **Officer modules** | | |
| O1 | Almoner, Charity Steward, Director of Ceremonies, ballots, assets | After 6; each with its own short specification |

## Quality

- **Accessibility:** WCAG 2.2 AA as the target, including the page builder and table planner. Every drag action has a keyboard alternative.
- **Mobile first**, and usable on slow connections.
- **Look:** calm, architectural, trustworthy. Few Masonic symbols. No UGLE branding without permission.
- **Plain language** in errors, always with the next step.

## Not in scope

Hosting lodges centrally; provincial roll-up; taking card payments; submitting returns to Hermes or Portal; legally valid electronic signatures; SMS; claims of legal compliance. Native phone apps come later, after the web app ([#132](https://github.com/fkitsantas/AKROGON/issues/132), [#193](https://github.com/fkitsantas/AKROGON/issues/193)).

## Assumptions

- One installation serves one lodge. *Planned* ([#93](https://github.com/fkitsantas/AKROGON/issues/93)): a Craft lodge, a Royal Arch chapter, or a lodge and its chapter together.
- The first users are English-speaking UK lodges. Nothing in the data model requires UGLE.
- A lodge has one person willing to follow a step-by-step hosting guide.
- Lodges are small, up to a few hundred members. Scale is not a design driver.
