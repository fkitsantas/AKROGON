// What the Updates page says while an update runs: pure functions, loaded with type stripping, no browser and no database.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `import * as s from './src/app/(members)/updates/stages.ts'; ${code}`], { cwd: root, encoding: 'utf8' }))

test('every phase names where the update stands and what comes next, and the steps advance only forwards', () => {
  const out = run(`console.log(JSON.stringify(['idle', 'downloading', 'restarting', 'slow', 'arrived'].map((p) => [false, true].map((db) => s.stageView(db, '1.2.3', p)))))`)
  const [idle, down, restart, slow, arrived] = out
  for (const pair of [down, restart, slow, arrived]) for (const v of pair) assert.ok(v.now && v.next)
  assert.deepEqual(idle[0], { now: '', next: '' })
  for (const i of [0, 1]) { assert.equal(down[i].at, 1); assert.equal(restart[i].at, 2); assert.equal(slow[i].at, 2) }
  assert.equal(arrived[1].at, 3, 'a database update ends at its database step, on the maintenance page')
  assert.equal(arrived[0].all, true, 'an update without database changes is wholly done')
  assert.match(down[1].now, /backup/); assert.doesNotMatch(down[0].now, /backup/, 'no backup is promised where none is made')
  assert.match(slow[0].now, /put back by itself/)
})

test('sizes and release notes are shown plainly', () => {
  const out = run(`console.log(JSON.stringify([s.formatSize(100), s.formatSize(2048), s.formatSize(5.5 * 1048576), s.noteLines('- One\\n\\n* Two\\n  Three  \\n'), s.noteLines('  ')]))`)
  assert.deepEqual(out, ['1 KB', '2 KB', '5.5 MB', ['One', 'Two', 'Three'], []])
})
