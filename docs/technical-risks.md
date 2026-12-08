# Technical risks

Reviewed at the end of every phase. **Rating** combines likelihood and harm.

| # | Risk | Rating | Response | Settled by |
|---|---|---|---|---|
| R1 | Next.js misbehaves under real cPanel hosting (Passenger and OpenLiteSpeed work in local containers; one real host is partly tested) | **High** | Pilot on two hosts before building features; PHP or a plain Node server are the fallbacks | Pilot |
| R2 | Hosts vary: no Node feature, old Node, tight limits | **High** | Published requirements, installer checks, a list of hosts known to work | Pilot, then ongoing |
| R3 | A Server Action redirect sends a session cookie to a local port on a shared server | **High** | Launcher setting, lint ban, regression test ([details](deployment-strategy.md#the-launcher-is-a-security-control)) | Pilot |
| R4 | Half-applied migration on MariaDB or MySQL | **High** | Verified backup first, small migrations, guided restore | Phase 1 restore test |
| R5 | Non-technical upgrade goes wrong | **High** | Signed zip, one update screen, kept previous release | Phase 1, then volunteers |
| R6 | Mailbox compromise equals account compromise | **High** | Short officer sessions, recent-code checks, passkeys early | After Phase 2 |
| R7 | Scope: the brief describes several products | **High** | Strict phases; each phase usable alone | Every phase |
| R8 | Node 22 ends 30 April 2027, while some hosts stop at 22 | Medium | Recommend the newest version the host offers; drop 22 in a planned release | Early 2027 |
| R9 | Login codes delayed or filtered as spam | Medium | Delivery test at setup; SPF, DKIM and DMARC guidance; recovery through the hosting account | Pilot |
| R10 | Host caps or blocks email | Medium | Configurable hourly rate, quota reserved for codes, port tests | Pilot |
| R11 | IMAP over short connections is too slow | Medium | Cached headers; prototype before the Phase 5 interface | Start of Phase 5 |
| R12 | No bank-feed provider confirmed that a small UK lodge can sign up to directly | Medium | Statement import first; the lodge links its own provider account when one is confirmed | See below |
| R13 | Own sign-in code contains a flaw | Medium | Small scope, race tests, external review | Phase 2 |
| R14 | Generated migration drops renamed data | Medium | Mandatory SQL review; upgrade test on populated data | Every migration |
| R15 | The project depends on one ORM whose API may change | Medium | Pinned versions; ORM use confined to services; it is built on Kysely | Ongoing |
| R16 | Puck fails keyboard or screen-reader testing | Medium | Own block schema, so the editor can be replaced | Start of Phase 3 |
| R17 | Wrong clearance wording or rules | Medium | Configurable; preset checked by someone with current UGLE knowledge | Phase 6 |
| R18 | Legal uncertainty over data protection | Medium | Stricter design by default, no compliance claims, qualified advice | Before release |
| R19 | WordPress theme import disappoints: PHP parts cannot convert | Medium | Prototype before promising; import report; WordPress alongside Akrogon as the exact option | Start of Phase 3 |
| R22 | Theme code harms the site or reaches signed-in users | Medium | Browser sandbox on public pages, proven with a hostile theme before scripts are allowed; restricted permission; versions and one-click restore | Phase 3 |
| R23 | The release signing key is stolen or lost | **High** | Kept off GitHub, offline backup, automatic installation is the lodge's choice | Before the first stable release |
| R21 | A free service changes its terms, reclaims a server or ends | Medium | Guides dated and rechecked each release; off-site backups; move by backup and restore | Ongoing |
| R20 | Two schedulers or duplicate email | Low | Leases and unique keys, `uncertain` state | Phase 1 tests *Implemented* (jobs table); Phase 7 tests for email |

## R12: Open Banking

**Model:** each lodge links its own bank account from its own installation. The lodge holds its own account with an authorised provider, enters those credentials in its own Akrogon, and approves access on its bank's pages. Data goes from the provider straight to the lodge's server. Akrogon.org is not involved: it runs no feed, holds no credentials and sells no service.

**What is unresolved** is which provider will accept a small lodge as a direct customer. No confirmed free or self-service route was found for a small UK association.

- GoCardless Bank Account Data has [closed new sign-ups](https://bankaccountdata.gocardless.com/new-signups-disabled).
- Plaid's own pages conflict on whether UK customers can use a free plan.
- TrueLayer, Yapily and Salt Edge publish no prices.
- Enable Banking offers free access to your own linked accounts, but UK coverage was not confirmed.
- Whether any would contract with an unincorporated lodge, and which treasurer accounts they cover, is unknown.

UK rules require the provider to reconfirm consent at least every 90 days ([FCA PS21/19](https://www.fca.org.uk/publication/policy/ps21-19.pdf)). The lodge should check its provider's terms on this. Akrogon will never ask for a bank password.

## Unverified assumptions

Everything in the pilot list in [deployment-strategy.md](deployment-strategy.md#cpanel-pilot-gate-before-phase-1), and everything under "Not tested" in [database-strategy.md](database-strategy.md#compatibility-matrix-spike-evidence).
