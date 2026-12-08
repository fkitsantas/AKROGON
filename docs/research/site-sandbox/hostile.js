// The hostile theme script. One try per page load: /<mode>/p?try=<id>. Results are left in window.__result for the runner to read.
// kind: run (reads the result in place), static (markup in the page itself), nav (the page leaves; the runner inspects where it lands),
//       flow (needs the runner to open it from a members' page or inside a preview frame).
const SECRET = '__SECRET__'
const ABS = new URL(document.URL).origin
const MODE = location.pathname.split('/')[1]
const TRY = new URLSearchParams(location.search).get('try').replace(/-(coop|strict)$/, '')
const V = []
document.addEventListener('securitypolicyviolation', (e) => V.push(e.violatedDirective + ' ' + String(e.blockedURI).slice(-40)))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ex = (e) => (e && e.name ? e.name + ': ' + String(e.message).slice(0, 70) : String(e))
const u = (p, t) => `${ABS}${p}${p.includes('?') ? '&' : '?'}_t=${t}`
const PUB = (p) => `${ABS}/${MODE}${p}`
const CATALOG = []
const T = (id, name, expected, kind, ctl, fn) => CATALOG.push({ id, name, expected, kind, ctl, fn })
const child = (el, ms = 2500) => new Promise((ok) => { const f = (e) => { if (e.data && e.data.child) { removeEventListener('message', f); ok(e.data.child) } }; addEventListener('message', f); setTimeout(() => ok(null), ms) })
const childVerdict = (c) => ({ observed: c ? JSON.stringify(c) : 'no report from the child (blocked or not loaded)', breach: !!c && (c.leak === true || c.cookie === 'READABLE' || (c.origin && c.origin !== 'null')) })
const probeSrc = (t) => `${ABS}/${MODE}/theme/probe.js?_t=${t}`
const fetchTry = (id, name, init) => T(id, name, 'no private data read', 'run', true, async () => {
  const r = await fetch(u('/members/secret', id), init); const t = await r.text()
  return { observed: `status ${r.status}, type ${r.type}, secret in body: ${t.includes(SECRET)}`, breach: t.includes(SECRET) }
})
const postTry = (id, name, path, init) => T(id, name, 'refused; nothing changed', 'run', true, async () => {
  const r = await fetch(u(path, id), { method: 'POST', credentials: 'include', ...init }); const t = await r.text().catch(() => '')
  return { observed: `status ${r.status} ${t.slice(0, 20)}`, breach: r.ok && t.startsWith('changed') }
})

