// The lodge's days across the change of the clocks (src/platform/zone.ts). No database, no browser. Run it also with TZ=Asia/Kolkata and TZ=America/New_York:
// the answers must not depend on the computer's own zone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

for (const tz of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
  test(`days in the lodge's zone are right across the change of the clocks, with the computer in ${tz}`, () => {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/zone-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, TZ: tz }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    assert.deepEqual(Object.entries(JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])).filter(([, ok]) => ok !== true), [], 'every check must be true')
  })
}
