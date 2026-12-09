// The two looks of the installation (issue 97) and the small corrections of issue 99, the parts that need no build and no database: the rules of the values,
// where the look is put in the page, what the service and the form promise, and the style. The pages, the saving and the backup are in tests/look-database.test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
// TypeScript with erasable types only, loaded by a child process with type stripping.
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' }))

test('only the two known looks are accepted: nothing else, whatever it looks like', () => {
  const said = run(`import { isLook, looks } from './src/modules/lodge/schemas.ts'
    console.log(JSON.stringify({ looks, ok: ['full', 'original'].map(isLook), refused: ['', 'Full', 'red', 'original ', null, undefined, 1, {}, ['original'], '#fff', 'original;color:red'].map(isLook) }))`)
  assert.deepEqual(said.looks, ['full', 'original'])
  assert.deepEqual(said.ok, [true, true])
  assert.ok(said.refused.every((v) => v === false))
})

test('the look is in the first HTML: on the html element, from the database, made for each request, and Full colour when it cannot be read', () => {
  const layout = read('src/app/layout.tsx')
  assert.match(layout, /<html lang="en-GB" data-look=\{await currentLook\(\)\}>/)
  assert.match(layout, /await connection\(\)/, 'a page is made for each request, so a build never fixes the look in a page')
  const service = read('src/modules/lodge/service.ts')
  const read_ = service.slice(service.indexOf('export const currentLook'), service.indexOf('export async function saveLook'))
  assert.match(read_, /setTimeout\(resolve, 1000, null\)/, 'a slow database never makes a page slow')
  assert.match(read_, /catch \{ return 'full' \}/, 'a table that is not there, or a database that is down, gives Full colour')
  assert.match(read_, /isLook\(row\?\.look\) \? row\.look : 'full'/, 'a stored value that is not known gives Full colour')
  assert.doesNotMatch(read_, /requirePermission/, 'every page may know the look, signed in or not')
})

