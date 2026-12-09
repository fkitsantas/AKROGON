// Who is online (#115), the rules that need no database: the same-origin check of the endpoints, the initials, and the two clocks. Runs the source as it is (Node strips the
// types), in a process of its own so that it works on Node 22.17 as well.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const run = (code) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const r = run(`
  import { sameOrigin, initialsOf, THROTTLE_MS, ONLINE_MS } from './src/modules/auth/presence-rules.ts'
  import { styledName } from './src/modules/members/names.ts'
  const h = (o) => new Headers(o)
  console.log(JSON.stringify({
    clocks: [THROTTLE_MS, ONLINE_MS],
    sameSite: sameOrigin(h({ 'sec-fetch-site': 'same-origin' }), true),
    crossSite: sameOrigin(h({ 'sec-fetch-site': 'cross-site', origin: 'https://lodge.test', host: 'lodge.test' }), true),
    sameSiteNoOrigin: sameOrigin(h({ 'sec-fetch-site': 'same-site' }), true),
    originMatches: sameOrigin(h({ origin: 'https://lodge.test', host: 'lodge.test' }), true),
    originMatchesForwarded: sameOrigin(h({ origin: 'https://lodge.test', host: 'internal:3000', 'x-forwarded-host': 'lodge.test' }), true),
    originOther: sameOrigin(h({ origin: 'https://evil.test', host: 'lodge.test' }), true),
    originJunk: sameOrigin(h({ origin: 'not a url', host: 'lodge.test' }), true),
    postNeither: sameOrigin(h({ host: 'lodge.test' }), true),
    getNeither: sameOrigin(h({ host: 'lodge.test' }), false),
    getOther: sameOrigin(h({ origin: 'https://evil.test', host: 'lodge.test' }), false),
    initials: ['Junior Warden', 'Master', 'Immediate Past Master', '', 'élan vital', '  ', 'Secretary (Chapter)', '(Chapter)', 'Fotios Kitsantas'].map(initialsOf),
    styles: [
      styledName({ firstName: 'Fotios', lastName: 'Kitsantas' }, 'lodge'), styledName({ firstName: 'Brendan', lastName: 'Benney' }, 'chapter'),
      ...[0, 1, 2, 3, 4].map((rank) => styledName({ firstName: 'A', lastName: 'B', rank }, 'lodge')), ...[0, 1, 2, 3, 4].map((rank) => styledName({ firstName: 'A', lastName: 'B', rank }, 'chapter')),
      styledName({ firstName: 'A', lastName: 'B', rank: 2, override: 'V.W.Bro.' }, 'lodge'), styledName({ firstName: 'A', lastName: 'B', rank: 1, override: 'R.E.Comp.' }, 'chapter'),
      styledName({ firstName: 'A', lastName: 'B', rank: 4, override: 'E.Comp.' }, 'lodge'), styledName({ firstName: 'A', lastName: 'B', rank: 1, override: null }, 'chapter'),
    ],
  }))
`)

test('a post or read from another site is refused, and the browser\'s own Sec-Fetch-Site decides when it is there', () => {
  assert.equal(r.sameSite, true); assert.equal(r.crossSite, false); assert.equal(r.sameSiteNoOrigin, false)
  assert.equal(r.originMatches, true); assert.equal(r.originMatchesForwarded, true)
  assert.equal(r.originOther, false); assert.equal(r.originJunk, false)
  assert.equal(r.postNeither, false, 'a post with no sign of where it came from is refused'); assert.equal(r.getNeither, true, 'a read with none only reads'); assert.equal(r.getOther, false)
})
test('the write is limited to one in 15 seconds and a person is online for 60', () => assert.deepEqual(r.clocks, [15_000, 60_000]))
test('initials are the first letters of the first two words of a name or office, and M for nothing to take them from', () => {
  assert.deepEqual(r.initials, ['JW', 'M', 'IP', 'M', 'ÉV', 'M', 'SC', 'C', 'FK'])
})
test('a member is shown by the style of the degree or title in the body and the name, never an address', () => {
  assert.deepEqual(r.styles.slice(0, 2), ['Bro. Fotios Kitsantas', 'Comp. Brendan Benney'], 'no degree: the plain style of the body')
  assert.deepEqual(r.styles.slice(2, 7), ['Bro. A B', 'Bro. A B', 'Bro. A B', 'Bro. A B', 'W.Bro. A B'], 'Craft: only the Installed Master is W.Bro.')
  assert.deepEqual(r.styles.slice(7, 12), ['Comp. A B', 'Comp. A B', 'E.Comp. A B', 'E.Comp. A B', 'E.Comp. A B'], 'Royal Arch: the three Principals\' chairs are E.Comp.')
  assert.equal(r.styles[12], 'V.W.Bro. A B', 'a chosen Grand rank wins over the suggestion')
  assert.equal(r.styles[13], 'R.E.Comp. A B')
  assert.equal(r.styles[14], 'W.Bro. A B', 'a title of the other body is not a style of this one: the suggestion stands')
  assert.equal(r.styles[15], 'Comp. A B')
})
