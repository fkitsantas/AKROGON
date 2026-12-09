// The file of erasures that a restore applies again (src/platform/revocations.ts): no database. The database tests of the whole flow are in tests/members-erase-database.test.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'

test('revocations.jsonl keeps an erasure unless it was withdrawn, once per person, with ids and times only and no name', () => {
  const shared = tmpFolder('akrogon-rev-')
  try {
    const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
    const done = spawnSync(process.execPath, [...flags, new URL('support/revocations-worker.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    const result = JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])
    assert.deepEqual(result.none, [])
    assert.deepEqual(result.erased, ['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333'])
    const file = path.join(shared, 'revocations.jsonl')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    for (const line of readFileSync(file, 'utf8').trim().split('\n')) assert.ok(Object.keys(JSON.parse(line)).every((k) => ['kind', 'id', 'at', 'n'].includes(k)))
  } finally { rmSync(shared, { recursive: true, force: true }) }
})
