// Refusing unknown web addresses (src/proxy.ts), against the built release. Needs a release in dist/.
import assert from 'node:assert/strict'
import net from 'node:net'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { secret, startApp } from './support/app.mjs'

const database = { server: 'mariadb', url: 'mysql://none:none@127.0.0.1:1/none' }
const marker = 'zz-marker.example'
let app
before(async () => { app = await startApp({ database, settings: { hosts: ['lodge.test', 'www.lodge.test', 'lodge.test:8080'] } }) })
after(() => app.stop())

const refused = (r) => { assert.equal(r.status, 400); assert.equal(r.text, 'Unknown web address.\n') }
const noTrace = (r) => assert.doesNotMatch(JSON.stringify(r), new RegExp(marker, 'i'))
const raw = (text) => new Promise((resolve, reject) => {
  const socket = net.connect(path.join(app.base, 's'), () => socket.end(text))
  let answer = ''; socket.setEncoding('utf8').on('data', (d) => (answer += d)).on('end', () => resolve(answer)).on('error', reject)
})

test('a page, a route handler, a Server Action and a static file are refused for an unknown address, and work for a known one', async () => {
  const auth = { 'x-akrogon-pilot': secret }
  const unknown = { host: marker, ...auth }
  for (const url of ['/pilot', '/updates', '/', '/api/health', '/api/pilot/report', '/_next/static/x.js', '/nothing', '/pilot/']) {
    const r = await app.request('GET', url, unknown)
    if (r.status !== 308) refused(r) // a trailing slash is redirected before anything else runs, to a path only
    noTrace(r)
  }
  const action = await app.act(4, { host: marker, origin: `http://${marker}` })
  refused(action); noTrace(action)
  assert.match((await app.act(4)).headers['x-action-redirect'], /^\/pilot/)
  assert.equal((await app.request('GET', '/pilot', auth)).status, 200)
  assert.equal((await app.request('GET', '/api/health')).status, 200)
  assert.equal((await app.request('GET', '/_next/static/x.js')).status, 404) // allowed through: there is no such file
})

test('which spellings of the address count', async () => {
  const cases = [
    ['Lodge.TEST', 200], ['lodge.test.', 200], ['LODGE.TEST.:8080', 200], ['www.lodge.test', 200],
    ['lodge.test:8080', 200], ['lodge.test:443', 400], ['lodge.test:80', 400], ['www.lodge.test:8080', 400],
    ['lodge.test..', 400], ['.lodge.test', 400], ['lodge.test, ' + marker, 400], [marker + ', lodge.test', 400], ['lodge.test ' + marker, 400],
    ['lodge.test@' + marker, 400], ['', 400], ['localhost', 400], ['127.0.0.1', 400], ['sub.lodge.test', 400], ['lodge.test.' + marker, 400],
  ]
  for (const [host, status] of cases) {
    const r = await app.request('GET', '/api/health', { host })
    assert.equal(r.status, status, JSON.stringify(host)); noTrace(r)
  }
})

test('X-Forwarded-Host must be known too, when it is there', async () => {
  for (const [forwarded, status] of [['lodge.test', 200], ['WWW.lodge.test.', 200], [marker, 400], ['', 400], ['lodge.test, www.lodge.test', 400], [`lodge.test, ${marker}`, 400]]) {
    const r = await app.request('GET', '/api/health', { 'x-forwarded-host': forwarded })
    assert.equal(r.status, status, JSON.stringify(forwarded)); noTrace(r)
  }
  const both = await app.request('GET', '/pilot/', { host: marker, 'x-forwarded-host': marker, 'x-forwarded-proto': 'https, https' })
  noTrace(both)
})

test('a missing or repeated Host is refused with a 4xx, never a crash', async () => {
  const none = await raw('GET /api/health HTTP/1.0\r\n\r\n')
  assert.match(none, /^HTTP\/1\.1 400 /); assert.match(none, /Unknown web address/)
  // Node keeps only the first of two Host headers, so the proxy never sees the second.
  const first = await raw(`GET /api/health HTTP/1.1\r\nHost: ${marker}\r\nHost: lodge.test\r\nConnection: close\r\n\r\n`)
  assert.match(first, /^HTTP\/1\.1 400 /); assert.doesNotMatch(first, new RegExp(marker))
  assert.match(await raw(`GET /api/health HTTP/1.1\r\nHost: lodge.test\r\nHost: ${marker}\r\nConnection: close\r\n\r\n`), /^HTTP\/1\.1 200 /)
})

test('a refusal carries nothing but a fixed text', async () => {
  const r = await app.request('GET', '/api/health', { host: marker, cookie: 'session=private' })
  refused(r)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.equal(r.headers.location, undefined)
  assert.equal(r.headers['set-cookie'], undefined)
})

for (const [name, hosts] of [
  ['missing', undefined], ['empty', []], ['not a list', 'lodge.test'], ['with a scheme', ['https://lodge.test']], ['with a path', ['lodge.test/x']],
  ['in capitals', ['Lodge.test']], ['with a trailing dot', ['lodge.test.']], ['twice', ['lodge.test', 'lodge.test']], ['not text', [1]], ['with a wildcard', ['*.lodge.test']], ['with a space', ['lodge.test ']],
  ['too long', Array.from({ length: 21 }, (_, i) => `h${i}.test`)],
]) test(`a list of web addresses that is ${name} fails every request with a 5xx`, async () => {
  const bad = await startApp({ database, ready: 500, settings: { hosts } })
  try {
    for (const url of ['/api/health', '/pilot', '/_next/static/x.js']) assert.equal((await bad.request('GET', url)).status, 500, url)
  } finally { await bad.stop() }
})
