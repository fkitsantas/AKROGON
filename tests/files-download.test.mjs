// What a download of a file is sent with (issue 125, docs/research/plan-members-and-files.md, section 9). Runs the source as it is.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { downloadHeaders, headerName, NOT_FOUND, parseRange, plan } from '../src/modules/files/download.ts'

test('a download is an attachment that no browser or cache keeps, with no script and nothing sniffed', () => {
  const h = downloadHeaders('Minutes (2026).pdf', 1234)
  assert.deepEqual(h, {
    'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Minutes (2026).pdf"', 'content-length': '1234', 'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store, max-age=0', vary: 'cookie', 'content-security-policy': "sandbox; default-src 'none'", 'x-frame-options': 'DENY',
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
    'accept-ranges': 'bytes',
  })
  assert.doesNotMatch(h['content-disposition'], /inline|filename\*/)
})

test('the name in the header is ASCII from a short list, ends .pdf and cannot carry a line break, a quote, a path or an RTL mark', () => {
  assert.equal(headerName('a"b\r\nSet-Cookie: x=1.pdf'), 'abSet-Cookie x1.pdf')
  for (const bad of ['../../etc/passwd', 'C:\\dir\\x.pdf', 'na\u202Eme\u00e9.pdf', '\u202E', '', '   .pdf', 'x'.repeat(300)]) {
    const name = headerName(bad)
    assert.match(name, /^[A-Za-z0-9 ._()-]{1,100}$/, bad)
    assert.match(name, /\.pdf$/)
  }
  assert.equal(headerName('../../etc/passwd'), 'passwd.pdf')
  assert.equal(headerName(''), 'file.pdf')
  assert.equal(headerName('x'.repeat(300)).length, 100)
})

test('every failure is the same 404 with the same body and headers', async () => {
  const a = NOT_FOUND(), b = NOT_FOUND()
  assert.equal(a.status, 404)
  assert.equal(await a.text(), 'Not found.\n')
  assert.deepEqual([...a.headers], [...b.headers])
  assert.match(a.headers.get('cache-control'), /no-store/)
})

test('the type and the extension come from the kind', () => {
  for (const [kind, type, ext] of [['pdf', 'application/pdf', 'pdf'], ['epub', 'application/epub+zip', 'epub'], ['mobi', 'application/x-mobipocket-ebook', 'mobi'], ['jpeg', 'image/jpeg', 'jpg'], ['png', 'image/png', 'png'], ['webp', 'image/webp', 'webp'], ['heic', 'image/heic', 'heic']]) {
    const h = downloadHeaders('Photo 1.' + ext, 10, kind, 'ab')
    assert.equal(h['content-type'], type)
    assert.equal(h['content-disposition'], `attachment; filename="Photo 1.${ext}"`)
    assert.equal(h.etag, '"ab"')
  }
})

test('a single byte range is parsed; several ranges and other units get the whole file; anything else is invalid', () => {
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 })
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 })
  assert.deepEqual(parseRange('bytes=990-5000', 1000), { start: 990, end: 999 })
  assert.equal(parseRange(null, 1000), null)
  assert.equal(parseRange('items=0-1', 1000), null)
  assert.equal(parseRange('bytes=0-1,5-9', 1000), null)
  for (const bad of ['bytes=1000-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'bytes=abc', 'bytes=1-2-3', 'bytes=99999999999999999999-']) assert.equal(parseRange(bad, 1000), 'invalid', bad)
  assert.equal(parseRange('bytes=0-0', 0), 'invalid')
})

test('plan: 200 with the ETag and Accept-Ranges, 206 with Content-Range, 416 with the size, and If-Range decides', () => {
  const file = { name: 'x.pdf', size: 1000, sha256: 'ab'.repeat(32), kind: 'pdf' }, tag = `"${file.sha256}"`
  const ask = (h) => plan(file, new Headers(h))
  const full = ask({})
  assert.equal(full.status, 200); assert.equal(full.range, null)
  assert.equal(full.headers['content-length'], '1000'); assert.equal(full.headers.etag, tag); assert.equal(full.headers['accept-ranges'], 'bytes')
  const part = ask({ range: 'bytes=10-19' })
  assert.equal(part.status, 206); assert.deepEqual(part.range, { start: 10, end: 19 })
  assert.equal(part.headers['content-range'], 'bytes 10-19/1000'); assert.equal(part.headers['content-length'], '10')
  assert.equal(ask({ range: 'bytes=10-19', 'if-range': tag }).status, 206)
  assert.equal(ask({ range: 'bytes=10-19', 'if-range': '"other"' }).status, 200)
  assert.equal(ask({ range: 'bytes=10-19', 'if-range': 'Wed, 21 Oct 2026 07:28:00 GMT' }).status, 200)
  assert.equal(ask({ range: 'bytes=0-1,5-9' }).status, 200)
  const bad = ask({ range: 'bytes=1000-' })
  assert.equal(bad.status, 416); assert.equal(bad.headers['content-range'], 'bytes */1000'); assert.equal(bad.headers['content-length'], '0')
  for (const r of [full, part, bad]) { assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.match(r.headers['cache-control'], /no-store/); assert.match(r.headers['content-security-policy'], /^sandbox/) }
})
