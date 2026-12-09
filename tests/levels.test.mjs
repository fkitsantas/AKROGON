// Degrees and titles (#120), the rules that need no database: the ladder, the styles, the permission. Runs the source as it is (Node strips the types), in a process of its own.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `
  import * as l from './src/modules/levels/ladder.ts'
  import * as t from './src/modules/levels/titles.ts'
  import * as p from './src/modules/offices/permissions.ts'
  const holders = (name) => p.DEFAULT_OFFICES.filter((o) => o.holder.includes(name) || o.deputy.includes(name)).map((o) => o.name).sort()
  console.log(JSON.stringify({
    ranks: l.RANKS, lodge: Object.values(l.LADDER.lodge), chapter: Object.values(l.LADDER.chapter), isRank: [0, 1, 4, 5, '3', null, 2.5].map(l.isRank), none: l.rankName('lodge', 0),
    overrides: t.OVERRIDES, isOverride: [t.isOverride('lodge', 'V.W.Bro.'), t.isOverride('lodge', 'E.Comp.'), t.isOverride('chapter', 'E.Comp.'), t.isOverride('chapter', 'Bro.'), t.isOverride('lodge', 'M.W.Bro.'), t.isOverride('lodge', undefined)],
    set: holders('levels.set'), body: p.BODY_PERMISSIONS.includes('levels.set'), label: !!p.LABELS['levels.set'], planned: p.PLANNED_PERMISSIONS.includes('levels.set'), notForAdmin: p.NOT_FOR_ADMINISTRATOR.includes('levels.set'), admin: p.ADMINISTRATOR_PERMISSIONS.includes('levels.set'),
  }))`], { cwd: root, encoding: 'utf8' })
assert.equal(done.status, 0, done.stderr)
const r = JSON.parse(done.stdout)

test('four ranks in each body, with words for each, and 0 or anything else is no rank', () => {
  assert.deepEqual(r.ranks, [1, 2, 3, 4]); assert.equal(r.lodge.length, 4); assert.equal(r.chapter.length, 4)
  assert.deepEqual(r.lodge, ['Entered Apprentice', 'Fellow Craft', 'Master Mason', 'Installed Master'])
  assert.deepEqual(r.isRank, [false, true, true, false, false, false, false])
  assert.equal(r.none, 'No degree recorded')
})
test('a chosen title must be on the list of its own body', () => {
  assert.deepEqual(r.overrides.lodge, ['Bro.', 'W.Bro.', 'V.W.Bro.', 'R.W.Bro.', 'M.W.Bro.'])
  assert.deepEqual(r.overrides.chapter, ['Comp.', 'E.Comp.', 'V.E.Comp.', 'R.E.Comp.', 'M.E.Comp.'])
  assert.deepEqual(r.isOverride, [true, false, true, false, true, false])
})
test('levels.set is a permission of a body, held by the Master, the Secretary and the Membership Officer, and never by the Administrator office', () => {
  assert.deepEqual(r.set, ['Membership Officer', 'Secretary', 'Worshipful Master'])
  assert.ok(r.body && r.label && !r.planned)
  assert.ok(r.notForAdmin && !r.admin)
})
