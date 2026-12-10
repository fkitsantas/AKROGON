// Needs a release in dist/ (npm run release). It starts the built app with no config.json; no database server is used.
// Step 8, part A: a copy with no settings at all starts in setup mode (docs/deployment-strategy.md, "Installation"). No database is needed here.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser } from './support/sign-in.mjs'
import { tmpFolder } from './support/tmp.mjs'

const codeOf = (app) => readFileSync(path.join(app.shared, 'setup-code.txt'), 'utf8')
const withShared = (files) => (home) => {
  mkdirSync(path.join(home, 'shared'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(home, 'shared', name), text)
}

test('setup mode answers only /setup, the health check and static files, and keeps no secret in the open', async () => {
  const app = await startApp({ bare: true })
  try {
    assert.equal((await app.request('GET', '/api/health')).status, 200)
    const first = await app.request('GET', '/')
    assert.equal(first.status, 200)
    assert.match(first.text, /href="\/setup"/)
    // The page names the stylesheet, and a copy with no settings serves it (/_next/static/ is open in setup mode).
    const sheet = first.text.match(/href="(\/_next\/static\/[^"]+\.css)"/)?.[1]
    assert.ok(sheet, 'the start page links the stylesheet')
    const served = await app.request('GET', sheet)
    assert.equal(served.status, 200)
    assert.match(served.headers['content-type'], /text\/css/)
    assert.doesNotMatch(first.text, /\sstyle=|<style/)
    for (const [method, url] of [['GET', '/pilot'], ['GET', '/sign-in'], ['GET', '/maintenance'], ['GET', '/backups'], ['GET', '/settings'], ['GET', '/updates'], ['GET', '/audit'], ['POST', '/api/internal/tick'], ['GET', '/api/pilot/report'], ['GET', '/setupx'], ['GET', '/_next/image']]) {
      assert.equal((await app.request(method, url)).status, 404, `${method} ${url}`)
    }
    // No address check and no keys here: any Host is answered, and nothing but the code is written.
    const page = await app.request('GET', '/setup', { host: 'anything.example' })
    assert.equal(page.status, 200)
    assert.match(page.text, /Setup code/)
    assert.deepEqual(page.text.match(/<title>[^<]*<\/title>/g), ['<title>Enter the setup code - Set up Akrogon</title>'], 'one title, the screen\'s own')
    assert.deepEqual(readdirSync(app.shared).filter((f) => f !== 'config.example.json').sort(), ['setup-code.txt'])
    const code = codeOf(app)
    assert.match(code, /^[0-9a-f]{32}\n$/)
    assert.equal(statSync(path.join(app.shared, 'setup-code.txt')).mode & 0o777, 0o600)
    assert.ok(!page.text.includes(code.trim()) && !app.log().includes(code.trim()), 'the code is never shown or logged')
    assert.equal((await app.request('GET', '/setup')).text.includes(code.trim()), false)
    assert.equal(codeOf(app), code, 'a second request keeps the same code')
  } finally { await app.stop() }
})

// Two Passenger processes can save at the same moment, and a check inside one process cannot see the other: only the file system decides.
test('the first config.json is never replaced: of many processes at once, one writes it, the others are told it exists, and it is whole', async () => {
  const shared = tmpFolder('akrogon-first-')
  try {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname, new URL('support/first-config-worker.mjs', import.meta.url).pathname]
    const start = String(Date.now() + 2500)
    const runs = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise((resolve) => {
      const child = spawn(process.execPath, flags, { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, START: start, WHO: String(i) } })
      let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d)); child.on('exit', (code) => resolve({ code, out }))
    })))
    assert.deepEqual(runs.map((r) => r.code), Array(8).fill(0), runs.map((r) => r.out).join())
    const answers = runs.map((r) => JSON.parse(r.out.match(/^RESULT (.*)$/m)[1]))
    const winners = answers.filter((a) => a.answer === 'written')
    assert.equal(winners.length, 1, 'exactly one process writes the file')
    assert.equal(answers.filter((a) => a.answer === 'exists').length, 7)
    assert.equal(JSON.parse(readFileSync(path.join(shared, 'config.json'), 'utf8')).who, winners[0].who, "the file is the winner's, whole")
    assert.deepEqual(readdirSync(shared), ['config.json'], 'no temporary copy is left')
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

