# Plan: the Treasurer's ledger (Phase 6, step S6)

Status: design for review. Nothing is built. The roadmap and `docs/architecture.md` ("Finance") say a real Treasurer must review this design before any finance code is written. Section 12 lists the questions for that review. The rules text is in `docs/research/office-sections-plan.md` (Treasurer, "Dues and standing", S6); this plan does not copy it. Clearance is in `plan-clearance.md` on branch `feature/clearance`.

## 1. Goal and limits

A small UK lodge and its chapter each keep their own books. The Treasurer can:

- raise subscriptions and other charges;
- record what is paid, by bank, cash or cheque;
- see who owes what;
- keep a cash book for each bank account and the cash tin;
- close the year and hand the auditors a pack;
- answer one narrow question for other offices: "is this Brother indebted, and to what date?"

This is not a full accounting package. The design takes the smallest model that gives a true cash book, a true member ledger and an honest year-end pack.

Out of scope:

- VAT, payroll and invoices to the public;
- a bank feed (none confirmed, risk R12);
- paying money out of a bank from Akrogon;
- submitting returns (146, 147, 149) to Grand Lodge or Province.

Akrogon records and reports. It moves no money.

## 2. Principles (from the project rules)

1. Two bodies, two sets of books. Every table has `body` (`lodge` or `chapter`). Nothing is ever summed or matched across bodies. A person who belongs to both has a separate ledger in each.
2. Money is a `bigint` in minor units. The currency is the installation's (`installation_settings`) and is not stored per row. Dates are `YYYY-MM-DD` days in the lodge's zone. Instants are UTC to the millisecond. Ids are UUIDs made in the app.
3. Posted rows are never edited or deleted. A correction is a new row that reverses the old one and points to it with `reverses_id`. This follows `docs/architecture.md`.
4. Every service function checks its permission itself, inside the transaction, after taking its locks. The audit entry is written in the same transaction. Audit words never carry amounts, names or bank text.
5. Plain uuid columns, no foreign keys (`docs/database-strategy.md`). The services keep the links right.
6. "Only one" rules use a unique key over a nullable marker. Checks say `is not null` explicitly.
7. Every table must be in the backup. The existing test that compares tables will catch a miss.
8. Nothing important is in memory. Imports and batches run as rows in `jobs` when they are large.
9. Server Actions never call `redirect()` and never close over secrets.
10. Money records belong to offices. Each row keeps `created_by_user_id` and `created_by_office` (the person and the seat he acted in).

## 3. Words used

- Charge: money a member owes the body (a subscription, a dinner, a fee).
- Payment (member payment): money a member gives the body.
- Allocation: the part of one payment set against one charge.
- Cash book: the dated list of money in and out of each account, bank or cash.
- Account: a bank account or the cash tin.
- Head: the label that groups income or spending in the accounts ("Subscriptions", "Hall hire").
- Fund: a pot kept apart (general, charity, benevolent, dining). Rule 153(e) says the other funds follow the same accounts and audit.
- Reversal: a new row that undoes an earlier one. It never changes the earlier row.

## 4. Model

Eleven tables. All have `id` (uuid), `body`, `created_at`, `created_by_user_id` and `created_by_office` unless a row says otherwise. Every `body` column has a check `body is not null and body in ('lodge','chapter')`.

### 4.1 Setup

`finance_funds`
- `id`, `body`, `name` (120), `kind` (`general`, `charity`, `benevolent`, `dining`, `other`), `closed_on` (day, nullable).
- Unique: `(body, name)`.
- Each body gets a general fund on first use. The Treasurer adds others.

`finance_heads`
- `id`, `body`, `name` (120), `side` (`income`, `expense`), `fund_id`, `kind` (`subscription`, `joining_fee`, `dining`, `other`), `closed_on` (nullable).
- Unique: `(body, name)`.
- The `kind` lets the ledger find "the subscription head" without guessing names.
- Seeded by the first-use screen with a short list the Treasurer edits: Subscriptions, Joining fees, Dining income, Donations, Charity collections, Hall rent, Dining costs, Per capita fees to Grand Lodge and Province, Insurance, Regalia, Sundries.

`finance_accounts`
- `id`, `body`, `name` (120), `kind` (`bank`, `cash`), `fund_id` (nullable: the fund the account belongs to, if only one), `opening_balance` (bigint, may be negative), `opening_on` (day), `closed_on` (nullable), `last_four` (varchar 4, nullable, to tell two accounts apart in the import screen; never the full number).
- Unique: `(body, name)`.
- Sort code and account number are not kept (see section 10).

