// Checks of the restore's guards that need no database: heartbeats, and the order in which an update takes its lock.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

test('a heartbeat belongs to the states and the run it was started for, and stops when they are gone', () => {
  const shared = tmpFolder('akrogon-beat-')
  try {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/beat-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1]), { beatsWhileMigrating: true, leavesRestoreAlone: true, stoppedOnLost: true, beatsOwnRun: true, ignoresNewerRun: true, stoppedOldRun: true })
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

test('a second attempt to enter maintenance is refused with BUSY and never replaces the first one\'s code', () => {
  const shared = tmpFolder('akrogon-enter-')
  try {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/enter-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1]), { hasCode: true, refused: 'BUSY', sameCode: true, sameMarker: true })
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

test('installUpdate looks at the maintenance marker only after it holds the install lock that restoreChosen also takes', () => {
  const text = read('platform/updates.ts')
  const body = text.slice(text.indexOf('export async function installUpdate'))
  assert.ok(body.indexOf('lock(incoming)') > 0 && body.indexOf('lock(incoming)') < body.indexOf('settle()'))
  assert.match(read('platform/recovery.ts'), /takeInstallLock\(\)/)
})

test('maintenanceSessionFor() gives a session only for the attempt that is restoring, and nothing in any other state', () => {
  const shared = tmpFolder('akrogon-session-')
  try {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/session-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1]), { noneWhenPreparing: true, none_prepared: true, none_migrating: true, none_failed: true, noneForAnotherAttempt: true, sessionWhenRestoring: true })
  } finally { rmSync(shared, { recursive: true, force: true }) }
})
