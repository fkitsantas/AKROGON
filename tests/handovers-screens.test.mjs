// The handover screens (issues 73, 75) without a database or a browser: every refusal of the engine has a sentence, the token of an invitation stays where it
// belongs, no action redirects, and a stale sign-in is asked for before the button. What needs a running site is not here.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const strip = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const codes = (dir) => readdirSync(path.join(root, dir)).flatMap((f) => [...strip(read(`${dir}/${f}`)).matchAll(/refuse\('([A-Z_]+)'/g)].map((m) => m[1]))

test('every code the engine refuses with has a sentence on the screens, and the words carry what the engine adds', () => {
  const words = read('src/app/(members)/handovers/messages.ts')
  const missing = [...new Set([...codes('src/modules/transfers'), ...codes('src/modules/handover')])].filter((c) => !new RegExp(`^  ${c}[:,]`, 'm').test(words))
  assert.deepEqual(missing, [], 'a refusal without words')
  assert.match(words, /seconds/); assert.match(words, /reasons/); assert.match(words, /SIGN_IN_AGAIN/)
  assert.doesNotMatch(words, /^import /m, 'no imports: the words load anywhere')
})

test('no action of the handover, invitation or notice screens calls redirect, closes over a secret or logs a token', () => {
  for (const file of ['src/app/(members)/handovers/actions.ts', 'src/app/invite/actions.ts', 'src/app/(members)/notices/actions.ts']) {
    const text = strip(read(file))
    assert.doesNotMatch(text, /\bredirect\s*\(/, file)
    assert.doesNotMatch(text, /console\.\w+\([^)]*token/i, file)
  }
  assert.match(read('src/app/invite/actions.ts'), /form\.get\('token'\)/, 'the token comes from a field of the form')
})

test('the invitation page sends no referrer, keeps the token out of every other link, and asks for a fresh sign-in before the buttons', () => {
  const page = read('src/app/invite/[token]/page.tsx')
  assert.match(page, /name="referrer" content="no-referrer"/)
  assert.match(page, /isToken\(token\) \? `\/invite\/\$\{token\}`/, 'the way back is this same address, built from a checked token')
  assert.equal([...page.matchAll(/\$\{token\}/g)].length, 1, 'the token is written into one address only')
  assert.match(page, /stale\(person\)/)
  assert.doesNotMatch(page, /href=\{?[`'"][^`'"]*token/)
})

test('a handover page asks for a fresh sign-in first and builds its way back from a checked id', () => {
  const page = read('src/app/(members)/handovers/[id]/page.tsx')
  assert.match(page, /UUID\.test\(id\)/); assert.match(page, /<SignInAgain next=\{here\}/)
  assert.match(read('src/app/(members)/handovers/SignInAgain.tsx'), /FRESH_MS/)
})
