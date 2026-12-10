# Plan: clearance certificates (issue 155)

Status: steps 1 to 4 are built on this branch (database tests written, not run); steps 5 and 6 are planned. The owner accepted all nine default answers below (recorded on issue 155). Brought forward from Phase 6 (roadmap, step 3 of the order). The rule text and the longer discussion are in `docs/research/office-sections-plan.md`, section 3; this plan does not copy them.

## Goal

A Brother asks his lodge (or chapter) for a certificate under Rule 175. The Secretary records the request; the Treasurer states on screen whether he is indebted, to what date, and when any debt was discharged (until the Treasurer's records exist this is a statement, labelled as such); the Secretary issues a plain PDF certificate that is handed over or posted. Free of charge, never refused for arrears, no email of the certificate itself. The lodge and the chapter are separate bodies: each has its own requests, officers and wording.

No UGLE branding: no logo, crest, coloured border or Grand Lodge name in the layout. The text says "Clearance certificate", the body's own name and number, and the facts. The wording is a draft that someone with current UGLE knowledge must check (CLAUDE.md known limitation; technical risk R17).

## Tables

Step 1, `clearance_requests` (plain uuid columns, no foreign keys, UUIDs from the app, days as `YYYY-MM-DD`):
- `id`, `body`, `person_id`, `requested_on` (day), `channel` (`in_person`, `letter`, `email`), `status` (`open`, `withdrawn`; step 2 adds `issued`), `open_marker` (1 while open, else null; unique with person and body, so two requests at once cannot both be open: the device of `membership_statuses.active_marker`), `created_at`, `updated_at`, `created_by`.
- The Treasurer's statement: `indebted` (null until stated), `clear_to` (day, nullable), `discharged_on` (day, nullable, only when indebted), `stated_at`, `stated_by_user_id`, `stated_by_office`. No name or address is kept: the name is read when shown, "Former member #…" once erased.
- Checks: body, status, marker state.

Step 3 (built, in the same migration): `issued_at`, `issued_by_user_id`, `issued_by_office`, `issued_case` (the case as read when it was issued, as JSON, no names), `template_version`; the status `issued`. Nothing of the certificate is kept, in Files or anywhere (owner's decision, overriding the default of question 5): the PDF is made on demand from the request, with the name read at that time, so a later change of the member's record never alters the facts printed and an erased member shows as "Former member". Step 4 (built, a second migration) adds delivery, recorded facts only: `delivered_how` (`handed`, `posted`), `delivered_on`, `post_reference` (only when posted), `delivered_at`, `delivered_by_user_id`, `delivered_by_office`.

No template table at first: the wording is code, versioned by a `template_version` number stored on each issued row. A lodge-edited template (the office-sections plan, "documents and templates") is a later step and an owner question.

## Services (`src/modules/clearance/`)

Every function checks its permission itself, again inside the transaction after the locks, and writes its audit entry in the same transaction. Errors carry a `code` as in members and minutes.
- `case.ts` (pure, no permission, unit tested): `caseOf(statuses)` reads a membership's status rows and returns `member` (with suspension periods, which Rule 175 says "shall be included"), `former` (cause `resigned`, `excluded`, `ceased` or `transferred_out`, and the day it ended), or `none` (deceased: no request).
- `openRequest(body, personId, { channel, requestedOn? })`: `clearance.manage`. Locks the membership row, refuses a deceased, erased or anonymised person (NOT_FOUND / DECEASED) and a second open request (EXISTS). Audit `clearance.opened`.
- `stateStanding(requestId, { indebted, clearTo?, dischargedOn? })`: `clearance.state`. Locks the request; only while open; the Treasurer never states for his own record (FORBIDDEN, as an officer never changes his own status). May be restated while open. Audit `clearance.stated` names the fields, never the values.
- `withdrawRequest(requestId)`: `clearance.manage`. Audit `clearance.withdrawn`.
- `listRequests(body)` and `getRequest(requestId)`: either permission. Show the name (a person erased in this body shows as "Former member"), number, case, status history in words, and the statement. Arrears never block: the screen says so.
- Step 3: `issueCertificate(requestId)` (records the facts and the template version; no file) and `certificatePdf(requestId)` (either right in the body; only issued requests; the route `/clearance/[id]/certificate` sends it as an attachment, `Cache-Control: no-store`, no name in the file name): `clearance.manage`; the maker is never the subject (the Secretary's own certificate is issued by another holder of the permission, or by the Master if the lodge gives him it); builds the PDF with `src/platform/pdf.ts` (as minutes do), keeps it with `files/generated`, quota check, written first and removed if the transaction fails.
- Step 4 (built): `recordDelivery(requestId, { how, on, reference? })`: `clearance.manage`; only an issued request (NOT_ISSUED); not for the officer's own record; the day not in the future and not before issuing; may be corrected, each time audited as `clearance.delivered` without values. `envelopePdf(requestId)`: the same readers and rules as `certificatePdf`, route `/clearance/[id]/envelope`: a cover sheet marked "Private and Confidential" with the name read now and the body, no address (the member's address is not read), no arrears, no name in the file name, nothing kept.

## Permissions (per body, only from office assignments and membership in that body)

- `clearance.manage` (already in the planned list; becomes real): the Secretary and Scribe E. Not the Master, not the Administrator office (it sees no members' data: `NOT_FOR_ADMINISTRATOR`).
- `clearance.state` (new): the Treasurer of each body. Nobody else, so the Secretary cannot state a debt; the Treasurer alone cannot open or issue.
- A lodge may edit either on any office. A chapter's Scribe E. and Treasurer are separate from the lodge's Secretary and Treasurer: a member of both acts individually in each. The Assistant Secretary and Assistant Scribe E. get nothing by default (no seat in the default set holds members data).
- Reading a request needs either permission. Nobody sees a list of arrears: only the one fact on a named request.

## Screens (step 2; plain pages that work without JavaScript, one design in `src/app/_ui`)

- `/clearance` (menu item for either permission, body tabs as Minutes): the open requests with a "New request" form (member search by name, channel, date), and the finished ones below.
- `/clearance/[id]`: the facts (name, number, the case in words, status history), the Treasurer's statement (a form for the holder of `clearance.state`: indebted yes or no, paid up to, discharged on), the cover note, buttons Withdraw and (step 2) Make the certificate. Words in `words.ts` as other sections; the certificate itself in plain British English.
- The member's own page offers nothing in step 1; a Brother asks his Secretary. Self-service is an owner question.

## Steps (small pull requests into `Development`, each with tests)

1. Done here: permissions, `clearance_requests`, both migrations, `case.ts`, open, state, withdraw, list, get; unit tests; database tests written and NOT run. No screen.
2. Done: screens `/clearance` and `/clearance/[id]`, the menu item (one link for either right), the audit words, `requestChoices`.
3. Done: the certificate PDF for the member and former-member cases (`certificate.ts`, draft wording marked on every certificate), `issueCertificate` (records the facts; no file), `certificatePdf` and the route `/clearance/[id]/certificate`, unit tests of the words. The amount owed is never held or printed.
4. Done: the delivery record, the cover sheet marked "Private and Confidential" (a second PDF made on demand), shown on `/clearance/[id]`. The note to the Treasurer is dropped: the Treasurer sees the request on his own screen, and no email carries arrears or the certificate.
5. The "no certificate may be granted" marker (expelled from the Craft, former Rule 277A, Paragraph 6), set by the Secretary and confirmed by the Master; blocks step 3 with the reason in words. NOT BUILT, and not to be built, until someone with current UGLE knowledge confirms which cases bar a certificate and who may set the marker (owner's decision on issue 155). Until then no marker, no column and no screen exist, and the Secretary declines outside Akrogon.
6. Replace the statement by the Treasurer's records when Phase 6 lands, keeping the statement as the fallback; a lodge-edited template.

## Owner questions (recommended default)

1. Is the Treasurer's statement acceptable until the ledger exists, printed as "stated by the Treasurer on DATE"? Default: yes.
2. Who issues? Default: the holder of `clearance.manage` alone; if the Brother is himself that officer, another holder of the permission or the Master. A second approver as a lodge setting later.
3. Which cases bar a certificate (expelled, former 277A, Paragraph 6) and who sets the marker? Default: step 5 as above, after someone with current UGLE knowledge confirms the cases. Until then the Secretary is trusted to decline outside Akrogon, and the plan builds no marker.
4. Does a `transferred_out` member get a certificate as a former member? Default: yes, cause printed as "transferred out". Honorary members as members. Both to be checked.
5. Decided by the owner: the certificate is not kept anywhere; it is made on demand from the request for either right in the body, only once issued.
6. May the amount owed be printed? Default: no, only whether he is indebted and the dates, as the rule asks. The amount is not collected in step 1.
7. Email: default off; at most a note that the certificate is ready and being posted, never with arrears.
8. May a member ask through his own page? Default: no, in step 1.
9. The certificate wording and signatories (Secretary alone, or Master too). Default: the Secretary signs; the draft wording in step 3 is marked for checking.
