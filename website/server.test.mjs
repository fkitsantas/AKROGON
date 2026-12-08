// The website's server, with a real HTTP server and real files. Needs no release, database or network.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createRequire } from 'node:module'

const { handler } = createRequire(import.meta.url)('./server.cjs')
const work = mkdtempSync(path.join(tmpdir(), 'akrogon-website-'))
const releases = path.join(work, 'releases'), outside = path.join(work, 'outside')
const big = Buffer.alloc(3_000_000, 'z')
const feed = (version) => JSON.stringify({ signed: JSON.stringify({ version }), signature: 'x' })
const put = (rel, body) => { mkdirSync(path.dirname(path.join(releases, rel)), { recursive: true }); writeFileSync(path.join(releases, rel), body) }
let server, port

// http.request, not fetch: fetch tidies the address, and these tests need it exactly as written.
const get = (rawPath, method = 'GET', port_ = port) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port: port_, path: rawPath, method }, (res) => {
    const parts = []
    res.on('data', (part) => parts.push(part)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) })).on('error', reject)
  }).on('error', reject).end()
})
const listen = (releasesFolder) => new Promise((resolve) => { const s = http.createServer(handler(releasesFolder)); s.listen(0, '127.0.0.1', () => resolve(s)) })

before(async () => {
  mkdirSync(outside)
  writeFileSync(path.join(outside, 'secret.txt'), 'secret')
  put('latest/download/latest.json', feed('1.2.3'))
  put('download/preview/latest.json', feed('1.3.0'))
  put('download/v1.2.3/akrogon-1.2.3.zip', big)
  put('download/v1.2.3/akrogon-1.2.3.zip.sha256', 'abc  akrogon-1.2.3.zip\n')
  put('download/v1.2.3/akrogon-1.2.3-source.zip', 'source')
  put('download/v1.2.3/akrogon-1.2.3.zip.part', 'partial')
  put('download/incoming-1.4.0/akrogon-1.4.0.zip', 'unfinished')
  put('latest/download/latest.json.new', 'unfinished')
  symlinkSync(path.join(outside, 'secret.txt'), path.join(releases, 'download/v1.2.3/akrogon-1.2.3-source.zip.link'))
  writeFileSync(path.join(outside, 'akrogon-2.0.0.zip'), 'secret')
  symlinkSync(outside, path.join(releases, 'download/v2.0.0')) // a linked folder
  mkdirSync(path.join(releases, 'download/v3.0.0'))
  symlinkSync(path.join(outside, 'secret.txt'), path.join(releases, 'download/v3.0.0/akrogon-3.0.0.zip')) // a linked file
  mkdirSync(path.join(releases, 'download/v4.0.0/akrogon-4.0.0.zip'), { recursive: true }) // a folder with a file's name
  server = await listen(releases)
  port = server.address().port
})
after(() => { server.close(); rmSync(work, { recursive: true, force: true }) })

test('the signed feed is sent and never kept by a cache', async () => {
  for (const url of ['/releases/latest/download/latest.json', '/releases/download/preview/latest.json', '/releases/latest/download/latest.json?x=1']) {
    const r = await get(url)
    assert.equal(r.status, 200)
    assert.equal(r.headers['content-type'], 'application/json')
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.equal(r.headers['content-length'], String(r.body.length))
    assert.equal(r.headers['x-content-type-options'], 'nosniff')
  }
  assert.equal((await get('/releases/latest/download/latest.json')).body.toString(), feed('1.2.3'))
})

