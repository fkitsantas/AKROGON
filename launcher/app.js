// Entry point for cPanel. Beside releases/ it picks the active release and survives upgrades. In a deploy slot
// (docs/deploy-over-ftps.md) the release is in the same folder, and shared/ is outside the slots.
const fs = require('node:fs')
const path = require('node:path')

const home = __dirname
const releases = path.join(home, 'releases')

function activeVersion() {
  try {
    return fs.readFileSync(path.join(home, 'current.txt'), 'utf8').trim()
  } catch {
    const found = fs.readdirSync(releases).filter((name) => !name.startsWith('.'))
    if (found.length === 1) return found[0]
    throw new Error('current.txt is missing and there is not exactly one release in ' + releases)
  }
}

function activeRelease() {
  const version = activeVersion()
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error('current.txt does not contain a version number')
  return path.join(releases, version)
}

const slot = fs.existsSync(path.join(home, 'server.js'))
const release = slot ? home : activeRelease()
const shared = path.join(home, slot ? '../../shared' : 'shared')

// Other accounts on a shared server must not read the configuration, keys or uploads.
fs.mkdirSync(shared, { recursive: true, mode: 0o700 })
fs.chmodSync(shared, 0o700)

process.env.AKROGON_HOME = home
process.env.AKROGON_SHARED = shared
process.env.NODE_ENV = 'production'
// Security control, do not remove. The host replaces listen() with a private socket, but Next still
// fetches http://HOSTNAME:PORT, with the user's cookies, when a Server Action redirects. Another
// customer could own that port. fetch() always refuses port 1.
process.env.PORT = '1'
process.env.HOSTNAME = '127.0.0.1'

require(path.join(release, 'server.js'))
