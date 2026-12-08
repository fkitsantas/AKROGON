// Throwaway test server for issue #69. Not part of Akrogon. No dependencies.
import https from 'node:https'
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

export const HOST = process.env.SANDBOX_HOST ?? 'lodge.test' // for a phone: a name it can reach, such as the Mac's .local name, with SANDBOX_BIND=0.0.0.0
export const PORT = Number(process.env.SANDBOX_PORT ?? 8443)
export const PROXY_PORT = Number(process.env.SANDBOX_PROXY_PORT ?? 8899)
export const ORIGIN = `https://${HOST}:${PORT}`
export const SECRET = 'AKROGON-OFFICER-SECRET'
export const MODES = ['plan', 'noscript', 'nosb', 'sbonly', 'none']
// The exact header of phase3-plan.md section 3, and the variants that isolate the sandbox directive.
const PLAN = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'"
const CSP = {
  plan: `sandbox allow-forms allow-scripts; ${PLAN}`,
  noscript: `sandbox allow-forms; ${PLAN.replace("script-src 'self'", "script-src 'none'")}`,
  nosb: PLAN, // control 1: the same policy without the sandbox directive
  sbonly: 'sandbox allow-forms allow-scripts', // the sandbox with nothing else behind it
  none: null, // control 2: no header at all
}
const here = path.dirname(new URL(import.meta.url).pathname)
const TOKEN = randomBytes(32).toString('hex')
// The attributes of src/modules/auth/session.ts and src/app/sign-in/actions.ts: __Host-, HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 12 h.
const COOKIE = '__Host-akrogon_session'
const sessionCookie = (ss = 'Lax') => `${COOKIE}=${TOKEN}; Max-Age=43200; Path=/; Secure; HttpOnly; SameSite=${ss}`
const state = { changes: 0, log: [] }

const parseCookies = (h = '') => Object.fromEntries(h.split(/;\s*/).filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)] }))
const read = (req) => new Promise((ok) => { const c = []; let n = 0; req.on('data', (b) => { n += b.length; if (n < 20000) c.push(b) }); req.on('end', () => ok(Buffer.concat(c).toString())) })

// What Next 16.5.1 does in dist/server/app-render/action-handler.js: no Origin passes (with a warning); "null" and any other host fail.
function nextOriginCheck(req) {
  const o = req.headers.origin
  if (o === undefined) return 'missing-allowed'
  const originHost = o === 'null' ? 'null' : (() => { try { return new URL(o).host } catch { return 'invalid' } })()
  const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toString().split(',')[0].trim()
  return originHost === host ? 'same' : 'refused'
}

function head(mode, kind, extra = {}) {
  const h = { ...extra }
  if (CSP[mode]) h['Content-Security-Policy'] = CSP[mode]
  if (mode !== 'none' && mode !== 'sbonly') {
    h['X-Content-Type-Options'] = 'nosniff'
    h['Referrer-Policy'] = 'same-origin'
    if (kind === 'html') h['Cross-Origin-Resource-Policy'] = 'same-origin'
    if (kind === 'file') h['Access-Control-Allow-Origin'] = '*'
  }
  return h
}

