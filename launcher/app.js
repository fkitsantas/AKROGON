// Stable entry point for cPanel. Survives upgrades; picks the active release.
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

const version = activeVersion()
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error('current.txt does not contain a version number')

// Other accounts on a shared server must not read the configuration, keys or uploads.
fs.chmodSync(path.join(home, 'shared'), 0o700)

process.env.AKROGON_HOME = home
process.env.NODE_ENV = 'production'
// Security control, do not remove. The host replaces listen() with a private socket, but Next still
// fetches http://HOSTNAME:PORT, with the user's cookies, when a Server Action redirects. Another
// customer could own that port. fetch() always refuses port 1.
process.env.PORT = '1'
process.env.HOSTNAME = '127.0.0.1'

require(path.join(releases, version, 'server.js'))
