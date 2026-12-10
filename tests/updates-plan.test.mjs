// What the scheduled task does about an update that changes the database: pure decision, loaded with type stripping, no database.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `import * as p from './src/platform/updates-plan.ts'; ${code}`], { cwd: root, encoding: 'utf8' }))
const step = (automatic, marker) => run(`console.log(JSON.stringify(p.nextStep({ automatic: ${automatic}, version: '2.0.0', marker: ${JSON.stringify(marker)} })))`)
const mine = { state: 'prepared', to: '2.0.0', automatic: true }

test('the schedule applies only an update it installed, while the switch is on and the new release is the one running', () => {
  assert.equal(step(true, mine), 'apply')
  assert.equal(step(false, mine), 'none', 'switched off since')
  assert.equal(step(true, { ...mine, automatic: undefined }), 'none', 'a person started it: a person applies it')
  assert.equal(step(true, { ...mine, to: '3.0.0' }), 'none', 'the old release is still running')
  assert.equal(step(true, null), 'none', 'no maintenance')
})

test('a failure is told once and never applied again; other states are left alone', () => {
  assert.equal(step(true, { ...mine, state: 'failed' }), 'notify')
  assert.equal(step(true, { ...mine, state: 'failed', notified: true }), 'none')
  assert.equal(step(true, { ...mine, notified: true }), 'none', 'a refusal that was told is not tried again')
  for (const state of ['preparing', 'migrating', 'restoring']) assert.equal(step(true, { ...mine, state }), 'none')
  assert.equal(step(false, { ...mine, state: 'failed' }), 'none')
})

test('only a refusal that may pass is tried again on the next tick', () => {
  const later = run(`console.log(JSON.stringify(['UPDATE_NOT_ACCEPTED', 'BUSY', 'CHANGED_SINCE_BACKUP', 'TABLE_EXISTS', 'NO_BACKUP', 'FAILED'].map(p.worthWaiting)))`)
  assert.deepEqual(later, [true, true, false, false, false, false])
})

// The history decides a system actor by the kind the entry stores, never by the name (src/app/(members)/audit/words.ts).
test('a person whose name is that of a system actor is shown by their own name, and a system actor by its kind', () => {
  const said = (actor, kind) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `import { sentence } from './src/app/(members)/audit/words.ts'; console.log(JSON.stringify(sentence({ actor: ${JSON.stringify(actor)}, kind: ${JSON.stringify(kind)}, action: 'backup.created', office: null, changes: null }).text))`], { cwd: root, encoding: 'utf8' }))
  for (const name of ['Scheduled update', 'Scheduled handover', 'Maintenance code', 'Pilot administrator']) assert.equal(said(name, 'person'), `${name} made a backup`)
  assert.equal(said('Scheduled update', 'schedule'), 'The schedule made a backup')
  assert.equal(said('Maintenance code', 'maintenance-code'), 'The maintenance code made a backup')
  assert.equal(said('Pilot administrator', 'pilot-administrator'), 'The hosting account made a backup')
})

test('the Administrators are told of a rollback or a closed site, and nothing for a refusal that may pass', () => {
  const told = (code) => run(`console.log(JSON.stringify(p.told('${code}')))`)
  assert.equal(told('ROLLED_BACK'), 'rolled-back')
  for (const code of ['ROLLBACK_FAILED', 'FAILED', 'CHANGED_SINCE_BACKUP', 'stopped']) assert.equal(told(code), 'closed')
  for (const code of ['BUSY', 'UPDATE_NOT_ACCEPTED']) assert.equal(told(code), null)
})
