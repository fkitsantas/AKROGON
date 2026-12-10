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
