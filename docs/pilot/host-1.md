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
| `Host` and `X-Forwarded-Host` | Not recorded. Needed before the address list can be relied on: run a request with both headers shown and note them here |
| Update from 0.0.5 to 0.0.6 on the Updates page | Pass, 9 seconds |
| Database backup (after 0.0.6, 8 December 2026) | Pass: made in half a second, downloaded whole through Cloudflare without being cached, refused to strangers |
| Going back to an earlier version | Not tested |
| Waking after an hour idle | Not tested |
| Processes over a day | Not tested |
| Cron ticks over a day | Not tested: no cron job yet. The tick was called by hand |
| Email ports and test message | Not tested: no mail settings |
