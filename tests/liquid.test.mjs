// The liquid movement, the parts that need no browser: the spring, the lens map, which clicks move the drop, and what the source promises (it cleans up, it leaves the
// mockup's parts out, and every style that removes the current item's own background waits for [data-liquid]). The movement itself is tried in a real Chrome:
// tests/browser/liquid.browser.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

// The math is TypeScript with erasable types only: a child process loads it with type stripping (a flag on Node 22, built in on later versions).
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' }))
const math = `import * as m from './src/app/_ui/liquid-math.ts'; `

test('a spring comes to rest on its target and says when it has', () => {
  const out = run(`${math}
    const s = { x: 0, v: 0, to: 100, k: 700, c: 40, eps: 0.05 }; let frames = 0, peak = 0
    while (m.step(s, 1 / 60) && frames < 600) { frames++; peak = Math.max(peak, s.x) }
    console.log(JSON.stringify({ frames, x: s.x, v: s.v, peak }))`)
  assert.equal(out.x, 100)
  assert.equal(out.v, 0)
  assert.ok(out.frames > 5 && out.frames < 600, `it settles in a while (${out.frames} frames), not at once and not never`)
  assert.ok(out.peak >= 100, 'it reaches the target')
})

test('a long frame cannot make a spring blow up', () => {
  const out = run(`${math}
    const s = { x: 0, v: 0, to: 50, k: 2500, c: 94, eps: 0.05 }; for (let i = 0; i < 400; i++) { if (!m.step(s, 0.05)) break }
    console.log(JSON.stringify({ x: s.x }))`)
  assert.equal(out.x, 50)
})

test('the lens map is neutral inside and pushes at the rim', () => {
  const out = run(`${math}
    const w = 120, h = 44, r = 16, d = m.lensMap(w, h, r), at = (x, y) => Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4))
    console.log(JSON.stringify({ length: d.length, centre: at(60, 22), left: at(0, 22), right: at(w - 1, 22), top: at(60, 0), alphas: [...d].filter((_, i) => i % 4 === 3).every((a) => a === 255) }))`)
  assert.equal(out.length, 120 * 44 * 4)
  assert.deepEqual(out.centre, [128, 128, 128, 255])
  assert.ok(out.left[0] > 200, 'the left edge pushes the picture to the right')
  assert.ok(out.right[0] < 60, 'the right edge pushes it to the left')
  assert.ok(out.top[1] > 150, 'the top edge pushes it down')
  assert.ok(out.alphas, 'the map is opaque')
})

test('only a plain click moves the drop', () => {
  const out = run(`${math}
    const base = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }
    console.log(JSON.stringify([m.plainClick(base), m.plainClick({ ...base, button: 1 }), m.plainClick({ ...base, button: 2 }), m.plainClick({ ...base, ctrlKey: true }), m.plainClick({ ...base, metaKey: true }), m.plainClick({ ...base, shiftKey: true }), m.plainClick({ ...base, defaultPrevented: true })]))`)
  assert.deepEqual(out, [true, false, false, false, false, false, false])
})

test('the component cleans up what it makes, and takes in only the lodge\'s part', () => {
  const source = read('src/app/_ui/Liquid.tsx')
  for (const cleanup of ['gone.abort()', 'cancelAnimationFrame', 'watch.disconnect()', 'size$.disconnect()', 'defs.remove()', 'lens.remove()', "removeEventListener('change', sync)"]) assert.ok(source.includes(cleanup), `it undoes ${cleanup}`)
  assert.match(source, /\{ signal \}/, 'its listeners end with one signal')
  assert.doesNotMatch(source, /mswitch|\.mbar|\.mbox|Mockup only|chapter/i, 'the mockup\'s switch, bar, click handler and chapter are not here')
  assert.match(source, /\.more-box/, 'the links in the More box are left out')
  assert.match(source, /prefers-reduced-motion:reduce/, 'reduced motion is asked')
  assert.match(source, /forced-colors:active/, 'forced colours are asked')
  assert.match(source, /persisted/, 'Back from the cache puts the drop on the current item')
  assert.match(source, /plainClick\(e\)/, 'modifier and middle clicks are left alone')
  assert.match(source, /Kelvin Zhang/, 'the credit is kept')
  assert.match(read('src/app/_ui/Shell.tsx'), /<Liquid \/>/, 'mounted in the Shell')
  assert.match(read('src/app/_ui/Solo.tsx'), /<Liquid \/>/, 'mounted in Solo')
})

test('the styles that remove the current item\'s background wait for the script, and the press leaves the buttons\' own pseudo-elements alone', () => {
  const css = read('src/app/_ui/ui.css')
  assert.match(css, /\.side a\[aria-current\]\{[^}]*background:var\(--accent\)/, 'without script the current item has its colour')
  for (const [, selector] of css.matchAll(/([^{}]*)\{[^}]*background:none[^}]*\}/g)) if (/\.side/.test(selector) && /aria-current/.test(selector)) assert.match(selector, /\[data-liquid\]/, `${selector.trim()} waits for [data-liquid]`)
  assert.match(css, /@media \(forced-colors:active\)\{\.lens\{display:none\}\}/, 'no drop in forced colours')
  assert.match(css, /html\[data-motion\] :is\(button,\.btn\):not\(\.link,\.working,\.of-tick,\.donebtn\)::after/, 'the light is left off the buttons that use ::after themselves')
  for (const own of ['button.working::after', 'button.of-tick::after']) assert.ok(css.includes(own), `${own} is still theirs`)
})

test('the menu finds the current item from the address: the item itself, else the parent of a page under it', () => {
  const hrefs = ['/home', '/offices', '/handovers', '/account/sessions', '/settings']
  const got = run(`import { currentItem } from './src/app/_ui/current.ts'; console.log(JSON.stringify(${JSON.stringify(['/home', '/offices/abc', '/handovers/new', '/settings/checks', '/account/sessions', '/nowhere'])}.map((p) => currentItem(p, ${JSON.stringify(hrefs)}))))`)
  assert.deepEqual(got, ['/home', '/offices', '/handovers', '/settings', '/account/sessions', ''])
})
