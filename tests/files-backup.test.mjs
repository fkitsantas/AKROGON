// The rules of how a backup reads a table (src/platform/db/dump-rules.ts), which need no database. The sources are TypeScript and Node 22.17 strips types only with a flag, so a child process runs them.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

// Runs `body` as a module in a child process and returns what it printed as JSON.
function node(body, ...args) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', body, ...args], { encoding: 'utf8', cwd: root })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}
const rules = path.join(root, 'src/platform/db/dump-rules.ts')

test('a plain table is paged by 500 and a table with a binary column is refused', () => {
  const out = node(`import * as r from ${JSON.stringify(rules)}
    const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }
    console.log(JSON.stringify({
      plain: r.pageSize('jobs', [{ type: 'char' }, { type: 'int' }]),
      binary: ['blob', 'mediumblob', 'longblob', 'varbinary', 'bytea', 'bit'].map((type) => code(() => r.pageSize('some_table', [{ type: 'int' }, { type }]))),
      proto: code(() => r.pageSize('constructor', [{ type: 'bytea' }])),
    }))`)
  assert.deepEqual(out, { plain: 500, binary: Array(6).fill('BINARY_NEEDS_SMALL_PAGE'), proto: 'BINARY_NEEDS_SMALL_PAGE' })
})

test('a null where the model requires a value is refused, and a null where it allows one is not', () => {
  const out = node(`import * as r from ${JSON.stringify(rules)}
    const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }
    const props = { fileId: { fieldNames: ['file_id'], nullable: false }, data: { fieldNames: ['data'] }, note: { fieldNames: ['note'], nullable: true } }
    const columns = [{ name: 'file_id' }, { name: 'data' }, { name: 'note' }, { name: 'extra' }]
    const required = r.requiredColumns(props, columns)
    console.log(JSON.stringify({
      required,
      bytesNull: code(() => r.refuseNull(required, ['a', null, null, null])),
      keyNull: code(() => r.refuseNull(required, [null, 'aa', null, null])),
      allowed: code(() => r.refuseNull(required, ['a', 'aa', null, null])),
      emptyIsNotNull: code(() => r.refuseNull(required, ['a', '', 'x', 'y'])),
    }))`)
  assert.deepEqual(out, { required: [true, true, false, false], bytesNull: 'NULL_BYTES', keyNull: 'NULL_BYTES', allowed: 'no error', emptyIsNotNull: 'no error' })
})
