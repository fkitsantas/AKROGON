// The public website, parts that need no database or browser (#157): the headers that keep theme code out of the members' area, and the block schema. The browser side of the
// headers (a hostile theme, signed in as an officer) is the experiment of #69 (branch research/site-sandbox) and is re-run on the built release in a later step.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const run = (code) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const out = run(`
  import * as h from './src/modules/site/headers.ts'
  import * as b from './src/modules/site/blocks.ts'
  const req = (method, o, host = 'lodge.example') => h.sameSiteOnly(method, new Headers(o), host)
  const uuid = '3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b'
  const bad = (x) => b.checkBlocks(x)
  console.log(JSON.stringify({
    page: h.publicPageHeaders(['https://widgets.example', 'http://plain.example', 'https://x.example/path', "https://a.example; default-src *", '*']),
    pageNone: h.publicPageHeaders(), file: h.themeFileHeaders(), priv: h.privatePageHeaders(),
    sources: ['https://a.example', 'https://a.example:8443', 'https://A.Example', 'http://a.example', 'https://a', 'https://a.example/x', "'self'", '*', 'https://a.example;x', '', null, 5, 'https://-a.example'].map(h.isScriptSource),
    same: [
      req('GET', {}), req('HEAD', { origin: 'null' }), req('POST', { origin: 'https://lodge.example' }), req('POST', { origin: 'https://LODGE.example', 'sec-fetch-site': 'same-origin' }),
      req('POST', {}), req('POST', { origin: 'null' }), req('POST', { origin: 'https://evil.example' }), req('POST', { origin: 'https://lodge.example', 'sec-fetch-site': 'cross-site' }),
      req('DELETE', { origin: 'https://lodge.example', 'sec-fetch-site': 'same-site' }), req('POST', { origin: 'not a url' }), req('POST', { origin: 'https://lodge.example.evil.example' }),
    ],
    ok: bad([{ type: 'heading', level: 2, text: 'Welcome' }, { type: 'text', text: 'One\\n\\nTwo <b>' }, { type: 'list', ordered: false, items: ['a', 'b'] }, { type: 'quote', text: 'q', by: 'Someone' }, { type: 'image', mediaId: uuid.toUpperCase(), alt: 'The lodge room', extra: 'dropped' }, { type: 'button', label: 'Join', href: '/join' }, { type: 'divider' }]),
    empty: bad([]), notList: [bad(null), bad({}), bad('x'), bad(undefined)],
    tooMany: bad(Array.from({ length: 201 }, () => ({ type: 'divider' }))).errors, exactly: bad(Array.from({ length: 200 }, () => ({ type: 'divider' }))).ok,
    problems: bad([null, 5, [], { type: 'nope' }, { type: 'heading', level: 1, text: 'x' }, { type: 'heading', level: 2, text: ' ' }, { type: 'text', text: 'a\\u0000b' }, { type: 'text', text: 'x'.repeat(20001) }, { type: 'image', mediaId: 'not-an-id', alt: 'a' }, { type: 'image', mediaId: uuid, alt: '' }, { type: 'list', ordered: true, items: [] }, { type: 'list', ordered: 'yes', items: ['a'] }, { type: 'list', ordered: true, items: [''] }, { type: 'quote', text: 'q', by: '' }]).errors,
    hrefs: ['/about', '/', 'https://example.org/x', 'mailto:sec@example.org', 'javascript:alert(1)', '//evil.example', 'data:text/html,x', 'http://example.org', '/a b', '/a\\nb', 'https://', 'mailto:a', ' /x', 5, 'HTTPS://EXAMPLE.ORG', '/x'.padEnd(2001, 'x')].map(b.isSafeHref),
    hrefBlock: [bad([{ type: 'button', label: 'x', href: 'javascript:alert(1)' }]).ok, bad([{ type: 'button', label: 'x', href: '/ok' }]).ok],
    html: b.blocksToHtml(bad([{ type: 'heading', level: 3, text: '<script>alert(1)</script>' }, { type: 'text', text: 'A & B\\n\\nline1\\nline2 "q" \\'s\\'' }, { type: 'list', ordered: true, items: ['<i>'] }, { type: 'quote', text: 'q', by: '<b>' }, { type: 'image', mediaId: uuid, alt: '"><script>' }, { type: 'button', label: '<x>', href: '/a?b=1&c="2"' }, { type: 'divider' }]).blocks),
    text: b.blocksToText(bad([{ type: 'heading', level: 2, text: 'H' }, { type: 'divider' }, { type: 'text', text: 'T' }, { type: 'list', ordered: false, items: ['a', 'b'] }, { type: 'button', label: 'B', href: '/x' }, { type: 'image', mediaId: uuid, alt: 'I' }, { type: 'quote', text: 'Q' }]).blocks),
  }))`)

test('a themed page is sandboxed without allow-same-origin and every outside script source is a plain https origin', () => {
  const csp = out.page['content-security-policy']
  assert.match(csp, /^sandbox allow-forms allow-scripts; /)
  for (const forbidden of ['allow-same-origin', 'allow-popups', 'allow-top-navigation', 'allow-modals', 'allow-downloads']) assert.ok(!csp.includes(forbidden), forbidden)
  assert.match(csp, /script-src 'self' 'unsafe-inline' https:\/\/widgets\.example;/)
  for (const refused of ['plain.example', '/path', 'default-src *', ' *;']) assert.ok(!csp.includes(refused), refused)
  assert.equal(csp.match(/default-src/g).length, 1, 'no second directive got in through a source')
  for (const must of ["connect-src 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"]) assert.ok(csp.includes(must), must)
  assert.equal(out.page['x-content-type-options'], 'nosniff')
  assert.match(out.pageNone['content-security-policy'], /script-src 'self' 'unsafe-inline'; img-src/)
})

test('theme files add the cross-origin headers that fonts need, and keep the sandbox', () => {
  assert.equal(out.file['access-control-allow-origin'], '*')
  assert.equal(out.file['cross-origin-resource-policy'], 'cross-origin')
  assert.match(out.file['content-security-policy'], /^sandbox /)
  assert.equal(out.page['access-control-allow-origin'], undefined, 'a page itself is not opened to other origins')
})

test('a members\' page is never framed and never shares its window with another page', () => {
  assert.equal(out.priv['cross-origin-opener-policy'], 'same-origin')
  assert.equal(out.priv['content-security-policy'], "frame-ancestors 'none'")
})

test('script sources: only an https origin, with an optional port', () => {
  assert.deepEqual(out.sources, [true, true, true, false, false, false, false, false, false, false, false, false, false])
})

test('a change needs an Origin that is this host, and Sec-Fetch-Site (when sent) saying same-origin', () => {
  assert.deepEqual(out.same, [true, true, true, true, false, false, false, false, false, false, false])
})

test('blocks: a good page is kept, extra fields are dropped and ids are lower case', () => {
  assert.equal(out.ok.ok, true)
  assert.equal(out.ok.blocks.length, 7)
  assert.deepEqual(out.ok.blocks[4], { type: 'image', mediaId: '3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b', alt: 'The lodge room' })
  assert.deepEqual(out.empty, { ok: true, blocks: [] })
})

test('blocks: not a list, too many, and every problem named by the number of its block', () => {
  for (const r of out.notList) assert.deepEqual(r, { ok: false, errors: ['The page must be a list of blocks.'] })
  assert.deepEqual(out.tooMany, ['A page may have at most 200 blocks.'])
  assert.equal(out.exactly, true)
  assert.equal(out.problems.length, 14)
  assert.equal(out.problems[0], 'Block 1 is not a block.')
  assert.equal(out.problems[3], 'Block 4 is of a kind that does not exist.')
  assert.match(out.problems[8], /^Block 9 needs a picture and a description/)
  assert.match(out.problems[9], /^Block 10 needs a picture and a description/, 'a picture without a description is refused')
})

test('links: this site, https or an email address, never a script or another site by scheme-relative address', () => {
  assert.deepEqual(out.hrefs, [true, true, true, true, false, false, false, false, false, false, false, false, false, false, true, false])
  assert.deepEqual(out.hrefBlock, [false, true])
})

test('blocks become HTML with every text escaped, and plain text for search', () => {
  assert.ok(!out.html.includes('<script>') && !out.html.includes('<i>') && !out.html.includes('<b>') && !out.html.includes('<x>'))
  assert.ok(out.html.includes('<h3>&lt;script&gt;alert(1)&lt;/script&gt;</h3>'))
  assert.ok(out.html.includes('<p>A &amp; B</p><p>line1<br>line2 &quot;q&quot; &#39;s&#39;</p>'))
  assert.ok(out.html.includes('<ol><li>&lt;i&gt;</li></ol>'))
  assert.ok(out.html.includes('<footer>&lt;b&gt;</footer>'))
  assert.ok(out.html.includes('<img src="/site-media/3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b" alt="&quot;&gt;&lt;script&gt;">'))
  assert.ok(out.html.includes('href="/a?b=1&amp;c=&quot;2&quot;"'))
  assert.ok(out.html.endsWith('<hr>'))
  assert.equal(out.text, 'H\n\nT\n\na\nb\n\nB\n\nI\n\nQ')
})
