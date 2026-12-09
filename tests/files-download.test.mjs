// What a download of a file is sent with (issue 125, docs/research/plan-members-and-files.md, section 9). Runs the source as it is.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { downloadHeaders, headerName, NOT_FOUND } from '../src/modules/files/download.ts'

test('a download is an attachment that no browser or cache keeps, with no script and nothing sniffed', () => {
  const h = downloadHeaders('Minutes (2026).pdf', 1234)
  assert.deepEqual(h, {
    'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Minutes (2026).pdf"', 'content-length': '1234', 'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store, max-age=0', vary: 'cookie', 'content-security-policy': "sandbox; default-src 'none'", 'x-frame-options': 'DENY',
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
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
