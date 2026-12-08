# Host 1: cPanel with Passenger

Tested on 7 December 2026 with version 0.0.6, deployed over FTPS and then updated from inside Akrogon. One run of `pilot:check`: every check passed.

| Item | Result |
|---|---|
| Server | cPanel, Passenger 6.2.2, Node 24.22.3, x86-64, glibc 2.28, behind Cloudflare |
| Database | MariaDB 11.4.14, binary logging off |
| Starts, refuses strangers, migrates, writes Greek text, tick | Pass |
| `tmp/restart.txt` starts a new process | Pass |
| Session cookie stays in the process on a redirect | Pass |
| Memory | 131 MB |
| Streaming | Works, unlike Apache with Passenger in our container. Still do not depend on it |
| `after()` work across a restart | Survived |
| Forwarded headers | Visitor address in `cf-connecting-ip` and `x-forwarded-for`. `x-forwarded-proto` is `https, https`, so never compare it with `https` exactly |
| `Host` and `X-Forwarded-Host` | Both hold the address the visitor typed, with and without `www`, behind Cloudflare (8 December 2026) |
| Update from 0.0.5 to 0.0.6 on the Updates page | Pass, 9 seconds |
| Database backup (after 0.0.6, 8 December 2026) | Pass: made in half a second, downloaded whole through Cloudflare without being cached, refused to strangers |
| Deploy of `942eaf8` with steps 1 to 7 (8 December 2026) | Pass, with and without `www` |
| Three waiting database changes | Pass in 4 seconds. Visitors got the "closed" page (503) for about 4 seconds |
| Restore of a chosen backup, very small database | Pass in 2.5 seconds, closed for about 2. A row added after the backup was gone. Refused without the confirmation word |
| Settings, history, updates and backups without signing in | Refused |
| Deploy of `2f85e0c` with the setup wizard (8 December 2026) | Pass. `/setup` asks for the setup code, because nobody is Administrator there yet. The earlier steps of the wizard do not apply: the site already has settings and tables |
| Last steps of the setup wizard, by the owner (8 December 2026): setup code, email settings with a test message, emailed sign-in code, first Administrator | Pass. Setup closed by itself afterwards, and the pilot secret no longer opens the settings. The owner's first try of the setup code was slow and then refused; the cause of the refusal is not known ([#62](https://github.com/fkitsantas/AKROGON/issues/62)) |
| Deploy of `b5b9a68` with the rest of Phase 1 (8 December 2026) | Pass. Strangers are asked to sign in on every private page |
| Deploy of `066a888` with offices, then its database change, applied by the owner on the Updates page (8 December 2026) | Pass: the first change here that alters existing tables. The backup was made first, the site is open again and no maintenance file is left. How long it was closed was not measured |
| Recovery file | Not tested yet |
| Going back to an earlier version | Not tested |
| Waking after an hour idle | Not tested |
| Processes over a day | Not tested |
| Cron ticks | A cPanel cron job calls every 15 minutes. It ran all morning on 8 December, each time seen in a new process, and ran one job at 10:30 UTC. A whole day has not been checked |
| Email ports and test message | Not tested: no mail settings |
