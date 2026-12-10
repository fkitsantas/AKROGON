// npm run release: builds dist/akrogon-<version>.zip, ready to extract on the host.
// Run it before npm test and before a deploy or a publish. Needs Node, the dependencies from npm ci and the zip program; it needs no database and no network.
// It stops, naming the files, if the release holds a native binary, a symbolic link, a source map, the build folder's path, or a configuration or secrets file (config.json, keys.json, .env).
// It also writes dist/slot, the same release as one flat folder for scripts/deploy.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const { version, engines } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const dist = path.join(root, 'dist')
const home = path.join(dist, 'akrogon')
const release = path.join(home, 'releases', version)

rmSync(path.join(root, '.next'), { recursive: true, force: true })
rmSync(dist, { recursive: true, force: true })
execFileSync('npx', ['next', 'build'], { cwd: root, stdio: 'inherit' })

mkdirSync(path.join(home, 'shared'), { recursive: true })
for (const folder of ['tmp', 'log']) mkdirSync(path.join(home, folder))
// Next guesses which project files the app reads and copies them too, so take only what it needs.
for (const name of ['.next', 'node_modules', 'package.json', 'server.js']) cpSync(path.join(root, '.next/standalone', name), path.join(release, name), { recursive: true, verbatimSymlinks: true })
// The build computer's folder is only data at run time: Next reads the config from server.js and never uses these values (checked in Next 16).
// "." is the release folder, which is where the root would be anyway. Also swap the JSON-escaped form (backslashes on Windows).
const buildPaths = [...new Set([root, realpathSync(root)])]
for (const file of ['server.js', '.next/required-server-files.json']) {
  let text = readFileSync(path.join(release, file), 'utf8')
  for (const p of buildPaths) text = text.replaceAll(JSON.stringify(p).slice(1, -1), '.').replaceAll(p, '.')
  writeFileSync(path.join(release, file), text)
}
for (const f of readdirSync(release, { recursive: true })) if (f.endsWith('.map')) rmSync(path.join(release, f)) // nothing reads source maps at run time
cpSync(path.join(root, '.next/static'), path.join(release, '.next/static'), { recursive: true })
if (existsSync(path.join(root, 'public'))) cpSync(path.join(root, 'public'), path.join(release, 'public'), { recursive: true })
cpSync(path.join(root, 'launcher/app.js'), path.join(home, 'app.js'))
cpSync(path.join(root, 'launcher/config.example.json'), path.join(home, 'shared/config.example.json'))
const migrations = readdirSync(path.join(root, 'src/migrations/mysql')).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3)).sort()
writeFileSync(path.join(release, 'release.json'), JSON.stringify({ version, node: engines.node.replace('>=', ''), migrations }))
cpSync(path.join(root, 'release-key.pem'), path.join(release, 'release-key.pem'))
cpSync(path.join(root, 'third-party'), path.join(release, 'third-party'), { recursive: true }) // the licence of the glass (ui.css points to it)
const sheets = readdirSync(path.join(release, '.next/static'), { recursive: true }).filter((f) => f.endsWith('.css'))
if (!sheets.length || !existsSync(path.join(release, 'third-party/glisse-LICENSE.txt')) || !existsSync(path.join(release, 'third-party/fonts/OFL-LICENSE.txt'))) throw new Error('The release has no stylesheet, or not the licences it names')
cpSync(path.join(root, 'launcher/app.js'), path.join(release, 'launcher.js')) // installUpdate() puts it in place
// LiteSpeed opens log/stderr.log, and without the folder the app stops at start with no message.
// The .keep files are there because empty folders do not survive every unzip tool.
for (const folder of ['tmp', 'log']) writeFileSync(path.join(home, folder, '.keep'), '')

const check = (dir) => {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
  const native = files.filter((f) => /\.(node|dylib|dll|so(\.\d+)*)$/.test(f.name) && !f.isDirectory())
  if (native.length) throw new Error('Native files in the release: ' + native.map((f) => f.name).join(', '))
  const secrets = files.filter((f) => /^\.env/.test(f.name) || ['config.json', 'keys.json'].includes(f.name) && f.parentPath.endsWith('shared'))
  if (secrets.length) throw new Error('Configuration files in the release: ' + secrets.map((f) => f.name).join(', '))
  const links = files.filter((f) => f.isSymbolicLink())
  if (links.length) throw new Error('Symbolic links in the release: ' + links.map((f) => f.name).join(', '))
  const leaks = files.filter((f) => f.isFile() && (/\.map$/.test(f.name) || f.name === 'tsconfig.json' || buildPaths.some((p) => readFileSync(path.join(f.parentPath, f.name)).includes(p))))
  if (leaks.length) throw new Error('Source maps, tsconfig.json or the build folder path in the release: ' + leaks.map((f) => path.join(f.parentPath, f.name)).join(', '))
  return files
}
const files = check(home)

chmodSync(path.join(home, 'shared'), 0o700) // secrets are typed in here before the app first starts
const zip = path.join(dist, `akrogon-${version}.zip`)
execFileSync('zip', ['-qr', zip, 'akrogon'], { cwd: dist })
const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex')
writeFileSync(zip + '.sha256', `${sha256}  ${path.basename(zip)}\n`)

// The same release as one flat folder, for scripts/deploy. Both names, because hosts differ in the startup file they expect.
const slot = path.join(dist, 'slot')
cpSync(release, slot, { recursive: true })
cpSync(path.join(home, 'log'), path.join(slot, 'log'), { recursive: true })
for (const name of ['app.js', 'app.cjs']) cpSync(path.join(root, 'launcher/app.js'), path.join(slot, name))
check(slot)
console.log(`${path.relative(root, zip)}: ${files.length} files, sha256 ${sha256}`)
