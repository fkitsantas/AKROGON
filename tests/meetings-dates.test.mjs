// The dates and rules of meetings (src/modules/meetings/dates.ts and the additions to src/platform/zone.ts). No database, no browser.
// Each check runs with the computer in three zones: the answers must not depend on the computer's own zone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
for (const tz of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
  const done = spawnSync(process.execPath, [...flags, new URL('support/meetings-dates-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, TZ: tz }, encoding: 'utf8' })
  const results = done.status === 0 ? JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1]) : null
  if (!results) test(`the worker runs, with the computer in ${tz}`, () => assert.fail(done.stderr))
  else for (const [name, failure] of Object.entries(results)) test(`${name}, with the computer in ${tz}`, () => assert.equal(failure, null))
}