test('a zip is streamed whole, with its type, length and a cache that never expires', async () => {
  const r = await get('/releases/download/v1.2.3/akrogon-1.2.3.zip')
  assert.equal(r.status, 200)
  assert.equal(r.headers['content-type'], 'application/zip')
  assert.equal(r.headers['content-length'], String(big.length))
  assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.match(r.headers['content-disposition'], /^attachment; filename="akrogon-1\.2\.3\.zip"$/)
  assert.ok(r.body.equals(big))
  assert.equal((await get('/releases/download/v1.2.3/akrogon-1.2.3.zip.sha256')).headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal((await get('/releases/download/v1.2.3/akrogon-1.2.3-source.zip')).body.toString(), 'source')
})

test('HEAD has the headers of GET and no body', async () => {
  for (const url of ['/releases/latest/download/latest.json', '/releases/download/v1.2.3/akrogon-1.2.3.zip', '/']) {
    const [h, g] = [await get(url, 'HEAD'), await get(url)]
    assert.equal(h.status, 200)
    assert.equal(h.body.length, 0)
    for (const name of ['content-type', 'content-length', 'cache-control']) assert.equal(h.headers[name], g.headers[name])
  }
  const missing = await get('/releases/download/v9.9.9/akrogon-9.9.9.zip', 'HEAD')
  assert.equal(missing.status, 404)
  assert.equal(missing.body.length, 0)
})

test('only names in the strict pattern are served', async () => {
  const names = [
    '/releases', '/releases/', '/releases/download', '/releases/download/', '/releases/download/v1.2.3/', '/releases/latest/download/', '/releases/latest', '/robots.txt',
    '/releases/download/v1.2.3/akrogon-1.2.4.zip', // another version in the file name
    '/releases/download/v1.2.4/akrogon-1.2.4.zip', // not published
    '/releases/download/v1.2.3/akrogon-1.2.3.zip.part', '/releases/download/v1.2.3/akrogon-1.2.3.zip/', '/releases/download/v1.2.3/AKROGON-1.2.3.zip',
    '/releases/download/v1.2.3/akrogon-1.2.3-source.zip.link', '/releases/download/incoming-1.4.0/akrogon-1.4.0.zip', '/releases/latest/download/latest.json.new',
    '/releases/latest/download/latest.json/', '/releases/latest/download/LATEST.json', '/releases/download/v1.2.3/latest.json', '/releases/download/stable/latest.json',
    '/releases/download/v01234567.2.3/akrogon-01234567.2.3.zip', '/releases/download/v1.2/akrogon-1.2.zip', '/releases/download/v1.2.3.4/akrogon-1.2.3.4.zip',
    '/releases//download/v1.2.3/akrogon-1.2.3.zip', '//releases/download/v1.2.3/akrogon-1.2.3.zip',
  ]
  for (const name of names) assert.equal((await get(name)).status, 404, name)
})

test('no way out of the folder: traversal, encoded slashes, backslashes, null bytes', async () => {
  const names = [
    '/releases/download/v1.2.3/../v1.2.3/akrogon-1.2.3.zip', '/releases/download/v1.2.3/../../latest/download/latest.json', '/releases/../outside/secret.txt',
    '/releases/%2e%2e/outside/secret.txt', '/releases/download/v1.2.3/%2e%2e/v1.2.3/akrogon-1.2.3.zip', '/releases/download%2fv1.2.3/akrogon-1.2.3.zip',
    '/releases/download/v1.2.3%2fakrogon-1.2.3.zip', '/releases%2fdownload/v1.2.3/akrogon-1.2.3.zip', '/releases/download/v1.2.3/akrogon-1.2.3.zip%00', '/releases/download/v1.2.3/akrogon-1.2.3.zip%00.png',
    '/releases/download/v1.2.3/akrogon-1.2.3%2ezip', '/releases/download\\v1.2.3\\akrogon-1.2.3.zip', '/releases/download/v1.2.3/akrogon-1.2.3.zip%5c..%5c..', '/%2e%2e/%2e%2e/etc/passwd',
    '/releases/latest/download/latest.json%0d%0aSet-Cookie:%20a=b',
  ]
  for (const name of names) {
    const r = await get(name)
    assert.equal(r.status, 404, name)
    assert.ok(!r.body.includes('secret'), name)
  }
})

test('a link inside the folder is never followed', async () => {
  for (const name of ['/releases/download/v2.0.0/akrogon-2.0.0.zip', '/releases/download/v3.0.0/akrogon-3.0.0.zip', '/releases/download/v4.0.0/akrogon-4.0.0.zip']) {
    const r = await get(name)
    assert.equal(r.status, 404, name)
    assert.ok(!r.body.includes('secret'), name)
  }
})

test('a folder that is itself reached through a link (such as /tmp on a Mac) works', async () => {
  const link = path.join(work, 'releases-link')
  symlinkSync(releases, link)
  const s = await listen(link)
  try { assert.equal((await get('/releases/latest/download/latest.json', 'GET', s.address().port)).status, 200) } finally { s.close() }
})

test('other methods get 405', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
    const r = await get('/releases/latest/download/latest.json', method)
    assert.equal(r.status, 405)
    assert.equal(r.headers.allow, 'GET, HEAD')
  }
})

