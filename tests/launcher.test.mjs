// The launcher (app.js, app.cjs) and the private endpoints of the pilot code, against the built release.
// Needs a release in dist/ (npm run release). The database address is a dead one on purpose: nothing here reads the database.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import http from 'node:http'
import { statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { secret, startApp } from './support/app.mjs'

const database = { server: 'mariadb', url: 'mysql://none:none@127.0.0.1:1/none' }

// Stands in for another customer on a shared server who happens to own the port.
async function redirectWithNeighbour(launcher) {
  const seen = []
  const neighbour = http.createServer((req, res) => { seen.push(req.headers.cookie); res.end() })
  await new Promise((resolve) => neighbour.listen(0, '127.0.0.1', resolve))
  let app
  try {
    app = await startApp({ database, launcher, port: neighbour.address().port })
    const response = await app.act(4, { cookie: 'session=private' })
    assert.match(response.headers['x-action-redirect'], /^\/pilot\?redirected=1/)
    return seen
  } finally { await app?.stop(); neighbour.close() }
}

test('without the launcher, an action redirect sends the cookie to a local port', async () => {
  assert.match((await redirectWithNeighbour(false)).join(), /session=private/)
})
test('with the launcher, the cookie stays in the process and the redirect still works', async () => {
  assert.deepEqual(await redirectWithNeighbour(true), [])
})

test('private endpoints refuse strangers, and the config file becomes private', async () => {
  const app = await startApp({ database })
  try {
    for (const [method, url] of [['GET', '/api/pilot/report'], ['GET', '/api/pilot/stream'], ['POST', '/api/pilot/after'], ['POST', '/api/internal/tick']]) {
      assert.equal((await app.request(method, url)).status, 403, url)
    }
    assert.doesNotMatch((await app.request('GET', '/pilot')).text, /nextInternalOrigin/)
    const anonymous = await app.act(5, { 'x-akrogon-pilot': 'wrong' })
    assert.ok(anonymous.status >= 400)
    assert.equal(statSync(path.join(app.home, 'shared/config.json')).mode & 0o777, 0o600)
    assert.equal(statSync(path.join(app.home, 'shared')).mode & 0o777, 0o700)
  } finally { await app.stop() }
})

test('a pilot cookie stops working when it expires or is altered', async () => {
  const app = await startApp({ database })
  const cookie = (expires, signedFor = expires) =>
    `akrogon_pilot=${expires}.${createHmac('sha256', secret).update(`pilot-session:${signedFor}`).digest('hex')}`
  const status = async (value) => (await app.request('GET', '/api/pilot/report', { cookie: value })).status
  try {
    const later = Date.now() + 60_000, earlier = Date.now() - 1000
    assert.equal(await status(cookie(later)), 200)
    assert.equal(await status(cookie(earlier)), 403)
    assert.equal(await status(cookie(later, earlier)), 403)
  } finally { await app.stop() }
})

test('example, weak or repeated secrets are refused, and the config file is still made private', async () => {
  for (const settings of [{ pilotSecret: '' }, { pilotSecret: 'REPLACE with 32 or more random characters' }, { tickSecret: secret }]) {
    const app = await startApp({ database, settings, ready: 500 }) // every request now fails, the health check included
    try {
      const response = await app.request('GET', '/api/pilot/report', { 'x-akrogon-pilot': settings.pilotSecret || secret })
      assert.equal(response.status, 500)
      assert.equal(statSync(path.join(app.home, 'shared/config.json')).mode & 0o777, 0o600)
    } finally { await app.stop() }
  }
})

test('a deploy slot runs with its configuration outside the slot', async () => {
  const app = await startApp({ database, slot: true })
  try {
    const report = await app.report()
    assert.equal(report.files.sharedWritable, true)
    assert.equal(report.process.nextInternalOrigin, 'http://127.0.0.1:1')
    assert.equal(statSync(app.shared).mode & 0o777, 0o700)
    assert.equal(statSync(path.join(app.shared, 'config.json')).mode & 0o777, 0o600)
  } finally { await app.stop() }
})
