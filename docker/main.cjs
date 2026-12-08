// The one program in the container (docs/docker.md). Commands: setup, start, tick, health, tunnel.
// Plain CommonJS with no dependencies, like launcher/app.js. Secrets are only ever written to files, never printed.
'use strict'
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

// One volume for each who reads secrets, so that a service sees only its own (compose.yaml). Setup mounts all three.
const HOME = '/akrogon', SEED = '/opt/akrogon-seed', DB = '/run/secrets/db', TICK = '/run/secrets/tick', TUNNEL = '/run/secrets/tunnel'
const CONFIG = path.join(HOME, 'shared/config.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const random = () => randomBytes(32).toString('hex')
const hostPattern = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/ // as in src/platform/hosts.ts

function write(file, text) { // complete or not there at all, and never readable by others
  const temporary = `${file}.${process.pid}`
  fs.writeFileSync(temporary, text, { mode: 0o600 })
  fs.renameSync(temporary, file)
}
// Made once and never changed: a new database password would lock the app out of its database.
function once(name) {
  const file = path.join(DB, name)
  try { fs.writeFileSync(file, random(), { flag: 'wx', mode: 0o600 }) } catch (error) { if (error.code !== 'EEXIST') throw error }
  const value = fs.readFileSync(file, 'utf8')
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error(`${file} is damaged. Nothing was changed`)
  return value
}

function setup() {
  // First copy only. The app updates itself from then on, so a newer image never replaces what the volume holds.
  // app.js goes last: it marks the copy as complete.
  if (!fs.existsSync(path.join(HOME, 'app.js'))) {
    for (const name of fs.readdirSync(SEED).sort((a, b) => (a === 'app.js') - (b === 'app.js'))) fs.cpSync(path.join(SEED, name), path.join(HOME, name), { recursive: true })
  }
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 })
  const hosts = (process.env.AKROGON_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  if (hosts.some((h) => !hostPattern.test(h))) throw new Error('AKROGON_HOSTS must be web addresses in lower case without https://, separated by commas, for example lodge.example.org')
  let old = {}
  try { old = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw new Error(`${CONFIG} is not valid JSON. Nothing was changed`) }
  const dbPassword = once('db-password')
  once('db-root-password')
  const config = {
    pilotSecret: random(), tickSecret: random(), database: { server: 'mariadb', url: `mysql://akrogon:${dbPassword}@db:3306/akrogon` }, ...old,
    hosts: hosts.length ? hosts : old.hosts ?? ['localhost:8080'],
  }
  // Written only when something changed: this runs on every `up`, also while the app is running.
  if (!old.pilotSecret || !old.tickSecret || !old.database || JSON.stringify(old.hosts) !== JSON.stringify(config.hosts)) write(CONFIG, JSON.stringify(config, null, 2))
  // The scheduler gets only what it needs to call the tick.
  const tick = JSON.stringify({ secret: config.tickSecret, host: config.hosts[0] })
  const tickFile = path.join(TICK, 'tick.json')
  if (!fs.existsSync(tickFile) || fs.readFileSync(tickFile, 'utf8') !== tick) write(tickFile, tick)
  console.log(`Akrogon is set up for ${config.hosts.join(', ')}`)
}

// Nothing watches tmp/restart.txt here, as Passenger and LiteSpeed do on cPanel, so this does, and starts the launcher
// again whenever it ends, which is how a version that did not work is replaced: the launcher puts the previous one
// back and may kill itself to do it.
function start() {
  const touched = path.join(HOME, 'tmp/restart.txt')
  const stamp = () => { try { return fs.statSync(touched).mtimeMs } catch { return 0 } }
  let child, seen, killer, stopping = false
  // One timer, for the child that is running: a later stop replaces it, and the child's end cancels it, so it can never hit a newer child.
  const stop = (grace) => { const c = child; clearTimeout(killer); c.kill('SIGTERM'); killer = setTimeout(() => c.kill('SIGKILL'), grace) }
  const run = () => {
    seen = stamp()
    const started = Date.now()
    child = spawn(process.execPath, ['--require', path.join(__dirname, 'listen.cjs'), path.join(HOME, 'app.js')], { stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('exit', (code, signal) => {
      clearTimeout(killer)
      child = undefined
      if (stopping) process.exit(0)
      console.error(`Akrogon stopped (${signal ?? code}) and starts again`)
      setTimeout(run, Date.now() - started < 10_000 ? 5000 : 1000) // not at once when it cannot start at all
    })
  }
  setInterval(() => { if (child && stamp() !== seen) { seen = stamp(); stop(30_000) } }, 1000)
  // Docker waits 2 minutes (compose.yaml) before it ends what is left.
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stopping = true; if (child) stop(110_000); else process.exit(0) })
  run()
}

const call = (options) => new Promise((resolve, reject) => {
  const request = http.request({ port: 3000, timeout: 60_000, ...options }, (response) => { response.resume(); response.on('end', () => resolve(response.statusCode)) })
  request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' }))).on('error', reject).end()
})

async function tick() {
  await sleep(20_000) // the app is starting
  for (;;) {
    let wait = 15 * 60_000
    try {
      const { secret, host } = JSON.parse(fs.readFileSync(path.join(TICK, 'tick.json'), 'utf8'))
      const status = await call({ host: 'app', method: 'POST', path: '/api/internal/tick', headers: { host, 'x-akrogon-tick': secret } })
      console.log(new Date().toISOString(), 'tick', status)
      if (status !== 200) wait = 60_000
    } catch (error) { console.error(new Date().toISOString(), 'tick failed', error.code ?? 'error'); wait = 60_000 }
    await sleep(wait)
  }
}

function health() {
  const { hosts } = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
  call({ host: '127.0.0.1', method: 'GET', path: '/api/health', headers: { host: hosts[0] } }).then((status) => process.exit(status === 200 ? 0 : 1), () => process.exit(1))
}

// The Cloudflare token is a password: it is typed here, hidden, and goes straight into a file.
async function tunnel() {
  process.stdout.write('Paste the tunnel token and press Enter (it is not shown): ')
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  let text = ''
  for await (const chunk of process.stdin) {
    if (chunk.includes('\u0003')) process.exit(1) // Ctrl-C
    text += chunk
    if (text.includes('\r') || text.includes('\n') || text.includes('\u0004')) break
  }
  const token = text.trim()
  console.log()
  if (!/^[A-Za-z0-9+/=_-]{40,}$/.test(token)) throw new Error('That does not look like a tunnel token. Nothing was saved')
  write(path.join(TUNNEL, 'tunnel-token'), token)
  console.log('Saved. Start the tunnel with: docker compose --profile tunnel up -d')
}

const commands = { setup, start, tick, health, tunnel }
const command = commands[process.argv[2]]
if (!command) { console.error('Commands: ' + Object.keys(commands).join(', ')); process.exit(2) }
Promise.resolve().then(command).catch((error) => { console.error(error.message); process.exit(1) })
