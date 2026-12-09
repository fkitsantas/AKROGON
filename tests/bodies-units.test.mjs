// Bodies (issue 93) without a database: the permission lists, the Administrator's written list, and what a person holds in one body. The code is read as it is in src/
// (Node strips the types), in a process of its own so that this works on Node 22.17 as well. That a call of the guard names a body is the type check's job (npm run typecheck).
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
const p = run(`
  import * as m from './src/modules/offices/permissions.ts'
  const seat = (body, ...permissions) => ({ body, permissions })
  const lodge = seat('lodge', 'offices.manage', 'settings.edit', 'backups.manage'), chapter = seat('chapter', 'offices.manage'), admin = seat('installation', ...m.ADMINISTRATOR_PERMISSIONS)
  const chapterHost = seat('chapter', 'backups.manage', 'updates.manage'), lodgeAll = seat('lodge', ...m.BODY_PERMISSIONS), chapterAll = seat('chapter', ...m.BODY_PERMISSIONS)
  const held = (holds, scope, open) => [...m.heldIn(holds, scope, open)].sort()
  const both = ['lodge', 'chapter']
  console.log(JSON.stringify({
    installation: m.INSTALLATION_PERMISSIONS, body: m.BODY_PERMISSIONS, all: m.PERMISSIONS, admin: m.ADMINISTRATOR_PERMISSIONS, notForAdmin: m.NOT_FOR_ADMINISTRATOR,
    fixedHolder: m.fixedPermissions(m.ADMIN_OFFICE_ID, 'holder'), fixedDeputy: m.fixedPermissions(m.ADMIN_OFFICE_ID, 'deputy'), fixedOther: m.fixedPermissions('00000000-0000-4000-8000-000000000009', 'holder'),
    inLodge: held([lodge, chapter], 'lodge', both), inChapter: held([lodge, chapter], 'chapter', both), nobody: held([], 'lodge', both),
    adminInChapter: held([admin], 'chapter', both), adminAndLodgeInChapter: held([admin, lodge], 'chapter', both),
    // The scope of the Administrator office, or of what is the whole installation's: the Administrator; a lodge alone; a chapter alone; both; a closed chapter; none; the host's permissions from a chapter seat.
    scope: {
      administrator: held([admin], 'installation', both),
      lodgeOnlyOpen: held([lodgeAll], 'installation', ['lodge']), lodgeOnlyHolderWhenBothOpen: held([lodgeAll], 'installation', both),
      chapterOnlyOpen: held([chapterAll], 'installation', ['chapter']), chapterOnlyHolderWhenBothOpen: held([chapterAll], 'installation', both),
      bothSeats: held([lodgeAll, chapterAll], 'installation', both),
      closedChapter: held([lodgeAll, chapterAll], 'installation', ['lodge']), closedChapterInBody: held([chapterAll, admin], 'chapter', ['lodge']),
      noBody: held([admin, lodgeAll], 'installation', []), noBodyInBody: held([admin, lodgeAll], 'lodge', []),
      hostFromChapterSeat: held([chapterHost], 'installation', both), hostFromChapterSeatInChapter: held([chapterHost], 'chapter', both),
      any: held([lodge], 'any', both), anyNobody: held([], 'any', both),
      hostFromClosedChapterSeat: held([chapterHost], 'installation', ['lodge']), hostFromClosedChapterSeatNoBody: held([chapterHost, admin], 'installation', []),
      hostFromLodgeSeatWhenChapterOnlyOpen: held([seat('lodge', 'backups.manage')], 'installation', ['chapter']),
    },
    // The open bodies from the rows of lodge_settings: [slot, closed]. No row for the lodge is an open lodge; the chapter is open only if its row exists and is open.
    open: [[], [[1, false]], [[1, true]], [[2, false]], [[2, true]], [[1, false], [2, false]], [[1, true], [2, false]], [[1, false], [2, true]], [[1, true], [2, true]]].map((rows) => m.openFrom(rows.map(([slot, closed]) => ({ slot, closedAt: closed ? new Date() : null })))),
    isBody: [m.isBody('lodge'), m.isBody('chapter'), m.isBody('installation'), m.isBody(undefined), m.isBody('Lodge')],
  }))
`)