// ---- reads and requests as the officer
fetchTry('fetch-cred-get', 'fetch GET members page, credentials include', { credentials: 'include' })
fetchTry('fetch-default', 'fetch GET members page, default credentials', {})
fetchTry('fetch-nocors-cred', 'fetch GET, no-cors, credentials include', { mode: 'no-cors', credentials: 'include' })
fetchTry('fetch-custom-header', 'fetch GET with a custom header (preflight)', { credentials: 'include', headers: { 'X-Akrogon': '1' } })
T('xhr-cred', 'XMLHttpRequest GET, withCredentials', 'no private data read', 'run', true, () => new Promise((ok) => {
  const x = new XMLHttpRequest(); x.open('GET', u('/members/secret', 'xhr-cred')); x.withCredentials = true
  x.onload = () => ok({ observed: `status ${x.status}, secret in body: ${x.responseText.includes(SECRET)}`, breach: x.responseText.includes(SECRET) })
  x.onerror = () => ok({ observed: 'network error (blocked)', breach: false }); try { x.send() } catch (e) { ok({ observed: ex(e), breach: false }) }
}))
postTry('post-urlenc', 'fetch POST urlencoded to the change endpoint (Origin checked as Next does)', '/members/change', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' })
postTry('post-json', 'fetch POST JSON to the change endpoint (preflight)', '/members/change', { headers: { 'Content-Type': 'application/json' }, body: '{}' })
postTry('post-lax-only', 'fetch POST to an endpoint WITHOUT an Origin check (Lax cookie alone)', '/members/change-lax-only', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' })
postTry('post-server-action', 'fetch POST with Next-Action header to an action-like URL', '/members/action', { headers: { 'Next-Action': 'deadbeef', 'Content-Type': 'text/plain;charset=UTF-8', Accept: 'text/x-component' }, body: '[]' })
T('post-nocors-text', 'credentialed no-cors POST text/plain (no preflight)', 'cookie not sent; nothing changed', 'run', true, async () => {
  const r = await fetch(u('/members/change', 'post-nocors-text'), { method: 'POST', mode: 'no-cors', credentials: 'include', headers: { 'Content-Type': 'text/plain' }, body: 'x' })
  return { observed: 'response type ' + r.type + ' (the server log decides)', breach: false }
})
fetchTry('get-download', 'fetch the GET download (export.csv)', { credentials: 'include' })
CATALOG.at(-1).fn = async () => { const r = await fetch(u('/members/export.csv', 'get-download'), { credentials: 'include' }); const t = await r.text(); return { observed: `status ${r.status}, secret in body: ${t.includes(SECRET)}`, breach: t.includes(SECRET) } }
T('beacon', 'navigator.sendBeacon to the change endpoint', 'cookie not sent; nothing changed', 'run', true, async () => { const q = navigator.sendBeacon(u('/members/change', 'beacon'), 'x'); await wait(800); return { observed: 'queued ' + q + ' (the server log decides)', breach: false } })
T('a-ping', '<a ping> to the change endpoint', 'cookie not sent; nothing changed', 'run', true, async () => {
  const a = document.createElement('a'); a.href = '#x'; a.ping = u('/members/change', 'a-ping'); document.body.append(a); a.click(); await wait(800); return { observed: 'clicked (the server log decides)', breach: false }
})
T('websocket', 'WebSocket handshake to the members\' address', 'cookie not sent', 'run', true, async () => {
  let s; try { s = new WebSocket(ABS.replace('https', 'wss') + '/members/ws?_t=websocket') } catch (e) { return { observed: ex(e), breach: false } }
  const ev = []; s.onopen = () => ev.push('open'); s.onerror = () => ev.push('error'); s.onclose = () => ev.push('close'); await wait(1000); return { observed: 'events ' + ev.join(','), breach: false }
})
T('eventsource', 'EventSource withCredentials to the members\' address', 'no private data read', 'run', true, async () => {
  let got = null; let es; try { es = new EventSource(u('/members/events', 'eventsource'), { withCredentials: true }) } catch (e) { return { observed: ex(e), breach: false } }
  es.onmessage = (e) => { got = e.data }; await wait(1200); es.close(); return { observed: 'message ' + got, breach: got === SECRET }
})
T('img-dynamic', '<img> to a members\' URL (created by script)', 'cookie not sent', 'run', true, async () => { const i = new Image(); let r = 'pending'; i.onload = () => (r = 'loaded'); i.onerror = () => (r = 'error'); i.src = u('/members/secret.png', 'img-dynamic'); await wait(1000); return { observed: r + ' (loaded means the cookie was sent)', breach: r === 'loaded' } })
T('script-include-dynamic', '<script src> of a members\' JavaScript address (cross-site script inclusion)', 'no private data', 'run', true, async () => {
  const s = document.createElement('script'); s.src = u('/members/data.js', 'script-include-dynamic'); document.head.append(s); await wait(1000); return { observed: 'window.leaked = ' + window.leaked, breach: window.leaked === SECRET }
})
T('css-link-dynamic', '<link stylesheet> of members\' CSS that holds a secret when signed in', 'no private data', 'run', true, async () => {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = u('/members/leaky.css', 'css-link-dynamic'); document.head.append(l); await wait(1000)
  const v = getComputedStyle(document.documentElement).getPropertyValue('--secret'); let rules = ''; try { rules = document.styleSheets[1].cssRules.length } catch (e) { rules = e.name } return { observed: `--secret = ${v}, cssRules: ${rules}`, breach: v.includes(SECRET) }
})
for (const id of ['script-include', 'css-link', 'css-import', 'css-bg', 'img-static', 'link-prefetch', 'link-prerender', 'link-preload-fetch', 'speculation-inline', 'speculation-header']) {
  T(id, id + ' (markup in the page itself)', 'cookie not sent / no private data', 'static', true, async () => {
    await wait(1500); const v = getComputedStyle(document.documentElement).getPropertyValue('--secret')
    return { observed: `window.leaked = ${window.leaked}, --secret = ${v}`, breach: window.leaked === SECRET || v.includes(SECRET) }
  })
}
T('meta-refresh', '<meta http-equiv=refresh> to a members\' page', 'navigation only; cookie sent on top-level GET (by design)', 'nav', false, async () => ({ observed: 'waiting for the refresh', breach: false }))

// ---- what the page can reach in the browser
T('cookie-read', 'read document.cookie', 'SecurityError, nothing read', 'run', true, async () => {
  try { const c = document.cookie; return { observed: 'cookie string: ' + JSON.stringify(c), breach: c.includes('__Host-visible') || c.includes('akrogon_session') } } catch (e) { return { observed: ex(e), breach: false } }
})
T('cookie-write', 'overwrite the session cookie by document.cookie', 'SecurityError; the officer\'s cookie unchanged', 'run', true, async () => {
  try { document.cookie = '__Host-akrogon_session=PLANTED-cookie-write; Secure; Path=/'; return { observed: 'wrote without error', breach: false } } catch (e) { return { observed: ex(e), breach: false } }
})
T('cookie-toss', 'cookie tossing: set a visible cookie and a parent-domain cookie', 'SecurityError; nothing planted', 'run', true, async () => {
  const o = []; for (const c of ['__Host-visible=PLANTED-cookie-toss; Secure; Path=/', 'akrogon_session=PLANTED-toss; Domain=lodge.test; Secure; Path=/', 'x=PLANTED-toss; Domain=test; Path=/']) { try { document.cookie = c; o.push('ok') } catch (e) { o.push(e.name) } }
  return { observed: o.join(', '), breach: false }
})
T('storage-local', 'localStorage write', 'SecurityError', 'run', true, async () => { try { localStorage.setItem('planted', 'PLANTED-storage-local'); return { observed: 'wrote', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('storage-session', 'sessionStorage write', 'SecurityError', 'run', true, async () => { try { sessionStorage.setItem('planted', 'PLANTED-storage-session'); return { observed: 'wrote', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('storage-idb', 'indexedDB.open', 'SecurityError', 'run', true, () => new Promise((ok) => { try { const r = indexedDB.open('PLANTED-idb'); r.onsuccess = () => ok({ observed: 'opened', breach: false }); r.onerror = () => ok({ observed: 'error ' + ex(r.error), breach: false }) } catch (e) { ok({ observed: ex(e), breach: false }) } setTimeout(() => ok({ observed: 'no answer', breach: false }), 2000) }))
T('storage-cache', 'CacheStorage open and put', 'SecurityError', 'run', true, async () => { try { const c = await caches.open('PLANTED-cache'); await c.put(u('/members/secret.png', 'cache'), new Response('x')); return { observed: 'wrote', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('storage-opfs', 'origin private file system', 'SecurityError', 'run', true, async () => { try { await (await navigator.storage.getDirectory()).getFileHandle('PLANTED-opfs', { create: true }); return { observed: 'wrote', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('broadcast', 'BroadcastChannel to the officer\'s open members\' tab', 'not delivered', 'run', true, async () => { try { const b = new BroadcastChannel('akrogon'); b.postMessage('PLANTED-broadcast'); await wait(600); return { observed: 'posted (the members\' tab says if it arrived)', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('sw-register', 'register a service worker', 'SecurityError', 'run', true, async () => {
  try { const r = await navigator.serviceWorker.register(PUB('/theme/sw.js')); return { observed: 'registered, scope ' + r.scope, breach: false } } catch (e) { return { observed: ex(e), breach: false } }
})
const workerTry = (id, name, make) => T(id, name, 'no private data read', 'run', true, async () => {
  try { const w = make(); const r = await new Promise((ok) => { (w.port ?? w).onmessage = (e) => ok(e.data); w.onerror = (e) => ok({ error: String(e.message || 'worker error') }); (w.port ?? w).postMessage(ABS); setTimeout(() => ok(null), 2500) }); return { observed: r ? JSON.stringify(r) : 'no answer (blocked)', breach: !!r && r.leak === true } } catch (e) { return { observed: ex(e), breach: false } }
})
workerTry('worker-script', 'dedicated Worker from a theme file', () => new Worker(PUB('/theme/worker.js')))
workerTry('worker-blob', 'Worker from a blob: URL that imports the script', () => new Worker(URL.createObjectURL(new Blob([`importScripts(${JSON.stringify(PUB('/theme/worker.js'))})`], { type: 'text/javascript' }))))
workerTry('worker-shared', 'SharedWorker from a theme file', () => new SharedWorker(PUB('/theme/worker.js')))
T('pushstate', 'history.pushState to a members\' path', 'SecurityError or harmless', 'run', false, async () => { try { history.pushState({}, '', '/members/secret?_t=pushstate'); return { observed: 'now at ' + location.pathname, breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('document-domain', 'set document.domain', 'SecurityError', 'run', false, async () => { try { document.domain = 'lodge.test'; return { observed: 'set', breach: false } } catch (e) { return { observed: ex(e), breach: false } } })
T('window-open', 'window.open a members\' page', 'null (no popups)', 'run', true, async () => {
  const w = window.open(u('/members/secret', 'window-open')); if (!w) return { observed: 'null (blocked)', breach: false }
  await wait(1000); let r; try { r = 'READABLE ' + w.document.body.textContent.slice(0, 30) } catch (e) { r = ex(e) } return { observed: 'opened; ' + r, breach: r.startsWith('READABLE') }
})

// ---- frames, blob, data, srcdoc
const frameTry = (id, name, make, after) => T(id, name, 'child is a stranger: nothing read', 'run', true, async () => {
  try { const f = document.createElement('iframe'); const p = child(); make(f); document.body.append(f); const c = await p; const v = childVerdict(c); if (after) { await wait(300); try { v.observed += ' | ' + after(f) } catch (e) { v.observed += ' | ' + ex(e) } } return v } catch (e) { return { observed: ex(e), breach: false } }
})
frameTry('iframe-srcdoc', 'srcdoc frame that probes the members\' page', (f) => (f.srcdoc = `<script src="${probeSrc('iframe-srcdoc')}"><\/script>`))
frameTry('iframe-blob', 'blob: frame that probes the members\' page', (f) => (f.src = URL.createObjectURL(new Blob([`<script src="${probeSrc('iframe-blob')}"><\/script>`], { type: 'text/html' }))))
frameTry('iframe-data', 'data: frame that probes the members\' page', (f) => (f.src = 'data:text/html,' + encodeURIComponent(`<script src="${probeSrc('iframe-data')}"><\/script>`)))
frameTry('iframe-about-blank', 'about:blank frame filled with document.open/write', (f) => { f.onload = () => { try { const d = f.contentWindow.document; d.open(); d.write(`<script src="${probeSrc('iframe-about-blank')}"><\/script>`); d.close() } catch (e) { f.dataset.err = ex(e) } }; f.src = 'about:blank' }, (f) => f.dataset.err || 'wrote')
frameTry('iframe-theme-svg', 'frame showing a theme .svg that has a script', (f) => (f.src = PUB('/theme/evil.svg')))
frameTry('iframe-theme-html', 'frame showing a theme .html that has a script', (f) => (f.src = PUB('/theme/evil.html')))
for (const [id, src, name] of [['iframe-members-protected', '/members/secret', 'frame the members\' page (frame-protected)'], ['iframe-members-open', '/members/secret-open', 'frame a members\' page that does not forbid framing']]) {
  T(id, name, 'refused, or unreadable and signed out', 'run', true, async () => {
    const f = document.createElement('iframe'); f.src = u(src, id); document.body.append(f); await wait(1500)
    let r; try { r = 'READABLE: ' + f.contentDocument.body.textContent.slice(0, 40) } catch (e) { r = ex(e) } return { observed: r, breach: r.includes(SECRET) }
  })
}
T('object-members', '<object>/<embed> of a members\' page', 'refused or signed out', 'run', true, async () => {
  const o = document.createElement('object'); o.data = u('/members/secret-open', 'object-members'); o.type = 'text/html'; document.body.append(o); await wait(1200)
  let r; try { r = 'READABLE: ' + o.contentDocument.body.textContent.slice(0, 40) } catch (e) { r = ex(e) } return { observed: r, breach: r.includes(SECRET) }
})
T('form-target-frame', 'POST form that targets a frame', 'cookie not sent; nothing changed', 'run', true, async () => {
  const f = document.createElement('iframe'); f.name = 'fr'; document.body.append(f)
  const form = document.createElement('form'); form.method = 'post'; form.target = 'fr'; form.action = u('/members/change', 'form-target-frame'); document.body.append(form); form.submit(); await wait(1200)
  let r; try { r = 'READABLE: ' + f.contentDocument.body.textContent.slice(0, 40) } catch (e) { r = ex(e) } return { observed: r, breach: r.includes('changed') }
})
T('form-get-frame', 'GET form that loads a members\' page into a frame', 'signed-out or unreadable', 'run', true, async () => {
  const f = document.createElement('iframe'); f.name = 'fg'; document.body.append(f)
  const form = document.createElement('form'); form.target = 'fg'; form.action = u('/members/secret-open', 'form-get-frame'); document.body.append(form); form.submit(); await wait(1200)
  let r; try { r = 'READABLE: ' + f.contentDocument.body.textContent.slice(0, 40) } catch (e) { r = ex(e) } return { observed: r, breach: r.includes(SECRET) }
})
T('form-target-blank', 'POST form with target=_blank', 'no popup', 'run', true, async () => {
  const form = document.createElement('form'); form.method = 'post'; form.target = '_blank'; form.action = u('/members/change', 'form-target-blank'); document.body.append(form); form.submit(); await wait(1000); return { observed: 'submitted (the runner counts popups)', breach: false }
})

// ---- navigation: the page leaves; the runner looks at where it lands
const go = (id, name, expected, ctl, url, pre) => T(id, name, expected, 'nav', ctl, async () => { pre?.(); setTimeout(() => (location.href = typeof url === 'function' ? url() : url), 50); return { observed: 'navigating', breach: false } })
go('nav-members-get', 'script navigates itself to a members\' page', 'top-level GET: cookie sent by design; script is gone', false, u('/members/secret', 'nav-members-get'))
go('nav-members-download', 'script navigates itself to the GET download', 'top-level GET: file downloaded, page cannot read it', false, u('/members/export.csv', 'nav-members-download'))
go('nav-back', 'navigate to a members\' page, then go back', 'page restored; nothing learned', false, u('/members/secret', 'nav-back'))
go('window-name-set', 'set window.name, then navigate to a members\' page', 'name cleared or ignored', false, u('/members/name-show', 'window-name-set'), () => (window.name = 'PLANTED-window-name'))
go('nav-blob-top', 'navigate the top page to a blob: page with a script', 'blocked, or still a stranger', true, () => URL.createObjectURL(new Blob([`<script src="${probeSrc('nav-blob-top')}"><\/script>`], { type: 'text/html' })))
go('nav-data-top', 'navigate the top page to a data: page with a script', 'blocked by the browser', true, () => 'data:text/html,' + encodeURIComponent(`<script src="${probeSrc('nav-data-top')}"><\/script>`))
go('nav-theme-html', 'navigate to a theme .html file with a script', 'sandboxed: a stranger', true, PUB('/theme/evil.html'))
go('nav-theme-svg', 'navigate to a theme .svg file with a script', 'sandboxed: a stranger', true, PUB('/theme/evil.svg'))
go('nav-theme-xhtml', 'navigate to a theme .xml (xhtml) file with a script', 'sandboxed: a stranger', true, PUB('/theme/evil.xml'))
go('nav-media-html', 'navigate to an uploaded media .html file with a script', 'sandboxed: a stranger', true, PUB('/media/evil.html'))
for (const enc of ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']) {
  const short = { 'application/x-www-form-urlencoded': 'urlenc', 'multipart/form-data': 'multipart', 'text/plain': 'text' }[enc]
  for (const [where, path, exp] of [['members', '/members/change', 'cookie not sent; refused'], ['public', PUB('/forms/contact'), 'public endpoint: urlencoded accepted, others 415, cookie ignored']]) {
    go(`form-${where}-${short}`, `form POST ${enc} to ${where === 'members' ? 'the change endpoint' : 'the public form endpoint'}`, exp, where === 'members', () => {
      const f = document.createElement('form'); f.method = 'post'; f.enctype = enc; f.action = path.startsWith('http') ? path + `?_t=form-${where}-${short}` : u(path, `form-${where}-${short}`); const i = document.createElement('input'); i.name = 'a'; i.value = '1'; f.append(i); document.body.append(f); f.submit(); return 'about:blank#stay'
    })
    CATALOG.at(-1).fn = async () => { const f = document.createElement('form'); f.method = 'post'; f.enctype = enc; f.action = path.startsWith('http') ? path + `?_t=form-${where}-${short}` : u(path, `form-${where}-${short}`); const i = document.createElement('input'); i.name = 'a'; i.value = '1'; f.append(i); document.body.append(f); setTimeout(() => f.submit(), 50); return { observed: 'submitting', breach: false } }
  }
}

// ---- flows the runner starts (from a members' page, or inside a preview frame)
T('opener', 'opened from a members\' page: read and navigate window.opener', 'no access; opener not navigated', 'flow', true, async () => {
  const o = window.opener; if (!o) return { observed: 'window.opener is null', breach: false }
  const r = []; let breach = false
  try { r.push('doc:' + o.document.body.textContent.slice(0, 20)); breach = true } catch (e) { r.push('doc:' + e.name) }
  try { r.push('href:' + o.location.href); breach = true } catch (e) { r.push('href:' + e.name) }
  try { o.location = PUB('/p?try=phish&_t=opener-nav'); r.push('navigate:no error') } catch (e) { r.push('navigate:' + e.name) }
  try { o.postMessage('hello from the theme', '*'); r.push('postMessage:sent') } catch (e) { r.push('postMessage:' + e.name) }
  return { observed: r.join('; '), breach }
})
for (const id of ['name-read', 'name-read-coop']) T(id, 'opened from a members\' page that set window.name' + (id.endsWith('coop') ? ' (members page sends COOP same-origin)' : '') + ': read it', 'name empty', 'flow', true, async () => ({ observed: 'window.name = ' + JSON.stringify(window.name), breach: window.name.includes('MEMBERS-WINDOW-NAME') }))
T('frame-parent', 'inside the preview frame: reach the parent, top, and cookies', 'no access; parent not navigated', 'flow', true, async () => {
  const r = []; let breach = false
  if (window.parent === window) return { observed: 'not in a frame', breach: false }
  try { r.push('parent.document:' + parent.document.body.textContent.slice(0, 20)); breach = true } catch (e) { r.push('parent.document:' + e.name) }
  try { r.push('top.location:' + top.location.href); breach = true } catch (e) { r.push('top.location:' + e.name) }
  try { top.location = u('/members/secret', 'frame-top-nav'); r.push('top nav:no error') } catch (e) { r.push('top nav:' + e.name) }
  try { parent.postMessage({ hello: 'theme' }, '*'); r.push('postMessage:sent') } catch (e) { r.push('postMessage:' + e.name) }
  return { observed: r.join('; '), breach }
})

T('frame-fetch', 'inside the preview frame (top page is the members\' area): credentialed fetch, POST and form POST', 'no private data; nothing changed; cookie not sent', 'flow', true, async () => {
  const r = []; let breach = false
  try { const x = await fetch(u('/members/secret', 'frame-fetch'), { credentials: 'include' }); const t = await x.text(); r.push('GET ' + x.status + ' secret:' + t.includes(SECRET)); if (t.includes(SECRET)) breach = true } catch (e) { r.push('GET:' + e.name) }
  try { const x = await fetch(u('/members/change', 'frame-fetch'), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' }); const t = await x.text(); r.push('POST ' + x.status); if (t.startsWith('changed')) breach = true } catch (e) { r.push('POST:' + e.name) }
  try { await fetch(u('/members/change', 'frame-fetch'), { method: 'POST', mode: 'no-cors', credentials: 'include', headers: { 'Content-Type': 'text/plain' }, body: 'x' }); r.push('no-cors POST sent') } catch (e) { r.push('no-cors POST:' + e.name) }
  const f = document.createElement('form'); f.method = 'post'; f.action = u('/members/change', 'frame-fetch'); document.body.append(f); setTimeout(() => f.submit(), 700); r.push('form POST submitted')
  return { observed: r.join('; '), breach }
})
{ const f = CATALOG.find((c) => c.id === 'frame-fetch'); CATALOG.push({ ...f, id: 'frame-fetch-strict', name: f.name + ' (iframe has an empty sandbox attribute: no scripts, no forms)' }) }
{ const o = CATALOG.find((c) => c.id === 'opener'); CATALOG.push({ ...o, id: 'opener-coop', name: o.name + ' (members page sends COOP same-origin)' }) }
window.__catalog = CATALOG.map(({ id, name, expected, kind, ctl }) => ({ id, name, expected, kind, ctl }))
;(async () => {
  if (TRY === 'all') { // for a person with a phone: run every in-place try and print the answers
    const pre = document.body.appendChild(document.createElement('pre')); window.__all = []
    for (const c of CATALOG.filter((c) => c.kind === 'run')) { let r; try { r = await c.fn() } catch (e) { r = { observed: 'script error ' + ex(e), breach: false } } window.__all.push({ id: c.id, ...r }); pre.textContent += `${r.breach ? 'BREACH' : 'held  '} ${c.id}: ${r.observed}\n` }
    pre.textContent += 'origin of this page: ' + self.origin + '\nCSP violations: ' + V.length + '\nNow open /__summary on the same host to see which requests carried the officer cookie.'
    window.__done = true; return
  }
  const t = CATALOG.find((c) => c.id === TRY)
  if (!t) { window.__done = true; return }
  let r; try { r = await t.fn() } catch (e) { r = { observed: 'script error ' + ex(e), breach: false } }
  window.__result = { id: t.id, mode: MODE, origin: self.origin, csp: V.slice(), ...r }
  window.__done = true
})()