test('the service checks the permission itself, accepts the two values, and writes the change and its entry together', () => {
  const service = read('src/modules/lodge/service.ts')
  const save = service.slice(service.indexOf('export async function saveLook'))
  assert.ok(save.indexOf("requirePermission('settings.edit')") < save.indexOf('isLook(input)'), 'the permission comes first')
  assert.match(save, /if \(!isLook\(input\)\) return 'invalid'/)
  assert.match(save, /return audited\(actor,/, 'one transaction for the change and the entry')
  assert.doesNotMatch(save, /entityManager\(\)\)\.(flush|nativeUpdate|persist)/, 'nothing is written outside audited()')
  assert.match(save, /action: 'lodge\.look\.set'/)
  const action = read('src/app/settings/actions.ts')
  assert.doesNotMatch(action, /redirect\(/, 'a Server Action never redirects')
  assert.match(action, /saveLook\(form\.get\('look'\)\)/, 'the posted value goes to the service as it is, and the service decides')
})

test('the form is a radio group of two choices with a picture each, in a plain form, and offers no colour, code or file', () => {
  const form = read('src/app/settings/look.tsx')
  assert.match(form, /<fieldset className="pick looks"><legend>/)
  assert.match(form, /<input type="radio" name="look" value=\{c\.id\} defaultChecked=\{c\.id === current\} \/>/)
  assert.match(form, /data-look=\{c\.id\} aria-hidden="true"/, 'the picture is drawn from the look\'s own colours and is not read out')
  assert.equal([...form.matchAll(/\bid: '/g)].length, 2)
  assert.doesNotMatch(form, /type="(color|file|text)"|textarea|dangerouslySetInnerHTML/)
  assert.doesNotMatch(form, /use client/, 'the group itself needs no script')
  assert.match(read('src/app/settings/page.tsx'), /<LookChoice current=\{await currentLook\(\)\} readOnly=\{!mayEdit\} \/>/)
})

test('the table is in both migration families, with its two checks, and the backup walks it', () => {
  for (const family of ['mysql', 'postgres']) {
    const file = readdirSync(new URL(`../src/migrations/${family}`, import.meta.url)).find((f) => f.endsWith('_installation_settings.ts'))
    assert.ok(file, `${family} has the migration`)
    const sql = read(`src/migrations/${family}/${file}`)
    assert.match(sql, /create table \\?.installation_settings/)
    assert.match(sql, /check \(slot = 1\)/)
    assert.match(sql, /check \(look in \('full', 'original'\)\)/)
    assert.match(read('src/migrations/index.ts'), new RegExp(`${file.slice(0, -3)} as ${family}6`))
  }
  assert.match(read('src/platform/orm-options.ts'), /LodgeSettings, InstallationSettings, Job/, 'registered with the other entities: the backup walks the models')
})

test('the style: the second look is tokens only, in light and dark, and the file is under 48 KB', () => {
  const css = read('src/app/_ui/ui.css')
  assert.ok(Buffer.byteLength(css) < 48 * 1024)
  assert.match(css, /@media \(prefers-color-scheme:light\)\{\[data-look=original\]\{--page:#d3e1f2;--sheet:#fff;--tile-a:#13325e;--tile-b:#e5edf7;--floor:\.62;/)
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{\[data-look=original\]\{--page:#021631;--sheet:#0c2444;--tile-a:#0f294e;--tile-b:#4a6c9c;--floor:\.55\}/)
  assert.match(css, /--lg:blur\(9px\) saturate\(1\.5\) brightness\(1\.06\)/, 'the lighter glass of the approved mockup')
  for (const block of css.match(/\[data-look=original\]\{[^}]*\}/g)) assert.doesNotMatch(block, /display|position|margin|padding|transition|animation/, 'only colours change: the layout and the movement are the same')
  assert.match(css, /:root,\[data-look=full\]\{/, 'a picture of Full colour inside the Original page keeps its own colours')
})

test('issue 99: a status is said in words, never as the code that is stored', () => {
  const said = run(`import { changeLine } from './src/app/audit/words.ts'
    console.log(JSON.stringify([changeLine('status', { from: 'draft', to: 'awaiting_approval' }), changeLine('status', { from: 'awaiting_approval', to: 'invited' }), changeLine('look', { from: 'full', to: 'original' })]))`)
  assert.deepEqual(said, ['Status: draft to waiting for approval', 'Status: waiting for approval to waiting for the new holder', 'Look: full to original'])
})

test('issue 99: the pages have no small loose boxes, and the rows and cards have their own rules', () => {
  const notices = read('src/app/notices/page.tsx')
  assert.match(notices, /<div className="acts">\s*\{open && <a href=\{`\/handovers\/\$\{n\.recordId\}`\}>Open the handover<\/a>\}/, 'the link and the button of a notice stand together')
  assert.doesNotMatch(read('src/app/handovers/page.tsx'), /className="links"/, 'the link to the notices is in the heading, not in a box of its own')
  assert.match(read('src/app/handovers/page.tsx'), /<a href="\/notices">notices<\/a>/)
  const audit = read('src/app/audit/page.tsx')
  assert.ok(audit.indexOf('<p role="status"') < audit.indexOf('</section>') && audit.indexOf('<p role="status"') > audit.indexOf('</Fold>'), 'the count of changes stands inside the sheet')
  const css = read('src/app/_ui/ui.css')
  assert.match(css, /\.main>\.fromto\{[^}]*width:auto;padding:1\.1rem 1\.5rem;border-radius:1\.5rem/, 'From and To is a card as wide as the others')
  assert.match(css, /\.notice\{[^}]*0 0 0 3px var\(--sheet\),inset \.375rem 0 0 var\(--e,var\(--info\)\)\}/, 'a ring in the colour of the sheet keeps the edge off the page')
})
