// The two looks of the installation (issue 97) and a correction of issue 99, tried by running the code, with no build and no database. The pages, the saving, the
// history entry and the backup are in tests/look-database.test.mjs. The code is TypeScript with erasable types only: a child process loads it with type stripping.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const run = (code) => JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' }))

test('only the two known looks are accepted: nothing else, whatever it looks like', () => {
  const said = run(`import { isLook, looks } from './src/modules/lodge/schemas.ts'
    console.log(JSON.stringify({ looks, ok: ['full', 'original'].map(isLook), refused: ['', 'Full', 'red', 'original ', null, undefined, 1, {}, ['original'], '#fff', 'original;color:red'].map(isLook) }))`)
  assert.deepEqual(said.looks, ['full', 'original'])
  assert.deepEqual(said.ok, [true, true])
  assert.ok(said.refused.every((v) => v === false))
})

// A fake reader that counts its calls and answers, fails or hangs as it is told.
const reader = `
  import { sharedLook } from './src/modules/lodge/look.ts'
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const fake = (mode) => { const f = () => { f.calls++; return f.mode === 'hang' ? new Promise((r) => { f.release = r }) : f.mode === 'fail' ? Promise.reject(new Error('down')) : sleep(5).then(() => f.value) }; f.calls = 0; f.mode = mode; f.value = 'original'; return f }
`

test('many requests at once make one read, and the answer is the stored look', () => {
  const said = run(`${reader}
    const read = fake('ok'), look = sharedLook(read, { wait: 200, rest: 100 })
    const answers = await Promise.all(Array.from({ length: 50 }, () => look()))
    console.log(JSON.stringify({ calls: read.calls, answers: [...new Set(answers)] }))`)
  assert.deepEqual(said, { calls: 1, answers: ['original'] })
})

test('a read that succeeded is not kept: the next request reads again, so a saved look shows at once', () => {
  const said = run(`${reader}
    const read = fake('ok'), look = sharedLook(read, { wait: 200, rest: 100 })
    const first = await look(); read.value = 'full'; const second = await look()
    console.log(JSON.stringify({ calls: read.calls, first, second }))`)
  assert.deepEqual(said, { calls: 2, first: 'original', second: 'full' })
})

test('a read that hangs: one read, every answer is Lodge room within the limit, no second read while it is pending, and it recovers afterwards', () => {
  const said = run(`${reader}
    const read = fake('hang'), look = sharedLook(read, { wait: 60, rest: 80 })
    const t0 = Date.now()
    const first = await Promise.all(Array.from({ length: 20 }, () => look()))
    const slow = Date.now() - t0
    const t1 = Date.now(); const quick = await look(); const quickMs = Date.now() - t1 // in the quiet time: no wait at all
    await sleep(120) // the quiet time is over, the old read is still pending: still no new read, and still no waiting beyond the limit
    const t2 = Date.now(); const after = await look(); const afterMs = Date.now() - t2
    const callsWhilePending = read.calls
    read.release('original'); await sleep(10) // the old read ends (its answer is not used)
    read.mode = 'ok'; await sleep(100)
    const recovered = await look()
    console.log(JSON.stringify({ callsWhilePending, calls: read.calls, first: [...new Set(first)], slowOk: slow < 400, quick, quickFast: quickMs < 20, after, afterFast: afterMs < 20, recovered }))`)
  assert.deepEqual(said, { callsWhilePending: 1, calls: 2, first: ['full'], slowOk: true, quick: 'full', quickFast: true, after: 'full', afterFast: true, recovered: 'original' })
})

test('a read that fails gives Lodge room for a while without another read, then reads again', () => {
  const said = run(`${reader}
    const read = fake('fail'), look = sharedLook(read, { wait: 200, rest: 60 })
    const a = await look(), b = await look(), c = await Promise.all([look(), look()])
    const during = read.calls
    await sleep(90); read.mode = 'ok'
    const recovered = await look()
    console.log(JSON.stringify({ a, b, c, during, calls: read.calls, recovered }))`)
  assert.deepEqual(said, { a: 'full', b: 'full', c: ['full', 'full'], during: 1, calls: 2, recovered: 'original' })
})

test('the history can be narrowed to the look, and says it in words', () => {
  const said = run(`import { KINDS } from './src/modules/audit/kinds.ts'
    import { sentence, changeLine } from './src/app/(members)/audit/words.ts'
    const e = { actor: 'A', office: null, action: 'lodge.look.set', changes: { look: { from: 'full', to: 'original' } } }
    console.log(JSON.stringify({ prefixes: KINDS.settings.prefixes, said: sentence(e), line: changeLine('look', e.changes.look) }))`)
  assert.ok(said.prefixes.includes('lodge.look.'))
  assert.deepEqual(said.said, { text: 'A changed the look of the pages to Daylight', known: true })
  assert.equal(said.line, 'Look: Lodge room to Daylight')
})

test('issue 99: a status is said in words, never as the code that is stored', () => {
  const said = run(`import { changeLine } from './src/app/(members)/audit/words.ts'
    console.log(JSON.stringify([changeLine('status', { from: 'draft', to: 'awaiting_approval' }), changeLine('status', { from: 'awaiting_approval', to: 'invited' })]))`)
  assert.deepEqual(said, ['Status: draft to waiting for approval', 'Status: waiting for approval to waiting for the new holder'])
})
