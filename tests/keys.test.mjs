// The lodge's keys (src/platform/keys.ts), made by real processes starting together.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'

const hooks = path.join(import.meta.dirname, 'support/ts-hooks.mjs')
const worker = path.join(import.meta.dirname, 'support/keys-worker.mjs')

function start(shared, startAt) {
  const child = spawn(process.execPath, ['-r', path.join(import.meta.dirname, 'support/die-with-parent.cjs'), '--experimental-strip-types', '--no-warnings', '--import', hooks, worker], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, START_AT: String(startAt) } })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  const done = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal, out, err })))
  return { child, done }
}
const folder = () => { const dir = tmpFolder('akrogon-keys-'); mkdirSync(path.join(dir, 'shared'), { mode: 0o700 }); return path.join(dir, 'shared') }

test('fifteen processes starting at once, some killed midway, all end with the same keys and nobody sees half a file', async () => {
  for (let round = 0; round < 4; round++) {
    const shared = folder(), file = path.join(shared, 'keys.json')
    try {
      const startAt = Date.now() + 1500
      const runs = Array.from({ length: 15 }, () => start(shared, startAt))
      for (const [i, run] of runs.entries()) if (i % 3 === 0) setTimeout(() => run.child.kill('SIGKILL'), 1400 + Math.random() * 400) // from before the start until well after
      let seen = 0
      const poll = setInterval(() => { try { JSON.parse(readFileSync(file, 'utf8')); seen++ } catch (error) { if (error.code !== 'ENOENT') { clearInterval(poll); throw error } } }, 0)
      const results = await Promise.all(runs.map((run) => run.done))
      clearInterval(poll); assert.ok(seen > 0)
      const survivors = results.filter((r) => r.signal === null)
      assert.ok(survivors.length >= 10)
      for (const r of survivors) assert.equal(r.code, 0, r.err)
      const stored = JSON.parse(readFileSync(file, 'utf8'))
      for (const r of survivors) assert.deepEqual(JSON.parse(r.out), stored)
      assert.equal(statSync(file).mode & 0o777, 0o600)
      assert.equal(stored.loginCodes[0].id, 1)
      assert.match(stored.loginCodes[0].key, /^[0-9a-f]{64}$/)
      assert.match(stored.credentials[0].key, /^[0-9a-f]{64}$/)
      assert.notEqual(stored.loginCodes[0].key, stored.credentials[0].key)
      // A killed process may leave its private temporary file behind. Nothing else may be there, and it is never readable by others.
      for (const name of readdirSync(shared)) if (name !== 'keys.json') { assert.match(name, /^keys\.json\.\d+\.[0-9a-f]{8}$/); assert.equal(statSync(path.join(shared, name)).mode & 0o777, 0o600) }
    } finally { rmSync(path.dirname(shared), { recursive: true, force: true }) }
  }
})

test('existing keys are kept, made private, and a damaged or unreadable file is an error that is never replaced', async () => {
  const shared = folder(), file = path.join(shared, 'keys.json')
  try {
    assert.equal((await start(shared, 0).done).code, 0)
    const first = readFileSync(file, 'utf8')
    chmodSync(file, 0o644)
    const again = await start(shared, 0).done
    assert.equal(again.out.trim(), first)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const { loginCodes } = JSON.parse(first)
    for (const damaged of ['', '{"loginCodes":[', '{}', JSON.stringify({ loginCodes, credentials: [{ id: 1, key: 'short' }] }), JSON.stringify({ loginCodes, credentials: loginCodes })]) {
      writeFileSync(file, damaged)
      const run = await start(shared, 0).done
      assert.notEqual(run.code, 0, damaged)
      assert.equal(readFileSync(file, 'utf8'), damaged)
      assert.equal(readdirSync(shared).length, 1)
    }
    rmSync(file); mkdirSync(file) // exists, but cannot be read as a file
    assert.notEqual((await start(shared, 0).done).code, 0)
    assert.ok(statSync(file).isDirectory())
  } finally { rmSync(path.dirname(shared), { recursive: true, force: true }) }
})
