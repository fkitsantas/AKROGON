// The Docker package (docker/), built from the release in dist/ and run for real. Not part of `npm test`: it takes
// minutes and needs Docker. Run it with `npm run test:docker`; GitHub does so in its own job.
// DOCKER_TEST_LOCAL=1 builds from images already on this computer (node:24-bookworm, alpine:3, mariadb:11.4) instead of the pinned ones.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const { version: current } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const zip = path.join(root, 'dist', `akrogon-${current}.zip`)
const has = (...args) => spawnSync('docker', args, { stdio: 'ignore' }).status === 0
const skip = !has('compose', 'version') || !has('info') ? 'Docker with Compose is not installed or not running' : !existsSync(zip) ? 'No release in dist/: run npm run release' : false

const id = randomBytes(3).toString('hex')
const project = `akrogon-docker-${id}`
const image = `akrogon-docker-${id}`
const work = mkdtempSync(path.join(tmpdir(), 'akrogon-docker-'))
const context = path.join(work, 'docker')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
const base = `http://127.0.0.1:${port}`
const env = { ...process.env, AKROGON_HOSTS: `127.0.0.1:${port}`, AKROGON_PUBLISH: `127.0.0.1:${port}` }

const composeWith = (more, ...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', '-f', '../override.yaml', ...args], { cwd: context, env: { ...env, ...more }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 })
const compose = (...args) => composeWith({}, ...args)
const inApp = (...command) => compose('exec', '-T', 'app', ...command)
const fresh = async () => { compose('up', '-d', '--wait', '--wait-timeout', '180'); await ready() }
async function ready() {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return } catch {} await sleep(500) }
  throw new Error('The app did not answer. ' + compose('logs', '--tail', '40', 'app'))
}
const health = async () => (await fetch(`${base}/api/health`)).json()

