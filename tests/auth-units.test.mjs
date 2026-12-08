// The rules of sign-in that need no database: the known-browser cookie (issue 57) and the recent-code rule (issue 64). Runs under any time zone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

for (const TZ of ['UTC', 'Pacific/Auckland']) {
  test(`the known-browser cookie is bound to address, key and time, and a sensitive action needs a code from the last 15 minutes (TZ=${TZ})`, () => {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/auth-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, TZ }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    const result = JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])
    assert.deepEqual(Object.entries(result).filter(([, ok]) => ok !== true), [], 'every check must be true')
  })
}
