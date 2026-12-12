// The members' menu and the look of the pages, without a database or a browser. What needs a running site is in ui-database.test.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname

test('the menu is the sum of the permissions of every office, each link once, in a fixed order, and a stranger has none (issue 75)', () => {
  const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
  const done = spawnSync(process.execPath, [...flags, new URL('support/menu-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH }, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  const result = JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])
  assert.deepEqual(Object.entries(result).filter(([, ok]) => ok !== true), [], 'every check must be true')
})

const files = (dir, pick) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && pick.test(f.name)).map((f) => path.join(f.parentPath, f.name))

test('no page has an inline style attribute or a style element (a strict content security policy will forbid them)', () => {
  const pages = [...files(path.join(root, 'src/app'), /\.(tsx|ts)$/), path.join(root, 'src/proxy.ts'), path.join(root, 'src/platform/maintenance.ts')]
  assert.ok(pages.length > 30)
  const found = pages.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, i) => /\sstyle=|<style[\s>]|\bstyle:\s*\{/.test(line) ? [`${path.relative(root, file)}:${i + 1}`] : []))
  assert.deepEqual(found, [])
})

test('the stylesheet has no remote address, no font file, no script hook and no import, and one file holds all of it (issue 75)', () => {
  const css = readFileSync(path.join(root, 'src/app/_ui/ui.css'), 'utf8')
  assert.doesNotMatch(css, /@import|@font-face|url\(|expression\(|https?:/)
  assert.match(css, /third-party\/glisse-LICENSE\.txt/, 'the line that points to the licence of the glass')
  assert.match(readFileSync(path.join(root, 'third-party/glisse-LICENSE.txt'), 'utf8'), /^MIT License[^]*Kelvin Zhang/)
  assert.ok(statSync(path.join(root, 'src/app/_ui/ui.css')).size < 64 * 1024, 'it is small: one file read once')
  assert.deepEqual(files(path.join(root, 'src'), /\.css$/).map((f) => path.relative(root, f)), ['src/app/_ui/ui.css'])
})

test('every page of the members\' area names itself with PageHeading (the layout draws the frame), and a page keeps its refusal text', () => {
  for (const page of ['home', 'settings', 'audit', 'backups', 'updates', 'account/sessions']) {
    const text = readFileSync(path.join(root, 'src/app/(members)', page, 'page.tsx'), 'utf8')
    assert.match(text, /<PageHeading title=|<Arrive title=/, page)
    assert.doesNotMatch(text, /<Members|<Shell/, `${page}: the layout of the (members) group draws the menu, once`)
    assert.doesNotMatch(text, /<main>|metadata/, `${page}: the layout makes the main element and PageHeading the title`)
    assert.match(text, /SignedOut/, `${page}: it still says what to do when nobody is signed in`)
  }
  assert.match(readFileSync(path.join(root, 'src/app/_ui/parts.tsx'), 'utf8'), /Sign in first<\/a>, then come back to this page\./)
})

test('the shell has no authority: it reads no permission itself and every link comes from the table', () => {
  const shell = readFileSync(path.join(root, 'src/app/_ui/Shell.tsx'), 'utf8')
  assert.doesNotMatch(shell, /requirePermission|allowed\(|personMay|entityManager/)
  assert.doesNotMatch(readFileSync(path.join(root, 'src/modules/offices/menu.ts'), 'utf8'), /'(Administrator|Secretary|Treasurer)'/)
})

test('the numbers the sign-in page states are the numbers the server enforces, and it never says a code was sent', () => {
  const service = readFileSync(path.join(root, 'src/modules/auth/service.ts'), 'utf8')
  const words = readFileSync(path.join(root, 'src/app/sign-in/words.ts'), 'utf8')
  assert.match(service, /GAP_MS = 60_000/); assert.match(words, /GAP_MS = 60_000/); assert.match(words, /one code a minute/)
  assert.match(service, /PER_ADDRESS = 5\b/); assert.match(words, /no more than five an hour/)
  assert.match(service, /CODE_MS = 10 \* 60_000/); assert.match(words, /10 minutes/)
  for (const file of ['steps.tsx', 'words.ts', 'actions.ts']) assert.doesNotMatch(readFileSync(path.join(root, 'src/app/sign-in', file), 'utf8'), /has been sent|was sent|is sent to/i, file)
})

test('help for a problem shows only when there is a problem (#212): the passkey hint needs an error, the sign-in limit needs an old sign-in', () => {
  assert.match(readFileSync(path.join(root, 'src/app/sign-in/passkey.tsx'), 'utf8'), /\{error && <p className="quiet">No passkey yet/)
  assert.match(readFileSync(path.join(root, 'src/app/(members)/account/sessions/page.tsx'), 'utf8'), /\{stale\(person\) && <p>You need to have signed in with a code/)
  assert.doesNotMatch(readFileSync(path.join(root, 'src/app/(members)/mail/page.tsx'), 'utf8'), /come later/)
})
