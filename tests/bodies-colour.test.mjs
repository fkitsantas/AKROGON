// The red, the blend, the phone's switch and the branded emails (issue 93, PR 5), without a database or a browser. The code is read as it is in src/ (Node strips the types), in a
// process of its own so that this works on Node 22.17 as well. The colours of a page for each kind of person are in tests/bodies-database.test.mjs; the contrast is in tests/ui-contrast.test.mjs.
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

test('the switch keeps only the three words, and goes back only to a place on this site', () => {
  const out = run(`
    import { backTo, scopeChoice, whoOf } from './src/modules/offices/colour.ts'
    const { POST } = await import('./src/app/api/scope/route.ts')
    const post = async (fields, url = 'https://site.example/api/scope', headers = {}) => {
      const body = new FormData(); for (const [k, v] of Object.entries(fields)) body.set(k, v)
      const r = await POST(new Request(url, { method: 'POST', body, headers }))
      return { status: r.status, location: r.headers.get('location'), cookie: r.headers.get('set-cookie') }
    }
    console.log(JSON.stringify({
      words: ['lodge', 'both', 'chapter', 'Lodge', 'all', '', null, undefined, 3].map(scopeChoice),
      back: ['/offices', '/handovers?body=chapter', '//evil.example', '/\\\\evil.example', 'https://evil.example', 'offices', '/a\\r\\nSet-Cookie: x=1', '/\t/evil.example', '/a b', '/' + 'a'.repeat(300), null, 5].map(backTo),
      who: [[], ['lodge'], ['chapter'], ['lodge', 'chapter']].map(whoOf),
      chapter: await post({ scope: 'chapter', back: '/offices' }),
      secure: await post({ scope: 'lodge', back: '/home' }, 'https://site.example/api/scope'),
      plain: await post({ scope: 'both', back: '/home' }, 'http://localhost/api/scope'),
      forwarded: await post({ scope: 'both', back: '/home' }, 'http://localhost/api/scope', { 'x-forwarded-proto': 'https' }),
      wrong: await post({ scope: 'everything', back: '//evil.example' }),
      none: await post({}),
    }))`)
  assert.deepEqual(out.words, ['lodge', 'both', 'chapter', null, null, null, null, null, null])
  assert.deepEqual(out.back, ['/offices', '/handovers?body=chapter', '/home', '/home', '/home', '/home', '/home', '/home', '/home', '/home', '/home', '/home'])
  assert.deepEqual(out.who, ['lodge', 'lodge', 'chapter', 'both'])
  assert.deepEqual(out.chapter, { status: 303, location: '/offices', cookie: 'akrogon_scope=chapter; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure' })
  assert.match(out.secure.cookie, /Secure$/)
  assert.doesNotMatch(out.plain.cookie, /Secure/)
  assert.match(out.forwarded.cookie, /Secure$/, 'behind a proxy that speaks https')
  for (const refused of [out.wrong, out.none]) assert.deepEqual(refused, { status: 303, location: '/home', cookie: null }, 'no cookie is set for anything but the three words, and the answer stays on this site')
})

test('a mail is branded for its body: the name, and the colour written inline; a lodge-only mail never carries the red; no variable names appear', () => {
  const out = run(`
    import { mailHtml, tones } from './src/platform/mail-html.ts'
    const text = 'Your sign-in code is 12345678\\n\\nIt works once.\\n'
    const html = (brand) => mailHtml({ subject: 's', text, brand, hosts: [] })
    console.log(JSON.stringify({ blue: html({ name: 'Lodge of Fidelity', tone: 'blue' }), red: html({ name: 'Chapter of Fidelity', tone: 'red' }), blend: html({ name: 'Fidelity No. 3', tone: 'blend' }), none: html(), tones }))`)
  const { blue, red, blend, none, tones } = out
  assert.match(red, /bgcolor="#a02720"[^>]*>Chapter of Fidelity<\/td>/)
  assert.match(red, /Sent by Akrogon for Chapter of Fidelity/)
  assert.match(red, /class="code"[^>]*background:#f7e6e4;color:#a02720/)
  assert.match(blue, /bgcolor="#13325e"[^>]*>Lodge of Fidelity<\/td>/)
  assert.match(blend, /bgcolor="#1b1e25"[^>]*>Fidelity No\. 3<\/td>/)
  assert.match(none, /bgcolor="#13325e"[^>]*>Akrogon<\/td>/, 'no brand is the lodge\'s blue with the name Akrogon')
  for (const mail of [blue, none]) assert.doesNotMatch(mail, /#a02720|#af2d24/i, 'the lodge\'s mail has no red')
  for (const mail of [blue, red, blend]) assert.doesNotMatch(mail, /var\(|--/, 'a mail cannot use variables')
  assert.deepEqual(Object.keys(tones), ['blue', 'red', 'blend'])
})
