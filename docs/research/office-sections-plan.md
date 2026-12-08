# What each office gets: a plan

**Status: planned.** Planned on 8 December 2026. Nothing here is built. A specialist agent wrote it from the project's documents and the Book of Constitutions of November 2026. What is marked [CHECK] needs somebody with current UGLE knowledge. The order of building is in [the roadmap](../development-roadmap.md).

Legend. "Rule N" = Book of Constitutions (Nov 2026) text I read. [custom] = custom, not a rule. Permissions: [E] exists, [P] named in the docs but not built (PLANNED_PERMISSIONS), [N] new here. "Two texts": Rules 146, 147, 151, 183 (and 158/159/163) each have a current and an amended text, the amended one applying only to listed areas. That must be a lodge setting (it changes who authenticates returns and whether resignation by email counts). I did not read Rules 160 and 164(a)(ii) in full, or Rules 164-174 except 164(b)/(c) and 175.

## 0. Findings that shape everything
1. Rule 104(a): the regular officers are Master, two Wardens, Treasurer, Secretary, two Deacons, Inner Guard, Tyler. The Master MUST appoint an Almoner and Charity Steward. He MAY appoint Chaplain, Director of Ceremonies, Membership Officer, Mentor, Assistant DC, Organist, Assistant Secretary, Steward(s), "but no others". So Royal Arch Representative and Lodge Preceptor are not Rule 104 offices: [custom], access only. I read no rule giving duties to either.
2. Rule 104(f): the Immediate Past Master is "not an officer" but holds a position (rights in 119(a),(b)). Akrogon models him as an office for access only and labels him so.
3. Elected: Master (105), Treasurer (112), Tyler (113, unless a subscribing member serves unpaid, then appointed). The audit committee is elected (153(c)). All others are appointed by the Master (104(e), 116), who may displace one only after the lodge agrees (120). I found no duties written for Chaplain, Almoner, Charity Steward, Mentor, Membership Officer, DC, Deacons, Organist, Steward (only 104 and Grand-rank lists). So their duties below are [custom].
4. Assignment warnings (not blocks; the rule and by-laws decide, and dispensations exist): 104(a) one regular office plus at most one additional; 104(b) a non-subscribing member may hold only Tyler; 121 a vacancy is filled by a member holding no regular office. Show the rule number in the warning. Default order of the office list: 104(d) and (g).
5. Phase 4 plan conflicts with the rules: 144(i) and 146(ii) require ages, addresses, occupations in the register; Phase 4 makes birth date and occupation off by default. Rule 175(ii) requires "date and circumstances" of leaving; Phase 4 says codes only, no free text. Resolve with: required-by-rule fields are on by default for a UGLE lodge; circumstances = fixed phrase from the status code plus date.
6. Rule 153(e): benevolent, charity and dining funds follow the same annual accounts, audit and presentation as the Treasurer's. So the Charity Steward's and Almoner's funds are in the audit pack.

## 1. The offices

Shared mechanism (so each office below only lists its own): a SECTION is a code-defined screen (menu name, route, required permissions). The menu is the union of sections the person's permissions allow across ALL active assignments (the guard already reads every holding per request). A section two offices share shows once. Inside it, if the data belongs to different offices (Secretary and Treasurer mailboxes) a switcher "Acting as: Secretary | Treasurer" appears, and the acting office is recorded on each action (principle 2 of the offices doc). No new table needed for sections. Offices are created by the existing button on /offices (never a migration). Section code ships only once its module enforces its permission.