let secrets
const pilot = () => ({ 'x-akrogon-pilot': secrets.pilotSecret })
const report = async () => (await fetch(`${base}/api/pilot/report`, { headers: pilot() })).json()
const page = async (name) => (await fetch(`${base}/${name}`, { headers: pilot() })).text()
// Sends a form as a browser without JavaScript does (as tests/updates.test.mjs).
async function submit(button) {
  const form = (await page('updates')).split('<form').find((part) => part.includes(`>${button}</button>`))
  assert.ok(form, `no form with the button ${button}`)
  const unescape = (s) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  const fields = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
  const body = fields.map(([name, value]) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--x--\r\n'
  return fetch(`${base}/updates`, { method: 'POST', headers: { ...pilot(), origin: base, 'content-type': 'multipart/form-data; boundary=x' }, body })
}
async function until(what, check, seconds = 60) {
  for (let i = 0; i < seconds * 2; i++) { try { const value = await check(); if (value) return value } catch {} await sleep(500) }
  throw new Error(`Timed out: ${what}`)
}

after(() => {
  if (skip) return
  spawnSync('docker', ['rm', '-f', `${project}-site`], { stdio: 'ignore' })
  try { compose('down', '--volumes', '--remove-orphans') } catch {}
  spawnSync('docker', ['rmi', image], { stdio: 'ignore' })
  rmSync(work, { recursive: true, force: true })
})

test('the Docker package', { skip, timeout: 1_200_000 }, async (t) => {
  cpSync(path.join(root, 'docker'), context, { recursive: true })
  cpSync(zip, path.join(context, path.basename(zip)))
  cpSync(zip + '.sha256', path.join(context, path.basename(zip) + '.sha256'))
  const local = process.env.DOCKER_TEST_LOCAL ? { args: { build: { args: { NODE_IMAGE: 'node:24-bookworm', UNPACK_IMAGE: 'alpine:3' } } }, db: { image: 'mariadb:11.4' } } : { args: {}, db: {} }
  writeFileSync(path.join(work, 'override.yaml'), JSON.stringify({ services: { setup: { image }, app: { image, ...local.args }, scheduler: { image }, db: local.db, tunnel: { image, entrypoint: ['sleep'], command: ['3600'] } } })) // the tunnel's own image is not run: a stand-in that only waits

  await t.test('builds from the release and starts', async () => {
    compose('build')
    await fresh()
    secrets = JSON.parse(inApp('cat', '/akrogon/shared/config.json'))
    assert.equal((await health()).version, current)
  })

  await t.test('runs as nobody special, publishes only the app on this computer, and keeps files private', () => {
    assert.equal(inApp('id', '-u').trim(), '1000')
    const containers = compose('ps', '--all', '--format', 'json').trim().split('\n').map((line) => JSON.parse(line))
    const published = containers.flatMap((c) => (c.Publishers ?? []).filter((p) => p.PublishedPort).map((p) => [c.Service, p.URL, p.PublishedPort]))
    assert.deepEqual(published, [['app', '127.0.0.1', port]])
    for (const c of containers) {
      const info = JSON.parse(execFileSync('docker', ['inspect', c.ID], { encoding: 'utf8' }))[0]
      assert.ok(!JSON.stringify(info.Mounts).includes('docker.sock'), `${c.Service} has the Docker socket`)
      assert.equal(info.HostConfig.Privileged, false)
    }
    assert.equal(inApp('stat', '-c', '%a', '/akrogon/shared/config.json').trim(), '600')
    assert.equal(inApp('stat', '-c', '%a', '/akrogon/shared').trim(), '700')
    assert.equal(compose('exec', '-T', 'db', 'stat', '-c', '%a %u', '/run/secrets/db/db-password', '/run/secrets/db/db-root-password').trim(), '600 1000\n600 1000')
    assert.equal(compose('exec', '-T', 'scheduler', 'stat', '-c', '%a %u', '/run/secrets/tick/tick.json').trim(), '600 1000')
    assert.throws(() => inApp('touch', '/opt/x'), 'the image is read-only')
    assert.throws(() => compose('exec', '-T', 'db', 'sh', '-c', 'getent hosts example.org'), 'the database cannot reach out')
  })

  await t.test('each service sees only its own secrets', () => {
    // Inside: the scheduler has only the tick file, the database only its passwords.
    assert.equal(compose('exec', '-T', 'scheduler', 'find', '/run/secrets', '-type', 'f').trim().split('\n').sort().join(), '/run/secrets/tick/tick.json')
    assert.equal(compose('exec', '-T', 'db', 'find', '/run/secrets', '-type', 'f').trim().split('\n').sort().join(), '/run/secrets/db/db-password,/run/secrets/db/db-root-password')
    assert.equal(compose('exec', '-T', 'scheduler', 'ls', '-A', '/akrogon').trim(), '', 'the scheduler has no program files')
    // In the file: what each service mounts, the tunnel included (it is not run here).
    const mounts = JSON.parse(composeWith({ COMPOSE_PROFILES: 'tunnel' }, 'config', '--format', 'json')).services
    const sources = (name) => (mounts[name].volumes ?? []).map((v) => `${v.source}:${v.target}${v.read_only ? ':ro' : ''}`).sort().join()
    assert.equal(sources('tunnel'), 'tunnel-secret:/run/secrets/tunnel:ro')
    assert.equal(sources('scheduler'), 'tick-secret:/run/secrets/tick:ro')
    assert.equal(sources('db'), 'db-secrets:/run/secrets/db:ro,db:/var/lib/mysql')
    assert.equal(sources('app'), 'home:/akrogon')
    assert.equal(sources('setup'), 'db-secrets:/run/secrets/db,home:/akrogon,tick-secret:/run/secrets/tick,tunnel-secret:/run/secrets/tunnel')
  })

  await t.test('the pilot checks pass, including the redirect probe and a restart through restart.txt', () => {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts/pilot-check.mjs'), base], { env: { ...process.env, PILOT_SECRET: secrets.pilotSecret, TICK_SECRET: secrets.tickSecret }, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stdout + run.stderr)
    for (const line of ['internal address cannot receive cookies  http://127.0.0.1:1', 'action redirect still works', 'restart.txt starts a new process']) assert.ok(run.stdout.includes(`PASS  ${line}`), run.stdout)
  })

  await t.test('the scheduler calls the tick', async () => {
    await until('a tick from the scheduler', () => compose('logs', 'scheduler').includes('tick 200'), 90)
  })

  await t.test('a request still running when the container is stopped finishes', async () => {
    await ready() // it retries: a connection kept from the tests before may have been closed meanwhile
    const response = await fetch(`${base}/api/pilot/stream`, { headers: pilot() })
    const reader = response.body.getReader()
    await reader.read()
    const stopping = new Promise((resolve) => spawn('docker', ['compose', '-p', project, '-f', 'compose.yaml', '-f', '../override.yaml', 'stop', 'app'], { cwd: context, env }).on('exit', resolve))
    let text = ''
    for (;;) { const { done, value } = await reader.read(); if (done) break; text += new TextDecoder().decode(value) }
    assert.match(text, /chunk 5/)
    await stopping
    const exit = JSON.parse(execFileSync('docker', ['inspect', compose('ps', '--all', '-q', 'app').trim()], { encoding: 'utf8' }))[0].State
    assert.equal(exit.ExitCode, 0, 'it stopped by itself, not killed')
  })

  await t.test('setup leaves a running installation alone', () => {
    const stamp = () => inApp('stat', '-c', '%y', '/akrogon/shared/config.json')
    compose('up', '-d', '--wait') // the app was stopped by the test before
    const before = stamp()
    compose('up', '-d', '--wait')
    assert.equal(stamp(), before, 'config.json was not written again')
    compose('run', '--rm', '-e', 'AKROGON_HOSTS=lodge.example.org', 'setup')
    assert.notEqual(stamp(), before, 'a changed address is written')
    compose('up', '-d', '--wait') // .env decides: back to the address of this test
    assert.equal(JSON.parse(inApp('cat', '/akrogon/shared/config.json')).hosts.join(), env.AKROGON_HOSTS)
  })

  await t.test('data and secrets survive down and up', async () => {
    const before = await (async () => { compose('up', '-d', '--wait'); await ready(); return report() })()
    const written = before.events.filter((e) => e.kind === 'write')
    assert.ok(written.length)
    compose('down')
    await fresh()
    const after = await report()
    assert.ok(after.events.some((e) => e.kind === 'write' && e.detail.text === 'Ακρογωνιαίος λίθος'))
    assert.deepEqual(after.database.pendingMigrations, [])
    assert.notEqual(after.process.processId, before.process.processId)
    assert.deepEqual(JSON.parse(inApp('cat', '/akrogon/shared/config.json')), secrets, 'setup changes nothing that exists')
    assert.ok(inApp('cat', '/akrogon/shared/keys.json').includes('loginCodes'))
  })

  await t.test('the tunnel is stopped and removed with everything else, with no option to remember', async () => {
    const tunnel = { COMPOSE_PROFILES: 'tunnel' } // as .env would set it: the only way the guide gives
    const running = (more) => composeWith(more, 'ps', '--status', 'running', '--format', '{{.Service}}').trim().split('\n').filter(Boolean).sort().join()
    composeWith(tunnel, 'up', '-d', '--wait')
    assert.equal(running(tunnel), 'app,db,scheduler,tunnel')
    assert.equal(composeWith(tunnel, 'exec', '-T', 'tunnel', 'find', '/run/secrets', '-type', 'f').trim(), '', 'the tunnel has none of the other secrets')
    composeWith(tunnel, 'stop')
    assert.equal(running(tunnel), '', 'stop stopped the tunnel too')
    composeWith(tunnel, 'up', '-d', '--wait')
    composeWith(tunnel, 'down')
    assert.equal(composeWith(tunnel, 'ps', '--all', '-q').trim(), '', 'down removed the tunnel too')
    await fresh()
  })

  await t.test('the backups of the guide can be made', async () => {
    const id = (await page('backups')).match(/&quot;id&quot;:&quot;([0-9a-f]+)&quot;/)?.[1]
    assert.ok(id)
    const made = await fetch(`${base}/backups`, { method: 'POST', headers: { ...pilot(), origin: base, 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' }, body: '[{}]' })
    assert.equal(made.status, 200)
    const [name] = [...(await page('backups')).matchAll(/data-file="([^"]+)"/g)].map((m) => m[1])
    const file = Buffer.from(await (await fetch(`${base}/api/backups/${name}`, { headers: pilot() })).arrayBuffer())
    assert.deepEqual([...file.subarray(0, 2)], [0x1f, 0x8b], 'a gzip file')
    // The commands of docs/docker.md, step by step.
    mkdirSync(path.join(work, 'backup-1'))
    compose('cp', 'app:/akrogon/shared', path.join(work, 'backup-1/shared'))
    assert.ok(existsSync(path.join(work, 'backup-1/shared/config.json')) && existsSync(path.join(work, 'backup-1/shared/keys.json')))
    compose('exec', '-T', 'db', 'sh', '-c', 'MYSQL_PWD=$(cat /run/secrets/db/db-root-password) mariadb-dump -uroot --single-transaction akrogon > /tmp/akrogon.sql')
    compose('cp', 'db:/tmp/akrogon.sql', path.join(work, 'backup-1/akrogon.sql'))
    compose('exec', '-T', 'db', 'rm', '/tmp/akrogon.sql')
    assert.throws(() => compose('exec', '-T', 'db', 'ls', '/tmp/akrogon.sql'), 'the dump is not left in the container')
    assert.match(readFileSync(path.join(work, 'backup-1/akrogon.sql'), 'utf8'), /Ακρογωνιαίος λίθος/)
  })

  // Updates, from a download site in the container's own network, because the app accepts only https or its own 127.0.0.1.
  const ours = generateKeyPairSync('ed25519')
  const files = path.join(work, 'site')
  mkdirSync(files)
  const siteScript = path.join(work, 'site.cjs')
  writeFileSync(siteScript, `const fs = require('node:fs'); require('node:http').createServer((q, r) => { try { r.end(fs.readFileSync('/site' + q.url.replaceAll('..', ''))) } catch { r.statusCode = 404; r.end() } }).listen(18080, '127.0.0.1')`)
  function release(name, version, change = () => {}) {
    const folder = path.join(work, name), dir = path.join(folder, 'akrogon/releases', version)
    cpSync(path.join(root, 'dist/akrogon/releases', current), dir, { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')), version }))
    writeFileSync(path.join(dir, 'release-key.pem'), ours.publicKey.export({ type: 'spki', format: 'pem' })) // the new version trusts our key too
    change(dir)
    execFileSync('zip', ['-qr', `../${name}.zip`, 'akrogon'], { cwd: folder })
    const file = readFileSync(path.join(work, `${name}.zip`))
    const signed = JSON.stringify({ version, channel: 'stable', sha256: createHash('sha256').update(file).digest('hex'), size: file.length, node: '22.17.0', migrations: [], notes: 'Better things.', released: '2026-12-07' })
    mkdirSync(path.join(files, 'latest/download'), { recursive: true }); mkdirSync(path.join(files, `download/v${version}`), { recursive: true })
    writeFileSync(path.join(files, 'latest/download/latest.json'), JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), ours.privateKey).toString('base64') }))
    writeFileSync(path.join(files, `download/v${version}/akrogon-${version}.zip`), file)
  }
  const state = () => JSON.parse(inApp('cat', '/akrogon/update.json'))
  async function update() {
    await submit('Check for updates')
    assert.match(await page('updates'), /is available/)
    await submit('Update now')
  }
  const startedAt = () => JSON.parse(execFileSync('docker', ['inspect', compose('ps', '-q', 'app').trim()], { encoding: 'utf8' }))[0].State.StartedAt

  await t.test('an update from inside the app installs and survives down and up', async () => {
    const dir = path.join(work, 'key'); mkdirSync(dir)
    writeFileSync(path.join(dir, 'release-key.pem'), ours.publicKey.export({ type: 'spki', format: 'pem' }))
    execFileSync('docker', ['cp', path.join(dir, 'release-key.pem'), `${compose('ps', '-q', 'app').trim()}:/akrogon/releases/${current}/release-key.pem`])
    inApp('node', '-e', "const f='/akrogon/shared/config.json',c=JSON.parse(require('fs').readFileSync(f));c.updates={url:'http://127.0.0.1:18080'};require('fs').writeFileSync(f,JSON.stringify(c))")
    compose('restart', 'app'); await ready()
    release('good', '99.0.0')
    spawnSync('docker', ['rm', '-f', `${project}-site`], { stdio: 'ignore' })
    execFileSync('docker', ['run', '-d', '--name', `${project}-site`, '--network', `container:${compose('ps', '-q', 'app').trim()}`, '-v', `${files}:/site:ro`, '-v', `${siteScript}:/site.cjs:ro`, '--entrypoint', 'node', image, '/site.cjs'])
    const container = startedAt()
    await update()
    await until('the new version', async () => (await health()).version === '99.0.0')
    await until('the launcher accepting it', () => state().state === 'done')
    assert.equal(startedAt(), container, 'the container was not recreated: the app restarted inside it')
    spawnSync('docker', ['rm', '-f', `${project}-site`], { stdio: 'ignore' })
    compose('down')
    await fresh()
    assert.equal((await health()).version, '99.0.0', 'releases/ and current.txt survive a new container')
    assert.equal(inApp('ls', '/akrogon/releases').trim().split('\n').sort().join(), `${current},99.0.0`)
    assert.ok((await report()).events.some((e) => e.kind === 'write'), 'the data is still there')
  })

  async function badUpdate(name, version, change, reason) {
    release(name, version, change)
    spawnSync('docker', ['rm', '-f', `${project}-site`], { stdio: 'ignore' })
    execFileSync('docker', ['run', '-d', '--name', `${project}-site`, '--network', `container:${compose('ps', '-q', 'app').trim()}`, '-v', `${files}:/site:ro`, '-v', `${siteScript}:/site.cjs:ro`, '--entrypoint', 'node', image, '/site.cjs'])
    const container = startedAt()
    await update()
    const when = Date.now()
    await until(`going back after ${name}`, async () => state().state === 'failed' && (await health()).version === '99.0.0', 120)
    assert.match(state().reason, reason)
    assert.match(await page('updates'), /did not work on this site, so the previous version was put back/)
    assert.equal(startedAt(), container)
    return Date.now() - when
  }

  await t.test('a version that cannot start is replaced by the previous one', async () => {
    await badUpdate('broken', '99.1.0', (dir) => writeFileSync(path.join(dir, 'server.js'), "throw new Error('broken release')"), /stopped while starting/)
  })

  await t.test('a version that listens but never answers is killed by the launcher and the previous one is started again', async () => {
    const took = await badUpdate('silent', '99.2.0', (dir) => writeFileSync(path.join(dir, 'server.js'), "require('node:http').createServer(() => {}).listen(1)"), /did not answer/)
    assert.ok(took < 100_000, `took ${took} ms`)
  })

  await t.test('no secret is in a log, the image or the configuration shown by Compose', () => {
    const secretValues = [secrets.pilotSecret, secrets.tickSecret, secrets.database.url.match(/akrogon:([0-9a-f]+)@/)[1], inApp('cat', '/akrogon/shared/keys.json')].flatMap((v) => v.startsWith('{') ? Object.values(JSON.parse(v)).flat().map((k) => k.key) : [v])
    secretValues.push(compose('exec', '-T', 'db', 'cat', '/run/secrets/db/db-root-password'))
    assert.equal(secretValues.length, 6)
    const places = [compose('logs', '--no-color'), compose('config'), execFileSync('docker', ['history', '--no-trunc', image], { encoding: 'utf8' }), execFileSync('docker', ['inspect', image, ...compose('ps', '--all', '-q').trim().split('\n')], { encoding: 'utf8' })]
    for (const place of places) for (const value of secretValues) assert.ok(!place.includes(value), 'a secret appears in output')
    assert.ok(readFileSync(path.join(context, 'compose.yaml'), 'utf8').length > 0)
  })
})

test('the program stopped within the time of a restart still gets its full time', { skip, timeout: 300_000 }, async () => {
  // A stand-in for the launcher that needs 36 seconds to finish after the stop signal. The restart's own kill timer (30 seconds) must not cut it short.
  const name = `${project}-supervisor`
  const files = path.join(work, 'supervisor'); mkdirSync(files)
  writeFileSync(path.join(files, 'app.js'), "process.on('SIGTERM', () => { console.log('draining'); setTimeout(() => { console.log('finished'); process.exit(0) }, 36_000) }); setInterval(() => {}, 1000)")
  try {
    execFileSync('docker', ['create', '--name', name, '--entrypoint', 'node', '-v', `${name}:/akrogon`, image, '/opt/docker/main.cjs', 'start'])
    execFileSync('docker', ['cp', path.join(files, 'app.js'), `${name}:/akrogon/app.js`])
    execFileSync('docker', ['start', name])
    await sleep(2000)
    execFileSync('docker', ['exec', name, 'sh', '-c', 'mkdir -p /akrogon/tmp && date > /akrogon/tmp/restart.txt'])
    await until('the restart signal', () => execFileSync('docker', ['logs', name], { encoding: 'utf8' }).includes('draining'), 10)
    await sleep(3000)
    const stopped = spawnSync('docker', ['stop', '-t', '120', name], { encoding: 'utf8' }) // the supervisor's own end: its 110 seconds replace the 30
    assert.equal(stopped.status, 0, stopped.stderr)
    const logs = spawnSync('docker', ['logs', name], { encoding: 'utf8' })
    assert.ok((logs.stdout + logs.stderr).includes('finished'), 'it finished by itself instead of being killed:\n' + logs.stdout + logs.stderr)
  } finally { spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' }); spawnSync('docker', ['volume', 'rm', '-f', name], { stdio: 'ignore' }) }
})

test('two release zips in the folder stop the build with a clear message', { skip, timeout: 300_000 }, () => {
  const folder = path.join(work, 'two'); cpSync(path.join(root, 'docker'), folder, { recursive: true })
  for (const name of [`akrogon-${current}.zip`, 'akrogon-0.0.1.zip']) { cpSync(zip, path.join(folder, name)); writeFileSync(path.join(folder, name + '.sha256'), '') }
  const build = spawnSync('docker', ['build', '--target', 'unpack', ...(process.env.DOCKER_TEST_LOCAL ? ['--build-arg', 'UNPACK_IMAGE=alpine:3'] : []), '--no-cache', folder], { encoding: 'utf8' })
  assert.notEqual(build.status, 0)
  assert.match(build.stdout + build.stderr, /must hold exactly one akrogon-<version>\.zip, and it holds 2/)
})