// A later change reads, changes and renames: without a lock two processes at once lose one of the changes.
test('later changes to config.json are all kept when several processes write at once, and no lock or temporary copy is left', async () => {
  const shared = tmpFolder('akrogon-change-')
  try {
    writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ keep: 'me', padding: 'x'.repeat(50_000) }))
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname, new URL('support/change-config-worker.mjs', import.meta.url).pathname]
    const runs = await Promise.all(Array.from({ length: 4 }, (_, i) => new Promise((resolve) => {
      const child = spawn(process.execPath, flags, { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, WHO: `w${i}`, COUNT: '10' } })
      let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d)); child.on('exit', (code) => resolve({ code, out }))
    })))
    assert.deepEqual(runs.map((r) => r.code), Array(4).fill(0), runs.map((r) => r.out).join())
    const config = JSON.parse(readFileSync(path.join(shared, 'config.json'), 'utf8'))
    assert.equal(config.keep, 'me')
    assert.equal(Object.keys(config).filter((k) => /^w\d-\d+$/.test(k)).length, 40, 'every change landed')
    assert.deepEqual(readdirSync(shared), ['config.json'])
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

test('a stale config.json lock is broken, a fresh one is waited for and never removed, and the writer leaves none behind', async () => {
  const shared = tmpFolder('akrogon-lock-')
  const lock = path.join(shared, 'config.json.lock')
  const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname, new URL('support/change-config-once.mjs', import.meta.url).pathname]
  const once = () => new Promise((resolve) => {
    const child = spawn(process.execPath, flags, { env: { PATH: process.env.PATH, AKROGON_SHARED: shared } })
    let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d)); child.on('exit', () => resolve(out))
  })
  try {
    writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ keep: 'me' }))
    writeFileSync(lock, 'dead-process')
    const old = new Date(Date.now() - 120_000)
    utimesSync(lock, old, old)
    assert.match(await once(), /RESULT ok/, 'a lock left by a process that died is taken over')
    assert.deepEqual(readdirSync(shared).sort(), ['config.json'])
    assert.deepEqual(JSON.parse(readFileSync(path.join(shared, 'config.json'), 'utf8')), { keep: 'me', once: true })

    writeFileSync(lock, 'live-holder') // fresh: its holder is working
    const waiting = once()
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal(readFileSync(lock, 'utf8'), 'live-holder', 'a fresh lock is not broken')
    assert.equal(JSON.parse(readFileSync(path.join(shared, 'config.json'), 'utf8')).once, true)
    rmSync(lock)
    assert.match(await waiting, /RESULT ok/, 'the writer went on when the holder let go')
    assert.deepEqual(readdirSync(shared).sort(), ['config.json'])
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

test('many first requests at once make one code', async () => {
  const app = await startApp({ bare: true })
  try {
    const answers = await Promise.all(Array.from({ length: 12 }, () => app.request('GET', '/setup')))
    assert.deepEqual(answers.map((a) => a.status), Array(12).fill(200))
    assert.match(codeOf(app), /^[0-9a-f]{32}\n$/)
    assert.deepEqual(readdirSync(app.shared).filter((f) => f.startsWith('setup-code')), ['setup-code.txt'], 'no half-written copy is left')
  } finally { await app.stop() }
})