**Everyone with any office gets "Home" (needs doing), "My tasks" (tasks.manage [E]) and "Handover" (the office's checklist, Phase 2).**

### Worshipful Master
- Does in a year: presides (114 responsible for observance); is installed within 5 weeks of election (105(b)); appoints and invests officers (116); can lay complaint against an officer (120, particulars 7 days before); authorises an emergency meeting only after a dispensation (140); signs the candidate certificate read before the ballot (164(a)); with the Secretary authenticates the installation return (151, current text); approves the minutes with the lodge.
- Sections: "Lodge year" (first: what falls due in 60 days by office, overdue in red, no names of debtors); "To approve" (queue, count first); "Officers next year" (draft appointments); "Meetings" (read).
- Automations: (a) 8 weeks before installation: Akrogon lists every office, current holder, who is proposed; warns on 104(a)/(b); Master approves; Akrogon creates a grouped scheduled transfer for the installation date. Recorded in audit and each office's history. (b) When a candidate reaches "proposed": prepares the 164(a) Master's-certificate checklist from the record; Master ticks in-app (a record, not a signature) and it is added to the summons text. (c) New meeting date: checks Rule 139 (Christmas Day, Good Friday, Sunday without dispensation) and 140 (one meeting a day), warns the Secretary.
- Reads from: Secretary (meetings, candidates), Treasurer (aggregate arrears only). Gives to: approvals to all.
- Permissions: offices.view [E]; members.view, meetings.view, meetings.minutes.approve, candidates.view, transfer approval [P]; approvals.decide, lodgeyear.view [N].
- Private: candidate notes (by candidates.view), mailbox of others: no. Arrears: totals and counts by default; names only if the lodge grants finance.arrears.view [N]. Welfare: counts only, never names.

### Senior Warden, Junior Warden
- Year: succeed to the Chair in order (119(a) summon the lodge if the Master dies; 140 may authorise an emergency meeting if the Master is unavailable); eligible for Master after a year in a Warden's chair (105(a), 109). Other duties [custom].
- Sections: "Lodge year" and "Meetings" only (shared with the Master, read-only), "My meeting duties" (below). Nothing else: do not invent.
- Automations: none of their own. A reminder to the Senior Warden when the Master is marked unable to act (119).
- Permissions: meetings.view [P], lodgeyear.view [N]. Private: none.

### Immediate Past Master
- Year: not an officer (104(f)); takes the Chair in the Master's absence (119(b)); advises, and often chairs the nominations and audit committee [custom].
- Sections: "Lodge year" (read), "Meetings" (read). A Past Masters roll is a Phase 4 feature (member status) not an office section.
- Automations: none. Permissions: meetings.view, lodgeyear.view. Private: none.

### Chaplain (appointed, optional)
- Year: no duties written in the rules [custom]: grace and prayers, sickness and bereavement notes, often with the Almoner.
- Sections: "My meeting duties" only. If the lodge wants welfare, the Chaplain gets none of the Almoner's notes.
- Permissions: meetings.view. Private: none. Be honest: no section of its own.

### Treasurer (elected, 112)
- Year: receives and banks all money (153(a)); only the Treasurer pays electronically (153(a)); keeps the books, hands them to the successor on investiture (153(c)); prepares annual accounts for the audit committee (153(c)); accounts and audit certificate go to members with the summons, meeting not later than the third after the accounts date (153(d)); pays fees on every member in the return whether subscription is paid or not, stating the date he is clear to (147); notes cessation of anyone two full years in arrear (148); authenticates the return in areas with the amended 146.
- Sections: "Dues and arrears" (first: who owes, ageing, next due date); "Cash book" (bank statements, receipts, payments); "Expenses and bills"; "Year end and audit" (accounts pack, audit committee, auditor's certificate); "Standing requests" (every read of a member's standing by another office, with who and why).
- Automations: (a) subscription year start: prepare dues charges per 145 (same amount for same privileges, reduced rate only if by-laws say); Treasurer approves; sends invoices through the Secretary-less mail engine (own mailbox) and records. (b) Arrears reminder ladder: prepares a draft reminder per member at the set days; Treasurer approves the batch; sent and logged; never to a member who has resigned. (c) 148 two-year watch: 3 months before, then on the day, prepares the report "X ceases to be a member on DATE" for the Secretary (to read at the next meeting, notify Grand Secretary and Provincial Secretary 148); status change is made by the Secretary on approval. (d) Year end: accounts pack for the audit committee and the figures for the return (147).
- Gives: standing (narrow fact) to Secretary for clearance, to Master aggregates, "clear-to date" to returns. Reads: members, meetings (dining costs).
- Permissions: finance.view, finance.manage, finance.approve [P]; finance.standing.read (narrow: indebted yes/no, clear-to date, discharged-on date, optionally amount), finance.arrears.view [N].
- Private: arrears, bank and payment data. Who must not see: Secretary (only the single narrow fact for a named certificate request, logged and notified to the Treasurer), Master (aggregates), Administrator (not in default set), other officers. Mailbox contents likewise. Honest limit: a backup file, and the hosting account, contain everything; those holders are trusted.

### Secretary (appointed, 104)
- Year: summons; minute book entries with names, dates, ages, addresses (144); minutes confirmed at next regular meeting or sent with the summons (144(iii)); receives candidate particulars before the proposal (159, 163(b)); checks joining members' standing with other lodges before the ballot (163(c),(d)); sends form to Grand Secretary on initiation or joining (164(a)); receives resignations and reports at next regular meeting (183); gives notice for exclusion (181); annual return (146) and installation return (151); certificates (175); notes nominations, motions not to install (105(a),(b)).
- Sections: "Inbox" (the office mailbox; first: unread and waiting-for-approval counts); "Summons and meetings"; "Members"; "Candidates"; "Clearance"; "Returns"; "Documents and templates"; "To approve" (drafts from the Assistant Secretary, certificates, template versions).
- Mailbox: own real mailbox, role address, shared with the Assistant Secretary through an explicit grant (see Assistant Secretary). Mail has no push, so a request is spotted when someone opens the inbox or at the next cron refresh.
- Automations (fixed workflows on jobs and approvals, not the Phase 7 builder; each has an idempotency key per rule, record and occurrence): 
  1. Clearance (section 3).
  2. Summons: 4 weeks before a meeting, prepares the summons from the plan with the statements the rules need (section 4); Secretary approves; sent by the batch engine within the mail quota; reply tracking; a post list for members without email.
  3. Candidate ballot summons item: when a candidate is proposed, prepares the 164(b) particulars for the ballot summons (full name, age if initiation, occupation, abodes, business addresses, sponsor, proposal date) and checks that it can go to members 10 days ahead.
  4. Resignation: an email recognised as a resignation is a SUGGESTION only; the Secretary records the receipt date (that is the effective date, 183) and Akrogon adds it to the next meeting's agenda ("report resignation"), starts the 60-day withdrawal window (second text of 183) and tells the Treasurer. Never changes status by itself.
  5. Post-installation: prepares the 151 return (names of Master, Wardens, Past Masters, officers' contact details with email for Master, Treasurer and Secretary in the amended text) for Master and Secretary to authenticate.
- Gives/reads: reads Treasurer's standing; gives meetings and attendance to Treasurer (dining), members to everyone with members.view.
- Permissions: members.*, meetings.*, documents, clearance, mailbox.view/send (own) [P]; clearance.prepare, clearance.approve, returns.prepare, documents.templates.edit [N].
- Private: member contact and private tiers, candidate notes (candidates.view), mailbox contents. Not welfare notes, not ledger.

### Assistant Secretary (appointed, optional)
- Year: helps the Secretary [custom].
- Section: the same "Inbox", "Summons and meetings", "Members" (view and edit, not status change), "Clearance" (prepare only).
- Draft-only design (recommended): a new rule for mailbox scope. Today "mailbox.view covers the mailboxes of the offices you hold". Add explicit rows mailbox_access(mailbox, office, level: read | draft | send), made by the Secretary's office or the Administrator with a recent code, recorded in the audit. The Assistant Secretary gets read+draft on the Secretary's mailbox. A draft goes to "To approve"; the Secretary approves; Akrogon sends under the Secretary's address and records both names (the sender's name is already recorded per mailbox-architecture.md). A draft cannot approve itself; if the Secretary's office is vacant nobody approves unless a lodge setting names the Master (off by default). On handover of the Assistant Secretary the grant ends at once.
- Alternative (deputy capacity of the Secretary): reuses Phase 2 deputies, but Rule 104 makes this a separate office, so a person could be Assistant Secretary without being a deputy; the grant is cleaner.
- Permissions: mailbox.draft [N], members.edit, meetings.edit, clearance.prepare [N]. Not: clearance.approve, members.status, send.
- Private: same mailbox and member data as the Secretary; no more.

### Director of Ceremonies, Assistant Director of Ceremonies (both optional)
- Year: runs the ceremonial side of meetings and rehearsals; arranges who does which part, who is installed in which office; deputised by the Assistant [custom].
- Sections: "Meeting plan" (ceremony items, owner office and planned minutes); "Performers and rehearsals" (planned versus confirmed, ritual competence is a Phase 6+ officer module); "Installation" (running order, the list of officers to invest, from the Master's appointments).
- Automations: when the Master approves next year's appointments, prepares the Installation running order (officers in 104(d) order); DC approves; the Secretary's summons takes it. Rehearsal reminders: prepared list of who is needed, DC approves, sent.
- Permissions: meetings.edit, meetings.table.edit [P]; ceremonies.edit [N] later. Private: none (dietary needs at tables are per-meeting, cleared after).

### Almoner (appointed, must exist, 104(a))
- Year: duties not in the rules [custom]: visits and support for the sick and bereaved, a welfare return to the lodge, links to charity.
- Sections: "Welfare" (first: open cases and next contact due; each case: a note, next contact, spend); "Contact schedule" (who is due a call); "Almoner's report" (a yearly count for the Master with no names).
- Automations: (a) Contact reminder: on the date set, prepares a task and an optional message draft; Almoner approves; sent from the Almoner's mailbox. (b) Sickness or bereavement notice to the lodge: the Almoner writes it, the Secretary approves wording (the Almoner never gets the member list); sent or posted. (c) Yearly return (feature-comparison "Almoner return").
- Permissions: welfare.view, welfare.edit [P], mailbox (own) [P].
- Private: the most sensitive record in the product: health, family, money. Rules: a separate permission; excluded from search, exports, reports and the "To approve" queue; not given to the Administrator by default (rule: "granting is audited and notified to the Master" stays); not to the Secretary, Treasurer, Master or Chaplain; the Master sees counts and spend totals only. Welfare data is encrypted per record, which does not protect against a person with the database and keys: say so. A backup contains it.

### Charity Steward (appointed, must exist, 104(a))
- Year: collects and records charity funds [custom]; accounts for them under 153(e).
- Sections: "Charity" (target, donations, giving by festival); "Charity accounts" (the pack for the audit, shared with the Treasurer's "Year end and audit").
- Automations: reminder before the festival or collection night; prepared list, the Steward approves, sent. Year-end statement for the audit committee.
- Permissions: charity.view, charity.edit [N] (the working-tools comparison has no separate permission; keep it separate here since its money is audited by 153(e)). Private: donors' amounts per member: not visible to the Secretary or to other members.

### Membership Officer (appointed, optional)
- Year: [custom]: leads, enquiries, welcoming candidates, keeping them through the stages.
- Sections: "Candidates" (the pipeline: lead, potential, proposed, balloted, waiting, closed); "Enquiries" (from the public Enquire form, later); "New members" (first year follow-up, shared with the Mentor).
- Automations: new enquiry: prepares an acknowledgement draft and a task; Membership Officer approves; sent. Candidate stage change: reminder to the Secretary to collect the particulars (159) and the 4-week interval checks (159: proposal at an emergency meeting needs 4 weeks to the ballot).
- Permissions: candidates.view, candidates.edit, members.create [P]. Private: candidate notes. Not for the Treasurer, Almoner, Tyler.

### Mentor (appointed, optional)
- Year: [custom]: supports newly initiated and joining members.
- Sections: "My mentees" (name, degree dates, last contact, next meeting to attend, a short note); no other section.
- Automations: when a candidate is initiated, prepares the mentee list entry with a contact plan; Mentor approves; reminders to the Mentor only.
- Permissions: mentoring.edit [N], members.view (core only). Private: mentee notes: Mentor and Master only.

### Senior Deacon, Junior Deacon, Inner Guard, Steward(s), Tyler, Organist (and Chaplain): one small shared section
The rules give these officers no administrative work for Akrogon (I found none in the text I read), so no section of their own. One section "My meeting duties": the next meeting, my place in the plan (meeting_items.owner_office_id), the summons, reply and dining, last year's attendance. That is all for the Senior Deacon, Junior Deacon, Steward and Organist; stewards may also have "Dining list" (kitchen totals and table plan, read) [custom].
- Inner Guard and Tyler get one extra view, "At the door" (shown only on a meeting night and to them): the expected members and apologies, the visitors expected, tick arrival (meetings.attendance.record) and record a visitor's lodge name and number. For a Brother with no lodge, 127(iii) requires "unattached" with his last lodge: Akrogon records that flag on the visit and counts visits (a Brother may attend one lodge only a limited number of times). Checking certificates is [custom].
- Tyler: elected (113) unless a subscribing member serves unpaid; may be a non-member (104(b)), so the account needs an office only, no membership. Must be a Master Mason (113). The Tyler's section never shows member contact details. Permissions: meetings.view, meetings.attendance.record. The Almoner, Treasurer and Secretary data stay hidden from all of these.
- Automations: only the generic ones: summons sent to them, reminder before the meeting.

### Royal Arch Representative (custom, not a Rule 104 office)
- Year: [custom]: liaison with the Chapter. I found nothing in the rules text I read.
- Section: "Chapter liaison": members who are Royal Arch companions (a member field), chapter dates, an announcement draft to members approved by the Secretary. Nothing more.
- Permissions: members.view (core), meetings.view. Private: none.

### Lodge Preceptor (custom, not a Rule 104 office)
- Year: [custom]; Lodges of Instruction are governed by Rules 132 to 135 (minutes recording attendance, 134); I did not read them in full.
- Section: "Instruction" (dates of the Lodge of Instruction, attendance, a candidate's progress) only if the lodge runs one; otherwise "My meeting duties" and nothing more.
- Permissions: meetings.view, members.view (core), mentoring.edit [N]. Private: none.

## 2. Shared building blocks (build once)
| Block | What | Serves | Phase now |
|---|---|---|---|
| Section registry and Home | code map: section key, menu name, permissions; union across holdings; "needs doing" | all 22 | Phase 2 (Home exists in design) |
| Members and status | people, memberships, dated statuses, career, field tiers | Secretary, Asst Sec, Membership Officer, Master, Mentor, Treasurer (core), RA Rep | 4.1 |
| Candidates | stages, notes, convert | Membership Officer, Secretary, Master | 4.2 |
| Meetings and attendance | plan, summons snapshot, replies, register, dining, minutes | Secretary, DC, ADC, Master, Wardens, door officers, Treasurer (dining) | 4.5 to 4.8 |
| Outbound mail engine | batches, hourly budget, sent log | Secretary, Treasurer, Almoner, Charity Steward, Membership Officer | 4.6 |
| Mailbox | IMAP/SMTP, drafts, grants (read/draft/send) | Secretary, Asst Sec, Treasurer, Almoner, Membership Officer | 5 |
| Approvals | generic request, maker, approver, decision, reason; maker is never the approver; used by transfers already | Secretary, Master, Treasurer, Asst Sec drafts, Almoner notice | extend Phase 2 `transfer_approvals`, new |
| Documents and templates | versioned templates, placeholders, issued snapshot (PDF, template version, facts) | Secretary, Master, Treasurer | 4 basic, 6 full |
| Dues and standing | charges, payments, allocations; one narrow function `standingAsAt(person, date)` | Treasurer, Secretary (certificate), Master (aggregate), returns | 6 |
| Reminders and tasks | office tasks, notices, scheduled prompts with idempotency key | all | 2 |
| Lodge-year calendar | by-law dates (election, installation, subscription year end, accounts date) | Master, Secretary, Treasurer, DC, Wardens | with 4 |
| Private vault | welfare and charity records with isolation and exclusion from search, export, reports | Almoner, Charity Steward | after 6 |
| Returns pack | figures and CSV for 146, 147, 151, 149, never submitted (out of scope) | Secretary, Treasurer, Master | 6 |
| Fixed workflow runner | jobs plus approvals with duplicate prevention; each workflow is code, not user-built | all automations here | built on `jobs`; Phase 7 builder later |

## 3. The clearance certificate under Rule 175
Rule 175: a lodge "shall grant a Certificate free of charge to a Brother whenever required by him" (i) member: certificate "to that effect" stating, "if such be the case", that he is not indebted; (ii) former member: whether he ceased by resignation under 183 or by exclusion, "the date and circumstances", whether indebted at the time and if so whether and when discharged. Suspension "shall be included". Dated; "unless handed to the Brother himself" it "shall be transmitted by registered post", envelope marked "Private and Confidential". "Except as provided by this Rule no Lodge shall grant a Certificate of any kind." Rule 148: a member two full years in arrears ceases to be a member, and 175 then applies as if excluded. Arrears are stated, never a reason to refuse.

Steps:
1. Request. By message: the Secretary opens the inbox; Akrogon suggests "possible clearance request" from sender and subject words (suggestion only; mail arrives on open or cron). By hand: "New request" on the member page or in "Clearance". Either creates a clearance_request: person, received date, how, link to the message. The Brother must be the requester (rule: "required by him"); a request from another lodge's Secretary is flagged for the Secretary to check. [custom, not a rule: a 14-day prompt if not granted.]
2. Member found. Match sender email against people.email (not unique); zero or several matches = the Secretary chooses; never automatic. Show the name, number, status history.
3. Case decided from status: current member (i); former (ii) with leaving type resigned (183), excluded (181) or ceased (148, treated as excluded); suspended: certificate includes suspension dates. Deceased: no request. Honorary members: treated as members (146 lists them) [CHECK].
4. No certificate. Rule 175 bars it for a Brother expelled from the Craft, resigned under the former Rule 277A, or to whom Paragraph 6 (resignation from the Craft under 183A in disciplinary circumstances, treated as expelled) applies. Phase 4 codes have none of these, so add a marker "no certificate may be granted" with the basis (expelled / 277A / Paragraph 6), set only by the Secretary with the Master's confirmation [custom check]. Akrogon blocks preparation with the reason in words. Do NOT widen it: the project docs say "resigned from the Craft", but the rule text names the former 277A and Paragraph 6 only. A plain 183A resignation is not named: [CHECK].
5. Standing read. Akrogon calls `standingAsAt(person, today)` for a member, and for a former member `standingAsAt(person, leaving date)` plus the date any debt was discharged. It returns only: indebted yes/no, clear-to date, discharged-on date, and the amount for the Secretary's screen (the rule asks whether, not how much; whether the amount is printed is [CHECK]). The Secretary needs finance.standing.read, not the ledger. The Treasurer sees each read in "Standing requests" (and may be notified). Arrears never block: the screen says "Indebted. The certificate states it. It may not be withheld."
   Before dues exist (Phase 6 not built): the Treasurer's attestation, a real path not a mock: the request creates an approval to the Treasurer ("Is X indebted, to what date, discharged when?"), the answer is stored with date and Treasurer's name and printed as "stated by the Treasurer on DATE". Cost: depends on the Treasurer's reply and is unverified against records; label it so. Replace it by the ledger read when Phase 6 lands; keep the attestation as the fallback.
6. Template. One lodge template in two forms (member, former member), versioned, fixed placeholders: lodge name and number, the Brother's name, member or former, joining/leaving dates, cause (183 resignation, 181 exclusion or 148 cessation) with date, indebted statement, discharge date, suspension statement, date issued, signature block (Secretary; whether the Master also signs is [custom]). "Provided by the lodge" statements are fixed text so nothing is invented. Template changes are approved before use: the Secretary approves a new version [owner's words]; a lodge setting may require the Master as well [custom].
7. Prepared draft: PDF from the template, a facts list (identity, status, source of standing and its date, any warning), no editing of statutory facts, only of the cover note.
8. Approval. The Secretary approves in "To approve". The Assistant Secretary may prepare, never approve. If the Brother is himself the Secretary, the Master approves (maker is never the approver).
9. Delivery. Per Rule 175 either handed to the Brother (record "handed on DATE by NAME") or sent by registered post. Akrogon prints the certificate and an envelope sheet marked "Private and Confidential"; the Secretary records "posted on DATE, reference". The Brother's postal address is read from the record. Email is not in the rule, so email delivery of the certificate is off by default and marked [CHECK] with UGLE; if allowed, send only a notice that it is ready and being posted, and never put arrears in an email. Never transmit to another lodge's Secretary: the rule hands it to the Brother.
10. Record. The issued snapshot (PDF hash, template version, facts, who approved, when), an audit entry with acting office, a delivery record, and a note for the Treasurer ("certificate issued for X") without arrears. Free of charge: no invoice. Report at the next meeting is [custom].
Edge cases: Former member who rejoined later: the record is the open (current) period; the old leaving is history. A request that arrives while a 183 resignation is within its 60-day withdrawal window: ask [CHECK]. A Brother who resigned after an exclusion notice (183 second proviso): the lodge may still vote; the status is "resigned, exclusion pending". Exclusion's own steps (181: 14-day registered notice to the Brother, 10-day notice to members, two-thirds by ballot; name and cause to the Grand Secretary 181(g)) are a Secretary checklist workflow, not part of the certificate.
Needs checking by someone with current UGLE knowledge: which cases fall under Paragraph 6; whether a 183A resignation not in disciplinary circumstances bars a certificate; certificate wording and signatories; whether amounts may be printed; whether emailing is acceptable; honorary members; the 60-day window.

## 4. Yearly moments shared by offices
- Summons (Secretary, Master, Treasurer, DC). Meeting dates checked for 139 and 140. The prepared summons carries what the rules put on it: election and sole-nomination notice (105(a)); a motion not to install the Master Elect (105(b)); a vacancy election (121); Treasurer-dispensation election notice, 10 days (112(c)); accounts and audit certificate (153(d)); candidate's particulars, sent at least 10 days before the ballot (164(b)); the election date of a candidate not yet initiated (159); exclusion notices to members, 10 days (181(a)(ii)), with the Brother's name omitted (181(c)); minutes either read or copied with the summons (144(iii)). Placeholders unresolved block publishing (Phase 4 rule). The Secretary approves; sending is batched; replies tracked.
- Elections (Master presides, Secretary runs, Treasurer's seat 112): Akrogon prepares the nomination list, the eligible list from office history (served as Master, Senior Warden or Junior Warden for a year, 105(a)), and the notice text. Ballots are not provided (not presented as constitutionally valid); the Secretary records the result and the Master approves. Audit committee election (153(c)).
- Audit of accounts (Treasurer, Charity Steward, Almoner for funds, Secretary): accounts pack from the ledger; audit committee list; auditor's certificate uploaded; timing check "meeting not later than the third after the accounts date" (153(d)); other funds follow (153(e)); the pack and certificate attach to the summons.
- Installation (Master, DC, Secretary, all officers): grouped scheduled transfer of offices from the Master's approved appointments (104(e), 116), IPM becomes the outgoing Master, each new holder gets the section set at once and the former holder loses it; handover checklists per office; running order for the DC; the 151 return drafted for the Master and Secretary to authenticate "immediately after installation". Installation within 5 weeks of election (105(b)): reminder.
- Returns (Secretary, Treasurer, Master): annual return 146 due one month after the subscription year end (London/Province) or three months elsewhere; fees remitted for every member on it whether paid or not, with the clear-to date for unpaid (147); changes in the year: deaths, resignations, cessations under 148, exclusions under 181; Provincial return 149; 152 penalty after six months. Akrogon prepares the figures and a CSV; it does not submit (out of scope); the two authenticators differ by text (see "Two texts").
- Dues (Treasurer, Secretary, Master): year-start charges (145), reminder ladder, 148 two-year watch, 181 may proceed for sums due six months (148), rights lost by-law default after at least three months (145, by-laws only). The Secretary receives only the narrow facts above.

## 5. Order of building
Size: S small, M medium, L large. Roadmap gate unchanged: no Phase 3 code before the Phase 2 milestone passes on a real host. Prerequisites that still stand: the IMAP speed prototype on a real host before mailboxes; a review of the ledger design with a real Treasurer before finance; passkeys before mailboxes and finance are used for real data (the roadmap and sign-in docs).

Slices a lodge can use one after another:
| # | Slice | Depends on | Size | A lodge can then |
|---|---|---|---|---|
| S0 | Phase 2 milestone (offices, assign, handover, tasks) | Phase 1 | L | Create its officers and hand them over |
| S1 | Default offices (22, grouped as 104(a), required, optional, custom) and the section registry and Home | S0 | S | See each officer's own home and tasks; Rule 104 warnings |
| S2 | Members core, import (4.0, 4.1, 4.3) | S0 | L | Hold the roll, status history |
| S3 | Meetings, summons, reply link, mail engine, minutes (4.5 to 4.8, 4.6) | S2 | L | Run the year; Secretary's biggest job |
| S4 | Mailbox with Assistant Secretary grant (5) | S0, passkeys, IMAP prototype | L | Real Secretary mailbox with drafts and approval |
| S5 | Approvals block and documents/templates (basic PDF, issued snapshot) plus clearance with Treasurer's attestation | S2, S4 (S3 helps) | M | Clearance certificate end to end |
| S6 | Treasurer: dues, cash book, standing function (6) | S2, Treasurer's review of the ledger | L | Dues, arrears, year end; clearance reads the ledger |
| S7 | Returns pack and installation return, lodge-year calendar | S2, S6 | M | 146, 147, 151 figures |
| S8 | Officer modules: Almoner, Charity, DC, Mentor, door sheet | S2, vault | M each | The rest of the offices |
| S9 | Automation builder (Phase 7) and bank import (Phase 8) | all | L | Lodge-defined automations |
Website (Phase 3) is not in this list.

Compared with the roadmap (Phase 3 website, 4 membership and meetings, 5 mailboxes, 6 documents and finance incl. clearance, then officer modules, 7 automation, 8 banking): the roadmap reaches a useful Secretary only after Phases 3, 4, 5 and 6, so the Secretary's mailbox waits for the website and the certificate waits for all of finance.
Options:
- A. Roadmap as written: lowest risk to the plan; website first; the Secretary gets summons after Phase 4 and mailbox after Phase 5, clearance last (Phase 6).
- B. Roadmap with Phase 3 after S5: a useful Secretary after S5 (summons, mailbox, drafts, clearance). Cost: the public website, theme sandbox and Members Login slip behind the Secretary's tools; the lodge keeps its old website until then; roadmap rule and exceptions for experiments 0A and 0C stay as they are; one heavy agent at a time still.
- C. Secretary-only vertical (members core, mailbox, clearance by attestation, skip meetings): fastest, but the summons, the Secretary's largest job, is missing and the mailbox needs the S3 mail engine anyway; not recommended.
Recommendation: B. S1 to S5 first, in this order, with the Treasurer's attestation as the first clearance path and the ledger read swapped in at S6. Cost: the website arrives later; the clearance depends on the Treasurer typing an answer until S6.

## 6. Questions for the owner (recommended answers)
1. Move Phase 3 (website) after S5 so the Secretary comes first? Recommended: yes.
2. Assistant Secretary as a mailbox grant (read+draft) on the Secretary's mailbox, with the Secretary approving, not as a deputy? Recommended: grant.
3. Default offices at setup: create all 22 vacant, pre-ticked only for the 9 regular plus Almoner and Charity Steward, the rest unticked and labelled (optional, not an officer under 104(f), custom)? Recommended: yes, as one step in the wizard (roadmap says Phase 2 "Offices and first assignments").
4. Clearance delivery: print and hand or registered post only; email only as a "ready" notice? Recommended: yes, email of the certificate itself off until UGLE confirms.
5. Template approval: the Secretary alone (your words) or with the Master? Recommended: the Secretary, with a lodge setting for a second approver.
6. Arrears visibility: Secretary sees only the narrow fact for a named request; Master sees aggregates; names only if the Treasurer grants it. Recommended: yes.
7. Before the ledger exists, is the Treasurer's attestation acceptable for clearance? Recommended: yes, labelled as such.
8. Which Rule texts apply (the current or amended 146, 147, 151, 183, 158, 159, 163) as a lodge setting chosen at setup? Recommended: ask at setup, default current, with the area list shown.

Not checked: Rules 160, 164(a)(ii), 132-135, 166-174, most of Rule 9, the Grand Lodge Certificate and Hermes/Portal practice, the Schedule beyond Paragraph 6; no screen, test or build was run. Risk: the Almoner and Treasurer data cannot be hidden from whoever holds a backup or the hosting account; say so to the lodge.
