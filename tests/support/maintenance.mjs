// Helpers for the maintenance tests: the state file as the app writes it, a browser's cookie rules, and a form as a browser sends it.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

/** A fixed maintenance code (32 hex characters), written to the code file by mark(). */
export const code = 'ab12'.repeat(8)
/** The file in which the app records a failed or running update or restore. */
export const stateFile = (app) => path.join(app.shared, 'maintenance.json')
/** The file holding the one-time maintenance code. */
export const codeFile = (app) => path.join(app.shared, 'maintenance-code.txt')
/** The state file as parsed JSON; null if it is missing or unreadable. */
export const readState = (app) => { try { return JSON.parse(readFileSync(stateFile(app), 'utf8')) } catch { return null } }
/** A well-formed backup file name, for tests that need a backup to exist. */
export const backupName = 'akrogon-20261201T120000000Z-0.0.6.ndjson.gz'

/** Writes a state file (a failed 0.0.6 to 0.0.7 update unless `state` says otherwise) and, by default, the code file with mode 0600. */
export function mark(app, state = {}, { withCode = true } = {}) {
  const now = new Date().toISOString()
  writeFileSync(stateFile(app), JSON.stringify({ id: 'attempt-1', state: 'failed', from: '0.0.6', to: '0.0.7', backup: null, applied: [], migration: 'Migration1_secretname', completed: [], failure: 'ER_SECRETCODE', startedAt: now, heartbeat: now, ...state }), { mode: 0o600 })
  if (withCode) writeFileSync(codeFile(app), code + '\n', { mode: 0o600 })
}
/** Removes the state file and the code file. */
export const clear = (app) => { rmSync(stateFile(app), { force: true }); rmSync(codeFile(app), { force: true }) }
/** Puts a file with a valid backup name but no real backup in the backups folder, mode 0700 folder. */
export const fakeBackup = (app, content = 'not really gzip') => {
  mkdirSync(path.join(app.shared, 'backups'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(app.shared, 'backups', backupName), content)
}
/** The permission bits of a file, e.g. 0o600. */
export const mode = (file) => statSync(file).mode & 0o777
/** Whether a path exists. */
export const exists = existsSync

// A browser: keeps a cookie only for the Path it was given, with the flags it was given, and sends it only to addresses under that Path.
export class Browser {
  cookies = new Map()
  remember(headers) {
    for (const line of [].concat(headers['set-cookie'] ?? [])) {
      const [pair, ...flags] = line.split(';').map((part) => part.trim())
      const [name, ...value] = pair.split('=')
      const attributes = Object.fromEntries(flags.map((flag) => { const [k, ...v] = flag.split('='); return [k.toLowerCase(), v.join('=') || true] }))
      this.cookies.set(name, { value: value.join('='), path: attributes.path ?? '/', attributes })
    }
  }
  header(url) {
    const pathname = url.split('?')[0]
    const usable = [...this.cookies].filter(([, c]) => pathname === c.path || pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/'))
    return usable.length ? { cookie: usable.map(([name, c]) => `${name}=${c.value}`).join('; ') } : {}
  }
  async get(app, url, headers = {}) { return app.request('GET', url, { ...headers, ...this.header(url) }) }
  async post(app, url, body, headers = {}) {
    const response = await app.request('POST', url, { origin: 'http://lodge.test', 'content-type': 'multipart/form-data; boundary=akrogon-boundary', ...headers, ...this.header(url) }, body)
    this.remember(response.headers)
    return response
  }
  // Raw bytes, with only the cookies that apply to the address.
  download(app, url) {
    return new Promise((resolve, reject) => http.get({ agent: false, socketPath: path.join(app.base, 's'), path: url, headers: { host: 'lodge.test', ...this.header(url) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    }).on('error', reject))
  }
  // Sends the form that holds the button, as a browser without JavaScript does, with the hidden fields Next puts in it.
  async submit(app, page, button, fields = {}) { return this.post(app, page, await this.form(app, page, button, fields)) }
  // The body a browser would send for the button. Keep it to send the same form again later, after the page no longer offers it.
  async form(app, page, button, fields = {}) {
    const html = (await this.get(app, page)).text
    const form = html.split('<form').find((part) => part.includes(`>${button}</button>`))
    if (!form) throw new Error(`no form with the button ${button}`)
    const unescape = (s) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
    const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
    return [...hidden.filter(([name]) => !(name in fields)), ...Object.entries(fields)].map(([name, value]) => `--akrogon-boundary\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--akrogon-boundary--\r\n'
  }
}
