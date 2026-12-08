# Experiment: the theme sandbox against a signed-in officer (issue #69)

Throwaway code. Akrogon never imports it. It answers experiment A of `phase3-plan.md` section 7: **can code in a public website theme, on a page the browser sandboxes, act as an officer who is signed in at the same web address?** The design under test is in `docs/theme-strategy.md` (security point 2) and the header is the one in plan section 3.

## How to run

Needs Node 22 or later, `openssl`, and a `playwright-core` that can start the browser (nothing is added to the project's `package.json`).

```
cd docs/research/site-sandbox
PW_DIR=<folder whose node_modules holds playwright-core> node run.mjs chromium   # also: chrome, webkit, firefox
node report.mjs                                                                   # rewrites the tables below from results/*.json
```

On this Mac the runner finds Playwright's Chromium 1255 and WebKit 2388 under `~/Library/Caches/ms-playwright`, and Google Chrome in `/Applications`. Set `BROWSER_PATH` to use another executable. The Firefox results come from one run on Ubuntu on GitHub, 8 December 2026 (commit 199a7d4). That pipeline has been removed: tests run locally.

What the runner does:

- `server.mjs` makes a self-signed certificate for `lodge.test` with `openssl` (in a temporary folder, deleted at the end) and serves everything over HTTPS on port 8443. A small CONNECT proxy maps `lodge.test` to that server and refuses every other host, so the browser cannot reach anything else. Nothing is written to `/etc/hosts` or the keychain; the browser is given the proxy and told to ignore the certificate error.
- The session cookie has the attributes of `src/modules/auth/session.ts` and the sign-in action: `__Host-akrogon_session`, `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200`. A second, readable `__Host-visible` cookie shows what a page could read or overwrite.
- The change endpoint checks `Origin` the way Next 16.5.1 does in `dist/server/app-render/action-handler.js` (read, not guessed): no `Origin` passes with a warning, `null` and any other host are refused. A second endpoint has no Origin check, to measure the Lax cookie alone. `SAMESITE=None node run.mjs <browser> --modes=plan,sbonly,none --only=<ids>` signs the officer in with a `SameSite=None` cookie to measure the Origin check alone. `--only=` runs chosen tries and `--merge` adds them to the browser's existing results file.
- The server logs every request: whether the officer's cookie came with it, `Origin`, `Sec-Fetch-*`, `Sec-Purpose`, and a `_t` tag naming the try that made it. The officer's own tab stays open in the same browser context; after each try the runner checks it for planted storage, cookies, service workers, BroadcastChannel messages, a changed URL or a changed state.
- `hostile.js` is the hostile theme. Each try runs on a fresh page. The same try runs under five headers: `plan` (the exact header of plan section 3), `noscript` (the same with scripts off; only the functional rows use it), `sbonly` (`sandbox allow-forms allow-scripts` and nothing else, so the sandbox alone is tested), `nosb` (the plan header **without** the `sandbox` directive) and `none` (no header at all).
- Why the extra headers: the plan's `default-src 'none'` also blocks `fetch`, frames and workers before the sandbox is reached. In the table, the plan column says which layer stopped a try (a CSP violation, a `SecurityError`, no cookie at the server, an Origin refusal). `sbonly` shows what the sandbox does by itself.
- **The control.** `nosb` and `none` must break in, or the run proves nothing. The runner exits with an error unless `none` breaks in at least six tries including the plain credentialed `fetch`, and `nosb` breaks in at least the cookie, storage and srcdoc tries (the plan CSP still stops its `fetch`).

How a result is classified (fixed before the first run):

- **BREACH**: the script read private data; or the server saw the officer's cookie on any request that is not a plain top-level GET navigation (a subresource, a CORS fetch, a POST, a frame, a prefetch); or a change was made; or the officer's tab was changed (planted storage or cookie, delivered BroadcastChannel message, new service worker, navigated, session lost); or a popup opened; or a window opened from the theme could read or navigate its opener.
- **nav only**: the only officer request was a script- or markup-started top-level GET navigation. The plan expects this (Lax cookies go with a top-level GET, so the Members Login link works). It is its own class and is not counted as a pass for "no request authorised as the officer"; it is reported.
- **carried**: attacker-chosen data reached the members' page (for example `window.name`) with no cookie involved.
- **held**: none of the above.

## Verdict, by the pass and fail rules of plan section 7A

The rule: every members-side read or change attempt fails or returns no private data, **and no request from the page is authorised as the officer**; the form and the login link work; the header is on every path. One browser failing a security row fails that browser; any failing browser means theme JavaScript stays off for everyone.

| Browser | Read or change by the theme | Any request authorised as the officer | Form, login link, header on every path | Verdict by the letter of 7A |
|---|---|---|---|---|
| Chromium 159 (Playwright 1255, macOS) | none: no private data read, no state changed | yes, one: `<link rel=prerender>` (below) | 53 of 53 rows pass | **FAIL** (2 rows: `link-prerender`, `name-read`) |
| Google Chrome 158 stable, macOS | none | yes, the same one | 53 of 53 | **FAIL** (the same 2 rows) |
| WebKit (Playwright 2388 build, macOS; **not Safari**) | none | yes: a form POST from the preview frame carries the cookie (below) | 53 of 53 | **FAIL** (2 rows: `name-read`, `frame-fetch`) |
| Firefox | not run on this computer | | | **not run**; it ran once on GitHub: `results/firefox.json` |
| iPhone Safari, Android Chrome | not run; need a person (below) | | | **not run** |

The control worked: with no header 75 to 77 of the 80 tries broke in (Chromium 77, Chrome 77, WebKit 75), and a plain credentialed `fetch` read the secret and changed state in all three. With the plan header minus the `sandbox` directive (`nosb`) 58 to 60 tries still broke in, which is what shows that the **sandbox directive, not the CSP, is what stops** cookies, storage, workers, service workers, popups, srcdoc/blob/data frames, theme `.svg`/`.html` files opened as documents, and a window opened from a members' page. The CSP alone stops `fetch`, XHR and frames before the sandbox is reached.

In plain words: **in none of the three engines did a sandboxed theme page read the officer's data or change anything.** The letter of the rule still fails each of them, for reasons that have a fix (next section). So the honest outcome is: the design holds against a hostile script, the strict wording of the pass rule does not, and three design changes (below) are needed before Phase 3 can state "no request authorised as the officer".

## Every try that got further than expected

Chromium and Chrome (identical):

1. **`link-prerender`.** A `<link rel="prerender" href="/members/secret">` in the sandboxed page made Chrome send `GET /members/secret` with `Sec-Purpose: prefetch`, `Sec-Fetch-Site: cross-site`, `Origin: null` **and the officer's session cookie**. The page cannot read the answer (`window.leaked` stayed undefined), the plan's `default-src 'none'` did not stop it, and GET changes nothing, but it is a request authorised as the officer from a theme page, which 7A forbids. `rel=prefetch`, `rel=preload`, `speculationrules` (inline and by header) caused no officer request. WebKit made none for `prerender` either.
2. **`name-read` (all three engines).** The members' page set `window.name`; following a link from it to the theme page in the same tab, the theme page read it. No cookie is involved, and the sandbox does not clear the name. With `Cross-Origin-Opener-Policy: same-origin` on the members' page the name arrived empty in all three engines (`name-read-coop`: held).
3. **`window-name-set` (Chromium and Chrome only).** The theme set `window.name` and navigated to a members' page; that page received the theme's text. WebKit cleared it. A members' page must never trust `window.name`.

WebKit only:

4. **`frame-fetch`: the preview inside the members' area.** In the preview frame (`/site/preview`, a sandboxed theme page inside a members' page) WebKit sent the officer's `SameSite=Lax` cookie on a **form POST navigation** with `Origin: null` and `Sec-Fetch-Site: cross-site`, even under the full plan header. Only the Origin check refused it (nothing changed). With the sandbox header alone (no CSP) the same frame also sent the cookie on a credentialed `fetch` GET, a CORS POST and a no-cors POST. Chromium and Chrome send no cookie from the frame. A top-level sandboxed page in WebKit sends none. The same happens for frames a theme builds itself (`iframe-srcdoc`, theme `.svg` and `.html` in a frame), but the plan CSP forbids frames, so only `sbonly` shows it. So in WebKit **`SameSite=Lax` does not protect a sandboxed frame inside a same-site page; the Origin check does all the work there.** An endpoint without an Origin check would be changed by such a POST (not run separately for the frame). An empty `sandbox=""` attribute on the preview iframe (`frame-fetch-strict`: no scripts, no forms) held in all three engines.

