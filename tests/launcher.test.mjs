import assert from 'node:assert/strict'
import http from 'node:http'
import { statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { startApp } from './support/app.mjs'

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
  } finally { await app.stop() }
})
