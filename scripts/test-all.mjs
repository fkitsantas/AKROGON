// npm run test:all: what .github/workflows/ci.yml runs, on this computer (issue 92).
// The list of database servers (images, health checks) and of test files is READ from ci.yml, never copied here: change ci.yml and this follows.
//   npm run test:all                          everything, one database server after another
//   npm run test:all -- --server postgres     only the servers whose image or name contains this (mariadb:10.11, mysql, postgres ...)
//   npm run test:all -- --file tests/x.test.mjs   only this database test file
//   npm run test:all -- --skip-general        no type check, lint, release, drift check or npm test (a release must already be in dist/)
//   npm run test:all -- --docker              also the Docker package test (it pulls images and takes minutes)
// Needs Docker running (it starts the database servers itself, one after another) and at least TEST_ALL_MIN_FREE_GB of free disk (default 13). It starts containers and removes them when it ends.
// It uses throwaway databases only: never point it at a lodge's data.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1] }
const flag = (name) => args.includes(name)
const MIN_FREE_GB = Number(process.env.TEST_ALL_MIN_FREE_GB ?? 13) // lower it only knowingly: 10 GB must stay free for the computer
const rows = [] // the summary: [what, result, detail]
const containers = new Set()

const text = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')
// A job's lines: from "  name:" at two spaces to the next job.
const job = (name) => { const m = text.match(new RegExp(`^  ${name}:\\n([^]*?)(?=^  [a-z][\\w-]*:\\n|(?![^]))`, 'm')); if (!m) throw new Error(`ci.yml has no job ${name}`); return m[1] }
// The servers: one per line of the maintenance matrix, which names server, image, port, url and health check.
const servers = [...job('maintenance').matchAll(/\{ server: (\w+), image: "([^"]+)", port: (\d+), url: "([^"]+)", health: "([^"]+)" \}/g)]
  .map((m) => ({ server: m[1], image: m[2], port: Number(m[3]), url: m[4], health: m[5] }))
// The files: every `run:` line of the database and maintenance jobs that starts a node test, in order. `timeout N node file` keeps its limit.
const commands = []
for (const name of ['database', 'maintenance']) {
  for (const m of job(name).matchAll(/run: (?:timeout (\d+) )?(node [^#\n]*tests\/[^#\n]*?)\s*(?:#.*)?$/gm)) {
    const words = m[2].trim().split(/\s+/).slice(1)
    commands.push({ seconds: Number(m[1] ?? 0) || (words.find((w) => w.startsWith('--test-timeout='))?.split('=')[1] / 1000) || 900, words })
  }
}
if (!servers.length || !commands.length) { console.error('Could not read the servers or the test files from .github/workflows/ci.yml.'); process.exit(2) }

const freeGb = () => Number(spawnSync('df', ['-k', root], { encoding: 'utf8' }).stdout.trim().split('\n').pop().split(/\s+/)[3]) / 1048576
const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { cwd: root, encoding: 'utf8', ...opts })
const stream = (cmd, argv, { seconds = 1800, env = process.env, quiet = false } = {}) => new Promise((resolve) => {
  let out = ''
  const child = spawn(cmd, argv, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const timer = setTimeout(() => { out += '\nTIMED OUT\n'; child.kill('SIGKILL') }, seconds * 1000)
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; if (!quiet) process.stdout.write(d) })
  child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }) })
})
const counts = (out) => { const n = (k) => Number(out.match(new RegExp(`^ℹ ${k} (\\d+)`, 'm'))?.[1] ?? NaN); return { tests: n('tests'), pass: n('pass'), fail: n('fail'), skipped: n('skipped') } }
const show = (c) => Number.isNaN(c.tests) ? 'no count' : `${c.tests} tests, ${c.pass} pass, ${c.fail} fail, ${c.skipped} skipped`
// The run's own temporary folder, directly under /tmp (short: sockets live in it). The children put theirs inside it (AKROGON_TEST_TMP, tests/support/tmp.mjs), and
// the end removes this one folder: nothing that another run, or a running app, made is touched.
const scratch = mkdtempSync('/tmp/akrogon-run-')
process.env.AKROGON_TEST_TMP = scratch
const sweep = () => { for (const f of readdirSync(scratch)) { try { rmSync(path.join(scratch, f), { recursive: true, force: true }) } catch { /* in use */ } } }
const removeContainers = () => { for (const name of containers) run('docker', ['rm', '-fv', name]); containers.clear() }
const finish = (code) => { removeContainers(); try { rmSync(scratch, { recursive: true, force: true }) } catch { /* in use */ } process.exit(code) }
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { console.error(`\n${signal}: removing the containers and their volumes.`); finish(130) })
process.on('uncaughtException', (error) => { console.error(error); finish(1) })