test('the code is checked, and the cookie it gives is private to /setup', async () => {
  const app = await startApp({ bare: true })
  try {
    const b = browser(app)
    await b.get('/setup')
    const code = codeOf(app).trim()
    for (const wrong of ['', 'nope', '0'.repeat(32), code.slice(0, 31), code + '0']) {
      const answer = await b.submit('/setup', 'Setup code', { code: wrong })
      assert.equal(answer.headers['set-cookie'], undefined, `wrong code ${JSON.stringify(wrong)}`)
    }
    assert.equal(b.cookie('akrogon_setup'), undefined)
    // Upper case and spaces are how a person may copy it.
    const answer = await b.submit('/setup', 'Setup code', { code: code.toUpperCase().replace(/(.{4})/g, '$1 ') })
    const cookie = [].concat(answer.headers['set-cookie']).find((c) => c.startsWith('akrogon_setup='))
    assert.ok(cookie, 'a right code gives the cookie')
    assert.match(cookie, /^akrogon_setup=\d+\.[0-9a-f]{64};/)
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=strict', 'Path=/setup']) assert.match(cookie, new RegExp(attribute, 'i'))
    assert.ok(!cookie.includes(code), 'the cookie does not hold the code')
    assert.ok(!app.log().includes(code))
    // The page now moves on from the code screen.
    assert.doesNotMatch((await b.get('/setup')).text, /Setup code/)
    // A cookie with a changed signature or time means nothing.
    const [expires, signature] = b.cookie('akrogon_setup').split('.')
    for (const forged of [`${expires}.${'0'.repeat(64)}`, `${Number(expires) + 1}.${signature}`, `1.${signature}`, signature, '']) {
      b.set('akrogon_setup', forged)
      assert.match((await b.get('/setup')).text, /Setup code/, forged)
    }
  } finally { await app.stop() }
})

test('damaged settings, or keys without settings, are not setup mode: a 500 as before', async () => {
  for (const [name, files] of [['damaged config', { 'config.json': '{ not json' }], ['keys without config', { 'keys.json': '{}' }]]) {
    const app = await startApp({ bare: true, ready: 500, prepare: withShared(files) })
    try {
      for (const url of ['/setup', '/api/health', '/pilot']) assert.equal((await app.request('GET', url)).status, 500, `${name} ${url}`)
      assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false, `${name}: no code is made`)
    } finally { await app.stop() }
  }
})

// Setup mode needs proof of a new installation: a shared folder that holds only what a fresh release ships, the setup code and its temporary
// copies, and dot files. The launcher makes an empty shared folder when it is missing, which must stay a 500 so that it goes back from an update that lost it.
test('setup mode needs a fresh shared folder: anything else, or none, is a 500', async () => {
  const stale = ['backup-1.zip', 'maintenance.json', 'update.json', 'recover', 'recover-code', 'setup-done', 'unknown.txt']
  for (const name of stale) {
    const app = await startApp({ bare: true, ready: 500, prepare: withShared({ 'config.example.json': '{}', [name]: 'x' }) })
    try {
      for (const url of ['/setup', '/api/health']) assert.notEqual((await app.request('GET', url)).status, 200, `${name} ${url}`)
      assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false, `${name}: no code is made`)
    } finally { await app.stop() }
  }
  // The folder is missing: the launcher makes it empty, and an empty folder is not proof of a new copy. Also in a deploy slot, which never starts in setup mode.
  for (const options of [{}, { slot: true }]) {
    const app = await startApp({ bare: true, ready: 500, prepare: (home) => rmSync(path.join(home, 'shared'), { recursive: true, force: true }), ...options })
    try {
      assert.equal((await app.request('GET', '/api/health')).status, 500, JSON.stringify(options))
      assert.equal((await app.request('GET', '/setup')).status, 500)
    } finally { await app.stop() }
  }
})

test('dot files left by a hosting panel or macOS, and a copy of the code that a killed process left, do not stop a new installation', async () => {
  const app = await startApp({ bare: true, prepare: withShared({ 'config.example.json': '{}', '.DS_Store': 'x', '.htaccess': 'x', '.well-known': '', 'setup-code.txt.123.0a1b2c3d': 'x' }) })
  try {
    assert.equal((await app.request('GET', '/api/health')).status, 200)
    assert.equal((await app.request('GET', '/setup')).status, 200)
  } finally { await app.stop() }
})

