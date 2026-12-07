# Feature comparison: The Working Tools and Akrogon

Checked 7 December 2026 from public pages of <https://www.theworkingtools.co.uk> (TWT) only. Nobody signed up, logged in or saw the product running. TWT ships often, so re-check before publishing any comparison.

**Evidence** — **V**: described in detail on a public page (usually its help centre). **C**: only a marketing line or brief changelog mention. **–**: no public evidence found, which does not prove absence.

**Akrogon** — the phase where it is planned (see [development-roadmap.md](development-roadmap.md)). *Nothing in Akrogon is implemented yet.* **Added** marks scope that was not explicit in the original brief and comes from this research.

Paths in the Source column follow the TWT base URL.

## Membership and candidates

| Feature | TWT | Source | Akrogon |
|---|---|---|---|
| Member records: contacts, status, Grand Lodge ID, dietary needs | V | /help/members | 4 |
| Dated Masonic career, proposer and seconder, joining type | V | /help/members | 4 |
| Leaving reasons and dates (resigned, ceased, excluded, deceased) | V | /help/members | 4; clearance depends on it |
| Separate contacts: visitors, sister lodges, charities | V | /help/members | 4 **Added** |
| Bulk edit, soft delete and restore | V | /help/members | 4 |
| CSV import, re-import matched on email | V | /help/tools | 4 |
| Import from UGLE Hermes | C, format undocumented | /news/developer-diary-15-sep-26 | Later; needs a real export to design against |
| Printable member and candidate dossiers | V | /help/members, /help/tools | 4 |
| Tags and custom fields | V, up to 3 fields | /help/tags, /help/setup | 4 |
| Past Masters board and Founders roll | V | /help/unit | 4 **Added**, from office history |
| Candidate tracker: Lead, Potential, Proposed, Balloted, Waiting, Closed | V | /help/tools | 4 |
| Convert candidate to member | V | /help/tools | 4 |
| Member self-update, approved by an officer | V, by emailed form | /help/tools | 4, by signed-in profile |
| General member login or portal | – | | 2 and 4 |

## Meetings

| Feature | TWT | Source | Akrogon |
|---|---|---|---|
| Events and recurring patterns ("third Friday of September") | V | /help/events, /help/unit | 4 |
| One plan producing running order, summons and minutes | V | /help/event-planner | 4 **Added**; adopt as the core meeting model |
| Agenda templates and bundles | V | /help/event-planner | 4 |
| Block-based summons designer, A5/A4 booklet | V | /help/summons-creator | 4 template-based; designer later |
| Summons blocked while placeholders are unresolved; published PDF is a snapshot | V | /help/summons-creator | 4 **Added** |
| Invitations, personal reply links, reminders, reply cut-off | V | /help/events | 4; automated reminders in 7 |
| Reply notifications: daily, per reply or off | V | /news/developer-diary-15-sep-26 | 4 |
| Reminders and a 90-day planner of events, birthdays and anniversaries | V | /help/reminders, /help/setup | 4 tasks and dates; 7 automated |
| Calendar files | V | /help/events | 4 |
| Planned and confirmed attendance kept apart | V | /help/events | 4 |
| Dining, menus, dietary and kitchen totals | V | /help/events | 4 **Added** |
| Table plan with drag and drop, place cards | V | /help/table-planner | 4, with a keyboard-usable equivalent |
| Minutes with attendance and signature lines | V | /help/event-planner | 4 |

## Finance

| Feature | TWT | Source | Akrogon |
|---|---|---|---|
| Financial years, close, roll forward, auditor's report | V | /help/treasurer | 6 |
| Dues levels, pro-rata, batch invoices, reminders | V | /help/treasurer | 6 |
| Prepaid credits and refunds | V | /help/treasurer | 6 |
| Supplier bills | V | /help/treasurer | 6 **Added** |
| Bank accounts, manual transactions, reconcile flag, transfers | V | /help/treasurer | 6 |
| Arrears ageing, P&L, bank summary, balance sheet | V | /help/treasurer, /help/reports | 6 |
| Expense claims with receipts and approval | V | /help/tools | 6 |
| Online member payments | Stated as not built | /news/developer-diary-17-dec-26 (published 4 Dec 2026) | Not planned |
| Bank statement import and suggested matching | – | | 8, or earlier; see roadmap |
| Link the lodge's own bank account | – | | 8, provider to be confirmed; see [technical-risks.md](technical-risks.md) R12 |
| Gift Aid | – | | Out of scope until a lodge shows the need |

## Officers and governance

| Feature | TWT | Source | Akrogon |
|---|---|---|---|
| Almoner: welfare cases, support log, family contacts with consent | V | /help/members | After 6, separately restricted |
| Welfare excluded from general search, exports and reports | V | /help/members | Same, enforced on the server |
| Ceremony roles, planned and confirmed performers | V | /help/events | After 6 |
| Ritual competence: who knows what | V | /help/reports | After 6 **Added** |
| Charity tracker: target, donations | V | /help/tools | After 6 |
| Ballots: named or anonymous, single-vote links | V | /help/tools | After 6. Must not be presented as a constitutionally valid ballot |
| Assets: value, insured value, custodian | V | /help/tools | After 6 |
| By-laws editor | V | /help/unit | A document template |
| Role Swapper at Installation, keeping past service | V | /help/tools | 2; Akrogon's transfer is the core feature |
| Formal handover to a successor | C, steps not public | /news/developer-diary-7-jan-2026 | 2 |

