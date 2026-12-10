import { seedStartingSet } from '../support/starting-set.mjs'
// Shared set-up for the browser tests in this folder: importing this file starts the app, a database of its own, a mail server and Chrome; each test ends with finish().
// A real Chrome (headless, over the DevTools protocol) in front of a real release, for what only a browser can show.
// Not part of `npm test`: it needs Chrome and a MariaDB or MySQL server. Run it with `npm run test:browser` after `npm run release`.
//   CHROME            path of the Chrome or Chromium program (default: the macOS one)
//   TEST_DATABASES    the same variable the database tests use; the first entry is taken, and a database of its own is made and dropped
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import { startApp } from '../support/app.mjs'
import { makeAdministrator, mailSettings, ownDatabase, smtpServer } from '../support/sign-in.mjs'
import { tmpFolder } from '../support/tmp.mjs'

const entry = JSON.parse(process.env.TEST_DATABASES ?? '[]')[0]
if (!entry) { console.log('Set TEST_DATABASES (see tests/database.test.mjs).'); process.exit(2) }
const server = { ...entry, url: entry.url.replace(/\/[^/]*$/, '/') }
const port = 9400 + Math.floor(Math.random() * 90)

/** Waits for ms milliseconds. */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** A database of its own for this run (tests/support/sign-in.mjs ownDatabase). */
export const d = await ownDatabase(server, 'browserui')
/** The test mail server; messages it receives are read with mailTo(). */
export const smtp = await smtpServer()
/** The release, started with the test mail server trusted. */
export const app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
await app.act(1)
await makeAdministrator(d, 'admin@example.org')

// The app answers on a unix socket and for the host "lodge.test": a small relay gives the browser an address it can open.
const relay = http.createServer((req, res) => {
  const headers = { ...req.headers, host: 'lodge.test' }
  if (headers.origin) headers.origin = 'http://lodge.test'
  const up = http.request({ socketPath: path.join(app.base, 's'), method: req.method, path: req.url, headers }, (a) => { res.writeHead(a.statusCode, a.headers); a.pipe(res) })
  up.on('error', () => res.destroy())
  req.pipe(up)
})
await new Promise((r) => relay.listen(0, '127.0.0.1', r))
/** The address the browser opens: a relay to the app's socket, which presents the host lodge.test. */
export const base = `http://localhost:${relay.address().port}`

const profile = tmpFolder('akrogon-browser-')
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
let ws
for (let i = 0; i < 60 && !ws; i++) {
  try { const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (page) ws = new WebSocket(page.webSocketDebuggerUrl) } catch { /* Chrome is not ready yet */ }
  if (!ws) await sleep(250)
}
await new Promise((r) => (ws.onopen = r))
let id = 0
const waiting = new Map()
/** Every navigation of the page itself, in order, so a test can see whether a page was reloaded (a full load, or a move Next makes inside the page: the menu links do the latter). */
export const navigations = []
ws.onmessage = (m) => {
  const x = JSON.parse(m.data)
  if (x.id && waiting.has(x.id)) { waiting.get(x.id)(x); waiting.delete(x.id) }
  if (x.method === 'Page.frameNavigated' && !x.params.frame.parentId) navigations.push(x.params.frame.url)
  if (x.method === 'Page.navigatedWithinDocument') navigations.push(x.params.url)
}
/** Sends one DevTools command and resolves with its answer. */
export const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
/** Runs a JavaScript expression in the page and returns its value. */
export const js = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value
await send('Page.enable'); await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

/** Opens a path of the app. The fixed wait is for the page to draw; there is no better signal over this protocol. */
export const go = async (p) => { await send('Page.navigate', { url: base + p }); await sleep(1200) }
/** The visible text of the page. */
export const text = () => js('document.body.innerText')
/** Types a value into a field as a person would (focus, then an input event), so React sees it. */
export const setValue = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); Object.getOwnPropertyDescriptor(e.constructor.prototype, 'value').set.call(e, ${JSON.stringify(v)}); e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
/** Clicks the first element in `scope` whose text starts with `label`; false if there is none. */
export const clickText = (label, scope = 'button,a,summary') => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(scope)})].find((b) => b.innerText.trim().startsWith(${JSON.stringify(label)})); if (!e) return false; e.click(); return true })()`)
/** Same as clickText with the scope first. */
export const clickIn = (scope, label) => clickText(label, scope)

// Signs a person in with a real session row and cookie, without mail.
export const person = async (email) => {
  const found = (await d.q('select id from users where email = ?', [email]))[0]?.id
  if (found) return found
  const user = randomUUID()
  await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [user, email])
  return user
}
/** Signs the browser in as this person, with a real session row and cookie and no mail. */
export const as = async (email) => {
  const user = await person(email)
  const token = randomBytes(32).toString('hex')
  await d.q(`insert into sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at) values (?, ?, ?, ${d.ago(60)}, ${d.ago(0)}, ${d.ago(-43200)})`, [randomUUID(), user, createHash('sha256').update(token).digest('hex')])
  await send('Network.clearBrowserCookies')
  await send('Network.setCookie', { name: '__Host-akrogon_session', value: token, url: base + '/', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
}
/** Gives the user an active holder assignment on the office. */
export const holds = async (office, user) => d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(2000)}, 1, 'holder', 1)`, [randomUUID(), office, user])
/** The id of the office with this name. */
export const officeId = async (name) => (await d.q('select id from offices where name = ?', [name]))[0].id
/** Runs one tick of the job runner, as the host's cron would. */
export const tick = () => app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': 'b'.repeat(64), host: 'lodge.test' })
/** The newest mail sent to this address, as its subject and the links in it; null if none. */
export const mailTo = (address) => {
  const m = [...smtp.messages].reverse().find((x) => x.to.includes(address))
  if (!m) return null
  const body = m.body.replace(/=\r\n/g, '').replace(/=3D/g, '=')
  return { subject: body.match(/Subject: (.*)/)?.[1], links: [...body.matchAll(/https?:\/\/[^\s"<]+/g)].map((x) => x[0]) }
}
/** The path of the page now. */
export const where = () => js('location.pathname')
/** What has the focus now, as `TAG:text`; BODY or none means focus was lost. */
export const focus = () => js('(() => { const a = document.activeElement; return a ? a.tagName + ":" + (a.innerText || a.id || a.name || "").trim().slice(0, 50) : "none" })()')
/** Starts a handover of the office to this email through the real screen and returns its id from the address. */
export const startHandover = async (office, email) => {
  await go('/handovers/new')
  await js(`(() => { const s = document.querySelector('[name=office]'); s.value = [...s.options].find((o) => o.text.startsWith(${JSON.stringify(office)})).value; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await setValue('[name=email]', email)
  await sleep(300)
  await clickText('Start the handover', 'button')
  await sleep(3500)
  return (await where()).split('/').pop()
}

/** Closes Chrome, the relay, the app, the mail server and the database, then exits with the code. */
export async function finish(code = 0) {
  try { ws.close() } catch { /* already closed */ }
  chrome.kill(); relay.close()
  await app.stop(); smtp.close?.(); await d.drop().catch(() => {})
  process.exit(code)
}
// The offices that setup makes with the first Administrator, put in the tables directly (no button: there is none).
export const seedUsual = () => seedStartingSet(d)
