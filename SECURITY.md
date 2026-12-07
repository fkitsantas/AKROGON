# Security policy

Akrogon is in early development. Please read this page before you report a problem or test anything.

## Supported versions

No supported release exists yet. Work happens on the `Development` branch. `main` will hold production-ready releases once there are any, and this section will then list which versions receive security fixes.

**Do not put real lodge data into Akrogon yet.** Treat every build as a test.

## Reporting a vulnerability

Report it privately through GitHub: **[report a vulnerability](https://github.com/fkitsantas/AKROGON/security/advisories/new)**.

Please do not open a public issue or pull request about it. If you cannot use GitHub, email [support@akrogon.org](mailto:support@akrogon.org) to ask for another private way to report, and leave the details out of that first message.

Include:

- what the problem is and what an attacker could do with it
- the version, commit or branch, and your set-up (hosting, Node.js version, database)
- steps to reproduce it on your own copy
- a suggested fix, if you have one

Never send real member data, passwords, secrets or tokens. Use made-up data. If you come across real data by accident, stop, do not keep a copy, and tell us only that it happened.

## What happens next

Akrogon has one volunteer maintainer at present. These are targets, not guarantees:

- acknowledge your report within 7 days
- give you a first assessment within 14 days
- fix confirmed problems as soon as practical, most serious first, and keep you informed

We will credit you in the published advisory if you wish. There is no bounty.

## Coordinated disclosure

Please give us up to 90 days to fix a problem before you make it public. We will tell you if we need longer. We will publish an advisory when a fix is available, or earlier if the problem is already being exploited.

## Scope

**In scope:** the code, build scripts, default configuration and installation instructions in this repository, including unsafe use of a third-party package.

**Out of scope:**

- Any live installation that is not yours. Each lodge runs its own, so test your own copy.
- Flooding a site with traffic, social engineering and physical attacks.
- Weaknesses in a hosting company's systems or in a lodge's own settings.
- Automated scanner reports with no demonstrated impact.

## Good-faith research

If you follow this policy, we will treat your research as good-faith work and will not take action against you. We cannot speak for hosting companies, lodges or anyone else, and this policy does not change the law.

## Known limits

Some limits are known and documented in the [security model](https://github.com/fkitsantas/AKROGON/blob/Development/docs/security-model.md). If you think one of them is a mistake, please report it.