// The owner pasted text that was not a code and waited for the answer: a code that cannot be one is told so, and a code with text around it is taken.
test('the code screen says when the text is not a whole code, never echoes it, and finds one code among other text', async () => {
  const app = await startApp({ bare: true })
  try {
    await app.request('GET', '/setup')
    const code = codeOf(app).trim()
    const wrongButWhole = code.replace(/^./, code[0] === '0' ? '1' : '0')
    const answer = async (text) => { const b = browser(app); await b.get('/setup'); const r = await b.submit('/setup', 'Setup code', { code: text }); return { r, signedIn: !!b.cookie('akrogon_setup') } }
    for (const bad of ['', 'nope', code.slice(0, 31), code + '0', `${code} ${code}`, `${code}\n${wrongButWhole}`, 'p'.repeat(40) + code.slice(0, 20), 'x'.repeat(600)]) {
      const { r, signedIn } = await answer(bad)
      assert.equal(signedIn, false, JSON.stringify(bad))
      assert.match(r.text, /not a whole setup code/, JSON.stringify(bad.slice(0, 40)))
      assert.match(r.text, /32 characters/)
      assert.ok(!r.text.includes(bad.slice(0, 12)) || bad.length < 6, 'what was entered is not repeated')
    }
    const wrong = await answer(wrongButWhole)
    assert.equal(wrong.signedIn, false)
    assert.match(wrong.r.text, /That code is not right/, 'a well-formed but wrong code gets the old message')
    assert.doesNotMatch(wrong.r.text, /not a whole/)
    for (const good of [code, code.toUpperCase().replace(/(.{4})/g, '$1-'), `setup-code.txt: ${code}\n`, `Code: ${code}.`, `${code.slice(0, 16)} ${code.slice(16)}`]) assert.equal((await answer(good)).signedIn, true, JSON.stringify(good))
    assert.ok(!app.log().includes(code))
  } finally { await app.stop() }
})

test('the waiting text adds "the website may have been asleep" only after a few seconds, once, and the timer can be cleared', () => {
  const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname, new URL('support/slow-worker.mjs', import.meta.url).pathname]
  const done = spawnSync(process.execPath, flags, { env: { PATH: process.env.PATH }, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1]), { after3Seconds: true, saysAsleepAndAMinute: true, notAtOnce: true, firesAfterItsTime: true, firesOnce: true, neverAfterCancel: true })
  // Both forms use it, in the status text that a screen reader reads (role="status"), and nothing else decides when it shows.
  for (const file of ['app/setup/forms.tsx', 'app/sign-in/forms.tsx']) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
    assert.match(text, /useSlow\(/, file); assert.match(text, /\{slow && ASLEEP\}/, file); assert.match(text, /role="status"/, file)
  }
})

test('an old half-written copy of the code is swept when the code is made', async () => {
  const old = 'setup-code.txt.1.0a1b2c3d'
  const prepare = (home) => { withShared({ 'config.example.json': '{}', [old]: 'x' })(home); const t = new Date(Date.now() - 120_000); utimesSync(path.join(home, 'shared', old), t, t) }
  const app = await startApp({ bare: true, prepare })
  try {
    assert.equal((await app.request('GET', '/setup')).status, 200)
    assert.deepEqual(readdirSync(app.shared).filter((f) => f.startsWith('setup-code')), ['setup-code.txt'])
  } finally { await app.stop() }
})

// A file saved halfway in File Manager: a running process keeps the last good copy and says so once; a new process has none and fails.
test('config.json that becomes unreadable is ignored by a running process, but not by a new one', async () => {
  const database = { server: 'mariadb', url: 'mysql://x:y@127.0.0.1:1/z' }
  const app = await startApp({ database })
  let base
  try {
    assert.equal((await app.request('GET', '/api/health')).status, 200)
    const file = path.join(app.shared, 'config.json')
    const good = readFileSync(file, 'utf8')
    writeFileSync(file, '{ "pilotSecret": ')
    assert.equal((await app.request('GET', '/api/health')).status, 200, 'the last good copy is still served')
    await app.request('GET', '/api/health')
    assert.equal(app.log().split('The last good copy is still in use').length - 1, 1, 'said once per changed file')
    assert.ok(!app.log().includes('pilotSecret'), 'no setting is in the message')
    writeFileSync(file, good)
    assert.equal((await app.request('GET', '/api/health')).status, 200, 'a good file is read again')
    rmSync(file) // some ways of replacing a file remove it for a moment
    assert.equal((await app.request('GET', '/api/health')).status, 200, 'the cached copy is kept while the file is missing')
    writeFileSync(file, good)
    writeFileSync(file, '{ "pilotSecret": ')
    base = app.base
  } finally { await app.stop({ keep: true }) }
  const again = await startApp({ base, bare: true, ready: 500 })
  try { assert.equal((await again.request('GET', '/api/health')).status, 500) } finally { await again.stop() }
})


