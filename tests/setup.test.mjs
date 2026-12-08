// Step 8, part A: a copy with no settings at all starts in setup mode (docs/deployment-strategy.md, "Installation"). No database is needed here.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser } from './support/sign-in.mjs'

const codeOf = (app) => readFileSync(path.join(app.shared, 'setup-code.txt'), 'utf8')
const withShared = (files) => (home) => {
  mkdirSync(path.join(home, 'shared'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(home, 'shared', name), text)
}

test('setup mode answers only /setup, the health check and static files, and keeps no secret in the open', async () => {
  const app = await startApp({ bare: true })
  try {
    assert.equal((await app.request('GET', '/api/health')).status, 200)
    for (const [method, url] of [['GET', '/'], ['GET', '/pilot'], ['GET', '/sign-in'], ['GET', '/maintenance'], ['GET', '/backups'], ['GET', '/settings'], ['GET', '/updates'], ['GET', '/audit'], ['POST', '/api/internal/tick'], ['GET', '/api/pilot/report'], ['GET', '/setupx'], ['GET', '/_next/image']]) {
      assert.equal((await app.request(method, url)).status, 404, `${method} ${url}`)
    }
    // No address check and no keys here: any Host is answered, and nothing but the code is written.
    const page = await app.request('GET', '/setup', { host: 'anything.example' })
    assert.equal(page.status, 200)
    assert.match(page.text, /Setup code/)
    assert.deepEqual(readdirSync(app.shared).filter((f) => f !== 'config.example.json').sort(), ['setup-code.txt'])
    const code = codeOf(app)
    assert.match(code, /^[0-9a-f]{32}\n$/)
    assert.equal(statSync(path.join(app.shared, 'setup-code.txt')).mode & 0o777, 0o600)
    assert.ok(!page.text.includes(code.trim()) && !app.log().includes(code.trim()), 'the code is never shown or logged')
    assert.equal((await app.request('GET', '/setup')).text.includes(code.trim()), false)
    assert.equal(codeOf(app), code, 'a second request keeps the same code')
  } finally { await app.stop() }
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

test('maintenance.json is still obeyed in setup mode, and /maintenance is not open', async () => {
  const marker = JSON.stringify({ id: 'x', state: 'failed', from: null, to: '1.0.0', backup: null, applied: [], migration: null, completed: [], failure: 'X', startedAt: '', heartbeat: '' })
  const app = await startApp({ bare: true, prepare: withShared({ 'maintenance.json': marker }) })
  try {
    assert.equal((await app.request('GET', '/setup')).status, 503)
    assert.equal((await app.request('GET', '/maintenance')).status, 404)
    assert.equal((await app.request('GET', '/api/health')).status, 200)
  } finally { await app.stop() }
})

// The things that must keep working are tried against a copy with no settings here, and against one with settings in the other test files
// (launcher, health, updates, tick, deploy, pilot check).
test('a copy with no settings: the health check answers with and without the launcher, in a deploy slot, and the pilot check says what to do', async () => {
  for (const [name, options] of [['launcher', {}], ['no launcher', { launcher: false }], ['deploy slot', { slot: true }]]) {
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
