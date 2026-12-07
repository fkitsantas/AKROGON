import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
export const secret = 'a'.repeat(64)
export const tickSecret = 'b'.repeat(64)

// Runs the built release from a copied folder, so nothing can resolve back into the repository.
export async function startApp({ database, launcher = true, port = 1, settings = {}, slot = false }) {
  const base = mkdtempSync('/tmp/akrogon-') // short: socket paths are limited to about 100 characters
  const home = slot ? path.join(base, 'web/current') : base
  const shared = path.join(base, 'shared')
  cpSync(path.join(root, slot ? 'dist/slot' : 'dist/akrogon'), home, { recursive: true })
  if (slot) mkdirSync(shared)
  writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: secret, tickSecret, database, ...settings }), { mode: 0o644 })
  const socketPath = path.join(home, 's')
  const entry = launcher ? path.join(home, slot ? 'app.cjs' : 'app.js') : path.join(home, 'releases', version, 'server.js')
  const child = spawn(process.execPath, ['-r', path.join(import.meta.dirname, 'host-loader.cjs'), entry], {
    cwd: home, env: { PATH: process.env.PATH, TEST_SOCKET: socketPath, PORT: String(port), HOSTNAME: '127.0.0.1', AKROGON_HOME: home },
  })
  let log = ''
  child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d))

  const request = (method, url, headers = {}, body) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path: url, headers: { host: 'lodge.test', ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8').on('data', (d) => (text += d)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject).end(body)
  })
  const auth = { 'x-akrogon-pilot': secret }
  const act = async (check, headers = {}) => {
    const html = (await request('GET', '/pilot', auth)).text
    const id = html.match(new RegExp(`data-check="${check}"[^]*?\\$ACTION_ID_([0-9a-f]+)`))?.[1]
    if (!id) throw new Error(`Action ${check} not found. ${log}`)
    return request('POST', '/pilot', { ...auth, origin: 'http://lodge.test', 'next-action': id, 'content-type': 'text/plain;charset=UTF-8', ...headers }, '[]')
  }
  const stop = () => new Promise((resolve) => { child.once('exit', () => { rmSync(base, { recursive: true, force: true }); resolve() }); child.kill('SIGKILL') })
  for (let i = 0; ; i++) {
    try { if ((await request('GET', '/api/health')).status === 200) break } catch {}
    if (i > 100) { await stop(); throw new Error('App did not start: ' + log) }
    await new Promise((r) => setTimeout(r, 100))
  }
  return { request, act, stop, home, shared, report: async () => JSON.parse((await request('GET', '/api/pilot/report', auth)).text), log: () => log }
}