// localhost, a number and a port are what a host that does not pass on the website's address shows. They are taken only for a visitor on this computer.
test('the address step refuses localhost, a number or a port behind a proxy, and accepts them for a visitor on this computer', async () => {
  const app = await startApp({ bare: true })
  try {
    const b = browser(app)
    await b.get('/setup')
    await b.submit('/setup', 'Setup code', { code: codeOf(app).trim() })
    const via = { 'x-forwarded-for': '203.0.113.5' }
    const cases = [
      ['localhost:8080', via, false], ['localhost', via, false], ['203.0.113.7', via, false], ['lodge.test:8443', via, false],
      ['localhost:8080', { 'x-real-ip': '198.51.100.2' }, false], ['localhost', { forwarded: 'for=203.0.113.5' }, false],
      ['lodge.test', via, true], ['lodge.test', {}, true],
      ['localhost:8080', {}, true], ['127.0.0.1:8080', { 'x-forwarded-for': '127.0.0.1' }, true], ['localhost:8080', { 'x-forwarded-for': '::1' }, true],
    ]
    for (const [host, extra, accepted] of cases) {
      const page = await b.get('/setup?step=address', { host, ...extra })
      assert.equal(page.status, 200)
      const text = page.text.replaceAll('<!-- -->', '')
      if (accepted) assert.match(text, new RegExp(`Yes, that is the address`), `${host} ${JSON.stringify(extra)}`)
      else { assert.match(text, /cannot be sure/, `${host} ${JSON.stringify(extra)}`); assert.doesNotMatch(text, /Yes, that is the address/) }
    }
  } finally { await app.stop() }
})

// The things that must keep working are tried against a copy with no settings here, and against one with settings in the other test files
// (launcher, health, updates, tick, deploy, pilot check).
test('a copy with no settings: the health check answers with and without the launcher, in a deploy slot, and the pilot check says what to do', async () => {
  for (const [name, options] of [['launcher', {}], ['no launcher', { launcher: false }]]) {
    const app = await startApp({ bare: true, ...options })
    try {
      const health = await app.request('GET', '/api/health')
      assert.equal(health.status, 200, name)
      assert.equal(JSON.parse(health.text).ok, true)
      assert.equal((await app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': 'b'.repeat(64) })).status, 404, `${name}: the tick has nothing to do yet`)
      assert.equal((await app.request('GET', '/setup')).status, 200, name)
      if (name !== 'launcher') continue
      const relay = http.createServer((req, res) => {
        const upstream = http.request({ socketPath: path.join(app.base, 's'), method: req.method, path: req.url, headers: { ...req.headers, host: 'lodge.test' } }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res) })
        upstream.on('error', () => res.destroy()); req.pipe(upstream)
      })
      await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve))
      try {
        const run = await new Promise((resolve) => {
          const child = spawn(process.execPath, [path.join(import.meta.dirname, '../scripts/pilot-check.mjs'), `http://127.0.0.1:${relay.address().port}`], { env: { ...process.env, PILOT_SECRET: 'a'.repeat(64) } })
          let stdout = ''
          child.stdout.on('data', (c) => { stdout += c })
          child.on('close', (status) => resolve({ status, stdout }))
        })
        assert.equal(run.status, 1)
        assert.match(run.stdout, /PASS  starts/)
        assert.match(run.stdout, /FAIL  setup is finished  this copy has no settings yet/)
      } finally { relay.close() }
    } finally { await app.stop() }
  }
})