function summary() {
  const width = Math.max(...rows.map((r) => r[0].length))
  console.log('\n' + '='.repeat(width + 40))
  for (const [what, result, detail] of rows) console.log(`${what.padEnd(width)}  ${result.padEnd(7)} ${detail}`)
  console.log('='.repeat(width + 40))
}

// ---- 1. what is not about a database
async function general() {
  const step = async (what, cmd, argv, env) => { console.log(`\n--- ${what}`); const r = await stream(cmd, argv, { env, seconds: 1500 }); rows.push([what, r.code === 0 ? 'ok' : 'FAILED', '']); return r.code === 0 }
  if (!(await step('type check', 'npm', ['run', 'typecheck']))) return false
  if (!(await step('lint', 'npm', ['run', 'lint']))) return false
  if (!(await step('release', 'npm', ['run', 'release']))) return false
  console.log('\n--- drift check (the entities against the migrations)')
  const dirty = () => run('git', ['status', '--porcelain', 'src/migrations']).stdout
  const was = dirty()
  const drift = await stream('node', ['scripts/create-migration.mts', 'ci_drift_check'], { quiet: true })
  const now = dirty()
  const created = now.split('\n').filter((l) => l && !was.split('\n').includes(l))
  for (const l of created) if (l.startsWith('??')) rmSync(path.join(root, l.slice(3).trim()), { recursive: true, force: true }) // only what this made
  const clean = drift.code === 0 && !created.length
  rows.push(['drift check', clean ? 'ok' : 'FAILED', clean ? '' : 'The entities changed without a migration. Run npm run migration:create -- name.'])
  if (!clean) return false
  // npm test on every Node that ci.yml names and that is installed here
  const wanted = [...job('test').matchAll(/node: \[([^\]]+)\]/g)].flatMap((m) => m[1].split(',').map((v) => v.trim()))
  const homes = [path.join(homedir(), '.nvm/versions/node'), path.join(homedir(), '.local/share/fnm/node-versions'), path.join(homedir(), '.fnm/node-versions'), '/opt/homebrew/Cellar']
  const found = new Map()
  const here = process.versions.node
  found.set(here, path.dirname(process.execPath))
  for (const home of homes) { try { for (const d of readdirSync(home)) { const v = d.replace(/^v/, '').replace(/^node@?/, ''); const bin = [path.join(home, d, 'bin'), path.join(home, d, 'installation/bin')].find((b) => existsSync(path.join(b, 'node'))); if (bin && /^\d/.test(v)) found.set(v, bin) } } catch { /* not installed this way */ } }
  const missing = []
  for (const want of wanted) {
    const hit = [...found].find(([v]) => v === want || v.startsWith(`${want}.`))
    if (!hit) { missing.push(want); continue }
    const ok = await step(`npm test on Node ${hit[0]}`, 'npm', ['test'], (({ TEST_DATABASES: _none, ...rest }) => ({ ...rest, PATH: `${hit[1]}${path.delimiter}${process.env.PATH}` }))(process.env))
    if (!ok) return false
  }
  if (missing.length) rows.push(['npm test on Node ' + missing.join(', '), 'NOT RUN', 'not installed here; install them (nvm, fnm) to test them'])
  return true
}

