// Helpers for the sign-in tests: a browser with its own cookies that submits the forms of the pages as a browser without JavaScript does.
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { secret } from './app.mjs'
import { connect } from './backups.mjs'
import { smtpServer } from './smtp.mjs'

/** The name of the session cookie. */
export const SESSION = '__Host-akrogon_session'
/** The name of the cookie that ties a sign-in code to the browser that asked for it. */
export const CHALLENGE = '__Host-akrogon_challenge'
/** The pilot header, for tests that reach a page without signing in. */
export const pilot = { 'x-akrogon-pilot': secret }

// A database of its own for one test file, so files can run side by side.
export async function ownDatabase(server, prefix) {
  const admin = await connect(server)
  const name = `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 10)}`
  await admin.query(server.server === 'postgres' ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
  const url = new URL(`/${name}`, server.url).href
  const db = await connect({ server: server.server, url })
  const postgres = server.server === 'postgres'
  let n = 0
  return {
    database: { server: server.server, url }, db, postgres,
    // `?` marks a value on every server. Times are written in SQL, never as JavaScript dates: the computer's time zone must not matter.
    q: (text, values = []) => { n = 0; return db.query(postgres ? text.replace(/\?/g, () => `$${++n}`) : text, values) },
    ago: (seconds) => (postgres ? `(now() - interval '${seconds} seconds')` : `(utc_timestamp(3) - interval ${seconds} second)`),
    async drop() { await db.end(); await admin.query(`drop database if exists ${name}`); await admin.end() },
  }
}

/** The smtp block of config.json that points the app at the test mail server. */
export async function mailSettings(smtp) {
  return { smtp: { host: smtp.host, port: smtp.port, user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', testRecipient: 'test@lodge.test' } }
}
export { smtpServer }

const unescape = (s) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&#x27;', "'")

/**
 * A browser without JavaScript: keeps its own cookies and submits the forms of a page with the hidden fields Next puts in them.
 * submit() throws on a 5xx unless `refusal` is set, so a crash is never mistaken for a refusal. signIn(smtp, email) goes through the real code by mail.
 */
export function browser(app, { pilotHeader = false } = {}) {
  const jar = new Map()
  const headers = (extra = {}) => ({ ...(pilotHeader ? pilot : {}), ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...extra })
  const absorb = (response) => {
    for (const line of [].concat(response.headers['set-cookie'] ?? [])) {
      const [pair, ...attributes] = line.split(';').map((s) => s.trim())
      const [name, ...value] = pair.split('=')
      if (attributes.some((a) => /^max-age=0$/i.test(a)) || value.join('=') === '') jar.delete(name)
      else jar.set(name, value.join('='))
    }
    return response
  }
  const self = {
    jar, headers,
    cookie: (name) => jar.get(name),
    set: (name, value) => jar.set(name, value),
    get: async (url, extra) => absorb(await app.request('GET', url, headers(extra))),
    // Finds the form that contains `needle`, and sends it with the hidden fields Next puts in it, plus `fields`.
    // `from`: another browser whose page holds the form, for a person who is not shown it (their request is the one that is judged).
    async submit(url, needle, fields = {}, { origin = 'http://lodge.test', extra = {}, refusal = false, from, shown, bare } = {}) {
      // `bare`: the page is fetched without the challenge, as for a person who has not asked yet (the first step has the address box).
      // `shown`: the page is fetched as it is for a browser that holds a challenge, because only then does it show the code box (the post itself is sent as this browser is)
      const html = (await (from ?? self).get(url, shown && !jar.has(CHALLENGE) ? { cookie: [...jar, [CHALLENGE, 'a'.repeat(64)]].map(([k, v]) => `${k}=${v}`).join('; ') } : bare ? { cookie: [...jar].filter(([k]) => k !== CHALLENGE).map(([k, v]) => `${k}=${v}`).join('; ') } : undefined)).text
      const form = html.split('<form').find((part) => part.includes(needle))
      if (!form) throw new Error(`no form with ${needle} on ${url}: ${html.replace(/<(script|style)\b[^]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200)}`) // the visible text says why
      const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
      const body = [...hidden.filter(([name]) => !(name in fields)), ...Object.entries(fields).flatMap(([name, value]) => [].concat(value).map((each) => [name, each]))].map(([name, value]) => `--akrogon-boundary\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--akrogon-boundary--\r\n'
      const response = absorb(await app.request('POST', url, { ...headers(extra), origin, 'content-type': 'multipart/form-data; boundary=akrogon-boundary' }, body))
      if (response.status >= 500 && !refusal) throw new Error(`${response.status} for ${needle}: ${app.log().slice(-2500)}`)
      return response
    },
    ask: (email) => self.submit('/sign-in', 'Send me a code', { email }, { bare: true }),
    enter: (code) => self.submit('/sign-in', 'Your eight-digit code', { code }, { shown: true }),
    async signIn(smtp, email) {
      await self.ask(email)
      const code = smtp.codeFor(email)
      if (!code) throw new Error(`no code was sent to ${email}`)
      return self.enter(code)
    },
    signedIn: () => jar.has(SESSION),
  }
  return self
}


// Signs a browser in through the recovery file: no mail server needed. Returns the code, so a test can try it twice.
export async function recover(app, b, email, { press = true } = {}) {
  writeFileSync(path.join(app.shared, 'recover'), `${email}\n`, { mode: 0o600 })
  if (press) await b.submit('/sign-in', 'I made the file')
  const code = readFileSync(path.join(app.shared, 'recover-code'), 'utf8').split('\n')[0]
  await b.submit('/sign-in', 'Use the recovery code', { code })
  return code
}
/** The id the Administrator office has in every installation. */
export const ADMIN_OFFICE = 'a3d1c0de-0000-4000-8000-000000000001'
// A person who holds the Administrator office, put in the tables directly.
export async function makeAdministrator(d, email) {
  const user = randomUUID()
  await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [user, email])
  if (!(await d.q('select 1 as n from offices where id = ?', [ADMIN_OFFICE])).length) await d.q(`insert into offices (id, name, created_at) values (?, 'Administrator', ${d.ago(0)})`, [ADMIN_OFFICE])
  await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker) values (?, ?, ?, ${d.ago(0)}, 1)`, [randomUUID(), ADMIN_OFFICE, user])
  return user
}