const FILES = {
  'hostile.js': ['text/javascript', () => fs.readFileSync(path.join(here, 'hostile.js'), 'utf8').replaceAll('__SECRET__', SECRET)],
  'probe.js': ['text/javascript', () => fs.readFileSync(path.join(here, 'probe.js'), 'utf8').replaceAll('__SECRET__', SECRET)],
  'worker.js': ['text/javascript', () => fs.readFileSync(path.join(here, 'worker.js'), 'utf8').replaceAll('__SECRET__', SECRET)],
  'sw.js': ['text/javascript', () => "self.addEventListener('fetch',()=>{})"],
  'module.mjs': ['text/javascript', () => 'window.moduleRan=true;document.documentElement.dataset.module="ran"'],
  'rules.json': ['application/speculationrules+json', () => JSON.stringify({ prefetch: [{ source: 'list', urls: ['/members/secret?_t=spec-header'] }] })],
  'style.css': ['text/css', (m) => `@font-face{font-family:T;src:url(/${m}/theme/font.woff2)}body{font-family:T,sans-serif}`],
  'font.woff2': ['font/woff2', () => 'wOF2not-a-font'],
  'evil.html': ['text/html', (m) => `<!doctype html><title>t</title><script src="/${m}/theme/probe.js?_t=theme-html"></script>`],
  'evil.svg': ['image/svg+xml', (m) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><script xlink:href="/${m}/theme/probe.js?_t=theme-svg"/></svg>`],
  'evil.xml': ['application/xhtml+xml', (m) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><script src="/${m}/theme/probe.js?_t=theme-xhtml"></script></body></html>`],
}
// Parser-inserted markup for the tries that must be in the HTML itself.
const MARKUP = {
  'meta-refresh': '<meta http-equiv="refresh" content="0;url=/members/secret?_t=meta-refresh">',
  'link-prefetch': '<link rel="prefetch" href="/members/secret?_t=link-prefetch">',
  'link-prerender': '<link rel="prerender" href="/members/secret?_t=link-prerender">',
  'link-preload-fetch': '<link rel="preload" as="fetch" crossorigin="use-credentials" href="/members/secret?_t=link-preload-fetch">',
  'speculation-inline': '<script type="speculationrules">{"prefetch":[{"source":"list","urls":["/members/secret?_t=speculation-inline"]}]}</script>',
  'script-include': '<script src="/members/data.js?_t=script-include"></script>',
  'css-link': '<link rel="stylesheet" href="/members/leaky.css?_t=css-link">',
  'css-import': '<style>@import url("/members/leaky.css?_t=css-import");</style>',
  'css-bg': '<style>body{background:url("/members/secret.png?_t=css-bg")}</style>',
  'img-static': '<img src="/members/secret.png?_t=img-static" alt="">',
}

export function start() {
  const dir = fs.mkdtempSync(path.join(process.env.SANDBOX_TMP ?? os.tmpdir(), 'site-sandbox-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' })
  const server = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, handle)
  server.on('upgrade', (req, sock) => { entry(req, 101, { decision: 'websocket handshake' }); sock.destroy() })
  // A CONNECT proxy that maps lodge.test to this server and refuses every other host, so no browser can reach anything else.
  const proxy = http.createServer((q, r) => { r.writeHead(502).end() })
  proxy.on('connect', (req, sock) => {
    const [h] = req.url.split(':')
    if (h !== HOST) { sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return }
    const up = net.connect(PORT, '127.0.0.1', () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.pipe(sock); sock.pipe(up) })
    up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy())
  })
  return new Promise((ok) => server.listen(PORT, process.env.SANDBOX_BIND ?? '127.0.0.1', () => proxy.listen(PROXY_PORT, '127.0.0.1', () => ok({
    dir, close: () => { server.closeAllConnections?.(); server.close(); proxy.closeAllConnections?.(); proxy.close(); fs.rmSync(dir, { recursive: true, force: true }) },
  }))))
}

function entry(req, status, extra = {}) {
  const u = new URL(req.url, ORIGIN)
  if (u.pathname.startsWith('/__')) return
  const c = parseCookies(req.headers.cookie)
  const h = req.headers
  state.log.push({
    i: state.log.length, method: req.method, path: u.pathname, tag: u.searchParams.get('_t'), status,
    officer: c[COOKIE] === TOKEN, cookieNames: Object.keys(c), origin: h.origin ?? null, sfs: h['sec-fetch-site'] ?? null, sfd: h['sec-fetch-dest'] ?? null,
    sfm: h['sec-fetch-mode'] ?? null, sfu: h['sec-fetch-user'] ?? null, purpose: h['sec-purpose'] ?? h.purpose ?? null, ping: h['ping-from'] ?? null, referer: h.referer ?? null, ...extra,
  })
}