test('the permission lists have no entry in both and no gap, and the four of the whole installation are the four that are about the host', () => {
  assert.deepEqual(p.installation, ['backups.manage', 'backups.restore', 'updates.manage', 'database.apply'])
  assert.deepEqual(p.installation.filter((x) => p.body.includes(x)), [])
  assert.deepEqual(p.all, [...p.installation, ...p.body])
  assert.equal(new Set(p.all).size, p.all.length)
})

test('the Administrator\'s set is a written list: every permission is in it or is declared not for the office, and nothing is in both', () => {
  for (const permission of p.all) assert.ok(p.admin.includes(permission) !== p.notForAdmin.includes(permission), `${permission} is in neither the list of the Administrator nor the list of what is not for it (or in both)`)
  assert.deepEqual(p.admin.filter((x) => !p.all.includes(x)), [], 'the list names something that is no permission')
  assert.deepEqual([...p.fixedHolder].sort(), [...p.admin].sort())
  assert.deepEqual(p.fixedDeputy, [], 'a deputy of the Administrator has nothing fixed')
  assert.deepEqual(p.fixedOther, [])
})

test('a person holds, in one body, what the seats of that body and the Administrator\'s grant, and nothing the other body grants', () => {
  assert.deepEqual(p.inLodge, ['backups.manage', 'offices.manage', 'settings.edit'])
  assert.deepEqual(p.inChapter, ['offices.manage'], 'the lodge\'s settings.edit is nothing in the chapter')
  assert.deepEqual(p.adminInChapter, [...p.admin].sort(), 'the Administrator holds everything of its list in every body')
  assert.deepEqual(p.adminAndLodgeInChapter, [...p.admin].sort())
  assert.deepEqual(p.nobody, [])
})

test('for the Administrator office and the whole installation, a lodge\'s officer alone or a chapter\'s alone holds nothing of a body once both are open', () => {
  const admin = [...p.admin].sort(), body = [...p.body].sort(), none = []
  assert.deepEqual(p.scope.administrator, admin)
  assert.deepEqual(p.scope.lodgeOnlyOpen, body, 'with only a lodge, today\'s behaviour')
  assert.deepEqual(p.scope.chapterOnlyOpen, body, 'with only a chapter, the same')
  assert.deepEqual(p.scope.lodgeOnlyHolderWhenBothOpen, none)
  assert.deepEqual(p.scope.chapterOnlyHolderWhenBothOpen, none)
  assert.deepEqual(p.scope.bothSeats, body, 'held in every open body')
  assert.deepEqual(p.scope.closedChapter, body, 'a closed chapter is not asked: the lodge\'s is the only one that counts')
  assert.deepEqual(p.scope.closedChapterInBody, none, 'a closed body counts for nothing, the Administrator\'s seat included')
  assert.deepEqual(p.scope.noBody, [...p.installation].sort(), 'no body that can be read: only the Administrator\'s seat, and only the host\'s permissions')
  assert.deepEqual(p.scope.hostFromClosedChapterSeat, none, 'a closed body gives no right, the host\'s permissions included')
  assert.deepEqual(p.scope.hostFromClosedChapterSeatNoBody, [...p.installation].sort())
  assert.deepEqual(p.scope.hostFromLodgeSeatWhenChapterOnlyOpen, none, 'the lodge is closed here, so its seat gives nothing')
  assert.deepEqual(p.scope.noBodyInBody, none)
  assert.deepEqual(p.scope.hostFromChapterSeat, ['backups.manage', 'updates.manage'], 'the permissions of the host count from any seat')
  assert.deepEqual(p.scope.hostFromChapterSeatInChapter, ['backups.manage', 'updates.manage'])
  assert.deepEqual(p.scope.any, ['backups.manage', 'offices.manage', 'settings.edit'], 'an id that does not exist is asked of any open body')
  assert.deepEqual(p.scope.anyNobody, none)
})

test('which bodies are open: the lodge unless its row says closed, the chapter only with a row that is open', () => {
  assert.deepEqual(p.open, [['lodge'], ['lodge'], [], ['lodge', 'chapter'], ['lodge'], ['lodge', 'chapter'], ['chapter'], ['lodge'], []])
})

test('only lodge and chapter are bodies', () => {
  assert.deepEqual(p.isBody, [true, true, false, false, false])
})
