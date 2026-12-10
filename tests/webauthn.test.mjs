// Runs tests/support/webauthn-cases.mjs. Node 22 cannot read TypeScript unless told to, so there it runs in a child process with the flag.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const cases = new URL('support/webauthn-cases.mjs', import.meta.url)
if (process.features.typescript) await import(cases.href)
else test('WebAuthn verification (child process with type stripping)', () => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', cases.pathname], { encoding: 'utf8' })
  assert.equal(done.status, 0, done.stdout + done.stderr)
})
