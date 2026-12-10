// A fake download site with real signed releases, and the Updates page as a browser without JavaScript uses it. Needs a release in dist/.
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { secret } from './app.mjs'
import { tmpFolder } from './tmp.mjs'

const root = path.resolve(import.meta.dirname, '../..')
/** The version of the release under test, read from package.json. */
export const { version: current } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
/** The version number the fake site offers as an update. */
export const next = '99.0.0'

// Serves the files under `root` (after `prefix`) as they are: only what the tests publish, no checks of a public site.
export const staticSite = (root, prefix = '') => http.createServer((req, res) => {
  const file = path.join(root, (req.url ?? '').split('?')[0].slice(prefix.length))
  const ok = (req.url ?? '').startsWith(prefix + '/') && file.startsWith(root + path.sep) && existsSync(file) && statSync(file).isFile()
  res.writeHead(ok ? 200 : 404)
  res.end(ok ? readFileSync(file) : undefined)
})

/**
 * A fake akrogon.org download site on a local port with its own signing key. open() starts it, trustOurKey(home) makes a copied app trust that key,
 * makeZip() builds a release zip from dist/ with a different version, publish() signs and serves it, close() removes everything.
 */
export function updateSite() {
  const ours = generateKeyPairSync('ed25519')
  const work = tmpFolder('akrogon-site-')
  const releases = path.join(work, 'releases')
  const server = staticSite(releases)
  const put = (rel, body) => { mkdirSync(path.dirname(path.join(releases, rel)), { recursive: true }); writeFileSync(path.join(releases, rel), body) }
  const site = {
    url: '',
    open: async () => { await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); site.url = `http://127.0.0.1:${server.address().port}` },
    close: () => { server.close(); rmSync(work, { recursive: true, force: true }) },
    trustOurKey: (home) => writeFileSync(path.join(existsSync(path.join(home, 'server.js')) ? home : path.join(home, 'releases', current), 'release-key.pem'), ours.publicKey.export({ type: 'spki', format: 'pem' })),
    // `change` gets the folder of the release inside the zip. A different version number is the only other difference from the one under test.
    makeZip(name, version, change = () => {}) {
      const folder = path.join(work, name), release = path.join(folder, 'akrogon/releases', version)
      cpSync(path.join(root, 'dist/akrogon/releases', current), release, { recursive: true })
      const file = path.join(release, 'package.json')
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version }))
      change(release)
      execFileSync('zip', ['-qr', '../' + name + '.zip', 'akrogon'], { cwd: folder })
      return readFileSync(path.join(work, name + '.zip'))
    },
    publish(zip, { channel = 'stable', version = next, migrations = [], ...more } = {}) {
      const signed = JSON.stringify({ version, channel, sha256: createHash('sha256').update(zip).digest('hex'), size: zip.length, node: '22.17.0', migrations, notes: 'Better things.', released: '2026-12-07', ...more })
      rmSync(releases, { recursive: true, force: true })
      put('latest/download/latest.json', JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), ours.privateKey).toString('base64') }))
      put(`download/v${version}/akrogon-${version}.zip`, zip)
    },
  }
  return site
}

/** The HTML of the Updates page, as the administrator sees it. */
export const page = async (app) => (await app.request('GET', '/updates', { 'x-akrogon-pilot': secret })).text
/** A JSON file from the app's folder; null if it is missing or not JSON. */
export const readJson = (app, file) => { try { return JSON.parse(readFileSync(path.join(app.home, file), 'utf8')) } catch { return null } }
/** The update's progress file (update.json). */
export const updateJson = (app) => readJson(app, 'update.json')
/** The release the launcher is pointed at (current.txt); null if there is none. */
export const pointer = (app) => { try { return readFileSync(path.join(app.home, 'current.txt'), 'utf8').trim() } catch { return null } }
/** Waits up to five seconds for the launcher to mark the update done; throws if it never does. */
export async function accepted(app) {
  for (let i = 0; i < 100 && updateJson(app)?.state !== 'done'; i++) await new Promise((r) => setTimeout(r, 50))
  if (updateJson(app)?.state !== 'done') throw new Error('the launcher never marked the update done')
}
// Sends a form as a browser does, with the hidden fields that Next puts in it.
export async function submit(app, button, extra = {}, headers = { 'x-akrogon-pilot': secret }) {
  const form = (await page(app)).split('<form').find((part) => part.includes(`>${button}</button>`))
  if (!form) throw new Error(`no form with the button ${button}`)
  const unescape = (s) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  const fields = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
  const body = [...fields, ...Object.entries(extra)].map(([name, value]) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--x--\r\n'
  return app.request('POST', '/updates', { ...headers, origin: 'http://lodge.test', 'content-type': 'multipart/form-data; boundary=x' }, body)
}
// Changes text in one release folder (one in a zip, for example), and fails if the text is not there, so a change in the build is noticed.
export function patchRelease(release, replacements) {
  const files = readdirSync(release, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.js') && f.parentPath.includes('.next/server'))
  for (const [from, to] of replacements) {
    let found = 0
    for (const f of files) {
      const file = path.join(f.parentPath, f.name), text = readFileSync(file, 'utf8')
      if (text.includes(from)) { writeFileSync(file, text.replaceAll(from, to)); found++ }
    }
    if (!found) throw new Error(`${from} is not in the built server`)
  }
}
