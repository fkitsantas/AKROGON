// Clearance certificates (issue 155), the rules that need no database: which case of Rule 175 a membership is in, who holds the two permissions, and the words of the certificate.
// Runs the source as it is (Node strips the types).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `
  import { caseOf } from './src/modules/clearance/case.ts'
  import * as p from './src/modules/offices/permissions.ts'
  const row = (status, startsOn, endsOn = null) => ({ status, startsOn, endsOn })
  const holders = (list, name) => list.filter((o) => o.holder.includes(name) || o.deputy.includes(name)).map((o) => o.role).sort()
  console.log(JSON.stringify({
    member: caseOf([row('active', '2015-01-01')]),
    honorary: caseOf([row('active', '2015-01-01', '2020-01-01'), row('honorary', '2020-01-01')]),
    suspended: caseOf([row('active', '2015-01-01', '2021-03-01'), row('suspended', '2021-03-01')]),
    wasSuspended: caseOf([row('active', '2015-01-01', '2021-03-01'), row('suspended', '2021-03-01', '2021-09-01'), row('active', '2021-09-01')]),
    resigned: caseOf([row('active', '2015-01-01', '2022-05-05'), row('resigned', '2022-05-05')]),
    excluded: caseOf([row('active', '2015-01-01', '2022-05-05'), row('excluded', '2022-05-05')]),
    ceased: caseOf([row('ceased', '2022-05-05')]),
    transferred: caseOf([row('transferred_out', '2022-05-05')]),
    deceased: caseOf([row('active', '2015-01-01', '2022-05-05'), row('deceased', '2022-05-05')]),
    none: caseOf([]),
    unordered: caseOf([row('suspended', '2021-03-01', '2021-04-01'), row('active', '2021-04-01'), row('suspended', '2019-01-01', '2019-02-01')]),
    both: [p.DEFAULT_OFFICES, p.CHAPTER_OFFICES].map((list) => ({ manage: holders(list, 'clearance.manage'), state: holders(list, 'clearance.state') })),
    body: ['clearance.manage', 'clearance.state'].map((x) => p.BODY_PERMISSIONS.includes(x) && !!p.LABELS[x] && !p.PLANNED_PERMISSIONS.includes(x) && !p.ADMINISTRATOR_PERMISSIONS.includes(x) && p.NOT_FOR_ADMINISTRATOR.includes(x)),
  }))`], { cwd: root, encoding: 'utf8' })
assert.equal(done.status, 0, done.stderr)
const r = JSON.parse(done.stdout)

test('a current, honorary or suspended member is a member; suspensions are listed oldest first', () => {
  assert.deepEqual(r.member, { kind: 'member', suspensions: [] })
  assert.deepEqual(r.honorary, { kind: 'member', suspensions: [] })
  assert.deepEqual(r.suspended, { kind: 'member', suspensions: [{ from: '2021-03-01', to: null }] })
  assert.deepEqual(r.wasSuspended.suspensions, [{ from: '2021-03-01', to: '2021-09-01' }])
  assert.deepEqual(r.unordered.suspensions.map((s) => s.from), ['2019-01-01', '2021-03-01'])
})

test('a member who left is a former member with the cause and the day; a deceased member or no rows has no certificate', () => {
  assert.deepEqual(r.resigned, { kind: 'former', cause: 'resigned', leftOn: '2022-05-05', suspensions: [] })
  assert.equal(r.excluded.cause, 'excluded')
  assert.equal(r.ceased.cause, 'ceased')
  assert.equal(r.transferred.cause, 'transferred_out')
  assert.deepEqual(r.deceased, { kind: 'none', reason: 'deceased' })
  assert.deepEqual(r.none, { kind: 'none', reason: 'unknown' })
})

test('clearance.manage is the Secretary\'s and Scribe E.\'s alone; clearance.state is the Treasurer\'s alone; both are body permissions the Administrator office never holds', () => {
  assert.deepEqual(r.both.map((b) => b.manage), [['secretary'], ['scribe-e']])
  assert.deepEqual(r.both.map((b) => b.state), [['treasurer'], ['treasurer']])
  assert.deepEqual(r.body, [true, true])
})

// The words of the certificate, and that the PDF writer lays them out (the hooks let Node load the source files that import each other without a file ending).
const printed = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `
  import { certificateBlocks, envelopeBlocks, TEMPLATE_DRAFT, TEMPLATE_VERSION } from './src/modules/clearance/certificate.ts'
  import { makePdf } from './src/platform/pdf.ts'
  const say = (d) => 'on ' + d
  const base = { body: 'lodge', bodyName: 'Test Lodge', bodyNumber: '1234', name: 'John Smith', number: '17', indebted: false, clearTo: null, dischargedOn: null, statedBy: 'Ann Treasurer', statedOn: '2026-01-02', issuedOn: '2026-01-03', signer: 'Bob Secretary', office: 'Secretary' }
  const text = (f) => certificateBlocks({ ...base, ...f }, say).map((b) => b.paragraph ?? b.heading).join('\\n')
  const out = {
    member: text({ found: { kind: 'member', suspensions: [] } }),
    suspended: text({ found: { kind: 'member', suspensions: [{ from: '2020-01-01', to: '2020-06-01' }, { from: '2025-01-01', to: null }] }, indebted: true, clearTo: '2024-12-31' }),
    resigned: text({ found: { kind: 'former', cause: 'resigned', leftOn: '2022-05-05', suspensions: [] }, indebted: true, dischargedOn: '2022-09-09' }),
    excluded: text({ found: { kind: 'former', cause: 'excluded', leftOn: '2022-05-05', suspensions: [] }, indebted: true }),
    chapter: text({ body: 'chapter', found: { kind: 'member', suspensions: [] } }),
    envelope: envelopeBlocks({ ...base, indebted: true }).map((b) => b.paragraph ?? b.heading).join('\\n'),
    chapterEnvelope: envelopeBlocks({ ...base, body: 'chapter' }).map((b) => b.heading ?? '').join('|'),
    draft: TEMPLATE_DRAFT, version: TEMPLATE_VERSION,
    pdf: makePdf({ title: 'Clearance certificate', blocks: certificateBlocks({ ...base, found: { kind: 'member', suspensions: [] } }, say) }).subarray(0, 5).toString('latin1'),
  }
  console.log(JSON.stringify(out))`], { cwd: root, encoding: 'utf8' })
assert.equal(printed.status, 0, printed.stderr)
const c = JSON.parse(printed.stdout)

test('a member\'s certificate says he is a member and not indebted, who stated it, and that it is free; the wording is marked as a draft', () => {
  assert.match(c.member, /is a member of Test Lodge, No\. 1234/)
  assert.match(c.member, /Brother John Smith \(membership number 17\)/)
  assert.match(c.member, /He is not indebted to the lodge/)
  assert.match(c.member, /made by the Treasurer, Ann Treasurer, on on 2026-01-02/)
  assert.match(c.member, /free of charge/)
  assert.match(c.member, /^DRAFT WORDING/)
  assert.deepEqual([c.draft, c.version], [true, 1])
})

test('every suspension is included, a debt is stated and never an amount, and the chapter says Companion and chapter', () => {
  assert.match(c.suspended, /suspended from the lodge from on 2020-01-01 to on 2020-06-01/)
  assert.match(c.suspended, /has been suspended from the lodge since on 2025-01-01/)
  assert.match(c.suspended, /He is indebted to the lodge\. His dues are paid to on 2024-12-31/)
  assert.doesNotMatch(c.suspended + c.resigned, /[£$€]|\d+\.\d\d/)
  assert.match(c.chapter, /Companion John Smith/)
  assert.match(c.chapter, /member of Test Lodge, No\. 1234/)
  assert.match(c.chapter, /not indebted to the chapter/)
})

test('a former member\'s certificate says how and when he left, and whether and when a debt was discharged', () => {
  assert.match(c.resigned, /ceased to be a member on on 2022-05-05 by resignation/)
  assert.match(c.resigned, /When he left he was indebted to the lodge\. The debt was discharged on on 2022-09-09/)
  assert.match(c.excluded, /by exclusion/)
  assert.match(c.excluded, /has not been discharged/)
  assert.doesNotMatch(c.member, /UGLE|Grand Lodge|United Grand/)
})

test('the PDF writer lays the certificate out as a PDF', () => assert.equal(c.pdf, '%PDF-'))

test('the cover sheet is marked Private and Confidential, names the person and the body, and says nothing of arrears or an address', () => {
  assert.match(c.envelope, /^Private and Confidential/)
  assert.match(c.envelope, /Brother John Smith/)
  assert.match(c.envelope, /Test Lodge, No\. 1234/)
  assert.doesNotMatch(c.envelope, /indebted|owe|arrears|[£$€]/i)
  assert.match(c.chapterEnvelope, /Companion John Smith/)
})
