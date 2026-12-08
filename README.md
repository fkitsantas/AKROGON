# Akrogon

**The Digital Cornerstone of the Lodge**

Akrogon is free, open-source software for running a Masonic lodge. Each lodge installs its own copy, on its own hosting and domain, and keeps its own data.

It is made by the **Akrogoniaios Lithos** project (Ακρογωνιαίος Λίθος, Greek for "cornerstone"), whose home is [akrogon.org](https://akrogon.org). That website is information only. It hosts no lodges, sells nothing and never connects to a lodge's installation, data or bank account.

![Licence: AGPL-3.0-or-later](https://img.shields.io/badge/licence-AGPL--3.0--or--later-blue)
![Status: early development](https://img.shields.io/badge/status-early%20development-orange)

> **Status: early development. Akrogon cannot be used by a lodge yet.**
> Most of Phase 1 is built in the development version: the setup wizard, backup and restore, updates, and signing in as the Administrator. It passes automated tests and runs on one real cPanel host, where testing goes on. The published test versions, marked as pre-releases, do not have these parts yet. Every lodge feature below is **planned**, not built.

## Who it is for

- **Lodge officers** (Secretary, Treasurer, Master and others), many of whom are not confident with computers. The aim is plain words, large buttons and forgiving forms.
- **Members**, who will see meetings, replies and their own details.
- **Developers** who want a clear codebase to help build it.

Akrogon is not affiliated with or endorsed by the United Grand Lodge of England (UGLE) or any other Grand Lodge.

## Planned features

None of these is available yet.

- **Offices and handover:** offices with their own permissions, deputies, tasks and history. When an office changes hands, the new holder gets access and the old holder loses it, while the records stay.
- **Sign-in:** no passwords, using an emailed code. A verified email address alone grants no access.
- **Membership and meetings:** members and contacts, summonses, replies, dining, attendance, minutes and a table plan.
- **Lodge website:** pages, news, events and forms, with themes whose code and CSS can be edited.
- **Mailboxes:** role mailboxes that pass from one officer to the next.
- **Documents and finance:** dues, cash book, expenses, reports and year end.
- **Automation:** reminders and scheduled messages that the lodge sets up itself.
- **Banking and integrations:** bank statement import first, then optional links to the lodge's own bank and other services, each using the lodge's own account.

The full list is in the [product requirements](https://github.com/fkitsantas/AKROGON/blob/Development/docs/product-requirements.md).

## How a lodge will run it

Both routes exist in the development version only. Neither has been followed by a lodge from beginning to end.

1. **cPanel hosting.** The lodge buys ordinary shared hosting that offers Node.js 22.17 or later, and uploads a prebuilt release. No server skills, Docker or command line are meant to be needed.
2. **Docker Compose.** A free route on the lodge's own computer, for lodges with no hosting budget.

The software is free. The lodge will still pay for its own domain name and email, and for hosting if it chooses the cPanel route. There are no fees to the project, no per-member charges and no central account.

## Principles

- Runs on the strictest ordinary target first: cPanel, with no root access, Docker, Redis or permanent background worker.
- Free and open source, with no paid tiers.
- Private by default. No lodge data is sent to the project.
- Set up through the screen, not by editing files. The hosting steps that cannot be avoided are written down one by one.
- Useful without optional extras such as banking, AI or cloud storage.

## Tech stack

Next.js 16 (standalone) and React 19, in TypeScript. MikroORM 7 with MariaDB 10.11 or MySQL 8.4 first, and PostgreSQL as an alternative. Developed on Node.js 26; releases also run on 24 and 22 (22.17 or later).

## Roadmap

No phase has a date. Details are in the [development roadmap](https://github.com/fkitsantas/AKROGON/blob/Development/docs/development-roadmap.md).

| Phase | Scope | Status |
|---|---|---|
| 0 | Hosting pilot | In progress, local containers only |
| 1 | Foundation: setup wizard, backup, update, Docker package | Built, being tested |
| 2 | Sign-in, offices and handover | Started |
| 3 | Website and themes | Planned |
| 4 | Membership and meetings | Planned |
| 5 | Mailboxes | Planned |
| 6 | Documents and finance | Planned |
| 7 | Automation | Planned |
| 8 | Banking and integrations | Planned |
| 9 | Production readiness and security review | Planned |

## Developer quick start

Use Node.js 26. Work happens on the `Development` branch.

```bash
git clone -b Development https://github.com/fkitsantas/AKROGON.git
cd AKROGON
npm ci --ignore-scripts
npm run typecheck
npm run release      # builds dist/akrogon-<version>.zip and checks it
npm test             # needs a release; database tests also need TEST_DATABASES
```

`npm run dev` starts the Next.js development server. Database tests need empty throwaway databases and are skipped without them; see [CONTRIBUTING.md](CONTRIBUTING.md) for how to set them up.

## Documentation

These live on the `Development` branch.

- [Product requirements](https://github.com/fkitsantas/AKROGON/blob/Development/docs/product-requirements.md): what it is and for whom
- [Architecture](https://github.com/fkitsantas/AKROGON/blob/Development/docs/architecture.md)
- [Development roadmap](https://github.com/fkitsantas/AKROGON/blob/Development/docs/development-roadmap.md)
- [Hosting pilot](https://github.com/fkitsantas/AKROGON/blob/Development/docs/pilot/README.md): Phase 0 results and how to try a host
- Guides, written ahead of the first usable version: [install on cPanel](https://github.com/fkitsantas/AKROGON/blob/Development/docs/guides/install-cpanel.md), [update and backup](https://github.com/fkitsantas/AKROGON/blob/Development/docs/guides/update-and-backup.md), [sign-in help](https://github.com/fkitsantas/AKROGON/blob/Development/docs/guides/sign-in-help.md), and [Docker](https://github.com/fkitsantas/AKROGON/blob/Development/docs/docker.md)
- [Security model](https://github.com/fkitsantas/AKROGON/blob/Development/docs/security-model.md)
- [All documents](https://github.com/fkitsantas/AKROGON/tree/Development/docs)
- [Wiki](https://github.com/fkitsantas/AKROGON/wiki)

## Contributing

Contributions are welcome, from code to reading the plans and telling us what a lodge would need. Please read [CONTRIBUTING.md](CONTRIBUTING.md). All work goes to the `Development` branch, and commits are signed off with the Developer Certificate of Origin (`git commit -s`). There is no CLA. To report a problem or suggest something, [open an issue](https://github.com/fkitsantas/AKROGON/issues/new/choose).

Never put real member data or secrets in an issue, test or pull request. Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Contact

For anything that does not belong in a public issue, email [support@akrogon.org](mailto:support@akrogon.org). Please report security problems as described below.

## Security

Please report vulnerabilities privately through a [GitHub security advisory](https://github.com/fkitsantas/AKROGON/security/advisories/new), not in a public issue. See [SECURITY.md](SECURITY.md).

## Licence

AGPL-3.0-or-later. See [LICENSE](LICENSE). In short, a lodge or host that modifies Akrogon and runs it for others must offer those users the source. This is a summary, not legal advice.
