# Phase 0: cPanel pilot

**Goal:** find out whether Akrogon's prebuilt release works on real shared hosting before building features. The pilot app is a hosting test, not a product. Use an empty test database and no real lodge data.

**Status:** skeleton built and tested locally. On [one real cPanel host](host-1.md) every automatic check passed and it updated itself. **Email, a day of cron, waking when idle and a second host are still to be tested.**

## Results so far (7 December 2026, local containers)

Version 0.0.6, Node 24.21 on Debian (Arm), MariaDB 11.4, 1 GB memory limit, the published zip.

| Check | Apache 2.4.71 + Passenger 6.0.17 | OpenLiteSpeed 1.9.5 |
|---|---|---|
| Starts, refuses strangers, migrates, writes, tick | Pass | Pass |
| `tmp/restart.txt` starts a new process | Pass | Pass |
| Session cookie stays in the process on a redirect | Pass | Pass |
| Memory and threads | 124 MB, 11 | 113 MB, 11 |
| Stops when idle, then wakes | 0.3 s | 0.2 s |
| Streaming | **Buffered** until complete | Works |
| `after()` work across a restart | **Lost** (survived in an earlier run) | **Lost** (survived in an earlier run) |
| Processes seen at once | 1 | **Up to 8**, briefly, when busy or restarting |

Never rely on `after()` for work that must happen: use the `jobs` table.

The automatic tests run on the developer's computer for every change, and on GitHub only for a pull request into `main` (`.github/workflows/ci.yml`).

A container is not a cPanel account: no CloudLinux limits, no cPanel interface, no HTTPS, and Arm instead of x86-64. Shared hosts usually run LiteSpeed's commercial server, not OpenLiteSpeed. The setups are in [containers/](containers/); each needs the release zip and a `config.json` beside its `Dockerfile`. List in `hosts` the address you type in the browser, for example `localhost:8080`, with the port.

### Found and fixed while building it

- **LiteSpeed needs a `log` folder in the app.** Without it the app stopped at start with no message. The release now includes one.
- Next.js loads our modules twice, once for pages and actions and once for route handlers. Sharing one ORM between them fails, because each has its own copy of the entity classes. Each keeps its own pool of 3.
- Next.js leaves symbolic links in its build that zip files and File Manager may break. Those packages are now bundled, and the release build fails if a link appears.
- A Server Action called from a page that does not contain it is forwarded through the same internal address as redirects. With the launcher it fails without running, rather than leaking. Action callers must treat an empty reply as a failure.

## Deploy to a cPanel host

You need an account with **Setup Node.js App** offering Node 22.17 or later, a spare subdomain with HTTPS, and about 20 minutes.

1. **Build:** `npm ci --ignore-scripts && npm run release`. The zip is in `dist/`.
2. **Database:** in *MySQL Databases*, create an empty database and a user, and give the user all privileges on it. Use it for Akrogon only.
3. **Upload:** in *File Manager*, upload the zip to your home folder, **not** `public_html`, and extract it. You get `~/akrogon`.
4. **Configure:** first check in File Manager that the permissions of `~/akrogon/shared` are `0700`, and set them if not, so other accounts on the server cannot read your secrets. In that folder, copy `config.example.json` to `config.json` and fill it in. List your web addresses in `hosts` (lower case, no `https://`; a request for any other address is refused, and a missing list stops the app). Make each secret separately with `openssl rand -hex 32`; anything else, or the same one twice, is refused. Special characters in the database password must be URL-encoded. Remove the `smtp` and `imapHost` entries if you are not testing email.
5. **Create the app:** in *Setup Node.js App*, choose the newest of Node 26, 24 or 22 (22.17 or later), mode *Production*, root `akrogon`, your subdomain as the URL, and startup file `app.js`. **Do not click "Run NPM Install".**
6. **Open** `https://your-subdomain/pilot`, enter the pilot secret, and click the buttons in order. Once the database changes are applied, the Updates, Backups and Settings pages need either the pilot secret (while nobody is the Administrator) or a sign-in: open `/sign-in`, enter your email address and the code that is sent (email must be set up, see step 4; if not, use the recovery file described on that page), and press the button that makes you the Administrator. From then on the pilot secret opens only `/pilot` and the checks under `/api/pilot/`.
7. **Cron:** in *Cron Jobs*, every 15 minutes. First create `~/akrogon/shared/tick-header` containing `x-akrogon-tick: YOUR_TICK_SECRET` with permissions `0600`, then use:
   ```
   curl -fsS -X POST -H @$HOME/akrogon/shared/tick-header https://your-subdomain/api/internal/tick >/dev/null
   ```
8. **Run the automatic check** from your computer. Keep the secrets out of chat and out of the repository.
   ```
   PILOT_SECRET=... TICK_SECRET=... npm run pilot:check -- https://your-subdomain
   ```
   A copy with no `shared/config.json` is in setup mode and has no pilot secret yet: the check stops, failing "setup is finished", and says to finish the wizard at `/setup` first. The secret is then in `shared/config.json`.

   Once the site has an Administrator, the pilot secret no longer applies database changes. The check then does not press that button when nothing is waiting (it prints `INFO migrations apply`), and when changes are waiting it fails and tells you to apply them as the Administrator. The other checks need only the pilot secret.

## Record for each host

Copy this table into a file here named after the host. Leave out usernames, addresses and passwords.

| Item | Result |
|---|---|
| Provider, plan, web server, Node version, database version | |
| `pilot:check` output | |
| Wakes after an hour idle, and how long it takes | |
| Process count after a day (`processesSeen`) | |
| Forwarded headers: real visitor address, host and protocol | |
| Clicking nothing else, does the selector complain about `node_modules`? | |
| Cron ticks over a day, and their real interval | |
| SMTP 465 and 587, IMAP 993, test email received or marked as spam | |
| Upgrade: extract a second version, write its number to `current.txt`, restart | |
| Rollback: put the old number back, restart | |

## Finish

Delete the Node.js app, the cron job, the database and `~/akrogon`. Then decide: **go**, **go with limits**, or **stop and revisit the framework**.
