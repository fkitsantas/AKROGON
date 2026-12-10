// The updates, maintenance and backups screens, checked from their source (no database, no browser). What needs a running site is in the database tests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const maintenance = read('src/app/maintenance/page.tsx')

test('the maintenance page never reloads itself without a way to stop: no meta refresh outside a noscript that also has a Stop link, and a status address follows the run', () => {
  assert.doesNotMatch(maintenance.replace(/<noscript>[^]*?<\/noscript>/g, ''), /refresh/)
  assert.match(maintenance, /<noscript>[^]*content="20"[^]*Stop reloading[^]*<\/noscript>/)
  assert.match(maintenance, /alive \? <Follow at="preparing"/); assert.match(maintenance, /alive \? <Follow at="migrating"/, 'a stopped run is not followed: it would reload for ever')
  assert.match(maintenance, /<StatusPoll url=\{`\/maintenance\/status\?at=\$\{at\}`\}/)
})

test('the maintenance status address is as closed as the page, reads only the marker file and says nothing but a phase word and a count', () => {
  const route = read('src/app/maintenance/status/route.ts')
  const service = read('src/modules/maintenance/service.ts')
  const body = service.slice(service.indexOf('export async function maintenanceProgress'), service.indexOf('export async function applyChanges'))
  assert.match(body, /maintenanceAllowed\(\)/)
  assert.doesNotMatch(body, /pendingMigrations|getEntityManager|\.driver|execute\(|listBackups/, 'no table, and no file name')
  assert.doesNotMatch(route, /\.(migration|backup|failure|error|name)\b|p\.(migration|backup|failure|error)/, 'it names no migration, file or code')
  assert.match(route, /Response\.json\(\{ done: true/)
})

test('a restore, a removal of the tables and the fresh-backup restore each name what is lost in a box the person ticks', () => {
  for (const label of ['Restore the backup"', 'Remove the Akrogon tables and start again"', 'Restore the backup made just before instead"']) {
    const at = maintenance.indexOf(`label="${label}`)
    assert.ok(at > 0, label)
    assert.match(maintenance.slice(at, maintenance.indexOf('/>', at)), /lost=\{/, label)
  }
  assert.match(read('src/app/maintenance/forms.tsx'), /<input type="checkbox" required \/>/)
  const restore = read('src/app/(members)/backups/backup-form.tsx')
  assert.match(restore, /Type RESTORE to confirm/); assert.match(restore, /Everything recorded after \{made\} is lost/); assert.match(restore, /aria-disabled=\{busy \|\| !ready/)
})

test('the update follows the new version only while the tab is seen, to a ceiling, and never relies on streaming', () => {
  const form = read('src/app/(members)/updates/update-form.tsx')
  assert.match(form, /document\.visibilityState === 'visible'/); assert.match(form, /SLOW_MS/); assert.match(form, /\/api\/health/)
  assert.doesNotMatch(form + read('src/app/maintenance/status/route.ts'), /EventSource|ReadableStream|text\/event-stream/)
})