// ---- 2. one throwaway database server
async function onServer(server, files) {
  let s = server
  const label = `${s.server} (${s.image})`
  const free = freeGb()
  if (free < MIN_FREE_GB) { rows.push([label, 'REFUSED', `${free.toFixed(1)} GB free, ${MIN_FREE_GB} GB are needed before a server starts`]); return false }
  const name = `akrogon-test-${s.server}-${process.pid}`
  if (s.server === 'postgres') s = { ...s, health: 'pg_isready -h 127.0.0.1 -U postgres' } // the first start answers on the socket before it listens on the network
  console.log(`\n=== ${label}`)
  containers.add(name)
  const env = s.server === 'postgres' ? ['-e', 'POSTGRES_PASSWORD=ci', '-e', 'POSTGRES_DB=akrogon'] : s.server === 'mysql' ? ['-e', 'MYSQL_ROOT_PASSWORD=ci', '-e', 'MYSQL_DATABASE=akrogon'] : ['-e', 'MARIADB_ROOT_PASSWORD=ci', '-e', 'MARIADB_DATABASE=akrogon']
  const started = run('docker', ['run', '-d', '--name', name, '--memory', '1g', ...env, '-p', `127.0.0.1:0:${s.port}`, s.image])
  if (started.status !== 0) { rows.push([label, 'FAILED', `docker run: ${started.stderr.trim().split('\n').pop()}`]); removeContainers(); return false }
  try {
    let up = false
    for (let i = 0; i < 90 && !up; i++) { await new Promise((r) => setTimeout(r, 2000)); up = run('docker', ['exec', name, 'sh', '-c', s.health]).status === 0 }
    if (!up) { rows.push([label, 'FAILED', 'the server did not become ready']); return false }
    await new Promise((r) => setTimeout(r, 3000)) // the first start of the image restarts the server once
    for (let i = 0; i < 30 && run('docker', ['exec', name, 'sh', '-c', s.health]).status !== 0; i++) await new Promise((r) => setTimeout(r, 2000))
    const port = run('docker', ['port', name, String(s.port)]).stdout.trim().split('\n')[0].split(':').pop()
    const url = s.url.replace(/:\d+\//, `:${port}/`)
    const env2 = { ...process.env, TEST_DATABASES: JSON.stringify([{ server: s.server, url }]) }
    let ok = true
    for (const c of commands) {
      let words = c.words
      if (files) { // one file asked for: that file alone, even when ci.yml runs it together with others
        if (!words.some((w) => path.resolve(root, w) === path.resolve(root, files))) continue
        words = [...words.filter((w) => !w.includes('tests/')), files]
      }
      const file = words.filter((w) => w.includes('tests/')).join(' ')
      const r = await stream(process.execPath, words, { env: env2, seconds: c.seconds, quiet: !flag('--verbose') })
      const n = counts(r.out)
      const good = r.code === 0 && n.fail === 0
      if (!good) { ok = false; console.log(r.out.split('\n').filter((l) => /^\s*✖|not ok|Error|TIMED OUT/.test(l)).slice(0, 15).join('\n')) }
      rows.push([`${s.server} ${s.image.split(':')[1]}  ${file.length > 70 ? file.slice(0, 67) + '...' : file}`, good ? 'ok' : 'FAILED', show(n)])
      console.log(`${good ? 'ok    ' : 'FAILED'} ${file}  ${show(n)}`)
      sweep()
    }
    return ok
  } finally { removeContainers() }
}

// ---- main
let failed = false
if (flag('--skip-general')) { if (!existsSync(path.join(root, 'dist'))) { console.error('No release in dist/. Run npm run release first, or leave out --skip-general.'); process.exit(2) } }
else if (!(await general())) failed = true
if (!failed || flag('--keep-going')) {
  const want = option('--server')
  const chosen = servers.filter((s) => !want || `${s.server} ${s.image}`.includes(want))
  if (!chosen.length) { console.error(`No server in ci.yml matches ${want}. They are: ${servers.map((s) => s.image).join(', ')}`); process.exit(2) }
  const only = option('--file')
  if (only && !commands.some((c) => c.words.some((w) => path.resolve(root, w) === path.resolve(root, only)))) { console.error(`${only} is not run by ci.yml in the database or maintenance jobs.`); process.exit(2) }
  for (const s of chosen) if (!(await onServer(s, only))) failed = true
}
if (flag('--docker')) {
  console.log('\n--- Docker package test')
  const r = await stream('npm', ['run', 'test:docker'], { seconds: 1500 })
  rows.push(['Docker package', r.code === 0 ? 'ok' : 'FAILED', show(counts(r.out))])
  if (r.code !== 0) failed = true
}
summary()
console.log(failed ? 'FAILED' : 'All passed.')
finish(failed ? 1 : 0)