test('a missing file is a 404 that is not kept by a cache, and the answers carry no cookie', async () => {
  const r = await get('/releases/download/v9.9.9/akrogon-9.9.9.zip')
  assert.equal(r.status, 404)
  assert.equal(r.headers['cache-control'], 'no-store')
  for (const url of ['/', '/releases/latest/download/latest.json', '/releases/download/v1.2.3/akrogon-1.2.3.zip', '/nothing']) {
    const answer = await get(url)
    assert.equal(answer.headers['set-cookie'], undefined, url)
    assert.equal(answer.headers['x-powered-by'], undefined, url)
  }
})

test('the start page names the project, the software and the newest stable download', async () => {
  const r = await get('/')
  assert.equal(r.status, 200)
  const html = r.body.toString()
  assert.match(r.headers['content-type'], /^text\/html; charset=utf-8$/)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.match(r.headers['content-security-policy'], /default-src 'none'/)
  assert.match(html, /<html lang="en">/)
  assert.match(html, /<h1>Akrogoniaios Lithos<\/h1>/)
  assert.match(html, /Akrogon: The Digital Cornerstone of the Lodge/)
  assert.match(html, /newest stable version is 1\.2\.3/)
  assert.match(html, /href="\/releases\/download\/v1\.2\.3\/akrogon-1\.2\.3\.zip"/)
  assert.doesNotMatch(html, /1\.3\.0/) // the preview feed is not offered as a download
})

test('with nothing published the start page says so, and an unset or missing folder is only 404s', async () => {
  const empty = path.join(work, 'empty')
  mkdirSync(empty)
  for (const folder of [empty, undefined, path.join(work, 'does-not-exist')]) {
    const s = await listen(folder)
    try {
      const p = s.address().port
      const home = await get('/', 'GET', p)
      assert.equal(home.status, 200)
      assert.match(home.body.toString(), /No stable version has been published yet/)
      assert.doesNotMatch(home.body.toString(), /akrogon-.*\.zip/)
      assert.equal((await get('/releases/latest/download/latest.json', 'GET', p)).status, 404)
    } finally { s.close() }
  }
})

test('a feed that is broken, names a version without its zip, or names an unsafe version is not offered', async () => {
  const folder = path.join(work, 'odd')
  const cases = [
    ['not json', 'not json'],
    [JSON.stringify({ signed: 'not json' }), 'x'],
    [feed('5.0.0'), 'x'], // no zip for 5.0.0
    [feed('1.0.0"><script>alert(1)</script>'), 'x'],
    [JSON.stringify({ signed: JSON.stringify({ version: 7 }) }), 'x'],
  ]
  for (const [text] of cases) {
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(path.join(folder, 'latest/download'), { recursive: true })
    writeFileSync(path.join(folder, 'latest/download/latest.json'), text)
    const s = await listen(folder)
    try {
      const html = (await get('/', 'GET', s.address().port)).body.toString()
      assert.match(html, /No stable version has been published yet/, text)
      assert.doesNotMatch(html, /script/)
    } finally { s.close() }
  }
})
