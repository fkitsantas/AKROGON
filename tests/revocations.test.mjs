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
    assert.deepEqual(result.erased, [{ id: '11111111-1111-4111-8111-111111111111', body: 'lodge' }, { id: '33333333-3333-4333-8333-333333333333', body: 'lodge' }, { id: '33333333-3333-4333-8333-333333333333', body: 'chapter' }]) // once per person and body
    const file = path.join(shared, 'revocations.jsonl')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const text = readFileSync(file, 'utf8')
    const ok = text.split('\n').filter((l) => { try { JSON.parse(l); return !!l } catch { return false } })
    for (const line of ok.slice(0, 7)) assert.ok(Object.keys(JSON.parse(line)).every((k) => ['kind', 'id', 'body', 'at', 'n'].includes(k)))
    // a malformed or torn line is skipped, the next fact stays readable; an ambiguous failure keeps the line unless the person is known not to be erased
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT2 (.*)$/m)[1]), { tornKept: true, committed: false, unknown: false, afterKept: true, rolled: true, afterWithdrawn: false })
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT4 (.*)$/m)[1]), { revoked: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', body: 'lodge', action: 'delete' }, { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', body: 'chapter', action: 'clear' }], keys: ['action,at,body,id,kind,n'], people: false }, 'a delete outranks a clear, a withdrawn line is ignored, ids and times only')
    assert.deepEqual(JSON.parse(done.stdout.match(/^RESULT3 (.*)$/m)[1]), [], 'a line without a body is not read (no such line is ever written)')
  } finally { rmSync(shared, { recursive: true, force: true }) }
})