`finance_years`
- `id`, `body`, `starts_on`, `ends_on`, `status` (`open`, `closed`), `closed_at`, `closed_by_user_id`, `closed_by_office`, `closing_note` (500, nullable), `closing_snapshot` (text JSON: the totals and balances as they stood at close; no names).
- Unique: `(body, starts_on)`.
- Checks: `ends_on > starts_on`; `status` in the two words; closed fields set only when closed.
- Two years of one body must not overlap and must follow on. The service checks this; there is no database constraint for it.
- The financial year is the by-law's subscription year (it comes from the lodge-year calendar, S7).

`finance_rates` (dues levels)
- `id`, `body`, `year_id`, `name` (120: "Full member", "Joining member", "Country member", "Over 80, reduced"), `amount` (bigint, `>= 0`), `head_id` (the income head), `kind` (`subscription`, `joining_fee`, `other`), `by_law_note` (200, nullable).
- Unique: `(year_id, name)`.
- Rule 145 says the same subscription for the same privileges. A reduced rate needs a by-law note.
- A person is put on a rate per year by `finance_member_rates` (see 4.2). The default rate comes from the membership's status (honorary and so on).

`finance_settings`
- One row per body (`slot` 1 or 2, as `lodge_settings`).
- `version`, `due_day_of_year_start_days` (int: days after year start that dues fall due; default 0), `reminder_days` (text JSON list: for example `[30,60,90]`), `secretary_sees_amount` (boolean, default false), `master_sees_names` (boolean, default false), `payments_need_second_approver_over` (bigint, nullable, minor units), `auto_allocate` (boolean, default false: the rule in `docs/architecture.md`, "nothing is allocated automatically unless the lodge turns that rule on").
- `version` is for optimistic locking, as other settings forms.

### 4.2 Receivables (the member ledger)

`finance_member_rates`
- `id`, `body`, `year_id`, `person_id`, `rate_id`, `reason` (200, nullable).
- Unique: `(year_id, person_id)`.
- One rate per person per year. The service refuses a person who has no membership in the body.

`finance_charges`
- `id`, `body`, `person_id`, `year_id`, `head_id`, `kind` (`subscription`, `joining_fee`, `dining`, `other`, `credit`), `description` (200), `amount` (bigint, `<> 0`: negative only for `credit` and for reversals), `raised_on` (day), `due_on` (day, `>= raised_on` for positive amounts), `period_from` and `period_to` (days, both set for `subscription`, both null otherwise; `period_to > period_from`), `meeting_id` (nullable: dining), `source_key` (nullable varchar 160, unique with `body`: stops a batch being raised twice, for example `sub:<year_id>:<person_id>` or `dine:<meeting_id>:<person_id>:1`), `reverses_id` (nullable, unique: a charge is reversed once), `reason` (200, nullable; required for a reversal).
- Checks: `kind` words; `(kind = 'credit' and amount < 0) or (kind <> 'credit' and (amount > 0 or reverses_id is not null))`; `reverses_id` rows have `amount` of the opposite sign to the original and the same absolute value (the service checks the second part).
- Index: `(body, person_id)`, `(body, year_id, kind)`.
- A reversal of a charge is a row with a negative amount, `reverses_id` set and the same `head_id`, `person_id` and `year_id` as the original. A reversed charge and its reversal both stay visible in the person's ledger.
- Dining after a correction: a new row with `source_key` ending `:2`.

### 4.3 The cash book

`finance_entries`
- `id`, `body`, `account_id`, `year_id`, `entered_on` (day, the date money moved), `direction` (`in`, `out`), `amount` (bigint, `> 0` always), `kind` (`member_payment`, `income`, `expense`, `transfer_in`, `transfer_out`, `refund`, `correction`), `person_id` (nullable: the member who paid, or was refunded), `head_id` (nullable: set for `income`, `expense`, `refund`; null for `member_payment`, whose heads come from its allocations), `fund_id`, `method` (`bank_transfer`, `cheque`, `cash`, `card`, `other`), `payee` (150, nullable: supplier or payer name for non-members; this is free text and a privacy matter, see 10), `reference` (150, nullable), `description` (200, nullable), `transfer_id` (nullable uuid: ties the two halves of a move between accounts), `refund_of_id` (nullable: the member payment refunded), `reverses_id` (nullable, unique: a reversal row, opposite `direction`, same amount), `statement_row_id` (nullable, unique: the imported bank line this entry matches), `reconciled_on` (day, nullable), `reason` (200, nullable; required for a reversal or a refund).
- Checks: direction and kind words; `amount > 0`; `kind = 'member_payment'` needs `person_id` and `direction = 'in'` and a null `head_id`; `kind in ('income','expense')` needs `head_id`; `kind = 'refund'` needs `direction = 'out'`, `person_id` and `refund_of_id`; a transfer has a `transfer_id`; `person_id` is not null for a member payment.
- The date falls in an open year. The service checks this (a posted entry in a closed year is refused).
- Index: `(body, account_id, entered_on)`, `(body, person_id)`.
- Opening balance of an account plus the sum of entries equals the cash book balance. The service never keeps a running balance column.
- A transfer is two rows (out of one account, in to the other) made in one transaction with one `transfer_id`.

