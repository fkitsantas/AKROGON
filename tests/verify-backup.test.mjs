// The backup checker, run directly. It is TypeScript, and Node 22.17 strips types only with a flag, so a child process runs it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { gzipSync } from 'node:zlib'

const source = path.resolve(import.meta.dirname, '../src/platform/verify-backup.ts')
const dir = mkdtempSync(path.join(tmpdir(), 'akrogon-verify-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const lines = ['{"format":1,"version":"1.2.3","database":"mysql","migrations":[],"createdAt":"2026-01-01T00:00:00.000Z"}', '{"table":"t","columns":[{"name":"id","type":"int"}]}', '["1"]', '["2"]']
const trailer = (rows = { t: 2 }, sha = hashOf(lines)) => JSON.stringify({ trailer: { rows, sha256: sha } })
function hashOf(parts) { return createHash('sha256').update(parts.map((l) => l + '\n').join('')).digest('hex') }
const write = (name, text) => { const file = path.join(dir, name); writeFileSync(file, typeof text === 'string' ? gzipSync(text) : text); return file }
const good = [...lines, trailer()].join('\n') + '\n'

function check(file, options = {}) {
  const script = `import { verifyBackup } from ${JSON.stringify(source)}
    try { console.log(JSON.stringify(await verifyBackup(process.argv[1], JSON.parse(process.argv[2])))) } catch (error) { console.log('ERROR ' + error.code) }`
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script, file, JSON.stringify(options)], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

test('a complete file is accepted and described', () => {
  assert.deepEqual(JSON.parse(check(write('good.gz', good))), { version: '1.2.3', createdAt: '2026-01-01T00:00:00.000Z', database: 'mysql', migrations: [], sha256: hashOf(lines), rows: { t: 2 } })
})

test('damaged files are refused', () => {
  const buffer = gzipSync(good)
  const cases = {
    'truncated': buffer.subarray(0, buffer.length >> 1),
    'not gzip': Buffer.from('hello'),
    'empty': '',
    'altered row': good.replace('["2"]', '["3"]'),
    'wrong count': [...lines, trailer({ t: 3 })].join('\n') + '\n',
    'no trailer': lines.join('\n') + '\n',
    'no final newline': good.trimEnd(),
    'unknown format': good.replace('"format":1', '"format":2'),
    'row before any table': [lines[0], lines[2], trailer({})].join('\n') + '\n',
    'not JSON': 'nonsense\n',
    'migrations that are not names': good.replace('"migrations":[]', '"migrations":[1]'),
    'no migrations list': good.replace('"migrations":[]', '"x":[]'),
    'no database': good.replace('"database":"mysql",', ''),
  }
  for (const [name, content] of Object.entries(cases)) assert.equal(check(write(`${name}.gz`, content)), 'ERROR BAD_BACKUP', name)
})

test('a line longer than the limit is refused, without reading it all', () => {
  const long = [...lines.slice(0, 3), JSON.stringify(['x'.repeat(5000)])]
  const text = [...long, JSON.stringify({ trailer: { rows: { t: 2 }, sha256: hashOf(long) } })].join('\n') + '\n'
  assert.equal(check(write('long.gz', text), { maxLine: 1000 }), 'ERROR BAD_BACKUP')
  assert.match(check(write('long.gz', text), { maxLine: 10_000 }), /"rows":\{"t":2\}/, 'the same file passes under a larger limit')
  const noBreak = write('nobreak.gz', 'y'.repeat(20_000)) // one endless line, as a damaged file might be
  assert.equal(check(noBreak, { maxLine: 1000 }), 'ERROR BAD_BACKUP')
})

test('the check stops at its deadline', () => {
  assert.equal(check(write('late.gz', good), { deadline: Date.now() - 1 }), 'ERROR TOO_SLOW')
})

// A caller that acts on lines (a restore) sees each one, in order, before the hash is known. What it throws is not turned into BAD_BACKUP.
function checkLines(file, stopAt) {
  const script = `import { verifyBackup } from ${JSON.stringify(source)}
    const seen = []
    try {
      await verifyBackup(process.argv[1], { onLine: async (line, index) => { await new Promise((r) => setTimeout(r, 1)); seen.push(index + ':' + line.slice(0, 8)); if (index === Number(process.argv[2])) throw Object.assign(new Error('x'), { code: 'MINE' }) } })
      console.log('OK ' + seen.join(' '))
    } catch (error) { console.log('ERROR ' + error.code + ' ' + seen.join(' ')) }`
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script, file, String(stopAt)], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

test('onLine sees every line before the trailer, in order, and its own errors come out unchanged', () => {
  assert.equal(checkLines(write('lines.gz', good), -1), 'OK 0:{"format 1:{"table" 2:["1"] 3:["2"]')
  assert.equal(checkLines(write('lines.gz', good), 2), 'ERROR MINE 0:{"format 1:{"table" 2:["1"]')
  // The hash is checked after the last line, so a damaged file is still refused, and a caller that undoes its work then has to.
  assert.match(checkLines(write('bad.gz', good.replace('["2"]', '["3"]')), -1), /^ERROR BAD_BACKUP 0:/)
})
