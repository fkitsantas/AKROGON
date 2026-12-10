// The shared parts (docs/ui-parts.md), checked from their source and stylesheet: no database, no browser. What needs a browser (keyboard, focus,
// reduced motion as the page lives it) is in ui-parts-browser.test.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const part = (name) => read(`src/app/_ui/${name}`)
const css = read('src/app/_ui/ui.css')

test('every animation is under prefers-reduced-motion: no-preference, so the default is still, and the tokens exist', () => {
  const calm = /@media \(prefers-reduced-motion:no-preference\)\{/g
  let rest = css
  for (let at = rest.search(calm); at >= 0; at = rest.search(calm)) { // cut each block out: braces are counted
    let depth = 0, end = rest.indexOf('{', at)
    for (let i = end; i < rest.length; i++) { if (rest[i] === '{') depth++; if (rest[i] === '}' && --depth === 0) { end = i; break } }
    rest = rest.slice(0, at) + rest.slice(end + 1)
  }
  assert.doesNotMatch(rest, /animation\s*:|@keyframes/, 'an animation outside the no-preference block')
  for (const token of ['--t-fast:150ms', '--t-base:200ms', '--t-slow:300ms', '--ease:cubic-bezier']) assert.ok(css.includes(token), token)
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\*\{transition:none!important\}\}/, 'and no transition under reduce')
})

test('a busy button stays focusable (aria-disabled, never disabled) and says what it is doing in a status that exists first', () => {
  const text = part('ActionButton.tsx')
  assert.match(text, /aria-disabled=\{pending \|\| undefined\}/)
  assert.doesNotMatch(text, /\sdisabled[={\s>]/)
  assert.match(text, /role="status"/); assert.match(text, /useSlow\(pending\)/); assert.match(text, /ASLEEP/)
  assert.match(text, /if \(pending\) e\.preventDefault\(\)/, 'a second press is ignored')
})

test('the window is the native dialog, with a Close button, a link for browsers without script, and no close on a tap outside', () => {
  const text = part('Dialog.tsx')
  assert.match(text, /<dialog /); assert.match(text, /showModal\(\)/); assert.match(text, /href=\{href \?\? `\?dialog=\$\{id\}`\}/)
  assert.match(text, /<form method="dialog"><button className="plain">Close<\/button><\/form>/, 'Close needs no script'); assert.match(text, /searchParams\.delete\('dialog'\)/); assert.match(text, /aria-labelledby/); assert.match(text, /data-first/)
  assert.doesNotMatch(text, /e\.target === e\.currentTarget/, 'a tap outside does nothing')
  assert.match(css, /dialog\.dlg\[open\]\{animation:/); assert.match(css, /body:has\(dialog:modal\)\{overflow:hidden\}/)
})

test('a message stays at least 10 seconds, is held by hover, focus and a hidden tab, has Dismiss and Undo as buttons, and is said once', () => {
  const text = part('Toasts.tsx')
  const life = Number(text.match(/LIFE_MS = ([\d_]+)/)[1].replaceAll('_', ''))
  assert.ok(life >= 10_000, 'WCAG 2.2.1')
  assert.match(text, /if \(held \|\| hidden \|\| item\.undo\) return/, 'a message with Undo never leaves by itself')
  assert.match(text, /\{item\.undo\.label\}<span className="sr">/, 'the Undo button has a name of its own')
  for (const needle of ['onPointerEnter', 'pointerType', 'useCallback', 'onFocus', 'document.hidden', 'visibilitychange', '>Dismiss<', 'item.undo', 'slice(-2)', 'is available.', 'say(input.undo']) assert.ok(text.includes(needle), needle)
  assert.match(part('toast.ts'), /CustomEvent/)
  const say = part('say.ts')
  assert.match(say, /getElementById\('alerted'\)/); assert.match(say, /getElementById\('said'\)/); assert.match(say, /queue\.push/, 'two close together are both said'); assert.match(say, /textContent = ''/)
})

test('both live regions exist from the first paint in the members\' frame and in the page with no menu, and the host of messages is in the frame', () => {
  for (const file of ['Shell.tsx', 'Solo.tsx']) {
    const text = part(file)
    assert.match(text, /id="said" role="status" aria-live="polite" aria-atomic="true"/, file)
    assert.match(text, /id="alerted" role="alert"/, file)
  }
  assert.match(part('Shell.tsx'), /<Toasts \/>/)
})

test('the stepper marks the current step, says "Step n of m" and "(done)", and the setup uses it', () => {
  const text = part('Stepper.tsx')
  assert.match(text, /aria-current=\{current \? 'step' : undefined\}/); assert.match(text, /Step \{i \+ 1\} of \{names\.length\}/); assert.match(text, /\(done\)/); assert.match(text, /className="stepnow"/)
  assert.match(read('src/app/setup/frame.tsx'), /<Stepper /)
})

test('the bar of unsaved changes counts, offers Save and Undo, and leaves the form its own Save button', () => {
  const text = part('SaveBar.tsx')
  for (const needle of ['defaultValue', 'defaultChecked', 'defaultSelected', 'Undo changes', 'button form={form}', 'role="status"', 'aria-label="Unsaved changes"', "'reset'"]) assert.ok(text.includes(needle), needle)
})

test('the filter is a real GET form with a visible button, says a count and never makes the list live, and the page keeps the address in step', () => {
  const text = part('FilterBar.tsx')
  for (const needle of ['method="get"', 'role="search"', 'Show the list', 'Clear the filters', 'The list changes as you choose.', 'role="status"', 'replaceState', 'row.hidden', '400']) assert.ok(text.includes(needle), needle)
  assert.doesNotMatch(text, /aria-live/, 'the list is not a live region')
})

test('following a job asks a status address, only while the tab is visible, stops when done, never reloads, and says the restart is normal', () => {
  const text = part('StatusPoll.tsx')
  for (const needle of ["document.visibilityState === 'visible'", 'nextDelay(', 'next.done || next.failed', 'The site is restarting. This is normal. Keep this page open.', 'response.status === 401', 'taking longer than expected', 'Sign in again', 'if (finished) result.current?.focus()', '<progress', 'aria-labelledby={title}', 'AbortSignal.timeout(8000)']) assert.ok(text.includes(needle), needle)
  assert.doesNotMatch(text, /location\.reload|router\.refresh/)
  const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
  const done = spawnSync(process.execPath, [...flags, new URL('support/parts-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH }, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  assert.deepEqual(Object.entries(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])).filter(([, ok]) => ok !== true), [])
})

test('Field opens a fragment, so a box with its datalist still gets the label, the error and the ties (the settings page, currency)', () => {
  assert.match(part('parts.tsx'), /all\[0\]\.type === Fragment/)
})

test('the examples page is for the Administrator, checks the permission itself in its action, and no part has an inline style', () => {
  assert.match(read('src/app/(members)/design/page.tsx'), /personMayAnywhere\('settings\.edit'\)/)
  assert.match(read('src/app/(members)/design/actions.ts'), /requirePermission\('settings\.edit', 'installation'\)/)
  for (const file of ['ActionButton', 'Dialog', 'Toasts', 'SaveBar', 'FilterBar', 'StatusPoll', 'Stepper'].map((n) => `${n}.tsx`)) assert.doesNotMatch(part(file), /\sstyle=/, file)
})