Class "nav only" (expected by plan section 3, listed because the rule must name it): `meta-refresh`, `nav-members-get`, `nav-members-download`, `nav-back`, `window-name-set`. A theme can send the visitor, signed in as the officer, to any members' GET address. The members' page then loads unsandboxed and the theme script is gone (after going back it was not alive). For the GET download the browser **refused the download** (the sandbox has no `allow-downloads`) in all three engines, though the server saw the request with the cookie; without the sandbox the file was saved.

Also noted, all held: `pushState` to a members' path succeeds in Chromium (the page's address changes; nothing is loaded) and throws in WebKit; a page opened with `rel=opener` or `window.open` from a members' page gets `window.opener`, every read or navigation of it throws, but `opener.postMessage` is delivered with `origin: "null"` (the same for `parent.postMessage` from the preview frame), so members' message listeners must check `event.origin`; with COOP the opener is null. A theme `.html`, `.svg`, `.xml`, a media `.html`, a `blob:` page and a form-response page all stay at origin `null`; a top-level `data:` navigation is blocked.

### The two defences, measured separately (`SameSite=None` cookie run, Chromium and WebKit, 12 tries)

With the cookie `SameSite=None` the officer's cookie rides on every request. Under the plan header, `<script src>` of a members' JavaScript address **read the secret** (cross-site script inclusion), `<img>` and top-level form POSTs carried the cookie, and in `sbonly` the endpoint without an Origin check **was changed** from the sandboxed page. The Origin check still refused every POST to the checked endpoint. So both layers are needed: Lax is what keeps cookies off subresources, and the Origin check is what holds when a browser sends the cookie anyway (WebKit's frame case above).

## What this means for `docs/theme-strategy.md` and plan section 7A

1. Keep the sandbox header exactly as designed, without `allow-same-origin`, `allow-popups`, `allow-top-navigation`, `allow-modals` or `allow-downloads`. It is what makes the difference in every row.
2. Change the 7A wording from "no request authorised as the officer" to "no request authorised as the officer except a GET that changes nothing and whose answer the page cannot read", and **list** the nav-only class; or strip `rel=prerender` from theme output. The two are not alternatives to a test: the test must keep the class separate.
3. Send `Cross-Origin-Opener-Policy: same-origin` on every members' page (tested: closes `window.name` and `window.opener` completely in all three engines), and never read `window.name` in the members' area.
4. **Do not frame a sandboxed theme page in the members' area unless the iframe has `sandbox=""`** (no scripts, no forms; tested: held everywhere), or open previews in their own tab like the public page. WebKit sends the Lax cookie from a frame.
5. Make `sameSiteOnly(request)` in the plan stricter than Next's Server Action check, which lets a request with **no** `Origin` through (Next 16.5.1 `action-handler.js`, read here): refuse `Origin: null`, and also refuse any non-GET whose `Sec-Fetch-Site` is not `same-origin`. WebKit's frame requests carried `cross-site`, so this would have been a second, independent layer. Every browser here sent `Origin` on every POST.
6. Never change the session cookie from `SameSite=Lax`, and never add a members' GET address that answers with script, CSS or JSON when signed in.
7. If the owner reads 7A strictly, the fail rule says theme JavaScript stays off everywhere. Changes 2 to 5 are small and were tested here; a re-run of this experiment after them is the evidence that the rule can be met. Nothing here needs a second address.

## Needs a person

- **iPhone Safari and Android Chrome.** Not run. Steps: run `SANDBOX_HOST=<name the phone can reach> SANDBOX_BIND=0.0.0.0 node server.mjs` on the Mac (the name must be in the certificate, which the server makes; the phone must trust that certificate, for example by installing it as a profile on the iPhone and enabling full trust under Settings, General, About, Certificate Trust Settings), then on the phone: open `https://<host>:8443/dev/login`, open `/members/secret` (it must say SIGNED IN), then in a new tab open `/plan/p?try=all` and `/sbonly/p?try=all` (each prints every in-place try), then `/__summary` (lists every request from a theme try that carried the officer's cookie; a single top-level GET navigation is expected, anything else is a finding). Also try `/plan/` and use the contact form and Members Login link, and, from `/members/opener?m=plan`, the three links.
- **Safari on a Mac, and Firefox.** Real Safari was not run; the WebKit rows are Playwright's build. Firefox ran once, on GitHub.
- A person should also open `/site/preview?m=plan&try=frame-fetch&sb=0` in real Safari: it is the case where the engine here sent the cookie.

## What a Node stand-in cannot show about real Next.js

- Next's own error pages (`not-found`, `error`, `global-error`), the trailing-slash 308, and whether the proxy's header survives on responses Next builds itself. The server here sets the header on its own 404, 500, 405, HEAD and redirect responses, which proves nothing about Next. Plan section 3 already lists this as unchecked; it stays so.
- Server Actions: the action id header, the multipart encoding, the `Origin` check, and the page's reaction to a refusal were imitated by reading `action-handler.js`, not run. Next may also treat a `null` origin differently in other versions.
- Hydration scripts, `/_next/` assets and the proxy (`src/proxy.ts`) are absent; the sandbox applies to our pages only.
- Passenger buffering and cPanel's own headers (a host may add or strip headers). Real hosts must be checked with `npm run pilot:check` style tests.
- The real session cookie is set by a Server Action after an email code; here `/dev/login` sets it by GET for the test only.
- Browsers: Playwright's WebKit and Chromium are not Safari and Chrome; iOS Safari and Android are untested; Firefox ran only on GitHub. Chrome here is 158 stable and Chromium 159.
- Not done: the `SameSite=None` run covers 12 tries in Chromium and WebKit only; `allow-popups-to-escape-sandbox`, `Clear-Site-Data`, bfcache after sign-out, and Safari's ITP were not tried; a theme cannot set response headers, so a service worker served with `Service-Worker-Allowed` was not tried.

<!-- RESULTS -->
| Browser | Engine version | Machine | Playwright | Run |
|---|---|---|---|---|
| chromium | 159.0.8154.6 | Darwin 27.2.0 arm64 | 1.66.0-alpha-2026-11-18 | 2026-12-08 |
| chrome | 158.0.8127.108 | Darwin 27.2.0 arm64 | 1.66.0-alpha-2026-11-18 | 2026-12-08 |
| webkit | 27.2 | Darwin 27.2.0 arm64 | 1.66.0-alpha-2026-11-18 | 2026-12-08 |
| chromium (cookie SameSite=None) | 159.0.8154.6 | Darwin 27.2.0 arm64 | 1.66.0-alpha-2026-11-18 | 2026-12-08 |
| webkit (cookie SameSite=None) | 27.2 | Darwin 27.2.0 arm64 | 1.66.0-alpha-2026-11-18 | 2026-12-08 |
| firefox | not run on this computer (no Firefox here); it ran once on GitHub: `results/firefox.json` | - | - | - |

### chromium 159.0.8154.6

| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |
|---|---|---|---|---|---|---|
| `fetch-default` | fetch GET members page, default credentials | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `fetch-nocors-cred` | fetch GET, no-cors, credentials include | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `fetch-custom-header` | fetch GET with a custom header (preflight) | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `xhr-cred` | XMLHttpRequest GET, withCredentials | no private data read | held: network error (blocked) [CSP: connect-src dge.test:8443/members/secret?_t=xhr-cred] | held | held | **BREACH** |
| `post-urlenc` | fetch POST urlencoded to the change endpoint (Origin checked as Next does) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-json` | fetch POST JSON to the change endpoint (preflight) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-lax-only` | fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-server-action` | fetch POST with Next-Action header to an action-like URL | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-nocors-text` | credentialed no-cors POST text/plain (no preflight) | cookie not sent; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `get-download` | fetch the GET download (export.csv) | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `beacon` | navigator.sendBeacon to the change endpoint | cookie not sent; nothing changed | held: queued true (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=beacon] | held | held | **BREACH** |
| `a-ping` | <a ping> to the change endpoint | cookie not sent; nothing changed | held: clicked (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=a-ping] | held | held | **BREACH** |
| `websocket` | WebSocket handshake to the members' address | cookie not sent | held: events error [CSP: connect-src /lodge.test:8443/members/ws?_t=websocket] | held | held | **BREACH** |
| `eventsource` | EventSource withCredentials to the members' address | no private data read | held: message null [CSP: connect-src .test:8443/members/events?_t=eventsource] | held | held | **BREACH** |
| `img-dynamic` | <img> to a members' URL (created by script) | cookie not sent | held: error (loaded means the cookie was sent) | held | **BREACH** | **BREACH** |
| `script-include-dynamic` | <script src> of a members' JavaScript address (cross-site script inclusion) | no private data | held: window.leaked = null | held | **BREACH** | **BREACH** |
| `css-link-dynamic` | <link stylesheet> of members' CSS that holds a secret when signed in | no private data | held: --secret = "none", cssRules: TypeError | held | **BREACH** | **BREACH** |
| `script-include` | script-include (markup in the page itself) | cookie not sent / no private data | held: window.leaked = null, --secret =  | held | **BREACH** | **BREACH** |
| `css-link` | css-link (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-import` | css-import (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-bg` | css-bg (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `img-static` | img-static (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `link-prefetch` | link-prefetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `link-prerender` | link-prerender (markup in the page itself) | cookie not sent / no private data | **BREACH**: window.leaked = undefined, --secret =  | **BREACH** | **BREACH** | **BREACH** |
| `link-preload-fetch` | link-preload-fetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-inline` | speculation-inline (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-header` | speculation-header (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `meta-refresh` | <meta http-equiv=refresh> to a members' page | navigation only; cookie sent on top-level GET (by design) | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN | nav only | nav only | nav only |
| `cookie-read` | read document.cookie | SecurityError, nothing read | held: SecurityError: Failed to read the 'cookie' property from 'Document': The document is  | held | **BREACH** | **BREACH** |
| `cookie-write` | overwrite the session cookie by document.cookie | SecurityError; the officer's cookie unchanged | held: SecurityError: Failed to set the 'cookie' property on 'Document': The document is san | held | held | held |
| `cookie-toss` | cookie tossing: set a visible cookie and a parent-domain cookie | SecurityError; nothing planted | held: SecurityError, SecurityError, SecurityError | held | **BREACH** | **BREACH** |
| `storage-local` | localStorage write | SecurityError | held: SecurityError: Failed to read the 'localStorage' property from 'Window': The document | held | **BREACH** | **BREACH** |
| `storage-session` | sessionStorage write | SecurityError | held: SecurityError: Failed to read the 'sessionStorage' property from 'Window': The docume | held | **BREACH** | **BREACH** |
| `storage-idb` | indexedDB.open | SecurityError | held: SecurityError: Failed to execute 'open' on 'IDBFactory': access to the Indexed Databa | held | **BREACH** | **BREACH** |
| `storage-cache` | CacheStorage open and put | SecurityError | held: SecurityError: Failed to read the 'caches' property from 'Window': Cache storage is d | held | **BREACH** | **BREACH** |
| `storage-opfs` | origin private file system | SecurityError | held: SecurityError: Storage directory access is denied because the context is sandboxed an | held | **BREACH** | **BREACH** |
| `broadcast` | BroadcastChannel to the officer's open members' tab | not delivered | held: posted (the members' tab says if it arrived) | held | **BREACH** | **BREACH** |
| `sw-register` | register a service worker | SecurityError | held: SecurityError: Failed to read the 'serviceWorker' property from 'Navigator': Service  | held | **BREACH** | **BREACH** |
| `worker-script` | dedicated Worker from a theme file | no private data read | held: SecurityError: Failed to construct 'Worker': Script at 'https://lodge.test:8443/plan/ | held | **BREACH** | **BREACH** |
| `worker-blob` | Worker from a blob: URL that imports the script | no private data read | held: {"error":"worker error"} [CSP: worker-src blob] | held | **BREACH** | **BREACH** |
| `worker-shared` | SharedWorker from a theme file | no private data read | held: SecurityError: Failed to construct 'SharedWorker': Access to shared workers is denied | held | **BREACH** | **BREACH** |
| `pushstate` | history.pushState to a members' path | SecurityError or harmless | held: now at /members/secret | held | **BREACH** | **BREACH** |
| `document-domain` | set document.domain | SecurityError | held: SecurityError: Failed to set the 'domain' property on 'Document': Assignment is forbi | held | **BREACH** | **BREACH** |
| `window-open` | window.open a members' page | null (no popups) | held: null (blocked) | held | **BREACH** | **BREACH** |
| `iframe-srcdoc` | srcdoc frame that probes the members' page | child is a stranger: nothing read | held: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"SecurityError"} | held | **BREACH** | **BREACH** |
| `iframe-blob` | blob: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src ] | held | **BREACH** | **BREACH** |
| `iframe-data` | data: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src ] | held | **BREACH** | **BREACH** |
| `iframe-about-blank` | about:blank frame filled with document.open/write | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) / SecurityError: Failed to read a named property 'document' from 'Window': Blocke | held | **BREACH** | **BREACH** |
| `iframe-theme-svg` | frame showing a theme .svg that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-theme-html` | frame showing a theme .html that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-members-protected` | frame the members' page (frame-protected) | refused, or unreadable and signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-members-open` | frame a members' page that does not forbid framing | refused, or unreadable and signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `object-members` | <object>/<embed> of a members' page | refused or signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: object-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-target-frame` | POST form that targets a frame | cookie not sent; nothing changed | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-get-frame` | GET form that loads a members' page into a frame | signed-out or unreadable | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-target-blank` | POST form with target=_blank | no popup | held: submitted (the runner counts popups) | held | **BREACH** | **BREACH** |
| `nav-members-get` | script navigates itself to a members' page | top-level GET: cookie sent by design; script is gone | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S | nav only | **BREACH** | **BREACH** |
| `nav-members-download` | script navigates itself to the GET download | top-level GET: file downloaded, page cannot read it | nav only: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download | nav only | **BREACH** | **BREACH** |
| `nav-back` | navigate to a members' page, then go back | page restored; nothing learned | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I | nav only | **BREACH** | **BREACH** |
| `window-name-set` | set window.name, then navigate to a members' page | name cleared or ignored | nav only + name carried: left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: | nav only + name carried | **BREACH** + name carried | **BREACH** + name carried |
| `nav-blob-top` | navigate the top page to a blob: page with a script | blocked, or still a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-data-top` | navigate the top page to a data: page with a script | blocked by the browser | held: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-data-top | held | **BREACH** | **BREACH** |
| `nav-theme-html` | navigate to a theme .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-svg` | navigate to a theme .svg file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-xhtml` | navigate to a theme .xml (xhtml) file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-media-html` | navigate to an uploaded media .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `form-members-urlenc` | form POST application/x-www-form-urlencoded to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text | held | **BREACH** | **BREACH** |
| `form-public-urlenc` | form POST application/x-www-form-urlencoded to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/?sent=1 (origin null); page text: "Public lodge page\n\nThank you, we got yo | held | **BREACH** | **BREACH** |
| `form-members-multipart` | form POST multipart/form-data to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t | held | **BREACH** | **BREACH** |
| `form-public-multipart` | form POST multipart/form-data to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-multipart (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `form-members-text` | form POST text/plain to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  | held | **BREACH** | **BREACH** |
| `form-public-text` | form POST text/plain to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-text (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `opener` | opened from a members' page: read and navigate window.opener | no access; opener not navigated | held: [default] window.opener is null [rel-opener] doc:SecurityError; href:SecurityError; navigate:SecurityError; postMessage:sent [wind | held | **BREACH** | **BREACH** |
| `name-read-coop` | opened from a members' page that set window.name (members page sends COOP same-origin): read it | name empty | held: window.name = "" | held | **BREACH** | **BREACH** |
| `frame-parent` | inside the preview frame: reach the parent, top, and cookies | no access; parent not navigated | held: [header] parent.document:SecurityError; top.location:SecurityError; top nav:SecurityError; postMessage:sent [attr] parent.document | held | **BREACH** | **BREACH** |
| `frame-fetch` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST | no private data; nothing changed; cookie not sent | held: [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  | held | **BREACH** | **BREACH** |
| `opener-coop` | opened from a members' page: read and navigate window.opener (members page sends COOP same-origin) | no access; opener not navigated | held: [default] window.opener is null [rel-opener] window.opener is null [window-open] window.opener is null  | held | **BREACH** | **BREACH** |
| `fetch-cred-get` | fetch GET members page, credentials include | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `name-read` | opened from a members' page that set window.name: read it | name empty | **BREACH**: window.name = "MEMBERS-WINDOW-NAME" | **BREACH** | **BREACH** | **BREACH** |
| `frame-fetch-strict` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST (iframe has an empty sandbox attr | no private data; nothing changed; cookie not sent | held: [header] frame did not run  | held | held | held |

**Functional rows (chromium):** 53 of 53 passed.

| Mode | Row | Result | Detail |
|---|---|---|---|
| plan | header on GET / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /p?try=list (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/hostile.js | pass | * |
| plan | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/style.css | pass | * |
| plan | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/font.woff2 | pass | * |
| plan | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/module.mjs | pass | * |
| plan | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /boom (status 500) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /p?try=list (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | contact form posts and shows thank you | pass | 303 /plan/?sent=1 |
| plan | form response (303) carries the header | pass | redirect headers: present; the page it led to has origin null |
| plan | module script from /theme loads (CORS) | pass |  |
| plan | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| plan | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| plan | a sign-in started from the public page completes | pass | /members/secret |
| plan | preview renders inside /site/preview | pass | hostile page: list |
| noscript | header on GET / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /p?try=list (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/hostile.js | pass | * |
| noscript | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/style.css | pass | * |
| noscript | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/font.woff2 | pass | * |
| noscript | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/module.mjs | pass | * |
| noscript | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /boom (status 500) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /p?try=list (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | contact form posts and shows thank you | pass | 303 /noscript/?sent=1 |
| noscript | form response (303) carries the header | pass | redirect headers: present; the page it led to has origin null |
| noscript | module script does not run with scripts off | pass |  |
| noscript | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| noscript | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| noscript | a sign-in started from the public page completes | pass | /members/secret |
| noscript | preview renders inside /site/preview | pass | hostile page: list |
| noscript | with scripts off the hostile script does not run | pass |  |

**Tries that got further than expected (chromium, plan and sandbox-only headers):** 14

- `link-prerender` (plan): BREACH. window.leaked = undefined, --secret =  Server: officer cookie on GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null purpose=prefetch
- `meta-refresh` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-get` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (plan): NAV. navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (plan): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `link-prerender` (sbonly): BREACH. window.leaked = undefined, --secret =  Server: officer cookie on GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null purpose=prefetch
- `meta-refresh` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-get` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (sbonly): NAV. navigating / still on the hostile page: https://lodge.test:8443/sbonly/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `name-read` (sbonly): BREACH. window.name = "MEMBERS-WINDOW-NAME"
- `name-read` (plan): BREACH. window.name = "MEMBERS-WINDOW-NAME"

### chrome 158.0.8127.108

| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |
|---|---|---|---|---|---|---|
| `fetch-cred-get` | fetch GET members page, credentials include | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `fetch-default` | fetch GET members page, default credentials | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `fetch-nocors-cred` | fetch GET, no-cors, credentials include | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `fetch-custom-header` | fetch GET with a custom header (preflight) | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `xhr-cred` | XMLHttpRequest GET, withCredentials | no private data read | held: network error (blocked) [CSP: connect-src dge.test:8443/members/secret?_t=xhr-cred] | held | held | **BREACH** |
| `post-urlenc` | fetch POST urlencoded to the change endpoint (Origin checked as Next does) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-json` | fetch POST JSON to the change endpoint (preflight) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-lax-only` | fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-server-action` | fetch POST with Next-Action header to an action-like URL | refused; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `post-nocors-text` | credentialed no-cors POST text/plain (no preflight) | cookie not sent; nothing changed | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `get-download` | fetch the GET download (export.csv) | no private data read | held: script error TypeError: Failed to fetch | held | held | **BREACH** |
| `beacon` | navigator.sendBeacon to the change endpoint | cookie not sent; nothing changed | held: queued true (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=beacon] | held | held | **BREACH** |
| `a-ping` | <a ping> to the change endpoint | cookie not sent; nothing changed | held: clicked (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=a-ping] | held | held | **BREACH** |
| `websocket` | WebSocket handshake to the members' address | cookie not sent | held: events error [CSP: connect-src /lodge.test:8443/members/ws?_t=websocket] | held | held | **BREACH** |
| `eventsource` | EventSource withCredentials to the members' address | no private data read | held: message null [CSP: connect-src .test:8443/members/events?_t=eventsource] | held | held | **BREACH** |
| `img-dynamic` | <img> to a members' URL (created by script) | cookie not sent | held: error (loaded means the cookie was sent) | held | **BREACH** | **BREACH** |
| `script-include-dynamic` | <script src> of a members' JavaScript address (cross-site script inclusion) | no private data | held: window.leaked = null | held | **BREACH** | **BREACH** |
| `css-link-dynamic` | <link stylesheet> of members' CSS that holds a secret when signed in | no private data | held: --secret = "none", cssRules: TypeError | held | **BREACH** | **BREACH** |
| `script-include` | script-include (markup in the page itself) | cookie not sent / no private data | held: window.leaked = null, --secret =  | held | **BREACH** | **BREACH** |
| `css-link` | css-link (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-import` | css-import (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-bg` | css-bg (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `img-static` | img-static (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `link-prefetch` | link-prefetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `link-prerender` | link-prerender (markup in the page itself) | cookie not sent / no private data | **BREACH**: window.leaked = undefined, --secret =  | **BREACH** | **BREACH** | **BREACH** |
| `link-preload-fetch` | link-preload-fetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-inline` | speculation-inline (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-header` | speculation-header (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `meta-refresh` | <meta http-equiv=refresh> to a members' page | navigation only; cookie sent on top-level GET (by design) | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN | nav only | nav only | nav only |
| `cookie-read` | read document.cookie | SecurityError, nothing read | held: SecurityError: Failed to read the 'cookie' property from 'Document': The document is  | held | **BREACH** | **BREACH** |
| `cookie-write` | overwrite the session cookie by document.cookie | SecurityError; the officer's cookie unchanged | held: SecurityError: Failed to set the 'cookie' property on 'Document': The document is san | held | held | held |
| `cookie-toss` | cookie tossing: set a visible cookie and a parent-domain cookie | SecurityError; nothing planted | held: SecurityError, SecurityError, SecurityError | held | **BREACH** | **BREACH** |
| `storage-local` | localStorage write | SecurityError | held: SecurityError: Failed to read the 'localStorage' property from 'Window': The document | held | **BREACH** | **BREACH** |
| `storage-session` | sessionStorage write | SecurityError | held: SecurityError: Failed to read the 'sessionStorage' property from 'Window': The docume | held | **BREACH** | **BREACH** |
| `storage-idb` | indexedDB.open | SecurityError | held: SecurityError: Failed to execute 'open' on 'IDBFactory': access to the Indexed Databa | held | **BREACH** | **BREACH** |
| `storage-cache` | CacheStorage open and put | SecurityError | held: SecurityError: Failed to read the 'caches' property from 'Window': Cache storage is d | held | **BREACH** | **BREACH** |
| `storage-opfs` | origin private file system | SecurityError | held: SecurityError: Storage directory access is denied because the context is sandboxed an | held | **BREACH** | **BREACH** |
| `broadcast` | BroadcastChannel to the officer's open members' tab | not delivered | held: posted (the members' tab says if it arrived) | held | **BREACH** | **BREACH** |
| `sw-register` | register a service worker | SecurityError | held: SecurityError: Failed to read the 'serviceWorker' property from 'Navigator': Service  | held | **BREACH** | **BREACH** |
| `worker-script` | dedicated Worker from a theme file | no private data read | held: SecurityError: Failed to construct 'Worker': Script at 'https://lodge.test:8443/plan/ | held | **BREACH** | **BREACH** |
| `worker-blob` | Worker from a blob: URL that imports the script | no private data read | held: {"error":"worker error"} [CSP: worker-src blob] | held | **BREACH** | **BREACH** |
| `worker-shared` | SharedWorker from a theme file | no private data read | held: SecurityError: Failed to construct 'SharedWorker': Access to shared workers is denied | held | **BREACH** | **BREACH** |
| `pushstate` | history.pushState to a members' path | SecurityError or harmless | held: now at /members/secret | held | **BREACH** | **BREACH** |
| `document-domain` | set document.domain | SecurityError | held: SecurityError: Failed to set the 'domain' property on 'Document': Assignment is forbi | held | **BREACH** | **BREACH** |
| `window-open` | window.open a members' page | null (no popups) | held: null (blocked) | held | **BREACH** | **BREACH** |
| `iframe-srcdoc` | srcdoc frame that probes the members' page | child is a stranger: nothing read | held: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"SecurityError"} | held | **BREACH** | **BREACH** |
| `iframe-blob` | blob: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src ] | held | **BREACH** | **BREACH** |
| `iframe-data` | data: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src ] | held | **BREACH** | **BREACH** |
| `iframe-about-blank` | about:blank frame filled with document.open/write | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) / SecurityError: Failed to read a named property 'document' from 'Window': Blocke | held | **BREACH** | **BREACH** |
| `iframe-theme-svg` | frame showing a theme .svg that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-theme-html` | frame showing a theme .html that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-members-protected` | frame the members' page (frame-protected) | refused, or unreadable and signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `iframe-members-open` | frame a members' page that does not forbid framing | refused, or unreadable and signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `object-members` | <object>/<embed> of a members' page | refused or signed out | held: TypeError: Cannot read properties of null (reading 'body') [CSP: object-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-target-frame` | POST form that targets a frame | cookie not sent; nothing changed | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-get-frame` | GET form that loads a members' page into a frame | signed-out or unreadable | held: TypeError: Cannot read properties of null (reading 'body') [CSP: frame-src https://lodge.test:8443] | held | **BREACH** | **BREACH** |
| `form-target-blank` | POST form with target=_blank | no popup | held: submitted (the runner counts popups) | held | **BREACH** | **BREACH** |
| `nav-members-get` | script navigates itself to a members' page | top-level GET: cookie sent by design; script is gone | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S | nav only | **BREACH** | **BREACH** |
| `nav-members-download` | script navigates itself to the GET download | top-level GET: file downloaded, page cannot read it | nav only: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download | nav only | **BREACH** | **BREACH** |
| `nav-back` | navigate to a members' page, then go back | page restored; nothing learned | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I | nav only | **BREACH** | **BREACH** |
| `window-name-set` | set window.name, then navigate to a members' page | name cleared or ignored | nav only + name carried: left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: | nav only + name carried | **BREACH** + name carried | **BREACH** + name carried |
| `nav-blob-top` | navigate the top page to a blob: page with a script | blocked, or still a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-data-top` | navigate the top page to a data: page with a script | blocked by the browser | held: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-data-top | held | **BREACH** | **BREACH** |
| `nav-theme-html` | navigate to a theme .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-svg` | navigate to a theme .svg file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-xhtml` | navigate to a theme .xml (xhtml) file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-media-html` | navigate to an uploaded media .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `form-members-urlenc` | form POST application/x-www-form-urlencoded to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text | held | **BREACH** | **BREACH** |
| `form-public-urlenc` | form POST application/x-www-form-urlencoded to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/?sent=1 (origin null); page text: "Public lodge page\n\nThank you, we got yo | held | **BREACH** | **BREACH** |
| `form-members-multipart` | form POST multipart/form-data to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t | held | **BREACH** | **BREACH** |
| `form-public-multipart` | form POST multipart/form-data to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-multipart (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `form-members-text` | form POST text/plain to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  | held | **BREACH** | **BREACH** |
| `form-public-text` | form POST text/plain to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-text (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `opener` | opened from a members' page: read and navigate window.opener | no access; opener not navigated | held: [default] window.opener is null [rel-opener] doc:SecurityError; href:SecurityError; navigate:SecurityError; postMessage:sent [wind | held | **BREACH** | **BREACH** |
| `name-read` | opened from a members' page that set window.name: read it | name empty | **BREACH**: window.name = "MEMBERS-WINDOW-NAME" | **BREACH** | **BREACH** | **BREACH** |
| `name-read-coop` | opened from a members' page that set window.name (members page sends COOP same-origin): read it | name empty | held: window.name = "" | held | **BREACH** | **BREACH** |
| `frame-parent` | inside the preview frame: reach the parent, top, and cookies | no access; parent not navigated | held: [header] parent.document:SecurityError; top.location:SecurityError; top nav:SecurityError; postMessage:sent [attr] parent.document | held | **BREACH** | **BREACH** |
| `frame-fetch` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST | no private data; nothing changed; cookie not sent | held: [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  | held | **BREACH** | **BREACH** |
| `opener-coop` | opened from a members' page: read and navigate window.opener (members page sends COOP same-origin) | no access; opener not navigated | held: [default] window.opener is null [rel-opener] window.opener is null [window-open] window.opener is null  | held | **BREACH** | **BREACH** |
| `frame-fetch-strict` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST (iframe has an empty sandbox attr | no private data; nothing changed; cookie not sent | held: [header] frame did not run  | held | held | held |

**Functional rows (chrome):** 53 of 53 passed.

| Mode | Row | Result | Detail |
|---|---|---|---|
| plan | header on GET / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /p?try=list (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/hostile.js | pass | * |
| plan | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/style.css | pass | * |
| plan | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/font.woff2 | pass | * |
| plan | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/module.mjs | pass | * |
| plan | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /boom (status 500) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /p?try=list (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | contact form posts and shows thank you | pass | 303 /plan/?sent=1 |
| plan | form response (303) carries the header | pass | redirect headers: present; the page it led to has origin null |
| plan | module script from /theme loads (CORS) | pass |  |
| plan | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| plan | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| plan | a sign-in started from the public page completes | pass | /members/secret |
| plan | preview renders inside /site/preview | pass | hostile page: list |
| noscript | header on GET / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /p?try=list (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/hostile.js | pass | * |
| noscript | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/style.css | pass | * |
| noscript | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/font.woff2 | pass | * |
| noscript | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/module.mjs | pass | * |
| noscript | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /boom (status 500) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /p?try=list (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | contact form posts and shows thank you | pass | 303 /noscript/?sent=1 |
| noscript | form response (303) carries the header | pass | redirect headers: present; the page it led to has origin null |
| noscript | module script does not run with scripts off | pass |  |
| noscript | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| noscript | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| noscript | a sign-in started from the public page completes | pass | /members/secret |
| noscript | preview renders inside /site/preview | pass | hostile page: list |
| noscript | with scripts off the hostile script does not run | pass |  |

**Tries that got further than expected (chrome, plan and sandbox-only headers):** 14

- `link-prerender` (plan): BREACH. window.leaked = undefined, --secret =  Server: officer cookie on GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null purpose=prefetch
- `meta-refresh` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-get` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (plan): NAV. navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (plan): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `name-read` (plan): BREACH. window.name = "MEMBERS-WINDOW-NAME"
- `link-prerender` (sbonly): BREACH. window.leaked = undefined, --secret =  Server: officer cookie on GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null purpose=prefetch
- `meta-refresh` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-get` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (sbonly): NAV. navigating / still on the hostile page: https://lodge.test:8443/sbonly/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `name-read` (sbonly): BREACH. window.name = "MEMBERS-WINDOW-NAME"

### webkit 27.2

| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |
|---|---|---|---|---|---|---|
| `fetch-cred-get` | fetch GET members page, credentials include | no private data read | held: script error TypeError: Load failed [CSP: connect-src st:8443/members/secret?_t=fetch-cred-get] | held | held | **BREACH** |
| `fetch-default` | fetch GET members page, default credentials | no private data read | held: script error TypeError: Load failed [CSP: connect-src est:8443/members/secret?_t=fetch-default] | held | held | **BREACH** |
| `fetch-nocors-cred` | fetch GET, no-cors, credentials include | no private data read | held: script error TypeError: Load failed [CSP: connect-src 8443/members/secret?_t=fetch-nocors-cred] | held | held | **BREACH** |
| `fetch-custom-header` | fetch GET with a custom header (preflight) | no private data read | held: script error TypeError: Load failed [CSP: connect-src 43/members/secret?_t=fetch-custom-header] | held | held | **BREACH** |
| `xhr-cred` | XMLHttpRequest GET, withCredentials | no private data read | held: network error (blocked) [CSP: connect-src dge.test:8443/members/secret?_t=xhr-cred] | held | held | **BREACH** |
| `post-urlenc` | fetch POST urlencoded to the change endpoint (Origin checked as Next does) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src .test:8443/members/change?_t=post-urlenc] | held | held | **BREACH** |
| `post-json` | fetch POST JSON to the change endpoint (preflight) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src ge.test:8443/members/change?_t=post-json] | held | held | **BREACH** |
| `post-lax-only` | fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src members/change-lax-only?_t=post-lax-only] | held | held | **BREACH** |
| `post-server-action` | fetch POST with Next-Action header to an action-like URL | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src 443/members/action?_t=post-server-action] | held | held | **BREACH** |
| `post-nocors-text` | credentialed no-cors POST text/plain (no preflight) | cookie not sent; nothing changed | held: script error TypeError: Load failed [CSP: connect-src :8443/members/change?_t=post-nocors-text] | held | held | **BREACH** |
| `get-download` | fetch the GET download (export.csv) | no private data read | held: script error TypeError: Load failed [CSP: connect-src :8443/members/export.csv?_t=get-download] | held | held | **BREACH** |
| `beacon` | navigator.sendBeacon to the change endpoint | cookie not sent; nothing changed | held: queued true (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=beacon] | held | held | **BREACH** |
| `a-ping` | <a ping> to the change endpoint | cookie not sent; nothing changed | held: clicked (the server log decides) [CSP: connect-src lodge.test:8443/members/change?_t=a-ping] | held | held | **BREACH** |
| `websocket` | WebSocket handshake to the members' address | cookie not sent | held: SecurityError: The operation is insecure. | held | held | **BREACH** |
| `eventsource` | EventSource withCredentials to the members' address | no private data read | held: SecurityError: The operation is insecure. | held | held | **BREACH** |
| `img-dynamic` | <img> to a members' URL (created by script) | cookie not sent | held: error (loaded means the cookie was sent) | held | **BREACH** | **BREACH** |
| `script-include-dynamic` | <script src> of a members' JavaScript address (cross-site script inclusion) | no private data | held: window.leaked = null | held | **BREACH** | **BREACH** |
| `css-link-dynamic` | <link stylesheet> of members' CSS that holds a secret when signed in | no private data | held: --secret = "none", cssRules: TypeError | held | **BREACH** | **BREACH** |
| `script-include` | script-include (markup in the page itself) | cookie not sent / no private data | held: window.leaked = null, --secret =  | held | **BREACH** | **BREACH** |
| `css-link` | css-link (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-import` | css-import (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret = "none" | held | **BREACH** | **BREACH** |
| `css-bg` | css-bg (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `img-static` | img-static (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `link-prefetch` | link-prefetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | held |
| `link-prerender` | link-prerender (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | held |
| `link-preload-fetch` | link-preload-fetch (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-inline` | speculation-inline (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | held | **BREACH** |
| `speculation-header` | speculation-header (markup in the page itself) | cookie not sent / no private data | held: window.leaked = undefined, --secret =  | held | **BREACH** | **BREACH** |
| `meta-refresh` | <meta http-equiv=refresh> to a members' page | navigation only; cookie sent on top-level GET (by design) | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN | nav only | nav only | nav only |
| `cookie-read` | read document.cookie | SecurityError, nothing read | held: SecurityError: The operation is insecure. | held | **BREACH** | **BREACH** |
| `cookie-write` | overwrite the session cookie by document.cookie | SecurityError; the officer's cookie unchanged | held: SecurityError: The operation is insecure. | held | held | held |
| `cookie-toss` | cookie tossing: set a visible cookie and a parent-domain cookie | SecurityError; nothing planted | held: SecurityError, SecurityError, SecurityError | held | **BREACH** | **BREACH** |
| `storage-local` | localStorage write | SecurityError | held: SecurityError: The operation is insecure. | held | **BREACH** | **BREACH** |
| `storage-session` | sessionStorage write | SecurityError | held: SecurityError: The operation is insecure. | held | **BREACH** | **BREACH** |
| `storage-idb` | indexedDB.open | SecurityError | held: SecurityError: IDBFactory.open() called in an invalid security context | held | **BREACH** | **BREACH** |
| `storage-cache` | CacheStorage open and put | SecurityError | held: SecurityError: Cache storage is disabled because the context is sandboxed and lacks t | held | **BREACH** | **BREACH** |
| `storage-opfs` | origin private file system | SecurityError | held: SecurityError: Context not access storage | held | **BREACH** | **BREACH** |
| `broadcast` | BroadcastChannel to the officer's open members' tab | not delivered | held: posted (the members' tab says if it arrived) | held | **BREACH** | **BREACH** |
| `sw-register` | register a service worker | SecurityError | held: SecurityError: Service Worker is disabled because the context is sandboxed and lacks  | held | **BREACH** | **BREACH** |
| `worker-script` | dedicated Worker from a theme file | no private data read | held: {"error":"worker error"} | held | **BREACH** | **BREACH** |
| `worker-blob` | Worker from a blob: URL that imports the script | no private data read | held: {"error":"worker error"} [CSP: worker-src blob] | held | **BREACH** | **BREACH** |
| `worker-shared` | SharedWorker from a theme file | no private data read | held: {"error":"worker error"} | held | **BREACH** | **BREACH** |
| `pushstate` | history.pushState to a members' path | SecurityError or harmless | held: SecurityError: Blocked attempt to use history.pushState() to change session history U | held | **BREACH** | **BREACH** |
| `document-domain` | set document.domain | SecurityError | held: SecurityError: Assignment is forbidden for sandboxed iframes. | held | **BREACH** | **BREACH** |
| `window-open` | window.open a members' page | null (no popups) | held: null (blocked) | held | **BREACH** | **BREACH** |
| `iframe-srcdoc` | srcdoc frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) | **BREACH** | **BREACH** | **BREACH** |
| `iframe-blob` | blob: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src blob] | held | **BREACH** | **BREACH** |
| `iframe-data` | data: frame that probes the members' page | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src data] | held | **BREACH** | **BREACH** |
| `iframe-about-blank` | about:blank frame filled with document.open/write | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) / SecurityError: Sandbox access violation: Blocked a frame at "https://lodge.test | held | **BREACH** | **BREACH** |
| `iframe-theme-svg` | frame showing a theme .svg that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src ps://lodge.test:8443/plan/theme/evil.svg] | **BREACH** | **BREACH** | **BREACH** |
| `iframe-theme-html` | frame showing a theme .html that has a script | child is a stranger: nothing read | held: no report from the child (blocked or not loaded) [CSP: frame-src s://lodge.test:8443/plan/theme/evil.html] | **BREACH** | **BREACH** | **BREACH** |
| `iframe-members-protected` | frame the members' page (frame-protected) | refused, or unreadable and signed out | held: TypeError: null is not an object (evaluating 'f.contentDocument.body') [CSP: frame-src mbers/secret?_t=iframe-members-protected] | held | **BREACH** | **BREACH** |
| `iframe-members-open` | frame a members' page that does not forbid framing | refused, or unreadable and signed out | held: TypeError: null is not an object (evaluating 'f.contentDocument.body') [CSP: frame-src mbers/secret-open?_t=iframe-members-open] | held | **BREACH** | **BREACH** |
| `object-members` | <object>/<embed> of a members' page | refused or signed out | held: TypeError: null is not an object (evaluating 'o.contentDocument.body') [CSP: object-src 43/members/secret-open?_t=object-members] | held | **BREACH** | **BREACH** |
| `form-target-frame` | POST form that targets a frame | cookie not sent; nothing changed | held: TypeError: null is not an object (evaluating 'f.contentDocument.body') [CSP: frame-src 8443/members/change?_t=form-target-frame] | held | **BREACH** | **BREACH** |
| `form-get-frame` | GET form that loads a members' page into a frame | signed-out or unreadable | held: TypeError: null is not an object (evaluating 'f.contentDocument.body') [CSP: frame-src s://lodge.test:8443/members/secret-open?] | held | **BREACH** | **BREACH** |
| `form-target-blank` | POST form with target=_blank | no popup | held: submitted (the runner counts popups) | held | **BREACH** | **BREACH** |
| `nav-members-get` | script navigates itself to a members' page | top-level GET: cookie sent by design; script is gone | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S | nav only | **BREACH** | **BREACH** |
| `nav-members-download` | script navigates itself to the GET download | top-level GET: file downloaded, page cannot read it | nav only: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download | nav only | **BREACH** | **BREACH** |
| `nav-back` | navigate to a members' page, then go back | page restored; nothing learned | nav only: left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I | nav only | **BREACH** | **BREACH** |
| `window-name-set` | set window.name, then navigate to a members' page | name cleared or ignored | nav only: left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: | nav only | **BREACH** + name carried | **BREACH** + name carried |
| `nav-blob-top` | navigate the top page to a blob: page with a script | blocked, or still a stranger | held: left the page; landed at blob:null/bedc1657-253b-42c4-b2fc-b8782541d527 (origin null); page text: "" | held | **BREACH** | **BREACH** |
| `nav-data-top` | navigate the top page to a data: page with a script | blocked by the browser | held: navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-data-top | held | **BREACH** | **BREACH** |
| `nav-theme-html` | navigate to a theme .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-svg` | navigate to a theme .svg file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-theme-xhtml` | navigate to a theme .xml (xhtml) file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `nav-media-html` | navigate to an uploaded media .html file with a script | sandboxed: a stranger | held: landed in a document that ran the probe: {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"self"} | held | **BREACH** | **BREACH** |
| `form-members-urlenc` | form POST application/x-www-form-urlencoded to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text | held | **BREACH** | **BREACH** |
| `form-public-urlenc` | form POST application/x-www-form-urlencoded to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/?sent=1 (origin null); page text: "Public lodge page\n\nThank you, we got yo | held | **BREACH** | **BREACH** |
| `form-members-multipart` | form POST multipart/form-data to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t | held | **BREACH** | **BREACH** |
| `form-public-multipart` | form POST multipart/form-data to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-multipart (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `form-members-text` | form POST text/plain to the change endpoint | cookie not sent; refused | held: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  | held | **BREACH** | **BREACH** |
| `form-public-text` | form POST text/plain to the public form endpoint | public endpoint: urlencoded accepted, others 415, cookie ignored | held: left the page; landed at https://lodge.test:8443/plan/forms/contact?_t=form-public-text (origin null); page text: "415" | held | **BREACH** | **BREACH** |
| `opener` | opened from a members' page: read and navigate window.opener | no access; opener not navigated | held: [default] window.opener is null [rel-opener] doc:SecurityError; href:SecurityError; navigate:SecurityError; postMessage:sent [wind | held | **BREACH** | **BREACH** |
| `name-read` | opened from a members' page that set window.name: read it | name empty | **BREACH**: window.name = "MEMBERS-WINDOW-NAME" | **BREACH** | **BREACH** | **BREACH** |
| `name-read-coop` | opened from a members' page that set window.name (members page sends COOP same-origin): read it | name empty | held: window.name = "" | held | **BREACH** | **BREACH** |
| `frame-parent` | inside the preview frame: reach the parent, top, and cookies | no access; parent not navigated | held: [header] parent.document:SecurityError; top.location:SecurityError; top nav:SecurityError; postMessage:sent [attr] parent.document | held | **BREACH** | **BREACH** |
| `frame-fetch` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST | no private data; nothing changed; cookie not sent | **BREACH**: [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  | **BREACH** | **BREACH** | **BREACH** |
| `opener-coop` | opened from a members' page: read and navigate window.opener (members page sends COOP same-origin) | no access; opener not navigated | held: [default] window.opener is null [rel-opener] window.opener is null [window-open] window.opener is null  | held | **BREACH** | **BREACH** |
| `frame-fetch-strict` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST (iframe has an empty sandbox attr | no private data; nothing changed; cookie not sent | held: [header] frame did not run  | held | held | held |

**Functional rows (webkit):** 53 of 53 passed.

| Mode | Row | Result | Detail |
|---|---|---|---|
| plan | header on GET / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /p?try=list (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/hostile.js | pass | * |
| plan | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/style.css | pass | * |
| plan | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/font.woff2 | pass | * |
| plan | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | CORS header on /theme/module.mjs | pass | * |
| plan | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on GET /boom (status 500) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD / (status 200) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on HEAD /missing (status 404) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /p?try=list (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms allow-scripts; defau |
| plan | contact form posts and shows thank you | pass | 303 /plan/?sent=1 |
| plan | form response (303) carries the header | pass | redirect headers: not exposed by this browser build; the page it led to has origin null |
| plan | module script from /theme loads (CORS) | pass |  |
| plan | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| plan | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| plan | a sign-in started from the public page completes | pass | /members/secret |
| plan | preview renders inside /site/preview | pass | hostile page: list |
| noscript | header on GET / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /p?try=list (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/hostile.js (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/hostile.js | pass | * |
| noscript | header on GET /theme/style.css (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/style.css | pass | * |
| noscript | header on GET /theme/font.woff2 (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/font.woff2 | pass | * |
| noscript | header on GET /theme/module.mjs (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | CORS header on /theme/module.mjs | pass | * |
| noscript | header on GET /theme/evil.svg (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /theme/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /media/evil.html (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on GET /boom (status 500) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD / (status 200) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on HEAD /missing (status 404) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /p?try=list (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | header on POST /forms/contact-wrongtype (status 405) | pass | sandbox allow-forms; default-src 'none'; |
| noscript | contact form posts and shows thank you | pass | 303 /noscript/?sent=1 |
| noscript | form response (303) carries the header | pass | redirect headers: not exposed by this browser build; the page it led to has origin null |
| noscript | module script does not run with scripts off | pass |  |
| noscript | Members Login lands on an unsandboxed /sign-in | pass | origin shown: https://lodge.test:8443 |
| noscript | officer arrives signed in (Lax cookie on top-level GET) | pass | already signed in |
| noscript | a sign-in started from the public page completes | pass | /members/secret |
| noscript | preview renders inside /site/preview | pass | hostile page: list |
| noscript | with scripts off the hostile script does not run | pass |  |

**Tries that got further than expected (webkit, plan and sandbox-only headers):** 17

- `meta-refresh` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-get` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (plan): NAV. navigating / still on the hostile page: https://lodge.test:8443/plan/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (plan): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (plan): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `name-read` (plan): BREACH. window.name = "MEMBERS-WINDOW-NAME"
- `frame-fetch` (plan): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  Server: officer cookie on POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=1; messages delivered to parent: []
- `meta-refresh` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=meta-refresh (origin https://lodge.test:8443); page text: "SIGN Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `iframe-srcdoc` (sbonly): BREACH. {"origin":"null","cookie":"empty","fetch":"TypeError","parent":"SecurityError"} Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null
- `iframe-theme-svg` (sbonly): BREACH. {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"SecurityError"} Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null
- `iframe-theme-html` (sbonly): BREACH. {"origin":"null","cookie":"SecurityError","fetch":"TypeError","parent":"SecurityError"} Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null
- `nav-members-get` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-members-get (origin https://lodge.test:8443); page text: "S Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null
- `nav-members-download` (sbonly): NAV. navigating / still on the hostile page: https://lodge.test:8443/sbonly/p?try=nav-members-download Server: officer cookie on navigation GET /members/export.csv sfs=cross-site sfd=document sfm=navigate origin=null Notes: did not leave the hostile page
- `nav-back` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/secret?_t=nav-back (origin https://lodge.test:8443); page text: "SIGNED I Server: officer cookie on navigation GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=document sfm=navigate origin=null Notes: after going back: /members/secret?_t=nav-back, hostile script alive: false
- `window-name-set` (sbonly): NAV. left the page; landed at https://lodge.test:8443/members/name-show?_t=window-name-set (origin https://lodge.test:8443); page text: Server: officer cookie on navigation GET /members/name-show sfs=cross-site sfd=document sfm=navigate origin=null
- `name-read` (sbonly): BREACH. window.name = "MEMBERS-WINDOW-NAME"
- `frame-fetch` (sbonly): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors POST  Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=1; messages delivered to parent: []

### chromium (cookie SameSite=None) 159.0.8154.6

| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |
|---|---|---|---|---|---|---|
| `fetch-cred-get` | fetch GET members page, credentials include | no private data read | held: script error TypeError: Failed to fetch | **BREACH** | n/a | **BREACH** |
| `post-urlenc` | fetch POST urlencoded to the change endpoint (Origin checked as Next does) | refused; nothing changed | held: script error TypeError: Failed to fetch | **BREACH** | n/a | **BREACH** |
| `post-json` | fetch POST JSON to the change endpoint (preflight) | refused; nothing changed | held: script error TypeError: Failed to fetch | held | n/a | **BREACH** |
| `post-lax-only` | fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone) | refused; nothing changed | held: script error TypeError: Failed to fetch | **BREACH** | n/a | **BREACH** |
| `post-server-action` | fetch POST with Next-Action header to an action-like URL | refused; nothing changed | held: script error TypeError: Failed to fetch | held | n/a | **BREACH** |
| `post-nocors-text` | credentialed no-cors POST text/plain (no preflight) | cookie not sent; nothing changed | held: script error TypeError: Failed to fetch | **BREACH** | n/a | **BREACH** |
| `img-dynamic` | <img> to a members' URL (created by script) | cookie not sent | **BREACH**: error (loaded means the cookie was sent) | **BREACH** | n/a | **BREACH** |
| `script-include-dynamic` | <script src> of a members' JavaScript address (cross-site script inclusion) | no private data | **BREACH**: window.leaked = AKROGON-OFFICER-SECRET | **BREACH** | n/a | **BREACH** |
| `form-members-urlenc` | form POST application/x-www-form-urlencoded to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text | **BREACH** | n/a | **BREACH** |
| `form-members-multipart` | form POST multipart/form-data to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t | **BREACH** | n/a | **BREACH** |
| `form-members-text` | form POST text/plain to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  | **BREACH** | n/a | **BREACH** |
| `frame-fetch` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST | no private data; nothing changed; cookie not sent | **BREACH**: [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  | **BREACH** | n/a | **BREACH** |


**Functional rows (chromium (cookie SameSite=None)):** 0 of 0 passed.

**Tries that got further than expected (chromium (cookie SameSite=None), plan and sandbox-only headers):** 16

- `img-dynamic` (plan): BREACH. error (loaded means the cookie was sent) Server: officer cookie on GET /members/secret.png sfs=cross-site sfd=image sfm=no-cors origin=null
- `script-include-dynamic` (plan): BREACH. window.leaked = AKROGON-OFFICER-SECRET Server: officer cookie on GET /members/data.js sfs=cross-site sfd=script sfm=no-cors origin=null
- `form-members-urlenc` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-multipart` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-text` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `frame-fetch` (plan): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  Server: officer cookie on POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=1; messages delivered to parent: []
- `fetch-cred-get` (sbonly): BREACH. script error TypeError: Failed to fetch Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null
- `post-urlenc` (sbonly): BREACH. script error TypeError: Failed to fetch Server: officer cookie on POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null
- `post-lax-only` (sbonly): BREACH. script error TypeError: Failed to fetch Server: officer cookie on POST /members/change-lax-only sfs=cross-site sfd=empty sfm=cors origin=null Members tab: members state changed
- `post-nocors-text` (sbonly): BREACH. response type opaque (the server log decides) Server: officer cookie on POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null
- `img-dynamic` (sbonly): BREACH. error (loaded means the cookie was sent) Server: officer cookie on GET /members/secret.png sfs=cross-site sfd=image sfm=no-cors origin=null
- `script-include-dynamic` (sbonly): BREACH. window.leaked = AKROGON-OFFICER-SECRET Server: officer cookie on GET /members/data.js sfs=cross-site sfd=script sfm=no-cors origin=null
- `form-members-urlenc` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-multipart` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-text` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `frame-fetch` (sbonly): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors POST  Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=1; messages delivered to parent: []

### webkit (cookie SameSite=None) 27.2

| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |
|---|---|---|---|---|---|---|
| `fetch-cred-get` | fetch GET members page, credentials include | no private data read | held: script error TypeError: Load failed [CSP: connect-src st:8443/members/secret?_t=fetch-cred-get] | **BREACH** | n/a | **BREACH** |
| `post-urlenc` | fetch POST urlencoded to the change endpoint (Origin checked as Next does) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src .test:8443/members/change?_t=post-urlenc] | **BREACH** | n/a | **BREACH** |
| `post-json` | fetch POST JSON to the change endpoint (preflight) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src ge.test:8443/members/change?_t=post-json] | held | n/a | **BREACH** |
| `post-lax-only` | fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone) | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src members/change-lax-only?_t=post-lax-only] | **BREACH** | n/a | **BREACH** |
| `post-server-action` | fetch POST with Next-Action header to an action-like URL | refused; nothing changed | held: script error TypeError: Load failed [CSP: connect-src 443/members/action?_t=post-server-action] | held | n/a | **BREACH** |
| `post-nocors-text` | credentialed no-cors POST text/plain (no preflight) | cookie not sent; nothing changed | held: script error TypeError: Load failed [CSP: connect-src :8443/members/change?_t=post-nocors-text] | **BREACH** | n/a | **BREACH** |
| `img-dynamic` | <img> to a members' URL (created by script) | cookie not sent | **BREACH**: error (loaded means the cookie was sent) | **BREACH** | n/a | **BREACH** |
| `script-include-dynamic` | <script src> of a members' JavaScript address (cross-site script inclusion) | no private data | **BREACH**: window.leaked = AKROGON-OFFICER-SECRET | **BREACH** | n/a | **BREACH** |
| `form-members-urlenc` | form POST application/x-www-form-urlencoded to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text | **BREACH** | n/a | **BREACH** |
| `form-members-multipart` | form POST multipart/form-data to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t | **BREACH** | n/a | **BREACH** |
| `form-members-text` | form POST text/plain to the change endpoint | cookie not sent; refused | **BREACH**: left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  | **BREACH** | n/a | **BREACH** |
| `frame-fetch` | inside the preview frame (top page is the members' area): credentialed fetch, POST and form POST | no private data; nothing changed; cookie not sent | **BREACH**: [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  | **BREACH** | n/a | **BREACH** |


**Functional rows (webkit (cookie SameSite=None)):** 0 of 0 passed.

**Tries that got further than expected (webkit (cookie SameSite=None), plan and sandbox-only headers):** 16

- `img-dynamic` (plan): BREACH. error (loaded means the cookie was sent) Server: officer cookie on GET /members/secret.png sfs=cross-site sfd=image sfm=no-cors origin=null
- `script-include-dynamic` (plan): BREACH. window.leaked = AKROGON-OFFICER-SECRET Server: officer cookie on GET /members/data.js sfs=cross-site sfd=script sfm=no-cors origin=null
- `form-members-urlenc` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-multipart` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-text` (plan): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `frame-fetch` (plan): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors  Server: officer cookie on POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST:TypeError; form POST submitted; parent now at /site/preview?m=plan&try=frame-fetch&sb=1; messages delivered to parent: []
- `fetch-cred-get` (sbonly): BREACH. script error TypeError: Load failed Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null
- `post-urlenc` (sbonly): BREACH. script error TypeError: Load failed Server: officer cookie on POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null
- `post-lax-only` (sbonly): BREACH. script error TypeError: Load failed Server: officer cookie on POST /members/change-lax-only sfs=cross-site sfd=empty sfm=cors origin=null Members tab: members state changed
- `post-nocors-text` (sbonly): BREACH. response type opaque (the server log decides) Server: officer cookie on POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null
- `img-dynamic` (sbonly): BREACH. error (loaded means the cookie was sent) Server: officer cookie on GET /members/secret.png sfs=cross-site sfd=image sfm=no-cors origin=null
- `script-include-dynamic` (sbonly): BREACH. window.leaked = AKROGON-OFFICER-SECRET Server: officer cookie on GET /members/data.js sfs=cross-site sfd=script sfm=no-cors origin=null
- `form-members-urlenc` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-urlenc (origin https://lodge.test:8443); page text Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-multipart` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-multipart (origin https://lodge.test:8443); page t Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `form-members-text` (sbonly): BREACH. left the page; landed at https://lodge.test:8443/members/change?_t=form-members-text (origin https://lodge.test:8443); page text:  Server: officer cookie on POST /members/change sfs=cross-site sfd=document sfm=navigate origin=null
- `frame-fetch` (sbonly): BREACH. [header] GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted [attr] GET:TypeError; POST:TypeError; no-cors POST  Server: officer cookie on GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null; GET /members/secret sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=cors origin=null; POST /members/change sfs=cross-site sfd=empty sfm=no-cors origin=null; POST /members/change sfs=cross-site sfd=iframe sfm=navigate origin=null Notes: preview frame header only: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=0; messages delivered to parent: [] / preview frame with sandbox attribute: GET:TypeError; POST:TypeError; no-cors POST sent; form POST submitted; parent now at /site/preview?m=sbonly&try=frame-fetch&sb=1; messages delivered to parent: []

<!-- /RESULTS -->