`finance_allocations`
- `id`, `body`, `entry_id` (the member payment), `charge_id`, `amount` (bigint, `<> 0`), `allocated_on` (day: the later of the payment date and the charge's `raised_on`), `reverses_id` (nullable, unique), `reason` (200, nullable).
- Positive amounts allocate. A negative row with `reverses_id` undoes an allocation.
- Checks: `amount <> 0`; a row with `reverses_id` has a negative amount.
- The service keeps these true, under lock:
  - for a payment, allocations plus refunds never exceed its amount;
  - for a charge, allocations never exceed its amount (a refund or credit is the way to put it right);
  - the payment and the charge are the same person and the same body.
- Remainder of a payment (amount less allocations less refunds) is "credit on account". Remainder of a charge is "owed".
- Lock order: the membership row of the person in the body, then the payment, then the charge. This stops two Treasurers allocating the same payment twice.

### 4.4 Bank import

`finance_imports`
- `id`, `body`, `account_id`, `file_name` (200; no path), `file_sha256` (char 64), `row_count`, `new_count`, `duplicate_count`, `mapping` (text JSON: which column is date, amount and so on, remembered for the next file), `imported_at`, `imported_by_user_id`, `imported_by_office`.
- Unique: `(account_id, file_sha256)`. The same file is not imported twice.
- The file is not kept (the raw rows are, below).

`finance_statement_rows`
- `id`, `body`, `import_id`, `account_id`, `line_no`, `posted_on` (day), `amount` (bigint, signed: money in positive, money out negative), `balance_after` (bigint, nullable), `description` (300), `reference` (200, nullable), `raw_row` (text: the original line, for the record), `row_hash` (char 64: hash of account, date, amount, description, reference and its place among identical lines that day), `state` (`new`, `matched`, `ignored`), `entry_id` (nullable, unique), `ignored_reason` (200, nullable).
- Unique: `(account_id, row_hash)`. Two statements that overlap add nothing twice.
- Checks: state words; `state = 'matched'` has `entry_id`; `state = 'ignored'` has a reason.
- These rows hold names and references that members typed. They are private to the Treasurer (see 10).

### 4.5 Reads, logs, approvals

`finance_standing_reads`
- `id`, `body`, `person_id`, `as_at` (day), `purpose` (`clearance`, `return`, `watch`, `other`), `reference_id` (nullable: for example the clearance request), `read_by_user_id`, `read_by_office`, `read_at`.
- Written by `standingAsAt` in the same transaction as the read. The Treasurer's "Standing requests" screen lists them. It never holds the answer.

Payments out that need a second approver reuse the planned shared approvals block (`transfer_approvals` extended, office-sections plan section 2). `finance_entries` gets a `status` in step 8 if that block is not ready: see question 11. Until then there is no approval and the setting `payments_need_second_approver_over` is not offered.

## 5. The rules of the ledger

### 5.1 Raising charges
- The Treasurer sets the year's rates, then "Raise the year's subscriptions" shows a preview: each member with a rate, the amount, the `due_on` and the period. A member with a status of resigned, deceased, ceased, excluded or transferred out before the period starts is left out and listed as left out.
- Raising writes one charge per member, in one job-driven batch, with a `source_key` so a second run adds nothing.
- A member who joins part-way: the rate `joining` plus a pro-rata subscription is a Treasurer's choice, not a rule (question 3).
- A suspended member is still charged unless the by-laws say otherwise (question 4).

### 5.2 Payments and allocation
- Recording a member payment asks for: person, account, date, amount, method and reference.
- The screen then suggests allocations: oldest due first, with the reason shown ("oldest first"). Nothing is saved until the Treasurer confirms, unless `auto_allocate` is on and the case is certain (one member, the amount equals the oldest charges exactly).
- Part payments and overpayments work through allocations. An overpayment stays as credit on account and is offered against the next charge raised for that person.
- A payment may be split across several charges, and one charge may be paid by several payments.

### 5.3 Dining charges from attendance
- A dining charge needs a meeting, a price and a list of who dined.
- Price: `meeting_summons.dining_price` (it already exists, minor units).
- List: `meeting_replies.dining` says who said yes. It does not say who dined. The Secretary or Director of Ceremonies must record who dined on the night. This needs a new column on `meeting_attendance` (`dined` boolean nullable, and `guests_dined` smallint default 0). This is a change in the meetings module, step 7, with its own migration and an issue.
- "Raise the dining charges for this meeting" shows a preview: member, price, number of guests dined, total. The Treasurer confirms. Each charge uses `source_key = dine:<meeting_id>:<person_id>:1` so it is raised once.
- Visitors dine too. Their money is a cash `income` entry on the night under the dining head, not a member ledger.
- Guests of a member are charged to the member (one charge, price times (1 + guests dined)).
- A person who said yes and did not turn up is not charged unless the Treasurer adds it (question 6).
- Dining income and dining costs sit in the dining fund, so the dinner shows a surplus or a deficit.

### 5.4 Refunds and corrections
- Wrong amount or wrong person on a payment: reverse the payment (a new entry in the opposite direction with the same amount, `reverses_id` set, reason required). Its allocations are reversed in the same transaction. Then record the right payment. Both rows stay.
- A charge raised in error: reverse it (negative charge, `reverses_id`). If it was paid, the payment's allocation is reversed too and the money becomes credit on account.
- A wrong bank-side match: unmatch the row (the entry is reversed; the statement row returns to `new`).
- Refund of credit to a member: a `refund` entry out, pointing at the payment it comes from. It reduces that payment's credit.
- No row is edited after it is posted. A typing error in a free-text field (description, reference) is corrected by reversing and re-entering, so the history is whole. A note field on the row can be added to later (`reason`) only through a reversal. The Treasurer may ask for a separate "note" table instead (question 9).
- A reversal is refused while its row's year is closed.

### 5.5 Year end and accounts
- "Close the year" checks: every statement row for the year is matched or ignored; every account has a statement balance entered and the difference from the cash book is explained (a list of outstanding items, not a stored fix); no draft rows.
- It stores `closing_snapshot` and sets `status = 'closed'`. A closed year accepts no new row dated in it and no reversal of rows in it.
- To fix a closed year, the Master (or the lodge's chosen office) reopens it with a reason. This is audited, and the Treasurer is told. Reopening is possible only while the next year has no closing (question 10).
- The next year's opening balance is the closing balance of each account. Opening debtors are charges not fully paid. They carry forward by staying where they are: charges are not copied.
- The accounts pack (section 8) comes from the ledger and is made on demand for any year. For a closed year it also checks that it matches the stored snapshot.
- Timing check: the accounts go to members with a summons for a meeting not later than the third after the accounts date (153(d)). This is the lodge-year calendar's check in S7, not the ledger's.
- At handover the incoming Treasurer gets the office's permissions, and so the books, at the installation (the existing transfers). Nothing is copied or exported for this (153(c)). The outgoing Treasurer loses access at the same moment.

### 5.6 Arrears and `standingAsAt`
Definitions. A person's ledger is in one body. For a date D:
- owed(D) = the sum of charges (including credits and reversals) with `due_on <= D`, less the allocations with `allocated_on <= D`. Charges not yet due do not count.
- indebted(D) = owed(D) > 0.
- clearTo(D) = for a member with subscription charges, the day before `period_from` of the earliest subscription charge that is not fully paid as at D. If every subscription charge is paid, the latest `period_to` among those charges. If the member has none, null.
- dischargedOn = for a former member who was indebted at the leaving date, the date by which owed fell to zero (the latest `allocated_on` of the allocations that cleared the debt); null if still owed or never owed.

Function: `standingAsAt(body, personId, date, purpose, referenceId?)`.
- Permission: `finance.standing.read` (the narrow right), or `finance.view`. It is checked inside the transaction.
- It writes a `finance_standing_reads` row and an audit entry in the same transaction. The audit words name the person's id and the purpose, never the amount.
- It returns `{ indebted, clearTo, dischargedOn }`. It returns `owed` (bigint) only to a holder of `finance.view`, or to a holder of `finance.standing.read` when `finance_settings.secretary_sees_amount` is on (question 5).
- It refuses to answer for the caller's own record when the caller is the Treasurer, as the clearance plan does for `stateStanding` (the Treasurer states nothing about himself; the lodge decides who answers then, question 7).
- It never reads another body's rows.

Clearance replaces its statement. In step 6 of `plan-clearance.md` the Secretary's screen calls `standingAsAt` for the case and prints "indebted yes or no" and the dates. The Treasurer's statement stays as the fallback and is shown when the ledger has no charges for the person at all (so a lodge that has not started using the ledger still works). `clearance.state` stays with the Treasurer.

Arrears reports (`finance.view` only):
- Arrears ageing: 0 to 30, 31 to 90, 91 to 180, over 180 days, per member, with the total.
- The two-year watch (Rule 148): members with subscription periods of two full years unpaid; a list for the Treasurer, three months before and on the day. The Secretary changes status after approval; the ledger never changes a status.
- The six-month list for Rule 181 (sums due for six months). Same rule: a list only.
- Reminder ladder: drafts per member at the set days; the Treasurer approves the batch; sent through the mail engine; logged; never to a member who has resigned.

## 6. Permissions

Per body. They come only from office assignments in that body (never from an email being verified). A lodge can change which office holds each right. The Administrator office holds none by default (add to `NOT_FOR_ADMINISTRATOR`).

| Permission | Holder by default | What it allows |
|---|---|---|
| `finance.view` | Treasurer | Read the ledger, cash book, arrears, reports, imports. |
| `finance.manage` | Treasurer | Record, allocate, import, reverse, raise charges, set rates, manage accounts and heads. |
| `finance.approve` | Master | Approve a second-approver payment, reopen a closed year. The maker is never the approver. |
| `finance.close` | Treasurer | Close a year. Separate so a lodge can split it (question 10). |
| `finance.audit` | the audit committee's member, by grant | Read-only view of the books and the accounts pack for a named year, no names of members unless the Treasurer shows them (question 12). |
| `finance.standing.read` | Secretary, Scribe E. | Only `standingAsAt`, narrow answer. Every read is logged. |
| `finance.aggregate.view` | Master, First Principal | Totals only: money in the bank, total owed, number of members in arrears. No names (unless `master_sees_names`). |
| `finance.arrears.view` | none by default | The names list, if the Treasurer grants it. |

Roles, as the lodge uses them:
- Treasurer: `finance.view`, `finance.manage`, `finance.close`.
- Assistant Treasurer, if the lodge keeps one (it is a Rule 104 appointment the Master may make; this is an "if any" office): `finance.view` and, if the Treasurer allows, `finance.manage` for data entry. No `finance.close` and no `finance.approve`. A lodge setting decides. Default: view only (question 8).
- Master: `finance.aggregate.view` and `finance.approve`. He does not post.
- Secretary: `finance.standing.read` only. He sees one fact about one named person, with a purpose, and the Treasurer sees that he looked.
- Auditors: not users by default. They get the exports (section 8). An audit committee member who is a lodge member may be given `finance.audit` for the audit period only.
- A member never sees the ledger of another member. Whether a member sees his own balance on his own page is a question (question 13).
- Chapter: the Treasurer, First Principal (`finance.aggregate.view`) and Scribe E. (`finance.standing.read`) mirror this. A member of both bodies acts individually in each.

Separation rules:
- The maker is never the approver.
- The Treasurer never states or reads standing for his own record without a second holder (as in clearance).
- `finance.manage` never lets a user change a closed year.

## 7. Services (`src/modules/finance/`)

Each function checks its own permission, again inside the transaction after its locks, and writes its audit entry there. Errors carry a `code` as members and minutes do. Raw SQL stays in `src/platform/db`; nothing here needs any.

- `setup.ts`: `listAccounts`, `saveAccount`, `closeAccount`, `listHeads`, `saveHead`, `saveFund`.
- `years.ts`: `openYear`, `closeYear` (checks, snapshot), `reopenYear` (reason, `finance.approve`).
- `rates.ts`: `saveRate`, `setMemberRate`.
- `charges.ts`: `previewSubscriptions(year)`, `raiseSubscriptions(year)` (batch, job-driven), `raiseCharge`, `reverseCharge`, `raiseCredit`.
- `dining.ts`: `previewDining(meetingId)`, `raiseDining(meetingId)`.
- `entries.ts`: `recordMemberPayment`, `recordIncome`, `recordExpense`, `recordTransfer`, `recordRefund`, `reverseEntry`.
- `allocate.ts`: `suggestAllocations(entryId)` (pure; returns the reasons), `allocate(entryId, [{ chargeId, amount }])`, `unallocate`.
- `import.ts`: `parseStatement(accountId, file, mapping)` (pure: dates in `dd/mm/yyyy` and `yyyy-mm-dd`, amount in one signed column or two columns, `£` and commas, thousands sign), `previewImport`, `commitImport` (hash check, unique row hashes, in one transaction; large files as a job), `suggestMatches(importId)` (shows reasons: same amount, a member's name or number in the reference, same date; never allocates), `matchRow`, `ignoreRow`, `unmatchRow`.
- `reconcile.ts`: `reconcileStatement(accountId, asOf, statementBalance)`: ticks entries, shows the unexplained difference.
- `standing.ts`: `standingAsAt` as in 5.6, `listStandingReads`, `arrearsAgeing`, `twoYearWatch`, `sixMonthList`.
- `reports.ts` (pure over the ledger, no permission of their own beyond the caller's): `cashBook`, `memberStatement`, `receiptsAndPayments`, `incomeAndExpenditure`, `balances`, `debtors`, `accountsPack`.
- `export.ts`: CSV and PDF builders for section 8.
- `words.ts`: the screen words in plain British English.

## 8. Exports for the auditors and the accounts

Each export needs `finance.view` or, for the pack, `finance.audit`. Each is built on demand, never kept (as the clearance certificate), is sent `Cache-Control: no-store`, has no names in the file name, and writes an audit entry (who, which year, which export; not the contents).

1. Accounts pack (PDF), for one year: receipts and payments by head and fund; income and expenditure (accruals: charges raised against receipts); bank and cash balances at the year end with the reconciliation to the statement; debtors (total and an ageing, names optional); creditors (if supplier bills are on, question 14); funds summary (general, charity, benevolent, dining); the Treasurer's signature block; a line for the auditors' certificate. A pack for a closed year says it matches the closing snapshot.
2. Cash book (CSV), one account, one year: date, direction, amount, kind, head, fund, reference, payee (optional), reconciled date.
3. Member ledger (CSV), one year: person number, charges, payments, allocations, balance. Names optional and off by default for the file given to the auditors (question 12). Person number only, so a name never leaves unless the Treasurer ticks it.
4. Reconciliation (PDF, per account at the year end).
5. Return figures (CSV) for the Secretary's S7 pack: the count of members the return is paid on, the fees, and each unpaid member's clear-to date (Rule 147). Akrogon prepares; it never submits.
6. A full books export (CSV, one file per table, with a checksum list) for the handover or a change of system. It names every table in the section 4 model. This is the Treasurer's right alone.

Every CSV defends against formula injection: a cell that begins with `=`, `+`, `-`, `@` or a tab is prefixed with a quote. Descriptions and payees come from outside and must not run in a spreadsheet.

## 9. Screens

Plain pages that work without JavaScript, one design in `src/app/_ui`, body tabs as in Minutes. The menu item shows for any finance permission. The first screen is chosen by the rights held.

- `/finance` (Treasurer): "Dues and arrears" first: who owes, ageing, next due date; the month's money in and out; the unmatched bank lines count.
- `/finance/members/[personId]`: the ledger of one member: charges, payments, allocations, balance, each with its reversal beside it. Forms: record a payment, raise a charge, reverse.
- `/finance/cash-book` and `/finance/accounts/[id]`: the cash book of an account by year, running balance computed on display, reconcile tick boxes.
- `/finance/entries/new`: record income, expense, transfer, refund.
- `/finance/import`: upload a CSV, choose the account, map the columns once (remembered), preview with counts "new", "already seen", "cannot read", commit. Then the match screen, with the reasons for each suggestion.
- `/finance/years` and `/finance/years/[id]`: set the year, rates, raise subscriptions (preview first), close, reopen, accounts pack.
- `/finance/dining/[meetingId]`: the dining preview and raise.
- `/finance/standing`: the log of every standing read (who, which office, why, when; never the answer).
- `/finance/reports`: arrears ageing, two-year watch, six-month list, reminders to approve.
- `/finance/exports`: the exports of section 8.
- `/finance/overview` (Master and First Principal): totals only.
- Settings: heads, funds, accounts, reminder days, switches.

States to design on every screen: empty (no accounts yet, with a first-use guide), error (a bad CSV row named by line), a closed year (every form disabled, with the words saying why), no right (the menu item hidden and the page refusing in the service, not only the view).

## 10. Security and privacy

- Bank and payment data are private to the Treasurer's rights. The Administrator is not in the default set. Honest limit, as in the office-sections plan: a backup file and the hosting account hold everything, and their holders are trusted. The wording to the lodge is in the setup screen.
- Never log or return a bank line, a name from a statement, or an amount in a log, an audit entry or a notice. Audit entries name the row ids and the action.
- Notices to the Treasurer (for example "a certificate was requested for X") never carry arrears.
- No full account number or sort code is stored. `last_four` is for display only. This is deliberate and is question 15.
- Passkeys are recommended before finance is used for real (authentication doc): the finance screens show a warning to a Treasurer who has no passkey, and may later require one (owner decision).
- Payments out: Akrogon only records them. It cannot pay.
- Uploaded CSV: size limit, UTF-8 and Windows-1252 read, no formula or macro run, read in memory in chunks, the raw row stored as text, never as markup. Rows are escaped on screen.
- A member erased under `members.delete` keeps his charges and payments (the accounting record is kept for the audit; question 16 asks how long). The person is shown as "Former member #…", like clearance. The free-text `payee` and the bank text of such a member are not scrubbed automatically; the Treasurer has a "tidy names" action for a person erased (question 16).
- Rate limits and the single-use token of a job apply to the batch jobs; a raise batch is idempotent by `source_key`.

## 11. Steps (small pull requests into `Development`, each with tests)

Each step has an issue opened first and named in the commit. Database tests run one server at a time.

1. Permissions and setup tables: `finance_funds`, `finance_heads`, `finance_accounts`, `finance_years`, `finance_settings`; both migration sets; services and unit tests; no screen yet. Add the permissions and `NOT_FOR_ADMINISTRATOR`. Test that every table is in the backup.
2. Setup screens: accounts, heads, funds, year; first-use guide. Opening balances.
3. The cash book: `finance_entries`, income, expense, transfer, reversal; screens `/finance/cash-book` and `/finance/entries/new`; the cash book export (CSV). Test that a reversal nets to zero and a closed year refuses.
4. Charges and rates: `finance_rates`, `finance_member_rates`, `finance_charges`; preview and raise subscriptions as a job; reversal; the member ledger screen. Test idempotence by `source_key`.
5. Payments and allocations: `finance_allocations`; member payment; suggestions with reasons; part payments, overpayments, split, refund; locks. Test two simultaneous allocations of one payment.
6. `standingAsAt`, `finance_standing_reads` and the Treasurer's "Standing requests" screen, with property-style tests over dates (as at, former member, part-paid, credit on account). The clearance branch swaps its statement for it (clearance step 6); the statement stays as the fallback.
7. Dining: the `dined` and `guests_dined` columns on attendance (meetings module, with its own migration and screen), then `previewDining` and `raiseDining`.
8. Bank import: `finance_imports`, `finance_statement_rows`, parser and preview, commit, suggested matches, match and ignore, reconcile. Fixtures from real, anonymised statement exports of at least three UK banks (the Treasurer supplies them). A re-import of the same file and an overlapping file add nothing.
9. Arrears reports, the reminder ladder, two-year watch and six-month list. Reminders use the mail engine (S3) and the approvals block.
10. Year end: close, snapshot, reopen, the accounts pack PDF, the reconciliation PDF, the return figures, the full books export. Handover note.
11. Second approver for payments out and `finance.audit` (only if the Treasurer asks for them in the review).
12. Supplier bills and budgets (feature-comparison "Added"), only if the review wants them.

Record roadmap changes in `docs/development-roadmap.md` when the owner agrees the plan. Update the wiki when the Treasurer's section ships.

Tests to write throughout: constraint tests on both database families; amounts as `BigInt` in every path (no floating point anywhere); a test that no function can post to another body; a test that a user with only `finance.standing.read` cannot read anything else; a test for each reversal; a test that the clearance path agrees with the ledger.

## 12. Questions for a real Treasurer to review

The design must not be built until a serving or recent lodge Treasurer has answered these. Plain answers are enough.

How you keep the books now
1. What do you use today: a paper cash book, a spreadsheet, Working Tools, or accounting software? What must Akrogon do that it does not?
2. Do your accounts follow cash (money in and out) or accruals (what was owed)? The auditors' pack must follow what your auditors expect. This design offers both views from the same ledger.
3. How many bank accounts, cash tins and funds do you have (general, charity, benevolent, dining, others)? Is each in the accounts, and how is each audited?

Dues
4. Joining part-way through the year: do you charge a joining fee, a pro-rata subscription, both, or full year? Who decides? Does a lodge ever differ for a country member or a member over a certain age or years? Are all reduced rates in the by-laws?
5. Suspended members: are they still charged? Honorary members: charged, or not? Do you charge a chapter subscription separately, even for the same person?
6. Are subscriptions due on one day, by instalments, or by standing order every month? Do members pay by standing order, bank transfer, cheque, cash at the meeting? How much arrives by each?
7. Does a member who is paid in advance (for several years or for life) need a separate treatment? Do life members exist in your lodge?
8. Who pays the per capita fees to Grand Lodge and Province, and when? Should Akrogon calculate them? Rule 147 asks for the fee on every member whether paid or not.

Dining
9. How is dining charged: per dinner at the table, a block price in the subscription, or both? Are the guests of a member charged to him? Visitors pay on the night, or are they invoiced? Do you charge a member who said yes and did not come, or came and did not say?
10. Who records who dined: the Secretary, the Director of Ceremonies, the Treasurer at the door? Is the headcount ever an estimate?

Payments and allocation
11. When a member sends one payment for several things (subscription and dinners and charity), how do you split it? Should Akrogon suggest "oldest first" or by what the reference says? Should it ever allocate without asking?
12. How do you treat an overpayment: credit towards next year, a refund, or a gift to charity? Do you ever refund?
13. Do you give receipts, and in what form? Are members sent a statement?

Corrections and the year end
14. How do you correct a wrong entry today? Is "reverse and re-enter" an acceptable way to a Treasurer and to your auditors?
15. When is your year end, and by when must the accounts go to the audit committee? Who audits (a member, an outsider, the committee) and what do they ask for? What would you like in the pack? Do they want member names, or only totals and a number?
16. May a closed year be reopened? By whom, with what safeguard? Is a late correction put in the next year instead?

Standing and clearance
17. When the Secretary asks "is Brother X indebted?", what do you answer? Does an unpaid dinner count, or only an unpaid subscription? How do you decide the date he is "clear to"? What is the "owing for six months" and "two years" test in practice, counted from what date?
18. Should the Secretary see an amount, or only "indebted yes or no" and the dates? Should the Master see names of members in arrears, or only the total?
19. Do you want to be told each time someone reads a Brother's standing? Is that a comfort or a nuisance?

People and permissions
20. Do you have an Assistant Treasurer? What may he do (view, enter, nothing)? Does anyone else enter money (the Charity Steward, the Almoner for their funds, the Tyler or Steward for the bar)?
21. Do you want a second person to approve payments out above a figure? What figure? Who: the Master, the Senior Warden?
22. Who may see the books during the audit: the committee members, the Master, any member who asks? Should a member see his own balance on his own page? Should he be able to pay online? (Not planned.)

Bank import and data
23. Which banks do you use? Can you supply anonymised statement exports in CSV (and OFX or QIF if offered) so the importer can be tested on real files? Do your statements use one amount column or two? Do they show a running balance?
24. How do members describe a payment (name, number, "subs")? Is the reference reliable enough to suggest matches?
25. Is it right that Akrogon keeps no account number or sort code, only the last four digits and a name?
26. How long must you keep the books and the bank lines (six years, longer)? What should happen to a member's name in them after he leaves or asks to be erased?
27. Is a supplier bills list (bills owed but not yet paid) needed, or are bills paid when received? Do you need a budget?

Things the owner and an adviser must check (not for the Treasurer)
- The Rule 145, 147, 148, 153 and 175 wording in section 5 is read from the office-sections plan. Someone with current UGLE and RA Regulation knowledge must confirm it. Charity Commission and Companies law may apply to lodge charitable funds and are not covered here.
- The legal period to keep records (question 26) is not checked.
- Whether a dinner debt counts as "indebted" under Rule 175 is not checked.

## 13. Risks

- The design is untested against a real Treasurer, a real audit or a real bank file. Nothing here is verified.
- Bank CSV layouts differ by bank and change without notice. Mitigation: a saved column mapping, a preview, and no automatic posting.
- Allocation and reversal rules are the hard part; a bug could misstate a member's standing. Mitigation: locks, property-style tests and a ledger check ("charges less allocations equals owed") run by a report.
- Free text from bank lines may hold personal data kept longer than needed (question 26).
- Clearance will print a fact from this ledger. A wrong ledger gives a wrong certificate. The fallback and the label keep the Treasurer's own statement available.
- A backup or the hosting account holds every figure.
- `finance_entries.status` for the second approver is not designed here (step 11); adding it later needs a migration.

## 14. Not planned in this document

Payroll, VAT, invoices to the public, online payment by members, a bank feed (step in Phase 8 after a provider is confirmed), automatic posting from a bank, and any move of money by Akrogon.