## Documents, communication and reports

| Feature | TWT | Source | Akrogon |
|---|---|---|---|
| Document archive with links to records | V, 500 MB per lodge | /help/documents | 6; limited only by the host |
| Group email with templates and individual sends | V | /help/tools | 4 and 5 |
| Sent log with per-recipient status, resend | V | /help/tools | 4 |
| Forms: no-login links, schedules, chasers | V | /help/tools | 3 public forms; 7 scheduled **Added** |
| Standard reports and a report builder | V | /help/reports | 4 and 6 standard; builder later |
| Role mailboxes (IMAP) inside the app | – | | 5 |
| Clearance certificates | – | | 6 |
| Trigger, condition and action automation builder | – | | 7 |

## Roles, platform and cost

| Topic | TWT | Source | Akrogon |
|---|---|---|---|
| Access | One Lodge Owner plus invited Delegates with permission sets | /help/delegates | Persistent offices that transfer |
| Multi-unit and Province roll-up ("Overseer") | V | /help/overseer | Out of scope: each lodge is independent |
| Other Orders | V, 27 bodies | /orders | Configurable offices and wording |
| Public website | "Next Meeting" widget only (C) | /news/developer-diary-17-dec-26 | 3, full CMS |
| Hosting | Vendor-hosted; "servers are located in the UK" | /gdpr | Self-hosted |
| Price | £5 a month per lodge, £3 per additional lodge | /pricing | Free; the lodge pays its own host |
| 2FA or passkeys, public API | – | | Passkeys recommended after Phase 2 |

## User roles in The Working Tools

One **Lodge Owner** holds the account. **Delegates** are free, unlimited, have their own logins and get a permission set per lodge ([/help/delegates](https://www.theworkingtools.co.uk/help/delegates)).

| Area | Permission levels | Officers it serves |
|---|---|---|
| Members | View / create and edit / delete | Secretary, Membership Officer |
| Events | View / create and edit / delete | Secretary, Director of Ceremonies |
| Documents | View / create and edit / delete | Secretary |
| Treasurer | View / manage | Treasurer |
| Welfare | View / edit, isolated from the rest | Almoner |
| Reports | View | Any |
| Tools (candidates, ballots, charity, assets, expenses, email) | View / send emails | Secretary, Charity Steward, others |
| Settings | Manage delegates / manage permission sets | Owner or a trusted delegate |

The help pages list no separate permission for charity, ballots or assets. Members themselves mostly act through emailed links. Akrogon differs by attaching permissions to offices, so they move at handover.

## Workflows described publicly

| Workflow | Steps in The Working Tools | Akrogon |
|---|---|---|
| Meeting | Create event → plan items → design and publish summons → invite → replies, dining and menu → remind → table plan → confirm attendance and performers → publish minutes | 4 |
| Candidate | Lead → Potential → Proposed → Balloted → Waiting → convert to member, or Closed | 4 |
| Dues | Set levels → assign → create year → batch invoices with credits applied → send → remind → record payment → reconcile | 6 |
| Year end | Auditor's report → CSV pack → upload signed copy → close and roll forward | 6 |
| Expense claim | Add with receipt → submitted → approved → reimbursed | 6 |
| Member data refresh | Send form → date-of-birth check → member edits → officer approves and applies | 4, signed in |
| Almoner return | Scheduled form → due date → chasers → submission → alert if critical | After 6, with 7 |
| Ballot | Draft → open → invite → vote once → close → result | After 6 |
| Installation | Set outgoing roles to past → add new roles | 2, grouped transfer |
| Import | Example CSV → fill → upload → warnings → bulk tidy-up | 4 |

## What this means for Akrogon

1. **TWT is strong in meetings and treasurer work.** Matching it there is most of the effort in Phases 4 and 6.
2. **Akrogon's clearest differences** are the lodge owning its installation, offices that transfer with their records, role mailboxes, a real website and automation.
3. **Adopt "plan once, produce three documents".** It removes the most repeated work for a Secretary.

## UGLE context

- **Clearance, Rule 175:** a lodge "shall grant a Certificate free of charge" on request, stating indebtedness ([Book of Constitutions 2026](https://www.ugle.org.uk/sites/default/files/media/file/boc-craft-rules-2026-nov2026_0.pdf)). 2020 provincial guidance says arrears are no ground for refusal ([West Lancashire](https://www.westlancsfreemasons.org.uk/wp-content/uploads/2020/03/Clearance-Certificate.pdf)).
- **Hermes** was introduced as removing the need for clearance certificates ([UGLE, 2020](https://www.ugle.org.uk/sites/default/files/media/file/hermes-intro-for-secretaries-scribes.pdf)), yet Rule 175 remains. Akrogon assumes neither route.
- **Returns** (Rules 146, 147, 151) were due to start moving from Hermes to Portal in 2026 ([Lincolnshire](https://www.lincolnshirefreemasons.org/step-aside-hermes-here-comes-portal/)); completion is unconfirmed. Akrogon prepares figures for returns and does not submit them.

## Not inspected

Anything behind login (including the feature board), setup of ceremonies and rituals (the help page says "coming soon"), video tutorials, and reviews on sites that refused automated access.
