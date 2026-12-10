// Starts a built release (dist/akrogon or dist/slot, copied to a short temporary folder) as a real process on a unix socket, for the tests that need the app itself.
// Needs a release in dist/ (npm run release). Every test file that talks to the app starts it through startApp().
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { tmpFolder } from './tmp.mjs'

const root = path.resolve(import.meta.dirname, '../..')
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
// The id Next gives a Server Action, read from the build's own list, so a test needs no page that shows the form.
export function actionId(home, file, name) {
  const manifest = JSON.parse(readFileSync(path.join(home, 'releases', version, '.next/server/server-reference-manifest.json'), 'utf8'))
  const found = Object.entries(manifest.node).find(([, action]) => action.filename === file && action.exportedName === name)
  if (!found) throw new Error(`${file} ${name} is not in the build`)
  return found[0]
}
/** The pilot secret written into config.json by startApp(); tests send it as x-akrogon-pilot. */
export const secret = 'a'.repeat(64)
/** The tick secret written into config.json by startApp(), for POST /api/internal/tick. */
export const tickSecret = 'b'.repeat(64)

// Runs the built release from a copied folder, so nothing can resolve back into the repository.
export async function startApp({ database, launcher = true, port = 1, settings = {}, slot = false, base = tmpFolder('akrogon-'), prepare, ready = 200, env = {}, preload = [], bare = false }) {
  // base is short because socket paths are limited to about 100 characters. Pass one back in to start the same copy again.
  const home = slot ? path.join(base, 'web/current') : base
  const shared = path.join(base, 'shared')
  if (!existsSync(home) || !existsSync(path.join(home, 'app.js'))) {
    cpSync(path.join(root, slot ? 'dist/slot' : 'dist/akrogon'), home, { recursive: true })
    if (slot) mkdirSync(shared)
    prepare?.(home)
  }
  // bare: a copy with no settings at all, as a lodge unpacks it. The launcher makes the shared folder.
  if (!bare) writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: secret, tickSecret, hosts: ['lodge.test'], database, ...settings }), { mode: 0o644 })
  const socketPath = path.join(base, 's')
  rmSync(socketPath, { force: true })
  const entry = launcher ? path.join(home, slot ? 'app.cjs' : 'app.js') : path.join(home, 'releases', version, 'server.js')
  const child = spawn(process.execPath, ['-r', path.join(import.meta.dirname, 'host-loader.cjs'), ...preload.flatMap((file) => ['-r', file]), entry], {
    cwd: home, env: { ...(process.env.TZ && { TZ: process.env.TZ }), ...env, PATH: process.env.PATH, TEST_SOCKET: socketPath, PORT: String(port), HOSTNAME: '127.0.0.1', AKROGON_HOME: home },
  })
  let log = ''
  child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d))

  const request = (method, url, headers = {}, body) => new Promise((resolve, reject) => {
    // A connection of its own: a kept one may be closed by the app, idle for 5 seconds, at the moment it is used again (EPIPE).
    const req = http.request({ agent: false, socketPath, method, path: url, headers: { host: 'lodge.test', ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8').on('data', (d) => (text += d)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    // A request that is never answered would hold the whole file until its time limit, with nothing printed: say which one it was.
    req.setTimeout(180_000, () => req.destroy(new Error(`no answer to ${method} ${url} within 180 s`)))
    req.on('error', reject).end(body)
  })
  const auth = { 'x-akrogon-pilot': secret }
  const act = async (check, headers = {}) => {
    const html = (await request('GET', '/pilot', auth)).text
    const id = html.match(new RegExp(`data-check="${check}"[^]*?\\$ACTION_ID_([0-9a-f]+)`))?.[1]
    if (!id) throw new Error(`Action ${check} not found. ${log}`)
    return request('POST', '/pilot', { ...auth, origin: 'http://lodge.test', 'next-action': id, 'content-type': 'text/plain;charset=UTF-8', ...headers }, '[]')
  }
  const exited = new Promise((resolve) => child.once('exit', resolve))
  const stop = async ({ keep = false } = {}) => { child.kill('SIGKILL'); await exited; if (!keep) rmSync(base, { recursive: true, force: true }) }
  for (let i = 0; ; i++) {
    try { if ((await request('GET', '/api/health')).status === ready) break } catch {}
    if (i > 100 || child.exitCode !== null) { await stop({ keep: !!prepare || slot }); throw new Error('App did not start: ' + log) }
    await new Promise((r) => setTimeout(r, 100))
  }
  return { request, act, stop, exited: () => child.exitCode !== null || child.signalCode !== null, base, home, shared, report: async () => JSON.parse((await request('GET', '/api/pilot/report', auth)).text), log: () => log }
}
