// Entry point for cPanel. Beside releases/ it picks the active release; installUpdate() replaces it with a newer copy. In a deploy slot
// (docs/deploy-over-ftps.md) the release is in the same folder, and shared/ is outside the slots.
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { duplexPair } = require('node:stream')
const { isMainThread, Worker, workerData } = require('node:worker_threads')

const home = __dirname
const releases = path.join(home, 'releases')

const pointer = path.join(home, 'current.txt')
const stateFile = path.join(home, 'update.json')
const slot = fs.existsSync(path.join(home, 'server.js'))
const shared = path.join(home, slot ? '../../shared' : 'shared')

function write(file, text) {
  fs.writeFileSync(`${file}.${process.pid}`, text)
  fs.renameSync(`${file}.${process.pid}`, file)
}

// An update (src/platform/updates.ts) is pending until the new version answers a request. If it cannot, only this
// file can put the previous version back: the process that installed it has gone. Nothing here may stop the app
// starting, so a full disk or a damaged file is logged and ignored.
// Once a migration may have begun (shared/maintenance.json says anything but preparing or prepared, or cannot be read), the database no
// longer suits the previous version, so nothing here may put it back. Only a restore (src/platform/restore.ts) moves the pointer then.
const maintenance = path.join(shared, 'maintenance.json')
function migrationBegun() {
  let text
  try { text = fs.readFileSync(maintenance, 'utf8') } catch (error) { return error.code !== 'ENOENT' }
  try { return !['preparing', 'prepared'].includes(JSON.parse(text).state) } catch { return true }
}
const safely = (work) => { try { return work() } catch (error) { console.error('Akrogon update:', error.message) } }
const read = (file) => { try { return fs.readFileSync(file, 'utf8').trim() } catch {} }
function pendingUpdate() {
  let update
  try { update = JSON.parse(read(stateFile)) } catch { return }
  return update.state === 'pending' && read(pointer) === update.to && !migrationBegun() ? update : undefined
}
function goBack(update, reason) {
  if (migrationBegun()) return // asked again here, because the callers read the file a moment before
  if (update.from) write(pointer, update.from)
  else fs.rmSync(pointer, { force: true })
  write(stateFile, JSON.stringify({ ...update, state: 'failed', reason }))
  console.error(`Akrogon ${update.to} ${reason}. Going back to the previous version.`)
}
function restart() {
  fs.mkdirSync(path.join(home, 'tmp'), { recursive: true })
  fs.writeFileSync(path.join(home, 'tmp/restart.txt'), new Date().toISOString())
}

// The watchdog, started below. It has its own thread because a stuck version can block the main one, and the host may
// never restart a process that listens but does not answer.
if (!isMainThread) {
  setTimeout(() => safely(() => {
    const now = pendingUpdate()
    if (now) safely(() => goBack(now, 'did not answer'))
    // Also when another process went back first: this one still runs the bad version.
    if (read(pointer) !== workerData) process.kill(process.pid, 'SIGKILL')
  }), 45_000)
  return
}

safely(() => {
  const update = pendingUpdate()
  if (!update) return
  // An earlier start gave no good answer, and the host stopped it before the watchdog could act. A minute must pass,
  // because hosts start several copies at once.
  const firstStart = update.firstStart ?? Date.now()
  if (Date.now() - firstStart > 60_000) return goBack(update, 'did not start')
  new Worker(__filename, { workerData: update.to }).on('error', (error) => console.error('Akrogon update:', error.message)).unref()
  // 130 and 143 are ordinary stops by the host.
  process.on('exit', (code) => safely(() => { const now = pendingUpdate(); if (now && ![0, 130, 143].includes(code)) goBack(now, 'stopped while starting') }))
  let errors = 0
  const { emit } = http.Server.prototype
  http.Server.prototype.emit = function (event, request, response) {
    // Ask for the first answer ourselves, inside the process: a quiet site may have no visitor before the watchdog acts,
    // and LiteSpeed does not let the app connect to its own socket. Visitors then have no say in the result.
    if (event === 'listening') safely(() => {
      const [ours, theirs] = duplexPair()
      emit.call(this, 'connection', theirs)
      http.get({ createConnection: () => ours, path: '/api/health' }, (answer) => answer.resume()).on('error', (error) => console.error('Akrogon update:', error.message))
    })
    const address = event === 'request' && request.url // Next may rewrite it later
    if (event === 'request') response.once('finish', () => safely(() => {
      const now = pendingUpdate()
      if (!now) http.Server.prototype.emit = emit
      else if (response.statusCode < 500) write(stateFile, JSON.stringify({ ...now, state: 'done' }))
      // Only the health check counts: visitors can make other addresses fail on purpose, to undo a security update.
      else if (request.method === 'GET' && address === '/api/health' && ++errors >= 10) { goBack(now, 'answered only with errors'); restart() }
    }))
    return emit.apply(this, arguments)
  }
  const now = pendingUpdate() // another copy may have had a good answer meanwhile
  if (now) write(stateFile, JSON.stringify({ ...now, firstStart, starts: now.starts + 1 }))
})

function activeRelease() {
  let version
  if (fs.existsSync(pointer)) version = fs.readFileSync(pointer, 'utf8').trim()
  else if (slot) return home
  else {
    const found = fs.readdirSync(releases).filter((name) => !name.startsWith('.'))
    if (found.length !== 1) throw new Error('current.txt is missing and there is not exactly one release in ' + releases)
    version = found[0]
  }
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error('current.txt does not contain a version number')
  return path.join(releases, version)
}

const release = activeRelease()

// Other accounts on a shared server must not read the configuration, keys or uploads.
fs.mkdirSync(shared, { recursive: true, mode: 0o700 })
fs.chmodSync(shared, 0o700)

process.env.AKROGON_HOME = home
process.env.AKROGON_SHARED = shared
process.env.AKROGON_RELEASE = release
process.env.AKROGON_VERSION = path.basename(release)
try { process.env.AKROGON_VERSION = JSON.parse(fs.readFileSync(path.join(release, 'package.json'), 'utf8')).version } catch {}
process.env.NODE_ENV = 'production'
// Security control, do not remove. The host replaces listen() with a private socket, but Next still
// fetches http://HOSTNAME:PORT, with the user's cookies, when a Server Action redirects. Another
// customer could own that port. fetch() always refuses port 1.
process.env.PORT = '1'
process.env.HOSTNAME = '127.0.0.1'

require(path.join(release, 'server.js'))