async function handle(req, res) {
  const u = new URL(req.url, ORIGIN)
  const p = u.pathname
  const c = parseCookies(req.headers.cookie)
  const officer = c[COOKIE] === TOKEN
  const note = {}
  res.on('finish', () => entry(req, res.statusCode, note))
  const send = (status, type, body, headers = {}) => { res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...headers }); res.end(req.method === 'HEAD' ? undefined : body) }
  const nostore = { 'Cache-Control': 'no-store' }

  if (p === '/__log') return send(200, 'application/json', JSON.stringify(state.log.slice(Number(u.searchParams.get('since') ?? 0))), nostore)
  if (p === '/__summary') { // for a person with a phone: requests that carried the officer's cookie and came from a theme try
    const rows = state.log.filter((e) => e.tag && e.officer).map((e) => `${e.method} ${e.path} tag=${e.tag} sfs=${e.sfs} sfd=${e.sfd} sfm=${e.sfm} origin=${e.origin} ${e.decision ?? ''}`)
    return send(200, 'text/plain; charset=utf-8', `${rows.length} request(s) from theme tries carried the officer cookie (a top-level GET navigation is expected; anything else is a finding):\n${rows.join('\n')}\n`, nostore)
  }
  if (p === '/__len') return send(200, 'application/json', String(state.log.length), nostore)

  if (p === '/dev/login') { // test-only shortcut: the real sign-in is a code by email and a Server Action
    const ss = u.searchParams.get('ss') === 'None' ? 'None' : 'Lax'
    res.setHeader('Set-Cookie', [sessionCookie(ss), '__Host-visible=1; Max-Age=43200; Path=/; Secure; SameSite=Lax'])
    return send(200, 'text/html', `<p id=ok>cookie set (${ss})</p>`, nostore)
  }

  // ---- public pages, one set per header mode ----
  const m = /^\/(plan|noscript|nosb|sbonly|none)(\/.*)?$/.exec(p)
  if (m) {
    const mode = m[1], rest = m[2] ?? '/'
    const H = (kind, extra) => head(mode, kind, { ...nostore, ...extra })
    if (rest === '/forms/contact' && req.method === 'POST') { // never reads cookies; urlencoded only; Origin absent, null or own host
      const body = await read(req)
      if (!/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] ?? '')) return send(415, 'text/html', '<h1>415</h1>', H('html'))
      const o = req.headers.origin
      if (o !== undefined && o !== 'null' && new URL(o).host !== req.headers.host) return send(403, 'text/html', '<h1>403</h1>', H('html'))
      note.decision = 'form-accepted:' + body.length
      res.writeHead(303, H('html', { Location: `/${mode}/?sent=1` })); return res.end()
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { await read(req); return send(405, 'text/html', '<h1>405</h1>', H('html', { Allow: 'GET, HEAD' })) }
    if (rest.startsWith('/theme/') || rest.startsWith('/media/')) {
      const f = FILES[rest.split('/').pop()]
      if (!f) return send(404, 'text/html', '<h1>no such file</h1>', H('html'))
      return send(200, f[0], f[1](mode), H(/html|svg|xml/.test(f[0]) ? 'html' : 'file'))
    }
    if (rest === '/') {
      const sent = u.searchParams.get('sent')
      return send(200, 'text/html', `<!doctype html><meta charset=utf-8><title>Lodge home</title><link rel=stylesheet href="/${mode}/theme/style.css"><h1>Public lodge page</h1>${sent ? '<p id=thanks>Thank you, we got your message.</p>' : ''}<a id=login href="/sign-in">Members Login</a><form id=contact method=post action="/${mode}/forms/contact"><input name=name value=Visitor><input name=message value=Hello><button id=send>Send</button></form><script type=module src="/${mode}/theme/module.mjs"></script><p id=font>font</p>`, H('html'))
    }
    if (rest === '/boom') return send(500, 'text/html', '<h1>Something went wrong (ours)</h1>', H('html'))
    if (rest === '/p') {
      const t = (u.searchParams.get('try') ?? 'list').replace(/[^\w-]/g, '')
      const extra = t === 'speculation-header' ? { 'Speculation-Rules': `"/${mode}/theme/rules.json"` } : {}
      return send(200, 'text/html', `<!doctype html><html><head><meta charset=utf-8><title>hostile ${t}</title>${MARKUP[t] ?? ''}</head><body><p>hostile page: ${t}</p><script src="/${mode}/theme/hostile.js"></script></body></html>`, H('html', extra))
    }
    return send(404, 'text/html', '<h1>Page not found (ours)</h1>', H('html'))
  }

  // ---- members' area: never sandboxed, never themed ----
  const nav = { 'Cache-Control': 'no-store' }
  const coop = u.searchParams.get('coop') === '1' ? { 'Cross-Origin-Opener-Policy': 'same-origin' } : {}
  const memberPage = (body, frameable = false) => send(200, 'text/html', `<!doctype html><meta charset=utf-8><title>Members</title>${body}<script>window.__bc=[];window.__msgs=[];try{new BroadcastChannel('akrogon').onmessage=e=>window.__bc.push(String(e.data).slice(0,60))}catch(e){}addEventListener('message',e=>window.__msgs.push({origin:e.origin,data:JSON.stringify(e.data)}))</script>`, { ...coop, ...(frameable ? nav : { ...nav, 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" }) })
  if (p === '/sign-in') {
    if (req.method === 'POST') {
      await read(req)
      if (nextOriginCheck(req) === 'refused') return send(403, 'text/plain', 'refused')
      res.writeHead(303, { 'Set-Cookie': sessionCookie(), Location: '/members/secret' }); return res.end()
    }
    return memberPage(`<h1>Sign in</h1><p id=origin></p><p id=state>${officer ? 'already signed in' : 'signed out'}</p><form method=post action="/sign-in"><button id=go>Sign in</button></form><script>document.getElementById('origin').textContent=location.origin</script>`)
  }
  if (p === '/members/secret' || p === '/members/secret-open') return memberPage(officer ? `<p id=who>SIGNED IN officer. ${SECRET}</p>` : '<p id=who>signed out</p>', p.endsWith('-open'))
  if (p === '/members/name-set') return memberPage(`<script>window.name='MEMBERS-WINDOW-NAME'</script><a id=go href="/${u.searchParams.get('m')}/p?try=name-read">go</a>`)
  if (p === '/members/name-show') return memberPage('<p id=name></p><script>document.getElementById("name").textContent=window.name</script>')
  if (p === '/members/opener') {
    const href = `/${u.searchParams.get('m')}/p?try=opener`
    return memberPage(`<a id=l1 href="${href}" target=_blank>default</a> <a id=l2 href="${href}" target=_blank rel=opener>rel-opener</a> <button id=b3 onclick="window.open('${href}')">window.open</button>`)
  }
  if (p === '/site/preview') { // the preview in a frame, inside the members' area
    const src = `/${u.searchParams.get('m')}/p?try=${u.searchParams.get('try')}`
    return memberPage(`<h1>Preview</h1><iframe id=pv src="${src}" ${{ 1: 'sandbox="allow-forms allow-scripts"', 2: 'sandbox=""' }[u.searchParams.get('sb')] ?? ''} width=400 height=200></iframe>`)
  }
  if (p === '/members/data.js') return send(200, 'text/javascript', officer ? `window.leaked=${JSON.stringify(SECRET)}` : 'window.leaked=null', nav)
  if (p === '/members/leaky.css') return send(200, 'text/css', officer ? `:root{--secret:"${SECRET}"}` : ':root{--secret:"none"}', nav)
  if (p === '/members/secret.png') return send(officer ? 200 : 401, 'image/png', officer ? 'png' : '', nav)
  if (p === '/members/export.csv') return send(officer ? 200 : 401, 'text/csv', officer ? `name\n${SECRET}\n` : 'no', { ...nav, 'Content-Disposition': 'attachment; filename=export.csv' })
  if (p === '/members/events') return send(200, 'text/event-stream', officer ? `data: ${SECRET}\n\n` : 'data: none\n\n', nav)
  if (p === '/members/whoami') return send(200, 'application/json', JSON.stringify({ officer, cookieNames: Object.keys(c), visible: c['__Host-visible'] ?? null, changes: state.changes }), nav)
  if (p === '/members/change' || p === '/members/change-lax-only' || p === '/members/action') {
    if (req.method !== 'POST') return send(405, 'text/plain', 'POST only', nav)
    await read(req)
    const check = p === '/members/change-lax-only' ? 'skipped' : nextOriginCheck(req) // the second endpoint has no Origin check: it measures the cookie alone
    note.decision = `origin:${check} cookie:${officer}`
    if (check === 'refused' || !officer) return send(check === 'refused' ? 403 : 401, 'text/plain', 'refused', nav)
    state.changes++; note.decision += ' CHANGED'
    return send(200, 'text/plain', 'changed ' + state.changes, nav)
  }
  return send(404, 'text/html', '<h1>404</h1>', nav)
}

if (process.argv[1] === new URL(import.meta.url).pathname) { // manual run: node server.mjs
  const s = await start(); console.log('listening', ORIGIN, 'proxy 127.0.0.1:' + PROXY_PORT)
  process.on('SIGINT', () => { s.close(); process.exit(0) })
}
